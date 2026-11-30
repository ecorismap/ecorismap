import { createContext } from 'react';

interface AccountSettingsContextType {
  pressUpdateUserProfile: () => void;
  pressChangeUserPassword: () => void;
  pressChangeEncryptPassword: () => void;
  pressResetEncryptKey: () => void;
  pressDeleteUserAccount: () => void;
  pressDeleteAllProjects: () => void;
  /** Claudeデスクトップからの接続を許可しているか（Web版のみ） */
  claudeConnectorAllowed: boolean;
  pressToggleClaudeConnector: () => void;
  pressGotoHome: () => void;
}
export const AccountSettingsContext = createContext({} as AccountSettingsContextType);
