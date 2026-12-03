/**
 * 起動し直したあと、プロジェクトを開かず一覧の「更新」もしないままプロジェクト設定を保存すると、
 * 暗号化（E3Kit）が未初期化のままメンバーの登録確認に入り
 * 「Cannot read property 'findUsers' of undefined」で保存できなかった（2026-11-24 Pixel 実機 3611）。
 * いまは登録確認を公開鍵台帳で行い（isRegisteredUser）、E3Kit の初期化を前提にしない。
 * 保存の前には、端末に自分の暗号化キーがあることだけを確かめる（ensureEncryptionReady。Virgil には問い合わせない）。
 */
import { renderHook, act } from '@testing-library/react-hooks';
import { useProjectEdit } from '../useProjectEdit';
import { getUidsByEmails } from '../../lib/firebase/firestore';
import { ensureEncryptionReady, isRegisteredUser } from '../../lib/crypto/readiness';
import { ConfirmAsync } from '../../components/molecules/AlertAsync';
import { ProjectType } from '../../types';

let mockState: Record<string, unknown>;

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: (selector: (state: unknown) => unknown) => selector(mockState),
  shallowEqual: jest.fn(),
}));
jest.mock('../../lib/firebase/firestore', () => ({ getUidsByEmails: jest.fn() }));
jest.mock('../../lib/crypto/readiness', () => ({ ensureEncryptionReady: jest.fn(), isRegisteredUser: jest.fn() }));
jest.mock('../../components/molecules/AlertAsync', () => ({ ConfirmAsync: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));

const mockGetUidsByEmails = getUidsByEmails as jest.MockedFunction<typeof getUidsByEmails>;
const mockIsRegisteredUser = isRegisteredUser as jest.MockedFunction<typeof isRegisteredUser>;
const mockEnsureReady = ensureEncryptionReady as jest.MockedFunction<typeof ensureEncryptionReady>;
const mockConfirmAsync = ConfirmAsync as jest.MockedFunction<typeof ConfirmAsync>;

const OWNER = { uid: 'owner', email: 'owner@example.com', verified: 'OK', role: 'OWNER' } as const;
const PENDING = { uid: null, email: 'pending@example.com', verified: 'NO_ACCOUNT', role: 'MEMBER' } as const;

const project: ProjectType = {
  id: 'p',
  name: 'P',
  members: [OWNER],
  ownerUid: 'owner',
  adminsUid: ['owner'],
  membersUid: ['owner'],
  abstract: '',
  storage: { count: 0 },
};

const projectWithPending: ProjectType = { ...project, members: [OWNER, PENDING] };

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  jest.clearAllMocks();
  mockState = {
    user: { uid: 'owner', email: 'owner@example.com', displayName: 'owner', photoURL: null },
    settings: { projectRegion: undefined, projectId: undefined },
    projects: [],
  };
  mockGetUidsByEmails.mockResolvedValue(['owner', 'new-uid']);
  mockIsRegisteredUser.mockResolvedValue(true);
  mockEnsureReady.mockResolvedValue({ isOK: true, message: '' });
  mockConfirmAsync.mockResolvedValue(true);
});

const addAndCheck = async () => {
  const { result } = renderHook(() => useProjectEdit(project, false));
  act(() => result.current.addMembers('new@example.com'));
  let checked: Awaited<ReturnType<typeof result.current.checkedProject>> | undefined;
  await act(async () => {
    checked = await result.current.checkedProject();
  });
  return checked!;
};

describe('保存前のメンバー確認', () => {
  it('自分の鍵を確かめてから、相手の登録を確かめる', async () => {
    const checked = await addAndCheck();
    expect(mockEnsureReady.mock.invocationCallOrder[0]).toBeLessThan(mockIsRegisteredUser.mock.invocationCallOrder[0]);
    expect(checked.isOK).toBe(true);
  });

  it('自分の鍵が無ければ登録確認に進まず、例外ではなくメッセージで返す', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'not-localkey' });
    const checked = await addAndCheck();
    expect(mockIsRegisteredUser).not.toHaveBeenCalled();
    expect(checked).toMatchObject({ isOK: false, message: 'hooks.message.failedInitializeEncrypt' });
  });
});

describe('画面表示時の保留メンバー再チェック', () => {
  it('自分の鍵の状態に関係なく、相手の登録を確かめて保留を解く', async () => {
    mockEnsureReady.mockResolvedValue({ isOK: false, message: 'not-localkey' });
    mockGetUidsByEmails.mockResolvedValue(['pending-uid']);
    const { result } = renderHook(() => useProjectEdit(projectWithPending, false));
    await act(flush);
    expect(mockEnsureReady).not.toHaveBeenCalled();
    const pending = result.current.targetProject.members.find((m) => m.email === PENDING.email);
    expect(pending).toMatchObject({ uid: 'pending-uid', verified: 'HOLD' });
  });

  it('相手が未登録なら保留表示のまま', async () => {
    mockIsRegisteredUser.mockResolvedValue(false);
    mockGetUidsByEmails.mockResolvedValue(['pending-uid']);
    const { result } = renderHook(() => useProjectEdit(projectWithPending, false));
    await act(flush);
    const pending = result.current.targetProject.members.find((m) => m.email === PENDING.email);
    expect(pending).toMatchObject({ uid: null, verified: 'NO_ACCOUNT' });
  });
});
