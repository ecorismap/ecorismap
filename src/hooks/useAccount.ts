import { Dispatch, SetStateAction, useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import * as firebase from '../lib/firebase/sign-in';
import { userInitialState, setUserAction } from '../modules/user';
import { Platform } from 'react-native';
import { FBsignOut, initFirebaseAuth, FBsendPasswordResetEmail, FBupdateProfile } from '../lib/firebase/sign-in';

import { RootState } from '../store';
import { AccountFormStateType, UserType } from '../types';
import { formattedInputs } from '../utils/Format';
import { purgeLegacyLocalKeys } from '../lib/crypto/legacyKeyCleanup';
import { clearPublicKeyLedgerCache } from '../lib/crypto';
import * as escrow from '../lib/crypto/escrow';
import * as migration from '../lib/crypto/migration';
import * as keyBackup from '../lib/crypto/backup';
import { deleteIdentityPrivateKey, deletePendingIdentityPrivateKey } from '../lib/crypto/keyStorage';
import { FUNC_ENCRYPTION } from '../constants/AppConstants';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import { TextPromptAsync } from '../components/molecules/TextPromptAsync';
import * as mfa from '../lib/firebase/mfa';
import { isLoggedIn } from '../utils/Account';
import { projectsInitialState, setProjectsAction } from '../modules/projects';
import * as projectStore from '../lib/firebase/firestore';
import * as projectStorage from '../lib/firebase/storage';
import { t } from '../i18n/config';
import { FirebaseAuthTypes } from '@react-native-firebase/auth';

export type LoginOptions = {
  /**
   * 認証が通ってから Redux の user を差し替える前に呼ぶ。false ならサインアウトしてログインを取りやめる。
   * 差し替えた後に確かめると、その間に位置共有が新しい名義で前の人のプロジェクトへ現在地を送りうる（A-M1）
   */
  beforeSwitchUser?: (uid: string) => Promise<boolean>;
};

/**
 * KMSバックアップ作成の失敗理由のうち、利用者の対処が通常の失敗と違うものを表示文にする。
 * それ以外（通信エラー等）は undefined を返し、呼び出し側の既定の文言に任せる。
 */
const keyBackupFailureMessage = (message: string): string | undefined => {
  if (message === 'backup-key-version-mismatch') return t('hooks.message.backupKeyVersionMismatch');
  if (message === 'backup-email-not-verified') return t('hooks.message.backupEmailNotVerified');
  if (message === 'key-reset-superseded') return t('hooks.message.keyResetSuperseded');
  return undefined;
};

/**
 * 新しい識別鍵を端末内で作り始める（鍵リセットと、0.7.0 までの方式の鍵しか無い人の入口で共通）。
 * 続くバックアップのフォームでPINを受け取り、台帳publish+KMSバックアップまで行う（migrateIdentityKey）。
 * その前に中断しても、リセット中の印があるので次回起動で旧鍵の復元へ戻らずバックアップを再開する
 */
const beginNewKeyOnDevice = async (uid: string): Promise<boolean> => {
  const { isOK } = await migration.beginNewIdentityKey(uid);
  if (!isOK) return false;
  clearPublicKeyLedgerCache();
  // 以前の版が端末に残した古い鍵も捨てる
  await purgeLegacyLocalKeys();
  return true;
};

/**
 * 認証エラーのうち、パスワード違いと区別して伝えるべきもの（通信エラー・試行回数の制限）を表示文にする。
 * これらを「パスワードが違います」と出すと、正しいパスワードを打ち直してロックを長引かせる。
 * それ以外は undefined を返し、呼び出し側の既定の文言（列挙対策を兼ねる）に任せる。
 */
export const authErrorMessage = (code: unknown): string | undefined => {
  if (code === 'auth/network-request-failed') return t('hooks.message.authNetworkError');
  if (code === 'auth/too-many-requests') return t('hooks.message.authTooManyRequests');
  return undefined;
};

const SECOND_FACTOR_CANCELLED = 'mfa/cancelled';

/**
 * 二段階目のログイン。確認コードを送り、入力を聞いて確かめる。
 * コード違いは聞き直し、取り消されたら SECOND_FACTOR_CANCELLED を返す。
 */
const completeSecondFactor = async (
  setIsLoading: (value: boolean) => void
): Promise<{ isOK: boolean; message: string; authUser: FirebaseAuthTypes.User | undefined }> => {
  // 認証アプリとSMSの両方を登録している人には、どちらで確かめるかを聞く
  const kinds = mfa.getPendingSecondFactors().map((f) => f.kind);
  let kind: mfa.SecondFactorKind = kinds.includes('totp') ? 'totp' : kinds.includes('sms') ? 'sms' : 'unknown';
  const hasBoth = kinds.includes('totp') && kinds.includes('sms');
  if (hasBoth) {
    const useTotp = await ConfirmAsync(t('hooks.confirm.secondFactorChoose'), {
      true: t('hooks.confirm.secondFactorTotp'),
      false: t('hooks.confirm.secondFactorSms'),
    });
    kind = useTotp ? 'totp' : 'sms';
  }
  setIsLoading(true);
  const started = await mfa.startSecondFactorSignIn(kind);
  setIsLoading(false);
  if (!started.isOK) return { isOK: false, message: started.message, authUser: undefined };
  for (;;) {
    const code = await TextPromptAsync({
      // 初めて聞かれた人は「確認コード」が何か分からない。どこを見ればよいかを添える
      title: t('hooks.message.secondFactorTitle'),
      // 最後に、確認できないとき（機種変更・紛失）にどうすればよいかを添える
      message: `${
        kind === 'totp'
          ? t('hooks.message.secondFactorGuideTotp')
          : t('hooks.message.secondFactorGuideSms', { target: started.factor?.label ?? '' })
      }\n\n${t(hasBoth ? 'hooks.message.secondFactorLostOther' : 'hooks.message.secondFactorLost')}`,
      keyboardType: 'number-pad',
      oneTimeCode: true,
    });
    if (code === undefined) {
      mfa.cancelSecondFactorSignIn();
      return { isOK: false, message: SECOND_FACTOR_CANCELLED, authUser: undefined };
    }
    setIsLoading(true);
    const finished = await mfa.finishSecondFactorSignIn(code);
    setIsLoading(false);
    if (finished.isOK || finished.message !== 'auth/invalid-verification-code') return finished;
    await AlertAsync(t('hooks.message.secondFactorWrongCode'));
  }
};

export type UseAccountReturnType = {
  user: UserType;
  accountMessage: string;
  accountFormState: AccountFormStateType;
  isLoading: boolean;
  setAccountFormState: Dispatch<SetStateAction<AccountFormStateType>>;
  setAccountMessage: Dispatch<SetStateAction<string>>;
  initializeEncript: (authUser: FirebaseAuthTypes.User) => Promise<{
    isOK: boolean;
  }>;
  checkPassword: (password: string) => {
    isOK: boolean;
  };
  checkUserPassword: (password: string) => Promise<{
    isOK: boolean;
  }>;
  checkEncryptPassword: (password: string) => {
    isOK: boolean;
  };
  checkNewEncryptPassword: (password: string) => {
    isOK: boolean;
  };
  checkEmail: (email: string) => {
    isOK: boolean;
  };
  checkProfile: (
    displayName: string,
    photoURL: string
  ) => {
    isOK: boolean;
  };
  sendConfirmEMail: () => Promise<{
    isOK: boolean;
  }>;
  login: (
    email: string,
    password: string,
    options?: LoginOptions
  ) => Promise<{ isOK: boolean; authUser: FirebaseAuthTypes.User | undefined }>;
  signUp: (email: string, password: string) => Promise<{ isOK: boolean }>;
  logout: () => Promise<void>;
  deleteLocalEncryptKeys: () => Promise<void>;
  resetUserPassword: (email: string) => Promise<{ isOK: boolean }>;
  updateUserProfile: (displayName: string, photoURL: string) => Promise<{ isOK: boolean }>;
  changeUserPassword: (oldPassword: string, password: string) => Promise<{ isOK: boolean }>;
  deleteUserAccount: (password: string) => Promise<{ isOK: boolean }>;
  changeEncryptPassword: (oldPassword: string, password: string) => Promise<{ isOK: boolean }>;
  registEncryptPassword: (password: string) => Promise<{ isOK: boolean }>;
  /** retry=true: フォームに留まって再入力できる（メッセージは設定済み）。message: 失敗理由の表示文（あれば） */
  backupEncryptPassword: (password: string) => Promise<{ isOK: boolean; retry?: boolean; message?: string }>;
  migrateEncryptKey: (password: string) => Promise<{ isOK: boolean }>;
  restoreEncryptKey: (password: string) => Promise<{ isOK: boolean; retry?: boolean }>;
  resetEncryptKey: (password: string) => Promise<{
    isOK: boolean;
  }>;
  deleteAllProjects: (password: string) => Promise<{
    isOK: boolean;
    message: string;
  }>;
};

export const useAccount = (): UseAccountReturnType => {
  const dispatch = useDispatch();
  const user = useSelector((state: RootState) => state.user);
  const [isLoading, setIsLoading] = useState(false);
  const [accountMessage, setAccountMessage] = useState('');
  const [accountFormState, setAccountFormState] = useState<AccountFormStateType>('loginUserAccount');

  const initializeEncript = useCallback(async (authUser: FirebaseAuthTypes.User) => {
    //暗号化の初期化。鍵の状態で分岐する（詳細は src/lib/crypto/migration.ts）
    if (!FUNC_ENCRYPTION) return { isOK: true };
    setIsLoading(true);
    let migrationState = await migration.getKeyMigrationState(authUser.uid);
    // この端末に鍵が無い: 二段階認証を通ったログインなら、預かっている鍵を受け取る（PINを聞かない）
    if (
      migrationState.state === 'migrated-need-restore' &&
      (await escrow.restoreIdentityKeyFromEscrow(authUser.uid))
    ) {
      migrationState = await migration.getKeyMigrationState(authUser.uid);
    }
    // 二段階認証を通ったのにPINを聞くのは、鍵がまだ預けられていないとき（登録の直後など）。理由を添える
    const firstTimeWithSecondFactor =
      migrationState.state === 'migrated-need-restore' &&
      migrationState.reason === undefined &&
      (await escrow.canUseIdentityKeyEscrow());
    setIsLoading(false);
    if (migrationState.state === 'migrated') {
      // 二段階認証を登録した人の鍵を、まだなら預ける（裏で。失敗しても進める）
      void escrow.depositIdentityKeyIfNeeded(authUser.uid);
      return { isOK: true };
    }
    if (migrationState.state === 'error') {
      setAccountMessage(t('hooks.message.errorInitEncrypt'));
      return { isOK: false };
    }
    if (migrationState.state === 'needs-backup') {
      if (migrationState.reason === 'reset-pending') {
        // 新規登録・鍵リセットのバックアップが未完了。旧鍵の復元へ戻すとリセットが黙って取り消されるため、
        // 端末にある作りかけの鍵のバックアップをやり直させる
        setAccountMessage(t('hooks.message.resumeKeyBackupAfterReset'));
        setAccountFormState('backupEncryptPassword');
        return { isOK: false };
      }
      // KMSバックアップが台帳より古い: 別端末での復元で古い鍵が戻らないよう作り直させる
      setAccountMessage(t('hooks.message.rebackupStaleKey'));
      setAccountFormState('migrateEncryptPassword');
      return { isOK: false };
    }
    if (migrationState.state === 'migrated-need-restore') {
      // この端末に（現行の）鍵が無い。暗号化パスワードで復元する
      setAccountMessage(
        migrationState.reason === 'stale-local-key'
          ? t('hooks.message.inputNewPinRestoreStaleKey')
          : firstTimeWithSecondFactor
            ? t('hooks.message.inputNewPinRestoreOnce')
            : t('hooks.message.inputNewPinRestore')
      );
      setAccountFormState('restoreEncryptKey');
      return { isOK: false };
    }
    if (migrationState.state === 'not-registered') {
      setAccountMessage(t('hooks.message.registEncryptPassword'));
      setAccountFormState('registEncryptPassword');
      return { isOK: false };
    }
    // needs-migration: 0.7.0 までの方式の鍵しか無い（台帳に公開鍵はあるが、KMSバックアップが無い）。
    // 以前の鍵は Virgil 側にしか無く、この版は Virgil と通信しないので、復元も引き継ぎもできない。
    // 確認のうえ新しい鍵の登録へ進める（鍵リセットと同じ道筋。参加中のプロジェクトは管理者の再共有が要る）
    const proceed = await ConfirmAsync(t('hooks.confirm.registerNewKeyWithoutLegacy'));
    if (!proceed) {
      setAccountMessage(t('hooks.message.legacyKeyUnreachable'));
      return { isOK: false };
    }
    setIsLoading(true);
    const started = await beginNewKeyOnDevice(authUser.uid);
    setIsLoading(false);
    if (!started) {
      setAccountMessage(t('hooks.message.errorInitEncrypt'));
      return { isOK: false };
    }
    setAccountMessage(t('hooks.message.registNewKeyAfterLegacyUnreachable'));
    setAccountFormState('backupEncryptPassword');
    return { isOK: false };
  }, []);

  const checkEmail = useCallback((email: string) => {
    const { isOK: emailOK } = formattedInputs(email, 'email');
    if (!emailOK) {
      setAccountMessage(t('hooks.message.inputValidMail'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const checkPassword = useCallback((password: string) => {
    const passwordCheck = formattedInputs(password, 'password');
    if (!passwordCheck.isOK) {
      setAccountMessage(t('hooks.message.inputValidPassword'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const checkEncryptPassword = useCallback((password: string) => {
    const passwordCheck = formattedInputs(password, 'pin');
    if (!passwordCheck.isOK) {
      setAccountMessage(t('hooks.message.inputValidPassword'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const checkNewEncryptPassword = useCallback((password: string) => {
    const passwordCheck = formattedInputs(password, 'pin6');
    if (!passwordCheck.isOK) {
      setAccountMessage(t('hooks.message.inputValidNewPin'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const login = useCallback(
    async (email: string, password: string, options?: LoginOptions) => {
      //ログイン処理
      setIsLoading(true);
      let { isOK: signInOK, message: signInMessage, authUser } = await firebase.signInWithEmail(email, password);
      setIsLoading(false);
      const viaSecondFactor = signInMessage === mfa.MFA_REQUIRED;
      if (viaSecondFactor) {
        // パスワードは通った。二段階目（SMSの確認コード）を聞いてログインを完了する
        ({ isOK: signInOK, message: signInMessage, authUser } = await completeSecondFactor(setIsLoading));
        if (signInMessage === SECOND_FACTOR_CANCELLED) {
          setAccountMessage(t('hooks.message.secondFactorCancelled'));
          return { isOK: false, authUser: undefined };
        }
        if (signInMessage === mfa.MFA_UNSUPPORTED_FACTOR) {
          setAccountMessage(t('hooks.message.secondFactorUnsupported'));
          return { isOK: false, authUser: undefined };
        }
      }
      if (!signInOK || authUser === undefined) {
        if (signInMessage === 'auth/signin-restricted') {
          // beforeSignIn blocking functionによる拒否（組織の契約終了・停止など）
          setAccountMessage(t('hooks.message.signinRestricted'));
          return { isOK: false, authUser: undefined };
        }
        // パスワード違い・未登録は区別しない（メールアドレスの列挙対策）。
        // 二段階目での失敗はパスワードが通ったあとなので、原因が分かるようにコードを見せる
        setAccountMessage(
          authErrorMessage(signInMessage) ??
            (viaSecondFactor
              ? t('hooks.message.secondFactorFailed', { code: signInMessage })
              : t('hooks.message.invalidEmailOrPassword'))
        );
        return { isOK: false, authUser: undefined };
      }
      if (!authUser.emailVerified) {
        setAccountMessage(t('hooks.message.noActivate'));
        const ret = await ConfirmAsync(t('hooks.confirm.sendMailForActivate'));
        if (ret) {
          // 送信には未確認アカウントの認証セッションが要るため、signOut はこの後に行う
          const sending = await firebase.confirmEmail();
          if (sending === 'error') {
            setAccountMessage(t('hooks.message.failSendActivationMail'));
          } else {
            await AlertAsync(t('hooks.alert.pleaseActivate'));
          }
        }
        // 未確認のセッションを残すと、未ログイン表示のまま getAuthUid がこのアカウントを返し、
        // バックアップ復元で前の利用者のバックアップが見えなくなる
        await FBsignOut();
        return { isOK: false, authUser: undefined };
      }
      if (options?.beforeSwitchUser !== undefined) {
        const proceed = await options.beforeSwitchUser(authUser.uid);
        if (!proceed) {
          await FBsignOut();
          setAccountMessage(t('hooks.message.loginCancelledProjectOpen'));
          return { isOK: false, authUser: undefined };
        }
      }
      // セッション切れでは Redux の user を残したまま入り直すので、別の人が入るときはログアウトと同じく
      // 前の人の公開鍵・DEK のキャッシュとプロジェクト一覧をここで捨てる（同じ人なら残して入り直せるようにする）
      if (user.uid !== undefined && user.uid !== authUser.uid) {
        clearPublicKeyLedgerCache();
        projectStore.clearProjectCryptoCache();
        dispatch(setProjectsAction(projectsInitialState));
      }
      dispatch(
        setUserAction({
          uid: authUser.uid,
          email: authUser.email,
          // displayName 未設定(null)のアカウントでも isLoggedIn を満たすよう email でフォールバックする。
          displayName: authUser.displayName || authUser.email || '',
          photoURL: authUser.photoURL,
        })
      );

      return { isOK: true, authUser };
    },
    [dispatch, user.uid]
  );

  const logout = useCallback(async () => {
    await FBsignOut();
    // アカウント切替時に前ユーザーの公開鍵・DEK（復号済み秘密鍵を含む）をキャッシュに残さない。
    clearPublicKeyLedgerCache();
    projectStore.clearProjectCryptoCache();
    escrow.forgetIdentityKeyDeposit();
    dispatch(setUserAction(userInitialState));
    dispatch(setProjectsAction(projectsInitialState));
  }, [dispatch]);

  // 明示的ログアウト時のみ呼ぶ。ローカルの暗号化鍵一式を削除する（復号済みデータは消さない）。
  // 内部的・強制的なログアウト（フォーム中断等）で呼ぶと、旧PINを忘れたユーザーが
  // データへアクセスできなくなる事故になるため呼ばないこと。
  // uid は logout() でクリアされるため、必ず logout() より前に呼ぶこと。
  const deleteLocalEncryptKeys = useCallback(async () => {
    // 以前の版が端末に残した鍵も消す
    await purgeLegacyLocalKeys();
    if (user.uid !== undefined) {
      try {
        await deleteIdentityPrivateKey(user.uid);
      } catch (e) {
        console.log('[deleteLocalEncryptKeys] identity key error', e);
      }
      await migration.clearMigratedMarker(user.uid);
      // 端末の新鍵ごと消したので、リセット中断の再開対象も無くなる
      await deletePendingIdentityPrivateKey(user.uid);
      await migration.clearKeyResetPending(user.uid);
    }
  }, [user.uid]);

  const resetUserPassword = useCallback(async (email: string) => {
    setIsLoading(true);
    // 登録の有無で応答を変えない（メールアドレスの列挙対策）。
    // Authのメール列挙保護を有効にしてあり、未登録でもuser-not-foundは返らない。
    // 通信エラー・回数制限は登録の有無に関係なく起きるので、送れていないことだけは伝える
    const result: unknown = await FBsendPasswordResetEmail(email);
    setIsLoading(false);
    const failMessage = authErrorMessage(result);
    if (failMessage !== undefined) {
      setAccountMessage(failMessage);
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  // 新規登録の直後にだけ呼ぶ。確認メールを送ったら（失敗しても）未確認のセッションは残さない
  const sendConfirmEMail = useCallback(async () => {
    const sending = await firebase.confirmEmail();
    await FBsignOut();
    if (sending === 'error') {
      setAccountMessage(t('hooks.message.unknownError'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    setIsLoading(true);
    const displayName = email.substring(0, email.lastIndexOf('@'));
    const {
      isOK: signUpOK,
      message: signUpMessage,
      authUser,
    } = await firebase.signUpWithEmail(email, password, displayName);
    setIsLoading(false);
    if (!signUpOK || authUser === undefined) {
      if (signUpMessage === 'auth/email-already-in-use') {
        setAccountMessage(t('hooks.message.emailInUse'));
      } else if (signUpMessage === 'auth/signup-restricted') {
        setAccountMessage(t('hooks.message.signupRestricted'));
      } else if (signUpMessage === 'auth/invalid-email') {
        setAccountMessage(t('hooks.message.invalidEmail'));
      } else if (signUpMessage === 'profile/fail-update') {
        setAccountMessage(t('hooks.message.failSetProfile'));
      } else {
        setAccountMessage(t('hooks.message.unknownError'));
      }
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const checkProfile = useCallback((displayName: string, photoURL: string) => {
    const displayNameCheck = formattedInputs(displayName, 'STRING', false);
    if (!displayNameCheck.isOK) {
      setAccountMessage(t('hooks.message.inputValidDisplayName'));
      return { isOK: false };
    }
    const photoURLCheck = formattedInputs(photoURL, 'STRING', false);
    if (!photoURLCheck.isOK) {
      setAccountMessage(t('hooks.message.inputValidIconURL'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const updateUserProfile = useCallback(
    async (displayName: string, photoURL: string) => {
      setIsLoading(true);
      const { isOK, authUser } = await FBupdateProfile(displayName, photoURL);
      setIsLoading(false);
      if (!isOK || authUser === undefined) {
        setAccountMessage(t('hooks.message.failUpdateProfile'));
        return { isOK: false };
      }
      dispatch(
        setUserAction({
          uid: authUser.uid,
          email: authUser.email,
          // displayName 未設定(null)でも isLoggedIn を満たすよう email でフォールバックする。
          displayName: authUser.displayName || authUser.email || '',
          photoURL: authUser.photoURL,
        })
      );
      return { isOK: true };
    },
    [dispatch]
  );

  const changeUserPassword = useCallback(async (oldPassword: string, password: string) => {
    setIsLoading(true);
    const { isOK, message } = await firebase.changePassword(oldPassword, password);
    setIsLoading(false);
    if (!isOK) {
      setAccountMessage(authErrorMessage(message) ?? t('hooks.message.failUpdateLoginPassword'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const changeEncryptPassword = useCallback(
    async (oldPassword: string, password: string) => {
      if (!FUNC_ENCRYPTION) return { isOK: true };
      if (user.uid === undefined) {
        setAccountMessage(t('hooks.message.failedUpdatePassword'));
        return { isOK: false };
      }
      setIsLoading(true);
      try {
        const migrationState = await migration.getKeyMigrationState(user.uid);
        const isBackupStale = migrationState.state === 'needs-backup' && migrationState.reason === 'backup-stale';
        if (migrationState.state !== 'migrated' && !isBackupStale) {
          // 端末に現行の鍵が無い（復元・登録が先）。ログイン時の案内で通るので、通常ここへは来ない
          setAccountMessage(t('hooks.message.failedUpdatePassword'));
          return { isOK: false };
        }
        // 旧PINの検証を兼ねてKMSバックアップから復元し、新PINで作り直す
        const restoreResult = await keyBackup.restoreKeyBackup(oldPassword);
        if (!restoreResult.isOK) {
          setAccountMessage(
            restoreResult.message === 'backup-locked'
              ? t('hooks.message.backupLocked')
              : t('hooks.message.failedUpdatePassword')
          );
          return { isOK: false };
        }
        // 包み直すのは端末にある台帳の現行鍵。KMSの中身は古い鍵・古い世代のことがあり、
        // そのまま作り直すと古いバックアップが新PINで固定されてしまう。台帳を照合できないときだけ従来どおり
        const current = await migration.findLocalKeyMatchingLedger(user.uid);
        if (current === undefined && isBackupStale) {
          setAccountMessage(t('hooks.message.failedUpdatePassword'));
          return { isOK: false };
        }
        // KMSが台帳より新しい世代＝他端末で鍵リセットが台帳publish前に止まっている。
        // ここで台帳の世代で作り直すと相手の新鍵のバックアップを古い鍵で消してしまうため、書く前に止める
        const ledgerKeyVersion = current?.keyVersion ?? (await migration.getLedgerKeyVersion(user.uid));
        if (ledgerKeyVersion !== undefined && restoreResult.keyVersion > ledgerKeyVersion) {
          setAccountMessage(t('hooks.message.keyResetInProgressElsewhere'));
          return { isOK: false };
        }
        const createResult = await keyBackup.createKeyBackup(
          password,
          current?.privateKey ?? restoreResult.privateKey,
          current?.keyVersion ?? restoreResult.keyVersion
        );
        if (!createResult.isOK) {
          setAccountMessage(keyBackupFailureMessage(createResult.message) ?? t('hooks.message.failedUpdatePassword'));
          return { isOK: false };
        }
        return { isOK: true };
      } finally {
        setIsLoading(false);
      }
    },
    [user.uid]
  );

  const checkUserPassword = useCallback(async (password: string) => {
    setIsLoading(true);
    const { isOK, message } = await firebase.checkPassword(password);
    setIsLoading(false);
    if (!isOK) {
      setAccountMessage(authErrorMessage(message) ?? t('hooks.message.wrongPassword'));
      return { isOK: false };
    }
    return { isOK: true };
  }, []);

  const resetEncryptKey = useCallback(async () => {
    if (!FUNC_ENCRYPTION) return { isOK: true };
    if (user.uid === undefined) return { isOK: false };
    setIsLoading(true);
    // 新しい鍵を端末内で作る
    const isOK = await beginNewKeyOnDevice(user.uid);
    setIsLoading(false);
    return { isOK };
  }, [user.uid]);

  const registEncryptPassword = useCallback(
    async (password: string) => {
      if (!FUNC_ENCRYPTION) return { isOK: true };
      if (user.uid === undefined) return { isOK: false };
      setIsLoading(true);
      // 鍵を端末内で作り、KMSバックアップと台帳publishまで行う
      const { isOK } = await migration.registerIdentityV2(user.uid, password);
      setIsLoading(false);
      return { isOK };
    },
    [user.uid]
  );

  // 古くなったKMSバックアップの作り直し（端末にある台帳の現行鍵を、入力されたPINで包み直す）
  const migrateEncryptKey = useCallback(
    async (password: string) => {
      if (user.uid === undefined) return { isOK: false };
      setIsLoading(true);
      const { isOK, message } = await migration.migrateIdentityKey(user.uid, password);
      setIsLoading(false);
      if (!isOK) {
        console.log('[migrateEncryptKey]', message);
        setAccountMessage(keyBackupFailureMessage(message) ?? t('hooks.message.failMigrateEncryptKey'));
        return { isOK: false };
      }
      return { isOK: true };
    },
    [user.uid]
  );

  const restoreEncryptKey = useCallback(
    async (password: string): Promise<{ isOK: boolean; retry?: boolean }> => {
      if (!FUNC_ENCRYPTION) return { isOK: true };
      if (user.uid === undefined) return { isOK: false };
      // KMSバックアップから復元する。誤PINはフォームに留まって再試行できる（retry=true）
      setIsLoading(true);
      const result = await migration.restoreIdentityKeyV2(user.uid, password);
      setIsLoading(false);
      if (!result.isOK) {
        setAccountMessage(
          result.message === 'backup-locked'
            ? t('hooks.message.backupLocked')
            : result.message === 'backup-wrong-pin'
              ? t('hooks.message.backupWrongPin')
              : result.message === 'backup-stale'
                ? t('hooks.message.backupStale')
                : t('hooks.message.failRestoreEncryptKey')
        );
        return { isOK: false, retry: true };
      }
      // 二段階認証を登録した人なら、復元した鍵をすぐ預ける（次の端末からPINを聞かない）
      void escrow.depositIdentityKeyIfNeeded(user.uid);
      return { isOK: true };
    },
    [user.uid]
  );

  const backupEncryptPassword = useCallback(
    async (password: string) => {
      if (!FUNC_ENCRYPTION) return { isOK: true };
      if (user.uid === undefined) return { isOK: false };
      setIsLoading(true);
      // 鍵リセット・登録の続き: 端末の新しい鍵を、このPINでKMSへバックアップして台帳へ載せる。
      // 鍵が変わっていれば台帳は自動でkeyVersion+1・旧世代をhistoryへ退避する
      const migrateResult = await migration.migrateIdentityKey(user.uid, password);
      setIsLoading(false);
      if (!migrateResult.isOK) {
        return { isOK: false, message: keyBackupFailureMessage(migrateResult.message) };
      }
      return { isOK: true };
    },
    [user.uid]
  );

  const deleteAllProjects = useCallback(async () => {
    if (!isLoggedIn(user)) {
      return { isOK: false, message: t('hooks.message.pleaseLogin') };
    }

    // Storage Rulesがprojectドキュメントを参照するため、ドキュメント削除より先にStorageを削除する。
    // 一覧の取得（getAllProjects）は復号できないプロジェクトを除くため、IDはクエリで直接取得して漏れを防ぐ。
    const { isOK: idsOK, message: idsMessage, ids: ownedProjectIds } = await projectStore.getOwnedProjectIds(user.uid);
    if (!idsOK || ownedProjectIds === undefined) {
      return { isOK: false, message: idsMessage };
    }
    const { isOK: photoOK, message: photoMessage } = await projectStorage.deleteAllProjectStorageData(ownedProjectIds);
    if (!photoOK) {
      return { isOK: false, message: photoMessage };
    }
    const { isOK: projectOK, message: projectMessage, deletedIds } = await projectStore.deleteAllProjects(user.uid);
    if (!projectOK || deletedIds === undefined) {
      return { isOK: false, message: projectMessage };
    }
    dispatch(setProjectsAction([]));

    return { isOK: true, message: '' };
  }, [dispatch, user]);

  // 「すべてのプロジェクトを削除」は数秒〜数十秒かかる。Loading で画面を覆わないと「次へ」を重ねて押せ、
  // 同じ削除が並行して走る。deleteUserAccount からの呼び出しは呼び出し側が表示を管理するので、公開する方だけ包む
  const deleteAllProjectsWithLoading = useCallback(async () => {
    setIsLoading(true);
    try {
      return await deleteAllProjects();
    } finally {
      setIsLoading(false);
    }
  }, [deleteAllProjects]);

  const deleteUserAccount = useCallback(
    async (password: string) => {
      if (!isLoggedIn(user)) {
        setAccountMessage(t('hooks.message.pleaseReLogin'));
        return { isOK: false };
      }
      // プロジェクトを先に消す。鍵を先に消すと、通信エラーでプロジェクト削除が失敗したとき鍵だけ消えて
      // 本人の所有プロジェクトが恒久的に読めなくなる
      setIsLoading(true);
      const { isOK: deleteProjectOK } = await deleteAllProjects();
      setIsLoading(false);
      if (!deleteProjectOK) {
        setAccountMessage(t('hooks.message.failDeleteProject'));
        return { isOK: false };
      }
      if (FUNC_ENCRYPTION && user.uid !== undefined) {
        // 鍵データの削除（台帳・KMSバックアップはRulesでクライアント削除不可のためFunctions経由。認証が要るので
        // アカウント削除の直前に置く）。失敗しても残るのは公開鍵と本人にしか開けない暗号化blobのみなので続行する
        setIsLoading(true);
        await keyBackup.deleteKeyData();
        await deleteIdentityPrivateKey(user.uid);
        await deletePendingIdentityPrivateKey(user.uid);
        await migration.clearMigratedMarker(user.uid);
        await migration.clearKeyResetPending(user.uid);
        await purgeLegacyLocalKeys();
        setIsLoading(false);
      }
      setIsLoading(true);
      const { isOK: isDeleteOK } = await firebase.deleteUserAccount(password);
      setIsLoading(false);
      if (!isDeleteOK) {
        setAccountMessage(t('hooks.message.failDeleteAccount'));
        return { isOK: false };
      }

      return { isOK: true };
    },
    [deleteAllProjects, user]
  );

  useEffect(() => {
    (async () => {
      if (Platform.OS === 'web') {
        await initFirebaseAuth();
      }
    })();
  }, []);

  return {
    user,
    accountMessage,
    accountFormState,
    isLoading,
    setAccountFormState,
    setAccountMessage,
    checkPassword,
    checkUserPassword,
    checkEncryptPassword,
    checkNewEncryptPassword,
    checkEmail,
    checkProfile,
    initializeEncript,
    sendConfirmEMail,
    login,
    signUp,
    logout,
    deleteLocalEncryptKeys,
    updateUserProfile,
    changeUserPassword,
    resetUserPassword,
    deleteUserAccount,
    backupEncryptPassword,
    changeEncryptPassword,
    registEncryptPassword,
    migrateEncryptKey,
    restoreEncryptKey,
    resetEncryptKey,
    deleteAllProjects: deleteAllProjectsWithLoading,
  } as const;
};
