import { collection, doc, getDoc, getDocs, query, where, type Firestore, type Query } from 'firebase/firestore';
import { assembleChunkGroups } from './chunks.js';
import { authDecryptWithKeys, decryptWithDEK, isDEKKeyPair } from './crypto.js';
import type { Account } from './account.js';
import { NotConnectedError, type Connection } from './firebase.js';
import {
  Aggregator,
  compileFilters,
  fieldSpecsOf,
  FilterError,
  recordContainsText,
  validateFilters,
  whereToFilters,
  type DateBucket,
  type FilterInput,
  type RecordContext,
} from './filters.js';
import { intersectsBBox, recordToFeature, type BBox, type Feature, type GeometryMode } from './geojson.js';
import { decryptPhoto, downloadStorageObject, isNotUploaded, photoStoragePath, PhotoError, prepareImage, thumbnailImage, type PreparedImage } from './photos.js';
import type {
  DataFS,
  LayerType,
  ProjectBody,
  ProjectFS,
  ProjectKeyFS,
  ProjectSettingsBody,
  ProjectSettingsFS,
  PhotoType,
  RecordType,
} from './types.js';

/** 読めない理由。Claudeにそのまま返し、利用者への案内に使わせる。 */
export type UnreadableReason =
  | 'legacy-scheme' // 旧グループ方式（コネクタでは読まない）
  | 'no-key' // 自分宛ての鍵が無い・開けない（再共有待ちなど）
  | 'key-mismatch' // 開けた鍵がプロジェクトのDEK公開鍵と対でない（採用しない）
  | 'decrypt-failed';

const REASON_TEXT: { [K in UnreadableReason]: string } = {
  'legacy-scheme': '旧方式で暗号化されたプロジェクトです。コネクタでは読めません',
  'no-key': '自分宛ての鍵がありません（管理者による鍵の再共有が必要です）',
  'key-mismatch': '保存されている鍵がプロジェクトの鍵と一致しないため、使用しませんでした',
  'decrypt-failed': '復号できませんでした',
};

export class ConnectorError extends Error {}

type OpenedProject = { fs: ProjectFS; dekPrivateKey: string };

const publicKeysOf = async (firestore: Firestore, uid: string): Promise<{ current?: string; history: string[] }> => {
  const current = await getDoc(doc(firestore, 'publicKeys', uid));
  const historySnap = await getDocs(collection(firestore, 'publicKeys', uid, 'history'));
  const history = historySnap.docs
    .map((d) => d.data() as { publicKey: string; keyVersion: number })
    .sort((a, b) => b.keyVersion - a.keyVersion)
    .map((entry) => entry.publicKey);
  return { current: (current.data() as { publicKey?: string } | undefined)?.publicKey, history };
};

export class EcorisMapReader {
  // プロジェクトごとのDEK（利用者ごと）。開けたものだけ持つ（開けなかった結果は残さない＝再共有後に読めるように）
  private dekCache = new Map<string, string>();
  // 読んだレイヤ（利用者・プロジェクト・レイヤごと）。続けて絞り込み・集計するときに読み直さない
  private layerCache = new Map<string, { at: number; value: LayerRead }>();
  private layerCacheSize = 0;

  constructor(private account: Account) {}

  /** 読み取りのたびに、有効なトークンの Firestore を用意する（期限が近ければ取り直す）。 */
  private async session(): Promise<{ firestore: Firestore; uid: string; privateKey: string }> {
    const connection: Connection = await this.account.getConnection();
    return { firestore: await connection.getFirestore(), uid: connection.uid, privateKey: connection.privateKey };
  }

  /** 自分宛ての keys/{uid} を開け、プロジェクトのDEK公開鍵と対であることを確かめてDEK秘密鍵を返す。 */
  private async unwrapDEK(projectId: string, fs: ProjectFS): Promise<string | UnreadableReason> {
    if (fs.cryptoScheme !== 'dek' || !fs.dekPublicKey) return 'legacy-scheme';
    const { firestore, uid, privateKey } = await this.session();
    const cacheKey = `${uid}/${projectId}`;
    const cached = this.dekCache.get(cacheKey);
    if (cached) return cached;

    const keySnap = await getDoc(doc(firestore, 'projects', projectId, 'keys', uid));
    const keyData = keySnap.data() as ProjectKeyFS | undefined;
    if (!keyData) return 'no-key';

    const wrapper = await publicKeysOf(firestore, keyData.wrapperUid);
    // 包んだ人の現行の公開鍵で確かめ、だめなら鍵を作り直す前の世代で確かめる
    const candidates = [...(wrapper.current ? [[wrapper.current]] : []), ...(wrapper.history.length > 0 ? [wrapper.history] : [])];
    let dekPrivateKey: string | undefined;
    for (const keys of candidates) {
      try {
        dekPrivateKey = await authDecryptWithKeys(keyData.encDek, privateKey, keys);
        break;
      } catch {
        // 次の候補へ
      }
    }
    if (dekPrivateKey === undefined) return 'no-key';
    if (!(await isDEKKeyPair(dekPrivateKey, fs.dekPublicKey))) return 'key-mismatch';

    this.dekCache.set(cacheKey, dekPrivateKey);
    return dekPrivateKey;
  }

