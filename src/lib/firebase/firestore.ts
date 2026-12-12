import {
  DataFS,
  DataType,
  LocationType,
  MemberLocationType,
  PermissionType,
  PositionFS,
  ProjectDataType,
  ProjectFS,
  ProjectKeyFS,
  ProjectSettingsFS,
  ProjectSettingsType,
  ProjectType,
  RecordType,
  UpdateProjectFS,
} from '../../types';
//@ts-ignore
import sizeof from 'firestore-size';
import obj_sizeof from 'object-sizeof';
// DEKのラップ/アンラップは公開鍵台帳（publicKeys/{uid}）を使う
import { wrapDEKForMember, unwrapDEK } from '../crypto';
import { decodePlain, encodePlain } from '../crypto/plainCodec';
import { clearPublicKeyLedgerCache, getPublicKeyFromLedger } from './publicKeys';
import { createProjectDEK, encryptWithDEK, decryptWithDEK, isDEKKeyPair, ExportedDEK } from '../virgilsecurity/dek';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import {
  auth,
  collection,
  deleteDoc,
  doc,
  firestore,
  functions,
  getDoc,
  getDocs,
  getDocsFromServer,
  getDocFromServer,
  getDocFromCache,
  httpsCallable,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  firebaseReady,
} from './firebase';
import { t } from '../../i18n/config';
import { perfCount, perfTime, perfWall } from '../../utils/perfLog';

// ============================================================================
// 暗号方式の分岐とDEK（エンベロープ暗号）の鍵管理
//
// enc/dec はプロジェクトの暗号方式に応じて分岐する:
//  - 'dek': プロジェクト毎のDEK公開鍵で暗号化し、DEK秘密鍵を各メンバーの公開鍵で
//    ラップして projects/{id}/keys/{uid} に保存する。任意の管理者がメンバーを追加できる。
//  - 'plain': 暗号なしモード（FUNC_ENCRYPTION=false。エミュレータにつないだ開発・E2E）。gzip のみ。
//  - 'legacy': 0.7.0 までの Virgil グループ暗号。この版は Virgil と通信しないので読み書きできない。
//    （本番の旧方式プロジェクトは 2026-12 に全件を新方式へ移した。残っていても「開けない」として扱う）
// crypto層（dek.ts）は純粋に保ち、Firestore結合（keys読み取り・方式判別）はここに置く。
// ============================================================================

type ProjectCrypto = {
  scheme: 'dek' | 'plain' | 'legacy';
  ownerUid?: string;
  dekPublicKey?: string;
  dekPrivateKey?: string;
};
const projectCryptoCache = new Map<string, ProjectCrypto>();

/**
 * プロジェクトの暗号情報キャッシュをクリア（ログアウト・鍵の再共有の後などに呼ぶ）。
 * projectId を渡すと、そのプロジェクトの分だけ消す（プロジェクトを開くとき。ほかのプロジェクトの鍵まで捨てると、
 * 次の一覧の取得で全プロジェクトの鍵の開封をやり直すことになる）
 */
export const clearProjectCryptoCache = (projectId?: string) => {
  if (projectId === undefined) projectCryptoCache.clear();
  else projectCryptoCache.delete(projectId);
};

/** 既知のDEKをキャッシュへ事前登録する（新規作成・移行直後に enc が即使えるように）。 */
export const setProjectCryptoCache = (projectId: string, crypto: ProjectCrypto) => {
  projectCryptoCache.set(projectId, crypto);
};

/**
 * 現在ユーザー宛ての keys/{uid} を読み、unwrap してDEK秘密鍵(base64)を得る。無ければ undefined。
 * dekPublicKey を渡した場合、開封した秘密鍵がそれと対でなければ採用しない（undefined）。
 * keys/{ownerUid} はメンバーも書けるため、偽のDEKを受け入れてキャッシュ・他メンバーへ再配布しないための照合。
 */
const loadProjectDEKForCurrentUser = async (projectId: string, dekPublicKey?: string): Promise<string | undefined> => {
  const uid = auth?.currentUser?.uid;
  if (!uid) return undefined;
  const keyRef = doc(firestore, 'projects', projectId, 'keys', uid);

  /** ラップを開封し、プロジェクトのDEK公開鍵と対かを確かめる。使えなければ undefined */
  const openKey = async (keyData: ProjectKeyFS): Promise<string | undefined> => {
    const dekPrivateKey = await perfTime('crypto: unwrapDEK (total)', () =>
      unwrapDEK(keyData.encDek, keyData.wrapperUid, toDate(keyData.encryptedAt))
    );
    if (
      dekPrivateKey !== undefined &&
      dekPublicKey !== undefined &&
      !(await perfTime('crypto: isDEKKeyPair', () => isDEKKeyPair(dekPrivateKey, dekPublicKey)))
    ) {
      console.warn(`DEK in keys/${uid} does not match the project's dekPublicKey: ${projectId}`);
      return undefined;
    }
    return dekPrivateKey;
  };

  // 先に端末のキャッシュにある keys/{uid} を試す。スマホ版は読み取り1回に100ミリ秒ほどかかり、一覧の取得では
  // プロジェクトの数だけ読むことになるため。キャッシュにあるのは包まれたままの鍵で、開封には端末の秘密鍵が要る。
  // 包んだ人の署名はサーバーの台帳で確かめ、DEK公開鍵とも照合するので、古い・書き換えられたラップは採用されない。
  // 開けなければ（自分の鍵を作り直して再共有を受けたあと等）、サーバーから読み直す
  let cachedKeyData: ProjectKeyFS | undefined;
  try {
    const cachedSnap = await perfTime('crypto: getDocFromCache keys/{uid}', () => getDocFromCache(keyRef));
    cachedKeyData = cachedSnap.data() as ProjectKeyFS | undefined;
  } catch {
    // キャッシュに無い（Web版は常に無い）: サーバーから読む
  }
  if (cachedKeyData !== undefined) {
    const dekPrivateKey = await openKey(cachedKeyData);
    if (dekPrivateKey !== undefined) return dekPrivateKey;
  }

  const snap = await perfTime('crypto: getDoc keys/{uid}', () => getDoc(keyRef));
  const keyData = snap.data() as ProjectKeyFS | undefined;
  if (!keyData) return undefined;
  // キャッシュと同じラップなら、開けないことは分かっている（再共有待ち）。開封をやり直さない
  if (
    cachedKeyData !== undefined &&
    cachedKeyData.encDek === keyData.encDek &&
    cachedKeyData.wrapperUid === keyData.wrapperUid
  ) {
    return undefined;
  }
  return openKey(keyData);
};

/** プロジェクト doc の平文フィールドのうち、暗号方式の判別とDEKの照合に使うもの */
type KnownProjectCrypto = Pick<ProjectFS, 'cryptoScheme' | 'ownerUid' | 'dekPublicKey'>;

/**
 * プロジェクトの暗号方式とDEK鍵を取得（キャッシュ付き）。
 * known: 呼び出し元がサーバーから読んだばかりのプロジェクト doc を持っているときに渡す。
 *   渡すと、同じ doc の読み直しをしない（一覧の取得では件数ぶんの読み取りが減る）。
 */
// 取得中の暗号情報。プロジェクトを開くときは設定・共通・公開・個人・テンプレートの復号が同時に始まるので、
// 同じプロジェクトの鍵の取得（doc の読み取りと開封）を1回にまとめる
const inflightProjectCrypto = new Map<string, Promise<ProjectCrypto>>();

const getProjectCrypto = async (projectId: string, known?: KnownProjectCrypto): Promise<ProjectCrypto> => {
  // 暗号なしモードでは常に gzip のみ
  if (!FUNC_ENCRYPTION) return { scheme: 'plain' };
  const cached = projectCryptoCache.get(projectId);
  if (cached) return cached;
  const inflight = inflightProjectCrypto.get(projectId);
  if (inflight) return inflight;
  const promise = loadProjectCrypto(projectId, known);
  inflightProjectCrypto.set(projectId, promise);
  const release = () => {
    if (inflightProjectCrypto.get(projectId) === promise) inflightProjectCrypto.delete(projectId);
  };
  promise.then(release, release);
  return promise;
};

const loadProjectCrypto = async (projectId: string, known?: KnownProjectCrypto): Promise<ProjectCrypto> => {
  let pdata: KnownProjectCrypto | undefined = known;
  if (pdata === undefined) {
    const snap = await perfTime('crypto: getDoc projects/{id} (cache miss)', () =>
      getDoc(doc(firestore, 'projects', projectId))
    );
    pdata = snap.data() as ProjectFS | undefined;
  }
  // 旧方式は負キャッシュしない（別の端末で新方式へ移されたあと、古い判定のまま「開けない」にしないため）
  if (pdata?.cryptoScheme !== 'dek') return { scheme: 'legacy', ownerUid: pdata?.ownerUid };
  // dek: 公開鍵は平文、秘密鍵は keys/{uid} を unwrap して取得
  const dekPrivateKey = await loadProjectDEKForCurrentUser(projectId, pdata.dekPublicKey);
  const crypto: ProjectCrypto = { scheme: 'dek', ownerUid: pdata.ownerUid, dekPublicKey: pdata.dekPublicKey, dekPrivateKey };
  // 開封失敗（キーリセット後・再共有待ち等）を負キャッシュすると、キャッシュをクリアできるのが
  // ログアウトとプロジェクトを開く操作しかなく、再共有後も一覧再取得で回復できなくなる。
  // 失敗時はキャッシュせず、次回の dec で keys/{uid} を再unwrapさせる。
  if (dekPrivateKey !== undefined) {
    projectCryptoCache.set(projectId, crypto);
  }
  return crypto;
};

/** 方式分岐つき暗号化。 */
const enc = async (data: unknown, _userId: string, projectId: string): Promise<string[]> => {
  const crypto = await getProjectCrypto(projectId);
  if (crypto.scheme === 'plain') return encodePlain(data);
  if (crypto.scheme === 'dek') {
    if (!crypto.dekPublicKey) throw new Error('DEK public key not available');
    return encryptWithDEK(data, crypto.dekPublicKey);
  }
  // 旧方式のプロジェクトへは書き込めない（書けば、誰にも読めない記録になる）
  throw new Error('legacy group encryption is no longer supported');
};

/**
 * 方式分岐つき復号（復号できなければ undefined）。
 * DEKで開けない記録（鍵の再共有待ち、または旧方式のまま残った記録）は undefined を返す。
 */
