import { collection, doc, getDoc, getDocs, query, where, type Firestore, type Query } from 'firebase/firestore';
import { assembleChunkGroups } from './chunks.js';
import { authDecryptWithKeys, decryptWithDEK, isDEKKeyPair } from './crypto.js';
import type { Account } from './account.js';
import type { Connection } from './firebase.js';
import { intersectsBBox, matchesWhere, recordToFeature, type BBox, type Feature, type GeometryMode } from './geojson.js';
import type {
  DataFS,
  LayerType,
  ProjectBody,
  ProjectFS,
  ProjectKeyFS,
  ProjectSettingsBody,
  ProjectSettingsFS,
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

  async getLayerRecords(params: {
    projectId: string;
    layerId: string;
    limit: number;
    offset: number;
    bbox?: BBox;
    where?: { [key: string]: string | number };
    geometry: GeometryMode;
  }) {
    const { projectId, layerId, limit, offset, bbox, geometry } = params;
    const { fs, dekPrivateKey } = await this.openProject(projectId);
    const layer = (await this.loadLayers(projectId, dekPrivateKey)).find((l) => l.id === layerId);
    if (!layer) throw new ConnectorError('レイヤが見つかりません（get_project_layers の layerId を指定してください）');

    const groups = assembleChunkGroups(await this.fetchLayerDocs(projectId, layerId, fs));
    const features: Feature[] = [];
    let unreadableGroups = 0;
    for (const group of groups) {
      let records: RecordType[];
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
        if (bbox && !intersectsBBox(record, bbox)) continue;
        if (params.where && !matchesWhere(record, params.where)) continue;
        features.push(recordToFeature(record, layer, group, geometry));
      }
    }

    const page = features.slice(offset, offset + limit);
    return {
      type: 'FeatureCollection' as const,
      layer: { layerId: layer.id, name: layer.name, type: layer.type },
      totalMatched: features.length,
      returned: page.length,
      offset,
      hasMore: offset + page.length < features.length,
      ...(unreadableGroups > 0
        ? { unreadableGroups, note: `${unreadableGroups}人分のデータは旧方式の暗号のため読めませんでした` }
        : {}),
      features: page,
    };
  }
}

const isDEK = (value: string | UnreadableReason): value is string => !(value in REASON_TEXT);
