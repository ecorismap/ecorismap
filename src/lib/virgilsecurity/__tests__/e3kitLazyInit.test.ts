/**
 * e3kit は、旧グループ暗号と台帳に無い相手のCard照会で必要になったときだけ初期化する（脱Virgil）。
 * 移行済みの利用者はログインで initializeUser を通らないので、復号の入口で用意できることを確かめる。
 */
const mockEThree = {
  identity: 'me',
  encrypt: jest.fn(),
  findUsers: jest.fn(),
  hasLocalPrivateKey: jest.fn(),
  restorePrivateKey: jest.fn(),
  getGroup: jest.fn(),
  loadGroup: jest.fn(),
  keyEntryStorage: { save: jest.fn(), load: jest.fn() },
};
const mockInitialize = jest.fn();
const mockLoadIdentityPrivateKey = jest.fn();

jest.mock('@virgilsecurity/e3kit-native', () => ({ EThree: { initialize: (...a: unknown[]) => mockInitialize(...a) } }));
jest.mock('react-native-virgil-crypto', () => ({ virgilCrypto: {} }));
jest.mock('react-native-keychain', () => ({}));
jest.mock('../../firebase/firebase', () => ({
  auth: { currentUser: { uid: 'me' } },
  functions: {},
  httpsCallable: jest.fn(),
  firebaseReady: Promise.resolve(),
}));
jest.mock('../../crypto/keyStorage', () => ({
  loadIdentityPrivateKey: (...a: unknown[]) => mockLoadIdentityPrivateKey(...a),
}));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/' }));

type E3kitModule = typeof import('../e3kit');
let e3kit: E3kitModule;

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  jest.clearAllMocks();
  mockInitialize.mockResolvedValue(mockEThree);
  mockEThree.hasLocalPrivateKey.mockResolvedValue(true);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  e3kit = require('../e3kit');
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('ensureGroupCrypto', () => {
  it('未初期化なら eThree を作り、Virgil への登録・バックアップの照会はしない', async () => {
    expect(e3kit.isKeyReady()).toBe(false);
    expect(await e3kit.ensureGroupCrypto()).toBe(true);
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockEThree.findUsers).not.toHaveBeenCalled();
    expect(mockEThree.restorePrivateKey).not.toHaveBeenCalled();
    expect(e3kit.isKeyReady()).toBe(true);
  });

  it('用意できたら作り直さない', async () => {
    await e3kit.ensureGroupCrypto();
    await e3kit.ensureGroupCrypto();
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockEThree.hasLocalPrivateKey).toHaveBeenCalledTimes(1);
  });

  it('e3kit 側に鍵が無ければ、新しい保管領域の鍵を書き写す', async () => {
    mockEThree.hasLocalPrivateKey.mockResolvedValue(false);
    mockLoadIdentityPrivateKey.mockResolvedValue('PRIVATE_B64');
    expect(await e3kit.ensureGroupCrypto()).toBe(true);
    expect(mockEThree.keyEntryStorage.save).toHaveBeenCalledWith({ name: 'me', value: 'PRIVATE_B64' });
  });

  it('どこにも鍵が無ければ使えない（鍵ありとは見なさない）', async () => {
    mockEThree.hasLocalPrivateKey.mockResolvedValue(false);
    mockLoadIdentityPrivateKey.mockResolvedValue(undefined);
    expect(await e3kit.ensureGroupCrypto()).toBe(false);
    expect(e3kit.isKeyReady()).toBe(false);
  });

  it('Virgil に届かず作れなかった直後は、呼ばれるたびに作り直しを試みない', async () => {
    mockInitialize.mockRejectedValue(new Error('network'));
    expect(await e3kit.ensureGroupCrypto()).toBe(false);
    expect(await e3kit.ensureGroupCrypto()).toBe(false);
    expect(mockInitialize).toHaveBeenCalledTimes(1);
  });

  it('同時に呼ばれても初期化は1回', async () => {
    const results = await Promise.all([e3kit.ensureGroupCrypto(), e3kit.ensureGroupCrypto(), e3kit.ensureGroupCrypto()]);
    expect(results).toEqual([true, true, true]);
    expect(mockInitialize).toHaveBeenCalledTimes(1);
  });
});

describe('旧グループ暗号の復号', () => {
  it('未初期化でも、復号の入口で初期化して読める', async () => {
    const group = { decrypt: jest.fn(async () => JSON.stringify({ data: [1] })) };
    mockEThree.getGroup.mockResolvedValue(group);
    mockEThree.findUsers.mockResolvedValue({ card: 'owner' });
    const data = await e3kit.decryptEThree(new Date(0), ['ENC'], 'user', 'group-1', 'owner');
    expect(data).toEqual({ data: [1] });
    expect(mockInitialize).toHaveBeenCalledTimes(1);
  });

  it('初期化できなければ例外にせず undefined（その部分だけ読めない）', async () => {
    mockInitialize.mockRejectedValue(new Error('network'));
    const data = await e3kit.decryptEThree(new Date(0), ['ENC'], 'user', 'group-1', 'owner');
    expect(data).toBeUndefined();
  });
});

describe('initializeUser（未移行の利用者の従来経路）', () => {
  it('成功すれば鍵ありとして記録する', async () => {
    mockEThree.findUsers.mockResolvedValue({ card: 'self' });
    mockEThree.restorePrivateKey.mockRejectedValue(Object.assign(new Error('wrong'), { name: 'WrongKeyknoxPasswordError' }));
    expect((await e3kit.initializeUser('me')).isOK).toBe(true);
    expect(e3kit.isKeyReady()).toBe(true);
  });

  it('端末に鍵が無ければ not-localkey のまま（鍵ありとは記録しない）', async () => {
    mockEThree.findUsers.mockResolvedValue({ card: 'self' });
    mockEThree.hasLocalPrivateKey.mockResolvedValue(false);
    expect(await e3kit.initializeUser('me')).toEqual({ isOK: false, message: 'not-localkey' });
    expect(e3kit.isKeyReady()).toBe(false);
  });
});

export {};
