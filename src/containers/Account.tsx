import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useDispatch, useStore } from 'react-redux';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import Account from '../components/pages/Account';
import { AccountContext } from '../contexts/Account';
import { useAccount } from '../hooks/useAccount';
import { useEncryptKeyResetConfirm } from '../hooks/useEncryptKeyResetConfirm';
import { useSingleFlight } from '../hooks/useSingleFlight';
import { signInGoogleDrive } from '../lib/googledrive/auth';
import { setGoogleDriveConnectedEmailAction } from '../modules/googleDrive';
import { t } from '../i18n/config';
import { stopTrackingBeforeForcedLogout } from '../utils/trackingLeaveGuard';
import { Props_Account } from '../routes';
import { RootState } from '../store';
import { editSettingsAction } from '../modules/settings';
import { useProject } from '../hooks/useProject';
import { isOtherUsersProjectOpen, resolveProjectSessionUid } from '../utils/projectSession';
import { backupBeforeReplace } from '../utils/backupBeforeReplace';
import { FUNC_MFA_LOGIN_PROMPT } from '../constants/AppConstants';
import { promptSecondFactorEnrollAfterLogin } from './secondFactorEnrollFlow';

export default function AccountContainers({ navigation, route }: Props_Account) {
  const dispatch = useDispatch();
  const store = useStore<RootState>();
  const { clearProject } = useProject();
  const {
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
    logout: logoutAccount,
    signUp,
    updateUserProfile,
    changeUserPassword,
    resetUserPassword,
    deleteUserAccount,
    changeEncryptPassword,
    registEncryptPassword,
    backupEncryptPassword,
    migrateEncryptKey,
    restoreEncryptKey,
    resetEncryptKey,
    deleteAllProjects,
  } = useAccount();
  const confirmEncryptKeyReset = useEncryptKeyResetConfirm();

  // この画面のログアウトはどれも取りやめられない（キー登録の中断・失敗、退会など）。軌跡を記録中なら、
  // 確認ではなく通知を出して止め、ログアウトする前の名義・プロジェクトへ保存する（別の名義で保存させない）。
  // この経路のログアウトは手元のデータを消さないので、保存した軌跡は再ログイン後にアップロードできる
  const logout = useCallback(async () => {
    await stopTrackingBeforeForcedLogout();
    // 開いたままのプロジェクトが誰のものかを残す。次に別の人がログインしたら閉じるかを尋ねる（A-M1）
    const { settings, user: currentUser } = store.getState();
    const sessionUid = resolveProjectSessionUid(settings, currentUser.uid);
    if (sessionUid !== undefined && settings.projectSessionUid !== sessionUid) {
      dispatch(editSettingsAction({ projectSessionUid: sessionUid }));
    }
    await logoutAccount();
  }, [dispatch, logoutAccount, store]);

  // 取りやめられないログアウトやセッション切れの後は、前の人のプロジェクトが開いたまま残る。別の人がそのまま
  // 入ると、前の人の役割の表示・位置共有・未送信データを引き継ぐので、閉じてよいか尋ねる（A-M1）。同じ人なら今のまま
  const confirmBeforeSwitchUser = useCallback(
    async (uid: string) => {
      const { settings, user: currentUser } = store.getState();
      if (!isOtherUsersProjectOpen(settings, currentUser.uid, uid)) return true;
      const backupNote = Platform.OS === 'web' ? '' : `\n${t('Account.confirm.closeOtherUserProjectBackupNote')}`;
      const ok = await ConfirmAsync(
        `${t('Account.confirm.closeOtherUserProject', { name: settings.projectName ?? '' })}${backupNote}`
      );
      if (!ok) return false;
      // 確認文で「バックアップされる」と伝えているので、作れなかったときは閉じる前に続けるかを尋ねる（永続化監査 S-L2）
      if (!(await backupBeforeReplace(store.getState(), 'projectClose'))) return false;
      clearProject();
      return true;
    },
    [clearProject, store]
  );

  useEffect(() => {
    // パラメータが存在する場合のみ処理（無限ループ防止）
    if (route.params?.accountFormState !== undefined || route.params?.message !== undefined) {
      setAccountFormState(route.params?.accountFormState ?? 'loginUserAccount');
      setAccountMessage(route.params?.message ?? '');
      navigation.setParams({ accountFormState: undefined, message: undefined });
    }
  }, [navigation, route.params?.accountFormState, route.params?.message, setAccountFormState, setAccountMessage]);

  const pressLoginUserAccount = useCallback(
    async (email: string, password: string) => {
      const checkEmailResult = checkEmail(email);
      if (!checkEmailResult.isOK) return;
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const loginResult = await login(email, password, { beforeSwitchUser: confirmBeforeSwitchUser });
      if (!loginResult.isOK || loginResult.authUser === undefined) return;
      // 鍵の確認（PINの入力へ進むことが多い）より前に聞く。後ろだと、PINの画面へ移った人には出せない
      if (FUNC_MFA_LOGIN_PROMPT) await promptSecondFactorEnrollAfterLogin();
      const initializeEncriptResult = await initializeEncript(loginResult.authUser);
      if (!initializeEncriptResult.isOK) return;
      setAccountMessage('');
      navigation.navigate('Projects');
    },
    [checkEmail, checkPassword, confirmBeforeSwitchUser, initializeEncript, login, navigation, setAccountMessage]
  );

  const pressSignupUserAccount = useCallback(
    async (email: string, password: string) => {
      const checkEmailResult = checkEmail(email);
      if (!checkEmailResult.isOK) return;
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const signUpResult = await signUp(email, password);
      if (!signUpResult.isOK) return;
      const sendConfirmEMailResult = await sendConfirmEMail();
      if (!sendConfirmEMailResult.isOK) return;
      setAccountMessage('');

      await AlertAsync(t('Account.alert.activate'));
      if (Platform.OS === 'web') {
        //同一画面のためnavigateでは再マウントされない。フォーム状態を直接切り替える。
        setAccountFormState('loginUserAccount');
        setAccountMessage(t('Account.message.signupSent'));
      } else {
        navigation.navigate('Home');
      }
    },
    [checkEmail, checkPassword, navigation, sendConfirmEMail, setAccountFormState, setAccountMessage, signUp]
  );

  const pressResetUserPassword = useCallback(
    async (email: string) => {
      const checkEmailResult = checkEmail(email);
      if (!checkEmailResult.isOK) return;
      const resetUserPasswordResult = await resetUserPassword(email);
      if (!resetUserPasswordResult.isOK) return;
      setAccountMessage('');
      await AlertAsync(t('Account.alert.resetPassword'));
      setAccountFormState('loginUserAccount');
      setAccountMessage(t('Account.message.resetPasswordSent'));
    },
    [checkEmail, resetUserPassword, setAccountFormState, setAccountMessage]
  );

  const navigateToPrevious = useCallback(() => {
    if (route.params?.previous === 'AccountSettings') {
      navigation.navigate('AccountSettings', { previous: 'Home' });
    } else if (route.params?.previous === 'Projects') {
      navigation.navigate('Projects');
    } else {
      navigation.navigate('Home');
    }
  }, [navigation, route.params?.previous]);

  const pressClose = useCallback(async () => {
    //ログイン直後の暗号化キー復元も中断=ログアウト。キー無しのままだとログインできたように
    //見えて（アカウントアイコンが変わる）実際は何も復号できない。
    //復帰セッション（Projectsから誘導）は既にログイン済みが正しい状態なので対象外
    const isLoginFlowRestore = accountFormState === 'restoreEncryptKey' && route.params?.previous !== 'Projects';
    if (
      accountFormState === 'registEncryptPassword' ||
      accountFormState === 'backupEncryptPassword' ||
      accountFormState === 'migrateEncryptPassword' ||
      isLoginFlowRestore
    ) {
      // 暗号化キーの登録・更新・復元はスキップ不可（中断=ログアウト）
      await AlertAsync(
        accountFormState === 'migrateEncryptPassword'
          ? t('Account.alert.migrateEncryptKeyRequired')
          : isLoginFlowRestore
            ? t('Account.alert.restoreEncryptKeyRequired')
            : t('Account.alert.registEncryptKey')
      );
      await logout();
      //ログアウト済みのためAccountSettingsには戻さない
      if (Platform.OS === 'web') {
        setAccountFormState('loginUserAccount');
        setAccountMessage('');
      } else {
        navigation.navigate('Home');
      }
      return;
    }
    navigateToPrevious();
  }, [
    accountFormState,
    logout,
    navigateToPrevious,
    navigation,
    route.params?.previous,
    setAccountFormState,
    setAccountMessage,
  ]);

  const pressUpdateUserProfile = useCallback(
    async (displayName: string, photoURL: string) => {
      const checkProfileResult = checkProfile(displayName, photoURL);
      if (!checkProfileResult.isOK) return;
      const updateUserProfileResult = await updateUserProfile(displayName, photoURL);
      if (!updateUserProfileResult.isOK) return;
      setAccountMessage('');
      await AlertAsync(t('Account.alert.updateUserProfile'));
      navigateToPrevious();
    },
    [checkProfile, navigateToPrevious, setAccountMessage, updateUserProfile]
  );

  const pressChangeUserPassword = useCallback(
    async (oldPassword: string, password: string) => {
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const { isOK } = await changeUserPassword(oldPassword, password);
      if (!isOK) return;
      setAccountMessage('');
      await AlertAsync(t('Account.alert.changeUserPassword'));
      navigateToPrevious();
    },
    [changeUserPassword, checkPassword, navigateToPrevious, setAccountMessage]
  );

  const pressChangeEncryptPassword = useCallback(
    async (oldPassword: string, password: string) => {
      const checkEncryptPasswordResult = checkNewEncryptPassword(password);
      if (!checkEncryptPasswordResult.isOK) return;
      const { isOK } = await changeEncryptPassword(oldPassword, password);
      if (!isOK) return;
      setAccountMessage('');
      await AlertAsync(t('Account.alert.changeEncryptPassword'));
      navigateToPrevious();
    },
    [changeEncryptPassword, checkNewEncryptPassword, navigateToPrevious, setAccountMessage]
  );

  const pressRestoreEncryptKey = useCallback(
    async (password: string) => {
      const checkEncryptPasswordResult = checkEncryptPassword(password);
      if (!checkEncryptPasswordResult.isOK) return;
      const { isOK, retry } = await restoreEncryptKey(password);
      if (!isOK) {
        // 復元失敗は誤PIN・通信エラーともフォームに留まって再試行できる（メッセージはフック側でセット済み）
        if (retry) return;
        setAccountMessage('');
        await AlertAsync(t('Account.alert.FailRestoreEncryptKey'));
        await logout();
        // ログアウト後にフォームが残ると、ログアウト状態のまま復元操作ができてしまうため必ずリセットする
        setAccountFormState('loginUserAccount');
        if (Platform.OS !== 'web') navigation.navigate('Home');
        return;
      }
      setAccountMessage('');
      // ログインの流れでは何も出さない（利用者には「PINを入れてログインした」だけで、復元と言われても伝わらない）。
      // プロジェクト系画面から来た場合だけ、一覧へ戻して開き直しを促す
      if (route.params?.previous === 'Projects') {
        await AlertAsync(t('Account.alert.restoreEncryptKeySuccessOpenProject'));
      }
      navigateToPrevious();
    },
    [
      checkEncryptPassword,
      logout,
      navigateToPrevious,
      navigation,
      restoreEncryptKey,
      route.params?.previous,
      setAccountFormState,
      setAccountMessage,
    ]
  );

  const pressMigrateEncryptPassword = useCallback(
    async (password: string) => {
      // 古くなったバックアップの作り直し。これまでのPINをそのまま使えるよう旧4桁も受け付ける（新規設定・自発変更は6桁強制のまま）
      const checkEncryptPasswordResult = checkEncryptPassword(password);
      if (!checkEncryptPasswordResult.isOK) return;
      const { isOK } = await migrateEncryptKey(password);
      // 失敗時はメッセージ表示済み・フォームに留まって再試行できる
      if (!isOK) return;
      setAccountMessage('');
      await AlertAsync(t('Account.alert.migrateEncryptKey'));
      navigation.navigate('Projects');
    },
    [checkEncryptPassword, migrateEncryptKey, navigation, setAccountMessage]
  );

  const pressRegistEncryptPassword = useCallback(
    async (password: string) => {
      const checkEncryptPasswordResult = checkNewEncryptPassword(password);
      if (!checkEncryptPasswordResult.isOK) return;
      const { isOK } = await registEncryptPassword(password);

      setAccountMessage('');
      if (!isOK) {
        await AlertAsync(t('Account.alert.FailRegistEncryptPassword'));
        await logout();
        // ログアウト後にフォームが残らないようにリセットする
        setAccountFormState('loginUserAccount');
        if (Platform.OS !== 'web') navigation.navigate('Home');
      } else {
        navigation.navigate('Home');
      }
    },
    [checkNewEncryptPassword, logout, navigation, registEncryptPassword, setAccountFormState, setAccountMessage]
  );

  const pressBackupEncryptPassword = useCallback(
    async (password: string) => {
      const checkEncryptPasswordResult = checkNewEncryptPassword(password);
      if (!checkEncryptPasswordResult.isOK) return;
      const { isOK, retry, message } = await backupEncryptPassword(password);
      // PINの再入力・鍵リセットのやり直しができるようフォームに留まる（メッセージは設定済み）
      if (!isOK && retry) return;
      setAccountMessage('');
      if (!isOK) {
        await AlertAsync(message ?? t('Account.alert.FailBackupEncryptPassword'));
        await logout();
        // ログアウト後にフォームが残らないようにリセットする
        setAccountFormState('loginUserAccount');
        if (Platform.OS !== 'web') navigation.navigate('Home');
      } else {
        await AlertAsync(t('Account.alert.backupEncryptPassword'));
        await logout();
        if (Platform.OS === 'web') {
          //同一画面のためnavigateでは再マウントされない。フォーム状態を直接切り替える。
          setAccountFormState('loginUserAccount');
        } else {
          navigation.navigate('Home');
        }
      }
    },
    [backupEncryptPassword, checkNewEncryptPassword, logout, navigation, setAccountFormState, setAccountMessage]
  );

  const pressResetEncryptKey = useCallback(
    async (password: string) => {
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const checkUserPasswordResult = await checkUserPassword(password);
      if (!checkUserPasswordResult.isOK) return;
      const { isOK } = await resetEncryptKey(password);
      setAccountMessage('');
      if (!isOK) {
        await AlertAsync(t('Account.alert.FailResetEncryptKey'));
      } else {
        await AlertAsync(t('Account.alert.resetEncryptKey'));
        //リセット後に暗号化キーをバックアップする。
        setAccountFormState('backupEncryptPassword');
      }
    },
    [checkPassword, checkUserPassword, resetEncryptKey, setAccountFormState, setAccountMessage]
  );

  const pressDeleteUserAccount = useCallback(
    async (password: string) => {
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const checkUserPasswordResult = await checkUserPassword(password);
      if (!checkUserPasswordResult.isOK) return;

      const { isOK } = await deleteUserAccount(password);
      setAccountMessage('');
      if (!isOK) {
        await AlertAsync(t('Account.alert.FailDeleteUserAccount'));
      } else {
        await AlertAsync(t('Account.alert.deleteUserAccount'));
        await logout();
        if (Platform.OS === 'web') {
          //同一画面のためnavigateでは再マウントされない。フォーム状態を直接切り替える。
          setAccountFormState('loginUserAccount');
        } else {
          navigation.navigate('Home');
        }
      }
    },
    [checkPassword, checkUserPassword, deleteUserAccount, logout, navigation, setAccountFormState, setAccountMessage]
  );

  const pressDeleteAllProjects = useCallback(
    async (password: string) => {
      const checkPasswordResult = checkPassword(password);
      if (!checkPasswordResult.isOK) return;
      const checkUserPasswordResult = await checkUserPassword(password);
      if (!checkUserPasswordResult.isOK) return;
      const { isOK, message } = await deleteAllProjects(password);
      setAccountMessage('');
      if (!isOK) {
        await AlertAsync(message);
      } else {
        await AlertAsync(t('Account.alert.deleteAllProjects'));
        navigateToPrevious();
      }
    },
    [checkPassword, checkUserPassword, deleteAllProjects, navigateToPrevious, setAccountMessage]
  );

  const connectGoogle = useCallback(async () => {
    const result = await signInGoogleDrive();
    if (!result.isOK) {
      if (result.message === 'cancelled') return;
      const message =
        result.message === 'scope-denied'
          ? t('hooks.message.googleDriveScopeDenied')
          : t('hooks.message.googleDriveConnectFailed');
      await AlertAsync(message);
      return;
    }
    dispatch(setGoogleDriveConnectedEmailAction(result.email));
    setAccountMessage('');
    navigation.navigate('Home');
  }, [dispatch, navigation, setAccountMessage]);
  // Webではポップアップの裏で元の画面を押せる。重ねて押すと2回目が処理中のトークン要求に当たり、
  // 1回目は成功するのに「接続できませんでした」が出る。iOSはLoading表示がサインイン画面と衝突するため出さない
  const { run: pressConnectGoogle } = useSingleFlight(connectGoogle);

  const changeLoginForm = useCallback(() => {
    setAccountMessage('');
    setAccountFormState('loginUserAccount');
  }, [setAccountFormState, setAccountMessage]);

  const changeSelectLoginMethodForm = useCallback(() => {
    setAccountMessage('');
    setAccountFormState('selectLoginMethod');
  }, [setAccountFormState, setAccountMessage]);

  const changeResetForm = useCallback(() => {
    setAccountMessage(t('Account.message.inputMail'));
    setAccountFormState('resetUserPassword');
  }, [setAccountFormState, setAccountMessage]);

  const changeSignUpForm = useCallback(() => {
    setAccountMessage('');
    setAccountFormState('signupUserAccount');
  }, [setAccountFormState, setAccountMessage]);

  // 暗号化キーの登録（バックアップ）画面が、中断した登録の続きかどうか。画面に入ったときの案内文で見分ける
  //（入力の失敗などで案内文が変わっても、入ったときの判定を保つ）。
  // 続き: 鍵リセット後のバックアップ未完了 / 登録を途中でやめた復帰セッション
  // 新規: 鍵をリセットした直後（案内文なし）/ 以前の方式の鍵しか無い人の登録
  const [isResumingKeyBackup, setIsResumingKeyBackup] = useState(false);
  const previousFormStateRef = useRef(accountFormState);
  useEffect(() => {
    if (previousFormStateRef.current === accountFormState) return;
    previousFormStateRef.current = accountFormState;
    setIsResumingKeyBackup(
      accountFormState === 'backupEncryptPassword' &&
        [t('hooks.message.resumeKeyBackupAfterReset'), t('hooks.message.registEncryptPassword')].includes(
          accountMessage
        )
    );
  }, [accountFormState, accountMessage]);

  const changeResetEncryptForm = useCallback(async () => {
    const ret = await confirmEncryptKeyReset();
    if (!ret) return;
    setAccountMessage(t('Account.message.inputPassword'));
    setAccountFormState('resetEncryptKey');
  }, [confirmEncryptKeyReset, setAccountFormState, setAccountMessage]);

  return (
    <AccountContext.Provider
      value={{
        user,
        accountFormState,
        message: accountMessage,
        isLoading,
        pressLoginUserAccount,
        pressClose,
        pressResetUserPassword,
        pressSignupUserAccount,
        pressUpdateUserProfile,
        pressChangeUserPassword,
        pressDeleteUserAccount,
        pressChangeEncryptPassword,
        pressRestoreEncryptKey,
        pressRegistEncryptPassword,
        pressBackupEncryptPassword,
        pressMigrateEncryptPassword,
        pressResetEncryptKey,
        pressDeleteAllProjects,
        changeSignUpForm,
        changeResetPasswordForm: changeResetForm,
        changeResetEncryptForm,
        isResumingKeyBackup,
        changeLoginForm,
        changeSelectLoginMethodForm,
        pressConnectGoogle,
      }}
    >
      <Account />
    </AccountContext.Provider>
  );
}
