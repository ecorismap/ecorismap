import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { COLOR } from '../../constants/AppConstants';
import { t } from '../../i18n/config';

interface Props {
  /** 認証アプリに読ませる中身（otpauth://…） */
  qrCodeUrl: string;
  /** QRコードを読めないときに手で入れる秘密の文字列 */
  secretKey: string;
}

/** 二段階認証（認証アプリ）の登録で見せる、QRコードと手入力用の文字列 */
export const TotpSecretView = React.memo((props: Props) => {
  const { qrCodeUrl, secretKey } = props;
  // 手で写しやすいよう4文字ずつ区切る（認証アプリは空白を無視する）
  const grouped = secretKey.replace(/(.{4})/g, '$1 ').trim();
  return (
    <View style={styles.container}>
      <View testID="totp-qrcode" style={styles.qr}>
        <QRCode value={qrCodeUrl} size={180} />
      </View>
      <Text style={styles.note}>{t('AccountSettings.second_factor.totpManualKey')}</Text>
      <Text testID="totp-secret" style={styles.secret} selectable={true}>
        {grouped}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    marginBottom: 12,
    width: '100%',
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
