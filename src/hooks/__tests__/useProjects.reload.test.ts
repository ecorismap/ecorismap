/**
 * A-M2（ACCOUNT_AUDIT_2026-11）: プロジェクト一覧の再読み込みは、取得に成功したときだけ一覧を置き換える。
 * 取得の前に空にすると、圏外で失敗したとき一覧が空のまま残り、開いているプロジェクトが引けなくなる。
 */
import { act, renderHook } from '@testing-library/react-hooks';
import { useProjects } from '../useProjects';
import { getAllProjects, getSettingsUpdatedAtMap } from '../../lib/firebase/firestore';
import { ensureEncryptionReady } from '../../lib/crypto/readiness';
import { ProjectType } from '../../types';

const mockDispatch = jest.fn();
const mockUser = { uid: 'user-uid', email: 'user@example.com', displayName: 'user', photoURL: null };
const mockState = {
  user: mockUser,
  projects: [{ id: 'p1', name: 'P1' }] as { id: string; name: string; settingsEncryptedAt?: Date }[],
  favoriteProjects: { projectIds: [], showOnlyFavorites: false },
  projectsUI: undefined,
  settings: { projectId: undefined },
};

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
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
jest.mock('../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: false }));

const mockGetAllProjects = getAllProjects as jest.MockedFunction<typeof getAllProjects>;
const mockGetSettingsMap = getSettingsUpdatedAtMap as jest.MockedFunction<typeof getSettingsUpdatedAtMap>;
const mockEnsureReady = ensureEncryptionReady as jest.MockedFunction<typeof ensureEncryptionReady>;

const setProjectsPayloads = () =>
  mockDispatch.mock.calls
    .map(([action]) => action)
    .filter((action) => action.type === 'projects/setProjectsAction')
    .map((action) => action.payload);

beforeEach(() => {
  jest.clearAllMocks();
  mockEnsureReady.mockResolvedValue({ isOK: true, message: '' });
  mockGetSettingsMap.mockResolvedValue({});
  mockState.projects = [{ id: 'p1', name: 'P1' }];
});

describe('A-M2: fetchProjects は取得前に一覧を空にしない', () => {
  it('取得に失敗したら前の一覧を残す', async () => {
    mockGetAllProjects.mockRejectedValue(new Error('common.message.failGetProjects'));
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toEqual({ isOK: false, message: 'common.message.failGetProjects' });
    expect(setProjectsPayloads()).toEqual([]);
  });

  it('取得に成功したら一度だけ置き換える', async () => {
    const fetched = [
      { id: 'p2', name: 'B' },
      { id: 'p3', name: 'A' },
    ] as ProjectType[];
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: fetched });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res.isOK).toBe(true);
    expect(setProjectsPayloads()).toEqual([
      [
        { id: 'p3', name: 'A' },
        { id: 'p2', name: 'B' },
      ],
    ]);
  });

  it('取得できた一覧でそのまま置き換える（前回の一覧にあったプロジェクトを残さない）', async () => {
    // 前回の一覧（mockState.projects）には p1 がある。今回の取得結果に無ければ一覧から消える
    const fetched = [{ id: 'p2', name: 'B' }] as ProjectType[];
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: 'common.message.cannotLoadLegacyProject',
      projects: fetched,
    });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toMatchObject({ isOK: true, message: 'common.message.cannotLoadLegacyProject' });
    expect(setProjectsPayloads()).toEqual([[{ id: 'p2', name: 'B' }]]);
  });

  it('復号できないプロジェクトがあるときの案内は isOK:true のまま message で返す（A-M5 の表示元）', async () => {
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: 'common.message.cannotLoadProject', projects: [] });
    const { result } = renderHook(() => useProjects());
    const res = await result.current.fetchProjects(false);
    expect(res).toMatchObject({ isOK: true, message: 'common.message.cannotLoadProject' });
  });
});

describe('fetchProjects のキャンセル', () => {
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };
  type FetchResult = Awaited<ReturnType<typeof getAllProjects>>;

  it('取得中にキャンセルすると、後から届いた結果で一覧を置き換えない', async () => {
    const d = deferred<FetchResult>();
    mockGetAllProjects.mockReturnValue(d.promise);
    const { result } = renderHook(() => useProjects());
    let pending!: ReturnType<typeof result.current.fetchProjects>;
    await act(async () => {
      pending = result.current.fetchProjects(false);
    });
    expect(result.current.isLoading).toBe(true);
    act(() => result.current.cancelFetchProjects());
    expect(result.current.isLoading).toBe(false);
    d.resolve({
      isOK: true,
      message: 'common.message.cannotLoadProject',
      projects: [{ id: 'p2', name: 'B' }] as ProjectType[],
    });
    expect(await pending).toEqual({ isOK: false, message: '', cancelled: true });
    expect(setProjectsPayloads()).toEqual([]);
  });

  it('キャンセル後に取得が失敗しても、エラーを返さない', async () => {
    let reject!: (e: Error) => void;
    mockGetAllProjects.mockReturnValue(new Promise<FetchResult>((_, r) => (reject = r)));
    const { result } = renderHook(() => useProjects());
    let pending!: ReturnType<typeof result.current.fetchProjects>;
    await act(async () => {
      pending = result.current.fetchProjects(false);
    });
    act(() => result.current.cancelFetchProjects());
    reject(new Error('common.message.failGetProjects'));
    expect(await pending).toEqual({ isOK: false, message: '', cancelled: true });
  });

  it('キャンセル後にやり直した取得は反映し、先の取得の結果は捨てる', async () => {
    const first = deferred<FetchResult>();
    const second = deferred<FetchResult>();
    mockGetAllProjects.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useProjects());
    let p1!: ReturnType<typeof result.current.fetchProjects>;
    let p2!: ReturnType<typeof result.current.fetchProjects>;
    await act(async () => {
      p1 = result.current.fetchProjects(false);
    });
    act(() => result.current.cancelFetchProjects());
    await act(async () => {
      p2 = result.current.fetchProjects(false);
    });
    await act(async () => {
      first.resolve({ isOK: true, message: '', projects: [{ id: 'old', name: 'OLD' }] as ProjectType[] });
      await p1;
    });
    // 先の取得が終わっても、やり直した取得の表示は消さない
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      second.resolve({ isOK: true, message: '', projects: [{ id: 'new', name: 'NEW' }] as ProjectType[] });
      await p2;
    });
    expect((await p1).cancelled).toBe(true);
    expect((await p2).isOK).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(setProjectsPayloads()).toEqual([[{ id: 'new', name: 'NEW' }]]);
  });

  it('アーカイブ表示の切り替えをキャンセルしたら、トグルを元に戻す', async () => {
    const d = deferred<FetchResult>();
    mockGetAllProjects.mockReturnValue(d.promise);
    const { result } = renderHook(() => useProjects());
    let pending!: ReturnType<typeof result.current.toggleShowArchive>;
    await act(async () => {
      pending = result.current.toggleShowArchive();
    });
    act(() => result.current.cancelFetchProjects());
    d.resolve({ isOK: true, message: '', projects: [] });
    expect((await pending).cancelled).toBe(true);
    const archiveActions = mockDispatch.mock.calls
      .map(([action]) => action)
      .filter((action) => action.type === 'projectsUI/setShowArchive')
      .map((action) => action.payload);
    expect(archiveActions).toEqual([true, false]);
  });
});

