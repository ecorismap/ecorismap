import {
  auth,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
} from './firebase';
import { t } from '../../i18n/config';
import { rememberMultiFactorError } from './mfa';
import { getErrorCode } from '../../utils/errorInfo';

export const initFirebaseAuth = () => {
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      resolve(user);
      unsubscribe();
    });
  });
};

export const signInWithEmail = async (email: string, password: string) => {
  try {
    const response = await signInWithEmailAndPassword(auth, email, password);
    return { isOK: true, message: '', authUser: response.user };
  } catch (error) {
    // 二段階認証が要る利用者は、ここで「二段階目待ち」を預ける（続きは mfa の startSecondFactorSignIn）
    rememberMultiFactorError(error);
    const message = isBlockingFunctionError(error) ? 'auth/signin-restricted' : getErrorCode(error);
    return { isOK: false, message, authUser: undefined };
  }
};

// catchした値から code / message をそのまま読む（文字列以外でも、下で文字列へ埋め込むので絞り込まない）
const readErrorField = (error: unknown, key: 'code' | 'message'): unknown => {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) return undefined;
  return (error as Record<string, unknown>)[key];
};

// blocking function（組織アカウント制限）による拒否かどうか。
// SDKはコードをinternal-error等に丸めるため、サーバー応答のBLOCKING_FUNCTION_ERROR_RESPONSEで判定する。
// サインイン経路で発火するのはbeforeSignIn（契約終了・停止など）のみ。
const isBlockingFunctionError = (error: unknown): boolean => {
  const text = `${readErrorField(error, 'code') ?? ''} ${readErrorField(error, 'message') ?? ''}`;
  return text.includes('BLOCKING_FUNCTION_ERROR_RESPONSE');
};

const isSignupRestrictedError = (error: unknown): boolean =>
  isBlockingFunctionError(error) || `${readErrorField(error, 'message') ?? ''}`.includes('Signup is restricted');

export const signUpWithEmail = async (email: string, password: string, displayName: string) => {
  try {
    await createUserWithEmailAndPassword(auth, email, password);
    const { isOK, message, authUser } = await FBupdateProfile(displayName, '');
    if (!isOK || authUser === undefined) {
      // 作成済みの未確認アカウントのセッションを残さない（未ログイン表示のまま getAuthUid が返してしまう）
      await FBsignOut();
      return { isOK: false, message, authUser: undefined };
    }
    return { isOK: true, message: '', authUser };
  } catch (error) {
    console.log(error);
    const message = isSignupRestrictedError(error) ? 'auth/signup-restricted' : getErrorCode(error);
    return { isOK: false, message, authUser: undefined };
  }
};

export const getCustomClaims = async () => {
  const user = auth.currentUser;
  if (user === null) {
    return { isOK: false, message: t('firebase.message.unknownUser'), claims: undefined };
  }
  const result = await user.getIdTokenResult(true);
  return { isOK: true, message: '', claims: result.claims };
};

export const FBupdateProfile = async (displayName: string, photoURL: string) => {
  try {
    const user = auth.currentUser;
    if (user === null) {
      return { isOK: false, message: t('firebase.message.unknownUser'), authUser: undefined };
    }
    await updateProfile(user, { displayName, photoURL: photoURL });
    const updatedUser = auth.currentUser;
    if (updatedUser === null) {
      return { isOK: false, message: t('firebase.message.failUpdateUser'), authUser: undefined };
    }
    return { isOK: true, message: '', authUser: updatedUser };
  } catch (error) {
    console.log(error);
    return { isOK: false, message: getErrorCode(error), authUser: undefined };
  }
};

export const changePassword = async (oldPassword: string, password: string) => {
  try {
    const user = auth.currentUser;
    if (user === null || user.email === null) {
      return { isOK: false, message: t('firebase.message.unknownUser') };
    }
    const authCred = EmailAuthProvider.credential(user.email, oldPassword);
    await reauthenticateWithCredential(user, authCred);
    await updatePassword(user, password);
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    // 呼び出し側が通信エラー・回数制限をパスワード違いと区別できるよう、コードを返す
    return { isOK: false, message: getErrorCode(error) ?? '' };
  }
};

export const checkPassword = async (password: string) => {
  try {
    const user = auth.currentUser;
    //console.log(user);
    if (user === null || user.email === null) {
      return { isOK: false, message: t('firebase.message.unknownUser') };
    }
    const authCred = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, authCred);
    return { isOK: true, message: '' };
  } catch (error) {
    console.log(error);
    // 呼び出し側が通信エラー・回数制限をパスワード違いと区別できるよう、コードを返す
    return { isOK: false, message: getErrorCode(error) ?? '' };
  }
};

export const deleteUserAccount = async (password: string) => {
  try {
    const user = auth.currentUser;
    if (user !== null && user.email !== null) {
      const authCred = EmailAuthProvider.credential(user.email, password);
      await reauthenticateWithCredential(user, authCred);
      await user.delete();
      return { isOK: true };
    }
    return { isOK: false };
  } catch (error) {
    console.log(error);
    return { isOK: false };
  }
};

export const confirmEmail = async () => {
  try {
    const user = auth.currentUser;
    if (user) {
      return await sendEmailVerification(user);
    } else {
      return 'error';
    }
  } catch (error) {
    return 'error';
    //console.error(error);
  }
};

export const FBsendPasswordResetEmail = async (email: string) => {
  try {
    return await sendPasswordResetEmail(auth, email);
  } catch (error) {
    return getErrorCode(error);
  }
};

export const FBsignOut = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    //console.log(error);
  }
};

//Firebase認証セッションが生きているか（ログアウト後にバックアップ復元した場合はfalseになる）
export const hasAuthSession = () => auth.currentUser !== null;

//現在の認証セッションのuid（未ログインならundefined）
export const getAuthUid = (): string | undefined => auth.currentUser?.uid ?? undefined;

// セッション切れの検知（A-L4）はネイティブだけ。Web で同じ食い違いが起きるかは未確認なので、同じ名前で何もしない
export const startAuthSessionWatch = async (): Promise<void> => {};
export const getLostSessionUid = (): string | undefined => undefined;
export const clearLostSession = (): void => {};
export const consumeLostSessionPrompt = (): boolean => false;
export const subscribeAuthSessionLost = (_listener: (uid: string) => void): (() => void) => () => {};
