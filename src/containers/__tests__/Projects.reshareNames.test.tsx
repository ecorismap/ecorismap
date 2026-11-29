import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { ProjectsContext } from '../../contexts/Projects';
import { findStaleMemberKeys, getAllProjects } from '../../lib/firebase/firestore';
import ProjectsContainers from '../Projects';
import { Props_Projects } from '../../routes';

// 一括再共有の候補は、一覧に出していない（アーカイブ済みの）プロジェクトのメンバーでも、誰のことか分かる表示にする

const mockCaptured: { ctx?: React.ContextType<typeof ProjectsContext> } = {};
const mockFetchProjects = jest.fn();
const mockToggleShowArchive = jest.fn();
const mockOrder: string[] = [];
const mockProjects = [{ id: 'open', name: 'Open', members: [{ uid: 'm1', email: 'm1@example.com' }] }];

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
jest.mock('../../hooks/useE3kitGroup', () => ({ useE3kitGroup: () => ({ reshareMemberKeys: jest.fn() }) }));
jest.mock('../../lib/firebase/firestore', () => ({ findStaleMemberKeys: jest.fn(), getAllProjects: jest.fn() }));
jest.mock('../../components/organisms/ProjectsModalReshareKeys', () => ({}));

const mockFindStale = findStaleMemberKeys as jest.MockedFunction<typeof findStaleMemberKeys>;
const mockGetAllProjects = getAllProjects as jest.MockedFunction<typeof getAllProjects>;

const stale = (projectId: string, uid: string) => ({
  projectId,
  ownerUid: 'u1',
  uid,
  keyChangedAt: new Date('2026-11-29T10:10:52'),
});

const check = async () => {
  const props = { navigation: { navigate: jest.fn(), setParams: jest.fn() }, route: { params: {} } };
  render(<ProjectsContainers {...(props as unknown as Props_Projects)} />);
  await waitFor(() => expect(mockCaptured.ctx).toBeDefined());
  await act(async () => {
    await mockCaptured.ctx?.pressCheckStaleKeys();
  });
  return mockCaptured.ctx?.reshareCandidates;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCaptured.ctx = undefined;
});

describe('一括再共有の候補の表示名', () => {
  it('一覧にあるプロジェクトのメンバーは、取り直さずにメールアドレスで出す', async () => {
    mockFindStale.mockResolvedValue([stale('open', 'm1')]);
    const candidates = await check();
    expect(mockGetAllProjects).not.toHaveBeenCalled();
    expect(candidates).toEqual([expect.objectContaining({ uid: 'm1', label: 'm1@example.com' })]);
  });

  it('アーカイブ済みで一覧に無いプロジェクトのメンバーは、取り直してメールアドレスで出す', async () => {
    mockFindStale.mockResolvedValue([stale('archived', 'm2')]);
    mockGetAllProjects.mockResolvedValue({
      isOK: true,
      message: '',
      projects: [{ id: 'archived', name: 'Archived', members: [{ uid: 'm2', email: 'm2@example.com' }] }],
    } as unknown as Awaited<ReturnType<typeof getAllProjects>>);
    const candidates = await check();
    expect(mockGetAllProjects).toHaveBeenCalledWith('u1', false, true);
    expect(candidates).toEqual([expect.objectContaining({ uid: 'm2', label: 'm2@example.com' })]);
  });

  it('取り直しに失敗しても候補は出す（表示はuidのまま）', async () => {
    mockFindStale.mockResolvedValue([stale('archived', 'm2')]);
    mockGetAllProjects.mockRejectedValue(new Error('offline'));
    const candidates = await check();
    expect(candidates).toEqual([expect.objectContaining({ uid: 'm2', label: 'm2' })]);
  });
});
