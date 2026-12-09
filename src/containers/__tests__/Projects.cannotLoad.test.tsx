import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { ProjectsContext } from '../../contexts/Projects';
import { AlertAsync, ConfirmAsync } from '../../components/molecules/AlertAsync';
import ProjectsContainers from '../Projects';
import { Props_Projects } from '../../routes';

// A-M5（ACCOUNT_AUDIT_2026-11）: 復号できないプロジェクトがあるときの案内（isOK:true の message）を表示する

const mockCaptured: { ctx?: React.ContextType<typeof ProjectsContext> } = {};
const mockFetchProjects = jest.fn();
const mockToggleShowArchive = jest.fn();
const mockOrder: string[] = [];
const mockResetEncryptKey = jest.fn();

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
    projects: [],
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
  }),
}));
jest.mock('../../hooks/usePermission', () => ({ usePermission: () => ({ isSettingProject: false }) }));
jest.mock('../../hooks/useAccount', () => ({ useAccount: () => ({ resetEncryptKey: mockResetEncryptKey }) }));
jest.mock('../../hooks/useProjectKeys', () => ({ useProjectKeys: () => ({ reshareMemberKeys: jest.fn() }) }));
jest.mock('../../lib/firebase/firestore', () => ({ findStaleMemberKeys: jest.fn() }));
jest.mock('../../components/organisms/ProjectsModalReshareKeys', () => ({}));

const mockAlertAsync = AlertAsync as jest.MockedFunction<typeof AlertAsync>;
const mockConfirmAsync = ConfirmAsync as jest.MockedFunction<typeof ConfirmAsync>;

const renderContainer = () => {
  const navigation = {
    navigate: jest.fn((name: string) => {
      mockOrder.push(`navigate:${name}`);
    }),
    setParams: jest.fn(),
  };
  const props = { navigation, route: { params: {} } } as unknown as Props_Projects;
  render(<ProjectsContainers {...props} />);
  return navigation;
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  jest.clearAllMocks();
  mockOrder.length = 0;
  mockConfirmAsync.mockResolvedValue(true);
  mockResetEncryptKey.mockResolvedValue({ isOK: true });
});

describe('A-M5: 読み込めないプロジェクトの案内', () => {
  it('一覧の読み込みが成功しても message があれば表示する', async () => {
    mockFetchProjects.mockResolvedValue({ isOK: true, message: 'common.message.cannotLoadProject' });
    renderContainer();
    await waitFor(() => expect(mockAlertAsync).toHaveBeenCalledWith('common.message.cannotLoadProject'));
  });

  it('鍵の誘導で画面を移る前に表示する', async () => {
    mockFetchProjects.mockResolvedValue({
      isOK: true,
      message: 'common.message.cannotLoadProject',
      keyGuidance: { accountFormState: 'restoreEncryptKey', message: 'guide' },
    });
    renderContainer();
    await waitFor(() =>
      expect(mockOrder).toEqual(['alert:common.message.cannotLoadProject', 'navigate:Account'])
    );
  });

  it('message が空なら何も出さない', async () => {
    mockFetchProjects.mockResolvedValue({ isOK: true, message: '' });
    renderContainer();
    await waitFor(() => expect(mockFetchProjects).toHaveBeenCalled());
    await act(flush);
    expect(mockAlertAsync).not.toHaveBeenCalled();
  });

  it('アーカイブ表示の切替でも表示する', async () => {
    mockFetchProjects.mockResolvedValue({ isOK: true, message: '' });
    mockToggleShowArchive.mockResolvedValue({ isOK: true, message: 'common.message.cannotLoadProject' });
    renderContainer();
    await waitFor(() => expect(mockFetchProjects).toHaveBeenCalled());
    await act(async () => {
      await mockCaptured.ctx?.toggleShowArchive();
    });
    expect(mockAlertAsync).toHaveBeenCalledWith('common.message.cannotLoadProject');
  });
});

describe('0.7.0 までの方式の鍵しか無い復帰セッション（needsNewKey）', () => {
  beforeEach(() => {
    mockFetchProjects.mockResolvedValue({ isOK: false, message: '', needsNewKey: true });
  });

  it('確認に同意したら、新しい鍵を作り始めて、PINの登録フォームへ進める', async () => {
    const navigation = renderContainer();
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalled());
    expect(mockConfirmAsync).toHaveBeenCalledWith('hooks.confirm.registerNewKeyWithoutLegacy');
    expect(mockResetEncryptKey).toHaveBeenCalledTimes(1);
    expect(navigation.navigate).toHaveBeenCalledWith('Account', {
      accountFormState: 'backupEncryptPassword',
      message: 'hooks.message.registNewKeyAfterLegacyUnreachable',
      previous: 'Projects',
    });
    expect(mockAlertAsync).not.toHaveBeenCalled();
  });

  it('確認を断ったら、鍵を作らず、案内を出して一覧に留まる', async () => {
    mockConfirmAsync.mockResolvedValue(false);
    const navigation = renderContainer();
    await waitFor(() => expect(mockAlertAsync).toHaveBeenCalledWith('hooks.message.legacyKeyUnreachable'));
    expect(mockResetEncryptKey).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('新しい鍵を作れなかったら、フォームへ進めずにエラーを出す', async () => {
    mockResetEncryptKey.mockResolvedValue({ isOK: false });
    const navigation = renderContainer();
    await waitFor(() => expect(mockAlertAsync).toHaveBeenCalledWith('hooks.message.errorInitEncrypt'));
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});

describe('鍵の登録・復元が要る復帰セッション', () => {
  it.each([
    [{ needsKeyRestore: true, restoreMessage: 'restore-msg' }, 'restoreEncryptKey', 'restore-msg'],
    [{ needsKeyRegist: true }, 'registEncryptPassword', 'hooks.message.registEncryptPassword'],
    [{ needsKeyBackup: true }, 'backupEncryptPassword', 'hooks.message.registEncryptPassword'],
  ])('%p なら確認を出さずにフォームへ進める', async (flags, accountFormState, message) => {
    mockFetchProjects.mockResolvedValue({ isOK: false, message: '', ...flags });
    const navigation = renderContainer();
    await waitFor(() =>
      expect(navigation.navigate).toHaveBeenCalledWith('Account', { accountFormState, message, previous: 'Projects' })
    );
    expect(mockConfirmAsync).not.toHaveBeenCalled();
    expect(mockResetEncryptKey).not.toHaveBeenCalled();
  });
});

describe('認証のセッションが無い復帰セッション（needsRelogin）', () => {
  beforeEach(() => {
    mockFetchProjects.mockResolvedValue({ isOK: false, message: '', needsRelogin: true });
  });

  it('ログインし直すかを尋ね、同意したらログイン画面へ送る（暗号化のエラーは出さない）', async () => {
    const navigation = renderContainer();
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalled());
    expect(mockConfirmAsync).toHaveBeenCalledWith('Home.confirm.sessionExpired', {
      true: 'Home.confirm.sessionExpiredLogin',
      false: 'Home.confirm.sessionExpiredLater',
    });
    expect(navigation.navigate).toHaveBeenCalledWith('Account', {
      accountFormState: 'loginUserAccount',
      message: 'Account.message.sessionExpired',
      previous: 'Projects',
    });
    expect(mockAlertAsync).not.toHaveBeenCalled();
  });

  it('「後で」を選んだら、一覧に留まる', async () => {
    mockConfirmAsync.mockResolvedValue(false);
    const navigation = renderContainer();
    await waitFor(() => expect(mockConfirmAsync).toHaveBeenCalled());
    await act(flush);
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(mockAlertAsync).not.toHaveBeenCalled();
  });
});