describe('設定の更新日時は一覧を出したあとで埋める', () => {
  const settingsPayloads = () =>
    mockDispatch.mock.calls
      .map(([action]) => action)
      .filter((action) => action.type === 'projects/setProjectsSettingsEncryptedAtAction')
      .map((action) => action.payload);
  const flush = () => act(async () => undefined);

  it('一覧の取得は設定の更新日時を待たず、届くまでは表示中の日時を引き継ぐ', async () => {
    const shown = new Date('2026-01-01T00:00:00Z');
    mockState.projects = [{ id: 'p1', name: 'P1', settingsEncryptedAt: shown }];
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: '',
      projects: [
        { id: 'p1', name: 'P1' },
        { id: 'p2', name: 'P2' },
      ] as ProjectType[],
    });
    // 設定の更新日時は届かないまま
    mockGetSettingsMap.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useProjects());

    const res = await result.current.fetchProjects(false);

    expect(res.isOK).toBe(true);
    expect(mockGetAllProjects).toHaveBeenCalledWith('user-uid', false, false, { deferSettingsUpdatedAt: true });
    expect(setProjectsPayloads()).toEqual([
      [
        { id: 'p1', name: 'P1', settingsEncryptedAt: shown },
        { id: 'p2', name: 'P2', settingsEncryptedAt: undefined },
      ],
    ]);
    expect(mockGetSettingsMap).toHaveBeenCalledWith(['p1', 'p2']);
    expect(settingsPayloads()).toEqual([]);
  });

  it('届いた設定の更新日時を一覧へ反映する', async () => {
    const latest = new Date('2026-12-01T00:00:00Z');
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: [{ id: 'p1', name: 'P1' }] as ProjectType[] });
    mockGetSettingsMap.mockResolvedValue({ p1: latest });
    const { result } = renderHook(() => useProjects());

    await result.current.fetchProjects(false);
    await flush();

    expect(settingsPayloads()).toEqual([{ p1: latest }]);
  });

  it('届く前にキャンセルしたら、遅れて届いた日時を反映しない', async () => {
    let resolveMap!: (map: Record<string, Date | null>) => void;
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: [{ id: 'p1', name: 'P1' }] as ProjectType[] });
    mockGetSettingsMap.mockReturnValue(new Promise((resolve) => (resolveMap = resolve)));
    const { result } = renderHook(() => useProjects());

    await act(async () => {
      await result.current.fetchProjects(false);
    });
    act(() => result.current.cancelFetchProjects());
    resolveMap({ p1: new Date() });
    await flush();

    expect(settingsPayloads()).toEqual([]);
  });

  it('設定の更新日時を取れなくても、一覧の取得は成功のまま', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockGetAllProjects.mockResolvedValue({ isOK: true, message: '', projects: [{ id: 'p1', name: 'P1' }] as ProjectType[] });
    mockGetSettingsMap.mockRejectedValue(new Error('unavailable'));
    const { result } = renderHook(() => useProjects());

    const res = await result.current.fetchProjects(false);
    await flush();

    expect(res.isOK).toBe(true);
    expect(settingsPayloads()).toEqual([]);
  });
});

describe('認証のセッションが無いとき', () => {
  it('暗号化のエラーにせず、ログインし直しへの誘導を返す（一覧は取りに行かない）', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'not-signed-in' });
    const { result } = renderHook(() => useProjects());

    const res = await result.current.fetchProjects(false);

    expect(res).toEqual({ isOK: false, message: '', needsRelogin: true });
    expect(mockGetAllProjects).not.toHaveBeenCalled();
    expect(setProjectsPayloads()).toEqual([]);
  });

  it('鍵の状態を判定できなかったときは、これまでどおり暗号化の初期化の失敗として返す', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'error' });
    const { result } = renderHook(() => useProjects());

    const res = await result.current.fetchProjects(false);

    expect(res).toEqual({ isOK: false, message: 'hooks.message.failedInitializeEncrypt' });
  });
});
