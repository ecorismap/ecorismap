import { createContext } from 'react';

interface AccountSettingsContextType {
  pressUpdateUserProfile: () => void;
  pressChangeUserPassword: () => void;
  pressChangeEncryptPassword: () => void;
  pressResetEncryptKey: () => void;
  pressDeleteUserAccount: () => void;
  pressDeleteAllProjects: () => void;
  /** 二段階認証（認証アプリ・SMS）の登録・状態表示（試作。Web版の開発ビルドのみ） */
  pressSecondFactor: () => void;
  /** Claudeデスクトップからの接続を許可しているか（Web版のみ） */
  claudeConnectorAllowed: boolean;
  /** 「Claudeデスクトップと接続」の手順画面を出しているか */
  claudeConnectorVisible: boolean;
  pressOpenClaudeConnector: () => void;
  pressCloseClaudeConnector: () => void;
  pressOpenClaudeDownload: () => void;
  pressDownloadClaudeExtension: () => void;
  pressRevokeClaudeConnector: () => void;
  pressGotoHome: () => void;
}
export const AccountSettingsContext = createContext({} as AccountSettingsContextType);
