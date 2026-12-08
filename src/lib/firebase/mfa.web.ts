// 二段階認証（SMS・TOTP）の試作。Web版のみ。設計は docs/SERVER_MANAGED_KEY_DESIGN.md の5章。
// TOTPはAuthエミュレータが未対応なので、実際のプロジェクトにつないだときだけ動く。
import {
  Auth,
  getMultiFactorResolver,
  multiFactor,
  MultiFactorError,
  MultiFactorInfo,
  MultiFactorResolver,
  PhoneAuthProvider,
  PhoneMultiFactorGenerator,
  PhoneMultiFactorInfo,
  RecaptchaVerifier,
  TotpMultiFactorGenerator,
  TotpSecret,
  User,
} from 'firebase/auth';
import { auth as sharedAuth } from './firebase';

// 型チェックは './firebase' をネイティブ版（firebase.ts）で解決するため、Web SDKの型へ読み替える。
// 実行時にWebで読まれるのは firebase.web.ts で、中身は firebase/auth の Auth
const webAuth = (): Auth => sharedAuth as unknown as Auth;

export const MFA_REQUIRED = 'auth/multi-factor-auth-required';
export const MFA_UNSUPPORTED_FACTOR = 'mfa/unsupported-factor';
export const MFA_NO_PENDING = 'mfa/no-pending';

export type SecondFactorKind = 'sms' | 'totp' | 'unknown';
/** id は登録ごとの識別子（登録を外すときに使う） */
export type SecondFactorInfo = { id: string; kind: SecondFactorKind; label: string };

// パスワードが通ったあとの「二段階目待ち」。signInWithEmail が失敗時に預け、続きの関数が使う
let pendingResolver: MultiFactorResolver | undefined;
let pendingSignInKind: SecondFactorKind | undefined;
let pendingSignInVerificationId: string | undefined;
let pendingEnrollVerificationId: string | undefined;
let pendingTotpSecret: TotpSecret | undefined;

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};

const toInfo = (info: MultiFactorInfo): SecondFactorInfo => {
  if (info.factorId === PhoneMultiFactorGenerator.FACTOR_ID) {
    return { id: info.uid, kind: 'sms', label: (info as PhoneMultiFactorInfo).phoneNumber };
  }
  if (info.factorId === TotpMultiFactorGenerator.FACTOR_ID) return { id: info.uid, kind: 'totp', label: info.displayName ?? '' };
  return { id: info.uid, kind: 'unknown', label: info.displayName ?? '' };
};

// SMS送信の前に要るreCAPTCHA。画面に出さない型を、その都度つくって捨てる。
// エミュレータではSDKが偽物に差し替える。本番での動作は未確認
const withRecaptcha = async <T>(fn: (verifier: RecaptchaVerifier) => Promise<T>): Promise<T> => {
  const container = document.createElement('div');
  container.style.display = 'none';
  document.body.appendChild(container);
  const verifier = new RecaptchaVerifier(webAuth(), container, { size: 'invisible' });
  try {
    return await fn(verifier);
  } finally {
    verifier.clear();
    container.remove();
  }
};

/** signInWithEmail が受けたエラーを預ける。二段階認証の要求でなければ何もしない */
export const rememberMultiFactorError = (error: unknown): void => {
  if (errorCode(error) !== MFA_REQUIRED) return;
  pendingResolver = getMultiFactorResolver(webAuth(), error as MultiFactorError);
  pendingSignInKind = undefined;
  pendingSignInVerificationId = undefined;
};

export const cancelSecondFactorSignIn = (): void => {
  pendingResolver = undefined;
  pendingSignInKind = undefined;
  pendingSignInVerificationId = undefined;
};

const factorIdOf = (kind: SecondFactorKind): string | undefined =>
  kind === 'sms' ? PhoneMultiFactorGenerator.FACTOR_ID : kind === 'totp' ? TotpMultiFactorGenerator.FACTOR_ID : undefined;

/** 二段階目待ちの利用者が登録している要素（ログインでどれを使うかを選ばせるため） */
export const getPendingSecondFactors = (): SecondFactorInfo[] => (pendingResolver?.hints ?? []).map(toInfo);

/** 二段階目を始める。SMSは確認コードを送る。TOTPは送るものがないので、使う要素を覚えるだけ */
export const startSecondFactorSignIn = async (
  kind: SecondFactorKind
): Promise<{
  isOK: boolean;
  message: string;
  factor: SecondFactorInfo | undefined;
}> => {
  const resolver = pendingResolver;
  if (resolver === undefined) return { isOK: false, message: MFA_NO_PENDING, factor: undefined };
  const hint = resolver.hints.find((h) => h.factorId === factorIdOf(kind));
  if (hint === undefined) return { isOK: false, message: MFA_UNSUPPORTED_FACTOR, factor: undefined };
  if (kind === 'totp') {
    pendingSignInKind = 'totp';
    return { isOK: true, message: '', factor: toInfo(hint) };
  }
  try {
    pendingSignInVerificationId = await withRecaptcha((verifier) =>
      new PhoneAuthProvider(webAuth()).verifyPhoneNumber({ multiFactorHint: hint, session: resolver.session }, verifier)
    );
    pendingSignInKind = 'sms';
    return { isOK: true, message: '', factor: toInfo(hint) };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error), factor: undefined };
  }
};

