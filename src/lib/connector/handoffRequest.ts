/**
 * Claudeコネクタへの受け渡しの依頼（Web版の接続ページ）。
 *
 * コネクタ（利用者のPCで動くローカルMCPサーバー）は、127.0.0.1 の一度きりの受け口を開き、
 * Web版を `?connector=1&port=…&state=…` 付きで開く。Web版はログインと暗号化キーがそろったら確認を出し、
 * 利用者が「接続する」を押したときだけ、受け口へログイン情報と識別秘密鍵を送る。
 * 設計: docs/CLAUDE_CONNECTOR_DESIGN.md 3章
 *
 * 送り先は必ず 127.0.0.1 の受け口。URLから受け取るのはポート番号と確認コードだけにして、
 * 送り先を外部のホストへ変えられないようにする。
 */

export type ConnectorHandoffRequest = { port: number; state: string };

// コネクタは 32バイトの乱数を base64url で渡す（43文字）。多少の変更に耐えるよう幅を持たせる
const STATE_PATTERN = /^[A-Za-z0-9_-]{40,128}$/;

/** URLの検索部分から依頼を読む。形が正しくなければ undefined（何もしない）。 */
export const parseConnectorHandoffRequest = (search: string): ConnectorHandoffRequest | undefined => {
  const params = new URLSearchParams(search);
  if (params.get('connector') !== '1') return undefined;
  const portText = params.get('port') ?? '';
  const state = params.get('state') ?? '';
  if (!/^\d{4,5}$/.test(portText) || !STATE_PATTERN.test(state)) return undefined;
  const port = Number(portText);
  if (port < 1024 || port > 65535) return undefined;
  return { port, state };
};

/** 依頼の印を取り除いた検索部分（再読み込みで同じ依頼を繰り返さないよう、アドレス欄から消す）。 */
export const stripConnectorHandoffParams = (search: string): string => {
  const params = new URLSearchParams(search);
  ['connector', 'port', 'state'].forEach((key) => params.delete(key));
  const rest = params.toString();
  return rest ? `?${rest}` : '';
};

export const connectorHandoffUrl = (request: ConnectorHandoffRequest): string =>
  `http://127.0.0.1:${request.port}/handoff`;

export type ConnectorHandoffPayload = {
  state: string;
  uid: string;
  email: string;
  refreshToken: string;
  privateKey: string;
  keyVersion: number;
};

export type ConnectorHandoffResult =
  | { ok: true }
  | { ok: false; reason: 'unreachable' | 'rejected'; message?: string };

/** 受け口へ送る。コネクタが止まっている・閉じた受け口などで届かなければ unreachable。 */
export const sendConnectorHandoff = async (
  request: ConnectorHandoffRequest,
  payload: ConnectorHandoffPayload,
  fetchImpl: typeof fetch = fetch
): Promise<ConnectorHandoffResult> => {
  let response: Response;
  try {
    response = await fetchImpl(connectorHandoffUrl(request), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      // targetAddressSpace は付けない。127.0.0.1 はブラウザが自分で loopback と判別する。
      // 以前 'local' を付けていたら、いまの Chrome（Local Network Access）では 'local'=LAN の意味になり、
      // 「宛先の種類が違う」として送信ごと止められた（2026-11-30、Chrome 158で確認）
    });
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
  if (response.ok) return { ok: true };
  const body = (await response.json().catch(() => ({}))) as { message?: unknown };
  return { ok: false, reason: 'rejected', message: typeof body.message === 'string' ? body.message : undefined };
};

/** 接続ページの依頼の有効期間。コネクタの受け口（10分）に合わせる。 */
export const CONNECTOR_HANDOFF_TTL_MS = 10 * 60 * 1000;
