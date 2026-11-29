import { ENABLE_KEY_LEDGER, FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { auth } from '../firebase/firebase';
import { getPublicKeyFromLedger } from '../firebase/publicKeys';
import * as e3kit from '../virgilsecurity/e3kit';
import { getKeyMigrationState, isMarkedMigrated } from './migration';

/**
 * 暗号を使える状態か（端末に現行の識別鍵があるか）を、Virgil に問い合わせずに判定する。
 * プロジェクト一覧の取得・ダウンロード・同期などの入口で、e3kit.initializeUser の代わりに呼ぶ。
 *
 * 判定の正は 公開鍵台帳(publicKeys)・KMSバックアップ・端末の新しい保管領域（getKeyMigrationState）。
 * 移行済みの利用者はここで完結するので、Virgil が遅い・止まっているときも先へ進める。
 * 戻り値の message は e3kit.initializeUser と同じ語彙（not-localkey など）にして、呼び出し側の案内を変えない。
 *
 * Virgil に頼るのは、まだ移行していない利用者と鍵リセットの途中だけ（鍵が e3kit 側にしか無いため）。
 */
export const ensureEncryptionReady = async (): Promise<{ isOK: boolean; message: string }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
  const uid = auth?.currentUser?.uid;
  if (!uid) return { isOK: false, message: 'not-signed-in' };
  if (!ENABLE_KEY_LEDGER) return legacyInitialize(uid);
  // まだ移行していない利用者のセッションは、従来どおり e3kit を初期化済み（鍵あり）なら通す
  //（入口のたびにKMSの照会とVirgilへの問い合わせをやり直さない）
  if (!(await isMarkedMigrated(uid)) && e3kit.isKeyReady()) return { isOK: true, message: '' };

  let state: Awaited<ReturnType<typeof getKeyMigrationState>>;
  try {
    state = await getKeyMigrationState(uid);
  } catch (e) {
    console.log('[ensureEncryptionReady] state check failed, falling back to e3kit', e);
    return legacyInitialize(uid);
  }
  if (state.state === 'migrated') return { isOK: true, message: '' };
  // 端末の鍵は台帳と一致している。古いのはKMSバックアップの世代だけで、案内はログイン時に出る
  if (state.state === 'needs-backup' && state.reason === 'backup-stale') return { isOK: true, message: '' };
  if (state.state === 'migrated-need-restore') return { isOK: false, message: 'not-localkey' };
  // 未移行・鍵リセットの途中・判定できない: 鍵が e3kit 側にあるので従来どおり
  return legacyInitialize(uid);
};

const legacyInitialize = async (uid: string): Promise<{ isOK: boolean; message: string }> => {
  if (e3kit.isKeyReady()) return { isOK: true, message: '' };
  const result = await e3kit.initializeUser(uid);
  return { isOK: result.isOK, message: result.message ?? '' };
};

/**
 * 相手が暗号化キーを登録済みか（メンバーに追加して鍵を配れるか）。
 * 公開鍵台帳にあれば登録済み。台帳に無い相手は、台帳の導入前に登録したまま新しいアプリを
 * 使っていない可能性があるので Virgil の Card も確かめる。Virgil に届かなければ未登録として扱う
 *（保留メンバーのまま保存でき、画面を開き直すと再判定される）。
 */
export const isRegisteredUser = async (uid: string | null): Promise<boolean> => {
  if (uid === null) return false;
  if (!FUNC_ENCRYPTION) return true;
  if (ENABLE_KEY_LEDGER) {
    try {
      if ((await getPublicKeyFromLedger(uid)) !== undefined) return true;
    } catch (e) {
      console.log('[isRegisteredUser] ledger lookup failed', e);
    }
  }
  try {
    return await e3kit.hasRegisterdUser(uid);
  } catch (e) {
    console.log('[isRegisteredUser] card lookup failed', e);
    return false;
  }
};
