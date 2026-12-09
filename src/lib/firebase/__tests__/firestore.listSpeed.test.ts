/**
 * プロジェクト一覧の取得を速くするための読み取りの省き方のテスト。
 *
 * - 自分宛ての鍵（keys/{uid}）は端末のキャッシュを先に試し、開けなければサーバーから読み直す
 * - 設定の更新日時は、一覧と分けて後から取れる（getAllProjects の deferSettingsUpdatedAt と getSettingsUpdatedAtMap）
 */
import { clearProjectCryptoCache, decryptProjectData, getAllProjects, getSettingsUpdatedAtMap } from '../firestore';
import { decryptWithDEK, isDEKKeyPair } from '../../virgilsecurity/dek';
import { unwrapDEK } from '../../crypto';
import { getDoc, getDocFromCache, getDocsFromServer } from '../firebase';

jest.mock('../../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true }));
jest.mock('../../crypto', () => ({ wrapDEKForMember: jest.fn(), unwrapDEK: jest.fn() }));
jest.mock('../publicKeys', () => ({ clearPublicKeyLedgerCache: jest.fn(), getPublicKeyFromLedger: jest.fn() }));
jest.mock('../../virgilsecurity/dek', () => ({
  createProjectDEK: jest.fn(),
  encryptWithDEK: jest.fn(),
  decryptWithDEK: jest.fn(),
  isDEKKeyPair: jest.fn(),
}));
jest.mock('../../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../firebase', () => ({
  auth: { currentUser: { uid: 'me' } },
  firestore: {},
  functions: {},
  firebaseReady: Promise.resolve(),
  // doc()/collection() はパス文字列、query() は「コレクション|条件」の文字列を返し、読み取りをパスで引けるようにする
  doc: jest.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  collection: jest.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  where: jest.fn((field: string, _op: string, value: unknown) => `${field}=${String(value)}`),
  query: jest.fn((col: string, ...conds: string[]) => [col, ...conds].join('|')),
  getDoc: jest.fn(),
  getDocFromCache: jest.fn(),
  getDocs: jest.fn(),
  getDocsFromServer: jest.fn(),
  Timestamp: { now: jest.fn(() => ({ seconds: 100, nanoseconds: 0, toMillis: () => 100000 })) },
}));

const mockedGetDoc = getDoc as jest.Mock;
const mockedGetDocFromCache = getDocFromCache as jest.Mock;
const mockedGetDocsFromServer = getDocsFromServer as jest.Mock;
const mockedUnwrapDEK = unwrapDEK as jest.Mock;
const mockedDecryptWithDEK = decryptWithDEK as jest.Mock;
const mockedIsDEKKeyPair = isDEKKeyPair as jest.Mock;

const ME = 'me';
const PID = 'project-1';
const TS = { seconds: 1, nanoseconds: 0, toMillis: () => 1000 };
const SETTINGS_TS = { seconds: 50, nanoseconds: 0, toMillis: () => 50000 };
const projectFS = {
  ownerUid: 'owner',
  adminsUid: ['owner'],
  membersUid: ['owner', ME],
  encdata: ['ENC'],
  encryptedAt: TS,
  cryptoScheme: 'dek',
  dekPublicKey: 'DEK_PUB',
};
const keyDoc = (encDek: string, wrapperUid = 'owner') => ({ data: () => ({ encDek, wrapperUid, encryptedAt: TS }) });

// 設定があるプロジェクト。無いものは空の結果、'broken' は読み取りに失敗させる
let projectsWithSettings: string[];
const serve = (projectIds: string[]) =>
  mockedGetDocsFromServer.mockImplementation(async (q: string) => {
    if (q.startsWith('projects|')) return { docs: projectIds.map((id) => ({ id, data: () => projectFS })) };
    const [, id] = q.split('/');
    if (id === 'broken') throw new Error('unavailable');
    return projectsWithSettings.includes(id)
      ? { empty: false, docs: [{ data: () => ({ encryptedAt: SETTINGS_TS }) }] }
      : { empty: true, docs: [] };
  });
const settingsQueries = () => mockedGetDocsFromServer.mock.calls.filter(([q]) => String(q).includes('/settings'));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  clearProjectCryptoCache();
  projectsWithSettings = [PID];
  serve([PID]);
  // 開封できるのは、いまの自分の鍵宛てのラップだけ
  mockedUnwrapDEK.mockImplementation(async (encDek: string) => (encDek === 'WRAP_CURRENT' ? 'DEK_PRIV' : undefined));
  mockedIsDEKKeyPair.mockResolvedValue(true);
  mockedDecryptWithDEK.mockResolvedValue({ name: 'P' });
  mockedGetDocFromCache.mockRejectedValue(new Error('not in cache'));
  mockedGetDoc.mockResolvedValue(keyDoc('WRAP_CURRENT'));
});

