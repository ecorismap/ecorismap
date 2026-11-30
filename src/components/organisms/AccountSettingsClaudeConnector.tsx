import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLOR } from '../../constants/AppConstants';
import { t } from '../../i18n/config';

type Props = {
  allowed: boolean;
  onOpenClaudeDownload: () => void;
  onDownloadExtension: () => void;
  onRevoke: () => void;
};

type StepProps = {
  number: string;
  title: string;
  body: string;
  button?: { testID: string; label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; onPress: () => void; primary?: boolean };
};

const Step = ({ number, title, body, button }: StepProps) => (
  <View style={styles.step}>
    <View style={styles.stepHeader}>
      <View style={styles.stepNumber}>
        <Text style={styles.stepNumberText}>{number}</Text>
      </View>
      <Text style={styles.stepTitle}>{title}</Text>
    </View>
    <Text style={styles.body}>{body}</Text>
    {button && (
      <TouchableOpacity
        testID={button.testID}
        style={[styles.button, button.primary ? styles.buttonPrimary : styles.buttonSecondary]}
        onPress={button.onPress}
      >
        <MaterialCommunityIcons name={button.icon} size={18} color={button.primary ? COLOR.WHITE : COLOR.BLUE} />
        <Text style={[styles.buttonText, button.primary ? styles.buttonTextPrimary : styles.buttonTextSecondary]}>
          {button.label}
        </Text>
      </TouchableOpacity>
    )}
  </View>
);

/** アカウント設定の「Claudeデスクトップと接続」。①Claude を入れる→②拡張機能を入れる→③Claude から接続する、の手順を上から示す。 */
export const AccountSettingsClaudeConnector = ({ allowed, onOpenClaudeDownload, onDownloadExtension, onRevoke }: Props) => (
  <ScrollView contentContainerStyle={styles.container}>
    <Text style={styles.body}>{t('AccountSettings.claude_connector.setup.intro')}</Text>
    <Step
      number="1"
      title={t('AccountSettings.claude_connector.setup.step1Title')}
      body={t('AccountSettings.claude_connector.setup.step1Body')}
      button={{
        testID: 'claude-connector-open-claude-download',
        label: t('AccountSettings.claude_connector.setup.step1Button'),
        icon: 'open-in-new',
        onPress: onOpenClaudeDownload,
      }}
    />
    <Step
      number="2"
      title={t('AccountSettings.claude_connector.setup.step2Title')}
      body={t('AccountSettings.claude_connector.setup.step2Body')}
      button={{
        testID: 'claude-connector-download-extension',
        label: t('AccountSettings.claude_connector.setup.step2Button'),
        icon: 'download',
        onPress: onDownloadExtension,
        primary: true,
      }}
    />
    <Step
      number="3"
      title={t('AccountSettings.claude_connector.setup.step3Title')}
      body={t('AccountSettings.claude_connector.setup.step3Body')}
    />
    <View style={styles.status}>
      <MaterialCommunityIcons
        name={allowed ? 'check-circle' : 'information-outline'}
        size={18}
        color={allowed ? '#2e7d32' : COLOR.GRAY3}
      />
      <Text testID="claude-connector-status" style={styles.statusText}>
        {allowed ? t('AccountSettings.claude_connector.setup.statusAllowed') : t('AccountSettings.claude_connector.setup.statusDisallowed')}
      </Text>
    </View>
    {allowed && (
      <TouchableOpacity testID="claude-connector-revoke" style={styles.revoke} onPress={onRevoke}>
        <Text style={styles.revokeText}>{t('AccountSettings.claude_connector.setup.revoke')}</Text>
      </TouchableOpacity>
    )}
    <Text style={styles.note}>{t('AccountSettings.claude_connector.setup.note')}</Text>
  </ScrollView>
);

const styles = StyleSheet.create({
  body: { color: COLOR.GRAY4, fontSize: 14, lineHeight: 21 },
  button: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: 6,
    flexDirection: 'row',
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  buttonPrimary: { backgroundColor: COLOR.BLUE },
  buttonSecondary: { borderColor: COLOR.BLUE, borderWidth: 1 },
  buttonText: { fontSize: 14, marginLeft: 6 },
  buttonTextPrimary: { color: COLOR.WHITE },
  buttonTextSecondary: { color: COLOR.BLUE },
  container: { padding: 16, maxWidth: 640, width: '100%', alignSelf: 'center' },
  note: { color: COLOR.GRAY3, fontSize: 12, lineHeight: 18, marginTop: 16 },
  revoke: { alignSelf: 'flex-start', marginTop: 6, paddingVertical: 6 },
  revokeText: { color: COLOR.BLUE, fontSize: 13 },
  status: { alignItems: 'center', flexDirection: 'row', marginTop: 20 },
  statusText: { color: COLOR.GRAY4, flex: 1, fontSize: 13, marginLeft: 6 },
  step: {
    backgroundColor: COLOR.WHITE,
    borderColor: COLOR.GRAY1,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 14,
    padding: 14,
  },
  stepHeader: { alignItems: 'center', flexDirection: 'row', marginBottom: 6 },
  stepNumber: {
    alignItems: 'center',
    backgroundColor: COLOR.BLUE,
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    marginRight: 8,
    width: 24,
  },
  stepNumberText: { color: COLOR.WHITE, fontSize: 13, fontWeight: 'bold' },
  stepTitle: { color: COLOR.BLACK, flex: 1, fontSize: 15, fontWeight: 'bold' },
});
