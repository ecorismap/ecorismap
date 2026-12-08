// 二段階認証（SMS・TOTP）の試作。ネイティブ版（iOS・Android）。Web版は mfa.web.ts。
// 設計は docs/SERVER_MANAGED_KEY_DESIGN.md の5章。関数の名前と戻り値はWeb版と揃える。
// TOTPはAuthエミュレータが未対応なので、実際のプロジェクトにつないだときだけ動く。
import {
  FirebaseAuthTypes,
  getIdTokenResult,
  getMultiFactorResolver,
  multiFactor,
  PhoneAuthProvider,
  PhoneMultiFactorGenerator,
  reload,
  TotpMultiFactorGenerator,
} from '@react-native-firebase/auth';
import { auth } from './firebase';

export const MFA_REQUIRED = 'auth/multi-factor-auth-required';
export const MFA_UNSUPPORTED_FACTOR = 'mfa/unsupported-factor';
export const MFA_NO_PENDING = 'mfa/no-pending';

export type SecondFactorKind = 'sms' | 'totp' | 'unknown';
/** id は登録ごとの識別子（登録を外すときに使う） */
export type SecondFactorInfo = { id: string; kind: SecondFactorKind; label: string };

// パスワードが通ったあとの「二段階目待ち」。signInWithEmail が失敗時に預け、続きの関数が使う
let pendingResolver: FirebaseAuthTypes.MultiFactorResolver | undefined;
let pendingSignInKind: SecondFactorKind | undefined;
let pendingSignInVerificationId: string | undefined;
let pendingEnrollVerificationId: string | undefined;
let pendingTotpSecret: FirebaseAuthTypes.TotpSecret | undefined;

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};

// ネイティブSDKは、知らないサーバーエラーを auth/unknown にまとめる。それだけでは原因が分からないので、説明も付ける
const errorDetail = (error: unknown): string => {
  const code = errorCode(error);
  const message = (error as { message?: unknown } | null)?.message;
  if (code !== 'auth/unknown' || typeof message !== 'string' || message === '') return code;
  // Androidは、登録を外すときの「ログインし直しが必要」を auth/unknown で返す（説明の文でしか見分けられない）
  if (/requires recent authentication/i.test(message)) return 'auth/requires-recent-login';
  return `${code}: ${message}`;
};

const toInfo = (info: FirebaseAuthTypes.MultiFactorInfo): SecondFactorInfo => {
  if (info.factorId === PhoneMultiFactorGenerator.FACTOR_ID) {
    return { id: info.uid, kind: 'sms', label: (info as FirebaseAuthTypes.PhoneMultiFactorInfo).phoneNumber ?? '' };
  }
  if (info.factorId === TotpMultiFactorGenerator.FACTOR_ID) return { id: info.uid, kind: 'totp', label: info.displayName ?? '' };
  return { id: info.uid, kind: 'unknown', label: info.displayName ?? '' };
};

const factorIdOf = (kind: SecondFactorKind): string | undefined =>
  kind === 'sms' ? PhoneMultiFactorGenerator.FACTOR_ID : kind === 'totp' ? TotpMultiFactorGenerator.FACTOR_ID : undefined;

/** signInWithEmail が受けたエラーを預ける。二段階認証の要求でなければ何もしない */
export const rememberMultiFactorError = (error: unknown): void => {
  if (errorCode(error) !== MFA_REQUIRED) return;
  // ネイティブSDKは、エラーに二段階目の情報が載っていないと null を返す
  pendingResolver = getMultiFactorResolver(auth, error as FirebaseAuthTypes.MultiFactorError) ?? undefined;
  pendingSignInKind = undefined;
  pendingSignInVerificationId = undefined;
};

export const cancelSecondFactorSignIn = (): void => {
  pendingResolver = undefined;
  pendingSignInKind = undefined;
  pendingSignInVerificationId = undefined;
};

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
    pendingSignInVerificationId = await auth.verifyPhoneNumberWithMultiFactorInfo(hint, resolver.session);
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
): Promise<{ isOK: boolean; message: string; authUser: FirebaseAuthTypes.User | undefined }> => {
  const resolver = pendingResolver;
  if (resolver === undefined || pendingSignInKind === undefined) {
    return { isOK: false, message: MFA_NO_PENDING, authUser: undefined };
  }
  try {
    let assertion: FirebaseAuthTypes.MultiFactorAssertion;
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
 * 登録の一覧をサーバーから読み直す。端末が覚えている一覧は、ほかの端末で登録や解除をしても変わらず、
 * 古い一覧のまま外そうとすると、もう無い登録を指してしまう。
 * ボタンを押してから読むと待たせるので、設定画面を開いたときに先に呼んでおく
 */
export const refreshSecondFactors = (): void => {
  const user = auth.currentUser;
  if (user === null || refreshing !== undefined) return;
  refreshing = reload(user)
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
  const user = auth.currentUser;
  if (user === null) return { enrolled: [], signedInWith: undefined };
  const token = await getIdTokenResult(user);
  // ネイティブSDKの結果には signInSecondFactor がないので、トークンの中身から読む
  const firebaseClaim = token.claims.firebase as { sign_in_second_factor?: unknown } | undefined;
  const signedInWith = firebaseClaim?.sign_in_second_factor;
  return {
    enrolled: multiFactor(user).enrolledFactors.map(toInfo),
    signedInWith: typeof signedInWith === 'string' ? signedInWith : undefined,
  };
};

/** SMSの登録を始める（確認コードを送る）。phoneNumber は +81… の形 */
export const startSmsEnrollment = async (phoneNumber: string): Promise<{ isOK: boolean; message: string }> => {
  const user = auth.currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user' };
  try {
    const session = await multiFactor(user).getSession();
    pendingEnrollVerificationId = await auth.verifyPhoneNumberForMultiFactor({ phoneNumber, session });
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error) };
  }
};

/** 確認コードでSMSの登録を終える */
export const finishSmsEnrollment = async (code: string): Promise<{ isOK: boolean; message: string }> => {
  const user = auth.currentUser;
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
  const user = auth.currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user', qrCodeUrl: '', secretKey: '' };
  try {
    const session = await multiFactor(user).getSession();
    const secret = await TotpMultiFactorGenerator.generateSecret(session, auth);
    pendingTotpSecret = secret;
    return {
      isOK: true,
      message: '',
      qrCodeUrl: await secret.generateQrCodeUrl(user.email ?? '', 'EcorisMap'),
      secretKey: secret.secretKey,
    };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorCode(error), qrCodeUrl: '', secretKey: '' };
  }
};

/** 認証アプリに出た確認コードでTOTPの登録を終える */
export const finishTotpEnrollment = async (code: string): Promise<{ isOK: boolean; message: string }> => {
  const user = auth.currentUser;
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
  const user = auth.currentUser;
  if (user === null) return { isOK: false, message: 'auth/no-current-user' };
  try {
    await multiFactor(user).unenroll(id);
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: errorDetail(error) };
  }
};
