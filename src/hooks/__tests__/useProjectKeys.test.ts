import { renderHook } from '@testing-library/react-hooks';
import { useProjectKeys } from '../useProjectKeys';
import { ensureEncryptionReady as initializeUser } from '../../lib/crypto/readiness';
import { addMemberKey, clearProjectCryptoCache, removeMemberKey } from '../../lib/firebase/firestore';
import { clearPublicKeyLedgerCache } from '../../lib/crypto';
import { ProjectType } from '../../types';

jest.mock('../../lib/crypto/readiness', () => ({ ensureEncryptionReady: jest.fn() }));

jest.mock('../../lib/firebase/firestore', () => ({
  addMemberKey: jest.fn(),
  removeMemberKey: jest.fn(),
  clearProjectCryptoCache: jest.fn(),
}));

jest.mock('../../lib/crypto', () => ({ clearPublicKeyLedgerCache: jest.fn() }));

jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));

const mockFlags = { FUNC_ENCRYPTION: true };

jest.mock('../../constants/AppConstants', () => ({
  get FUNC_ENCRYPTION() {
    return mockFlags.FUNC_ENCRYPTION;
  },
}));

const mockInitializeUser = initializeUser as jest.MockedFunction<typeof initializeUser>;
const mockClearLedgerCache = clearPublicKeyLedgerCache as jest.MockedFunction<typeof clearPublicKeyLedgerCache>;
const mockAddMemberKey = addMemberKey as jest.MockedFunction<typeof addMemberKey>;
const mockClearProjectCryptoCache = clearProjectCryptoCache as jest.MockedFunction<typeof clearProjectCryptoCache>;
const mockRemoveMemberKey = removeMemberKey as jest.MockedFunction<typeof removeMemberKey>;

const dekProject: ProjectType = {
  id: 'project-1',
  name: 'テストプロジェクト',
  members: [
    { uid: 'owner-uid', email: 'owner@example.com', verified: 'OK', role: 'OWNER' },
    { uid: 'member-uid', email: 'member@example.com', verified: 'OK', role: 'MEMBER' },
  ],
  ownerUid: 'owner-uid',
  adminsUid: ['owner-uid'],
  membersUid: ['owner-uid', 'member-uid'],
  abstract: '',
  storage: { count: 0 },
  cryptoScheme: 'dek',
};

const groupProject: ProjectType = { ...dekProject, cryptoScheme: 'group' };