const dec = async <T>(
  _encryptedAt: Date,
  encdata: string[],
  _userId: string,
  projectId: string,
  known?: KnownProjectCrypto
): Promise<T | undefined> => {
  const crypto = await getProjectCrypto(projectId, known);
  if (crypto.scheme === 'plain') {
    try {
      return decodePlain(encdata) as T;
    } catch (e) {
      console.log('[dec] plain decode error', e);
      return undefined;
    }
  }
  if (crypto.scheme !== 'dek' || !crypto.dekPrivateKey) return undefined;
  try {
    // try内でawaitしないと復号エラーをcatchできない（rejectされたPromiseをそのまま返してしまう）。
    const dekPrivateKey = crypto.dekPrivateKey;
    return await perfTime('crypto: decryptWithDEK', () => decryptWithDEK<T>(encdata, dekPrivateKey));
  } catch (e) {
    return undefined;
  }
};

/** 位置情報（position/{uid}）の暗号化ペイロード。uploadCurrentPosition が書く形 */
type PositionPayload = Pick<MemberLocationType, 'icon' | 'coords'>;

/** 方式分岐つき復号の公開ラッパー（firestore.ts 外から使う場合。使っているのはメンバーの現在位置の復号だけ）。 */
export const decryptProjectData = (
  encryptedAt: Date,
  encdata: string[],
  userId: string,
  projectId: string
): Promise<PositionPayload | undefined> => dec<PositionPayload>(encryptedAt, encdata, userId, projectId);

/**
 * DEK秘密鍵を各メンバーの公開鍵でラップし、keys/{uid} に書く内容を作る（書き込みはしない）。
 * 退会済み（Virgilカード失効・台帳削除済み）のメンバーは公開鍵が無くラップ不能なのでスキップする
 * （元々復号できないアカウントで、失敗扱いにすると移行全体が止まる）。それ以外のエラーは投げる。
 */
const wrapDEKForMembers = async (
  dekPrivateKey: string,
  memberUids: string[],
  wrapperUid: string
): Promise<{ uid: string; keyFS: ProjectKeyFS }[]> => {
  const encryptedAt = Timestamp.now();
  const wrapped: { uid: string; keyFS: ProjectKeyFS }[] = [];
  for (const uid of memberUids) {
    let encDek: string;
    try {
      encDek = await wrapDEKForMember(dekPrivateKey, uid);
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'name' in e && e.name === 'UsersNotFoundError') {
        console.warn('[wrapDEKForMembers] 公開鍵が無いメンバーをスキップ:', uid);
        continue;
      }
      throw e;
    }
    wrapped.push({ uid, keyFS: { encDek, wrapperUid, encryptedAt } });
  }
  return wrapped;
};

/**
 * 生成済みDEKを全メンバーの公開鍵でラップして projects/{id}/keys/{uid} に保存する。
 * プロジェクト doc 作成後に呼ぶこと（Rulesが project の adminsUid/membersUid を参照するため）。
 */
export const distributeProjectDEK = async (
  projectId: string,
  memberUids: string[],
  dek: ExportedDEK,
  wrapperUid: string
): Promise<{ isOK: boolean; message: string }> => {
  try {
    const wrapped = await wrapDEKForMembers(dek.privateKey, memberUids, wrapperUid);
    const batch = writeBatch(firestore);
    for (const { uid, keyFS } of wrapped) {
      batch.set(doc(firestore, 'projects', projectId, 'keys', uid), keyFS);
    }
    await batch.commit();
    return { isOK: true, message: '' };
  } catch (e) {
    console.log('[distributeProjectDEK] error', e);
    return { isOK: false, message: t('hooks.message.failAddGroupMembers') };
  }
};

/**
 * 管理者が新メンバーを追加する: 既存DEKを取得し、新メンバーの公開鍵でラップして keys/{newUid} を書く。
 * オーナー不要（DEKを開封できる任意の管理者が実行可能）。
 * requireCurrentMember: 再共有（既存メンバー宛ての鍵の作り直し）では true を渡す。古い候補リストのまま
 *   除名とすれ違うと、除名済みの uid に鍵を作り直してしまうため、サーバーの membersUid に居るかを確かめる。
 *   メンバー追加はプロジェクト保存（membersUid 更新）より先に呼ばれるので、既定（false）では確かめない。
 */
export const addMemberKey = async (
  projectId: string,
  newMemberUid: string,
  options: { requireCurrentMember?: boolean } = {}
): Promise<{ isOK: boolean; message: string }> => {
  try {
    const wrapperUid = auth?.currentUser?.uid;
    if (!wrapperUid) return { isOK: false, message: t('hooks.message.pleaseLogin') };
    if (options.requireCurrentMember) {
      const pdata = (await getDoc(doc(firestore, 'projects', projectId))).data() as ProjectFS | undefined;
      if (!pdata?.membersUid?.includes(newMemberUid)) {
        console.warn('[addMemberKey] 宛先がプロジェクトのメンバーではないため中止:', newMemberUid);
        return { isOK: false, message: t('hooks.message.failReshareKey') };
      }
    }
    const crypto = await getProjectCrypto(projectId);
    if (crypto.scheme !== 'dek' || !crypto.dekPrivateKey) {
      return { isOK: false, message: t('hooks.message.failGetDekForReshare') };
    }
    const encDek = await wrapDEKForMember(crypto.dekPrivateKey, newMemberUid);
    const keyFS: ProjectKeyFS = { encDek, wrapperUid, encryptedAt: Timestamp.now() };
    await setDoc(doc(firestore, 'projects', projectId, 'keys', newMemberUid), keyFS);
    return { isOK: true, message: '' };
  } catch (e) {
    console.log('[addMemberKey] error', e);
    return { isOK: false, message: t('hooks.message.failAddGroupMembers') };
  }
};

/** メンバーのDEKコピーを削除する（メンバー削除時。真の失効にはDEKローテーションが別途必要）。 */
export const removeMemberKey = async (
  projectId: string,
  uid: string
): Promise<{ isOK: boolean; message: string }> => {
  try {
    await deleteDoc(doc(firestore, 'projects', projectId, 'keys', uid));
    return { isOK: true, message: '' };
  } catch (e) {
    console.log('[removeMemberKey] error', e);
    return { isOK: false, message: '' };
  }
};

export const getUidByEmail = async (email: string) => {
  try {
    await firebaseReady;
    const getUid = httpsCallable(functions, 'getUidByEmail');
    const { data } = await getUid({ email: email });
    if (data === null) throw new Error(t('common.message.failGetUids'));
    return data as string;
  } catch {
    throw new Error(t('common.message.failGetUids'));
  }
};

export const getUidsByEmails = async (emails: string[]) => {
  try {
    await firebaseReady;
    const getUids = httpsCallable(functions, 'getUidsByEmails');
    // Functions側の1リクエスト上限(50件)に合わせてチャンク分割する
    const CHUNK_SIZE = 50;
    const results: (string | null)[] = [];
    for (let i = 0; i < emails.length; i += CHUNK_SIZE) {
      const { data } = await getUids({ emails: emails.slice(i, i + CHUNK_SIZE) });
      results.push(...(data as (string | null)[]));
    }
    return results;
  } catch (e) {
    throw new Error(t('common.message.failGetUids'));
  }
};

// 署名付きタイル配信の署名取得。どのURLが署名を要するかの判定はFunctions側にあるので、
// アプリはタイル/スタイル/PDFのURLをそのまま渡して、3分類の応答を受け取る。
export const getTileSignatures = async (urls: string[]) => {
  await firebaseReady;
  const call = httpsCallable(functions, 'getTileSignatures');
  // Functions側の1リクエスト上限(100件)に合わせてチャンク分割する
  const CHUNK_SIZE = 100;
  const merged = {
    signatures: {} as { [url: string]: string },
    unsigned: [] as string[],
    denied: [] as string[],
    expires: 0,
  };
  for (let i = 0; i < urls.length; i += CHUNK_SIZE) {
    const { data } = await call({ urls: urls.slice(i, i + CHUNK_SIZE) });
    const chunk = data as {
      signatures: { [url: string]: string };
      unsigned: string[];
      denied: string[];
      expires: number;
    };
    Object.assign(merged.signatures, chunk.signatures);
    merged.unsigned.push(...chunk.unsigned);
    merged.denied.push(...chunk.denied);
    // チャンクごとにexpiresは僅かにずれる。短い方に寄せて期限切れを避ける
    merged.expires = merged.expires === 0 ? chunk.expires : Math.min(merged.expires, chunk.expires);
  }
  return merged;
};

