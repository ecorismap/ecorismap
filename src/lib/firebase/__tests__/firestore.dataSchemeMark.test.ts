/**
 * uploadDataHelper が data doc に付ける方式の印（cryptoScheme）のユニットテスト。
 * 印は「新方式で書いた記録」の目印で、読めなかった記録が旧方式の残りかどうかの見分け（legacy）に使う。
 */
import { uploadDataHelper, clearProjectCryptoCache } from '../firestore';
import { unwrapDEK } from '../../crypto';
import { encryptWithDEK } from '../../virgilsecurity/dek';
import { getDoc, getDocs, writeBatch } from '../firebase';

// 暗号なしモード（FUNC_ENCRYPTION=false）もテストごとに切り替えられるよう、getter で返す
const mockFlags = { FUNC_ENCRYPTION: true };
jest.mock('../../../constants/AppConstants', () => ({
  get FUNC_ENCRYPTION() {
    return mockFlags.FUNC_ENCRYPTION;
  },
}));

jest.mock('../../crypto', () => ({
  wrapDEKForMember: jest.fn(),
  unwrapDEK: jest.fn(),
}));

jest.mock('../../virgilsecurity/dek', () => ({
  createProjectDEK: jest.fn(),
  encryptWithDEK: jest.fn(),
  decryptWithDEK: jest.fn(),
  isDEKKeyPair: jest.fn(async () => true),
}));

jest.mock('../../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));

jest.mock('../firebase', () => ({
  auth: { currentUser: { uid: 'member-b' } },
  firestore: {},
  functions: {},
  firebaseReady: Promise.resolve(),
  // doc() はパス文字列を返し、getDoc() がパスで結果を引けるようにする
  doc: jest.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  getDoc: jest.fn(),
  collection: jest.fn(),
  deleteDoc: jest.fn(),
  getDocs: jest.fn(),
  getDocsFromServer: jest.fn(),
  httpsCallable: jest.fn(),
  query: jest.fn(),
  setDoc: jest.fn(),
  updateDoc: jest.fn(),
  where: jest.fn(),
  writeBatch: jest.fn(),
  Timestamp: {
    now: jest.fn(() => ({ seconds: 0, nanoseconds: 0, toMillis: () => 0 })),
    // 既存の世代より時計が遅れているとき（L7）に使われる
    fromMillis: jest.fn((ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1000000, toMillis: () => ms })),
  },
}));

const mockedGetDoc = getDoc as jest.Mock;
const mockedGetDocs = getDocs as jest.Mock;
const mockedWriteBatch = writeBatch as jest.Mock;
const mockedUnwrapDEK = unwrapDEK as jest.Mock;
const mockedEncryptWithDEK = encryptWithDEK as jest.Mock;

const PROJECT_ID = 'project-1';
const UID = 'member-b';
const TS = { seconds: 0, nanoseconds: 0 };

// projects doc / keys doc（DEKプロジェクト）
const setupDekProject = () => {
  mockedGetDoc.mockImplementation(async (path: string) => {
    if (path === `projects/${PROJECT_ID}`) {
      return { data: () => ({ cryptoScheme: 'dek', dekPublicKey: 'PUB_KEY' }) };
    }
    if (path === `projects/${PROJECT_ID}/keys/${UID}`) {
      return { data: () => ({ encDek: 'WRAPPED_DEK', wrapperUid: 'admin-a', encryptedAt: TS }) };
    }
    return { data: () => undefined };
  });
  mockedUnwrapDEK.mockResolvedValue('DEK_PRIV');
};

// 方式の印が無いプロジェクト doc（暗号ありなら旧方式、暗号なしモードなら通常の doc）
const setupUnmarkedProject = () => {
  mockedGetDoc.mockImplementation(async (path: string) => {
    if (path === `projects/${PROJECT_ID}`) return { data: () => ({ ownerUid: 'owner-x' }) };
    return { data: () => undefined };
  });
};

// data doc のスナップショット（生のDataFS）
const dataDoc = (fields: Record<string, unknown>) => ({ data: () => fields, ref: `ref-${fields.layerId}` });

// writeBatch の set 呼び出しを記録するモック
const batches: { set: jest.Mock; delete: jest.Mock; commit: jest.Mock }[] = [];
const setupWriteBatch = () => {
  batches.length = 0;
  mockedWriteBatch.mockImplementation(() => {
    const b = { set: jest.fn(), delete: jest.fn(), commit: jest.fn().mockResolvedValue(undefined) };
    batches.push(b);
    return b;
  });
};
const allSetCalls = () => batches.flatMap((b) => b.set.mock.calls);

const upload = () => uploadDataHelper(PROJECT_ID, { userId: UID, layerId: 'layer-1', permission: 'PRIVATE', data: [] });

describe('uploadDataHelper のcryptoScheme印付与', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearProjectCryptoCache();
    mockFlags.FUNC_ENCRYPTION = true;
    setupWriteBatch();
    mockedEncryptWithDEK.mockResolvedValue(['ENC_DEK_DATA']);
  });

  afterAll(() => {
    mockFlags.FUNC_ENCRYPTION = true;
  });

  it('既存docの削除と新チャンクの書き込みを同一バッチでコミットする（中断で消えない）', async () => {
    setupDekProject();
    const oldDoc = dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0 });
    mockedGetDocs.mockResolvedValue({ docs: [oldDoc] });

    const res = await upload();

    expect(res.isOK).toBe(true);
    expect(batches).toHaveLength(1); // 削除と書き込みが1つのバッチ
    expect(batches[0].delete).toHaveBeenCalledWith(oldDoc.ref);
    expect(batches[0].set).toHaveBeenCalledTimes(1);
    expect(batches[0].commit).toHaveBeenCalledTimes(1);
  });

  it('DEKプロジェクトでは印が付く', async () => {
    setupDekProject();
    mockedGetDocs.mockResolvedValue({ docs: [] }); // 既存doc取得

    const res = await upload();

    expect(res.isOK).toBe(true);
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0][1].cryptoScheme).toBe('dek');
    expect(setCalls[0][1].encdata).toEqual(['ENC_DEK_DATA']);
  });

  it('暗号なしモードでは印フィールド自体が存在せず、DEKも使わない', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    setupUnmarkedProject();
    mockedGetDocs.mockResolvedValue({ docs: [] }); // 既存doc取得

    const res = await upload();

    expect(res.isOK).toBe(true);
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect('cryptoScheme' in setCalls[0][1]).toBe(false);
    expect(mockedEncryptWithDEK).not.toHaveBeenCalled();
    // 方式の判定のためにプロジェクト doc を読みに行かない
    expect(mockedGetDoc).not.toHaveBeenCalled();
  });

  it('旧方式のプロジェクトへは書き込めず、doc を書かない', async () => {
    setupUnmarkedProject();
    mockedGetDocs.mockResolvedValue({ docs: [] });

    await expect(upload()).rejects.toThrow('legacy group encryption is no longer supported');

    expect(mockedEncryptWithDEK).not.toHaveBeenCalled();
    expect(mockedWriteBatch).not.toHaveBeenCalled();
    // 既存docの取得（削除の準備）にも進まない
    expect(mockedGetDocs).not.toHaveBeenCalled();
  });
});
