import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { ProjectsContext } from '../../contexts/Projects';
import { findStaleMemberKeys } from '../../lib/firebase/firestore';
import { isReshareLikelyNeeded, markReshareChecked } from '../../lib/crypto/reshareNotice';
import ProjectsContainers from '../Projects';
import { Props_Projects } from '../../routes';

// 再共有ボタンは、メンバーの誰かが鍵を作り直していそうなときだけ出す（常に出すと目立ちすぎる）

const mockCaptured: { ctx?: React.ContextType<typeof ProjectsContext> } = {};
const mockFetchProjects = jest.fn();
const mockToggleShowArchive = jest.fn();
const mockOrder: string[] = [];
const mockProjects = [
  {
    id: 'open',
    name: 'Open',
    ownerUid: 'u1',
    adminsUid: ['u1'],
    membersUid: ['u1', 'm1'],
    cryptoScheme: 'dek',
    members: [{ uid: 'm1', email: 'm1@example.com' }],
  },
];
const mockReshare = jest.fn();

jest.mock('../../components/pages/Projects', () => {
  const { useContext: useCtx } = jest.requireActual('react');
  const { ProjectsContext: Ctx } = jest.requireActual('../../contexts/Projects');
  return function MockProjects() {
    mockCaptured.ctx = useCtx(Ctx);
    return null;
  };
});
jest.mock('../../components/molecules/AlertAsync', () => ({
  AlertAsync: jest.fn(async (message: string) => {
    mockOrder.push(`alert:${message}`);
  }),
  ConfirmAsync: jest.fn(async () => true),
}));
jest.mock('../../components/atoms/Alert', () => ({ Alert: { alert: jest.fn() } }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../../hooks/useProjects', () => ({
  useProjects: () => ({
    user: { uid: 'u1', email: 'u1@example.com', displayName: 'u1', photoURL: null },
    isLoading: false,
    projects: mockProjects,
    favoriteProjectIds: [],
    showOnlyFavorites: false,
    isShowArchive: false,
    sortField: 'name',
    sortOrder: 'asc',
    changeProjectSort: jest.fn(),
    fetchProjects: mockFetchProjects,
    generateProject: jest.fn(),
    toggleFavorite: jest.fn(),
    toggleShowOnlyFavorites: jest.fn(),
    toggleShowArchive: mockToggleShowArchive,
    archiveProject: jest.fn(),
    unarchiveProject: jest.fn(),
    dekMigratableProjects: [],
    migrateProjectsToDEK: jest.fn(),
  }),
}));
jest.mock('../../hooks/usePermission', () => ({ usePermission: () => ({ isSettingProject: false }) }));
jest.mock('../../hooks/useAccount', () => ({
  useAccount: () => ({ restoreEncryptKey: jest.fn(), cleanupEncryptKey: jest.fn() }),
}));
jest.mock('../../hooks/useE3kitGroup', () => ({ useE3kitGroup: () => ({ reshareMemberKeys: mockReshare }) }));
jest.mock('../../lib/firebase/firestore', () => ({ findStaleMemberKeys: jest.fn(), getAllProjects: jest.fn() }));
jest.mock('../../components/organisms/ProjectsModalReshareKeys', () => ({}));

jest.mock('../../lib/crypto/reshareNotice', () => ({
  ...jest.requireActual('../../lib/crypto/reshareNotice'),
  isReshareLikelyNeeded: jest.fn(),
  markReshareChecked: jest.fn(),
}));
jest.mock('../../lib/firebase/publicKeys', () => ({ fetchPublicKeyFromLedger: jest.fn() }));

const mockFindStale = findStaleMemberKeys as jest.MockedFunction<typeof findStaleMemberKeys>;
const mockLikely = isReshareLikelyNeeded as jest.MockedFunction<typeof isReshareLikelyNeeded>;

const stale = (projectId: string, uid: string) => ({
  projectId,
  ownerUid: 'u1',
  uid,
  keyChangedAt: new Date('2026-11-29T10:10:52'),
});

const open = async () => {
  const props = { navigation: { navigate: jest.fn(), setParams: jest.fn() }, route: { params: {} } };
  render(<ProjectsContainers {...(props as unknown as Props_Projects)} />);
  await waitFor(() => expect(mockLikely).toHaveBeenCalled());
  await act(async () => undefined);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCaptured.ctx = undefined;
});

describe('再共有ボタンを出すかどうか', () => {
  it('管理しているプロジェクトのメンバーだけを渡して確かめ、要りそうなら出す', async () => {
    mockLikely.mockResolvedValue(true);
    await open();
    expect(mockLikely).toHaveBeenCalledWith(['m1'], 'u1');
    expect(mockCaptured.ctx?.isReshareNeeded).toBe(true);
  });

  it('要りそうになければ出さない', async () => {
    mockLikely.mockResolvedValue(false);
    await open();
    expect(mockCaptured.ctx?.isReshareNeeded).toBe(false);
  });

  it('押して「要る人はいない」と分かったら、確認済みを記録して引っ込める', async () => {
    mockLikely.mockResolvedValue(true);
    mockFindStale.mockResolvedValue([]);
    await open();
    await act(async () => {
      await mockCaptured.ctx?.pressCheckStaleKeys();
    });
    expect(markReshareChecked).toHaveBeenCalledWith('u1', expect.any(Number));
    expect(mockCaptured.ctx?.isReshareNeeded).toBe(false);
  });

  it('見つかった全員へ配り終えたら、確認済みを記録して引っ込める', async () => {
    mockLikely.mockResolvedValue(true);
    mockFindStale.mockResolvedValue([stale('open', 'm1')]);
    mockReshare.mockResolvedValue({ isOK: true, message: '', succeeded: [stale('open', 'm1')], failed: [] });
    await open();
    await act(async () => {
      await mockCaptured.ctx?.pressCheckStaleKeys();
    });
    await act(async () => {
      await mockCaptured.ctx?.pressReshareKeysOK(['m1']);
    });
    expect(markReshareChecked).toHaveBeenCalledTimes(1);
    expect(mockCaptured.ctx?.isReshareNeeded).toBe(false);
  });

  it('一部が失敗したら、記録せずに出したままにする', async () => {
    mockLikely.mockResolvedValue(true);
    mockFindStale.mockResolvedValue([stale('open', 'm1')]);
    mockReshare.mockResolvedValue({ isOK: true, message: '', succeeded: [], failed: [stale('open', 'm1')] });
    await open();
    await act(async () => {
      await mockCaptured.ctx?.pressCheckStaleKeys();
    });
    await act(async () => {
      await mockCaptured.ctx?.pressReshareKeysOK(['m1']);
    });
    expect(markReshareChecked).not.toHaveBeenCalled();
    expect(mockCaptured.ctx?.isReshareNeeded).toBe(true);
  });
});
