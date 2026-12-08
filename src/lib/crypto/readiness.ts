import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { auth } from '../firebase/firebase';
import { getPublicKeyFromLedger } from '../firebase/publicKeys';
import { depositIdentityKeyIfNeeded, restoreIdentityKeyFromEscrow } from './escrow';
import { getKeyMigrationState, hasPendingNewKey } from './migration';

/**
 * 暗号を使える状態か（端末に現行の識別鍵があるか）を判定する。
 * プロジェクト一覧の取得・ダウンロード・同期などの入口で呼ぶ。
 *
 * 判定の正は 公開鍵台帳(publicKeys)・KMSバックアップ・端末の保管領域（getKeyMigrationState）。
 * 外部のサービスとは通信しない。
 *
 * 失敗時の message:
 *  - not-localkey   端末に鍵が無い（暗号化パスワードで復元する）
 *  - not-backup     端末で作った新しい鍵のバックアップが途中（登録をやり直す）
 *  - not-registered 暗号化キーが未登録
 *  - needs-new-key  0.7.0 までの方式の鍵しか無い。この版では取り出せないので、鍵を作り直す
 *  - error          判定できなかった（通信できないなど）
 */
export const ensureEncryptionReady = async (): Promise<{ isOK: boolean; message: string }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
  const uid = auth?.currentUser?.uid;
  if (!uid) return { isOK: false, message: 'not-signed-in' };

  let state: Awaited<ReturnType<typeof getKeyMigrationState>>;
  try {
    state = await getKeyMigrationState(uid);
  } catch (e) {
    console.log('[ensureEncryptionReady] state check failed', e);
    return { isOK: false, message: 'error' };
  }
  // この端末に鍵が無い: 二段階認証を通ったログインなら、預かっている鍵を受け取って続ける（PINを聞かない）
  if (state.state === 'migrated-need-restore' && (await restoreIdentityKeyFromEscrow(uid))) {
    try {
      state = await getKeyMigrationState(uid);
    } catch (e) {
      console.log('[ensureEncryptionReady] state check failed', e);
      return { isOK: false, message: 'error' };
    }
  }
  if (state.state === 'migrated') {
    // 二段階認証を登録した人の鍵を、まだなら預ける（裏で。失敗しても進める）
    void depositIdentityKeyIfNeeded(uid);
    return { isOK: true, message: '' };
  }
  // 端末の鍵は台帳と一致している。古いのはKMSバックアップの世代だけで、案内はログイン時に出る
  if (state.state === 'needs-backup' && state.reason === 'backup-stale') return { isOK: true, message: '' };
  if (state.state === 'migrated-need-restore') return { isOK: false, message: 'not-localkey' };
  if (state.state === 'not-registered') return { isOK: false, message: 'not-registered' };
  // 端末内で作った新しい鍵のバックアップが途中（新規登録・鍵リセットの中断）。鍵はまだ台帳に載っておらず、
  // このまま進んでも何も復号できないので、バックアップのやり直しへ案内する
  if (state.state === 'needs-backup' && (await hasPendingNewKey(uid))) return { isOK: false, message: 'not-backup' };
  if (state.state === 'error') return { isOK: false, message: 'error' };
  // 未移行（台帳に公開鍵はあるがKMSバックアップが無い）・以前の版で始めた鍵リセットの途中
  return { isOK: false, message: 'needs-new-key' };
};

/**
 * 相手が暗号化キーを登録済みか（メンバーに追加して鍵を配れるか）。公開鍵台帳にあれば登録済み。
 * 台帳を読めなかったときは未登録として扱う（保留メンバーのまま保存でき、画面を開き直すと再判定される）。
 */
export const isRegisteredUser = async (uid: string | null): Promise<boolean> => {
  if (uid === null) return false;
  if (!FUNC_ENCRYPTION) return true;
  try {
    return (await getPublicKeyFromLedger(uid)) !== undefined;
  } catch (e) {
    console.log('[isRegisteredUser] ledger lookup failed', e);
    return false;
  }
};