describe('自分宛ての鍵（keys/{uid}）の読み方', () => {
  it('キャッシュのラップを開けたら、サーバーを読まない', async () => {
    mockedGetDocFromCache.mockResolvedValue(keyDoc('WRAP_CURRENT'));

    const res = await getAllProjects(ME);

    expect(res.projects?.map((p) => p.name)).toEqual(['P']);
    expect(mockedGetDocFromCache).toHaveBeenCalledWith(`projects/${PID}/keys/${ME}`);
    expect(mockedGetDoc).not.toHaveBeenCalled();
  });

  it('キャッシュに無ければ、サーバーから読む', async () => {
    const res = await getAllProjects(ME);

    expect(res.projects?.map((p) => p.name)).toEqual(['P']);
    expect(mockedGetDoc).toHaveBeenCalledWith(`projects/${PID}/keys/${ME}`);
  });

  it('キャッシュのラップを開けなければ（鍵を作り直して再共有を受けたあと）、サーバーの新しいラップで開く', async () => {
    mockedGetDocFromCache.mockResolvedValue(keyDoc('WRAP_OLD'));

    const res = await getAllProjects(ME);

    expect(res.projects?.map((p) => p.name)).toEqual(['P']);
    expect(mockedUnwrapDEK.mock.calls.map(([encDek]) => encDek)).toEqual(['WRAP_OLD', 'WRAP_CURRENT']);
  });

  it('キャッシュのDEKがプロジェクトのDEK公開鍵と対でなければ採用せず、サーバーから読み直す', async () => {
    mockedGetDocFromCache.mockResolvedValue(keyDoc('WRAP_CURRENT', 'someone'));
    mockedIsDEKKeyPair.mockResolvedValueOnce(false).mockResolvedValue(true);

    const res = await getAllProjects(ME);

    expect(res.projects?.map((p) => p.name)).toEqual(['P']);
    expect(mockedGetDoc).toHaveBeenCalledTimes(1);
  });

  it('サーバーのラップがキャッシュと同じなら（再共有待ち）、開封をやり直さず読めないものとして返す', async () => {
    mockedGetDocFromCache.mockResolvedValue(keyDoc('WRAP_OLD'));
    mockedGetDoc.mockResolvedValue(keyDoc('WRAP_OLD'));

    const res = await getAllProjects(ME);

    expect(res.projects).toHaveLength(0);
    expect(res.message).toBe('common.message.cannotLoadProject');
    expect(mockedUnwrapDEK).toHaveBeenCalledTimes(1);
    expect(mockedDecryptWithDEK).not.toHaveBeenCalled();
  });

  it('開けなかった結果は覚えない（再共有を受けたあとの再取得で開ける）', async () => {
    mockedGetDoc.mockResolvedValue(keyDoc('WRAP_OLD'));
    expect((await getAllProjects(ME)).projects).toHaveLength(0);

    mockedGetDoc.mockResolvedValue(keyDoc('WRAP_CURRENT'));
    expect((await getAllProjects(ME)).projects?.map((p) => p.name)).toEqual(['P']);
  });
});

describe('設定の更新日時を一覧と分けて取る', () => {
  it('deferSettingsUpdatedAt を付けた一覧の取得は、設定を読まない', async () => {
    const res = await getAllProjects(ME, false, false, { deferSettingsUpdatedAt: true });

    expect(res.projects?.map((p) => [p.name, p.settingsEncryptedAt])).toEqual([['P', undefined]]);
    expect(settingsQueries()).toHaveLength(0);
  });

  it('付けなければ、これまでどおり設定の更新日時を入れて返す', async () => {
    const res = await getAllProjects(ME);

    expect(res.projects?.[0].settingsEncryptedAt).toEqual(new Date(50000));
    expect(settingsQueries()).toHaveLength(1);
  });

  it('getSettingsUpdatedAtMap: 設定があれば日時、無ければ null、読めなかったものは入れない', async () => {
    const map = await getSettingsUpdatedAtMap([PID, 'no-settings', 'broken']);

    expect(map).toEqual({ [PID]: new Date(50000), 'no-settings': null });
    expect('broken' in map).toBe(false);
  });
});

describe('プロジェクトを開くときの鍵の取得', () => {
  const projectDoc = { data: () => projectFS };
  const serveDocs = () =>
    mockedGetDoc.mockImplementation(async (path: string) =>
      path.includes('/keys/') ? keyDoc('WRAP_CURRENT') : projectDoc
    );
  const reads = (suffix: string) => mockedGetDoc.mock.calls.filter(([path]) => String(path).endsWith(suffix)).length;

  it('同時に始まった復号は、鍵の取得（doc の読み取りと開封）を1回で共有する', async () => {
    serveDocs();

    const results = await Promise.all([
      decryptProjectData(new Date(), ['ENC'], ME, PID),
      decryptProjectData(new Date(), ['ENC'], ME, PID),
      decryptProjectData(new Date(), ['ENC'], ME, PID),
    ]);

    expect(results).toEqual([{ name: 'P' }, { name: 'P' }, { name: 'P' }]);
    expect(reads(`projects/${PID}`)).toBe(1);
    expect(reads(`/keys/${ME}`)).toBe(1);
    expect(mockedUnwrapDEK).toHaveBeenCalledTimes(1);
  });

  it('projectId を指定したクリアは、そのプロジェクトの鍵だけを捨てる', async () => {
    serveDocs();
    await decryptProjectData(new Date(), ['ENC'], ME, PID);
    await decryptProjectData(new Date(), ['ENC'], ME, 'other');
    expect(mockedUnwrapDEK).toHaveBeenCalledTimes(2);

    clearProjectCryptoCache(PID);
    await decryptProjectData(new Date(), ['ENC'], ME, 'other');
    expect(mockedUnwrapDEK).toHaveBeenCalledTimes(2);
    await decryptProjectData(new Date(), ['ENC'], ME, PID);
    expect(mockedUnwrapDEK).toHaveBeenCalledTimes(3);
  });

  it('鍵の取得に失敗しても、次の復号は取り直せる', async () => {
    mockedGetDoc.mockRejectedValueOnce(new Error('unavailable'));
    await expect(decryptProjectData(new Date(), ['ENC'], ME, PID)).rejects.toThrow('unavailable');

    serveDocs();
    expect(await decryptProjectData(new Date(), ['ENC'], ME, PID)).toEqual({ name: 'P' });
  });
});