describe('useProjectKeys.reshareMemberKey', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.FUNC_ENCRYPTION = true;
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    mockAddMemberKey.mockResolvedValue({ isOK: true, message: '' });
  });

  it('正常系: 鍵の確認 → 台帳キャッシュのクリア → addMemberKey の順で呼ばれ成功する', async () => {
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKey(dekProject, 'member-uid');

    expect(res).toEqual({ isOK: true, message: '' });
    expect(mockInitializeUser).toHaveBeenCalled();
    expect(mockAddMemberKey).toHaveBeenCalledWith('project-1', 'member-uid', { requireCurrentMember: true });
    expect(mockAddMemberKey).toHaveBeenCalledTimes(1);
    // 呼び出し順: 鍵の確認(ensureEncryptionReady) → clearPublicKeyLedgerCache → addMemberKey
    const initOrder = mockInitializeUser.mock.invocationCallOrder[0];
    const clearOrder = mockClearLedgerCache.mock.invocationCallOrder[0];
    const addOrder = mockAddMemberKey.mock.invocationCallOrder[0];
    expect(initOrder).toBeLessThan(clearOrder);
    expect(clearOrder).toBeLessThan(addOrder);
  });

  it('鍵の確認に失敗したらそのメッセージで失敗し、後続は呼ばれない', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'not-backup' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKey(dekProject, 'member-uid');

    expect(res).toEqual({ isOK: false, message: 'not-backup' });
    expect(mockClearLedgerCache).not.toHaveBeenCalled();
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });

  it('addMemberKey 1回目失敗時は clearProjectCryptoCache 後に再試行して成功する', async () => {
    mockAddMemberKey
      .mockResolvedValueOnce({ isOK: false, message: 'hooks.message.failGetDekForReshare' })
      .mockResolvedValueOnce({ isOK: true, message: '' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKey(dekProject, 'member-uid');

    expect(res).toEqual({ isOK: true, message: '' });
    expect(mockAddMemberKey).toHaveBeenCalledTimes(2);
    // 再試行も在籍確認つきで呼ぶ
    expect(mockAddMemberKey).toHaveBeenNthCalledWith(2, 'project-1', 'member-uid', { requireCurrentMember: true });
    expect(mockClearProjectCryptoCache).toHaveBeenCalledTimes(1);
    // クリアは1回目の失敗後、2回目の試行前
    const clearOrder = mockClearProjectCryptoCache.mock.invocationCallOrder[0];
    expect(clearOrder).toBeGreaterThan(mockAddMemberKey.mock.invocationCallOrder[0]);
    expect(clearOrder).toBeLessThan(mockAddMemberKey.mock.invocationCallOrder[1]);
  });

  it('addMemberKey が2回とも失敗したら res.message を優先して失敗する', async () => {
    mockAddMemberKey.mockResolvedValue({ isOK: false, message: 'hooks.message.failGetDekForReshare' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKey(dekProject, 'member-uid');

    expect(res).toEqual({ isOK: false, message: 'hooks.message.failGetDekForReshare' });
    expect(mockAddMemberKey).toHaveBeenCalledTimes(2);
  });

  it('addMemberKey 失敗時に message が空ならデフォルトメッセージで失敗する', async () => {
    mockAddMemberKey.mockResolvedValue({ isOK: false, message: '' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKey(dekProject, 'member-uid');

    expect(res).toEqual({ isOK: false, message: 'hooks.message.failReshareKey' });
  });

  it.each([['group', groupProject] as const, ['undefined', { ...dekProject, cryptoScheme: undefined }] as const])(
    '非DEKプロジェクト（cryptoScheme=%s）は即失敗し、鍵の確認も配布もしない',
    async (_label, project) => {
      const { result } = renderHook(() => useProjectKeys());
      const res = await result.current.reshareMemberKey(project, 'member-uid');

      expect(res).toEqual({ isOK: false, message: 'hooks.message.failReshareKey' });
      expect(mockInitializeUser).not.toHaveBeenCalled();
      expect(mockClearLedgerCache).not.toHaveBeenCalled();
      expect(mockAddMemberKey).not.toHaveBeenCalled();
    }
  );

  it('暗号なしモードでは何もせず成功する', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    const { result } = renderHook(() => useProjectKeys());
    expect(await result.current.reshareMemberKey(groupProject, 'member-uid')).toEqual({ isOK: true, message: '' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });
});

describe('useProjectKeys.prepareProjectKeys', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.FUNC_ENCRYPTION = true;
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
  });

  it('DEKキャッシュをクリアしてから鍵を確認する（開き直しで復号が回復する）', async () => {
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.prepareProjectKeys(dekProject);

    expect(res).toEqual({ isOK: true, message: '' });
    expect(mockClearProjectCryptoCache).toHaveBeenCalledTimes(1);
    // 消すのは開くプロジェクトの分だけ（ほかのプロジェクトの鍵は残し、次の一覧の取得で開封し直さない）
    expect(mockClearProjectCryptoCache).toHaveBeenCalledWith('project-1');
    expect(mockClearProjectCryptoCache.mock.invocationCallOrder[0]).toBeLessThan(
      mockInitializeUser.mock.invocationCallOrder[0]
    );
  });

  it('鍵の確認に失敗したら、その符丁（needs-new-key など）をそのまま返す', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'needs-new-key' });
    const { result } = renderHook(() => useProjectKeys());
    expect(await result.current.prepareProjectKeys(dekProject)).toEqual({ isOK: false, message: 'needs-new-key' });
  });

  it.each([['group', groupProject] as const, ['undefined', { ...dekProject, cryptoScheme: undefined }] as const])(
    '0.7.0 までの方式のプロジェクト（cryptoScheme=%s）は開けない',
    async (_label, project) => {
      const { result } = renderHook(() => useProjectKeys());
      expect(await result.current.prepareProjectKeys(project)).toEqual({
        isOK: false,
        message: 'common.message.cannotLoadLegacyProject',
      });
    }
  );

  it('暗号なしモードでは方式を問わず開ける', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    const { result } = renderHook(() => useProjectKeys());
    expect(await result.current.prepareProjectKeys(groupProject)).toEqual({ isOK: true, message: '' });
  });
});