  private async openProject(projectId: string): Promise<OpenedProject> {
    const { firestore, uid } = await this.session();
    let fs: ProjectFS | undefined;
    try {
      fs = (await getDoc(doc(firestore, 'projects', projectId))).data() as ProjectFS | undefined;
    } catch (e) {
      // メンバーでないプロジェクトはRulesで拒否される。存在の有無は区別して返さない
      if ((e as { code?: string }).code !== 'permission-denied') throw e;
      fs = undefined;
    }
    if (!fs || !fs.membersUid?.includes(uid)) {
      throw new ConnectorError('プロジェクトが見つからないか、メンバーではありません');
    }
    const dek = await this.unwrapDEK(projectId, fs);
    if (!isDEK(dek)) throw new ConnectorError(REASON_TEXT[dek]);
    return { fs, dekPrivateKey: dek };
  }

  private roleOf(fs: ProjectFS, uid: string): 'OWNER' | 'ADMIN' | 'MEMBER' {
    if (fs.ownerUid === uid) return 'OWNER';
    return fs.adminsUid?.includes(uid) ? 'ADMIN' : 'MEMBER';
  }

  async listProjects(includeArchived = false) {
    const { firestore, uid } = await this.session();
    const snap = await getDocs(query(collection(firestore, 'projects'), where('membersUid', 'array-contains', uid)));
    const results = await Promise.all(
      snap.docs.map(async (docSnap) => {
        const fs = docSnap.data() as ProjectFS;
        if (fs.archived === true && !includeArchived) return undefined;
        const base = {
          projectId: docSnap.id,
          role: this.roleOf(fs, uid),
          memberCount: fs.membersUid?.length ?? 0,
          archived: fs.archived === true,
        };
        const dek = await this.unwrapDEK(docSnap.id, fs);
        if (!isDEK(dek)) return { ...base, readable: false as const, reason: REASON_TEXT[dek] };
        try {
          const body = await decryptWithDEK<ProjectBody>(fs.encdata, dek);
          // フォルダ（プロジェクトをまとめるだけの入れ物）は一覧に出さない
          if (body.isGroup === true) return undefined;
          return { ...base, readable: true as const, name: body.name, abstract: body.abstract ?? '' };
        } catch {
          return { ...base, readable: false as const, reason: REASON_TEXT['decrypt-failed'] };
        }
      })
    );
    return results.filter((r) => r !== undefined);
  }

  private async loadLayers(projectId: string, dekPrivateKey: string): Promise<LayerType[]> {
    const { firestore } = await this.session();
    const snap = await getDoc(doc(firestore, 'projects', projectId, 'settings', 'default'));
    const settings = snap.data() as ProjectSettingsFS | undefined;
    if (!settings) return [];
    try {
      const body = await decryptWithDEK<ProjectSettingsBody>(settings.encdata, dekPrivateKey);
      return Array.isArray(body.layers) ? body.layers : [];
    } catch {
      throw new ConnectorError('レイヤ定義を復号できませんでした');
    }
  }

  async getProjectLayers(projectId: string) {
    const { dekPrivateKey } = await this.openProject(projectId);
    const layers = await this.loadLayers(projectId, dekPrivateKey);
    return layers
      .filter((layer) => layer.type === 'POINT' || layer.type === 'LINE' || layer.type === 'POLYGON' || layer.type === 'NONE')
      .map((layer) => ({
        layerId: layer.id,
        name: layer.name,
        type: layer.type,
        permission: layer.permission,
        fields: (layer.field ?? []).map((f) => ({
          name: f.name,
          format: f.format,
          ...(Array.isArray(f.list) && f.list.length > 0 ? { choices: f.list.map((item) => item.value) } : {}),
        })),
      }));
  }

