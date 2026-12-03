import { purgeLegacyLocalKeys } from '../../crypto/legacyKeyCleanup.web';

type FakeRequest = { onsuccess?: () => void; onerror?: () => void; onblocked?: () => void; error?: unknown };

describe('purgeLegacyLocalKeys（Web版）', () => {
  const deleted: string[] = [];
  const originalIndexedDB = (global as { indexedDB?: unknown }).indexedDB;

  beforeEach(() => {
    deleted.length = 0;
    (global as { indexedDB?: unknown }).indexedDB = {
      deleteDatabase: (name: string) => {
        deleted.push(name);
        const req: FakeRequest = {};
        // 接続が残っているケースを模して blocked を返しても、処理が止まらないことを確認する
        setTimeout(() => (name.startsWith('level-js-') ? req.onblocked?.() : req.onsuccess?.()), 0);
        return req;
      },
    };
  });

  afterAll(() => {
    (global as { indexedDB?: unknown }).indexedDB = originalIndexedDB;
  });

  test('以前の版（E3Kit）が残した鍵ストアとグループストアを削除する', async () => {
    await purgeLegacyLocalKeys();
    expect(deleted.sort()).toEqual(['.virgil-local-storage', 'level-js-.virgil-group-storage']);
  });

  test('削除が失敗（例外）しても止まらない', async () => {
    (global as { indexedDB?: unknown }).indexedDB = {
      deleteDatabase: () => {
        throw new Error('idb unavailable');
      },
    };
    await expect(purgeLegacyLocalKeys()).resolves.toBeUndefined();
  });

  test('IndexedDBが無い環境では何もしない', async () => {
    (global as { indexedDB?: unknown }).indexedDB = undefined;
    await expect(purgeLegacyLocalKeys()).resolves.toBeUndefined();
    expect(deleted).toEqual([]);
  });
});
