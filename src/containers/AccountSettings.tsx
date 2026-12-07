import React, { useCallback, useState } from 'react';
import { Linking } from 'react-native';
import { shallowEqual, useSelector } from 'react-redux';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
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
    if (status.enrolled.length > 0) {
      const factors = status.enrolled
        .map((f) => (f.kind === 'sms' ? `SMS ${f.label}` : t('AccountSettings.second_factor.totpName')))
        .join(' / ');
      const session = t(
        status.signedInWith !== undefined
          ? 'AccountSettings.second_factor.sessionVerified'
          : 'AccountSettings.second_factor.sessionNotVerified'
      );
      await AlertAsync(t('AccountSettings.second_factor.status', { factors, session }));
      const addOther =
        !(hasTotp && hasSms) &&
        (await ConfirmAsync(
          t(hasTotp ? 'AccountSettings.second_factor.confirmAddSms' : 'AccountSettings.second_factor.confirmAddTotp')
        ));
      if (!addOther) {
        // 追加しないなら、登録を外すかを聞く（自分で外せないと、試したあと元に戻せない）
        const remove = await ConfirmAsync(t('AccountSettings.second_factor.confirmUnenroll'), {
          true: t('AccountSettings.second_factor.unenroll'),
          false: t('AccountSettings.second_factor.keep'),
        });
        if (!remove) return;
        let target = status.enrolled[0];
        if (hasTotp && hasSms) {
          const removeTotp = await ConfirmAsync(t('AccountSettings.second_factor.chooseUnenroll'), {
            true: t('hooks.confirm.secondFactorTotp'),
            false: t('hooks.confirm.secondFactorSms'),
          });
          target = status.enrolled.find((f) => f.kind === (removeTotp ? 'totp' : 'sms')) ?? target;
        }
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
    }
    let useTotp = !hasTotp;
    if (!hasTotp && !hasSms) {
      useTotp = await ConfirmAsync(t('AccountSettings.second_factor.chooseMethod'), {
        true: t('hooks.confirm.secondFactorTotp'),
        false: t('hooks.confirm.secondFactorSms'),
      });
    }
    const failMessage = (code: string) =>
      code === 'auth/requires-recent-login'
        ? t('AccountSettings.second_factor.requiresRecentLogin')
        : code === 'auth/invalid-verification-code'
        ? t('hooks.message.secondFactorWrongCode')
        : t('AccountSettings.second_factor.enrollFailed', { code });

    if (useTotp) {
      const started = await mfa.startTotpEnrollment();
      if (!started.isOK) {
        await AlertAsync(failMessage(started.message));
        return;
      }
      const code = await TextPromptAsync({
        title: t('AccountSettings.second_factor.promptTotpEnroll'),
        keyboardType: 'number-pad',
        content: <TotpSecretView qrCodeUrl={started.qrCodeUrl} secretKey={started.secretKey} />,
      });
      if (code === undefined) return;
      const finished = await mfa.finishTotpEnrollment(code);
      await AlertAsync(finished.isOK ? t('AccountSettings.second_factor.enrolled') : failMessage(finished.message));
      return;
    }

    const input = await TextPromptAsync({
      title: t('AccountSettings.second_factor.promptPhone'),
      placeholder: '09012345678',
      keyboardType: 'phone-pad',
    });
    if (input === undefined) return;
    const phoneNumber = toE164Japan(input);
    if (phoneNumber === undefined) {
      await AlertAsync(t('AccountSettings.second_factor.invalidPhone'));
      return;
    }
    const started = await mfa.startSmsEnrollment(phoneNumber);
    if (!started.isOK) {
      await AlertAsync(failMessage(started.message));
      return;
    }
    const code = await TextPromptAsync({
      title: t('hooks.message.secondFactorPrompt', { target: phoneNumber }),
      keyboardType: 'number-pad',
    });
    if (code === undefined) return;
    const finished = await mfa.finishSmsEnrollment(code);
    await AlertAsync(finished.isOK ? t('AccountSettings.second_factor.enrolled') : failMessage(finished.message));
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