  /**
   * レイヤの data doc を、Rules が許す範囲の問い合わせで集める。
   * 管理者はレイヤ全体、メンバーは「公開・共通」と「自分の分」。テンプレートは対象外。
   */
  private async fetchLayerDocs(projectId: string, layerId: string, fs: ProjectFS): Promise<DataFS[]> {
    const { firestore, uid } = await this.session();
    const dataCol = collection(firestore, 'projects', projectId, 'data');
    const byLayer = where('layerId', '==', layerId);
    const queries: Query[] =
      this.roleOf(fs, uid) === 'MEMBER'
        ? [
            query(dataCol, byLayer, where('permission', '==', 'PUBLIC')),
            query(dataCol, byLayer, where('permission', '==', 'COMMON')),
            query(dataCol, byLayer, where('userId', '==', uid)),
          ]
        : [query(dataCol, byLayer)];
    const snaps = await Promise.all(queries.map((q) => getDocs(q)));
    // 自分の公開分は2つの問い合わせに重なるので、docのIDで1つにする
    const byId = new Map<string, DataFS>();
    for (const snap of snaps) for (const d of snap.docs) byId.set(d.id, d.data() as DataFS);
    return [...byId.values()].filter((d) => d.permission !== 'TEMPLATE');
  }

  /**
   * レイヤを読み、復号した記録（削除済みを除く）と持ち主の組を返す。
   * 同じレイヤを続けて絞り込み・集計・写真の取り出しに使うことが多いので、少しの間（LAYER_CACHE_TTL_MS）覚えておく。
   */
  /**
   * レイヤを読む。覚えているものがあれば、Firestore の data doc（暗号文の版）が変わっていないことを確かめてから使う
   * （アプリで直した直後に古い内容を返さないため。復号し直しだけを省く）。
   * keepThumbnails: 写真の縮小版を返すときは、覚えたもの（縮小版を外してある）を使わずに復号し直す。
   */
  private async readLayer(projectId: string, layerId: string, options: { keepThumbnails?: boolean } = {}): Promise<LayerRead> {
    const { uid } = await this.session();
    const cacheKey = `${uid}/${projectId}/${layerId}`;
    // メンバーから外れていないかを毎回確かめる（覚えたレイヤだけで返さない）
    const { fs, dekPrivateKey } = await this.openProject(projectId);
    const layer = (await this.loadLayers(projectId, dekPrivateKey)).find((l) => l.id === layerId);
    if (!layer) throw new ConnectorError('レイヤが見つかりません（get_project_layers の layerId を指定してください）');
    const docs = await this.fetchLayerDocs(projectId, layer.id, fs);
    const signature = docsSignature(docs);
    if (!options.keepThumbnails) {
      const cached = this.recallLayer(cacheKey);
      if (cached && cached.signature === signature) return { ...cached, layer };
    }
    const value = await this.decryptLayerDocs(layer, docs, dekPrivateKey);
    this.rememberLayer(cacheKey, value);
    return value;
  }

  private async readLayerRecords(projectId: string, layer: LayerType, fs: ProjectFS, dekPrivateKey: string): Promise<LayerRead> {
    return this.decryptLayerDocs(layer, await this.fetchLayerDocs(projectId, layer.id, fs), dekPrivateKey);
  }

  private async decryptLayerDocs(layer: LayerType, docs: DataFS[], dekPrivateKey: string): Promise<LayerRead> {
    const groups = assembleChunkGroups(docs);
    const entries: RecordContext[] = [];
    let unreadableGroups = 0;
    let size = 0;
    for (const group of groups) {
      let records: RecordType[];
      size += group.encdata.reduce((sum, chunk) => sum + chunk.length, 0);
      try {
        const body = await decryptWithDEK<{ data: RecordType[] }>(group.encdata, dekPrivateKey);
        records = Array.isArray(body.data) ? body.data : [];
      } catch {
        // 旧グループ方式のまま残っている分など。件数だけ数えて返す
        unreadableGroups += 1;
        continue;
      }
      for (const record of records) {
        if (record.deleted === true) continue;
        entries.push({ record, owner: { userId: group.userId, permission: group.permission } });
      }
      // 大きなレイヤの復号の合間に、ほかの処理（時間切れの判定など）を進める
      await new Promise((resolve) => setImmediate(resolve));
    }
    return { layer, entries, unreadableGroups, size, signature: docsSignature(docs) };
  }