export const getAllProjects = async (
  uid: string,
  excludeMember = false,
  includeArchived = false,
  // deferSettingsUpdatedAt: 設定の更新日時（settingsEncryptedAt）を取らずに返す。件数ぶんの読み取りが要り、
  //   スマホ版では数秒かかるので、一覧の表示を待たせたくない呼び出し元は getSettingsUpdatedAtMap で後から取る
  options: { deferSettingsUpdatedAt?: boolean } = {}
) => {
  // const perfStart = performance.now();
  try {
    let q;
    if (excludeMember) {
      q = query(collection(firestore, 'projects'), where('ownerUid', '==', uid));
    } else {
      q = query(collection(firestore, 'projects'), where('membersUid', 'array-contains', uid));
    }

    // 常にサーバーから最新データを取得（プロジェクト一覧は最新情報が重要）
    // const firebaseStart = performance.now();
    const querySnapshot = await perfWall('1. list query (getDocsFromServer)', () => getDocsFromServer(q));
    // const firebaseEnd = performance.now();
    // console.log(`[PERF] Firebase getDocsFromServer: ${(firebaseEnd - firebaseStart).toFixed(0)}ms (${querySnapshot.docs.length} projects)`);

    // アーカイブ済みは平文フィールド archived で判別できるので、includeArchived が false のときは
    // 設定取得(getSettingsUpdatedAt: 1読み取り/件)と復号(dec)の対象から外し、読み込みコストを下げる。
    // ※ where('archived','==',false) はレガシーdoc(フィールド無し)が該当せず複合インデックスも要るため、
    //   安価なdoc一覧クエリの結果をクライアント側の平文フィルタで振り分ける。
    const targetDocs = includeArchived
      ? querySnapshot.docs
      : querySnapshot.docs.filter((docSnapshot) => (docSnapshot.data() as ProjectFS).archived !== true);

    // 設定取得と復号化を並列で実行（全プラットフォーム共通）

    // 1. 設定の更新日時を全並列で取得
    // const settingsStart = performance.now();
    const settingsResults: (Date | undefined)[] = options.deferSettingsUpdatedAt
      ? []
      : await perfWall(`2. settings updatedAt x${targetDocs.length} (parallel)`, () =>
          Promise.all(
            targetDocs.map((docSnapshot) =>
              perfTime('settings: getSettingsUpdatedAt', () => getSettingsUpdatedAt(docSnapshot.id))
            )
          )
        );
    // const settingsEnd = performance.now();
    // console.log(`[PERF] Settings fetch (parallel): ${(settingsEnd - settingsStart).toFixed(0)}ms`);

    // 2. 設定取得完了後、復号化を並列で実行
    // const decryptStart = performance.now();
    // 読めなかった理由は方式で違う: 新方式は自分宛ての鍵が無い（再共有待ち）、旧方式はこの版では開けない
    let unreadableDekCount = 0;
    const unreadableGroupIds: string[] = [];
    const result = targetDocs.map(async (docSnapshot, index) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { encdata, ownerUid, encryptedAt, license, storage, cryptoScheme, dekPublicKey, archived, ...others } =
        docSnapshot.data() as ProjectFS;
      // 旧方式（Virgilのグループ暗号）は、この版では復号を試みない（Virgilと通信しないため）。
      // 暗号なしモードは方式の印が無いので、そのまま復号（gzipの展開）する
      const isDekProject = cryptoScheme === 'dek';
      // 一覧のクエリで読んだばかりの平文フィールドを渡し、プロジェクト doc の読み直しを省く
      const known: KnownProjectCrypto = { cryptoScheme, ownerUid, dekPublicKey };
      const data =
        isDekProject || !FUNC_ENCRYPTION
          ? await dec<Partial<ProjectType>>(toDate(encryptedAt), encdata, ownerUid, docSnapshot.id, known)
          : undefined;
      if (data === undefined) {
        if (isDekProject) unreadableDekCount++;
        else unreadableGroupIds.push(docSnapshot.id);
        return undefined;
      } else {
        // 復号ペイロード(data)は管理者なら誰でも書けるため、id/ownerUid/storage などの
        // 平文由来フィールドは必ずスプレッドの後に置き、ペイロード側の同名キーで上書きされないようにする。
        return {
          ...data,
          ...others,
          id: docSnapshot.id,
          ownerUid,
          storage: storage ?? { count: 0 },
          encryptedAt: toDate(encryptedAt),
          cryptoScheme: cryptoScheme ?? 'group',
          archived: archived ?? false,
          // 事前に取得した設定の更新日時を使用
          settingsEncryptedAt: settingsResults[index],
        } as ProjectType;
      }
    });

    const projects = await perfWall(`3. key + decrypt x${targetDocs.length} (parallel)`, () => Promise.all(result));
    // const decryptEnd = performance.now();
    // console.log(`[PERF] Decrypt all projects: ${(decryptEnd - decryptStart).toFixed(0)}ms`);

    // const perfEnd = performance.now();
    // console.log(`[PERF] === getAllProjects TOTAL: ${(perfEnd - perfStart).toFixed(0)}ms ===`);

    if (projects.includes(undefined)) {
      const filteredProjects = projects.filter((v): v is ProjectType => v !== undefined);
      const messages: string[] = [];
      if (unreadableDekCount > 0) messages.push(t('common.message.cannotLoadProject'));
      if (unreadableGroupIds.length > 0) {
        messages.push(t('common.message.cannotLoadLegacyProject', { num: unreadableGroupIds.length }));
      }
      // unreadableGroupIds: 旧方式のままで、この版では開けないプロジェクト
      return { isOK: true, message: messages.join('\n\n'), projects: filteredProjects, unreadableGroupIds };
    }
    return { isOK: true, message: '', projects: projects as ProjectType[] };
  } catch (error) {
    console.log(error);
    throw new Error(t('common.message.failGetProjects'));
  }
};

export const addProject = async (project: ProjectType) => {
  // doc を作った後で失敗したら消す。残すと、やり直しは新しいDEKで同じ doc に書くため Rules（keepsDekPublicKey）で
  // 必ず拒否され、鍵が配られていなければ誰も復号できず一覧から開けも消せもしない doc が残る
  let createdDocId: string | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, ownerUid, adminsUid, membersUid, storage, settingsEncryptedAt, ...others } = project;

    // 新規プロジェクトはエンベロープ暗号（DEK）方式で作成する
    if (FUNC_ENCRYPTION) {
      const dek = await createProjectDEK();
      // enc が即DEKを使えるようキャッシュへ事前登録
      setProjectCryptoCache(id, { scheme: 'dek', ownerUid, dekPublicKey: dek.publicKey, dekPrivateKey: dek.privateKey });
      const encdata = await enc(others, ownerUid, id);
      const projectFS: ProjectFS = {
        ownerUid,
        adminsUid,
        membersUid,
        encdata,
        encryptedAt: Timestamp.now(),
        cryptoScheme: 'dek',
        dekPublicKey: dek.publicKey,
      };
      await setDoc(doc(firestore, 'projects', id), projectFS);
      createdDocId = id;
      // プロジェクト doc 作成後に keys を配布（Rulesが project の adminsUid/membersUid を参照するため）
      const distRes = await distributeProjectDEK(id, membersUid, dek, ownerUid);
      if (!distRes.isOK) {
        await discardCreatedProject(id);
        return { isOK: false, message: distRes.message };
      }
      return { isOK: true, message: '' };
    }

    // 暗号なしモード（gzipのみ）
    const encdata = await enc(others, ownerUid, id);
    const projectFS: ProjectFS = {
      ownerUid,
      adminsUid,
      membersUid,
      encdata,
      encryptedAt: Timestamp.now(),
    };
    await setDoc(doc(firestore, 'projects', id), projectFS);
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    if (createdDocId !== undefined) await discardCreatedProject(createdDocId);
    else projectCryptoCache.delete(project.id);
    return { isOK: false, message: t('firebase.message.failAddProject') };
  }
};

/**
 * 作成途中で失敗したプロジェクトを消し、暗号情報のキャッシュも捨てる（keys は Functions が連鎖削除する）。
 * 消せなくても呼び出し元には作成失敗を返すので、ここでは投げない。
 */
export const discardCreatedProject = async (projectId: string) => {
  projectCryptoCache.delete(projectId);
  // 削除は待たない。圏外だと Firestore の書き込みはサーバーが応答するまで resolve せず、作成画面の Loading が
  // 回線が戻るまで消えなくなる。書き込みは端末内のキューに積まれ、回線が戻れば反映される
  deleteDoc(doc(firestore, 'projects', projectId)).catch((e: unknown) => {
    console.log('[addProject] failed to discard partially created project', e);
  });
};

export const updateProject = async (project: ProjectType) => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, ownerUid, adminsUid, membersUid, storage, settingsEncryptedAt, ...others } = project;
    const encdata = await enc(others, ownerUid, id);
    const encryptedAt = Timestamp.now();
    const updateProjectFS: UpdateProjectFS = {
      adminsUid,
      membersUid,
      encdata,
      encryptedAt,
    };
    await updateDoc(doc(firestore, 'projects', id), updateProjectFS);
    // 手元のプロジェクトにも書いた時刻を持たせる。持たせないと、続けて保存したとき自分の保存を
    // 「ほかの端末の更新」と取り違える（getProjectEncryptedAt との照合）
    return { isOK: true, message: '', encryptedAt: toDate(encryptedAt) };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('firebase.message.failUpdateProject'), encryptedAt: undefined };
  }
};

/**
 * クラウドにあるプロジェクトの encryptedAt（プロジェクト情報を最後に書いた時刻）。キャッシュではなくサーバーから読む。
 * プロジェクト一覧は端末に保存した内容から出るため、そこから開いた編集画面は古いことがある。保存の前にこれと比べ、
 * ほかの端末で更新されていたら上書きしない。exists=false は削除済みか、もう読めない（メンバーから外された）
 */
export const getProjectEncryptedAt = async (
  projectId: string
): Promise<{ isOK: boolean; exists: boolean; encryptedAt?: Date }> => {
  try {
    const snapshot = await getDocFromServer(doc(firestore, 'projects', projectId));
    if (!snapshot.exists()) return { isOK: true, exists: false };
    const data = snapshot.data() as ProjectFS;
    return { isOK: true, exists: true, encryptedAt: data.encryptedAt ? toDate(data.encryptedAt) : undefined };
  } catch (error) {
    // 削除済みの doc も、メンバーから外されたプロジェクトも、Rules では読めず権限エラーになる。
    // どちらも「もうこの内容では保存できない」ので、通信の失敗とは分けて返す
    if (String((error as { code?: string })?.code ?? '').includes('permission-denied')) {
      return { isOK: true, exists: false };
    }
    console.log(error);
    return { isOK: false, exists: false };
  }
};

// プロジェクトのアーカイブ／復元。
// archived は平文フィールドなので encdata を再暗号化せず、フラグだけを更新する（安価）。
export const archiveProject = async (projectId: string) => {
  try {
    await updateDoc(doc(firestore, 'projects', projectId), { archived: true });
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('firebase.message.failUpdateProject') };
  }
};

export const unarchiveProject = async (projectId: string) => {
  try {
    await updateDoc(doc(firestore, 'projects', projectId), { archived: false });
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('firebase.message.failUpdateProject') };
  }
};

// 復号処理を伴わずにオーナーのプロジェクトIDだけを取得する。
// アカウント削除時のStorage掃除用（復号に失敗するプロジェクトも漏らさないため）。
export const getOwnedProjectIds = async (uid: string) => {
  try {
    const q = query(collection(firestore, 'projects'), where('ownerUid', '==', uid));
    const querySnapshot = await getDocs(q);
    return { isOK: true, message: '', ids: querySnapshot.docs.map((v) => v.id) };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('common.message.failGetProjects'), ids: undefined };
  }
};

