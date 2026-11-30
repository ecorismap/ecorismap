/**
 * Claudeコネクタへの受け渡しの依頼（Web版の接続ページ）。
 *
 * コネクタ（利用者のPCで動くローカルMCPサーバー）は、127.0.0.1 の一度きりの受け口と「起点ページ」を開き、
 * 起点ページからWeb版を `?connector=1&port=…&state=…` 付きの別ウインドウで開く。Web版はログインと暗号化キーが
 * そろったら確認を出し、利用者が「接続する」を押したときだけ、開いた元（起点ページ）へ postMessage で渡す。
 * 設計: docs/CLAUDE_CONNECTOR_DESIGN.md 3章
 *
 * https のページから http://127.0.0.1 へ直接 fetch しないのは、Safari が混在コンテンツとして必ず止めるため。
 * 渡す相手は必ず http://127.0.0.1:<port> のウインドウ（postMessage の targetOrigin で縛る）。URLから受け取るのは
 * ポート番号と確認コードだけにして、渡す相手を外部のサイトへ変えられないようにする。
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

/** 渡す相手（起点ページ）のオリジン。必ず 127.0.0.1。 */
export const connectorLauncherOrigin = (request: ConnectorHandoffRequest): string => `http://127.0.0.1:${request.port}`;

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
  | { ok: false; reason: 'noOpener' | 'unreachable' | 'rejected'; message?: string };

type MessageListener = (event: MessageEvent) => void;
/** 受け渡しに使うウインドウの部分（テストで差し替えるため）。 */
export type HandoffWindow = {
  opener: { postMessage: (message: unknown, targetOrigin: string) => void } | null;
  addEventListener: (type: 'message', listener: MessageListener) => void;
  removeEventListener: (type: 'message', listener: MessageListener) => void;
};

/** 起点ページが受け口に確かめて返すまでの待ち時間（受け口は本番の公開鍵台帳を読むので数秒かかる）。 */
const RESULT_TIMEOUT_MS = 30 * 1000;

/**
 * 開いた元（起点ページ）へ渡し、結果を待つ。
 * 開いた元が無い（URLを直接開いた等）なら noOpener、返事が来なければ unreachable。
 */
export const sendConnectorHandoff = (
  request: ConnectorHandoffRequest,
  payload: ConnectorHandoffPayload,
  win: HandoffWindow = window as unknown as HandoffWindow,
  timeoutMs = RESULT_TIMEOUT_MS
): Promise<ConnectorHandoffResult> => {
  const opener = win.opener;
  if (!opener) return Promise.resolve({ ok: false, reason: 'noOpener' });
  const targetOrigin = connectorLauncherOrigin(request);
  return new Promise((resolve) => {
    const finish = (result: ConnectorHandoffResult) => {
      clearTimeout(timer);
      win.removeEventListener('message', onMessage);
      resolve(result);
    };
    const onMessage: MessageListener = (event) => {
      if (event.source !== opener || event.origin !== targetOrigin) return;
      const data = event.data as { type?: unknown; ok?: unknown; message?: unknown } | null;
      if (!data || data.type !== 'ecorismap-connector-result') return;
      if (data.ok === true) finish({ ok: true });
      else finish({ ok: false, reason: 'rejected', message: typeof data.message === 'string' ? data.message : undefined });
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'unreachable' }), timeoutMs);
    win.addEventListener('message', onMessage);
    try {
      // targetOrigin を 127.0.0.1:<port> に縛るので、開いた元が別のサイトなら渡らない
      opener.postMessage({ type: 'ecorismap-connector-handoff', payload }, targetOrigin);
    } catch {
      finish({ ok: false, reason: 'unreachable' });
    }
  });
};

/** 接続ページの依頼の有効期間。コネクタの受け口（10分）に合わせる。 */
export const CONNECTOR_HANDOFF_TTL_MS = 10 * 60 * 1000;
