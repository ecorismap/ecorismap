import {
  migrateSelfDataToDEK,
  migrateRemainingDataToDEK,
  uploadDataHelper,
  clearProjectCryptoCache,
  collectUnmarkedDekGroups,
  downloadPublicData,
  SelfMigrationInputType,
} from '../firestore';
import { decryptEThree, encryptEThree, unwrapDEK } from '../../virgilsecurity/e3kit';
import { decryptWithDEK, encryptWithDEK } from '../../virgilsecurity/dek';
import { getDoc, getDocs, writeBatch } from '../firebase';

jest.mock('../../../constants/AppConstants', () => ({
  FUNC_ENCRYPTION: true,
  CREATE_DEK_PROJECTS: true,
}));

jest.mock('../../virgilsecurity/e3kit', () => ({
  decryptEThree: jest.fn(),
  encryptEThree: jest.fn(),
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
const mockedDecGroup = decryptEThree as jest.Mock;
const mockedEncGroup = encryptEThree as jest.Mock;
const mockedEncryptWithDEK = encryptWithDEK as jest.Mock;
const mockedDecryptWithDEK = decryptWithDEK as jest.Mock;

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

// migrateSelfDataToDEK への入力（ダウンロード済みデータの代役）
const inputWith = (over: Partial<SelfMigrationInputType>): SelfMigrationInputType => ({
  unmarkedGroups: [],
  privateData: [],
  publicData: [],
  ...over,
});

describe('collectUnmarkedDekGroups (印なしグループの算出)', () => {
  it('印なしdocを含むグループをuserId×layerIdで重複なく返す', () => {
    const docs = [
      dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0 }),
      dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 1 }), // 同一グループの別チャンク
      dataDoc({ userId: 'other', layerId: 'layer-2', permission: 'PRIVATE', chunkIndex: 0 }),
    ];
    expect(collectUnmarkedDekGroups(docs, 'PRIVATE')).toEqual([
      { userId: UID, layerId: 'layer-1', permission: 'PRIVATE' },
      { userId: 'other', layerId: 'layer-2', permission: 'PRIVATE' },
    ]);
  });

  it('全docに印があれば空配列を返す', () => {
    const docs = [
      dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PUBLIC', chunkIndex: 0, cryptoScheme: 'dek' }),
    ];
    expect(collectUnmarkedDekGroups(docs, 'PUBLIC')).toEqual([]);
  });
});

describe('migrateSelfDataToDEK (自己DEK移行)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearProjectCryptoCache();
    setupDekProject();
    setupWriteBatch();
    mockedEncryptWithDEK.mockResolvedValue(['ENC_DEK_DATA']);
  });

  it('印なしの自分のグループを移行し、cryptoScheme印付きで書き戻す（追加ダウンロードなし）', async () => {
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // uploadDataHelper内の既存doc取得

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: UID, layerId: 'layer-1', permission: 'PRIVATE' }],
        privateData: [{ userId: UID, layerId: 'layer-1', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 1, failedCount: 0 });
    // 書き戻しはDEKで暗号化され、印が付く
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0][1]).toEqual(
      expect.objectContaining({
        userId: UID,
        layerId: 'layer-1',
        permission: 'PRIVATE',
        encdata: ['ENC_DEK_DATA'],
        cryptoScheme: 'dek',
      })
    );
    // data サブコレクションへのクエリは書き戻し時の既存doc削除の1回だけ（判定用の追加ダウンロードが無い）
    expect(mockedGetDocs).toHaveBeenCalledTimes(1);
  });

  it('対象グループが無ければ通信ゼロで即終了する', async () => {
    const res = await migrateSelfDataToDEK(PROJECT_ID, inputWith({}));

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 0, failedCount: 0 });
    expect(mockedGetDoc).not.toHaveBeenCalled();
    expect(mockedGetDocs).not.toHaveBeenCalled();
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('他人の印なしグループは対象にしない', async () => {
    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: 'other-user', layerId: 'layer-1', permission: 'PUBLIC' }],
        publicData: [{ userId: 'other-user', layerId: 'layer-1', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 0, failedCount: 0 });
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('groupプロジェクトでは何もしない', async () => {
    mockedGetDoc.mockImplementation(async (path: string) => {
      if (path === `projects/${PROJECT_ID}`) {
        return { data: () => ({}) }; // cryptoSchemeなし = group
      }
      return { data: () => undefined };
    });

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: UID, layerId: 'layer-1', permission: 'PRIVATE' }],
        privateData: [{ userId: UID, layerId: 'layer-1', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 0, failedCount: 0 });
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('DEK秘密鍵を開封できない（再共有待ち等）場合は何もしない', async () => {
    mockedUnwrapDEK.mockResolvedValue(undefined);

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: UID, layerId: 'layer-1', permission: 'PRIVATE' }],
        privateData: [{ userId: UID, layerId: 'layer-1', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 0, failedCount: 0 });
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('ダウンロード結果に無いグループ(復号失敗)はfailedCountに計上して継続し、isOKはtrueのまま', async () => {
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 成功する方の既存doc取得

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [
          { userId: UID, layerId: 'layer-broken', permission: 'PRIVATE' }, // 復号失敗でprivateDataに無い
          { userId: UID, layerId: 'layer-ok', permission: 'PRIVATE' },
        ],
        privateData: [{ userId: UID, layerId: 'layer-ok', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 1, failedCount: 1 });
    expect(allSetCalls()).toHaveLength(1);
  });
});