export const deleteAllProjects = async (uid: string) => {
  const deletedIds = [];
  try {
    const q = query(collection(firestore, 'projects'), where('ownerUid', '==', uid));
    const querySnapshot = await getDocs(q);
    for (const v of querySnapshot.docs) {
      //projectを削除するとfunctionsがトリガーされsubcollectionも削除する
      const projectRef = doc(firestore, 'projects', v.id);
      await deleteDoc(projectRef);
      deletedIds.push(v.id);
    }
    return { isOK: true, message: '', deletedIds };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('firebase.message.failDeleteProject'), deletedIds: undefined };
  }
};

export const deleteProject = async (projectId: string) => {
  try {
    // ドキュメント参照を作成
    const projectRef = doc(firestore, 'projects', projectId);
    // ドキュメント削除（Cloud Functions 側で subcollection も削除される想定）
    await deleteDoc(projectRef);
    return { isOK: true, message: '' };
  } catch (error) {
    console.error('プロジェクト削除エラー:', error);
    return { isOK: false, message: t('firebase.message.failDeleteProject') };
  }
};

export const deleteAllData = async (projectId: string) => {
  try {
    // 1. サブコレクション 'data' への参照を取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    // 2. 全ドキュメントを取得
    const querySnapshot = await getDocs(dataCol);
    if (querySnapshot.empty) {
      return { isOK: true, message: '' };
    }

    // 3. バッチ上限に収まるよう分割して一括削除
    await deleteDocsInBatches(querySnapshot.docs);

    return { isOK: true, message: '' };
  } catch (error) {
    console.error('データ削除エラー:', error);
    return { isOK: false, message: t('CloudDataManagement.message.failDeleteData') };
  }
};
export const deleteData = async (
  projectId: string,
  layerId: string,
  permission?: PermissionType | 'TEMPLATE',
  userId?: string
) => {
  try {
    // ベースのコレクション参照
    const dataCol = collection(firestore, 'projects', projectId, 'data');

    // クエリを動的に組み立て
    let q;
    if (permission === 'TEMPLATE') {
      // テンプレートを含めて削除
      q = query(dataCol, where('layerId', '==', layerId), where('permission', '==', 'TEMPLATE'));
    } else if (permission !== undefined && userId === undefined) {
      // 全員の、指定した権限のデータだけを削除（他の権限のメンバーのデータは残す）
      q = query(dataCol, where('layerId', '==', layerId), where('permission', '==', permission));
    } else if (permission !== undefined && userId !== undefined) {
      // 特定ユーザー＆権限のデータを削除
      q = query(
        dataCol,
        where('layerId', '==', layerId),
        where('userId', '==', userId),
        where('permission', '==', permission)
      );
    } else {
      // layerId のみで削除
      q = query(dataCol, where('layerId', '==', layerId));
    }

    // ドキュメント取得
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      return { isOK: true, message: '' };
    }

    // バッチ上限に収まるよう分割して一括削除
    await deleteDocsInBatches(snapshot.docs);

    return { isOK: true, message: '' };
  } catch (error) {
    console.error('データ削除エラー:', error);
    return { isOK: false, message: t('CloudDataManagement.message.failDeleteData') };
  }
};

/**
 * 指定レイヤ・権限のデータのうち、targetUserIds に含まれる人（keepUserId を除く）の doc を削除する。
 * COMMON を自分の名義にまとめてアップロードしたあと、元の doc が残って同じ記録が2人の名義に重複しないよう片付ける。
 * 内容を取り込めなかった人（復号できなかった等）の doc を消さないよう、対象は呼び出し側が明示する
 */
export const deleteOtherUsersData = async (
  projectId: string,
  layerId: string,
  permission: PermissionType,
  keepUserId: string,
  targetUserIds: string[]
) => {
  try {
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const q = query(dataCol, where('layerId', '==', layerId), where('permission', '==', permission));
    const snapshot = await getDocs(q);
    const targetSet = new Set(targetUserIds);
    const targets = snapshot.docs.filter((docSnap) => {
      const userId = (docSnap.data() as DataFS).userId;
      return userId !== keepUserId && targetSet.has(userId);
    });
    if (targets.length === 0) return { isOK: true, message: '' };
    await deleteDocsInBatches(targets);
    return { isOK: true, message: '' };
  } catch (error) {
    console.error('データ削除エラー:', error);
    return { isOK: false, message: t('CloudDataManagement.message.failDeleteData') };
  }
};

/**
 * プロジェクト設定を暗号化して保存する。
 * @param timestampOverride 更新日時を明示指定する場合に渡す（省略時は現在時刻）。
 *   DEK移行のように「中身は再暗号化するが更新日時は据え置きたい」ケースで使う。
 *   平文の encryptedAt と暗号化ペイロード内の updatedAt は必ず同じ値にすること
 *   （アップロード時の衝突検知が両者の一致を前提にしているため。useRepository の uploadDataToRepository 参照）。
 */
/** 設定を暗号化して、settings/default に書く形にする（書き込みはしない）。updatedAt の形式は uploadProjectSettings 参照 */
const buildProjectSettingsFS = async (
  projectId: string,
  editorUid: string,
  settings: ProjectSettingsType,
  timestamp: Timestamp
): Promise<ProjectSettingsFS> => {
  // 暗号化ペイロードの updatedAt は旧 toDate（nanoseconds/100000）と同じ値で書く。
  // 旧クライアントは「暗号内のupdatedAt == 旧toDate(平文encryptedAt)」で設定の変更を検知するため、
  // ここで正しい値を書くと旧クライアント側だけが常に不一致になり誤警告が出る（新旧混在中はこの形式を維持する）。
  // 新クライアントは isSettingsUpdatedAtCurrent で新旧どちらの値も受け付ける。
  // TODO: 全クライアントが更新されたら toDate(timestamp) に戻し、isSettingsUpdatedAtCurrent の legacy 判定も削除する。
  const encdata = await enc({ ...settings, updatedAt: toLegacyDate(timestamp) }, editorUid, projectId);
  return { editorUid, encdata, encryptedAt: timestamp };
};

/** settings/default の内容を復号する。復号できなければ例外 */
const decryptProjectSettingsFS = async (projectId: string, settings: ProjectSettingsFS): Promise<ProjectSettingsType> => {
  const data = await dec<ProjectSettingsType>(toDate(settings.encryptedAt), settings.encdata, settings.editorUid, projectId);
  if (data === undefined) {
    throw new Error('復号化できません');
  }
  return data;
};

/**
 * 読み出した日時を、書き込める Timestamp にそろえる。
 * 2022〜2023年に保存された設定は、encryptedAt が Timestamp 型ではなく {seconds, nanoseconds} の
 * ただのマップで入っている。DEK移行は更新日時を据え置くために読んだ値をそのまま書き戻すので、
 * マップのまま書くと Rules（encryptedAt is timestamp）に拒否され、設定だけ旧方式のまま残った（2026-12-01 実例）。
 * 同じ時刻の Timestamp に作り直す（マップにはメソッドが無いことで見分ける）。
 */
const asFirestoreTimestamp = (value: Timestamp): Timestamp =>
  typeof (value as { toMillis?: unknown }).toMillis === 'function'
    ? value
    : new Timestamp(value.seconds, value.nanoseconds);

export const uploadProjectSettings = async (
  projectId: string,
  editorUid: string,
  settings: ProjectSettingsType,
  timestampOverride?: Timestamp
) => {
  try {
    const timestamp = timestampOverride === undefined ? Timestamp.now() : asFirestoreTimestamp(timestampOverride);
    const settingsFS = await buildProjectSettingsFS(projectId, editorUid, settings, timestamp);
    await setDoc(doc(firestore, 'projects', projectId, 'settings', 'default'), settingsFS);
    return { isOK: true, message: '', timestamp: toDate(timestamp) };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: t('firebase.message.failUploadProjectSettings'), timestamp: undefined };
  }
};

/**
 * 設定ドキュメントの平文メタ（更新日時・最終編集者）を生のまま返す。
 * DEK移行のように「中身は再暗号化するが更新日時と編集者は据え置きたい」場合に、
 * 再暗号化の前に控えておくために使う。toDate() を経由しないので値が歪まない。
 */
const getProjectSettingsMeta = async (
  projectId: string,
  fromServer = false
): Promise<{ encryptedAt: Timestamp; editorUid: string } | undefined> => {
  try {
    const ref = doc(firestore, 'projects', projectId, 'settings', 'default');
    let data: ProjectSettingsFS | undefined;
    if (fromServer) {
      // キャッシュを使わずサーバーの確定値を読む（衝突検知用）
      const snap = await getDocsFromServer(
        query(collection(firestore, 'projects', projectId, 'settings'), where('__name__', '==', 'default'))
      );
      data = snap.empty ? undefined : (snap.docs[0].data() as ProjectSettingsFS);
    } else {
      data = (await getDoc(ref)).data() as ProjectSettingsFS | undefined;
    }
    if (data === undefined) return undefined;
    return { encryptedAt: data.encryptedAt, editorUid: data.editorUid };
  } catch (error) {
    console.error('設定メタ取得エラー:', error);
    return undefined;
  }
};

/**
 * ローカルに保持している設定の updatedAt が、クラウドの現在の設定と同じ保存に由来するかを判定する。
 * アップロード前の「他の人が設定を変更していないか」の確認に使う。
 *
 * 単純な一致比較にしないのは、暗号化ペイロード内の updatedAt が保存時点の toDate() の実装に依存するため。
 * toDate() には nanoseconds を 100000 で割る不具合があり(修正済み)、それ以前に保存された設定には
 * 小数部が10倍になった値が入っている。平文の encryptedAt は常に正しいので、
 * 「正しい値」と「旧実装で書かれたであろう値」の両方を許容する。
 * 全プロジェクトの設定が再保存されれば legacy 側の判定は削除してよい。
 */
export const isSettingsUpdatedAtCurrent = async (
  projectId: string,
  localUpdatedAt: string | undefined
): Promise<boolean> => {
  if (localUpdatedAt === undefined) return false;
  const meta = await getProjectSettingsMeta(projectId, true);
  if (meta === undefined) return false;
  const local = new Date(localUpdatedAt).getTime();
  if (Number.isNaN(local)) return false;
  const current = meta.encryptedAt.seconds * 1000 + Math.floor(meta.encryptedAt.nanoseconds / 1000000);
  const legacy = meta.encryptedAt.seconds * 1000 + Math.floor(meta.encryptedAt.nanoseconds / 100000);
  return local === current || local === legacy;
};