  /** 覚えているレイヤ。期限切れは捨て、使ったものは新しい扱いにする（古いものから捨てるため）。 */
  private recallLayer(cacheKey: string): LayerRead | undefined {
    const now = Date.now();
    for (const [key, entry] of this.layerCache) if (now - entry.at >= LAYER_CACHE_TTL_MS) this.forgetLayer(key);
    const entry = this.layerCache.get(cacheKey);
    if (!entry) return undefined;
    this.layerCache.delete(cacheKey);
    this.layerCache.set(cacheKey, entry);
    return entry.value;
  }

  /**
   * 読んだレイヤを覚える。サムネイル（記録の中の画像）は大きいので外して覚え、量（暗号文の大きさ）に上限を設ける。
   * 縮小版の写真は、覚えたものではなく読み直して返す。
   */
  private rememberLayer(cacheKey: string, value: LayerRead): void {
    if (value.size > LAYER_CACHE_MAX_ONE) {
      // 大きすぎて覚えない。前に覚えた古い内容も捨てる
      this.forgetLayer(cacheKey);
      return;
    }
    const slim: LayerRead = { ...value, entries: value.entries.map(withoutThumbnails) };
    this.forgetLayer(cacheKey);
    this.layerCache.set(cacheKey, { at: Date.now(), value: slim });
    this.layerCacheSize += value.size;
    while (this.layerCacheSize > LAYER_CACHE_MAX_TOTAL || this.layerCache.size > LAYER_CACHE_MAX) {
      const oldest = this.layerCache.keys().next().value;
      if (oldest === undefined) break;
      this.forgetLayer(oldest);
    }
  }

  private forgetLayer(cacheKey: string): void {
    const entry = this.layerCache.get(cacheKey);
    if (!entry) return;
    this.layerCache.delete(cacheKey);
    this.layerCacheSize -= entry.value.size;
  }

  /** 絞り込み（範囲・where・filters）を1つの判定にまとめる。項目名や値の誤りは ConnectorError で返す。 */
  private matcher(layer: LayerType, params: RecordQuery): (ctx: RecordContext) => boolean {
    let test: (ctx: RecordContext) => boolean;
    try {
      test = compileFilters([...whereToFilters(params.where), ...(params.filters ?? [])], fieldSpecsOf(layer));
    } catch (e) {
      if (e instanceof FilterError) throw new ConnectorError(e.message);
      throw e;
    }
    const bbox = params.bbox;
    return (ctx) => (!bbox || intersectsBBox(ctx.record, bbox)) && test(ctx);
  }

  async getLayerRecords(params: RecordQuery & { projectId: string; layerId: string; limit: number; offset: number; geometry: GeometryMode }) {
    const { projectId, layerId, limit, offset, geometry } = params;
    const { layer, entries, unreadableGroups } = await this.readLayer(projectId, layerId);
    const match = this.matcher(layer, params);
    const matched = entries.filter(match);
    const page = matched.slice(offset, offset + limit).map((ctx): Feature => recordToFeature(ctx.record, layer, ctx.owner, geometry));
    return {
      type: 'FeatureCollection' as const,
      layer: { layerId: layer.id, name: layer.name, type: layer.type },
      totalMatched: matched.length,
      returned: page.length,
      offset,
      hasMore: offset + page.length < matched.length,
      ...unreadableNote(unreadableGroups),
      features: page,
    };
  }

  /** 絞り込んだ記録を、項目ごとに数える・数の項目の統計を出す。記録そのものは返さない。 */
  async summarizeLayer(
    params: RecordQuery & { projectId: string; layerId: string; groupBy: string[]; stats: string[]; dateBucket?: DateBucket; limit: number }
  ) {
    const { layer, entries, unreadableGroups } = await this.readLayer(params.projectId, params.layerId);
    const match = this.matcher(layer, params);
    const specs = fieldSpecsOf(layer);
    const lookup = (name: string) => {
      const spec = specs.get(name);
      if (!spec) throw new ConnectorError(`項目「${name}」はこのレイヤにありません（使える項目: ${[...specs.keys()].join('、')}）`);
      return spec;
    };
    let aggregator: Aggregator;
    try {
      aggregator = new Aggregator(params.groupBy.map(lookup), params.stats.map(lookup), params.dateBucket);
    } catch (e) {
      if (e instanceof FilterError) throw new ConnectorError(e.message);
      throw e;
    }
    for (const ctx of entries) if (match(ctx)) aggregator.add(ctx);
    return {
      layer: { layerId: layer.id, name: layer.name, type: layer.type },
      totalRecords: entries.length,
      ...aggregator.result(params.limit),
      ...unreadableNote(unreadableGroups),
    };
  }