describe('L8: 自己DEK移行はダウンロード後に別端末が書いたグループを上書きしない', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearProjectCryptoCache();
    setupDekProject();
    setupWriteBatch();
    mockedEncryptWithDEK.mockResolvedValue(['ENC_DEK_DATA']);
  });

  it('collectUnmarkedDekGroups はダウンロード時点のグループの encryptedAt(ms) を持たせる', () => {
    const docs = [
      dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0, chunkCount: 1, encryptedAt: { seconds: 100, nanoseconds: 5000000 } }),
    ];
    expect(collectUnmarkedDekGroups(docs, 'PRIVATE')).toEqual([
      { userId: UID, layerId: 'layer-1', permission: 'PRIVATE', encryptedAt: 100005 },
    ]);
  });

  it('書き戻す直前の版がダウンロード時と違えば、そのグループは書かずに飛ばし、失敗にも数えない', async () => {
    // ダウンロード時は 100 秒の版。その後に別端末が 200 秒の版を書いた
    mockedGetDocs.mockResolvedValueOnce({
      docs: [
        dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0, chunkCount: 1, encryptedAt: { seconds: 200, nanoseconds: 0 }, cryptoScheme: 'dek' }),
      ],
    });
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', encryptedAt: 100000 }],
        privateData: [{ userId: UID, layerId: 'layer-1', data: [{ id: 'stale' }] as any }],
      })
    );
    infoSpy.mockRestore();

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 0, failedCount: 0 });
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('ダウンロード時と同じ版なら書き戻す', async () => {
    mockedGetDocs.mockResolvedValueOnce({
      docs: [
        dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0, chunkCount: 1, encryptedAt: { seconds: 100, nanoseconds: 0 } }),
      ],
    });

    const res = await migrateSelfDataToDEK(
      PROJECT_ID,
      inputWith({
        unmarkedGroups: [{ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', encryptedAt: 100000 }],
        privateData: [{ userId: UID, layerId: 'layer-1', data: [{ id: 'r1' }] as any }],
      })
    );

    expect(res).toEqual({ isOK: true, message: '', migratedCount: 1, failedCount: 0 });
    expect(allSetCalls()).toHaveLength(1);
  });
});

describe('uploadDataHelper のcryptoScheme印付与', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearProjectCryptoCache();
    setupWriteBatch();
    mockedEncryptWithDEK.mockResolvedValue(['ENC_DEK_DATA']);
  });

  it('既存docの削除と新チャンクの書き込みを同一バッチでコミットする（中断で消えない）', async () => {
    setupDekProject();
    const oldDoc = dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', chunkIndex: 0 });
    mockedGetDocs.mockResolvedValue({ docs: [oldDoc] });

    const res = await uploadDataHelper(PROJECT_ID, {
      userId: UID,
      layerId: 'layer-1',
      permission: 'PRIVATE',
      data: [],
    });

    expect(res.isOK).toBe(true);
    expect(batches).toHaveLength(1); // 削除と書き込みが1つのバッチ
    expect(batches[0].delete).toHaveBeenCalledWith(oldDoc.ref);
    expect(batches[0].set).toHaveBeenCalledTimes(1);
    expect(batches[0].commit).toHaveBeenCalledTimes(1);
  });

  it('DEKプロジェクトでは印が付く', async () => {
    setupDekProject();
    mockedGetDocs.mockResolvedValue({ docs: [] }); // 既存doc取得

    const res = await uploadDataHelper(PROJECT_ID, {
      userId: UID,
      layerId: 'layer-1',
      permission: 'PRIVATE',
      data: [],
    });

    expect(res.isOK).toBe(true);
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0][1].cryptoScheme).toBe('dek');
  });

  it('groupプロジェクトでは印フィールド自体が存在しない', async () => {
    mockedGetDoc.mockImplementation(async (path: string) => {
      if (path === `projects/${PROJECT_ID}`) {
        return { data: () => ({}) }; // group
      }
      return { data: () => undefined };
    });
    const { encryptEThree } = jest.requireMock('../../virgilsecurity/e3kit');
    (encryptEThree as jest.Mock).mockResolvedValue(['ENC_GROUP_DATA']);
    mockedGetDocs.mockResolvedValue({ docs: [] }); // 既存doc取得

    const res = await uploadDataHelper(PROJECT_ID, {
      userId: UID,
      layerId: 'layer-1',
      permission: 'PRIVATE',
      data: [],
    });

    expect(res.isOK).toBe(true);
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect('cryptoScheme' in setCalls[0][1]).toBe(false);
  });
});

