import React from 'react';
import { Linking, Platform } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { AUTHENTICATOR_APP_URL, TotpSecretView } from '../TotpSecretView';
import { copyToClipboard } from '../../../utils/Clipboard';

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('../../../utils/Clipboard', () => ({ copyToClipboard: jest.fn() }));
jest.mock('../../../i18n/config', () => ({ t: (key: string) => key }));

const QR = 'otpauth://totp/EcorisMap:user?secret=ABCDEFGHIJKLMNOP&issuer=EcorisMap';

describe('TotpSecretView', () => {
  const originalOS = Platform.OS;
  let openURL: jest.SpyInstance;

  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterEach(() => {
    Platform.OS = originalOS;
    openURL.mockRestore();
  });

  it('秘密の文字列を4文字ずつ区切って出す', async () => {
    const { getByTestId } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCDEFGHIJKLMNOP" />);
    expect(getByTestId('totp-secret').props.children).toBe('ABCD EFGH IJKL MNOP');
  });

  it('ボタンを押すと、区切りのない文字列をコピーし、コピーしたと表示する', async () => {
    (copyToClipboard as jest.Mock).mockResolvedValue(true);
    const { getByTestId, findByText } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCDEFGHIJKLMNOP" />);
    await fireEvent.press(getByTestId('totp-copy-secret'));
    expect(copyToClipboard).toHaveBeenCalledWith('ABCDEFGHIJKLMNOP');
    expect(await findByText('AccountSettings.second_factor.copiedKey')).toBeTruthy();
  });

  it('コピーできなかったときは、コピーしたと表示しない', async () => {
    (copyToClipboard as jest.Mock).mockResolvedValue(false);
    const { getByTestId, queryByText } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCD" />);
    await fireEvent.press(getByTestId('totp-copy-secret'));
    expect(queryByText('AccountSettings.second_factor.copiedKey')).toBeNull();
  });

  it('iOSでは、認証アプリで開くボタンとApp Storeへの案内だけを出す', async () => {
    Platform.OS = 'ios';
    const { getByTestId, getByText, queryByTestId } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCD" />);
    await fireEvent.press(getByTestId('totp-open-in-app'));
    expect(openURL).toHaveBeenLastCalledWith(QR);
    await fireEvent.press(getByTestId('totp-get-app-ios'));
    expect(openURL).toHaveBeenLastCalledWith(AUTHENTICATOR_APP_URL.ios);
    expect(queryByTestId('totp-get-app-android')).toBeNull();
    expect(getByText('AccountSettings.second_factor.noAppGuideIos')).toBeTruthy();
  });

  it('AndroidではGoogle Playへの案内だけを出す', async () => {
    Platform.OS = 'android';
    const { getByTestId, queryByTestId } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCD" />);
    await fireEvent.press(getByTestId('totp-get-app-android'));
    expect(openURL).toHaveBeenLastCalledWith(AUTHENTICATOR_APP_URL.android);
    expect(queryByTestId('totp-get-app-ios')).toBeNull();
  });

  it('Webでは両方のストアを案内し、認証アプリで開くボタンは出さない（読むのは別の端末のため）', async () => {
    Platform.OS = 'web';
    const { getByTestId, queryByTestId } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCD" />);
    expect(getByTestId('totp-get-app-ios')).toBeTruthy();
    expect(getByTestId('totp-get-app-android')).toBeTruthy();
    expect(queryByTestId('totp-open-in-app')).toBeNull();
  });

  it('開けなくても落ちない（認証アプリが入っていない端末）', async () => {
    Platform.OS = 'android';
    openURL.mockRejectedValue(new Error('No Activity found'));
    const { getByTestId } = await render(<TotpSecretView qrCodeUrl={QR} secretKey="ABCD" />);
    await fireEvent.press(getByTestId('totp-open-in-app'));
    expect(openURL).toHaveBeenLastCalledWith(QR);
  });
});
