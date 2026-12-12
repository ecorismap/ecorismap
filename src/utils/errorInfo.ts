/**
 * catchした値（unknown）から、メッセージやエラーコードを取り出す。
 * `catch (e: any)` と書いて `e.message` を読む代わりに使う。
 */

const readStringField = (e: unknown, key: string): string | undefined => {
  if (typeof e !== 'object' || e === null) return undefined;
  const value = (e as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
};

/** エラーのメッセージ。messageを持たない値が投げられたときは、その値を文字列にして返す */
export const getErrorMessage = (e: unknown): string => readStringField(e, 'message') ?? String(e);

/** エラーコード（Firebaseの `auth/...` など）。無ければundefined */
export const getErrorCode = (e: unknown): string | undefined => readStringField(e, 'code');
