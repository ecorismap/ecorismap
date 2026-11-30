/**
 * Claudeデスクトップからの接続を、このブラウザのこのアカウントで許可しているか。
 * アカウント設定で切り替える。既定は許可しない（使わない人には接続の確認を出さない）。
 *
 * 許可はブラウザに保存する（受け渡しはそのブラウザで行うため）。オフにしても、すでに接続したPCの接続は切れない
 * （そのPCのClaudeで解除してもらう）。オフで止まるのは、これからの新しい接続だけ。
 */

const KEY_PREFIX = 'ecorismap.claudeConnector.allowed.';

const storage = (): Storage | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    // プライベートブラウズなどで使えないときは、許可していない扱い
    return undefined;
  }
};

export const isClaudeConnectorAllowed = (uid: string | undefined): boolean => {
  if (!uid) return false;
  return storage()?.getItem(`${KEY_PREFIX}${uid}`) === '1';
};

export const setClaudeConnectorAllowed = (uid: string, allowed: boolean): void => {
  const store = storage();
  if (!store) return;
  if (allowed) store.setItem(`${KEY_PREFIX}${uid}`, '1');
  else store.removeItem(`${KEY_PREFIX}${uid}`);
};