  /**
   * 参加しているプロジェクトをまたいで記録を探す。
   * 時間がかかるので、上限時間（SEARCH_DEADLINE_MS）を超えそうなら新しいレイヤを読み始めず、途中までの結果を返す。
   * 1つのプロジェクトの失敗で全体を止めない（読めなかったプロジェクトとして理由を返す）。
   */
  async searchProjects(params: {
    text?: string;
    filters?: FilterInput[];
    layerName?: string;
    projectIds?: string[];
    includeArchived: boolean;
    limit: number;
    geometry: GeometryMode;
    countOnly: boolean;
  }) {
    try {
      validateFilters(params.filters);
    } catch (e) {
      if (e instanceof FilterError) throw new ConnectorError(e.message);
      throw e;
    }
    const deadline = Date.now() + SEARCH_DEADLINE_MS;
    const timeLeft = () => deadline - Date.now();
    const { firestore, uid } = await this.session();
    const snap = await getDocs(query(collection(firestore, 'projects'), where('membersUid', 'array-contains', uid)));
    const wanted = params.projectIds && params.projectIds.length > 0 ? new Set(params.projectIds) : undefined;
    const targets = snap.docs.filter((d) => (!wanted || wanted.has(d.id)) && ((d.data() as ProjectFS).archived !== true || params.includeArchived));
    const layerNeedle = params.layerName ? normalize(params.layerName) : undefined;
    const filterFields = (params.filters ?? []).map((f) => f.field);

    type ProjectResult = { projectId: string; name: string; layers: { layerId: string; name: string; matched: number }[]; remainingLayers?: string[] };
    const projects: ProjectResult[] = [];
    const unreadable: { projectId: string; reason: string }[] = [];
    const unscanned: string[] = [];
    const features: Feature[] = [];
    let totalMatched = 0;
    let scannedLayers = 0;
    let incompatibleLayers = 0;
    let compiledLayers = 0;
    let firstFilterError: string | undefined;
    let scannedProjects = 0;

    /** 残り時間までに終わらなければ、待つのをやめる（読み込みは裏で続き、終われば覚えておく）。 */
    const withinDeadline = <T>(work: Promise<T>): Promise<T | typeof TIMED_OUT> => {
      const left = timeLeft();
      if (left <= 0) return Promise.resolve(TIMED_OUT);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), left);
      });
      work.catch(() => undefined);
      return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
    };

    const scanProject = async (docSnap: (typeof targets)[number]): Promise<void> => {
      if (timeLeft() < SEARCH_START_MARGIN_MS) {
        unscanned.push(docSnap.id);
        return;
      }
      const fs = docSnap.data() as ProjectFS;
      const opened = await withinDeadline(
        (async () => {
          const dek = await this.unwrapDEK(docSnap.id, fs);
          if (!isDEK(dek)) return { reason: REASON_TEXT[dek] };
          let body: ProjectBody;
          try {
            body = await decryptWithDEK<ProjectBody>(fs.encdata, dek);
          } catch {
            return { reason: REASON_TEXT['decrypt-failed'] };
          }
          if (body.isGroup === true) return { group: true as const };
          return { dek, body, layers: await this.loadLayers(docSnap.id, dek) };
        })()
      );
      if (opened === TIMED_OUT) {
        unscanned.push(docSnap.id);
        return;
      }
      if ('group' in opened) return;
      if ('reason' in opened) {
        unreadable.push({ projectId: docSnap.id, reason: opened.reason ?? REASON_TEXT['decrypt-failed'] });
        return;
      }
      const { dek, body } = opened;
      const result: ProjectResult = { projectId: docSnap.id, name: body.name, layers: [] };
      // このプロジェクトの結果は、終わる（または途中で区切る）まで手元に溜め、最後に全体へ合わせる
      const local: Feature[] = [];
      let localMatched = 0;
      let localLayers = 0;
      const layers = opened.layers.filter(
        (l) =>
          (l.type === 'POINT' || l.type === 'LINE' || l.type === 'POLYGON' || l.type === 'NONE') &&
          (!layerNeedle || normalize(l.name).includes(layerNeedle)) &&
          // 条件の項目を持たないレイヤは探さない（コネクタが付ける項目は、どのレイヤにもある）
          filterFields.every((name) => name.startsWith('_') || (l.field ?? []).some((f) => f.name === name))
      );
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        // 項目の型に合わない条件（文字の項目に日付の範囲など）は、読む前に分かるので読まない
        let test: (ctx: RecordContext) => boolean;
        try {
          test = compileFilters(params.filters, fieldSpecsOf(layer));
          compiledLayers += 1;
        } catch (e) {
          if (!(e instanceof FilterError)) throw e;
          firstFilterError ??= e.message;
          incompatibleLayers += 1;
          continue;
        }
        if (timeLeft() < SEARCH_START_MARGIN_MS) {
          result.remainingLayers = layers.slice(i).map((l) => l.id);
          break;
        }
        // 横断検索は、覚えているレイヤを確かめずに使う（数分前までの内容のことがある。速さを優先）
        const cacheKey = `${uid}/${docSnap.id}/${layer.id}`;
        let read = this.recallLayer(cacheKey);
        if (!read) {
          let fresh: LayerRead | typeof TIMED_OUT;
          try {
            fresh = await withinDeadline(this.readLayerRecords(docSnap.id, layer, fs, dek).then((r) => (this.rememberLayer(cacheKey, r), r)));
          } catch (e) {
            if (e instanceof NotConnectedError) throw e;
            // 一時的な失敗。ここから先のレイヤは続きの検索に回す
            console.error('[ecorismap-connector] search layer', docSnap.id, layer.id, e);
            result.remainingLayers = layers.slice(i).map((l) => l.id);
            break;
          }
          if (fresh === TIMED_OUT) {
            result.remainingLayers = layers.slice(i).map((l) => l.id);
            break;
          }
          read = fresh;
        }
        localLayers += 1;
        let matched = 0;
        for (const ctx of read.entries) {
          if (params.text && !recordContainsText(ctx, params.text)) continue;
          if (!test(ctx)) continue;
          matched += 1;
          if (!params.countOnly) {
            const feature = recordToFeature(ctx.record, layer, ctx.owner, params.geometry);
            feature.properties = { _projectId: docSnap.id, _projectName: body.name, _layerId: layer.id, _layerName: layer.name, ...feature.properties };
            local.push(feature);
          }
        }
        localMatched += matched;
        if (matched > 0) result.layers.push({ layerId: layer.id, name: layer.name, matched });
      }
      scannedProjects += 1;
      scannedLayers += localLayers;
      totalMatched += localMatched;
      for (const feature of local) if (features.length < params.limit) features.push(feature);
      projects.push(result);
    };

    // 同時に読むプロジェクトの数を絞る（Firestore と復号の負荷を抑える）。1つの失敗で全体を止めない
    let next = 0;
    const worker = async () => {
      while (next < targets.length) {
        const docSnap = targets[next++];
        try {
          await scanProject(docSnap);
        } catch (e) {
          if (e instanceof NotConnectedError) throw e;
          console.error('[ecorismap-connector] search', docSnap.id, e);
          unreadable.push({ projectId: docSnap.id, reason: e instanceof ConnectorError ? e.message : '読み取りに失敗しました' });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEARCH_CONCURRENCY, targets.length) }, worker));
    // 条件がどのレイヤでも使えなかった（書き間違いなど）なら、0件ではなく誤りとして返す
    if (compiledLayers === 0 && firstFilterError) throw new ConnectorError(firstFilterError);

    const withHits = projects.filter((p) => p.layers.length > 0).sort((a, b) => sumMatched(b) - sumMatched(a));
    const partial = projects.filter((p) => p.remainingLayers && p.remainingLayers.length > 0);
    const incomplete = unscanned.length > 0 || partial.length > 0;
    return {
      totalMatched,
      scannedProjects,
      scannedLayers,
      projects: withHits.map((p) => ({ projectId: p.projectId, name: p.name, matched: sumMatched(p), layers: p.layers })),
      ...(incompatibleLayers > 0 ? { incompatibleLayers, incompatibleNote: '条件の項目の型（数・日付など）が合わないレイヤは探していません' } : {}),
      ...(unreadable.length > 0 ? { unreadableProjects: unreadable } : {}),
      ...(incomplete
        ? {
            incomplete: true,
            unscannedProjectIds: unscanned,
            partialProjects: partial.map((p) => ({ projectId: p.projectId, remainingLayerIds: p.remainingLayers })),
            note:
              '時間内に探しきれませんでした。続きは projectIds に unscannedProjectIds と partialProjects の projectId を指定して呼び直してください。' +
              '呼び直した分のプロジェクトの結果は、前回の結果に足さずに置き換えてください（読んだレイヤは覚えているので、2回目は速くなります）。' +
              'layerName で探すレイヤを絞ると速くなります',
          }
        : {}),
      ...(params.countOnly ? {} : { returned: features.length, hasMore: features.length < totalMatched, features }),
    };
  }

  /**
   * 記録の写真を、Claude に渡せる画像にする。size=preview は記録の中のサムネイル、full は Storage から読んで復号し縮める。
   * 写真を指す情報（鍵・URL）は返さない。時間と大きさに上限を設け、超えた分は photoId で改めて読むよう案内する。
   */
  async getRecordPhotos(params: {
    projectId: string;
    layerId: string;
    recordId: string;
    field?: string;
    photoId?: string;
    size: 'preview' | 'full';
    maxPhotos: number;
  }): Promise<{ summary: unknown; images: PreparedImage[] }> {
    const deadline = Date.now() + PHOTO_BUDGET_MS;
    // 縮小版は記録の中にある（full で元の写真が読めないときの代わりにも使う）ので、縮小版を外して覚えたものではなく読み直したものを使う
    const { layer, entries } = await this.readLayer(params.projectId, params.layerId, { keepThumbnails: true });
    const ctx = entries.find((e) => e.record.id === params.recordId);
    if (!ctx) throw new ConnectorError('記録が見つかりません（get_layer_records の id を指定してください）');
    const photoFields = (layer.field ?? []).filter((f) => f.format === 'PHOTO').map((f) => f.name);
    if (params.field && !photoFields.includes(params.field)) {
      throw new ConnectorError(`「${params.field}」は写真の項目ではありません（写真の項目: ${photoFields.join('、') || 'なし'}）`);
    }
    const candidates: { field: string; index: number; photo: PhotoType }[] = [];
    for (const name of params.field ? [params.field] : photoFields) {
      const value = ctx.record.field?.[name];
      if (!Array.isArray(value)) continue;
      value.forEach((photo, index) => {
        if (photo && (!params.photoId || photo.id === params.photoId)) candidates.push({ field: name, index, photo });
      });
    }
    if (candidates.length === 0) throw new ConnectorError(params.photoId ? 'その写真はこの記録にありません' : 'この記録には写真がありません');

    const chosen = candidates.slice(0, params.maxPhotos);
    type Outcome = { image?: PreparedImage; status: string };
    let headers: Promise<{ [name: string]: string }> | undefined;
    const load = async ({ photo }: (typeof chosen)[number]): Promise<Outcome> => {
      if (Date.now() > deadline) return { status: '時間内に読みきれませんでした。photoId を指定して改めて読んでください' };
      try {
        if (params.size === 'preview') {
          const image = thumbnailImage(photo);
          if (!image) throw new PhotoError('この写真には縮小版がありません（size: full で読めます）');
          return { image, status: 'ok' };
        }
        if (isNotUploaded(photo)) throw new PhotoError('この写真はクラウドに上がっていません（撮った端末にだけあります）', true);
        const path = photoStoragePath(params.projectId, params.layerId, ctx.record, photo);
        if (!path) throw new PhotoError('写真の保存先が分かりません');
        headers ??= this.account.getConnection().then((c) => c.getStorageHeaders());
        const encrypted = await downloadStorageObject(this.account.configuration, await headers, path, deadline - Date.now());
        if (Date.now() > deadline) return { status: '時間内に読みきれませんでした。photoId を指定して改めて読んでください' };
        return { image: prepareImage(await decryptPhoto(encrypted, photo)), status: 'ok' };
      } catch (e) {
        // 元の写真が読めなくても、記録に縮小版があれば代わりに見せる（理由を添える）
        if (e instanceof PhotoError && e.previewFallback && params.size === 'full' && thumbnailImage(photo)) {
          const preview = thumbnailImage(photo);
          if (preview) return { image: preview, status: `preview（${e.message}。代わりに記録の縮小版を返しました）` };
        }
        if (e instanceof NotConnectedError) throw e;
        if (!(e instanceof PhotoError)) console.error('[ecorismap-connector] photo', e);
        return { status: e instanceof PhotoError ? e.message : '写真を読めませんでした' };
      }
    };
    // 2枚ずつ並行して読む（通信の待ち時間を重ねる）
    const outcomes: Outcome[] = new Array(chosen.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(PHOTO_CONCURRENCY, chosen.length) }, async () => {
        while (next < chosen.length) {
          const i = next++;
          outcomes[i] = await load(chosen[i]);
        }
      })
    );

    // 返す量に上限を設ける（大きなPNGなどが続くと、会話に載せられる量を超えるため）
    const images: PreparedImage[] = [];
    let total = 0;
    const photos = chosen.map(({ field, index, photo }, i) => {
      const base = { field, index, photoName: photo.name ?? null, photoId: photo.id ?? null };
      const outcome = outcomes[i];
      if (outcome.image) {
        if (total + outcome.image.data.length > PHOTO_MAX_RESPONSE_CHARS) {
          return { ...base, status: '1回に返せる量を超えたため省きました。photoId を指定して改めて読んでください' };
        }
        total += outcome.image.data.length;
        images.push(outcome.image);
        return { ...base, status: outcome.status, ...(outcome.image.width ? { width: outcome.image.width, height: outcome.image.height } : {}) };
      }
      return { ...base, status: outcome.status };
    });
    return {
      summary: {
        recordId: params.recordId,
        size: params.size,
        totalPhotos: candidates.length,
        returned: images.length,
        ...(candidates.length > chosen.length ? { note: `写真は全部で${candidates.length}枚あります。残りは photoId を指定して読んでください` } : {}),
        photos,
      },
      images,
    };
  }
}

