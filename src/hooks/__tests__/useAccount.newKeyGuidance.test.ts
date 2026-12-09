// ログイン時の暗号の初期化（initializeEncript）。鍵の状態（getKeyMigrationState）だけで行き先を決める。
// 0.7.0 までの方式の鍵しか無い人（needs-migration）は、以前の鍵を取り出せないので、確認のうえ新しい鍵の登録へ進める
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: unknown) => unknown) =>
    selector({ user: { uid: undefined, email: null, displayName: null, photoURL: null } }),
}));

jest.mock('../../constants/AppConstants', () => ({
  ...jest.requireActual('../../constants/AppConstants'),
  FUNC_ENCRYPTION: true,
}));

// 二段階認証は本物を読むとFirebaseの初期化が走るので、このテストでは使わない形にする
jest.mock('../../lib/firebase/mfa', () => ({ MFA_REQUIRED: 'auth/multi-factor-auth-required' }));
jest.mock('../../lib/firebase/sign-in', () => ({ FBsignOut: jest.fn(), initFirebaseAuth: jest.fn() }));
jest.mock('../../lib/crypto', () => ({ clearPublicKeyLedgerCache: jest.fn() }));
jest.mock('../../lib/crypto/legacyKeyCleanup', () => ({ purgeLegacyLocalKeys: jest.fn() }));
jest.mock('../../lib/crypto/escrow', () => ({
  restoreIdentityKeyFromEscrow: jest.fn(async () => false),
  canUseIdentityKeyEscrow: jest.fn(async () => false),
  depositIdentityKeyIfNeeded: jest.fn(async () => undefined),
  forgetIdentityKeyDeposit: jest.fn(),
}));
jest.mock('../../lib/crypto/migration', () => ({
  getKeyMigrationState: jest.fn(),
  beginNewIdentityKey: jest.fn(),
}));
jest.mock('../../lib/crypto/backup', () => ({}));
jest.mock('../../lib/crypto/keyStorage', () => ({}));
jest.mock('../../lib/firebase/firestore', () => ({}));
jest.mock('../../lib/firebase/storage', () => ({}));
jest.mock('../../components/molecules/AlertAsync', () => ({ AlertAsync: jest.fn(), ConfirmAsync: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('@react-native-firebase/auth', () => ({}));

import { renderHook, act } from '@testing-library/react-hooks';
import { FirebaseAuthTypes } from '@react-native-firebase/auth';
import { useAccount } from '../useAccount';
import * as escrow from '../../lib/crypto/escrow';
import * as migration from '../../lib/crypto/migration';
import { clearPublicKeyLedgerCache } from '../../lib/crypto';
import { purgeLegacyLocalKeys } from '../../lib/crypto/legacyKeyCleanup';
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

describe('0.7.0 までの方式の鍵しか無い利用者（needs-migration）', () => {
  it('確認に同意したら、新しい鍵を端末で作り、PINの登録フォームへ進める', async () => {
    mocked(ConfirmAsync).mockResolvedValue(true);

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(migration.getKeyMigrationState).toHaveBeenCalledWith('u1');
    expect(ConfirmAsync).toHaveBeenCalledWith('hooks.confirm.registerNewKeyWithoutLegacy');
    expect(migration.beginNewIdentityKey).toHaveBeenCalledWith('u1');
    // 作り直す前の公開鍵をキャッシュに残さない
    expect(clearPublicKeyLedgerCache).toHaveBeenCalled();
    // 端末に残る古い鍵は捨てる
    expect(purgeLegacyLocalKeys).toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('backupEncryptPassword');
    expect(result.current.accountMessage).toBe('hooks.message.registNewKeyAfterLegacyUnreachable');
    expect(result.current.isLoading).toBe(false);
  });

  it('確認を断ったら、鍵を作らず、案内を出して止まる', async () => {
    mocked(ConfirmAsync).mockResolvedValue(false);

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(migration.beginNewIdentityKey).not.toHaveBeenCalled();
    expect(purgeLegacyLocalKeys).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expect(result.current.accountMessage).toBe('hooks.message.legacyKeyUnreachable');
  });

  it('新しい鍵を作れなかったら、フォームを進めず、古い鍵も消さずにエラーを出す', async () => {
    mocked(ConfirmAsync).mockResolvedValue(true);
    mocked(migration.beginNewIdentityKey).mockResolvedValue({ isOK: false });

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(purgeLegacyLocalKeys).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expect(result.current.accountMessage).toBe('hooks.message.errorInitEncrypt');
  });
});

describe('それ以外の状態では確認を出さない', () => {
  const expectNoNewKey = () => {
    expect(ConfirmAsync).not.toHaveBeenCalled();
    expect(migration.beginNewIdentityKey).not.toHaveBeenCalled();
    expect(purgeLegacyLocalKeys).not.toHaveBeenCalled();
  };

  it('migrated: そのまま通す', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'migrated' });
    const { ret, result } = await initialize();
    expect(ret.isOK).toBe(true);
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expectNoNewKey();
  });

  it('error: 暗号の初期化エラーを出して止まる', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'error', message: 'offline' });
    const { ret, result } = await initialize();
    expect(ret.isOK).toBe(false);
    expect(result.current.accountMessage).toBe('hooks.message.errorInitEncrypt');
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expectNoNewKey();
  });

  it.each([
    [
      '登録・鍵リセットのバックアップが途中',
      { state: 'needs-backup', reason: 'reset-pending' },
      'backupEncryptPassword',
      'hooks.message.resumeKeyBackupAfterReset',
    ],
    [
      'KMSバックアップが古い',
      { state: 'needs-backup', reason: 'backup-stale' },
      'migrateEncryptPassword',
      'hooks.message.rebackupStaleKey',
    ],
    ['端末に鍵が無い', { state: 'migrated-need-restore' }, 'restoreEncryptKey', 'hooks.message.inputNewPinRestore'],
    [
      '端末の鍵が古い',
      { state: 'migrated-need-restore', reason: 'stale-local-key' },
      'restoreEncryptKey',
      'hooks.message.inputNewPinRestoreStaleKey',
    ],
    ['未登録', { state: 'not-registered' }, 'registEncryptPassword', 'hooks.message.registEncryptPassword'],
  ])('%s: フォームと案内を切り替える', async (_label, state, form, message) => {
    mocked(migration.getKeyMigrationState).mockResolvedValue(state);
    const { ret, result } = await initialize();
    expect(ret.isOK).toBe(false);
    expect(result.current.accountFormState).toBe(form);
    expect(result.current.accountMessage).toBe(message);
    expectNoNewKey();
  });
});