describe('グループ暗号のloadGroup照会名義（オーナーuidの引き渡し）', () => {
  // グループチケットはプロジェクトオーナー名義で保管されるため、復号・暗号化とも
  // オーナーuidを渡す必要がある。データ所有者のuidで照会すると他人のデータで必ず失敗する
  //（Phase iiでdek化した際にloadE3kitGroupの事前キャッシュが無くなり露見したバグの回帰テスト）。
  const OWNER = 'owner-x';

  beforeEach(() => {
    jest.clearAllMocks();
    clearProjectCryptoCache();
    setupWriteBatch();
  });

  it('dekプロジェクトのdual-read復号は、データ所有者ではなくオーナーuidを照会名義に渡す', async () => {
    // DEK秘密鍵を開封できない状態（keysなし）にして、グループ暗号へのフォールバックを踏ませる
    mockedGetDoc.mockImplementation(async (path: string) => {
      if (path === `projects/${PROJECT_ID}`) {
        return { data: () => ({ cryptoScheme: 'dek', dekPublicKey: 'PUB_KEY', ownerUid: OWNER }) };
      }
      return { data: () => undefined };
    });
    mockedDecGroup.mockResolvedValue({ data: [] });
    mockedGetDocs.mockResolvedValue({
      docs: [dataDoc({ encdata: ['E1'], layerId: 'layer-1', userId: 'member-a', permission: 'PUBLIC', encryptedAt: TS })],
    });

    const res = await downloadPublicData(PROJECT_ID);

    expect(res.isOK).toBe(true);
    expect(mockedDecGroup).toHaveBeenCalledWith(expect.any(Date), ['E1'], 'member-a', PROJECT_ID, OWNER);
  });

  it('groupプロジェクトの暗号化はオーナーuidを照会名義に渡す', async () => {
    mockedGetDoc.mockImplementation(async (path: string) => {
      if (path === `projects/${PROJECT_ID}`) {
        return { data: () => ({ ownerUid: OWNER }) }; // cryptoSchemeなし = group
      }
      return { data: () => undefined };
    });
    mockedEncGroup.mockResolvedValue(['ENC1']);
    mockedGetDocs.mockResolvedValue({ docs: [] }); // 既存doc取得

    const res = await uploadDataHelper(PROJECT_ID, {
      userId: UID,
      layerId: 'layer-1',
      permission: 'PRIVATE',
      data: [],
    });

    expect(res.isOK).toBe(true);
    expect(mockedEncGroup).toHaveBeenCalledWith(expect.anything(), UID, PROJECT_ID, OWNER);
  });
});

