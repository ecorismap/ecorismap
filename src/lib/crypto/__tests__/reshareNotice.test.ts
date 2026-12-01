// 「暗号化キーの再共有」ボタンを出すかどうかの軽い判定
const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  },
}));
jest.mock('../../firebase/publicKeys', () => ({ fetchPublicKeyFromLedger: jest.fn() }));

import { fetchPublicKeyFromLedger } from '../../firebase/publicKeys';
import { getReshareCheckedAt, isReshareLikelyNeeded, managedMemberUids, markReshareChecked } from '../reshareNotice';

const mockFetch = fetchPublicKeyFromLedger as jest.Mock;
const ledger = (keyVersion: number, iso: string) => ({
  publicKey: 'PUB',
  keyVersion,
  createdAt: { seconds: Math.floor(Date.parse(iso) / 1000), nanoseconds: 0 },
});
const CHECKED = Date.parse('2026-12-01T00:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
});

describe('managedMemberUids', () => {
  it('自分がオーナーか管理者の新方式プロジェクトのメンバーだけを、自分を除き重複なく返す', () => {
    const projects = [
      { ownerUid: 'me', adminsUid: ['me'], membersUid: ['me', 'a', 'b'], cryptoScheme: 'dek' as const },
      { ownerUid: 'x', adminsUid: ['x', 'me'], membersUid: ['x', 'me', 'b', 'c'], cryptoScheme: 'dek' as const },
      // 一般メンバーのプロジェクト・旧方式のプロジェクトは数えない
      { ownerUid: 'x', adminsUid: ['x'], membersUid: ['x', 'me', 'd'], cryptoScheme: 'dek' as const },
      { ownerUid: 'me', adminsUid: ['me'], membersUid: ['me', 'e'], cryptoScheme: undefined },
    ];
    expect(managedMemberUids(projects, 'me')).toEqual(['a', 'b', 'c', 'x']);
  });
});

describe('isReshareLikelyNeeded', () => {
  it('管理しているメンバーがいなければ、台帳を読まずに false', async () => {
    expect(await isReshareLikelyNeeded([], 'me')).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('この端末でまだ確認していなければ、台帳を読まずに true（出す側に倒す）', async () => {
    expect(await isReshareLikelyNeeded(['a'], 'me')).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('確認のあとに鍵を作り直した人がいれば true', async () => {
    await markReshareChecked('me', CHECKED);
    mockFetch.mockImplementation(async (uid: string) =>
      uid === 'b' ? ledger(2, '2026-12-01T03:00:00Z') : ledger(1, '2022-04-22T00:00:00Z')
    );
    expect(await isReshareLikelyNeeded(['a', 'b'], 'me')).toBe(true);
  });

  it('確認より前の作り直しだけなら false', async () => {
    await markReshareChecked('me', CHECKED);
    mockFetch.mockResolvedValue(ledger(2, '2026-11-29T01:10:52Z'));
    expect(await isReshareLikelyNeeded(['a', 'b'], 'me')).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('確認のあとに新しく登録しただけの人（世代1）は数えない', async () => {
    await markReshareChecked('me', CHECKED);
    mockFetch.mockResolvedValue(ledger(1, '2026-12-01T03:00:00Z'));
    expect(await isReshareLikelyNeeded(['a'], 'me')).toBe(false);
  });

  it('台帳に無い人は数えない', async () => {
    await markReshareChecked('me', CHECKED);
    mockFetch.mockResolvedValue(undefined);
    expect(await isReshareLikelyNeeded(['a'], 'me')).toBe(false);
  });

  it('台帳を読めなければ true（出す側に倒す）', async () => {
    await markReshareChecked('me', CHECKED);
    mockFetch.mockRejectedValue(new Error('offline'));
    expect(await isReshareLikelyNeeded(['a'], 'me')).toBe(true);
  });
});

describe('markReshareChecked', () => {
  it('端末の時計のずれを見込んで、確認した時刻を5分前へずらして記録する', async () => {
    await markReshareChecked('me', CHECKED);
    expect(await getReshareCheckedAt('me')).toBe(CHECKED - 5 * 60 * 1000);
    // 確認の直前（ずらした幅の内側）に作り直した人は、見落とさずに拾う
    mockFetch.mockResolvedValue(ledger(2, '2026-11-30T23:58:00Z'));
    expect(await isReshareLikelyNeeded(['a'], 'me')).toBe(true);
  });

  it('アカウントごとに別々に記録する', async () => {
    await markReshareChecked('me', CHECKED);
    expect(await getReshareCheckedAt('other')).toBeUndefined();
  });
});
