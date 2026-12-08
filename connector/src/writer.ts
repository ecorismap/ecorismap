import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, where, type Firestore } from 'firebase/firestore';
import { ulid } from 'ulid';
import type { Account } from './account.js';
import { authDecryptWithKeys, authEncryptWithKeys, decryptWithDEK, encryptWithDEK, extractPublicKeyB64, generateKeyPair, isDEKKeyPair } from './crypto.js';
import { ConnectorError } from './ecorismap.js';
import type { EcorisMapReader } from './ecorismap.js';
import { areaRecords, buildSurvey, surveySummary, SurveyInputError, type BuiltSurvey, type SurveyCatalog, type SurveyDraftInput } from './survey.js';
import type { DataFS, ProjectFS, ProjectKeyFS, ProjectSettingsFS } from './types.js';

/**
 * 調査用のプロジェクトを新しく作る（既存のプロジェクトには書かない）。
 * 下書き（draft）→ 利用者の確認 → 作成（create）の2段にし、作成は下書きのIDと名前でしか受け付けない。
 * 書く順番と形はアプリの createProject と同じ（src/lib/firebase/firestore.ts の addProject・distributeProjectDEK、
 * uploadProjectSettings、uploadDataHelper）。Rules がプロジェクトの文書を読んで権限を決めるので、文書ごとに別々に書く。
 * 途中で失敗したら、作りかけのプロジェクトを消す（配下はサーバーの関数がまとめて消す）。
 */

const DRAFT_TTL_MS = 15 * 60 * 1000;
const MAX_DRAFTS = 20;
// 誤って何度も作らないよう、1時間に作れる数を絞る（利用者ごと・このPCで）
const MAX_CREATIONS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
// 作り終えた・失敗した下書きは、呼び直しに同じ結果を返せるよう、終わってから1時間覚えておく
const FINISHED_TTL_MS = HOUR_MS;
// 書き込みは回線が止まると返ってこない（Firestore は届くまで待ち続ける）ので、段ごとに締め切る
const STEP_TIMEOUT_MS = 30_000;

class StepTimeoutError extends Error {}
const withTimeout = <T>(promise: Promise<T>, ms = STEP_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StepTimeoutError()), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });

type Draft = {
  id: string;
  uid: string;
  createdAt: number;
  built: BuiltSurvey;
  state: 'ready' | 'creating' | 'done' | 'failed';
  finishedAt?: number;
  result?: CreateResult;
  /** 後片付けできずに終わったときの案内（同じ下書きで作り直させない） */
  failure?: string;
};

/** 失敗したが、作りかけを消せたか分からない（作り直すと2つになりうる）。 */
class UncleanFailure extends ConnectorError {}

export type CreateResult = {
  projectId: string;
  name: string;
  layers: { name: string; layerId: string; type: string }[];
  surveyAreaRecords: number;
  next: string;
};

/** アプリの toLegacyDate と同じ（設定の暗号文の中の updatedAt は、新旧のアプリが混ざる間この値で書く）。 */
const toLegacyDate = (ts: Timestamp) => new Date(ts.seconds * 1000 + Math.floor(ts.nanoseconds / 100000));

const stableJson = (value: unknown) => JSON.stringify(value);

export class SurveyProjectCreator {
  private drafts = new Map<string, Draft>();
  private creations = new Map<string, number[]>();

  constructor(
    private account: Account,
    private reader: EcorisMapReader,
    private catalog: SurveyCatalog
  ) {}

  private async session(): Promise<{ firestore: Firestore; uid: string; email: string; privateKey: string }> {
    const connection = await this.account.getConnection();
    return { firestore: await connection.getFirestore(), uid: connection.uid, email: connection.email, privateKey: connection.privateKey };
  }

