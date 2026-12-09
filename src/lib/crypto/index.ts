import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { authEncryptWithKeys, authDecryptWithKeys } from './identity';
import { loadIdentityPrivateKey } from './keyStorage';
import {
  clearPublicKeyLedgerCache,
  fetchPublicKeyHistoryFromLedger,
  getPublicKeyFromLedger,
} from '../firebase/publicKeys';
import { auth } from '../firebase/firebase';
import { perfTime } from '../../utils/perfLog';

/**
 * DEKラップ/アンラップの窓口。
 *
 * 公開鍵は Firestore の公開鍵台帳(publicKeys/{uid})から、自分の秘密鍵は端末の保管領域から取る。
 * 外部のサービスとは通信しない。
 *
 * ラップ形式は 0.7.0 までの E3Kit の authEncrypt と完全互換（identity.ts 参照）なので、
 * 以前の版が作ったラップもそのまま開封できる。
 */

export { clearPublicKeyLedgerCache };

/** 相手の公開鍵が台帳に無い（未登録・退会済み）。名前は呼び出し側（firestore.wrapDEKForMembers）が見分けに使う */
class UsersNotFoundError extends Error {
  constructor(uid: string) {
    super(`public key not found in ledger: ${uid}`);
    this.name = 'UsersNotFoundError';
  }
}

// 端末の保管領域からの読み出しは1回100ミリ秒ほどかかる（Androidの実測）。一覧の取得では
// プロジェクトの数だけ開封が同時に走るので、読み出し中の呼び出しは同じ読み出しの結果を待つ。
// 読み終えたら捨てる（鍵をメモリに残さない。次の呼び出しは保管領域から読み直す）
let inflightMyPrivateKey: { uid: string; promise: Promise<string | undefined> } | undefined;
const loadMyPrivateKey = (uid: string): Promise<string | undefined> => {
  if (inflightMyPrivateKey?.uid === uid) return inflightMyPrivateKey.promise;
  const promise = loadIdentityPrivateKey(uid);
  const entry = { uid, promise };
  inflightMyPrivateKey = entry;
  const release = () => {
    if (inflightMyPrivateKey === entry) inflightMyPrivateKey = undefined;
  };
  promise.then(release, release);
  return promise;
};

/**
 * DEK秘密鍵を指定メンバーの公開鍵でラップする。
 * @returns ラップ済み文字列（base64）。失敗時は throw（呼び出し元の catch で処理）。
 */
export const wrapDEKForMember = async (dekPrivateKeyB64: string, memberUid: string): Promise<string> => {
  // 暗号なしモードでは包まない
  if (!FUNC_ENCRYPTION) return dekPrivateKeyB64;
  const myUid = auth?.currentUser?.uid;
  if (!myUid) throw new Error('not signed in');
  const [myPrivateKey, recipient] = await Promise.all([
    loadIdentityPrivateKey(myUid),
    getPublicKeyFromLedger(memberUid),
  ]);
  if (myPrivateKey === undefined) throw new Error('identity key not found on this device');
  if (recipient === undefined) throw new UsersNotFoundError(memberUid);
  return authEncryptWithKeys(dekPrivateKeyB64, myPrivateKey, recipient.publicKey);
};

/**
 * 自分宛てにラップされた DEK 秘密鍵を開封する。
 * ラッパーが鍵を作り直していた場合は、台帳の旧世代(history)で署名検証をやり直す。
 * @returns DEK 秘密鍵（base64）。開封できない場合は undefined。
 */
export const unwrapDEK = async (
  wrapped: string,
  wrapperUid: string,
  // 以前の版との引数の互換のために残している（台帳は世代を自分でたどるので使わない）
  _encryptedAt?: Date
): Promise<string | undefined> => {
  if (!FUNC_ENCRYPTION) return wrapped;
  try {
    const myUid = auth?.currentUser?.uid;
    if (!myUid) return undefined;
    const [myPrivateKey, wrapper] = await Promise.all([
      perfTime('unwrap: loadIdentityPrivateKey (keychain)', () => loadMyPrivateKey(myUid)),
      perfTime('unwrap: getPublicKeyFromLedger', () => getPublicKeyFromLedger(wrapperUid)),
    ]);
    if (myPrivateKey === undefined || wrapper === undefined) return undefined;
    try {
      return await perfTime('unwrap: authDecryptWithKeys', () =>
        authDecryptWithKeys(wrapped, myPrivateKey, [wrapper.publicKey])
      );
    } catch (e) {
      // 現行鍵で署名検証に失敗: 作り直す前のラップの可能性があるため旧世代でやり直す
      const historyResult = await fetchPublicKeyHistoryFromLedger(wrapperUid);
      if (historyResult.isOK && historyResult.history.length > 0) {
        try {
          return await authDecryptWithKeys(wrapped, myPrivateKey, historyResult.history);
        } catch (retryError) {
          console.log('[unwrapDEK] history retry failed', retryError);
        }
      }
      // 自分の鍵とラッパーの公開鍵がそろっていて開けない＝このラップは自分の今の鍵宛てではない
      //（鍵を作り直したあとの再共有待ちなど）
      return undefined;
    }
  } catch (e) {
    console.log('[unwrapDEK] error', e);
    return undefined;
  }
};
