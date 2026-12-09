import { FUNC_ENCRYPTION, FUNC_IDENTITY_KEY_ESCROW } from '../../constants/AppConstants';
import { auth, functions, httpsCallable, firebaseReady } from '../firebase/firebase';
import { getSecondFactorStatus } from '../firebase/mfa';
import { extractPublicKeyB64 } from './identity';
import { loadIdentityPrivateKey, saveIdentityPrivateKey } from './keyStorage';
import { isKeyConsistentWithLedger, markMigrated } from './migration';

/**
 * 識別秘密鍵の預かり（クライアント側）。functions/src/identity-key-func.ts と対。
 * 設計は docs/SERVER_MANAGED_KEY_DESIGN.md の10章。
 *
 * 二段階認証を登録した人は、鍵を持つ端末が鍵をサーバーに預ける。新しい端末では、
 * 二段階認証を通ったログインならPINを入れずに受け取れる。PINバックアップはそのまま残り、互いの予備になる。
 *
 * サーバーは「預けたときに登録されていた要素」でのログインにしか渡さない。
 * 要素を足したり外したりしたら、鍵を持つ端末が預け直す（depositIdentityKeyIfNeeded）。
 *
 * どの関数も例外を出さない。失敗したら何もせず、利用者は今までどおりPINで開ける。
 */

const enabled = FUNC_ENCRYPTION && FUNC_IDENTITY_KEY_ESCROW;

// 預かりを確かめ終えた鍵（uid と公開鍵の組）。同じ鍵について、起動中に何度もサーバーへ聞かないため
let confirmedDeposit: string | undefined;

/** ログアウト・要素の変更のあとに呼び、次の機会に預かりを確かめ直させる */
export const forgetIdentityKeyDeposit = (): void => {
  confirmedDeposit = undefined;
};

/** 今のログインが二段階認証を通ったものか */
const hasSecondFactorSession = async (): Promise<boolean> => {
  const status = await getSecondFactorStatus();
  return status.enrolled.length > 0 && status.signedInWith !== undefined;
};

/**
 * 今のログインなら、鍵を預けたり受け取ったりできるか（二段階認証を通っているか）。
 * PINを聞く画面で、今回だけ必要な理由を添えるかどうかの判断に使う
 */
export const canUseIdentityKeyEscrow = async (): Promise<boolean> => {
  if (!enabled) return false;
  try {
    return await hasSecondFactorSession();
  } catch {
    return false;
  }
};

/**
 * 預かっている鍵を受け取り、端末に保存する。受け取れたら true。
 * 二段階認証を通っていない・預かっていない・鍵が台帳の今の鍵と違う、のどれでも false（PINでの復元へ回る）。
 */
export const restoreIdentityKeyFromEscrow = async (uid: string): Promise<boolean> => {
  if (!enabled) return false;
  try {
    if (!(await hasSecondFactorSession())) return false;
    await firebaseReady;
    const result = await httpsCallable(functions, 'getIdentityKey')();
    const { privateKey } = result.data as { privateKey?: unknown };
    if (typeof privateKey !== 'string' || privateKey === '') return false;
    // サーバーも確かめているが、端末でも台帳の公開鍵と対かを見てから採用する（取り違え・古い鍵の検知）
    if (!(await isKeyConsistentWithLedger(uid, privateKey))) {
      console.log('[restoreIdentityKeyFromEscrow] key does not match the ledger');
      return false;
    }
    await saveIdentityPrivateKey(uid, privateKey);
    await markMigrated(uid);
    confirmedDeposit = `${uid}:${await extractPublicKeyB64(privateKey)}`;
    return true;
  } catch (e) {
    // not-found（預かっていない）を含め、失敗はPINでの復元へ回すだけ
    console.log('[restoreIdentityKeyFromEscrow]', (e as { code?: string } | undefined)?.code ?? e);
    return false;
  }
};

/**
 * 端末の鍵を、まだ預けていなければ預ける。裏で呼ぶもので、結果は返さない。
 * 二段階認証を通ったログインで、端末に台帳の今の鍵があるときだけ預ける。
 * force: 要素を足した・外した直後など、確かめ済みでももう一度確かめる
 */
const deposit = async (uid: string, options: { force?: boolean }): Promise<void> => {
  try {
    const privateKey = await loadIdentityPrivateKey(uid);
    if (privateKey === undefined) return;
    const memo = `${uid}:${await extractPublicKeyB64(privateKey)}`;
    if (!options.force && confirmedDeposit === memo) return;
    if (!(await hasSecondFactorSession())) return;
    // 古い鍵（他の端末で作り直された）を預けない。サーバーも対を確かめるが、無駄な呼び出しを避ける
    if (!(await isKeyConsistentWithLedger(uid, privateKey))) return;
    await firebaseReady;
    const status = (await httpsCallable(functions, 'getIdentityKeyStatus')()).data as {
      escrowed?: boolean;
      factorsCurrent?: boolean;
    };
    if (status.escrowed !== true || status.factorsCurrent !== true) {
      await httpsCallable(functions, 'registerIdentityKey')({ privateKey });
    }
    confirmedDeposit = memo;
  } catch (e) {
    console.log('[depositIdentityKeyIfNeeded]', (e as { code?: string } | undefined)?.code ?? e);
  }
};

// 預け入れは1つずつ行う。要素を続けて登録したとき、古い要素の一覧での預け入れが後から上書きしないようにする
let depositQueue: Promise<void> = Promise.resolve();

export const depositIdentityKeyIfNeeded = (uid: string, options: { force?: boolean } = {}): Promise<void> => {
  if (!enabled) return Promise.resolve();
  depositQueue = depositQueue.then(() => deposit(uid, options));
  return depositQueue;
};

/** ログイン中の利用者について depositIdentityKeyIfNeeded を呼ぶ（二段階認証の登録・解除の直後に使う） */
export const depositCurrentUserIdentityKey = (options: { force?: boolean } = {}): Promise<void> => {
  const uid = auth?.currentUser?.uid;
  return uid === undefined ? Promise.resolve() : depositIdentityKeyIfNeeded(uid, options);
};
