/**
 * 「暗号方式の移行」の対象: 自分がオーナーか管理者の、旧グループ方式のプロジェクト。
 * オーナー限定だと、オーナーが動かないプロジェクトが旧方式のまま残るため、管理者にも出す。
 */
import { renderHook } from '@testing-library/react-hooks';
import { useProjects } from '../useProjects';

const mockDispatch = jest.fn();
const mockUser = { uid: 'user-uid', email: 'user@example.com', displayName: 'user', photoURL: null };
const mockState = {
  user: mockUser,
  projects: [
    { id: 'own', name: 'Own', cryptoScheme: 'group', ownerUid: 'user-uid', adminsUid: ['user-uid'] },
    { id: 'admin', name: 'Admin', cryptoScheme: 'group', ownerUid: 'other', adminsUid: ['other', 'user-uid'] },
    { id: 'member', name: 'Member', cryptoScheme: 'group', ownerUid: 'other', adminsUid: ['other'] },
    { id: 'dek', name: 'Dek', cryptoScheme: 'dek', ownerUid: 'user-uid', adminsUid: ['user-uid'] },
  ],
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
jest.mock('../../lib/firebase/firestore', () => ({ getAllProjects: jest.fn() }));
jest.mock('../../lib/crypto/readiness', () => ({ ensureEncryptionReady: jest.fn() }));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../../constants/AppConstants', () => ({
  FUNC_ENCRYPTION: true,
  ENABLE_DEK_MIGRATION: true,
  ENABLE_KEY_LEDGER: false,
}));

jest.mock('../../utils/Account', () => ({ isLoggedIn: () => true }));

describe('dekMigratableProjects', () => {
  it('オーナーのものと管理者のものを対象にし、一般メンバーのものと移行済みは外す', () => {
    const { result } = renderHook(() => useProjects());
    expect(result.current.dekMigratableProjects.map((p) => p.id)).toEqual(['own', 'admin']);
  });
});
