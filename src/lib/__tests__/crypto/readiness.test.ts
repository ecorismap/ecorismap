/**
 * 暗号を使える状態かの判定は、公開鍵台帳・KMSバックアップ・端末の保管領域（getKeyMigrationState）だけで行う。
 * 外部のサービスへは問い合わせない。
 */
import { ensureEncryptionReady, isRegisteredUser } from '../../crypto/readiness';
import { depositIdentityKeyIfNeeded, restoreIdentityKeyFromEscrow } from '../../crypto/escrow';
import { getKeyMigrationState, hasPendingNewKey } from '../../crypto/migration';
import { getPublicKeyFromLedger } from '../../firebase/publicKeys';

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
jest.mock('../../firebase/publicKeys', () => ({ getPublicKeyFromLedger: jest.fn() }));
jest.mock('../../crypto/escrow', () => ({
  restoreIdentityKeyFromEscrow: jest.fn(),
  depositIdentityKeyIfNeeded: jest.fn(),
}));
jest.mock('../../crypto/migration', () => ({
  getKeyMigrationState: jest.fn(),
  hasPendingNewKey: jest.fn(),
}));

const mockState = getKeyMigrationState as jest.MockedFunction<typeof getKeyMigrationState>;
const mockHasPending = hasPendingNewKey as jest.MockedFunction<typeof hasPendingNewKey>;
const mockLedger = getPublicKeyFromLedger as jest.MockedFunction<typeof getPublicKeyFromLedger>;
const mockRestore = restoreIdentityKeyFromEscrow as jest.MockedFunction<typeof restoreIdentityKeyFromEscrow>;
const mockDeposit = depositIdentityKeyIfNeeded as jest.MockedFunction<typeof depositIdentityKeyIfNeeded>;

beforeEach(() => {
  jest.clearAllMocks();
  mockFlags.FUNC_ENCRYPTION = true;
  mockAuth.currentUser = { uid: 'me' };
  mockHasPending.mockResolvedValue(false);
  mockRestore.mockResolvedValue(false);
  mockDeposit.mockResolvedValue(undefined);
});

describe('ensureEncryptionReady', () => {
  it('台帳・KMSに載っていて端末に鍵があれば通す', async () => {
    mockState.mockResolvedValue({ state: 'migrated' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(mockState).toHaveBeenCalledWith('me');
  });

  it('KMSバックアップが古いだけなら通す（端末の鍵は台帳と一致している）', async () => {
    mockState.mockResolvedValue({ state: 'needs-backup', reason: 'backup-stale' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
  });

  it('端末に現行の鍵が無ければ not-localkey', async () => {
    mockState.mockResolvedValue({ state: 'migrated-need-restore', reason: 'stale-local-key' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-localkey' });
  });

  it('台帳にもKMSにも無ければ not-registered', async () => {
    mockState.mockResolvedValue({ state: 'not-registered' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-registered' });
  });

  it('未移行（0.7.0 までの方式の鍵しか無い）なら needs-new-key', async () => {
    mockState.mockResolvedValue({ state: 'needs-migration' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'needs-new-key' });
  });

  it('端末内で作った鍵のバックアップが途中なら not-backup', async () => {
    mockState.mockResolvedValue({ state: 'needs-backup', reason: 'reset-pending' });
    mockHasPending.mockResolvedValue(true);
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-backup' });
    expect(mockHasPending).toHaveBeenCalledWith('me');
  });

  it('鍵リセットの途中だが作りかけの鍵が端末に無ければ needs-new-key', async () => {
    mockState.mockResolvedValue({ state: 'needs-backup', reason: 'reset-pending' });
    mockHasPending.mockResolvedValue(false);
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'needs-new-key' });
  });

  it('判定できなかった（通信できないなど）ら error', async () => {
    mockState.mockResolvedValue({ state: 'error', message: 'offline' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'error' });
  });

  it('状態の判定が例外になっても error で返す（例外を外へ出さない）', async () => {
    mockState.mockRejectedValue(new Error('boom'));
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'error' });
  });

  it('サインインしていなければ not-signed-in（状態を調べない）', async () => {
    mockAuth.currentUser = null;
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-signed-in' });
    expect(mockState).not.toHaveBeenCalled();
  });
});

describe('ensureEncryptionReady と、二段階認証で預けた鍵', () => {
  it('端末に鍵が無くても、預かっている鍵を受け取れたら通す（PINを聞かない）', async () => {
    mockState.mockResolvedValueOnce({ state: 'migrated-need-restore' }).mockResolvedValueOnce({ state: 'migrated' });
    mockRestore.mockResolvedValue(true);
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(mockRestore).toHaveBeenCalledWith('me');
    expect(mockState).toHaveBeenCalledTimes(2);
  });

  it('受け取れなければ、今までどおり not-localkey', async () => {
    mockState.mockResolvedValue({ state: 'migrated-need-restore' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-localkey' });
    expect(mockState).toHaveBeenCalledTimes(1);
  });

  it('受け取ったあとの判定が例外になったら error', async () => {
    mockState.mockResolvedValueOnce({ state: 'migrated-need-restore' }).mockRejectedValueOnce(new Error('offline'));
    mockRestore.mockResolvedValue(true);
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'error' });
  });

  it('端末に鍵があれば受け取りを試さず、預け入れを裏で始める', async () => {
    mockState.mockResolvedValue({ state: 'migrated' });
    await ensureEncryptionReady();
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockDeposit).toHaveBeenCalledWith('me');
  });

  it('未登録・未移行の利用者には、受け取りも預け入れもしない', async () => {
    mockState.mockResolvedValue({ state: 'not-registered' });
    await ensureEncryptionReady();
    mockState.mockResolvedValue({ state: 'needs-migration' });
    await ensureEncryptionReady();
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockDeposit).not.toHaveBeenCalled();
  });
});

describe('isRegisteredUser', () => {
  it('台帳にあれば登録済み', async () => {
    mockLedger.mockResolvedValue({ publicKey: 'PUB', keyVersion: 1 } as Awaited<ReturnType<typeof getPublicKeyFromLedger>>);
    expect(await isRegisteredUser('other')).toBe(true);
    expect(mockLedger).toHaveBeenCalledWith('other');
  });

  it('台帳に無ければ未登録', async () => {
    mockLedger.mockResolvedValue(undefined);
    expect(await isRegisteredUser('other')).toBe(false);
  });

  it('台帳を読めなければ、例外にせず未登録として扱う', async () => {
    mockLedger.mockRejectedValue(new Error('offline'));
    expect(await isRegisteredUser('other')).toBe(false);
  });

  it('uid が無ければ未登録（台帳を読まない）', async () => {
    expect(await isRegisteredUser(null)).toBe(false);
    expect(mockLedger).not.toHaveBeenCalled();
  });
});

describe('暗号なしモード（FUNC_ENCRYPTION=false）', () => {
  it('何も調べずに通し、相手も登録済みとして扱う', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(await isRegisteredUser('other')).toBe(true);
    expect(mockState).not.toHaveBeenCalled();
    expect(mockLedger).not.toHaveBeenCalled();
  });
});
