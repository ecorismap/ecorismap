import React from 'react';
import { AlertAsync, ChoiceAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import { TextPromptAsync } from '../components/molecules/TextPromptAsync';
import { TotpSecretView } from '../components/molecules/TotpSecretView';
import { FUNC_MFA_ENROLL } from '../constants/AppConstants';
import { t } from '../i18n/config';
import { depositCurrentUserIdentityKey } from '../lib/crypto/escrow';
import * as mfa from '../lib/firebase/mfa';
import { toE164Japan } from '../utils/phoneNumber';

/**
 * 二段階認証の登録の流れ（設定画面と、ログイン直後の案内の両方から使う）。
 * 画面の部品ではなく、ダイアログを順に出して登録まで進める手続き。
 */

export type SecondFactorMethod = 'sms' | 'totp';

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

/**
 * 登録の方法を聞く。SMSを先に出す（電話番号とコードだけで済み、使い始めの手間が小さい。
 * 認証アプリは予備として、1つ目の登録の直後に勧める）。closeText を渡すと、閉じるボタンの文言を変えられる
 */
export const chooseSecondFactorMethod = (
  title: string,
  message: string,
  closeText?: string
): Promise<SecondFactorMethod | undefined> =>
  ChoiceAsync<SecondFactorMethod>(
    title,
    message,
    [
      { key: 'sms', text: t('hooks.confirm.secondFactorSms') },
      { key: 'totp', text: t('hooks.confirm.secondFactorTotp') },
    ],
    closeText
  );

/**
 * first の方法で登録し、もう片方が未登録なら、続けて予備として登録してもらう。
 * 片方だけだと、機種変更や紛失で自分では戻れなくなり、運営者による解除（本人確認が要る）しか手がなくなる。断ることはできる
 */
export const enrollSecondFactorWithBackup = async (
  first: SecondFactorMethod,
  otherEnrolled: boolean
): Promise<void> => {
  const useTotp = first === 'totp';
  if (!(useTotp ? await enrollTotp() : await enrollSms())) return;
  // 鍵を預ける（新しい端末でPINを聞かれなくなる）。裏で行い、失敗しても登録は成功のまま
  void depositCurrentUserIdentityKey({ force: true });
  if (otherEnrolled) {
    await AlertAsync(t('AccountSettings.second_factor.enrolledBoth'));
    return;
  }
  const addBackup = await ConfirmAsync(
    t(`AccountSettings.second_factor.${useTotp ? 'enrolledAskSms' : 'enrolledAskTotp'}`),
    {
      true: t(`AccountSettings.second_factor.${useTotp ? 'addSms' : 'addTotp'}`),
      false: t('AccountSettings.second_factor.later'),
    }
  );
  if (!addBackup) return;
  if (useTotp ? await enrollSms() : await enrollTotp()) {
    // 足した要素でも受け取れるよう、預け直す
    void depositCurrentUserIdentityKey({ force: true });
    await AlertAsync(t('AccountSettings.second_factor.enrolledBoth'));
  }
};

/**
 * ログインした直後に、二段階認証を登録していない人へ登録を勧める。「あとで」で断れる。
 * 登録できる場所が設定画面だけだと、存在を知っている人しか登録しない。
 * ログインのたびに出すが、ログインは新しい端末・ログアウト後にしか起きないので、うるさくはならない。
 * 登録には直近のログインが要るので、ログインの直後は失敗しにくい
 */
export const promptSecondFactorEnrollAfterLogin = async (): Promise<void> => {
  if (!FUNC_MFA_ENROLL) return;
  try {
    const status = await mfa.getSecondFactorStatus();
    if (status.enrolled.length > 0) return;
    const method = await chooseSecondFactorMethod(
      t('AccountSettings.second_factor.text'),
      `${t('AccountSettings.second_factor.loginPrompt')}\n\n${t('AccountSettings.second_factor.chooseMethod')}`,
      t('AccountSettings.second_factor.later')
    );
    if (method === undefined) return;
    await enrollSecondFactorWithBackup(method, false);
  } catch (e) {
    // 案内でつまずいても、ログインは止めない
    console.log('[promptSecondFactorEnrollAfterLogin]', e);
  }
};
