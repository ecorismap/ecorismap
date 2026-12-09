/**
 * 暗号方式（dek / legacy）の分岐にかかわるユニットテスト。
 *
 * - getAllProjects: 鍵の再共有待ちのDEKプロジェクト、旧方式（0.7.0 までの Virgil グループ暗号）のプロジェクトの扱い
 * - 旧方式のプロジェクトは読み書きしない（復号を試みない・書き込みは失敗させて doc を書かない・判定をキャッシュしない）
 * - uploadProjectSettings: 更新日時を明示したとき、マップで保存された古い日時を Timestamp に作り直す
 * - addMemberKey の在籍確認
 */
import {
  addMemberKey,
  clearProjectCryptoCache,
  decryptProjectData,
  getAllProjects,
  updateProject,
  uploadProjectSettings,
} from '../firestore';
import { decryptWithDEK, encryptWithDEK } from '../../virgilsecurity/dek';
import { unwrapDEK, wrapDEKForMember } from '../../crypto';
import { getDoc, getDocsFromServer, setDoc, updateDoc } from '../firebase';
import { t } from '../../../i18n/config';
import { ProjectSettingsType, ProjectType } from '../../../types';

jest.mock('../../../constants/AppConstants', () => ({
  FUNC_ENCRYPTION: true,
}));

jest.mock('../../crypto', () => ({
  wrapDEKForMember: jest.fn(),
  unwrapDEK: jest.fn(),
}));

jest.mock('../publicKeys', () => ({
  clearPublicKeyLedgerCache: jest.fn(),
  getPublicKeyFromLedger: jest.fn(),
}));

jest.mock('../../virgilsecurity/dek', () => ({
  createProjectDEK: jest.fn(),
  encryptWithDEK: jest.fn(),
  decryptWithDEK: jest.fn(),
  isDEKKeyPair: jest.fn(async () => true),
}));