describe('migrateRemainingDataToDEK (開かずに行う一括変換)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks は mockResolvedValueOnce の積み残しを消さないので、前のテストの残りを持ち越さない
    mockedGetDocs.mockReset();
    mockedDecryptWithDEK.mockReset();
    mockedDecGroup.mockReset();
    clearProjectCryptoCache();
    setupDekProject();
    setupWriteBatch();
    mockedEncryptWithDEK.mockResolvedValue(['ENC_DEK_DATA']);
  });

  it('印なしが無ければ復号も書き込みもしない', async () => {
    const marked = dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', encdata: ['x'], cryptoScheme: 'dek' });
    mockedGetDocs.mockResolvedValueOnce({ docs: [marked] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPUBLIC

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: false });

    expect(res).toEqual(expect.objectContaining({ isOK: true, migratedCount: 0, failedCount: 0 }));
    expect(mockedDecryptWithDEK).not.toHaveBeenCalled();
    expect(mockedDecGroup).not.toHaveBeenCalled();
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('旧方式のまま残る自分のデータを復号し、印付きで書き戻す', async () => {
    const old = dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', encdata: ['OLD'], encryptedAt: TS });
    const marked = dataDoc({ userId: UID, layerId: 'layer-2', permission: 'PRIVATE', encdata: ['x'], cryptoScheme: 'dek' });
    mockedGetDocs.mockResolvedValueOnce({ docs: [old, marked] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPUBLIC
    mockedGetDocs.mockResolvedValueOnce({ docs: [old] }); // uploadDataHelper内の既存doc取得
    mockedDecryptWithDEK.mockRejectedValue(new Error('not dek')); // DEKでは開けない＝旧方式
    mockedDecGroup.mockResolvedValue({ data: [{ id: 'r1' }] });

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: false });

    expect(res).toEqual(expect.objectContaining({ isOK: true, migratedCount: 1, failedCount: 0 }));
    // 印の付いたグループは復号しない（旧方式の1グループだけ）
    expect(mockedDecGroup).toHaveBeenCalledTimes(1);
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0][1]).toEqual(
      expect.objectContaining({ userId: UID, layerId: 'layer-1', permission: 'PRIVATE', cryptoScheme: 'dek' })
    );
  });

  it('旧方式のデータを復号できなければ失敗に数え、書き戻さない', async () => {
    const old = dataDoc({ userId: UID, layerId: 'layer-1', permission: 'PUBLIC', encdata: ['OLD'], encryptedAt: TS });
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [old] }); // 自分のPUBLIC
    mockedDecryptWithDEK.mockRejectedValue(new Error('not dek'));
    mockedDecGroup.mockResolvedValue(undefined);

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: false });

    expect(res).toEqual(expect.objectContaining({ isOK: true, migratedCount: 0, failedCount: 1 }));
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('プロジェクトの鍵が共有されていなければ何もせず失敗を返す', async () => {
    mockedUnwrapDEK.mockResolvedValue(undefined);

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: true });

    expect(res.isOK).toBe(false);
    expect(mockedGetDocs).not.toHaveBeenCalled();
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('共有データは、印が無くてもDEKで開けるものは書き戻さない', async () => {
    const common = dataDoc({ userId: 'admin-a', layerId: 'layer-c', permission: 'COMMON', encdata: ['DEK'], encryptedAt: TS });
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPUBLIC
    mockedGetDocs.mockResolvedValueOnce({ docs: [common] }); // COMMON
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // TEMPLATE
    mockedDecryptWithDEK.mockResolvedValue({ data: [] }); // DEKで開ける

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: true });

    expect(res.isOK).toBe(true);
    expect(res.shared).toEqual({ converted: 0, alreadyDek: 1, undecryptable: 0 });
    expect(mockedDecGroup).not.toHaveBeenCalled();
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('共有データを復号できなければ、書き戻さずに件数で知らせる', async () => {
    const common = dataDoc({ userId: 'admin-a', layerId: 'layer-c', permission: 'COMMON', encdata: ['OLD'], encryptedAt: TS });
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPUBLIC
    mockedGetDocs.mockResolvedValueOnce({ docs: [common] }); // COMMON
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // TEMPLATE
    mockedDecryptWithDEK.mockRejectedValue(new Error('not dek'));
    mockedDecGroup.mockResolvedValue(undefined);

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: true });

    expect(res.shared).toEqual({ converted: 0, alreadyDek: 0, undecryptable: 1 });
    expect(mockedWriteBatch).not.toHaveBeenCalled();
  });

  it('共有データのうちDEKで開けないものは、復号して印付きで書き戻す', async () => {
    const template = dataDoc({ userId: 'admin-a', layerId: 'layer-t', permission: 'TEMPLATE', encdata: ['OLD'], encryptedAt: TS });
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPRIVATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // 自分のPUBLIC
    mockedGetDocs.mockResolvedValueOnce({ docs: [] }); // COMMON
    mockedGetDocs.mockResolvedValueOnce({ docs: [template] }); // TEMPLATE
    mockedGetDocs.mockResolvedValueOnce({ docs: [template] }); // uploadDataHelper内の既存doc取得
    mockedDecryptWithDEK.mockRejectedValue(new Error('not dek'));
    mockedDecGroup.mockResolvedValue({ data: [{ id: 't1' }] });

    const res = await migrateRemainingDataToDEK(PROJECT_ID, { includeShared: true });

    expect(res.isOK).toBe(true);
    expect(res.shared).toEqual({ converted: 1, alreadyDek: 0, undecryptable: 0 });
    const setCalls = allSetCalls();
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0][1]).toEqual(
      expect.objectContaining({ userId: 'admin-a', layerId: 'layer-t', permission: 'TEMPLATE', cryptoScheme: 'dek' })
    );
  });
});
