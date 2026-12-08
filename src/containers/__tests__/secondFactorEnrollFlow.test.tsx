import * as mfa from '../../lib/firebase/mfa';
import { AlertAsync, ChoiceAsync, ConfirmAsync } from '../../components/molecules/AlertAsync';
import { TextPromptAsync } from '../../components/molecules/TextPromptAsync';
import {
  chooseSecondFactorMethod,
  enrollSecondFactorWithBackup,
  promptSecondFactorEnrollAfterLogin,
} from '../secondFactorEnrollFlow';

jest.mock('../../lib/firebase/mfa', () => ({
  getSecondFactorStatus: jest.fn(),
  startSmsEnrollment: jest.fn(),
  finishSmsEnrollment: jest.fn(),
  startTotpEnrollment: jest.fn(),
  finishTotpEnrollment: jest.fn(),
}));
jest.mock('../../components/molecules/AlertAsync', () => ({
  AlertAsync: jest.fn(),
  ChoiceAsync: jest.fn(),
  ConfirmAsync: jest.fn(),
}));
jest.mock('../../components/molecules/TextPromptAsync', () => ({ TextPromptAsync: jest.fn() }));
jest.mock('../../components/molecules/TotpSecretView', () => ({ TotpSecretView: 'TotpSecretView' }));
jest.mock('../../i18n/config', () => ({ t: (key: string) => key }));

const mockedMfa = jest.mocked(mfa);
const mockedChoice = jest.mocked(ChoiceAsync);
const mockedConfirm = jest.mocked(ConfirmAsync);
const mockedPrompt = jest.mocked(TextPromptAsync);
const mockedAlert = jest.mocked(AlertAsync);

const ok = { isOK: true, message: '' };

beforeEach(() => {
  jest.clearAllMocks();
  mockedMfa.startSmsEnrollment.mockResolvedValue(ok);
  mockedMfa.finishSmsEnrollment.mockResolvedValue(ok);
  mockedMfa.startTotpEnrollment.mockResolvedValue({ ...ok, qrCodeUrl: 'otpauth://x', secretKey: 'ABC' });
  mockedMfa.finishTotpEnrollment.mockResolvedValue(ok);
});

describe('chooseSecondFactorMethod', () => {
  it('SMSを先に、認証アプリを後に出す', async () => {
    mockedChoice.mockResolvedValue(undefined);
    await chooseSecondFactorMethod('title', 'message');
    const choices = mockedChoice.mock.calls[0][2];
    expect(choices.map((c) => c.key)).toEqual(['sms', 'totp']);
  });
});

describe('promptSecondFactorEnrollAfterLogin', () => {
  it('登録済みの人には何も出さない', async () => {
    mockedMfa.getSecondFactorStatus.mockResolvedValue({
      enrolled: [{ id: '1', kind: 'totp', label: '' }],
      signedInWith: 'totp',
    });
    await promptSecondFactorEnrollAfterLogin();
    expect(mockedChoice).not.toHaveBeenCalled();
  });

  it('未登録の人に勧め、「あとで」なら登録へ進まない', async () => {
    mockedMfa.getSecondFactorStatus.mockResolvedValue({ enrolled: [], signedInWith: undefined });
    mockedChoice.mockResolvedValue(undefined);
    await promptSecondFactorEnrollAfterLogin();
    expect(mockedChoice).toHaveBeenCalledTimes(1);
    // 閉じるボタンは「あとで」
    expect(mockedChoice.mock.calls[0][3]).toBe('AccountSettings.second_factor.later');
    expect(mockedPrompt).not.toHaveBeenCalled();
  });

  it('SMSを選ぶと、番号とコードを聞いて登録し、続けて予備（認証アプリ）を勧める', async () => {
    mockedMfa.getSecondFactorStatus.mockResolvedValue({ enrolled: [], signedInWith: undefined });
    mockedChoice.mockResolvedValue('sms');
    mockedPrompt.mockResolvedValueOnce('09012345678').mockResolvedValueOnce('123456');
    mockedConfirm.mockResolvedValue(false);
    await promptSecondFactorEnrollAfterLogin();
    expect(mockedMfa.startSmsEnrollment).toHaveBeenCalledWith('+819012345678');
    expect(mockedMfa.finishSmsEnrollment).toHaveBeenCalledWith('123456');
    expect(mockedConfirm.mock.calls[0][0]).toBe('AccountSettings.second_factor.enrolledAskTotp');
    expect(mockedMfa.startTotpEnrollment).not.toHaveBeenCalled();
  });

  it('状態を取れなくても例外を外へ出さない（ログインを止めない）', async () => {
    mockedMfa.getSecondFactorStatus.mockRejectedValue(new Error('network'));
    await expect(promptSecondFactorEnrollAfterLogin()).resolves.toBeUndefined();
  });
});

describe('enrollSecondFactorWithBackup', () => {
  it('予備も登録すると、両方そろったことを知らせる', async () => {
    mockedPrompt.mockResolvedValueOnce('09012345678').mockResolvedValueOnce('123456').mockResolvedValueOnce('654321');
    mockedConfirm.mockResolvedValue(true);
    await enrollSecondFactorWithBackup('sms', false);
    expect(mockedMfa.finishTotpEnrollment).toHaveBeenCalledWith('654321');
    expect(mockedAlert).toHaveBeenCalledWith('AccountSettings.second_factor.enrolledBoth');
  });

  it('1つ目を取り消したら、予備は勧めない', async () => {
    mockedPrompt.mockResolvedValueOnce(undefined);
    await enrollSecondFactorWithBackup('sms', false);
    expect(mockedMfa.startSmsEnrollment).not.toHaveBeenCalled();
    expect(mockedConfirm).not.toHaveBeenCalled();
  });

  it('番号が正しくないときは知らせて止める', async () => {
    mockedPrompt.mockResolvedValueOnce('12345');
    await enrollSecondFactorWithBackup('sms', false);
    expect(mockedAlert).toHaveBeenCalledWith('AccountSettings.second_factor.invalidPhone');
    expect(mockedMfa.startSmsEnrollment).not.toHaveBeenCalled();
  });
});