/** 設定の更新日時をサーバーから読む。設定が無ければ undefined。読めなければ例外 */
const readSettingsUpdatedAt = async (projectId: string): Promise<Date | undefined> => {
  // サーバーから最新データを取得（キャッシュを使用しない）
  const settingsQuery = query(
    collection(firestore, 'projects', projectId, 'settings'),
    where('__name__', '==', 'default')
  );
  const snap = await getDocsFromServer(settingsQuery);
  if (snap.empty) return undefined;
  const settings = snap.docs[0].data() as ProjectSettingsFS;
  return toDate(settings.encryptedAt);
};

/**
 * 複数のプロジェクトの設定の更新日時をまとめて取る（一覧を先に表示し、後から日時を埋める用）。
 * 戻り値は読めたプロジェクトだけを持つ。設定が無いプロジェクトは null。
 * 読めなかったプロジェクトは入れない（呼び出し元が、表示中の日時を消さずに済むように）。
 */
export const getSettingsUpdatedAtMap = async (projectIds: string[]): Promise<Record<string, Date | null>> => {
  const result: Record<string, Date | null> = {};
  await perfWall(`settings updatedAt x${projectIds.length} (background)`, () =>
    Promise.all(
      projectIds.map(async (projectId) => {
        try {
          const updatedAt = await perfTime('settings: getSettingsUpdatedAt', () => readSettingsUpdatedAt(projectId));
          result[projectId] = updatedAt ?? null;
        } catch (error) {
          console.log('[getSettingsUpdatedAtMap] error', projectId, error);
        }
      })
    )
  );
  return result;
};

export const getSettingsUpdatedAt = async (projectId: string): Promise<Date | undefined> => {
  try {
    return await readSettingsUpdatedAt(projectId);
  } catch (error) {
    console.error('設定更新日時取得エラー:', error);
    return undefined;
  }
};

export const downloadProjectSettings = async (
  projectId: string
): Promise<
  { isOK: true; message: ''; data: ProjectSettingsType } | { isOK: false; message: string; data?: undefined }
> => {
  try {
    // ドキュメント参照をモジュラー API で作成
    const settingsRef = doc(firestore, 'projects', projectId, 'settings', 'default');
    // ドキュメントを取得
    const snap = await perfTime('settings: getDoc', () => getDoc(settingsRef));

    // データを型付きで取得して復号する
    const data = await perfTime('settings: decrypt (incl. key)', () =>
      decryptProjectSettingsFS(projectId, snap.data() as ProjectSettingsFS)
    );

    return { isOK: true, message: '', data };
  } catch (error) {
    console.error('プロジェクト設定ダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadProjectSettings'),
    };
  }
};

/** 取得したが復号できなかったグループ（layerId×userId×permission）。取得結果から除いたことを呼び出し側へ伝えるために使う */
// legacy: 0.7.0 までの方式（Virgilのグループ暗号）のまま残った記録。この版では誰にも開けないので、
//   利用者への警告には数えない。ただし「読めなかった」ことに変わりはないので、手元の写しを消さない・
//   送信で上書きしない、という保護は印のあるものと同じに扱う
export type UndecryptableGroupType = {
  layerId: string;
  userId: string;
  permission: PermissionType | 'TEMPLATE';
  legacy?: boolean;
};

/**
 * @param undecryptable 渡すと、復号できずに結果から除いたグループをここへ積む。除いたことが呼び出し側に分からないと、
 *   「クラウドに無い」と「読めなかった」の区別がつかず、手元の写しを消してよいか判断できないため
 */
const projectDataSetToDataSet = async (
  projectId: string,
  projectDataSet: { docs: { data: () => unknown }[] },
  undecryptable?: UndecryptableGroupType[]
) => {
  // layerId・userId・permission の組み合わせをキーとしてグループ化するための Map。
  // permission を含めるのは、管理者は自分の userId でテンプレート(TEMPLATE)も保存するため。
  // layerId_userId だけだと同じ管理者の TEMPLATE と PUBLIC 等の chunk が1つに混ざり、chunkIndex が
  // 上書きし合って片方が欠ける（全件取得するエクスポートで起きる）。返す DataType の形は変えない。
  const dataMap = new Map<string, { [index: number]: string[] }>();
  const metadataMap = new Map<string, { layerId: string; userId: string; encryptedAt: Timestamp; permission: PermissionType | 'TEMPLATE' }>();
  // 新方式の印（cryptoScheme:'dek'）が1つでも付いているグループ
  const markedDek = new Set<string>();

  // 世代方式アップロードの残骸（不完全な新世代・削除し損ねた旧世代）を除外し、最新の完全世代のみ処理する
  const selectedDocs = selectCompleteGenerationDocs<{ data: () => unknown }>(projectDataSet.docs);
  perfCount('data: docs per query', selectedDocs.length);

  // 各ドキュメントを処理
  selectedDocs.forEach((v) => {
    const { encdata, layerId, chunkIndex, userId, encryptedAt, permission, cryptoScheme } = v.data() as DataFS;
    const compositeKey = `${layerId}_${userId}_${permission}`;
    if (cryptoScheme === 'dek') markedDek.add(compositeKey);

    // compositeKey でグループがなければ作成
    if (!dataMap.has(compositeKey)) {
      dataMap.set(compositeKey, {});
    }
    // chunkIndexがない場合は 0 とする
    const index = chunkIndex !== undefined ? chunkIndex : 0;
    dataMap.get(compositeKey)![index] = encdata;

    // メタデータは最初に見つかった情報を保存する
    if (!metadataMap.has(compositeKey)) {
      metadataMap.set(compositeKey, { layerId, userId, encryptedAt, permission });
    }
  });

  // 各グループごとにチャンクを結合し、復号を試みる
  const dataSet = await Promise.all(
    Array.from(dataMap.entries()).map(async ([compositeKey, chunkMap]) => {
      const { layerId, userId, encryptedAt, permission } = metadataMap.get(compositeKey)!;

      // チャンクのキーを数値順にソートし、正しい順序で結合
      const encdata = Object.keys(chunkMap)
        .sort((a, b) => Number(a) - Number(b))
        .map((index) => chunkMap[Number(index)])
        .flat();
      const data = await dec<{ data: RecordType[] }>(toDate(encryptedAt), encdata, userId, projectId);
      if (data !== undefined) {
        const recordsWithSyncFlag: RecordType[] = data.data.map((record: RecordType) => ({
          ...record,
        }));

        return {
          userId,
          layerId,
          data: recordsWithSyncFlag,
        } as DataType;
      } else {
        // 復号できない場合は null を返す。
        // 自分はプロジェクトの鍵を持っているのに開けず、新方式の印も無いものは、旧方式のまま残った記録とみなす
        //（鍵が無い＝再共有待ちのとき、印のある記録が開けないときは、ふつうの「読めなかった」）
        if (undecryptable !== undefined) {
          const crypto = await getProjectCrypto(projectId);
          const legacy = crypto.scheme === 'dek' && crypto.dekPrivateKey !== undefined && !markedDek.has(compositeKey);
          undecryptable.push(legacy ? { layerId, userId, permission, legacy: true } : { layerId, userId, permission });
        }
        return null;
      }
    })
  );

  // 復号に成功したデータのみを返す
  return dataSet.filter((v): v is DataType => v !== null);
};

/**
 * data docスナップショット配列から、(layerId×userId×permission)グループごとに
 * 「最新の完全な世代」のdocだけを残して返す。
 *
 * 世代 = 同一encryptedAtのアップロード1回分。世代方式のuploadDataHelperは新世代を書き切ってから
 * 旧世代を削除するため、書き込み中断・削除失敗で複数世代のdocが一時的に共存しうる。
 * 読み側はこの関数で完全な最新世代だけを採用することで、原子コミットと同等の一貫性を得る。
 *
 * - 完全 = doc数がchunkCountと一致し、chunkIndexに重複が無い（世代IDが万一衝突して混ざった場合は
 *   不完全と判定され旧世代へフォールバックする安全側の設計）
 * - chunkCountを持たないレガシーdocは、グループ内でまとめて1つの完全な世代として扱う。
 *   旧実装ではチャンクごとにencryptedAtが異なりうるため（uploadDataHelperのencryptedAt共通化の
 *   コメント参照）、encryptedAtで世代分割してはならない（分割するとレガシーデータが喪失する）
 * - 完全な世代が1つも無いグループは従来挙動を保つため全docをそのまま返す
 */
export const selectCompleteGenerationDocs = <T extends { data: () => unknown }>(docs: T[]): T[] => {
  type Generation = {
    docs: T[];
    isLegacy: boolean;
    chunkCount?: number;
    chunkIndexes: Set<number>;
    // 世代の新旧比較用タイムスタンプ（秒, ナノ秒）。toDateのミリ秒丸めを避けて生値で比較する
    ts: [number, number];
  };
  const LEGACY_KEY = '__legacy__';
  const groups = new Map<string, Map<string, Generation>>();

  for (const docSnap of docs) {
    const d = docSnap.data() as DataFS;
    const groupKey = `${d.layerId}_${d.userId}_${d.permission}`;
    const ts: [number, number] = d.encryptedAt ? [d.encryptedAt.seconds, d.encryptedAt.nanoseconds] : [0, 0];
    const isLegacy = d.chunkCount === undefined;
    const genKey = isLegacy ? LEGACY_KEY : `${ts[0]}_${ts[1]}`;

    let generations = groups.get(groupKey);
    if (!generations) {
      generations = new Map();
      groups.set(groupKey, generations);
    }
    let gen = generations.get(genKey);
    if (!gen) {
      gen = { docs: [], isLegacy, chunkCount: d.chunkCount, chunkIndexes: new Set(), ts };
      generations.set(genKey, gen);
    }
    gen.docs.push(docSnap);
    gen.chunkIndexes.add(d.chunkIndex !== undefined ? d.chunkIndex : 0);
    // レガシー世代のタイムスタンプは所属docの最大値
    if (gen.isLegacy && (ts[0] > gen.ts[0] || (ts[0] === gen.ts[0] && ts[1] > gen.ts[1]))) {
      gen.ts = ts;
    }
    // 同一世代キー内でchunkCountが食い違う場合（世代ID衝突の兆候）は不完全扱いにするため印を消す
    if (!gen.isLegacy && gen.chunkCount !== d.chunkCount) {
      gen.chunkCount = undefined;
    }
  }

  const isComplete = (gen: Generation): boolean => {
    if (gen.isLegacy) return true;
    return gen.chunkCount !== undefined && gen.docs.length === gen.chunkCount && gen.chunkIndexes.size === gen.chunkCount;
  };

  const result: T[] = [];
  for (const generations of groups.values()) {
    let selected: Generation | undefined;
    for (const gen of generations.values()) {
      if (!isComplete(gen)) continue;
      if (
        selected === undefined ||
        gen.ts[0] > selected.ts[0] ||
        (gen.ts[0] === selected.ts[0] && gen.ts[1] > selected.ts[1]) ||
        // 同時刻ならchunkCount付き（新形式）を優先
        (gen.ts[0] === selected.ts[0] && gen.ts[1] === selected.ts[1] && selected.isLegacy && !gen.isLegacy)
      ) {
        selected = gen;
      }
    }
    if (selected !== undefined) {
      result.push(...selected.docs);
    } else {
      // 完全な世代が無い（通常は起きない）場合は従来挙動のまま全docを返す
      for (const gen of generations.values()) {
        result.push(...gen.docs);
      }
    }
  }
  return result;
};

