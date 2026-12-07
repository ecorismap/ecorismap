import React, { useCallback } from 'react';
import { Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { COLOR } from '../../constants/AppConstants';
import { t } from '../../i18n/config';

interface Props {
  /** 認証アプリに読ませる中身（otpauth://…） */
  qrCodeUrl: string;
  /** QRコードを読めないときに手で入れる秘密の文字列 */
  secretKey: string;
}

// 認証アプリを持っていない人に勧める先。認証アプリはどれでも使えるが、迷わないよう1つだけ名指しする。
// iPhoneは標準の「パスワード」アプリが確認コードを扱えるので、そちらを先に案内する
export const AUTHENTICATOR_APP_URL = {
  ios: 'https://apps.apple.com/app/google-authenticator/id388497605',
  android: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
};

const open = (url: string) => Linking.openURL(url).catch(() => undefined);

/** 二段階認証（認証アプリ）の登録で見せる、QRコードと手入力用の文字列、認証アプリの入手先 */
export const TotpSecretView = React.memo((props: Props) => {
  const { qrCodeUrl, secretKey } = props;
  // 手で写しやすいよう4文字ずつ区切る（認証アプリは空白を無視する）
  const grouped = secretKey.replace(/(.{4})/g, '$1 ').trim();
  // 同じ端末の認証アプリへは、QRコードを読めない代わりに中身をそのまま渡す
  const openInApp = useCallback(() => open(qrCodeUrl), [qrCodeUrl]);
  const openIos = useCallback(() => open(AUTHENTICATOR_APP_URL.ios), []);
  const openAndroid = useCallback(() => open(AUTHENTICATOR_APP_URL.android), []);

  return (
    <View style={styles.container}>
      <View testID="totp-qrcode" style={styles.qr}>
        <QRCode value={qrCodeUrl} size={180} />
      </View>
      {Platform.OS !== 'web' && (
        <TouchableOpacity testID="totp-open-in-app" style={styles.button} onPress={openInApp}>
          <Text style={styles.buttonText}>{t('AccountSettings.second_factor.openInApp')}</Text>
        </TouchableOpacity>
      )}
      <Text style={styles.note}>{t('AccountSettings.second_factor.totpManualKey')}</Text>
      <Text testID="totp-secret" style={styles.secret} selectable={true}>
        {grouped}
      </Text>
      <Text style={styles.note}>
        {t(
          Platform.OS === 'ios'
            ? 'AccountSettings.second_factor.noAppGuideIos'
            : Platform.OS === 'web'
              ? 'AccountSettings.second_factor.noAppGuideWeb'
              : 'AccountSettings.second_factor.noAppGuide'
        )}
      </Text>
      <View style={styles.links}>
        {Platform.OS !== 'android' && (
          <TouchableOpacity testID="totp-get-app-ios" onPress={openIos}>
            <Text style={styles.link}>{t('AccountSettings.second_factor.getAppIos')}</Text>
          </TouchableOpacity>
        )}
        {Platform.OS !== 'ios' && (
          <TouchableOpacity testID="totp-get-app-android" onPress={openAndroid}>
            <Text style={styles.link}>{t('AccountSettings.second_factor.getAppAndroid')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  button: {
    borderColor: COLOR.BLUE,
    borderRadius: 6,
    borderWidth: 1,
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  buttonText: {
    color: COLOR.BLUE,
    fontSize: 13,
  },
  container: {
    alignItems: 'center',
    marginBottom: 12,
    width: '100%',
  },
  link: {
    color: COLOR.BLUE,
    fontSize: 12,
    marginHorizontal: 8,
    textDecorationLine: 'underline',
  },
  links: {
    flexDirection: 'row',
    marginTop: 4,
  },
  note: {
    color: COLOR.GRAY4,
    fontSize: 12,
    marginTop: 10,
    textAlign: 'center',
  },
  qr: {
    backgroundColor: COLOR.WHITE,
    padding: 8,
  },
  secret: {
    color: COLOR.BLACK,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
});
