import React, { useCallback, useState } from 'react';
import { Linking } from 'react-native';
import { shallowEqual, useSelector } from 'react-redux';
import { AlertAsync, ChoiceAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import AccountSettings from '../components/pages/AccountSettings';
import { t } from '../i18n/config';
import { RootState } from '../store';
import { Props_AccountSettings } from '../routes';
import { useEncryptKeyResetConfirm } from '../hooks/useEncryptKeyResetConfirm';
import { AccountSettingsContext } from '../contexts/AccountSettings';
import { isClaudeConnectorAllowed, setClaudeConnectorAllowed } from '../lib/connector/permission';
import { CLAUDE_DESKTOP_DOWNLOAD_URL, downloadConnectorExtension } from '../lib/connector/extension';
import * as mfa from '../lib/firebase/mfa';
import { TextPromptAsync } from '../components/molecules/TextPromptAsync';
import { TotpSecretView } from '../components/molecules/TotpSecretView';
import { toE164Japan } from '../utils/phoneNumber';

export default function AccountSettingsContainers({ navigation }: Props_AccountSettings) {
  const projectId = useSelector((state: RootState) => state.settings.projectId, shallowEqual);
  const confirmEncryptKeyReset = useEncryptKeyResetConfirm();
  const uid = useSelector((state: RootState) => state.user.uid, shallowEqual);
  const [claudeConnectorAllowed, setClaudeConnectorAllowedState] = useState(() => isClaudeConnectorAllowed(uid));
  const [claudeConnectorVisible, setClaudeConnectorVisible] = useState(false);

  const pressUpdateUserProfile = useCallback(() => {
    navigation.navigate('Account', { accountFormState: 'updateUserProfile', previous: 'AccountSettings' });
  }, [navigation]);
  const pressChangeUserPassword = useCallback(() => {
    navigation.navigate('Account', { accountFormState: 'changeUserPassword', previous: 'AccountSettings' });
  }, [navigation]);

  const pressChangeEncryptPassword = useCallback(() => {
    navigation.navigate('Account', { accountFormState: 'changeEncryptPassword', previous: 'AccountSettings' });
  }, [navigation]);

  const pressResetEncryptKey = useCallback(async () => {
    const ret = await confirmEncryptKeyReset();
    if (ret) {
      navigation.navigate('Account', {
        accountFormState: 'resetEncryptKey',
        message: t('AccountSettings.message.resetEncryptKey'),
        previous: 'AccountSettings',
      });
    }
  }, [confirmEncryptKeyReset, navigation]);

  const pressDeleteUserAccount = useCallback(async () => {
    // 削除で開いているプロジェクトも消えるが、続くログアウトは手元を閉じないので、消えたプロジェクトが名前とボタンごと
    // 残ってエラーが続く。全プロジェクト削除と同じく閉じてから実行させる（他人のプロジェクトの未送信データも捨てずに済む）
    if (projectId !== undefined) {
      await AlertAsync(t('AccountSettings.alert.deleteUserAccount'));
      return;
    }
    const ret = await ConfirmAsync(t('AccountSettings.confirm.deleteUserAccount'));
    if (ret) {
      navigation.navigate('Account', {
        accountFormState: 'deleteUserAccount',
        message: t('AccountSettings.message.deleteUserAccount'),
        previous: 'AccountSettings',
      });
    }
  }, [navigation, projectId]);

  const pressDeleteAllProjects = useCallback(async () => {
    if (projectId !== undefined) {
      await AlertAsync(t('AccountSettings.alert.deleteAllProjects'));
      return;
    }
    const ret = await ConfirmAsync(t('AccountSettings.confirm.deleteAllProjects'));
    if (ret) {
      navigation.navigate('Account', {
        accountFormState: 'deleteAllProjects',
        message: t('AccountSettings.message.deleteAllProjects'),
        previous: 'AccountSettings',
      });
    }
  }, [navigation, projectId]);

  /**
   * 二段階認証。登録済みの要素と今のログインの状態を見せ、未登録の要素（認証アプリ・SMS）があれば登録へ進む。
   * 両方の登録を勧める設計なので、片方だけ登録済みのときは残りの登録を聞く
   */
  const pressSecondFactor = useCallback(async () => {
    const status = await mfa.getSecondFactorStatus();
    const enrolledKinds = status.enrolled.map((f) => f.kind);
    const hasTotp = enrolledKinds.includes('totp');
    const hasSms = enrolledKinds.includes('sms');
    const title = t('AccountSettings.second_factor.text');
    let useTotp: boolean;
    if (status.enrolled.length > 0) {
      // 状態と、できる操作を1枚で見せる（お知らせと確認を続けて出すと、何を聞かれているのか分からない）
      const factors = status.enrolled
        .map((f) => (f.kind === 'sms' ? `SMS ${f.label}` : t('AccountSettings.second_factor.totpName')))
        .join(' / ');
      const session = t(
        status.signedInWith !== undefined
          ? 'AccountSettings.second_factor.sessionVerified'
          : 'AccountSettings.second_factor.sessionNotVerified'
      );
      const both = hasTotp && hasSms;
      const message =
        t('AccountSettings.second_factor.status', { factors, session }) +
        (both ? '' : `\n\n${t('AccountSettings.second_factor.backupHint')}`);
      const choice = await ChoiceAsync<'add' | 'removeTotp' | 'removeSms'>(
        title,
        message,
        both
          ? [
              { key: 'removeTotp', text: t('AccountSettings.second_factor.removeTotp'), destructive: true },
              { key: 'removeSms', text: t('AccountSettings.second_factor.removeSms'), destructive: true },
            ]
          : [
              { key: 'add', text: t(`AccountSettings.second_factor.${hasTotp ? 'addSms' : 'addTotp'}`) },
              {
                key: hasTotp ? 'removeTotp' : 'removeSms',
                text: t('AccountSettings.second_factor.unenroll'),
                destructive: true,
              },
            ],
        t('AccountSettings.second_factor.close')
      );
      if (choice === undefined) return;
      if (choice !== 'add') {
        const target = status.enrolled.find((f) => f.kind === (choice === 'removeTotp' ? 'totp' : 'sms'));
        if (target === undefined) return;
        const name = target.kind === 'sms' ? 'SMS' : t('AccountSettings.second_factor.totpName');
        const remove = await ConfirmAsync(t('AccountSettings.second_factor.confirmUnenroll', { target: name }), {
          true: t('AccountSettings.second_factor.unenroll'),
          false: t('AccountSettings.second_factor.keep'),
        });
        if (!remove) return;
        const removed = await mfa.unenrollSecondFactor(target.id);
        await AlertAsync(
          removed.isOK
            ? t('AccountSettings.second_factor.unenrolled')
            : removed.message === 'auth/requires-recent-login'
              ? t('AccountSettings.second_factor.requiresRecentLogin')
              : t('AccountSettings.second_factor.failed', { code: removed.message })
        );
        return;
      }
      useTotp = !hasTotp;
    } else {
      const method = await ChoiceAsync<'totp' | 'sms'>(title, t('AccountSettings.second_factor.chooseMethod'), [
        { key: 'totp', text: t('hooks.confirm.secondFactorTotp') },
        { key: 'sms', text: t('hooks.confirm.secondFactorSms') },
      ]);
      if (method === undefined) return;
      useTotp = method === 'totp';
    }
    const failMessage = (code: string) =>
      code === 'auth/requires-recent-login'
        ? t('AccountSettings.second_factor.requiresRecentLogin')
        : code === 'auth/invalid-verification-code'
          ? t('hooks.message.secondFactorWrongCode')
          : t('AccountSettings.second_factor.enrollFailed', { code });

    // どちらも、登録できたら true を返す（失敗の理由はここで知らせる。取り消しは黙って false）
    const enrollTotp = async (): Promise<boolean> => {
      const started = await mfa.startTotpEnrollment();
      if (!started.isOK) {
        await AlertAsync(failMessage(started.message));
        return false;
      }
      const code = await TextPromptAsync({
        title: t('AccountSettings.second_factor.promptTotpEnroll'),
        keyboardType: 'number-pad',
        content: <TotpSecretView qrCodeUrl={started.qrCodeUrl} secretKey={started.secretKey} />,
      });
      if (code === undefined) return false;
      const finished = await mfa.finishTotpEnrollment(code);
      if (!finished.isOK) await AlertAsync(failMessage(finished.message));
      return finished.isOK;
    };
    const enrollSms = async (): Promise<boolean> => {
      const input = await TextPromptAsync({
        title: t('AccountSettings.second_factor.promptPhone'),
        placeholder: '09012345678',
        keyboardType: 'phone-pad',
      });
      if (input === undefined) return false;
      const phoneNumber = toE164Japan(input);
      if (phoneNumber === undefined) {
        await AlertAsync(t('AccountSettings.second_factor.invalidPhone'));
        return false;
      }
      const started = await mfa.startSmsEnrollment(phoneNumber);
      if (!started.isOK) {
        await AlertAsync(failMessage(started.message));
        return false;
      }
      const code = await TextPromptAsync({
        title: t('hooks.message.secondFactorPrompt', { target: phoneNumber }),
        keyboardType: 'number-pad',
        oneTimeCode: true,
      });
      if (code === undefined) return false;
      const finished = await mfa.finishSmsEnrollment(code);
      if (!finished.isOK) await AlertAsync(failMessage(finished.message));
      return finished.isOK;
    };

    if (!(useTotp ? await enrollTotp() : await enrollSms())) return;
    if (useTotp ? hasSms : hasTotp) {
      await AlertAsync(t('AccountSettings.second_factor.enrolledBoth'));
      return;
    }
    // 1つ目を登録した直後に、予備も続けて登録してもらう。片方だけだと、機種変更や紛失で自分では戻れなくなり、
    // 運営者による解除（本人確認が要る）しか手がなくなる。断ることはできる
    const addBackup = await ConfirmAsync(
      t(`AccountSettings.second_factor.${useTotp ? 'enrolledAskSms' : 'enrolledAskTotp'}`),
      {
        true: t(`AccountSettings.second_factor.${useTotp ? 'addSms' : 'addTotp'}`),
        false: t('AccountSettings.second_factor.later'),
      }
    );
    if (!addBackup) return;
    if (useTotp ? await enrollSms() : await enrollTotp()) {
      await AlertAsync(t('AccountSettings.second_factor.enrolledBoth'));
    }
  }, []);

  const pressOpenClaudeConnector = useCallback(() => setClaudeConnectorVisible(true), []);
  const pressCloseClaudeConnector = useCallback(() => setClaudeConnectorVisible(false), []);

  const pressOpenClaudeDownload = useCallback(() => {
    Linking.openURL(CLAUDE_DESKTOP_DOWNLOAD_URL).catch(() => undefined);
  }, []);

  /** 拡張機能をダウンロードさせる。まだ許可していなければ、説明を出して許可してから（許可を別に探させない）。 */
  const pressDownloadClaudeExtension = useCallback(async () => {
    if (!uid) return;
    if (!claudeConnectorAllowed) {
      const ok = await ConfirmAsync(t('AccountSettings.claude_connector.confirmAllow'), {
        true: t('AccountSettings.claude_connector.allowAndDownload'),
        false: t('common.cancel'),
      });
      if (!ok) return;
      setClaudeConnectorAllowed(uid, true);
      setClaudeConnectorAllowedState(true);
    }
    downloadConnectorExtension();
  }, [claudeConnectorAllowed, uid]);

  const pressRevokeClaudeConnector = useCallback(async () => {
    if (!uid) return;
    setClaudeConnectorAllowed(uid, false);
    setClaudeConnectorAllowedState(false);
    await AlertAsync(t('AccountSettings.claude_connector.disallowed'));
  }, [uid]);

  const pressGotoHome = useCallback(() => {
    navigation.navigate('Home', { previous: 'AccountSettings', mode: undefined });
  }, [navigation]);

  return (
    <AccountSettingsContext.Provider
      value={{
        pressUpdateUserProfile,
        pressChangeUserPassword,
        pressChangeEncryptPassword,
        pressResetEncryptKey,
        pressDeleteUserAccount,
        pressDeleteAllProjects,
        pressSecondFactor,
        claudeConnectorAllowed,
        claudeConnectorVisible,
        pressOpenClaudeConnector,
        pressCloseClaudeConnector,
        pressOpenClaudeDownload,
        pressDownloadClaudeExtension,
        pressRevokeClaudeConnector,
        pressGotoHome,
      }}
    >
      <AccountSettings />
    </AccountSettingsContext.Provider>
  );
}