/** Timestamp を toDate() と同じミリ秒値にする（衝突検知の基準値・期待値はすべてこの値で比べる）。 */
const timestampMillis = (ts: { seconds: number; nanoseconds: number } | undefined): number | undefined =>
  ts ? ts.seconds * 1000 + Math.floor(ts.nanoseconds / 1000000) : undefined;

/**
 * 1グループ（layerId×userId×permission）の docs から、採用される最新の完全世代の encryptedAt(ms) を返す。
 * docs が無ければ undefined（クラウドにデータが無い）。getMyDataUpdatedAt の値と同じ求め方にしてあり、
 * その値を期待値として uploadDataHelper に渡せば、書く直前に変わっていないかを照合できる。
 */
const latestGenerationMillis = (docs: { data: () => unknown }[]): number | undefined => {
  let latest: number | undefined;
  for (const docSnap of selectCompleteGenerationDocs(docs)) {
    const ms = timestampMillis((docSnap.data() as DataFS).encryptedAt);
    if (ms !== undefined && (latest === undefined || ms > latest)) latest = ms;
  }
  return latest;
};

const chunkData = (encdataArray: string[], chunkSize: number): string[][] => {
  let currentChunk: string[] = [];
  let currentChunkSize = 0;
  const chunks: string[][] = [];

  for (const encdata of encdataArray) {
    const encdataSize = obj_sizeof(encdata);
    if (currentChunkSize + encdataSize > chunkSize) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentChunkSize = 0;
    }
    currentChunk.push(encdata);
    currentChunkSize += encdataSize;
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
};

const MAX_SIZE_KB = 50000; // 50MB。世代方式で1バッチ10MiBの制約からは解放されたため、暴走データに対する保険のみ
const CHUNK_SIZE = 900 * 1024; // 900KB
const ATOMIC_MAX_KB = 5000; // これ以下は従来どおり削除+書き込みを1バッチで原子コミット（10MiBに収まる実績値）
const MAX_BATCH_BYTES = 8 * 1024 * 1024; // 世代方式の書き込みバッチのサイズ上限目安（10MiBに対しマージン）
const MAX_BATCH_OPS = 400; // 1バッチの操作数上限（旧SDKの500制限に対する保険）

// 大量docの削除をバッチ上限内に収めて分割コミットする
const deleteDocsInBatches = async (docSnaps: { ref: Parameters<ReturnType<typeof writeBatch>['delete']>[0] }[]) => {
  for (let i = 0; i < docSnaps.length; i += MAX_BATCH_OPS) {
    const batch = writeBatch(firestore);
    docSnaps.slice(i, i + MAX_BATCH_OPS).forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
  }
};

/**
 * 期待値の照合。expected を渡すと、書く直前のクラウドの最新の完全世代の encryptedAt(ms) が
 * expected.encryptedAt（undefined はクラウドにデータが無い）と違えば何も書かずに失敗を返す（staleExpectation: true）。
 * 衝突を判定してから書くまでの間に、同じアカウントの別端末が同じグループを書いた場合に、確認なしに上書きしないため。
 */
export type UploadDataExpectation = { expected?: { encryptedAt: number | undefined } };

export const uploadDataHelper = async (
  projectId: string,
  data: ProjectDataType,
  options: UploadDataExpectation = {}
): Promise<{ isOK: boolean; message: string; encryptedAt?: number; staleExpectation?: boolean }> => {
  const { userId, layerId, permission, ...others } = data;
  const encdataArray = await enc(others, userId, projectId);
  const KBytes = sizeof(encdataArray) / 1024;

  if (KBytes > MAX_SIZE_KB) {
    return { isOK: false, message: t('hooks.message.dataSizeTooLarge') };
  }

  const chunks = chunkData(encdataArray, CHUNK_SIZE);
  // DEKで暗号化した場合はper-docの方式印を付ける（enc直後なのでキャッシュヒット）。
  // 旧グループ暗号データのDEK化の完了判定と残量計測に使う。
  const crypto = await getProjectCrypto(projectId);
  const cryptoScheme = crypto.scheme === 'dek' ? ('dek' as const) : undefined;

  // 既存docの取得。削除対象はこのスナップショットの全doc（過去の書き込み中断・削除失敗の残骸世代を含む）
  const dataCol = collection(firestore, 'projects', projectId, 'data');
  const q = query(
    dataCol,
    where('permission', '==', permission),
    where('layerId', '==', layerId),
    where('userId', '==', userId)
  );
  const existing = await getDocs(q);

  if (options.expected !== undefined && latestGenerationMillis(existing.docs) !== options.expected.encryptedAt) {
    return { isOK: false, message: t('hooks.message.cloudDataChangedByOtherDevice'), staleExpectation: true };
  }

  // 全チャンクで同一の encryptedAt を使う（楽観的ロックの基準値を決定的にするため + 世代IDを兼ねる）。
  // 既存のどの doc（削除し損ねた旧世代を含む）よりも必ず大きくする。端末の時計が遅れていると、新しい世代の
  // encryptedAt が残った旧世代より小さくなり、読み側（selectCompleteGenerationDocs は新しい方を採る）が旧世代を採ってしまう。
  // 残った旧世代はこのスナップショットに入っているので、下の削除で今回まとめて片付く
  const now = Timestamp.now();
  let existingMax: number | undefined;
  for (const docSnap of existing.docs) {
    const ms = timestampMillis((docSnap.data() as DataFS).encryptedAt);
    if (ms !== undefined && (existingMax === undefined || ms > existingMax)) existingMax = ms;
  }
  const encryptedAt =
    existingMax !== undefined && now.toMillis() <= existingMax ? Timestamp.fromMillis(existingMax + 1) : now;
  const makeDataFS = (chunk: string[], index: number): DataFS => ({
    userId,
    layerId,
    permission,
    encdata: chunk,
    encryptedAt,
    chunkIndex: index,
    chunkCount: chunks.length,
    // undefinedのフィールドはFirestoreに書けないため、印がある時だけ付与する
    ...(cryptoScheme === 'dek' ? { cryptoScheme: 'dek' as const } : {}),
  });

  if (KBytes <= ATOMIC_MAX_KB && existing.docs.length + chunks.length <= MAX_BATCH_OPS) {
    // 小グループ（従来の5MB相当以下）: 既存docの削除と新チャンクの書き込みを1つのバッチで原子的にコミットする。
    // 以前は削除→書き込みの2コミットで、その間に通信断・アプリ終了が起きると
    // クラウド側のこのグループのデータが一時的に消えた（モバイルの自己DEK移行で露出が増えるため原子化）。
    const batch = writeBatch(firestore);
    existing.docs.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });
    chunks.forEach((chunk, index) => {
      // 自動 ID のドキュメント参照を作成してバッチに追加
      batch.set(doc(dataCol), makeDataFS(chunk, index));
    });
    await batch.commit();
  } else {
    // 大グループ（世代方式）: 1バッチ10MiB制限に収まらないため、新世代を複数バッチで書き切ってから旧docを削除する。
    // 書き込み途中で失敗しても、不完全な世代は読み側(selectCompleteGenerationDocs)が無視して旧世代を
    // 採用するため、原子コミットと同等の安全性を保つ。中断の残骸は次回アップロードの削除フェーズで一掃される。
    let batch = writeBatch(firestore);
    let batchOps = 0;
    let batchBytes = 0;
    for (let index = 0; index < chunks.length; index++) {
      const dataFS = makeDataFS(chunks[index], index);
      const docBytes = sizeof(dataFS);
      if (batchOps > 0 && (batchBytes + docBytes > MAX_BATCH_BYTES || batchOps >= MAX_BATCH_OPS)) {
        await batch.commit();
        batch = writeBatch(firestore);
        batchOps = 0;
        batchBytes = 0;
      }
      batch.set(doc(dataCol), dataFS);
      batchOps += 1;
      batchBytes += docBytes;
    }
    if (batchOps > 0) {
      await batch.commit();
    }

    // 削除フェーズ: 新世代は完全に読める状態にあるため、ここでの失敗は成功扱いにする
    // （旧世代の残骸は読み側が無視し、次回アップロードで一掃される。基準値を確立しない方が害が大きい）
    try {
      await deleteDocsInBatches(existing.docs);
    } catch (error) {
      console.warn('uploadDataHelper: 旧世代の削除に失敗（次回アップロードで一掃されます）:', error);
    }
  }

  // チャンクが無い（空データ）場合はクラウドにドキュメントが存在しないため基準値は未確立(undefined)とする
  return { isOK: true, message: '', encryptedAt: chunks.length > 0 ? encryptedAt.toMillis() : undefined };
};

export const downloadCommonData = async (projectId: string) => {
  try {
    // 1. サブコレクション 'data' への参照を作成
    const dataCol = collection(firestore, 'projects', projectId, 'data');

    // 2. 'permission' フィールドが 'COMMON' のドキュメントを絞り込むクエリを作成
    const q = query(dataCol, where('permission', '==', 'COMMON'));

    // 3. クエリを実行してスナップショットを取得
    const projectDataSet = await perfTime('data: getDocs COMMON', () => getDocs(q));

    // 4. ユーティリティ関数で変換
    const dataSet = await projectDataSetToDataSet(projectId, projectDataSet);

    return { isOK: true, message: '', data: dataSet };
  } catch (error) {
    console.error('コモンデータダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadCommonData'),
    };
  }
};

