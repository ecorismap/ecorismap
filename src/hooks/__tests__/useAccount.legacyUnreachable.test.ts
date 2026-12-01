// 未移行の利用者のログインで、Virgil に届かないときの入口（脱Virgil 2026-12）。
// 以前は「暗号の初期化に問題があります。」で止まり、復元にも鍵リセットにもたどり着けなかった
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: unknown) => unknown) =>
    selector({ user: { uid: undefined, email: null, displayName: null, photoURL: null } }),
}));

jest.mock('../../constants/AppConstants', () => ({
  ...jest.requireActual('../../constants/AppConstants'),
  ENABLE_KEY_LEDGER: true,
  FUNC_ENCRYPTION: true,
}));

jest.mock('../../lib/firebase/sign-in', () => ({ FBsignOut: jest.fn(), initFirebaseAuth: jest.fn() }));
jest.mock('../../lib/virgilsecurity/e3kit', () => ({
  initializeUser: jest.fn(),
  cleanupEncryptKey: jest.fn(),
  purgeLocalKeys: jest.fn(),
  isInitialized: jest.fn(() => false),
}));
jest.mock('../../lib/crypto', () => ({ clearPublicKeyLedgerCache: jest.fn() }));
jest.mock('../../lib/crypto/migration', () => ({
  getKeyMigrationState: jest.fn(),
  beginNewIdentityKey: jest.fn(),
  hasPendingNewKey: jest.fn(),
}));
jest.mock('../../lib/crypto/backup', () => ({}));
jest.mock('../../lib/crypto/readiness', () => ({ initializeLegacyOrUnregistered: jest.fn() }));
jest.mock('../../lib/crypto/keyStorage', () => ({}));
jest.mock('../../lib/firebase/firestore', () => ({}));
jest.mock('../../lib/firebase/storage', () => ({}));
jest.mock('../../components/molecules/AlertAsync', () => ({ AlertAsync: jest.fn(), ConfirmAsync: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('@react-native-firebase/auth', () => ({}));

import { renderHook, act } from '@testing-library/react-hooks';
import { FirebaseAuthTypes } from '@react-native-firebase/auth';
import { useAccount } from '../useAccount';
import * as e3kit from '../../lib/virgilsecurity/e3kit';
import * as migration from '../../lib/crypto/migration';
import { ConfirmAsync } from '../../components/molecules/AlertAsync';

const mocked = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as jest.Mock;
const authUser = { uid: 'u1' } as FirebaseAuthTypes.User;

const initialize = async () => {
  const { result } = renderHook(() => useAccount());
  let ret: { isOK: boolean } = { isOK: true };
  await act(async () => {
    ret = await result.current.initializeEncript(authUser);
  });
  return { ret, result };
};

beforeEach(() => {
  jest.clearAllMocks();
  mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'needs-migration' });
  mocked(migration.beginNewIdentityKey).mockResolvedValue({ isOK: true });
});

describe('未移行の利用者: Virgil に届かないとき', () => {
  it('確認に同意したら、新しい鍵を端末で作り、PINの登録フォームへ進める', async () => {
    mocked(e3kit.initializeUser).mockResolvedValue({ isOK: false, message: 'Network Error' });
    mocked(ConfirmAsync).mockResolvedValue(true);

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(ConfirmAsync).toHaveBeenCalledWith('hooks.confirm.registerNewKeyWithoutLegacy');
    expect(migration.beginNewIdentityKey).toHaveBeenCalledWith('u1');
    // 端末に残る古い鍵は捨てる（残すと、この端末だけ古い鍵で開けて再共有が要ることに気づけない）
    expect(e3kit.purgeLocalKeys).toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('backupEncryptPassword');
    expect(result.current.accountMessage).toBe('hooks.message.registNewKeyAfterLegacyUnreachable');
  });

  it('確認を断ったら、鍵を作らず、やり直しを案内して止まる（一時的な障害で作り直さない）', async () => {
    mocked(e3kit.initializeUser).mockResolvedValue({ isOK: false, message: 'Network Error' });
    mocked(ConfirmAsync).mockResolvedValue(false);

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(migration.beginNewIdentityKey).not.toHaveBeenCalled();
    expect(e3kit.purgeLocalKeys).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expect(result.current.accountMessage).toBe('hooks.message.legacyKeyUnreachable');
  });

  it('応答が無いまま90秒たったら、届かないものとして同じ確認を出す', async () => {
    jest.useFakeTimers();
    try {
      mocked(e3kit.initializeUser).mockReturnValue(new Promise(() => undefined));
      mocked(ConfirmAsync).mockResolvedValue(false);
      const { result } = renderHook(() => useAccount());
      let done = false;
      act(() => {
        void result.current.initializeEncript(authUser).then(() => (done = true));
      });
      // 60秒止まってから応答することがあるので、その時点ではまだ待っている
      await act(async () => {
        await jest.advanceTimersByTimeAsync(61000);
      });
      expect(ConfirmAsync).not.toHaveBeenCalled();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30000);
      });
      expect(ConfirmAsync).toHaveBeenCalledWith('hooks.confirm.registerNewKeyWithoutLegacy');
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('新しい鍵を作れなかったら、フォームを進めずにエラーを出す', async () => {
    mocked(e3kit.initializeUser).mockResolvedValue({ isOK: false, message: 'Network Error' });
    mocked(ConfirmAsync).mockResolvedValue(true);
    mocked(migration.beginNewIdentityKey).mockResolvedValue({ isOK: false });

    const { result } = await initialize();

    expect(result.current.accountFormState).toBe('loginUserAccount');
    expect(result.current.accountMessage).toBe('hooks.message.errorInitEncrypt');
  });
});

describe('未移行の利用者: Virgil が応答するとき（今までどおり）', () => {
  it('端末に鍵が無ければ、確認を出さずに古いPINの入力へ進める', async () => {
    mocked(e3kit.initializeUser).mockResolvedValue({ isOK: false, message: 'not-localkey' });

    const { result } = await initialize();

    expect(ConfirmAsync).not.toHaveBeenCalled();
    expect(migration.beginNewIdentityKey).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('restoreEncryptKey');
  });

  it('端末に鍵があれば、確認を出さずに移行フォームへ進める', async () => {
    mocked(e3kit.initializeUser).mockResolvedValue({ isOK: true, message: '' });

    const { result } = await initialize();

    expect(ConfirmAsync).not.toHaveBeenCalled();
    expect(migration.beginNewIdentityKey).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('migrateEncryptPassword');
  });
});
