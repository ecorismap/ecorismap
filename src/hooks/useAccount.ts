import { Dispatch, SetStateAction, useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import * as firebase from '../lib/firebase/sign-in';
import { userInitialState, setUserAction } from '../modules/user';
import { Platform } from 'react-native';
import { FBsignOut, initFirebaseAuth, FBsendPasswordResetEmail, FBupdateProfile } from '../lib/firebase/sign-in';

import { RootState } from '../store';
import { AccountFormStateType, UserType } from '../types';
import { formattedInputs } from '../utils/Format';
import * as e3kit from '../lib/virgilsecurity/e3kit';
import { clearPublicKeyLedgerCache } from '../lib/crypto';
import * as migration from '../lib/crypto/migration';
import * as keyBackup from '../lib/crypto/backup';
import {
  deleteIdentityPrivateKey,
  deletePendingIdentityPrivateKey,
  saveIdentityPrivateKey,
} from '../lib/crypto/keyStorage';
import { initializeLegacyOrUnregistered } from '../lib/crypto/readiness';
import { ENABLE_KEY_LEDGER, FUNC_ENCRYPTION } from '../constants/AppConstants';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import { isLoggedIn } from '../utils/Account';
import { projectsInitialState, setProjectsAction } from '../modules/projects';
import * as projectStore from '../lib/firebase/firestore';
import * as projectStorage from '../lib/firebase/storage';
import { t } from '../i18n/config';
import { withTimeout } from '../utils/promiseTimeout';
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
 * 未移行の利用者のログインで、Virgil の応答を待つ上限。
 * Virgil は最初の問い合わせが「ちょうど60秒止まってから成功する」ことがある（2026-11-30 実測）。
 * それより短く切ると、遅いだけで生きているのに「届かない」と判定して新しい鍵の登録へ案内してしまう
 */
const LEGACY_INIT_TIMEOUT_MS = 90000;

/**
 * Virgil を使わずに、新しい識別鍵を端末内で作り始める（鍵リセット・Virgil に届かない未移行者の入口で共通）。
 * 続くバックアップのフォームでPINを受け取り、台帳publish+KMSバックアップまで行う（migrateIdentityKey）。
 * その前に中断しても、リセット中の印があるので次回起動で旧鍵の復元へ戻らずバックアップを再開する
 */
const beginNewKeyOnDevice = async (uid: string): Promise<boolean> => {
  const { isOK } = await migration.beginNewIdentityKey(uid);
  if (!isOK) return false;
  clearPublicKeyLedgerCache();
  // e3kit 側に残る古い鍵も端末から捨てる（Virgil には問い合わせない）。残しておくと、リセット後も
  // この端末だけ古い鍵でプロジェクトを開けてしまい、再共有が要ることに気づけない
  try {
    await e3kit.cleanupEncryptKey();
  } catch (e) {
    console.log('[beginNewKeyOnDevice] cleanup error', e);
  }
  await e3kit.purgeLocalKeys();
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
  cleanupEncryptKey: () => Promise<void>;
  migrateEncryptKey: (password: string) => Promise<{ isOK: boolean }>;
  restoreEncryptKey: (password: string) => Promise<{ isOK: boolean; needsMigration?: boolean; retry?: boolean }>;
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
    //暗号化の初期化
    if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION) {
      // 脱Virgil移行フロー: 移行状態で分岐する（詳細は src/lib/crypto/migration.ts）
      setIsLoading(true);
      const migrationState = await migration.getKeyMigrationState(authUser.uid);
      if (migrationState.state === 'migrated') {
        // e3kit は初期化しない。旧グループ暗号を読むときに必要になってから用意する（e3kit.ensureGroupCrypto）。
        // ここで待つと、Virgil が遅いときにログインがその分だけ止まる
        setIsLoading(false);
        return { isOK: true };
      }
      if (migrationState.state === 'error') {
        setIsLoading(false);
        setAccountMessage(t('hooks.message.errorInitEncrypt'));
        return { isOK: false };
      }
      // 未移行・旧版のアプリで始めた鍵リセットの途中: 移行元の鍵が e3kit 側にあるので、従来どおり Virgil へ照会して初期化する。
      // それ以外は照会しない（Virgil が遅い・止まっていても先へ進める）:
      // - 移行済みでこの端末に鍵が無いだけ（新しい端末など）: e3kit 側に残る鍵を取り出せるようインスタンスだけ用意する
      // - 台帳にもKMSにも無い: 旧版で登録しただけの利用者かどうかだけ、時間を区切って確かめる
      // - 端末内で作った鍵のバックアップが途中: 鍵は端末にあるので何も要らない
      const hasPendingNewKey =
        migrationState.state === 'needs-backup' &&
        migrationState.reason === 'reset-pending' &&
        (await migration.hasPendingNewKey(authUser.uid));
      const { isOK: initE3kitOK, message: initE3kitMessage } =
        migrationState.state === 'migrated-need-restore'
          ? { isOK: await e3kit.ensureEThreeInstance(), message: '' }
          : migrationState.state === 'not-registered'
          ? await initializeLegacyOrUnregistered(authUser.uid)
          : hasPendingNewKey
          ? { isOK: true, message: '' }
          : migrationState.state === 'needs-migration'
          ? // 未移行: 応答が無いまま待たせ続けない。時間切れは「Virgil に届かない」として下で案内する
            await withTimeout(e3kit.initializeUser(authUser.uid), LEGACY_INIT_TIMEOUT_MS).catch(() => ({
              isOK: false,
              message: 'timeout',
            }))
          : await e3kit.initializeUser(authUser.uid);
      if (migrationState.state === 'needs-backup') {
        setIsLoading(false);
        if (migrationState.reason === 'reset-pending') {
          // 鍵リセット後のバックアップが未完了。旧鍵の復元へ戻すとリセットが黙って取り消されるため、
          // 新鍵のバックアップをやり直させる（旧版で始めたリセットは、e3kitに新鍵が見えないとバックアップできない）
          if (!hasPendingNewKey && !e3kit.isInitialized()) {
            setAccountMessage(t('hooks.message.errorInitEncrypt'));
            return { isOK: false };
          }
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
        // 他端末で移行済み。e3kit側にローカル鍵が残っていて台帳の現行鍵と一致すれば
        // 新ストレージへコピーして完了（古い鍵の可能性があるため必ず整合検証する）
        const exported = await e3kit.exportLocalIdentityKey(authUser.uid);
        if (exported !== undefined && (await migration.isKeyConsistentWithLedger(authUser.uid, exported.privateKey))) {
          await saveIdentityPrivateKey(authUser.uid, exported.privateKey);
          await migration.markMigrated(authUser.uid);
          setIsLoading(false);
          return { isOK: true };
        }
        setIsLoading(false);
        setAccountMessage(
          migrationState.reason === 'stale-local-key'
            ? t('hooks.message.inputNewPinRestoreStaleKey')
            : t('hooks.message.inputNewPinRestore')
        );
        setAccountFormState('restoreEncryptKey');
        return { isOK: false };
      }
      // needs-migration
      setIsLoading(false);
      if (!initE3kitOK) {
        if (initE3kitMessage === 'not-registered') {
          setAccountMessage(t('hooks.message.registEncryptPassword'));
          setAccountFormState('registEncryptPassword');
        } else if (initE3kitMessage === 'not-localkey') {
          setAccountMessage(t('hooks.message.inputEncryptPassword'));
          setAccountFormState('restoreEncryptKey');
        } else if (initE3kitMessage === 'not-backup') {
          setAccountMessage(t('hooks.message.registEncryptPassword'));
          setAccountFormState('backupEncryptPassword');
        } else {
          // Virgil に届かない（停止・障害・時間切れ）。以前の鍵は Virgil 側にしか無いので、復元も移行もできない。
          // ここで止めると未移行の利用者はアプリを使えなくなるので、確認のうえ新しい鍵の登録へ進めるようにする
          //（鍵リセットと同じ道筋。古いデータは読めなくなり、参加中のプロジェクトは再共有が要る）。
          // 一時的な障害でうっかり作り直さないよう、既定はやり直し（キャンセル）にする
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
        }
        return { isOK: false };
      }
      // e3kit健全＝端末に鍵がある未移行ユーザー（大多数）→ 移行フォームへ
      setAccountMessage(t('hooks.message.migrateEncryptPassword'));
      setAccountFormState('migrateEncryptPassword');
      return { isOK: false };
    }

    setIsLoading(true);
    const { isOK: initE3kitOK, message: initE3kitMessage } = await e3kit.initializeUser(authUser.uid);
    setIsLoading(false);
    if (!initE3kitOK) {
      if (initE3kitMessage === 'not-registered') {
        setAccountMessage(t('hooks.message.registEncryptPassword'));
        setAccountFormState('registEncryptPassword');
      } else if (initE3kitMessage === 'not-localkey') {
        setAccountMessage(t('hooks.message.inputEncryptPassword'));
        setAccountFormState('restoreEncryptKey');
      } else if (initE3kitMessage === 'not-backup') {
        setAccountMessage(t('hooks.message.registEncryptPassword'));
        setAccountFormState('backupEncryptPassword');
      } else {
        setAccountMessage(t('hooks.message.errorInitEncrypt'));
      }
      return { isOK: false };
    }
    return { isOK: true };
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
      const { isOK: signInOK, message: signInMessage, authUser } = await firebase.signInWithEmail(email, password);
      setIsLoading(false);
      if (!signInOK || authUser === undefined) {
        if (signInMessage === 'auth/signin-restricted') {
          // beforeSignIn blocking functionによる拒否（組織の契約終了・停止など）
          setAccountMessage(t('hooks.message.signinRestricted'));
          return { isOK: false, authUser: undefined };
        }
        // パスワード違い・未登録は区別しない（メールアドレスの列挙対策）
        setAccountMessage(authErrorMessage(signInMessage) ?? t('hooks.message.invalidEmailOrPassword'));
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
        e3kit.clearPublicKeyCache();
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
    e3kit.clearPublicKeyCache();
    clearPublicKeyLedgerCache();
    projectStore.clearProjectCryptoCache();
    dispatch(setUserAction(userInitialState));
    dispatch(setProjectsAction(projectsInitialState));
  }, [dispatch]);

  // 明示的ログアウト時のみ呼ぶ。ローカルの暗号化鍵一式を削除する（復号済みデータは消さない）。
  // 内部的・強制的なログアウト（フォーム中断等）で呼ぶと、旧PINを忘れたユーザーが
  // データへアクセスできなくなる事故になるため呼ばないこと。
  // uid は logout() でクリアされるため、必ず logout() より前に呼ぶこと。
  const deleteLocalEncryptKeys = useCallback(async () => {
    try {
      await e3kit.cleanupEncryptKey();
    } catch (e) {
      console.log('[deleteLocalEncryptKeys] cleanup error', e);
    }
    // cleanupはeThree未初期化だと何も消さないため、保存実体を直接削除するフォールバック
    await e3kit.purgeLocalKeys();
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
      if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined) {
        setIsLoading(true);
        const migrationState = await migration.getKeyMigrationState(user.uid);
        const isBackupStale = migrationState.state === 'needs-backup' && migrationState.reason === 'backup-stale';
        if (migrationState.state === 'migrated' || isBackupStale) {
          // 旧PINの検証を兼ねてKMSバックアップから復元し、新PINで作り直す（Virgil 側のバックアップは変えない）。
          const restoreResult = await keyBackup.restoreKeyBackup(oldPassword);
          if (!restoreResult.isOK) {
            setIsLoading(false);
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
            setIsLoading(false);
            setAccountMessage(t('hooks.message.failedUpdatePassword'));
            return { isOK: false };
          }
          // KMSが台帳より新しい世代＝他端末で鍵リセットが台帳publish前に止まっている。
          // ここで台帳の世代で作り直すと相手の新鍵のバックアップを古い鍵で消してしまうため、書く前に止める
          const ledgerKeyVersion = current?.keyVersion ?? (await migration.getLedgerKeyVersion(user.uid));
          if (ledgerKeyVersion !== undefined && restoreResult.keyVersion > ledgerKeyVersion) {
            setIsLoading(false);
            setAccountMessage(t('hooks.message.keyResetInProgressElsewhere'));
            return { isOK: false };
          }
          const createResult = await keyBackup.createKeyBackup(
            password,
            current?.privateKey ?? restoreResult.privateKey,
            current?.keyVersion ?? restoreResult.keyVersion
          );
          if (!createResult.isOK) {
            // keyknoxだけ新PINになると、KMSと旧方式でPINがずれる。KMSが成功したときだけ keyknox も変える
            setIsLoading(false);
            setAccountMessage(
              keyBackupFailureMessage(createResult.message) ?? t('hooks.message.failedUpdatePassword')
            );
            return { isOK: false };
          }
          setIsLoading(false);
          return { isOK: true };
        }
        // 未移行: 従来のkeyknox変更に続けて、新PIN(6桁)でそのまま移行する
        const { isOK: legacyOK } = await e3kit.changeEncryptPassword(oldPassword, password);
        if (!legacyOK) {
          setIsLoading(false);
          setAccountMessage(t('hooks.message.failedUpdatePassword'));
          return { isOK: false };
        }
        const migrateResult = await migration.migrateIdentityKey(user.uid, password);
        setIsLoading(false);
        if (!migrateResult.isOK) {
          setAccountMessage(
            keyBackupFailureMessage(migrateResult.message) ?? t('hooks.message.failedUpdatePassword')
          );
          return { isOK: false };
        }
        return { isOK: true };
      }
      setIsLoading(true);
      const { isOK } = await e3kit.changeEncryptPassword(oldPassword, password);
      setIsLoading(false);
      if (!isOK) {
        setAccountMessage(t('hooks.message.failedUpdatePassword'));
        return { isOK: false };
      }
      return { isOK: true };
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
    setIsLoading(true);
    if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined) {
      // 新しい鍵を端末内で作る（Virgil は使わない。Card の作り直しもしない）
      const isOK = await beginNewKeyOnDevice(user.uid);
      setIsLoading(false);
      return { isOK };
    }
    const { isOK } = await e3kit.resetEncryptKey();
    setIsLoading(false);
    if (!isOK) return { isOK: false };
    return { isOK: true };
  }, [user.uid]);

  const registEncryptPassword = useCallback(
    async (password: string) => {
      setIsLoading(true);
      // V2登録: 鍵を端末内で作り、KMSバックアップと台帳publishまで行う（Virgil の Card・keyknox は作らない）
      const { isOK } =
        ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined
          ? await migration.registerIdentityV2(user.uid, password)
          : await e3kit.registEncrypt(password);
      setIsLoading(false);
      if (!isOK) return { isOK: false };
      return { isOK: true };
    },
    [user.uid]
  );

  const migrateEncryptKey = useCallback(
    async (password: string) => {
      if (user.uid === undefined) return { isOK: false };
      setIsLoading(true);
      // 移行は「これまでのPINをそのまま使う」運用のため、打ち間違い・記憶違いのPINで
      // バックアップが作られないようkeyknoxと照合する。不一致でも、旧PINを忘れたユーザーが
      // 移行できなくならないよう、確認の上で入力したPINのまま続行できる
      const verifyResult = await e3kit.verifyEncryptPassword(password);
      if (!verifyResult.isOK && verifyResult.message === 'wrong-password') {
        setIsLoading(false);
        const proceed = await ConfirmAsync(t('hooks.confirm.migrateEncryptPinMismatch'));
        if (!proceed) {
          setAccountMessage(t('hooks.message.migrateEncryptPassword'));
          return { isOK: false };
        }
        setIsLoading(true);
      }
      // 照合の通信エラー等はベストエフォート扱いで続行し、移行本体の失敗で拾う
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
    async (password: string): Promise<{ isOK: boolean; needsMigration?: boolean; retry?: boolean }> => {
      if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined) {
        // モードはサーバー真実で毎回判定する（フォームへの入口がログイン経由とは限らないため）:
        // 移行済み=移行後のPINでKMSバックアップから復元 / 未移行=旧PINでkeyknoxから復元
        setIsLoading(true);
        const statusResult = await keyBackup.getKeyBackupStatus();
        const migratedOnServer = statusResult.isOK && statusResult.status.exists;
        if (migratedOnServer) {
          // 誤PINはフォームに留まって再試行できる（retry=true）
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
                : t('hooks.message.failMigrateEncryptKey')
            );
            return { isOK: false, retry: true };
          }
          return { isOK: true };
        }
        const { isOK: legacyOK, message: legacyMessage } = await e3kit.restoreEncryptKey(password);
        if (!legacyOK) {
          setIsLoading(false);
          // 誤PIN・通信エラーともログアウトせずフォームに留まって再試行できるようにする。
          // 離脱はpressCloseで可能で、鍵なしログイン状態はnot-localkey判定で再度復元フォームへ誘導される
          setAccountMessage(
            legacyMessage === 'wrong-password'
              ? t('hooks.message.backupWrongPin')
              : t('hooks.message.failRestoreEncryptKey')
          );
          return { isOK: false, retry: true };
        }
        // 旧PINで復元できた＝PIN検証済みなので、同じPINでそのまま新方式へ移行する（フォーム省略）。
        // 移行に失敗した場合のみ移行フォームへ誘導して再試行できるようにする
        const migrateResult = await migration.migrateIdentityKey(user.uid, password);
        setIsLoading(false);
        if (!migrateResult.isOK) {
          console.log('[restoreEncryptKey] migrate failed', migrateResult.message);
          return { isOK: true, needsMigration: true };
        }
        return { isOK: true };
      }
      setIsLoading(true);
      const { isOK, message } = await e3kit.restoreEncryptKey(password);
      setIsLoading(false);
      if (!isOK) {
        setAccountMessage(
          message === 'wrong-password' ? t('hooks.message.backupWrongPin') : t('hooks.message.failRestoreEncryptKey')
        );
        return { isOK: false, retry: true };
      }
      return { isOK: true };
    },
    [user.uid]
  );

  const backupEncryptPassword = useCallback(
    async (password: string) => {
      setIsLoading(true);
      if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined) {
        // 鍵リセット・登録の中断後の続き: 端末の新しい鍵を、このPINでKMSへバックアップして台帳へ載せる。
        // 鍵が変わっていれば台帳は自動でkeyVersion+1・旧世代をhistoryへ退避する。
        // Virgil 側（keyknox）のバックアップは作らない
        const migrateResult = await migration.migrateIdentityKey(user.uid, password);
        setIsLoading(false);
        if (!migrateResult.isOK) {
          return { isOK: false, message: keyBackupFailureMessage(migrateResult.message) };
        }
        return { isOK: true };
      }
      const { isOK } = await e3kit.backupEncryptKey(password);
      setIsLoading(false);
      if (!isOK) return { isOK: false };
      return { isOK: true };
    },
    [user.uid]
  );

  const cleanupEncryptKey = useCallback(async () => {
    await e3kit.cleanupEncryptKey();
  }, []);

  const deleteAllProjects = useCallback(async () => {
    if (!isLoggedIn(user)) {
      return { isOK: false, message: t('hooks.message.pleaseLogin') };
    }

    // アカウント削除のクリーンアップではアーカイブ済みも対象にする（E3Kitグループ削除の漏れを防ぐ）。
    const {
      isOK: isProjectsOK,
      message: getProjectsMessage,
      projects,
    } = await projectStore.getAllProjects(user.uid, true, true);
    if (!isProjectsOK || projects === undefined) {
      return { isOK: false, message: getProjectsMessage };
    }
    //ToDo useE3kitGroup使う？
    for (const project of projects) {
      const participants = project.membersUid.filter((v) => v !== project.ownerUid);
      if (participants.length > 0) {
        await e3kit.deleteGroupMembers(project.id, project.ownerUid, participants);
      }
      const { isOK: deleteGroupOK } = await e3kit.deleteGroup(project.id);
      // 失敗してもプロジェクト本体の削除は続ける（残るのはクラウドのグループチケットのみ）。掃除漏れの手がかりに残す
      // eslint-disable-next-line no-console
      if (!deleteGroupOK) console.log('[deleteAllProjects] failed to delete group', project.id);
    }

    // Storage Rulesがprojectドキュメントを参照するため、ドキュメント削除より先にStorageを削除する。
    // getAllProjectsは復号失敗プロジェクトを除外するため、IDはクエリで直接取得して漏れを防ぐ。
    const { isOK: idsOK, message: idsMessage, ids: ownedProjectIds } = await projectStore.getOwnedProjectIds(user.uid);
    if (!idsOK || ownedProjectIds === undefined) {
      return { isOK: false, message: idsMessage };
    }
    const { isOK: photoOK, message: photoMessage } = await projectStorage.deleteAllProjectStorageData(
      ownedProjectIds
    );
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
      // プロジェクト（Virgilグループを含む）を先に消す。鍵を先に消すと、(1) 通信エラーでプロジェクト削除が
      // 失敗したとき鍵だけ消えて本人の所有プロジェクトが恒久的に読めなくなる、(2) ローカル鍵が無くなった後の
      // グループ削除が必ず失敗してチケットがクラウドに残る、(3) getAllProjects が復号できず列挙から漏れる
      setIsLoading(true);
      const { isOK: deleteProjectOK } = await deleteAllProjects();
      setIsLoading(false);
      if (!deleteProjectOK) {
        setAccountMessage(t('hooks.message.failDeleteProject'));
        return { isOK: false };
      }
      // 鍵の削除と deleteKeyData の callable は認証が要るため、アカウント削除の直前に置く
      setIsLoading(true);
      // Virgil 側の鍵（Card・keyknoxバックアップ）の削除。新しい仕組みで登録した利用者には Card が無く必ず失敗し、
      // Virgil が止まっていても失敗する。残るのは公開鍵と本人にしか開けないバックアップだけなので、止めずに続ける
      // Virgil が応答しないときに退会を待たせ続けないよう、時間を区切る
      const { isOK: virgilKeyOK } = await withTimeout(e3kit.deleteEncryptKey(), 15000).catch(() => ({ isOK: false }));
      const encryptKeyOK = virgilKeyOK || (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION);
      setIsLoading(false);
      if (!encryptKeyOK) {
        setAccountMessage(t('hooks.message.failDeleteEncryptKey'));
        return { isOK: false };
      }
      if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && user.uid !== undefined) {
        // 新方式の鍵データも削除（台帳・KMSバックアップはRulesでクライアント削除不可のためFunctions経由）。
        // 失敗しても残るのは公開鍵と本人にしか開けない暗号化blobのみなので、アカウント削除は続行する
        await keyBackup.deleteKeyData();
        await deleteIdentityPrivateKey(user.uid);
        await deletePendingIdentityPrivateKey(user.uid);
        await migration.clearMigratedMarker(user.uid);
        await migration.clearKeyResetPending(user.uid);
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
    cleanupEncryptKey,
    resetEncryptKey,
    deleteAllProjects: deleteAllProjectsWithLoading,
  } as const;
};
