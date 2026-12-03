import { createContext } from 'react';
import { AccountFormStateType, UserType } from '../types';

interface AccountContextType {
  user: UserType;
  accountFormState: AccountFormStateType | undefined;
  message: string;
  isLoading: boolean;
  changeResetPasswordForm: () => void;
  changeResetEncryptForm: () => void;
  /** 暗号化キーの登録（バックアップ）画面に「PINをお忘れですか？」を出すか。中断した登録の続きのときだけ出す */
  isResumingKeyBackup: boolean;
  changeSignUpForm: () => void;
  changeLoginForm: () => void;
  changeSelectLoginMethodForm: () => void;
  pressConnectGoogle: () => void;
  pressLoginUserAccount: (email: string, password: string) => void;
  pressSignupUserAccount: (email: string, password: string) => void;
  pressResetUserPassword: (email: string) => void;
  pressUpdateUserProfile: (displayName: string, photoURL: string) => void;
  pressChangeUserPassword: (oldPassword: string, password: string) => void;
  pressDeleteUserAccount: (password: string) => void;
  pressChangeEncryptPassword: (oldPassword: string, password: string) => void;
  pressRestoreEncryptKey: (password: string) => void;
  pressRegistEncryptPassword: (password: string) => void;
  pressBackupEncryptPassword: (password: string) => void;
  pressMigrateEncryptPassword: (password: string) => void;
  pressResetEncryptKey: (password: string) => void;
  pressDeleteAllProjects: (password: string) => void;
  pressClose: () => void;
}
export const AccountContext = createContext({} as AccountContextType);
