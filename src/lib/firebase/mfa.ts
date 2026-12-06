// 二段階認証（SMS）の試作はWeb版のみ（mfa.web.ts）。ネイティブは同じ名前で「未対応」を返す。
import { FirebaseAuthTypes } from '@react-native-firebase/auth';

export const MFA_REQUIRED = 'auth/multi-factor-auth-required';
export const MFA_UNSUPPORTED_FACTOR = 'mfa/unsupported-factor';
export const MFA_NO_PENDING = 'mfa/no-pending';

export type SecondFactorKind = 'sms' | 'totp' | 'unknown';
export type SecondFactorInfo = { kind: SecondFactorKind; label: string };

export const rememberMultiFactorError = (_error: unknown): void => {};

export const cancelSecondFactorSignIn = (): void => {};

export const startSecondFactorSignIn = async (): Promise<{
  isOK: boolean;
  message: string;
  factor: SecondFactorInfo | undefined;
}> => ({ isOK: false, message: MFA_UNSUPPORTED_FACTOR, factor: undefined });

export const finishSecondFactorSignIn = async (
  _code: string
): Promise<{ isOK: boolean; message: string; authUser: FirebaseAuthTypes.User | undefined }> => ({
  isOK: false,
  message: MFA_NO_PENDING,
  authUser: undefined,
});

export const getSecondFactorStatus = async (): Promise<{
  enrolled: SecondFactorInfo[];
  signedInWith: string | undefined;
}> => ({ enrolled: [], signedInWith: undefined });

export const startSmsEnrollment = async (_phoneNumber: string): Promise<{ isOK: boolean; message: string }> => ({
  isOK: false,
  message: MFA_UNSUPPORTED_FACTOR,
});

export const finishSmsEnrollment = async (_code: string): Promise<{ isOK: boolean; message: string }> => ({
  isOK: false,
  message: MFA_NO_PENDING,
});
