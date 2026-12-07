/**
 * 日本の携帯電話番号を、SMS送信用の国際形式（+81…）にする。
 * 「090-1234-5678」「09012345678」「+819012345678」を受け付け、それ以外は undefined。
 */
export const toE164Japan = (input: string): string | undefined => {
  const compact = input.replace(/[\s\-()]/g, '');
  if (/^\+81[789]0\d{8}$/.test(compact)) return compact;
  if (/^0[789]0\d{8}$/.test(compact)) return `+81${compact.slice(1)}`;
  return undefined;
};
