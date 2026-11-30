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