  /** 自分の公開鍵が台帳にあり、手元の秘密鍵と対であること（鍵を包んだ人として確かめられるように）。 */
  private async myPublicKey(firestore: Firestore, uid: string, privateKey: string): Promise<string> {
    const snap = await getDoc(doc(firestore, 'publicKeys', uid));
    const registered = (snap.data() as { publicKey?: string } | undefined)?.publicKey;
    const mine = await extractPublicKeyB64(privateKey);
    if (!registered || registered !== mine) {
      throw new ConnectorError('このPCの暗号化キーが、EcorisMapに登録されている鍵と一致しません。connect_ecorismap で接続し直してください');
    }
    return mine;
  }

  private sweepDrafts(now: number) {
    for (const [id, d] of this.drafts) {
      if (d.state === 'creating') continue;
      const expired = d.finishedAt !== undefined ? now - d.finishedAt > FINISHED_TTL_MS : now - d.createdAt > DRAFT_TTL_MS;
      if (expired) this.drafts.delete(id);
    }
    while (this.drafts.size > MAX_DRAFTS) {
      const oldest = [...this.drafts.values()].filter((d) => d.state !== 'creating').sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!oldest) break;
      this.drafts.delete(oldest.id);
    }
  }

  async draft(input: SurveyDraftInput) {
    const { firestore, uid, privateKey } = await this.session();
    let built: BuiltSurvey;
    try {
      built = buildSurvey(input, this.catalog);
    } catch (e) {
      if (e instanceof SurveyInputError) throw new ConnectorError(e.message);
      throw e;
    }
    await this.myPublicKey(firestore, uid, privateKey);
    const warnings: string[] = [...built.warnings];
    for (const note of built.notes) {
      for (const d of note.dictionaryWordsOmitted) {
        warnings.push(
          `「${note.layer}」の「${d.field}」の候補リスト（${d.words}語）は、まだ載せられません。入力欄に候補が出ないので、現場では手で入力します`
        );
      }
    }
    if (input.area.source === 'place-name') {
      warnings.push('調査範囲の面は作りません（地名から推し量った境界は残さない）。地図を最初に表示する位置だけに使います');
    }
    const existing = await this.reader.listProjects(true);
    if (existing.some((p) => p.readable && p.name === built.name)) {
      warnings.push(`同じ名前のプロジェクト「${built.name}」が既にあります。別の名前にすることを勧めます`);
    }
    const now = Date.now();
    this.sweepDrafts(now);
    const id = ulid();
    this.drafts.set(id, { id, uid, createdAt: now, built, state: 'ready' });
    return {
      draftId: id,
      expiresInMinutes: DRAFT_TTL_MS / 60000,
      summary: surveySummary(built),
      warnings,
      instruction:
        'まだ何も作っていません。この内容（名前・地図・レイヤと項目・公開範囲・調査範囲）を利用者に見せ、作ってよいと確認できたら ' +
        'create_survey_project に draftId と同じ name を渡して作成してください。内容を変えるときは draft_survey_project を呼び直します',
    };
  }

  private takeCreationSlot(uid: string, now: number) {
    const recent = (this.creations.get(uid) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= MAX_CREATIONS_PER_HOUR) {
      throw new ConnectorError(`プロジェクトの作成は1時間に${MAX_CREATIONS_PER_HOUR}件までです。しばらく待ってからやり直してください`);
    }
    recent.push(now);
    this.creations.set(uid, recent);
  }

  async create(draftId: string, name: string): Promise<CreateResult & { alreadyCreated?: boolean }> {
    const { firestore, uid, email, privateKey } = await this.session();
    const draft = this.drafts.get(draftId);
    if (!draft || draft.uid !== uid || (draft.state === 'ready' && Date.now() - draft.createdAt > DRAFT_TTL_MS)) {
      throw new ConnectorError('下書きが見つからないか、期限（15分）が切れています。draft_survey_project からやり直してください');
    }
    if (name.trim() !== draft.built.name) {
      throw new ConnectorError(`名前が下書き（「${draft.built.name}」）と一致しません。利用者に確認した名前で、下書きを作り直してください`);
    }
    // 同じ下書きで2回呼ばれても、2つ目のプロジェクトは作らない
    if (draft.state === 'done' && draft.result) return { ...draft.result, alreadyCreated: true };
    if (draft.state === 'creating') throw new ConnectorError('この下書きのプロジェクトは作成中です。少し待ってから一覧で確かめてください');
    if (draft.state === 'failed') throw new ConnectorError(draft.failure ?? 'この下書きでは作成に失敗しました');
    this.takeCreationSlot(uid, Date.now());
    draft.state = 'creating';
    try {
      const result = await this.write(firestore, uid, email, privateKey, draft.built);
      draft.state = 'done';
      draft.finishedAt = Date.now();
      draft.result = result;
      return result;
    } catch (e) {
      if (e instanceof UncleanFailure) {
        draft.state = 'failed';
        draft.finishedAt = Date.now();
        draft.failure = `${e.message}（この下書きでは作り直しません。一覧を確かめてから、必要なら下書きから作り直してください）`;
      } else {
        draft.state = 'ready';
      }
      throw e;
    }
  }

  private async write(firestore: Firestore, uid: string, email: string, privateKey: string, built: BuiltSurvey): Promise<CreateResult> {
    const myPublicKey = await this.myPublicKey(firestore, uid, privateKey);
    const projectId = ulid();
    const dek = await generateKeyPair();
    const projectRef = doc(firestore, 'projects', projectId);
    const body = {
      name: built.name,
      abstract: built.abstract,
      members: [{ uid, email: email.trim().toLowerCase(), verified: 'OK', role: 'OWNER' }],
      cryptoScheme: 'dek',
    };
    let step = 'プロジェクトの作成';
    let projectWritten = false;
    try {
      await withTimeout(setDoc(projectRef, {
        ownerUid: uid,
        adminsUid: [uid],
        membersUid: [uid],
        encdata: await encryptWithDEK(body, dek.publicKey),
        encryptedAt: Timestamp.now(),
        cryptoScheme: 'dek',
        dekPublicKey: dek.publicKey,
      }));
      projectWritten = true;

      step = '暗号化キーの保存';
      await withTimeout(setDoc(doc(firestore, 'projects', projectId, 'keys', uid), {
        encDek: await authEncryptWithKeys(dek.privateKey, privateKey, myPublicKey),
        wrapperUid: uid,
        encryptedAt: Timestamp.now(),
      }));

      step = '設定（地図・レイヤ）の保存';
      const settingsAt = Timestamp.now();
      await withTimeout(setDoc(doc(firestore, 'projects', projectId, 'settings', 'default'), {
        editorUid: uid,
        encdata: await encryptWithDEK({ ...built.settings, updatedAt: toLegacyDate(settingsAt) }, dek.publicKey),
        encryptedAt: settingsAt,
      }));

      const records = built.area && built.areaLayerId ? areaRecords(built.area, built.areaName, uid, Date.now()) : [];
      if (records.length > 0 && built.areaLayerId) {
        step = '調査範囲の保存';
        await withTimeout(setDoc(doc(collection(firestore, 'projects', projectId, 'data')), {
          layerId: built.areaLayerId,
          userId: uid,
          permission: 'COMMON',
          encdata: await encryptWithDEK({ data: records }, dek.publicKey),
          encryptedAt: Timestamp.now(),
          chunkIndex: 0,
          chunkCount: 1,
          cryptoScheme: 'dek',
        }));
      }

      step = '書いた内容の確認';
      await withTimeout(this.verify(firestore, projectId, uid, privateKey, myPublicKey, dek, built, records.map((r) => r.id)), 2 * STEP_TIMEOUT_MS);

      return {
        projectId,
        name: built.name,
        layers: built.settings.layers
          .filter((l) => l.id !== 'memo' && l.id !== 'track')
          .map((l) => ({ name: l.name, layerId: l.id, type: l.type })),
        surveyAreaRecords: records.length,
        next:
          'EcorisMapのアプリでプロジェクト一覧を開き直すと表示されます（一覧の更新が必要なことがあります）。メンバーの追加はアプリのプロジェクト編集から行ってください',
      };
    } catch (e) {
      const timedOut = e instanceof StepTimeoutError;
      // 時間切れのときは、書き込みがまだ届いていないだけかもしれない（プロジェクトの文書が後から届く）。消す要求も出しておく
      const mayExist = projectWritten || timedOut;
      let cleanup = '';
      let clean = !mayExist;
      if (mayExist) {
        try {
          // 未送信の書き込みの後ろに並ぶので、回線が戻れば「作成 → 削除」の順に届く
          await withTimeout(deleteDoc(projectRef));
          cleanup = '作りかけのプロジェクトは削除しました';
          clean = true;
        } catch {
          cleanup =
            `作りかけのプロジェクト（ID: ${projectId}）を削除できたか確かめられませんでした。回線が戻ると自動で削除される見込みですが、` +
            'アプリのプロジェクト一覧に「' + built.name + '」が残っていたら削除してください';
        }
      }
      const reason =
        e instanceof ConnectorError ? `: ${e.message}` : timedOut ? '（応答がありません。回線を確かめてください）' : (() => {
          console.error('[ecorismap-connector] create', step, e);
          const code = (e as { code?: string }).code;
          return code ? `（${code}）` : '';
        })();
      const message = `${step}で失敗しました${reason}。${cleanup}`;
      throw clean ? new ConnectorError(message) : new UncleanFailure(message);
    }
  }

  /** 書いたものを読み戻し、アプリと同じ手順で開けて、書いた内容と同じであることを確かめる。 */
  private async verify(
    firestore: Firestore,
    projectId: string,
    uid: string,
    privateKey: string,
    myPublicKey: string,
    dek: { publicKey: string; privateKey: string },
    built: BuiltSurvey,
    recordIds: string[]
  ) {
    const fs = (await getDoc(doc(firestore, 'projects', projectId))).data() as ProjectFS | undefined;
    if (!fs || fs.ownerUid !== uid || fs.dekPublicKey !== dek.publicKey || fs.cryptoScheme !== 'dek' || !fs.membersUid.includes(uid)) {
      throw new ConnectorError('プロジェクトの文書が書いた内容と一致しません');
    }
    const key = (await getDoc(doc(firestore, 'projects', projectId, 'keys', uid))).data() as ProjectKeyFS | undefined;
    if (!key) throw new ConnectorError('暗号化キーが保存されていません');
    const opened = await authDecryptWithKeys(key.encDek, privateKey, [myPublicKey]);
    if (opened !== dek.privateKey || !(await isDEKKeyPair(opened, fs.dekPublicKey))) throw new ConnectorError('暗号化キーを開けませんでした');
    const projectBody = await decryptWithDEK<{ name?: string }>(fs.encdata, opened);
    if (projectBody.name !== built.name) throw new ConnectorError('プロジェクト名を読み戻せませんでした');
    const settingsFS = (await getDoc(doc(firestore, 'projects', projectId, 'settings', 'default'))).data() as ProjectSettingsFS | undefined;
    if (!settingsFS) throw new ConnectorError('設定が保存されていません');
    const { updatedAt: _updatedAt, ...settings } = await decryptWithDEK<Record<string, unknown>>(settingsFS.encdata, opened);
    if (stableJson(settings) !== stableJson(built.settings)) throw new ConnectorError('設定を読み戻した内容が一致しません');
    if (built.areaLayerId && recordIds.length > 0) {
      const snap = await getDocs(query(collection(firestore, 'projects', projectId, 'data'), where('layerId', '==', built.areaLayerId)));
      const ids: string[] = [];
      for (const d of snap.docs) {
        const data = d.data() as DataFS;
        const decoded = await decryptWithDEK<{ data: { id: string }[] }>(data.encdata, opened);
        ids.push(...decoded.data.map((r) => r.id));
      }
      if (stableJson([...ids].sort()) !== stableJson([...recordIds].sort())) throw new ConnectorError('調査範囲を読み戻した内容が一致しません');
    }
  }
}
