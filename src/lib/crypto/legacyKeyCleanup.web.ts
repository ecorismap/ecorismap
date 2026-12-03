import { FUNC_ENCRYPTION } from '../../constants/AppConstants';

// 以前の版（E3Kit）の保存先。グループ側は level-js が 'level-js-' を前置していた
const LEGACY_IDB_NAMES = ['.virgil-local-storage', 'level-js-.virgil-group-storage'];

const deleteIndexedDb = (name: string) =>
  new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => {
        console.log('[purgeLegacyLocalKeys] delete error', name, req.error);
        resolve();
      };
      // 他のタブなどの接続が残っていると blocked になる。削除は接続が閉じた時点で実行されるので、
      // ここでは待たずに続ける（ログアウトの処理を止めない）
      req.onblocked = () => {
        console.log('[purgeLegacyLocalKeys] delete blocked', name);
        resolve();
      };
    } catch (e) {
      console.log('[purgeLegacyLocalKeys] delete exception', name, e);
      resolve();
    }
  });

/**
 * 以前の版（E3Kit）がブラウザに残した鍵の掃除（Web版）。詳細は legacyKeyCleanup.ts を参照。
 */
export const purgeLegacyLocalKeys = async (): Promise<void> => {
  if (!FUNC_ENCRYPTION) return;
  if (typeof indexedDB === 'undefined') return;
  await Promise.all(LEGACY_IDB_NAMES.map(deleteIndexedDb));
};
