/**
 * 旧データの一括変換（プロジェクト一覧の「旧データの変換」）の対象の決め方。
 * 画面の一覧は「アーカイブを含む」がオフだとアーカイブ済みを含まないので、一覧をそのまま対象にすると
 * アーカイブ済みのプロジェクトが変換から漏れた（2026-11-29、本番で1件）。対象はクラウドから取り直す。
 */
import { renderHook } from '@testing-library/react-hooks';
import { useProjects } from '../useProjects';
import { getAllProjects, migrateRemainingDataToDEK } from '../../lib/firebase/firestore';
import { ensureEncryptionReady } from '../../lib/crypto/readiness';
import { ProjectType } from '../../types';

const mockUser = { uid: 'me', email: 'me@example.com', displayName: 'me', photoURL: null };
let mockState: Record<string, unknown>;

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('../../lib/crypto/migration', () => ({ getKeyMigrationState: jest.fn() }));
jest.mock('../../lib/crypto/backup', () => ({ getKeyBackupStatus: jest.fn() }));
jest.mock('../../lib/firebase/firestore', () => ({ getAllProjects: jest.fn(), migrateRemainingDataToDEK: jest.fn() }));
jest.mock('../../lib/crypto/readiness', () => ({ ensureEncryptionReady: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../../constants/AppConstants', () => ({
  FUNC_ENCRYPTION: true,
  ENABLE_DEK_MIGRATION: true,
  ENABLE_KEY_LEDGER: true,
}));

const mockGetAllProjects = getAllProjects as jest.MockedFunction<typeof getAllProjects>;
const mockMigrate = migrateRemainingDataToDEK as jest.MockedFunction<typeof migrateRemainingDataToDEK>;
const mockEnsureReady = ensureEncryptionReady as jest.MockedFunction<typeof ensureEncryptionReady>;

const project = (id: string, over: Partial<ProjectType> = {}): ProjectType =>
  ({
    id,
    name: id.toUpperCase(),
    ownerUid: 'owner',
    adminsUid: ['owner'],
    membersUid: ['owner', 'me'],
    cryptoScheme: 'dek',
    ...over,
  } as ProjectType);

const done = (migratedCount = 0) => ({
  isOK: true,
  message: '',
  migratedCount,
  failedCount: 0,
  shared: { converted: 0, alreadyDek: 0, undecryptable: 0 },
});

beforeEach(() => {
  jest.clearAllMocks();
  // 画面の一覧にはアーカイブ済みが出ていない
  mockState = {
    user: mockUser,
    projects: [project('shown')],
    favoriteProjects: { projectIds: [], showOnlyFavorites: false },
    projectsUI: undefined,
    settings: { projectId: undefined },
  };
  mockEnsureReady.mockResolvedValue({ isOK: true, message: '' });
  mockMigrate.mockResolvedValue(done());
});

describe('convertRemainingDataToDEK の対象', () => {
  it('画面の一覧に無いアーカイブ済みのプロジェクトも対象にする', async () => {
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: '',
      projects: [project('shown'), project('archived', { archived: true })],
    });
    mockMigrate.mockResolvedValue(done(2));
    const { result } = renderHook(() => useProjects());

    const res = await result.current.convertRemainingDataToDEK();

    // アーカイブ済みを含めて取り直す
    expect(mockGetAllProjects).toHaveBeenCalledWith('me', false, true);
    expect(mockMigrate.mock.calls.map(([id]) => id)).toEqual(['shown', 'archived']);
    expect(res.convertedCount).toBe(4);
    expect(res.isOK).toBe(true);
  });

  it('旧グループ方式のプロジェクトは対象にしない', async () => {
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: '',
      projects: [project('dek'), project('group', { cryptoScheme: 'group' })],
    });
    const { result } = renderHook(() => useProjects());
    await result.current.convertRemainingDataToDEK();
    expect(mockMigrate.mock.calls.map(([id]) => id)).toEqual(['dek']);
  });

  it('開いているプロジェクトは飛ばして、名前を返す', async () => {
    mockState = { ...mockState, settings: { projectId: 'open' } };
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: [project('open'), project('other')] });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.convertRemainingDataToDEK();
    expect(mockMigrate.mock.calls.map(([id]) => id)).toEqual(['other']);
    expect(res.skippedName).toBe('OPEN');
  });

  it('共有データは、オーナーか管理者のプロジェクトだけ対象にする', async () => {
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: '',
      projects: [project('member'), project('admin', { adminsUid: ['owner', 'me'] }), project('owned', { ownerUid: 'me' })],
    });
    const { result } = renderHook(() => useProjects());
    await result.current.convertRemainingDataToDEK();
    expect(mockMigrate.mock.calls.map(([id, opt]) => [id, opt.includeShared])).toEqual([
      ['member', false],
      ['admin', true],
      ['owned', true],
    ]);
  });

  it('プロジェクトを取り直せなければ、何も変換せずにメッセージを返す', async () => {
    mockGetAllProjects.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useProjects());
    const res = await result.current.convertRemainingDataToDEK();
    expect(res).toMatchObject({ isOK: false, message: 'common.message.failGetProjects' });
    expect(mockMigrate).not.toHaveBeenCalled();
  });
});