describe('この端末に鍵が無い利用者（migrated-need-restore）と、二段階認証で預けた鍵', () => {
  beforeEach(() => {
    mocked(escrow.restoreIdentityKeyFromEscrow).mockResolvedValue(false);
  });

  it('預かっている鍵を受け取れたら、PINを聞かずにログインを進める', async () => {
    mocked(migration.getKeyMigrationState)
      .mockResolvedValueOnce({ state: 'migrated-need-restore' })
      .mockResolvedValueOnce({ state: 'migrated' });
    mocked(escrow.restoreIdentityKeyFromEscrow).mockResolvedValue(true);

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(true);
    expect(escrow.restoreIdentityKeyFromEscrow).toHaveBeenCalledWith('u1');
    expect(result.current.accountFormState).toBe('loginUserAccount');
    expect(result.current.isLoading).toBe(false);
  });

  it('受け取れなければ、今までどおりPINでの復元へ進める', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'migrated-need-restore' });

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(migration.getKeyMigrationState).toHaveBeenCalledTimes(1);
    expect(result.current.accountFormState).toBe('restoreEncryptKey');
    expect(result.current.accountMessage).toBe('hooks.message.inputNewPinRestore');
  });

  it('二段階認証を通ったのに受け取れなければ（登録の直後）、PINが要る理由を添える', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'migrated-need-restore' });
    mocked(escrow.canUseIdentityKeyEscrow).mockResolvedValueOnce(true);

    const { result } = await initialize();

    expect(result.current.accountFormState).toBe('restoreEncryptKey');
    expect(result.current.accountMessage).toBe('hooks.message.inputNewPinRestoreOnce');
  });

  it('端末に鍵がある利用者には受け取りを試さず、鍵の預け入れを裏で始める', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'migrated' });

    const { ret } = await initialize();

    expect(ret.isOK).toBe(true);
    expect(escrow.restoreIdentityKeyFromEscrow).not.toHaveBeenCalled();
    expect(escrow.depositIdentityKeyIfNeeded).toHaveBeenCalledWith('u1');
  });

  it('鍵が未登録の利用者には、受け取りも預け入れもしない', async () => {
    mocked(migration.getKeyMigrationState).mockResolvedValue({ state: 'not-registered' });

    const { ret, result } = await initialize();

    expect(ret.isOK).toBe(false);
    expect(escrow.restoreIdentityKeyFromEscrow).not.toHaveBeenCalled();
    expect(escrow.depositIdentityKeyIfNeeded).not.toHaveBeenCalled();
    expect(result.current.accountFormState).toBe('registEncryptPassword');
  });
});