jest.mock('../../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));

jest.mock('../firebase', () => ({
  auth: { currentUser: { uid: 'owner-a' } },
  firestore: {},
  functions: {},
  firebaseReady: Promise.resolve(),
  // doc()/collection() はパス文字列、query() は「コレクション|条件」の文字列を返し、読み取りをパスで引けるようにする
  doc: jest.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  collection: jest.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  where: jest.fn((field: string, _op: string, value: unknown) => `${field}=${String(value)}`),
  query: jest.fn((col: string, ...conds: string[]) => [col, ...conds].join('|')),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  getDocsFromServer: jest.fn(),
  deleteDoc: jest.fn(),
  httpsCallable: jest.fn(),
  setDoc: jest.fn(),
  updateDoc: jest.fn(),
  writeBatch: jest.fn(),
  // new Timestamp(seconds, nanoseconds) でも作れるようにする（マップで保存された古い日時の作り直し用）
  Timestamp: Object.assign(
    jest.fn(function (this: Record<string, unknown>, seconds: number, nanoseconds: number) {
      this.seconds = seconds;
      this.nanoseconds = nanoseconds;
      this.toMillis = () => seconds * 1000 + Math.floor(nanoseconds / 1000000);
      this.isRebuiltTimestamp = true;
    }),
    { now: jest.fn(() => ({ seconds: 100, nanoseconds: 0, toMillis: () => 100000 })) }
  ),
}));

const mockedGetDoc = getDoc as jest.Mock;
const mockedGetDocsFromServer = getDocsFromServer as jest.Mock;
const mockedSetDoc = setDoc as jest.Mock;
const mockedUpdateDoc = updateDoc as jest.Mock;
const mockedEncryptWithDEK = encryptWithDEK as jest.Mock;
const mockedDecryptWithDEK = decryptWithDEK as jest.Mock;
const mockedUnwrapDEK = unwrapDEK as jest.Mock;
const mockedWrapDEK = wrapDEKForMember as jest.Mock;
const mockedT = t as unknown as jest.Mock;

const PID = 'project-1';
const OWNER = 'owner-a';
const MEMBER = 'member-b';
const OLD_TS = { seconds: 1, nanoseconds: 0, toMillis: () => 1000 };

const project: ProjectType = {
  id: PID,
  name: 'P',
  members: [],
  ownerUid: OWNER,
  adminsUid: [OWNER],
  membersUid: [OWNER, MEMBER],
  license: 'Free',
  storage: { count: 0 },
} as unknown as ProjectType;

const settings = { layers: [] } as unknown as ProjectSettingsType;
type TimestampOverride = NonNullable<Parameters<typeof uploadProjectSettings>[3]>;

// サーバー上のプロジェクト doc（テストごとに書き換える）。キーはプロジェクトID
let serverProjects: Record<string, Record<string, unknown> | undefined>;

const dekProjectFS = { ownerUid: OWNER, adminsUid: [OWNER], membersUid: [OWNER, MEMBER], encdata: ['DEK_ENC'], encryptedAt: OLD_TS, cryptoScheme: 'dek', dekPublicKey: 'DEK_PUB' };
// 旧方式（0.7.0 までのグループ暗号）: 方式の印も DEK 公開鍵も無い
const legacyProjectFS = { ownerUid: OWNER, adminsUid: [OWNER], membersUid: [OWNER, MEMBER], encdata: ['GROUP_ENC'], encryptedAt: OLD_TS };

/** 一覧のクエリ（getAllProjects）に、サーバー上のプロジェクトを返させる */
const serveProjectList = (ids: string[]) =>
  mockedGetDocsFromServer.mockImplementation(async (q: string) =>
    q.startsWith('projects|')
      ? { docs: ids.map((id) => ({ id, data: () => serverProjects[id] })) }
      : { docs: [], empty: true }
  );

const projectDocReads = (id: string) => mockedGetDoc.mock.calls.filter(([path]) => path === `projects/${id}`).length;

beforeEach(() => {
  jest.clearAllMocks();
  clearProjectCryptoCache();
  serverProjects = { [PID]: dekProjectFS };

  mockedGetDoc.mockImplementation(async (path: string) => {
    const [root, id, sub, subId] = path.split('/');
    if (root !== 'projects') return { data: () => undefined };
    if (sub === undefined) return { data: () => serverProjects[id] };
    if (sub === 'keys' && subId === OWNER && serverProjects[id]?.cryptoScheme === 'dek') {
      return { data: () => ({ encDek: 'WRAPPED', wrapperUid: OWNER, encryptedAt: OLD_TS }) };
    }
    return { data: () => undefined };
  });
  mockedGetDocsFromServer.mockResolvedValue({ docs: [], empty: true });
  mockedSetDoc.mockResolvedValue(undefined);
  mockedUpdateDoc.mockResolvedValue(undefined);

  mockedEncryptWithDEK.mockResolvedValue(['DEK_ENC']);
  // DEKで開けるのは DEK で暗号化したものだけ
  mockedDecryptWithDEK.mockImplementation(async (encdata: string[]) => {
    if (encdata[0] === 'DEK_ENC') return { name: 'P' };
    throw new Error('not DEK');
  });
  mockedUnwrapDEK.mockResolvedValue('DEK_PRIV');
  mockedWrapDEK.mockImplementation(async (_priv: string, uid: string) => `wrapped-for-${uid}`);
});

describe('uploadProjectSettings: 更新日時を明示したとき', () => {
  it('日時がマップ（{seconds, nanoseconds}）なら、同じ時刻の Timestamp に作り直して書く', async () => {
    // 2022〜2023年の設定は encryptedAt が {seconds, nanoseconds} のマップ。そのまま書くと Rules に拒否される
    const mapTimestamp = { seconds: 1667275500, nanoseconds: 123000000 } as unknown as TimestampOverride;

    const res = await uploadProjectSettings(PID, MEMBER, settings, mapTimestamp);

    expect(res.isOK).toBe(true);
    const [, written] = mockedSetDoc.mock.calls.find(([path]) => path === `projects/${PID}/settings/default`);
    expect(written.encryptedAt.isRebuiltTimestamp).toBe(true);
    expect(written.encryptedAt.seconds).toBe(1667275500);
    expect(written.encryptedAt.nanoseconds).toBe(123000000);
    expect(written.editorUid).toBe(MEMBER);
    expect(written.encdata).toEqual(['DEK_ENC']);
  });

  it('日時が Timestamp ならそのまま書く', async () => {
    const res = await uploadProjectSettings(PID, MEMBER, settings, OLD_TS as unknown as TimestampOverride);

    expect(res.isOK).toBe(true);
    expect(mockedSetDoc).toHaveBeenCalledWith(`projects/${PID}/settings/default`, {
      editorUid: MEMBER,
      encdata: ['DEK_ENC'],
      encryptedAt: OLD_TS,
    });
  });
});

describe('getAllProjects: 鍵の再共有待ちのプロジェクト', () => {
  it('DEK方式でプロジェクトの鍵を開けないとき、復号を試みず読めないものとして返す', async () => {
    serveProjectList([PID]);
    // 自分宛てのラップが今の鍵では開けない（鍵をリセットし、まだ再共有を受けていない）
    mockedUnwrapDEK.mockResolvedValue(undefined);

    const res = await getAllProjects(OWNER);

    expect(res.projects).toHaveLength(0);
    expect(res.message).toBe('common.message.cannotLoadProject');
    expect(res.unreadableGroupIds).toEqual([]);
    expect(mockedDecryptWithDEK).not.toHaveBeenCalled();
  });
});

describe('getAllProjects: プロジェクト doc の読み直し', () => {
  it('一覧のクエリで読んだ平文フィールドを使い、プロジェクト doc を読み直さない（自分宛ての鍵だけ読む）', async () => {
    serverProjects = { [PID]: dekProjectFS, p2: dekProjectFS };
    serveProjectList([PID, 'p2']);

    const res = await getAllProjects(OWNER);

    expect(res.projects?.map((p) => [p.id, p.name])).toEqual([
      [PID, 'P'],
      ['p2', 'P'],
    ]);
    expect(projectDocReads(PID)).toBe(0);
    expect(projectDocReads('p2')).toBe(0);
    expect(mockedGetDoc.mock.calls.map(([path]) => path).sort()).toEqual([`projects/${PID}/keys/${OWNER}`, `projects/p2/keys/${OWNER}`].sort());
  });

  it('一覧を通らない復号（データの取得など）は、これまでどおりプロジェクト doc から方式を判別する', async () => {
    const data = await decryptProjectData(new Date(), ['DEK_ENC'], OWNER, PID);

    expect(data).toEqual({ name: 'P' });
    expect(projectDocReads(PID)).toBe(1);
  });
});

describe('getAllProjects: 旧方式のプロジェクト', () => {
  it('復号を試みず（鍵も読まず）、旧方式向けの案内と、開けなかったIDを返す', async () => {
    serverProjects = { g1: legacyProjectFS, g2: legacyProjectFS };
    serveProjectList(['g1', 'g2']);

    const res = await getAllProjects(OWNER);

    expect(res.isOK).toBe(true);
    expect(res.projects).toHaveLength(0);
    expect(res.message).toBe('common.message.cannotLoadLegacyProject');
    expect(mockedT).toHaveBeenCalledWith('common.message.cannotLoadLegacyProject', { num: 2 });
    expect(res.unreadableGroupIds).toEqual(['g1', 'g2']);
    // 再共有の案内は出さない
    expect(mockedT).not.toHaveBeenCalledWith('common.message.cannotLoadProject');
    // 復号も、そのための読み取り（プロジェクト doc の読み直し・keys）もしない
    expect(mockedDecryptWithDEK).not.toHaveBeenCalled();
    expect(mockedUnwrapDEK).not.toHaveBeenCalled();
    expect(mockedGetDoc).not.toHaveBeenCalled();
  });

  it('新方式のプロジェクトは読め、旧方式の分だけを開けないものとして返す', async () => {
    serverProjects = { [PID]: dekProjectFS, g1: legacyProjectFS };
    serveProjectList([PID, 'g1']);

    const res = await getAllProjects(OWNER);

    expect(res.projects?.map((p) => [p.id, p.name, p.cryptoScheme])).toEqual([[PID, 'P', 'dek']]);
    expect(res.unreadableGroupIds).toEqual(['g1']);
    expect(res.message).toBe('common.message.cannotLoadLegacyProject');
    expect(mockedDecryptWithDEK).toHaveBeenCalledTimes(1);
    expect(mockedDecryptWithDEK).toHaveBeenCalledWith(['DEK_ENC'], 'DEK_PRIV');
    expect(projectDocReads('g1')).toBe(0);
  });

  it('再共有待ちのDEKプロジェクトと旧方式のプロジェクトが両方あれば、案内を両方出す', async () => {
    serverProjects = { [PID]: dekProjectFS, g1: legacyProjectFS };
    serveProjectList([PID, 'g1']);
    mockedUnwrapDEK.mockResolvedValue(undefined);

    const res = await getAllProjects(OWNER);

    expect(res.projects).toHaveLength(0);
    expect(res.message).toBe('common.message.cannotLoadProject\n\ncommon.message.cannotLoadLegacyProject');
    expect(res.unreadableGroupIds).toEqual(['g1']);
  });
});

describe('旧方式のプロジェクトは読み書きしない', () => {
  beforeEach(() => {
    serverProjects = { [PID]: legacyProjectFS };
  });

  it('updateProject は失敗し、doc を書かない', async () => {
    const res = await updateProject(project);

    expect(res).toEqual({ isOK: false, message: 'firebase.message.failUpdateProject', encryptedAt: undefined });
    expect(mockedUpdateDoc).not.toHaveBeenCalled();
    expect(mockedEncryptWithDEK).not.toHaveBeenCalled();
  });

  it('uploadProjectSettings は失敗し、doc を書かない', async () => {
    const res = await uploadProjectSettings(PID, OWNER, settings);

    expect(res.isOK).toBe(false);
    expect(mockedSetDoc).not.toHaveBeenCalled();
    expect(mockedEncryptWithDEK).not.toHaveBeenCalled();
  });

  it('復号は undefined を返し、鍵の読み取りも復号もしない', async () => {
    await expect(decryptProjectData(new Date(), ['GROUP_ENC'], OWNER, PID)).resolves.toBeUndefined();

    expect(mockedUnwrapDEK).not.toHaveBeenCalled();
    expect(mockedDecryptWithDEK).not.toHaveBeenCalled();
  });

  it('旧方式の判定はキャッシュしない（別の端末で新方式へ移されたら、次の書き込みから通る）', async () => {
    expect((await updateProject(project)).isOK).toBe(false);

    serverProjects = { [PID]: dekProjectFS };
    const res = await updateProject(project);

    expect(res.isOK).toBe(true);
    expect(projectDocReads(PID)).toBe(2);
    expect(mockedEncryptWithDEK).toHaveBeenCalledWith(expect.objectContaining({ name: 'P' }), 'DEK_PUB');
    expect(mockedUpdateDoc).toHaveBeenCalledWith(`projects/${PID}`, expect.objectContaining({ encdata: ['DEK_ENC'] }));
  });
});

describe('addMemberKey: 在籍確認', () => {
  it('requireCurrentMember のとき、サーバーの membersUid に居ない宛先には鍵を作らない', async () => {
    const res = await addMemberKey(PID, 'removed-c', { requireCurrentMember: true });
    expect(res.isOK).toBe(false);
    expect(mockedSetDoc).not.toHaveBeenCalled();
    expect(mockedWrapDEK).not.toHaveBeenCalled();
  });

  it('requireCurrentMember のとき、在籍中の宛先には鍵を作り直す', async () => {
    const res = await addMemberKey(PID, MEMBER, { requireCurrentMember: true });
    expect(res.isOK).toBe(true);
    expect(mockedSetDoc).toHaveBeenCalledWith(
      `projects/${PID}/keys/${MEMBER}`,
      expect.objectContaining({ encDek: `wrapped-for-${MEMBER}`, wrapperUid: OWNER })
    );
  });

  it('既定（メンバー追加: プロジェクト保存より先に呼ばれる）では在籍を確かめずに鍵を作る', async () => {
    const res = await addMemberKey(PID, 'new-d');
    expect(res.isOK).toBe(true);
    expect(mockedSetDoc).toHaveBeenCalledWith(`projects/${PID}/keys/new-d`, expect.anything());
  });
});