export const downloadAllData = async (projectId: string) => {
  try {
    // サブコレクション 'data' への参照をモジュラー API で取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');

    // 全ドキュメントを取得
    const projectDataSet = await getDocs(dataCol);

    // ユーティリティ関数で変換
    const dataSet = await projectDataSetToDataSet(projectId, projectDataSet);

    return { isOK: true, message: '', data: dataSet };
  } catch (error) {
    console.error('データダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadData'),
    };
  }
};

export const downloadPublicAndCommonData = async (projectId: string) => {
  try {
    // 1. サブコレクション 'data' への参照を取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    // 2. 'permission' が 'PUBLIC' または 'COMMON' のドキュメントを取得するクエリを作成
    const q = query(dataCol, where('permission', 'in', ['PUBLIC', 'COMMON']));
    // 3. クエリを実行してスナップショットを取得
    const projectDataSet = await getDocs(q);
    // 4. ユーティリティ関数でスナップショットをアプリ向けデータ形式に変換
    const dataSet = await projectDataSetToDataSet(projectId, projectDataSet);
    return { isOK: true, message: '', data: dataSet };
  } catch (error) {
    console.error('データダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadData'),
    };
  }
};

/**
 * PUBLICデータを取得する
 * @param projectId プロジェクトID
 * @param options オプション: excludeUserId
 */
export const downloadPublicData = async (projectId: string, { excludeUserId }: { excludeUserId?: string } = {}) => {
  try {
    // 1. data サブコレクションへの参照を取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    // 2. 'PUBLIC' 権限のドキュメントを絞り込むクエリを作成
    const q = query(dataCol, where('permission', '==', 'PUBLIC'));
    // 3. クエリを実行してスナップショットを取得
    const projectDataSet = await perfTime('data: getDocs PUBLIC', () => getDocs(q));

    // 4. excludeUserId があれば対象外ユーザーのドキュメントをフィルタリング
    let docs = projectDataSet.docs;
    if (excludeUserId) {
      docs = docs.filter(
        (docSnap) => {
          const data = docSnap.data() as DataFS;
          return data.userId !== excludeUserId;
        }
      );
    }

    // 5. フィルタ後の docs 配列をユーティリティ関数に渡す
    const undecryptableGroups: UndecryptableGroupType[] = [];
    const dataSet = await projectDataSetToDataSet(projectId, { docs }, undecryptableGroups);

    return { isOK: true, message: '', data: dataSet, undecryptableGroups };
  } catch (error) {
    console.error('データダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadData'),
    };
  }
};

/**
 * PRIVATEデータを取得する
 * @param projectId プロジェクトID
 * @param options オプション: userId, excludeUserId
 */
export const downloadPrivateData = async (
  projectId: string,
  { userId, excludeUserId }: { userId?: string; excludeUserId?: string } = {}
) => {
  try {
    // 1. 'data' サブコレクションへの参照を取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');

    // 2. 'permission' === 'PRIVATE' のクエリを組み立て
    let q = query(dataCol, where('permission', '==', 'PRIVATE'));

    // 3. userId が指定されていればさらに絞り込む
    if (userId) {
      q = query(q, where('userId', '==', userId));
    }

    // 4. クエリを実行してスナップショットを取得
    const privateQuery = q;
    const projectDataSet = await perfTime('data: getDocs PRIVATE', () => getDocs(privateQuery));

    // 5. スナップショットをアプリ用データ形式に変換
    let undecryptableGroups: UndecryptableGroupType[] = [];
    let dataSet = await projectDataSetToDataSet(projectId, projectDataSet, undecryptableGroups);

    // 6. excludeUserId があれば結果から除外
    if (excludeUserId) {
      dataSet = dataSet.filter((item) => item.userId !== excludeUserId);
      undecryptableGroups = undecryptableGroups.filter((g) => g.userId !== excludeUserId);
    }

    return { isOK: true, message: '', data: dataSet, undecryptableGroups };
  } catch (error) {
    console.error('プライベートデータダウンロードエラー:', error);
    return {
      isOK: false,
      message: t('firebase.message.failDownloadData'),
    };
  }
};
export const downloadTemplateData = async (projectId: string) => {
  try {
    // 'data' サブコレクションを参照し、permission==='TEMPLATE' のドキュメントを取得
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const q = query(dataCol, where('permission', '==', 'TEMPLATE'));
    const projectDataSet = await perfTime('data: getDocs TEMPLATE', () => getDocs(q));

    // 取得したスナップショットをアプリ用データ形式に変換
    const undecryptableGroups: UndecryptableGroupType[] = [];
    const dataSet = await projectDataSetToDataSet(projectId, projectDataSet, undecryptableGroups);
    return { isOK: true, message: '', data: dataSet, undecryptableGroups };
  } catch (error) {
    console.error('テンプレートデータダウンロードエラー:', error);
    return { isOK: false, message: t('firebase.message.failDownloadData') };
  }
};

export type LayerDataGroup = { permission: PermissionType | 'TEMPLATE'; userId: string; records: RecordType[] };

/**
 * 1つのレイヤのデータを、permission と持ち主ごとに復号して返す（クラウドデータ管理で写真を消す前の照合用）。
 * 他人の PRIVATE も含めて全部読む（Rules 上、管理者は全員のデータを読める。読めなければ isOK=false）。
 * complete=false は、復号できなかった doc があり、参照している写真を全部は把握できていないこと
 */
export const downloadLayerDataGroups = async (
  projectId: string,
  layerId: string
): Promise<{ isOK: boolean; groups: LayerDataGroup[]; complete: boolean }> => {
  try {
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const queries: { permission: PermissionType | 'TEMPLATE'; q: ReturnType<typeof query> }[] = [
      ...(['PUBLIC', 'COMMON', 'TEMPLATE', 'PRIVATE'] as const).map((permission) => ({
        permission,
        q: query(dataCol, where('layerId', '==', layerId), where('permission', '==', permission)),
      })),
    ];
    const groups: LayerDataGroup[] = [];
    let complete = true;
    for (const { permission, q } of queries) {
      const snapshot = await getDocs(q);
      const undecryptableGroups: UndecryptableGroupType[] = [];
      const dataSet = await projectDataSetToDataSet(projectId, snapshot, undecryptableGroups);
      if (undecryptableGroups.length > 0) complete = false;
      dataSet.forEach((d) => groups.push({ permission, userId: d.userId ?? '', records: d.data }));
    }
    return { isOK: true, groups, complete };
  } catch (error) {
    console.error('downloadLayerDataGroups Error:', error);
    return { isOK: false, groups: [], complete: false };
  }
};

export const uploadCurrentPosition = async (
  userId: string,
  projectId: string,
  data: { icon: { photoURL: string | null; initial: string }; coords: LocationType }
) => {
  try {
    // データを暗号化
    const encdata = await enc(data, userId, projectId);
    const positionFS: PositionFS = {
      encdata,
      encryptedAt: Timestamp.now(),
    };

    // ドキュメント参照を作成してアップロード
    const positionRef = doc(firestore, 'projects', projectId, 'position', userId);
    await setDoc(positionRef, positionFS);

    return { isOK: true, message: '' };
  } catch (error) {
    console.error('現在位置アップロードエラー:', error);
    return { isOK: false, message: t('firebase.message.failUploadCurrentPosition') };
  }
};

export const deleteCurrentPosition = async (userId: string, projectId: string) => {
  try {
    // ドキュメント参照をモジュラー API で作成
    const positionRef = doc(firestore, 'projects', projectId, 'position', userId);
    // ドキュメント削除
    await deleteDoc(positionRef);
    return { isOK: true, message: '' };
  } catch (error) {
    console.error('現在位置削除エラー:', error);
    return { isOK: false, message: t('firebase.message.failDeleteCurrentPosition') };
  }
};

/**
 * 旧 toDate と同じ値（nanoseconds を 100000 で割る）を返す。小数部が10倍になり最大9秒進む。
 * 新旧クライアントが混在する間、プロジェクト設定の暗号化ペイロードに書く updatedAt の互換のためだけに使う。
 * 全クライアントが更新されたら削除してよい。
 */
const toLegacyDate = (timestamp: Timestamp) => {
  return new Date(timestamp.seconds * 1000 + Math.floor(timestamp.nanoseconds / 100000));
};

export const toDate = (timestamp: Timestamp) => {
  // 以前は nanoseconds を 100000 で割っており、小数部が10倍になって最大9秒ずれていた。
  // ずれは表示だけでなく、getMyDataUpdatedAt と アップロード基準値(uploadDataHelper が返す
  // toMillis の正確な値)との突き合わせも常に不一致にしていた（衝突検知の高速パスが死んでいた）。
  return new Date(timestamp.seconds * 1000 + Math.floor(timestamp.nanoseconds / 1000000));
};

// 指定したlayerIdの全データのpermissionを一括で更新
export const updateLayerDataPermission = async (
  projectId: string,
  layerId: string,
  oldPermission: string,
  newPermission: string
) => {
  try {
    // 1. data サブコレクションを参照し、layerId と oldPermission で絞り込むクエリを作成
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const q = query(dataCol, where('layerId', '==', layerId), where('permission', '==', oldPermission));

    // 2. クエリを実行
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      // 更新対象がなければ即座に成功を返す
      return { isOK: true, message: '' };
    }

    // 3. バッチ上限に収まるよう分割して一括更新
    for (let i = 0; i < snapshot.docs.length; i += MAX_BATCH_OPS) {
      const batch = writeBatch(firestore);
      snapshot.docs.slice(i, i + MAX_BATCH_OPS).forEach((docSnap) => {
        batch.update(docSnap.ref, { permission: newPermission });
      });
      await batch.commit();
    }
    return { isOK: true, message: '' };
  } catch (error) {
    console.error('権限一括更新エラー:', error);
    return { isOK: false, message: t('firebase.message.failUpdatePermission') };
  }
};

/**
 * プロジェクト内の全データのサマリー情報を取得（復号化なし）
 * クラウドデータ管理画面で使用
 */
