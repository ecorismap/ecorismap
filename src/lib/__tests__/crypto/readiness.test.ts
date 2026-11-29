/**
 * 暗号を使える状態かの判定を、Virgil に問い合わせずに行う（脱Virgil）。
 * 移行済みの利用者は e3kit.initializeUser を通らないこと、まだ移行していない利用者は従来どおり通ることを確かめる。
 */
import { ensureEncryptionReady, initializeLegacyOrUnregistered, isRegisteredUser } from '../../crypto/readiness';
import { getKeyMigrationState, hasPendingNewKey, isMarkedMigrated } from '../../crypto/migration';
import { getPublicKeyFromLedger } from '../../firebase/publicKeys';
import * as e3kit from '../../virgilsecurity/e3kit';

jest.mock('../../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true, ENABLE_KEY_LEDGER: true }));
jest.mock('../../firebase/firebase', () => ({ auth: { currentUser: { uid: 'me' } } }));
jest.mock('../../firebase/publicKeys', () => ({ getPublicKeyFromLedger: jest.fn() }));
jest.mock('../../crypto/migration', () => ({
  getKeyMigrationState: jest.fn(),
  isMarkedMigrated: jest.fn(),
  hasPendingNewKey: jest.fn(async () => false),
}));
jest.mock('../../virgilsecurity/e3kit', () => ({
  initializeUser: jest.fn(),
  isKeyReady: jest.fn(),
  hasRegisterdUser: jest.fn(),
}));

const mockState = getKeyMigrationState as jest.MockedFunction<typeof getKeyMigrationState>;
const mockMarked = isMarkedMigrated as jest.MockedFunction<typeof isMarkedMigrated>;
const mockLedger = getPublicKeyFromLedger as jest.MockedFunction<typeof getPublicKeyFromLedger>;
const mockInitializeUser = e3kit.initializeUser as jest.MockedFunction<typeof e3kit.initializeUser>;
const mockIsKeyReady = e3kit.isKeyReady as jest.MockedFunction<typeof e3kit.isKeyReady>;
const mockHasCard = e3kit.hasRegisterdUser as jest.MockedFunction<typeof e3kit.hasRegisterdUser>;

beforeEach(() => {
  jest.clearAllMocks();
  mockMarked.mockResolvedValue(true);
  mockIsKeyReady.mockReturnValue(false);
});

describe('ensureEncryptionReady', () => {
  it('移行済みなら Virgil を初期化せずに通す', async () => {
    mockState.mockResolvedValue({ state: 'migrated' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
  });

  it('KMSバックアップが古いだけなら通す（端末の鍵は台帳と一致している）', async () => {
    mockState.mockResolvedValue({ state: 'needs-backup', reason: 'backup-stale' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
  });

  it('端末に現行の鍵が無ければ not-localkey を返す（Virgil には問い合わせない）', async () => {
    mockState.mockResolvedValue({ state: 'migrated-need-restore', reason: 'stale-local-key' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-localkey' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
  });

  it.each([
    ['未移行', { state: 'needs-migration' } as const],
    ['鍵リセットの途中', { state: 'needs-backup', reason: 'reset-pending' } as const],
    ['判定できない', { state: 'error', message: 'offline' } as const],
  ])('%sは従来どおり e3kit の初期化結果を返す', async (_label, state) => {
    mockState.mockResolvedValue(state);
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'not-backup' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-backup' });
    expect(mockInitializeUser).toHaveBeenCalledWith('me');
  });

  it('未移行でも e3kit が鍵つきで初期化済みなら、照会をやり直さずに通す', async () => {
    mockMarked.mockResolvedValue(false);
    mockIsKeyReady.mockReturnValue(true);
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
    expect(mockState).not.toHaveBeenCalled();
    expect(mockInitializeUser).not.toHaveBeenCalled();
  });

  it('移行済みの印がある利用者は、e3kit が初期化済みでも台帳との照合を省かない', async () => {
    mockIsKeyReady.mockReturnValue(true);
    mockState.mockResolvedValue({ state: 'migrated-need-restore', reason: 'stale-local-key' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-localkey' });
  });

  it('端末内で作った鍵のバックアップが途中なら、Virgil に問い合わせず not-backup を返す', async () => {
    mockMarked.mockResolvedValue(false);
    mockState.mockResolvedValue({ state: 'needs-backup', reason: 'reset-pending' });
    (hasPendingNewKey as jest.MockedFunction<typeof hasPendingNewKey>).mockResolvedValueOnce(true);
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-backup' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
  });

  it('状態の判定が例外になったら e3kit の初期化へ回す', async () => {
    mockState.mockRejectedValue(new Error('boom'));
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: true, message: '' });
  });
});

describe('台帳にもKMSにも無い利用者（not-registered）', () => {
  beforeEach(() => {
    mockState.mockResolvedValue({ state: 'not-registered' });
  });

  it('Virgil が未登録と答えたら not-registered（新規登録へ）', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'not-registered' });
    expect(await ensureEncryptionReady()).toEqual({ isOK: false, message: 'not-registered' });
  });

  it.each(['not-localkey', 'not-backup'])(
    '旧バージョンで登録済み（Virgil が %s）なら、新規登録へ進めず従来の案内に回す',
    async (message) => {
      mockInitializeUser.mockResolvedValue({ isOK: false, message });
      expect(await initializeLegacyOrUnregistered('me')).toEqual({ isOK: false, message });
    }
  );

  it('旧バージョンで登録した鍵が端末にあれば通す', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    expect(await initializeLegacyOrUnregistered('me')).toEqual({ isOK: true, message: '' });
  });

  it('Virgil に届かなくても登録へ進める（エラーで止めない）', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'Network request failed' });
    expect(await initializeLegacyOrUnregistered('me')).toEqual({ isOK: false, message: 'not-registered' });
  });

  it('Virgil が応答しなくても、時間を区切って登録へ進める', async () => {
    jest.useFakeTimers();
    try {
      mockInitializeUser.mockReturnValue(new Promise(() => undefined));
      const pending = initializeLegacyOrUnregistered('me');
      jest.advanceTimersByTime(10000);
      expect(await pending).toEqual({ isOK: false, message: 'not-registered' });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('isRegisteredUser', () => {
  it('台帳にあれば登録済み（Virgil には問い合わせない）', async () => {
    mockLedger.mockResolvedValue({ publicKey: 'PUB', keyVersion: 1 } as Awaited<ReturnType<typeof getPublicKeyFromLedger>>);
    expect(await isRegisteredUser('other')).toBe(true);
    expect(mockHasCard).not.toHaveBeenCalled();
  });

  it('台帳に無ければ Virgil の Card を確かめる', async () => {
    mockLedger.mockResolvedValue(undefined);
    mockHasCard.mockResolvedValue(true);
    expect(await isRegisteredUser('other')).toBe(true);
  });

  it('台帳にも Card にも無ければ未登録', async () => {
    mockLedger.mockResolvedValue(undefined);
    mockHasCard.mockResolvedValue(false);
    expect(await isRegisteredUser('other')).toBe(false);
  });

  it('台帳に無く Virgil にも届かなければ、例外にせず未登録として扱う', async () => {
    mockLedger.mockResolvedValue(undefined);
    mockHasCard.mockRejectedValue(new Error('network'));
    expect(await isRegisteredUser('other')).toBe(false);
  });

  it('台帳に無く Virgil が応答しないときは、時間を区切って未登録として扱う', async () => {
    jest.useFakeTimers();
    try {
      mockLedger.mockResolvedValue(undefined);
      mockHasCard.mockReturnValue(new Promise(() => undefined));
      const pending = isRegisteredUser('other');
      await jest.advanceTimersByTimeAsync(10000);
      expect(await pending).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('台帳の照会に失敗したら Card へ回す', async () => {
    mockLedger.mockRejectedValue(new Error('offline'));
    mockHasCard.mockResolvedValue(true);
    expect(await isRegisteredUser('other')).toBe(true);
  });

  it('uid が無ければ未登録', async () => {
    expect(await isRegisteredUser(null)).toBe(false);
  });
});
