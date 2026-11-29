/**
 * プロジェクトの鍵（DEK）の開封は公開鍵台帳で行い、e3kit（Virgil）へ回すのは台帳で判断できないときだけにする。
 * 鍵リセット後の再共有待ちのように「台帳の鍵はそろっているが開けない」ときに回すと、開けないうえに
 * Virgil へ問い合わせることになり、Virgil が遅いとプロジェクト一覧の取得まで止まる。
 */
import { unwrapDEK } from '../../crypto';
import * as e3kit from '../../virgilsecurity/e3kit';
import { authDecryptWithKeys } from '../../crypto/identity';
import { loadIdentityPrivateKey } from '../../crypto/keyStorage';
import { fetchPublicKeyHistoryFromLedger, getPublicKeyFromLedger } from '../../firebase/publicKeys';

jest.mock('../../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true, ENABLE_KEY_LEDGER: true }));
jest.mock('../../firebase/firebase', () => ({ auth: { currentUser: { uid: 'me' } } }));
jest.mock('../../virgilsecurity/e3kit', () => ({
  unwrapDEK: jest.fn(),
  wrapDEKForMember: jest.fn(),
  exportLocalIdentityKey: jest.fn(),
}));
jest.mock('../../crypto/identity', () => ({ authDecryptWithKeys: jest.fn(), authEncryptWithKeys: jest.fn() }));
jest.mock('../../crypto/keyStorage', () => ({ loadIdentityPrivateKey: jest.fn() }));
jest.mock('../../firebase/publicKeys', () => ({
  clearPublicKeyLedgerCache: jest.fn(),
  getPublicKeyFromLedger: jest.fn(),
  fetchPublicKeyHistoryFromLedger: jest.fn(),
}));

const mockE3kitUnwrap = e3kit.unwrapDEK as jest.MockedFunction<typeof e3kit.unwrapDEK>;
const mockDecrypt = authDecryptWithKeys as jest.MockedFunction<typeof authDecryptWithKeys>;
const mockLoadKey = loadIdentityPrivateKey as jest.MockedFunction<typeof loadIdentityPrivateKey>;
const mockLedger = getPublicKeyFromLedger as jest.MockedFunction<typeof getPublicKeyFromLedger>;
const mockHistory = fetchPublicKeyHistoryFromLedger as jest.MockedFunction<typeof fetchPublicKeyHistoryFromLedger>;

const ledgerOf = (publicKey: string) => ({ publicKey, keyVersion: 2 } as Awaited<ReturnType<typeof getPublicKeyFromLedger>>);

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadKey.mockResolvedValue('MY_PRIV');
  mockLedger.mockResolvedValue(ledgerOf('WRAPPER_PUB'));
  mockHistory.mockResolvedValue({ isOK: true, history: [] });
  mockE3kitUnwrap.mockResolvedValue('DEK_FROM_E3KIT');
});

describe('unwrapDEK', () => {
  it('台帳の現行鍵で開ければ、e3kit を使わない', async () => {
    mockDecrypt.mockResolvedValue('DEK');
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK');
    expect(mockE3kitUnwrap).not.toHaveBeenCalled();
  });

  it('ラッパーが鍵を作り直していたら、台帳の旧世代で検証して開く', async () => {
    mockDecrypt.mockRejectedValueOnce(new Error('verify')).mockResolvedValueOnce('DEK');
    mockHistory.mockResolvedValue({ isOK: true, history: ['OLD_WRAPPER_PUB'] });
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK');
    expect(mockDecrypt).toHaveBeenLastCalledWith('WRAPPED', 'MY_PRIV', ['OLD_WRAPPER_PUB']);
    expect(mockE3kitUnwrap).not.toHaveBeenCalled();
  });

  it('鍵はそろっているのに開けない（再共有待ち）なら、e3kit へ回さず undefined', async () => {
    mockDecrypt.mockRejectedValue(new Error('not for my key'));
    mockHistory.mockResolvedValue({ isOK: true, history: ['OLD_WRAPPER_PUB'] });
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBeUndefined();
    expect(mockE3kitUnwrap).not.toHaveBeenCalled();
  });

  it('旧世代を読めなかったときは判断できないので、e3kit へ回す', async () => {
    mockDecrypt.mockRejectedValue(new Error('verify'));
    mockHistory.mockResolvedValue({ isOK: false, history: [] } as Awaited<ReturnType<typeof fetchPublicKeyHistoryFromLedger>>);
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK_FROM_E3KIT');
  });

  it('ラッパーが台帳にいなければ、e3kit へ回す', async () => {
    mockLedger.mockResolvedValue(undefined);
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK_FROM_E3KIT');
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it('台帳の照会に失敗したら、e3kit へ回す', async () => {
    mockLedger.mockRejectedValue(new Error('offline'));
    expect(await unwrapDEK('WRAPPED', 'wrapper')).toBe('DEK_FROM_E3KIT');
  });
});