export type RecordQuery = { bbox?: BBox; where?: { [key: string]: string | number }; filters?: FilterInput[] };

/** 読んだレイヤ。size は暗号文の大きさ（覚えておく量の目安）。 */
type LayerRead = { layer: LayerType; entries: RecordContext[]; unreadableGroups: number; size: number; signature: string };

/** data doc の版（id と暗号化した時刻）。変わっていなければ、覚えた復号結果をそのまま使える */
const docsSignature = (docs: DataFS[]): string =>
  docs
    .map((d) => `${d.layerId}/${d.userId}/${d.permission}/${d.chunkIndex ?? 0}/${d.encryptedAt?.seconds ?? 0}.${d.encryptedAt?.nanoseconds ?? 0}`)
    .sort()
    .join('|');

const LAYER_CACHE_TTL_MS = Number(process.env.ECORISMAP_CONNECTOR_LAYER_CACHE_MS ?? 5 * 60 * 1000);
const LAYER_CACHE_MAX = 300;
/** 覚えておく暗号文の合計（文字数）。復号した中身はおよそこの数倍のメモリを使う */
const LAYER_CACHE_MAX_TOTAL = 80 * 1024 * 1024;
const LAYER_CACHE_MAX_ONE = 40 * 1024 * 1024;
const SEARCH_DEADLINE_MS = Number(process.env.ECORISMAP_CONNECTOR_SEARCH_DEADLINE_MS ?? 40_000);
/** 残り時間がこれより少なければ、新しいプロジェクト・レイヤを読み始めない */
const SEARCH_START_MARGIN_MS = Math.min(6_000, SEARCH_DEADLINE_MS / 4);
const SEARCH_CONCURRENCY = 4;
const TIMED_OUT = Symbol('timed-out');
const PHOTO_BUDGET_MS = 40_000;
const PHOTO_CONCURRENCY = 2;
/** 1回の返事に載せる画像の合計（base64の文字数） */
const PHOTO_MAX_RESPONSE_CHARS = 8 * 1024 * 1024;

/** 覚えておく記録から、写真のサムネイル（大きな文字列）を外す。 */
const withoutThumbnails = (ctx: RecordContext): RecordContext => {
  const field = ctx.record.field ?? {};
  let changed = false;
  const slim: RecordType['field'] = {};
  for (const [name, value] of Object.entries(field)) {
    if (Array.isArray(value) && value.some((p) => p && typeof p === 'object' && 'thumbnail' in p)) {
      slim[name] = value.map((p) => ({ ...p, thumbnail: undefined }));
      changed = true;
    } else {
      slim[name] = value;
    }
  }
  return changed ? { ...ctx, record: { ...ctx.record, field: slim } } : ctx;
};

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
const sumMatched = (p: { layers: { matched: number }[] }) => p.layers.reduce((s, l) => s + l.matched, 0);

const unreadableNote = (unreadableGroups: number) =>
  unreadableGroups > 0 ? { unreadableGroups, note: `${unreadableGroups}人分のデータは旧方式の暗号のため読めませんでした` } : {};

const isDEK = (value: string | UnreadableReason): value is string => !(value in REASON_TEXT);