/** 確認コードで二段階目を終え、ログインを完了する */
export const finishSecondFactorSignIn = async (
  code: string
): Promise<{ isOK: boolean; message: string; authUser: User | undefined }> => {
  const resolver = pendingResolver;
  if (resolver === undefined || pendingSignInKind === undefined) {
    return { isOK: false, message: MFA_NO_PENDING, authUser: undefined };
  }
  try {
    let assertion;
    if (pendingSignInKind === 'totp') {
      const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
      if (hint === undefined) return { isOK: false, message: MFA_NO_PENDING, authUser: undefined };
      assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code);
    } else {
      if (pendingSignInVerificationId === undefined) return { isOK: false, message: MFA_NO_PENDING, authUser: undefined };
      assertion = PhoneMultiFactorGenerator.assertion(PhoneAuthProvider.credential(pendingSignInVerificationId, code));
    }
    const result = await resolver.resolveSignIn(assertion);
    cancelSecondFactorSignIn();
    return { isOK: true, message: '', authUser: result.user };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error), authUser: undefined };
  }
};

let refreshing: Promise<void> | undefined;

/**
 * 登録の一覧をサーバーから読み直す。ブラウザが覚えている一覧は、ほかの端末で登録や解除をしても変わらず、
 * 古い一覧のまま外そうとすると、もう無い登録を指してしまう。
 * ボタンを押してから読むと待たせるので、設定画面を開いたときに先に呼んでおく
 */
export const refreshSecondFactors = (): void => {
  const user = webAuth().currentUser;
  if (user === null || refreshing !== undefined) return;
  refreshing = user
    .reload()
    // 圏外などで読み直せないときは、覚えている一覧で続ける
    .catch((error) => console.log(error))
    .finally(() => {
      refreshing = undefined;
    });
};

/** 登録済みの要素と、今のログインが二段階認証を通ったものかを返す */
export const getSecondFactorStatus = async (): Promise<{
  enrolled: SecondFactorInfo[];
  signedInWith: string | undefined;
}> => {
  // 読み直しの途中なら終わるのを待つ（終わっていれば待たない）
  await refreshing;
  const user = webAuth().currentUser;
  if (user === null) return { enrolled: [], signedInWith: undefined };
  const token = await user.getIdTokenResult();
  return {
    enrolled: multiFactor(user).enrolledFactors.map(toInfo),
    signedInWith: token.signInSecondFactor ?? undefined,
  };
};

/** SMSの登録を始める（確認コードを送る）。phoneNumber は +81… の形 */
export const startSmsEnrollment = async (phoneNumber: string): Promise<{ isOK: boolean; message: string }> => {
  const user = webAuth().currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user' };
  try {
    const session = await multiFactor(user).getSession();
    pendingEnrollVerificationId = await withRecaptcha((verifier) =>
      new PhoneAuthProvider(webAuth()).verifyPhoneNumber({ phoneNumber, session }, verifier)
    );
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error) };
  }
};

/** 確認コードでSMSの登録を終える */
export const finishSmsEnrollment = async (code: string): Promise<{ isOK: boolean; message: string }> => {
  const user = webAuth().currentUser;
  if (user === null || pendingEnrollVerificationId === undefined) return { isOK: false, message: MFA_NO_PENDING };
  try {
    const credential = PhoneAuthProvider.credential(pendingEnrollVerificationId, code);
    await multiFactor(user).enroll(PhoneMultiFactorGenerator.assertion(credential), 'SMS');
    pendingEnrollVerificationId = undefined;
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error) };
  }
};

/**
 * TOTPの登録を始める。認証アプリに読ませるQRコードの中身（otpauth://…）と、手で入れるための秘密の文字列を返す。
 * 秘密の文字列は画面に見せるだけで、保存しない
 */
export const startTotpEnrollment = async (): Promise<{
  isOK: boolean;
  message: string;
  qrCodeUrl: string;
  secretKey: string;
}> => {
  const user = webAuth().currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user', qrCodeUrl: '', secretKey: '' };
  try {
    const session = await multiFactor(user).getSession();
    pendingTotpSecret = await TotpMultiFactorGenerator.generateSecret(session);
    return {
      isOK: true,
      message: '',
      qrCodeUrl: pendingTotpSecret.generateQrCodeUrl(user.email ?? undefined, 'EcorisMap'),
      secretKey: pendingTotpSecret.secretKey,
    };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error), qrCodeUrl: '', secretKey: '' };
  }
};

/** 認証アプリに出た確認コードでTOTPの登録を終える */
export const finishTotpEnrollment = async (code: string): Promise<{ isOK: boolean; message: string }> => {
  const user = webAuth().currentUser;
  if (user === null || pendingTotpSecret === undefined) return { isOK: false, message: MFA_NO_PENDING };
  try {
    await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(pendingTotpSecret, code), 'TOTP');
    pendingTotpSecret = undefined;
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error) };
  }
};

/**
 * 登録済みの要素を外す。id は getSecondFactorStatus が返す登録ごとの識別子。
 * 今のログインに使った要素を外すと、サーバー側でこのログインが無効になることがある（呼び出し側でログインし直しを案内する）
 */
export const unenrollSecondFactor = async (id: string): Promise<{ isOK: boolean; message: string }> => {
  const user = webAuth().currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user' };
  try {
    await multiFactor(user).unenroll(id);
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error) };
  }
};
