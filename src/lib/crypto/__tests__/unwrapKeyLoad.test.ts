/**
 * unwrapDEK が端末の保管領域から自分の秘密鍵を読む回数のテスト。
 * 一覧の取得ではプロジェクトの数だけ開封が同時に走るので、読み出し中の呼び出しは同じ読み出しを共有する。
 */
import { unwrapDEK } from '../index';
import { loadIdentityPrivateKey } from '../keyStorage';

jest.mock('../../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true }));
jest.mock('../../firebase/firebase', () => ({ auth: { currentUser: { uid: 'me' } } }));
jest.mock('../keyStorage', () => ({ loadIdentityPrivateKey: jest.fn() }));
jest.mock('../../firebase/publicKeys', () => ({
  clearPublicKeyLedgerCache: jest.fn(),
  fetchPublicKeyHistoryFromLedger: jest.fn(),
  getPublicKeyFromLedger: jest.fn(async () => ({ publicKey: 'WRAPPER_PUB', keyVersion: 1 })),
}));
jest.mock('../identity', () => ({
  authEncryptWithKeys: jest.fn(),
  authDecryptWithKeys: jest.fn(async (wrapped: string, myPrivateKey: string) => `${wrapped}:${myPrivateKey}`),
}));

const mockedLoad = loadIdentityPrivateKey as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('unwrapDEK: 自分の秘密鍵の読み出し', () => {
  it('同時に走る開封は、保管領域からの読み出しを1回で共有する', async () => {
    let resolveLoad: (key: string) => void = () => undefined;
    mockedLoad.mockImplementation(() => new Promise<string>((resolve) => (resolveLoad = resolve)));

    const pending = Promise.all([unwrapDEK('w1', 'owner'), unwrapDEK('w2', 'owner'), unwrapDEK('w3', 'owner')]);
    resolveLoad('MY_PRIV');

    expect(await pending).toEqual(['w1:MY_PRIV', 'w2:MY_PRIV', 'w3:MY_PRIV']);
    expect(mockedLoad).toHaveBeenCalledTimes(1);
  });

  it('読み終えたあとの開封は、保管領域から読み直す（鍵をメモリに残さない）', async () => {
    mockedLoad.mockResolvedValueOnce('OLD_PRIV').mockResolvedValueOnce('NEW_PRIV');

    expect(await unwrapDEK('w1', 'owner')).toBe('w1:OLD_PRIV');
    expect(await unwrapDEK('w2', 'owner')).toBe('w2:NEW_PRIV');
    expect(mockedLoad).toHaveBeenCalledTimes(2);
  });

  it('読み出しが失敗しても、次の開封は読み直せる', async () => {
    mockedLoad.mockRejectedValueOnce(new Error('keychain error')).mockResolvedValueOnce('MY_PRIV');

    expect(await unwrapDEK('w1', 'owner')).toBeUndefined();
    expect(await unwrapDEK('w2', 'owner')).toBe('w2:MY_PRIV');
  });
});