describe('useProjectKeys.confirmNewProjectMembers', () => {
  const heldProject: ProjectType = {
    ...dekProject,
    cryptoScheme: undefined,
    members: [
      { uid: 'owner-uid', email: 'owner@example.com', verified: 'OK', role: 'OWNER' },
      { uid: 'member-uid', email: 'member@example.com', verified: 'HOLD', role: 'MEMBER' },
      { uid: undefined, email: 'nobody@example.com', verified: 'NO_ACCOUNT', role: 'MEMBER' },
    ] as ProjectType['members'],
  };

  beforeEach(() => {
    mockFlags.FUNC_ENCRYPTION = true;
  });

  it('保留のメンバーを確定し、暗号方式を dek にする（元のプロジェクトは書き換えない）', () => {
    const { result } = renderHook(() => useProjectKeys());
    const res = result.current.confirmNewProjectMembers(heldProject);

    expect(res.isOK).toBe(true);
    expect(res.project.cryptoScheme).toBe('dek');
    expect(res.project.members.map((m) => m.verified)).toEqual(['OK', 'OK', 'NO_ACCOUNT']);
    expect(heldProject.members[1].verified).toBe('HOLD');
  });

  it('暗号なしモードでは方式を group のままにする', () => {
    mockFlags.FUNC_ENCRYPTION = false;
    const { result } = renderHook(() => useProjectKeys());
    expect(result.current.confirmNewProjectMembers(heldProject).project.cryptoScheme).toBe('group');
  });
});

describe('useProjectKeys.updateProjectMemberKeys', () => {
  const added: ProjectType = { ...dekProject, membersUid: ['owner-uid', 'member-uid', 'new-member-uid'] };

  beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.FUNC_ENCRYPTION = true;
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    mockAddMemberKey.mockResolvedValue({ isOK: true, message: '' });
    mockRemoveMemberKey.mockResolvedValue({ isOK: true, message: '' });
  });

  it('メンバー追加は在籍確認なしで addMemberKey を呼ぶ（プロジェクト保存より先に鍵を作るため）', async () => {
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(dekProject, added);

    expect(res.isOK).toBe(true);
    expect(mockAddMemberKey.mock.calls).toEqual([['project-1', 'new-member-uid']]);
    expect(mockRemoveMemberKey).not.toHaveBeenCalled();
  });

  it('外したメンバーの鍵を消し、保留のメンバーを確定する', async () => {
    const updated: ProjectType = {
      ...dekProject,
      membersUid: ['owner-uid', 'new-member-uid'],
      members: [
        { uid: 'owner-uid', email: 'owner@example.com', verified: 'OK', role: 'OWNER' },
        { uid: 'new-member-uid', email: 'new@example.com', verified: 'HOLD', role: 'MEMBER' },
      ],
    };
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(dekProject, updated);

    expect(res.isOK).toBe(true);
    expect(mockAddMemberKey.mock.calls).toEqual([['project-1', 'new-member-uid']]);
    expect(mockRemoveMemberKey.mock.calls).toEqual([['project-1', 'member-uid']]);
    expect(res.project.members.map((m) => m.verified)).toEqual(['OK', 'OK']);
  });

  it('鍵を配れなかったら、その理由で失敗し、鍵の削除へ進まない', async () => {
    mockAddMemberKey.mockResolvedValue({ isOK: false, message: 'hooks.message.memberKeyNotRegistered' });
    const updated: ProjectType = { ...dekProject, membersUid: ['owner-uid', 'new-member-uid'] };
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(dekProject, updated);

    expect(res.isOK).toBe(false);
    expect(res.message).toBe('hooks.message.memberKeyNotRegistered');
    expect(mockRemoveMemberKey).not.toHaveBeenCalled();
  });

  it('理由が空なら既定の文言で失敗する', async () => {
    mockAddMemberKey.mockResolvedValue({ isOK: false, message: '' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(dekProject, added);
    expect(res).toMatchObject({ isOK: false, message: 'hooks.message.failAddGroupMembers' });
  });

  it('鍵の確認に失敗したら、その符丁で失敗し、鍵を配らない', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'not-localkey' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(dekProject, added);
    expect(res).toMatchObject({ isOK: false, message: 'not-localkey' });
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });

  it('0.7.0 までの方式のプロジェクトは失敗し、鍵の確認も配布もしない', async () => {
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(groupProject, { ...added, cryptoScheme: 'group' });

    expect(res).toMatchObject({ isOK: false, message: 'common.message.cannotLoadLegacyProject' });
    expect(mockInitializeUser).not.toHaveBeenCalled();
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });

  it('暗号なしモードでは鍵に触れず、保留のメンバーだけ確定する', async () => {
    mockFlags.FUNC_ENCRYPTION = false;
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.updateProjectMemberKeys(groupProject, { ...added, cryptoScheme: 'group' });
    expect(res.isOK).toBe(true);
    expect(mockInitializeUser).not.toHaveBeenCalled();
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });
});

