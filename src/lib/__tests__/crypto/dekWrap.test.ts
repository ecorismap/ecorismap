/**
 * プロジェクトの鍵（DEK）のラップ・開封は、公開鍵台帳と端末の鍵だけで行う（外部のサービスへは回さない）。
 * 鍵リセット後の再共有待ちのように「台帳の鍵はそろっているが開けない」ときは、開けないものとして返す。
 */
import { unwrapDEK, wrapDEKForMember } from '../../crypto';
import { authDecryptWithKeys, authEncryptWithKeys } from '../../crypto/identity';
import { loadIdentityPrivateKey } from '../../crypto/keyStorage';
import { fetchPublicKeyHistoryFromLedger, getPublicKeyFromLedger } from '../../firebase/publicKeys';

const mockAuth: { currentUser: { uid: string } | null } = { currentUser: { uid: 'me' } };

const mockFlags = { FUNC_ENCRYPTION: true };

jest.mock('../../../constants/AppConstants', () => ({
  get FUNC_ENCRYPTION() {
    return mockFlags.FUNC_ENCRYPTION;
  },
}));
jest.mock('../../firebase/firebase', () => ({
  get auth() {
    return mockAuth;
  },
}));
jest.mock('../../crypto/identity', () => ({ authDecryptWithKeys: jest.fn(), authEncryptWithKeys: jest.fn() }));
jest.mock('../../crypto/keyStorage', () => ({ loadIdentityPrivateKey: jest.fn() }));
jest.mock('../../firebase/publicKeys', () => ({
  clearPublicKeyLedgerCache: jest.fn(),
  getPublicKeyFromLedger: jest.fn(),
  fetchPublicKeyHistoryFromLedger: jest.fn(),
}));

const mockDecrypt = authDecryptWithKeys as jest.MockedFunction<typeof authDecryptWithKeys>;
const mockEncrypt = authEncryptWithKeys as jest.MockedFunction<typeof authEncryptWithKeys>;
const mockLoadKey = loadIdentityPrivateKey as jest.MockedFunction<typeof loadIdentityPrivateKey>;
const mockLedger = getPublicKeyFromLedger as jest.MockedFunction<typeof getPublicKeyFromLedger>;
const mockHistory = fetchPublicKeyHistoryFromLedger as jest.MockedFunction<typeof fetchPublicKeyHistoryFromLedger>;

const ledgerOf = (publicKey: string) => ({ publicKey, keyVersion: 2 } as Awaited<ReturnType<typeof getPublicKeyFromLedger>>);

beforeEach(() => {
  jest.clearAllMocks();
  mockFlags.FUNC_ENCRYPTION = true;
  mockAuth.currentUser = { uid: 'me' };
  mockLoadKey.mockResolvedValue('MY_PRIV');
  mockLedger.mockResolvedValue(ledgerOf('WRAPPER_PUB'));
  mockHistory.mockResolvedValue({ isOK: true, history: [] });
});

describe('wrapDEKForMember', () => {
  it('自分の端末の鍵と、台帳にある相手の公開鍵で包む', async () => {
    mockLedger.mockResolvedValue(ledgerOf('MEMBER_PUB'));
    mockEncrypt.mockResolvedValue('WRAPPED');
    expect(await wrapDEKForMember('DEK', 'member')).toBe('WRAPPED');
    expect(mockLoadKey).toHaveBeenCalledWith('me');
    expect(mockLedger).toHaveBeenCalledWith('member');
    expect(mockEncrypt).toHaveBeenCalledWith('DEK', 'MY_PRIV', 'MEMBER_PUB');
  });

  it('台帳に相手の公開鍵が無ければ UsersNotFoundError を投げる（未登録・退会済みの見分けに使う）', async () => {
    mockLedger.mockResolvedValue(undefined);
    await expect(wrapDEKForMember('DEK', 'member')).rejects.toMatchObject({ name: 'UsersNotFoundError' });
    expect(mockEncrypt).not.toHaveBeenCalled();
  });

  it('自分の鍵が端末に無ければ失敗する（UsersNotFoundError とは区別する）', async () => {
    mockLoadKey.mockResolvedValue(undefined);
    const error = await wrapDEKForMember('DEK', 'member').catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).not.toBe('UsersNotFoundError');
    expect(mockEncrypt).not.toHaveBeenCalled();
  });

  it('サインインしていなければ失敗する', async () => {
    mockAuth.currentUser = null;
    await expect(wrapDEKForMember('DEK', 'member')).rejects.toThrow();
    expect(mockEncrypt).not.toHaveBeenCalled();
  });
});

describe('unwrapDEK', () => {
  it('台帳の現行鍵で開ける', async () => {
    mockDecrypt.mockResolvedValue('DEK');
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK');
    expect(mockDecrypt).toHaveBeenCalledWith('WRAPPED', 'MY_PRIV', ['WRAPPER_PUB']);
    expect(mockHistory).not.toHaveBeenCalled();
  });

  it('ラッパーが鍵を作り直していたら、台帳の旧世代で検証して開く', async () => {
    mockDecrypt.mockRejectedValueOnce(new Error('verify')).mockResolvedValueOnce('DEK');
    mockHistory.mockResolvedValue({ isOK: true, history: ['OLD_WRAPPER_PUB'] });
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK');
    expect(mockDecrypt).toHaveBeenLastCalledWith('WRAPPED', 'MY_PRIV', ['OLD_WRAPPER_PUB']);
  });

  it('鍵はそろっているのに開けない（再共有待ち）なら undefined', async () => {
    mockDecrypt.mockRejectedValue(new Error('not for my key'));
    mockHistory.mockResolvedValue({ isOK: true, history: ['OLD_WRAPPER_PUB'] });
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
  });

  it('旧世代を読めなかったときも undefined（やり直しはしない）', async () => {
    mockDecrypt.mockRejectedValue(new Error('verify'));
    mockHistory.mockResolvedValue({ isOK: false, history: [] } as Awaited<ReturnType<typeof fetchPublicKeyHistoryFromLedger>>);
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
    expect(mockDecrypt).toHaveBeenCalledTimes(1);
  });

  it('自分の鍵が端末に無ければ undefined', async () => {
    mockLoadKey.mockResolvedValue(undefined);
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it('ラッパーが台帳にいなければ undefined', async () => {
    mockLedger.mockResolvedValue(undefined);
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it('台帳の照会に失敗したら、例外にせず undefined', async () => {
    mockLedger.mockRejectedValue(new Error('offline'));
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
  });

  it('サインインしていなければ undefined', async () => {
    mockAuth.currentUser = null;
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
    expect(mockLoadKey).not.toHaveBeenCalled();
  });
});

describe('暗号なしモード（FUNC_ENCRYPTION=false）', () => {
  it('包まず・開かず、そのまま返す', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    expect(await wrapDEKForMember('DEK', 'member')).toBe('DEK');
    expect(await unwrapDEK('DEK', 'wrapper')).toBe('DEK');
    expect(mockEncrypt).not.toHaveBeenCalled();
    expect(mockDecrypt).not.toHaveBeenCalled();
  });
});