export const getCloudDataSummary = async (
  projectId: string
): Promise<{
  isOK: boolean;
  message: string;
  data?: {
    layerId: string;
    userId: string;
    permission: PermissionType | 'TEMPLATE';
    chunkCount: number;
    lastUpdatedAt: Date;
  }[];
}> => {
  try {
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const snapshot = await getDocs(dataCol);

    // layerId + userId + permission でグループ化
    const summaryMap = new Map<
      string,
      {
        layerId: string;
        userId: string;
        permission: PermissionType | 'TEMPLATE';
        chunkCount: number;
        lastUpdatedAt: Date;
      }
    >();

    // 世代残骸を除外して採用世代のみ集計する（doc数・最終更新の表示が実態と一致するように）
    selectCompleteGenerationDocs(snapshot.docs).forEach(
      (docSnap) => {
        const data = docSnap.data() as DataFS;
        const key = `${data.layerId}_${data.userId}_${data.permission}`;

        const existing = summaryMap.get(key);
        const encryptedAt = toDate(data.encryptedAt);

        if (existing) {
          existing.chunkCount += 1;
          if (encryptedAt > existing.lastUpdatedAt) {
            existing.lastUpdatedAt = encryptedAt;
          }
        } else {
          summaryMap.set(key, {
            layerId: data.layerId,
            userId: data.userId,
            permission: data.permission,
            chunkCount: 1,
            lastUpdatedAt: encryptedAt,
          });
        }
      }
    );

    return {
      isOK: true,
      message: '',
      data: Array.from(summaryMap.values()),
    };
  } catch (error) {
    console.error('getCloudDataSummary Error:', error);
    return {
      isOK: false,
      message: t('CloudDataManagement.message.failGetData'),
    };
  }
};

/**
 * 自分のデータの「クラウド最終更新時刻(encryptedAt)」を軽量に取得する。
 * 楽観的ロックの衝突検知に使う。復号は行わない。
 * userId 限定クエリにすることで一般メンバーでもSecurity Rules上読み取り可能
 * （getCloudDataSummary はフィルタ無し全件読みのため管理者しか実行できない点に注意）。
 * 返り値: `${layerId}_${permission}` -> encryptedAt(ms) の Map
 */
export const getMyDataUpdatedAt = async (
  projectId: string,
  userId: string
): Promise<{ isOK: boolean; message: string; data?: Map<string, number> }> => {
  try {
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const q = query(dataCol, where('userId', '==', userId));
    const snapshot = await getDocs(q);

    const result = new Map<string, number>();
    // 別端末の書き込み途中（不完全な新世代）や削除残骸の値を基準値に採用しないよう、完全な最新世代のみ見る
    const selectedDocs = selectCompleteGenerationDocs(snapshot.docs);
    selectedDocs.forEach((docSnap) => {
      const data = docSnap.data() as DataFS;
      const key = `${data.layerId}_${data.permission}`;
      const ms = toDate(data.encryptedAt).getTime();
      const existing = result.get(key);
      if (existing === undefined || ms > existing) {
        result.set(key, ms);
      }
    });

    return { isOK: true, message: '', data: result };
  } catch (error) {
    console.error('getMyDataUpdatedAt Error:', error);
    return { isOK: false, message: t('CloudDataManagement.message.failGetData') };
  }
};

/**
 * プロジェクト設定から指定したレイヤ定義を削除
 * クラウドデータ管理画面で使用
 *
 * 読みと書きを1つのトランザクションにまとめる。別々に行うと、読んでから書き戻すまでの間に入った別の保存
 * （他の管理者の設定の保存や、もう一つのレイヤ削除）を、読んだ時点の内容で上書きして消してしまう
 * （相手が足したレイヤが消える・相手が消したレイヤが戻る）。トランザクションなら、間に書き込みがあれば
 * 読み直してからやり直す
 */
export const deleteLayerFromSettings = async (
  projectId: string,
  editorUid: string,
  layerIdsToDelete: string[]
): Promise<{ isOK: boolean; message: string; timestamp?: Date }> => {
  try {
    const settingsRef = doc(firestore, 'projects', projectId, 'settings', 'default');
    const timestamp = await runTransaction(firestore, async (transaction) => {
      // 1. 現在のプロジェクト設定を取得（やり直しのたびに最新を読む）
      const snap = await transaction.get(settingsRef);
      const settingsFS = snap.data() as ProjectSettingsFS | undefined;
      if (settingsFS === undefined) throw new Error('settings not found');
      const current = await decryptProjectSettingsFS(projectId, settingsFS);

      // 2. 削除対象レイヤをフィルタリング
      const updatedSettings: ProjectSettingsType = {
        ...current,
        layers: current.layers.filter((layer) => !layerIdsToDelete.includes(layer.id)),
      };

      // 3. 更新した設定を保存
      const ts = Timestamp.now();
      transaction.set(settingsRef, await buildProjectSettingsFS(projectId, editorUid, updatedSettings, ts));
      return ts;
    });

    return { isOK: true, message: '', timestamp: toDate(timestamp) };
  } catch (error) {
    console.error('deleteLayerFromSettings Error:', error);
    return { isOK: false, message: t('CloudDataManagement.message.failDeleteLayer') };
  }
};

/**
 * 各メンバーの鍵ラップ(keys/{uid})が台帳の現行鍵より古くないかを判定する（管理者向けバッジ用）。
 * 判定: keys/{uid}.encryptedAt < publicKeys/{uid}.createdAt（現行世代の作成時刻）なら、
 * ラップは鍵リセット前のもの＝本人は開けないため再共有が必要。
 * keysの読み取り権限がない（一般メンバー）・台帳未登録・鍵ラップ未作成は 'unknown'（バッジ非表示）。
 */
export const getMemberKeyFreshness = async (
  projectId: string,
  memberUids: string[]
): Promise<{ [uid: string]: 'ok' | 'needs-reshare' | 'unknown' }> => {
  const result: { [uid: string]: 'ok' | 'needs-reshare' | 'unknown' } = {};
  if (!FUNC_ENCRYPTION) {
    memberUids.forEach((uid) => (result[uid] = 'unknown'));
    return result;
  }
  // keys は1人ずつではなく、コレクションを1回で読む。スマホ版は読み取りを並べて投げても1件ずつ処理され、
  // 1回あたり100ミリ秒ほどかかる。メンバーの数だけ読むと、その間ほかの読み取り（プロジェクトを開く処理など）が
  // 後ろで待たされる。一覧で読めるのは管理者とオーナーだけ（Rules）。一般メンバーは読めないので全員 unknown
  const keyByUid = new Map<string, ProjectKeyFS>();
  try {
    const snapshot = await getDocs(collection(firestore, 'projects', projectId, 'keys'));
    snapshot.docs.forEach((d) => keyByUid.set(d.id, d.data() as ProjectKeyFS));
  } catch (e) {
    // 権限なし(一般メンバー)等
    memberUids.forEach((uid) => (result[uid] = 'unknown'));
    return result;
  }
  await Promise.all(
    memberUids.map(async (uid) => {
      try {
        const keyData = keyByUid.get(uid);
        const ledger = keyData === undefined ? undefined : await getPublicKeyFromLedger(uid);
        if (keyData === undefined || ledger === undefined) {
          result[uid] = 'unknown';
          return;
        }
        result[uid] = toDate(keyData.encryptedAt) < toDate(ledger.createdAt) ? 'needs-reshare' : 'ok';
      } catch (e) {
        // 台帳を読めなかった等
        result[uid] = 'unknown';
      }
    })
  );
  return result;
};

/**
 * 暗号化キーをリセットしたときに影響を受けるプロジェクト数（リセット前の警告用。アーカイブ済みも含む）。
 * shared: 他のメンバーがいる＝管理者に再共有してもらえば戻る。
 * solo: メンバーが自分だけ＝誰も再共有できず、データを二度と復号できなくなる。
 */
export const countProjectsAffectedByKeyReset = async (uid: string): Promise<{ shared: number; solo: number }> => {
  const snapshot = await getDocsFromServer(
    query(collection(firestore, 'projects'), where('membersUid', 'array-contains', uid))
  );
  let shared = 0;
  let solo = 0;
  snapshot.docs.forEach((d) => {
    const others = ((d.data() as ProjectFS).membersUid ?? []).filter((m) => m !== uid);
    if (others.length > 0) shared++;
    else solo++;
  });
  return { shared, solo };
};

/** 一括再共有の対象（あるプロジェクトの、鍵リセット後にラップが更新されていないメンバー）。 */
export type StaleMemberKey = {
  projectId: string;
  ownerUid: string;
  uid: string;
  /** メンバーが鍵を作り直した日時（台帳の現行世代の作成時刻） */
  keyChangedAt: Date;
};

/**
 * 自分が管理者（オーナー含む）のDEK方式プロジェクトを全て走査し、再共有が必要なメンバーを列挙する。
 * アーカイブ済みも含める（復元した時に開けない状態を残さないため）。自分自身は対象外
 * （自分の鍵をリセットした場合は自分でDEKを開けないので、他の管理者に依頼するしかない）。
 * 判定は getMemberKeyFreshness と同じ。読み取り回数を抑えるため台帳はメンバーごとに1回、keysは数件ずつ並行で読む。
 */
export const findStaleMemberKeys = async (
  myUid: string,
  onProgress?: (done: number, total: number) => void
): Promise<StaleMemberKey[]> => {
  if (!FUNC_ENCRYPTION) return [];
  // 同じセッション中に相手が鍵をリセットしていると、キャッシュの旧世代で「最新」と誤判定するため読み直す
  clearPublicKeyLedgerCache();
  const snapshot = await getDocsFromServer(
    query(collection(firestore, 'projects'), where('membersUid', 'array-contains', myUid))
  );
  const targets = snapshot.docs
    .map((d) => ({ id: d.id, data: d.data() as ProjectFS }))
    .filter(
      ({ data }) => data.cryptoScheme === 'dek' && (data.ownerUid === myUid || (data.adminsUid ?? []).includes(myUid))
    );

  const result: StaleMemberKey[] = [];
  let done = 0;
  onProgress?.(0, targets.length);
  const CONCURRENCY = 5;
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const { id, data } = targets[next++];
      const memberUids = (data.membersUid ?? []).filter((uid) => uid !== myUid);
      const freshness = await getMemberKeyFreshness(id, memberUids);
      for (const uid of memberUids) {
        if (freshness[uid] !== 'needs-reshare') continue;
        const ledger = await getPublicKeyFromLedger(uid);
        if (ledger === undefined) continue;
        result.push({ projectId: id, ownerUid: data.ownerUid, uid, keyChangedAt: toDate(ledger.createdAt) });
      }
      done++;
      onProgress?.(done, targets.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
  return result;
};
