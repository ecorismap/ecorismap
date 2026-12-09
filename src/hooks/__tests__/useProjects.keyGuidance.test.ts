import { renderHook } from '@testing-library/react-hooks';
import { resolveKeyGuidance, resolveKeyRestoreMessage, useProjects } from '../useProjects';
import { getKeyMigrationState, KeyMigrationState } from '../../lib/crypto/migration';
import { getKeyBackupStatus } from '../../lib/crypto/backup';
import { getAllProjects } from '../../lib/firebase/firestore';
import { ensureEncryptionReady } from '../../lib/crypto/readiness';

const mockUser = { uid: 'user-uid', email: 'user@example.com', displayName: 'user', photoURL: null };
const mockState = {
  user: mockUser,
  projects: [],
  favoriteProjects: { projectIds: [], showOnlyFavorites: false },
  projectsUI: undefined,
  settings: { projectId: undefined },
};

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

jest.mock('../../lib/crypto/migration', () => ({ getKeyMigrationState: jest.fn() }));
jest.mock('../../lib/crypto/backup', () => ({ getKeyBackupStatus: jest.fn() }));
jest.mock('../../lib/firebase/firestore', () => ({
  getAllProjects: jest.fn(),
  getSettingsUpdatedAtMap: jest.fn(async () => ({})),
}));
jest.mock('../../lib/crypto/readiness', () => ({ ensureEncryptionReady: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true }));

const mockGetKeyMigrationState = getKeyMigrationState as jest.MockedFunction<typeof getKeyMigrationState>;
const mockGetKeyBackupStatus = getKeyBackupStatus as jest.MockedFunction<typeof getKeyBackupStatus>;
const mockGetAllProjects = getAllProjects as jest.MockedFunction<typeof getAllProjects>;
const mockEnsureReady = ensureEncryptionReady as jest.MockedFunction<typeof ensureEncryptionReady>;

describe('resolveKeyGuidance', () => {
  it.each<[string, KeyMigrationState, ReturnType<typeof resolveKeyGuidance>]>([
    [
      '鍵リセット中断はバックアップフォーム',
      { state: 'needs-backup', reason: 'reset-pending' },
      { accountFormState: 'backupEncryptPassword', message: 'hooks.message.resumeKeyBackupAfterReset' },
    ],
    [
      'バックアップが古い場合は移行フォームで作り直し',
      { state: 'needs-backup', reason: 'backup-stale' },
      { accountFormState: 'migrateEncryptPassword', message: 'hooks.message.rebackupStaleKey' },
    ],
    [
      '端末の鍵が古い場合は復元フォーム',
      { state: 'migrated-need-restore', reason: 'stale-local-key' },
      { accountFormState: 'restoreEncryptKey', message: 'hooks.message.inputNewPinRestoreStaleKey' },
    ],
    ['移行済みは誘導しない', { state: 'migrated' }, undefined],
    ['エラー（オフライン等）は誘導しない', { state: 'error', message: 'offline' }, undefined],
    // 台帳を照合できなかったときにも返るため、誘導しない
    ['理由なしの要復元は誘導しない', { state: 'migrated-need-restore', lockedUntil: null }, undefined],
    // 以前の鍵を引き継ぐフォームは無い。新しい鍵の登録への案内は fetchProjects の needsNewKey で行う
    ['未移行は誘導しない', { state: 'needs-migration' }, undefined],
    ['未登録は誘導しない', { state: 'not-registered' }, undefined],
  ])('%s', (_label, state, expected) => {
    expect(resolveKeyGuidance(state)).toEqual(expected);
  });
});

describe('resolveKeyRestoreMessage', () => {
  it('古い鍵・移行済み・未移行でメッセージを出し分ける', () => {
    expect(resolveKeyRestoreMessage({ state: 'migrated-need-restore', reason: 'stale-local-key' })).toBe(
      'hooks.message.inputNewPinRestoreStaleKey'
    );
    expect(resolveKeyRestoreMessage({ state: 'migrated-need-restore' })).toBe('hooks.message.inputNewPinRestore');
    expect(resolveKeyRestoreMessage({ state: 'needs-migration' })).toBe('hooks.message.inputEncryptPassword');
  });
});