describe('useProjectKeys 再共有の台帳キャッシュ', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.FUNC_ENCRYPTION = true;
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    mockAddMemberKey.mockResolvedValue({ isOK: true, message: '' });
  });

  it('単体の再共有でも台帳キャッシュを消してからラップする（旧公開鍵で包み直さないため）', async () => {
    const { result } = renderHook(() => useProjectKeys());
    await result.current.reshareMemberKey(dekProject, 'member-uid');
    expect(mockClearLedgerCache).toHaveBeenCalledTimes(1);
    expect(mockClearLedgerCache.mock.invocationCallOrder[0]).toBeLessThan(
      mockAddMemberKey.mock.invocationCallOrder[0]
    );
  });
});

describe('useProjectKeys.reshareMemberKeys', () => {
  const at = new Date('2026-11-18T10:28:06Z');
  const targets = [
    { projectId: 'p1', ownerUid: 'owner-uid', uid: 'm1', keyChangedAt: at },
    { projectId: 'p2', ownerUid: 'owner-uid', uid: 'm1', keyChangedAt: at },
    { projectId: 'p3', ownerUid: 'other-owner', uid: 'm2', keyChangedAt: at },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    mockFlags.FUNC_ENCRYPTION = true;
    mockInitializeUser.mockResolvedValue({ isOK: true, message: '' });
    mockAddMemberKey.mockResolvedValue({ isOK: true, message: '' });
  });

  it('初期化とキャッシュクリアは1回だけで、全件を順に再共有し進捗を報告する', async () => {
    const { result } = renderHook(() => useProjectKeys());
    const progress: [number, number][] = [];
    const res = await result.current.reshareMemberKeys(targets, (d, t) => progress.push([d, t]), () => false);

    expect(res.isOK).toBe(true);
    expect(res.succeeded).toHaveLength(3);
    expect(res.failed).toHaveLength(0);
    expect(mockInitializeUser).toHaveBeenCalledTimes(1);
    expect(mockClearLedgerCache).toHaveBeenCalledTimes(1);
    expect(mockAddMemberKey.mock.calls).toEqual([
      ['p1', 'm1', { requireCurrentMember: true }],
      ['p2', 'm1', { requireCurrentMember: true }],
      ['p3', 'm2', { requireCurrentMember: true }],
    ]);
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('失敗した件はDEKキャッシュを捨てて1回だけ再試行し、それでも失敗なら failed に入れて続行する', async () => {
    mockAddMemberKey
      .mockResolvedValueOnce({ isOK: true, message: '' })
      .mockResolvedValueOnce({ isOK: false, message: 'x' })
      .mockResolvedValueOnce({ isOK: false, message: 'x' })
      .mockResolvedValueOnce({ isOK: true, message: '' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKeys(targets, () => undefined, () => false);

    expect(res.succeeded.map((r) => r.projectId)).toEqual(['p1', 'p3']);
    expect(res.failed.map((r) => r.projectId)).toEqual(['p2']);
    expect(mockClearProjectCryptoCache).toHaveBeenCalledTimes(1);
    expect(mockAddMemberKey).toHaveBeenCalledTimes(4);
    expect(mockAddMemberKey).toHaveBeenNthCalledWith(3, 'p2', 'm1', { requireCurrentMember: true });
  });

  it('中止されたら残りは処理しない', async () => {
    let cancelled = false;
    mockAddMemberKey.mockImplementation(async () => {
      cancelled = true;
      return { isOK: true, message: '' };
    });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKeys(targets, () => undefined, () => cancelled);

    expect(res.succeeded).toHaveLength(1);
    expect(mockAddMemberKey).toHaveBeenCalledTimes(1);
  });

  it('初期化に失敗したら何もしない', async () => {
    mockInitializeUser.mockResolvedValue({ isOK: false, message: 'init failed' });
    const { result } = renderHook(() => useProjectKeys());
    const res = await result.current.reshareMemberKeys(targets, () => undefined, () => false);

    expect(res).toEqual({ isOK: false, message: 'init failed', succeeded: [], failed: [] });
    expect(mockAddMemberKey).not.toHaveBeenCalled();
  });
});