describe('useProjects.fetchProjects の鍵誘導', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEnsureReady.mockResolvedValue({ isOK: true, message: '' });
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: [] });
  });

  it('backup-stale は一覧を読み込んだうえで再バックアップへ誘導する', async () => {
    mockGetKeyMigrationState.mockResolvedValue({ state: 'needs-backup', reason: 'backup-stale' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res.isOK).toBe(true);
    expect(res.keyGuidance).toEqual({
      accountFormState: 'migrateEncryptPassword',
      message: 'hooks.message.rebackupStaleKey',
    });
    // サーバー照会が成功しないと返らない状態なので、到達確認は不要
    expect(mockGetKeyBackupStatus).not.toHaveBeenCalled();
  });

  it('stale-local-key は復元フォームへ誘導する', async () => {
    mockGetKeyMigrationState.mockResolvedValue({ state: 'migrated-need-restore', reason: 'stale-local-key' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res.keyGuidance?.accountFormState).toBe('restoreEncryptKey');
  });

  it('reset-pending はサーバーへ届くときだけバックアップフォームへ誘導する', async () => {
    mockGetKeyMigrationState.mockResolvedValue({ state: 'needs-backup', reason: 'reset-pending' });
    mockGetKeyBackupStatus.mockResolvedValue({ isOK: true, status: { exists: true } } as Awaited<
      ReturnType<typeof getKeyBackupStatus>
    >);
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res.keyGuidance?.accountFormState).toBe('backupEncryptPassword');
  });

  it('reset-pending でもオフライン（サーバー照会失敗）なら誘導しない', async () => {
    mockGetKeyMigrationState.mockResolvedValue({ state: 'needs-backup', reason: 'reset-pending' });
    mockGetKeyBackupStatus.mockResolvedValue({ isOK: false, message: 'unavailable' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res.isOK).toBe(true);
    expect(res.keyGuidance).toBeUndefined();
  });

  it('台帳を照合できない（理由なしの要復元・エラー）ときは誘導しない', async () => {
    mockGetKeyMigrationState.mockResolvedValueOnce({ state: 'migrated-need-restore', lockedUntil: null });
    const { result } = renderHook(() => useProjects());
    expect((await result.current.fetchProjects(false)).keyGuidance).toBeUndefined();
    mockGetKeyMigrationState.mockResolvedValueOnce({ state: 'error', message: 'offline' });
    expect((await result.current.fetchProjects(false)).keyGuidance).toBeUndefined();
  });

  it('端末に鍵がない復帰セッションは古い鍵の文言で復元フォームへ', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'not-localkey' });
    mockGetKeyMigrationState.mockResolvedValue({ state: 'migrated-need-restore', reason: 'stale-local-key' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toEqual({
      isOK: false,
      message: '',
      needsKeyRestore: true,
      restoreMessage: 'hooks.message.inputNewPinRestoreStaleKey',
    });
    expect(mockGetAllProjects).not.toHaveBeenCalled();
  });

  it('0.7.0 までの方式の鍵しか無い（needs-new-key）なら、一覧を取得せず needsNewKey を返す', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'needs-new-key' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toEqual({ isOK: false, message: '', needsNewKey: true });
    expect(mockGetAllProjects).not.toHaveBeenCalled();
    expect(mockGetKeyMigrationState).not.toHaveBeenCalled();
  });

  it.each([
    ['not-registered', { needsKeyRegist: true }],
    ['not-backup', { needsKeyBackup: true }],
  ])('鍵の確認が %s なら、一覧を取得せずそれぞれのフォームへ誘導する', async (message, expected) => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toEqual({ isOK: false, message: '', ...expected });
    expect(mockGetAllProjects).not.toHaveBeenCalled();
  });

  it('鍵の状態を判定できなかった（error）ら、暗号の初期化エラーとして返す', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'error' });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toEqual({ isOK: false, message: 'hooks.message.failedInitializeEncrypt' });
    expect(mockGetAllProjects).not.toHaveBeenCalled();
  });
});
