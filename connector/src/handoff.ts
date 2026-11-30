import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { doc, getDoc } from 'firebase/firestore';
import type { Config } from './config.js';
import type { Credentials } from './credentials.js';
import { extractPublicKeyB64 } from './crypto.js';
import { Connection, NotConnectedError } from './firebase.js';

/**
 * Web版からログイン情報と識別秘密鍵を受け取る（設計書3章）。
 *
 * 1. 127.0.0.1 の空きポートで一度きりの受け口を開き、使い捨ての state を作る
 * 2. 既定のブラウザで受け口の「起点ページ」（http://127.0.0.1:<port>/）を開く
 * 3. 起点ページのボタンで Web版の接続ページ（?connector=1&port=…&state=…）を別ウインドウで開く
 * 4. ログイン済みのWeb版が確認画面を出し、利用者が押したときだけ、開いた元の起点ページへ postMessage で渡す
 * 5. 起点ページが同じオリジンの POST /handoff で受け口へ送り、結果を Web版へ postMessage で返す
 * 6. state・送り元・中身を確かめ、受け取った鍵が公開鍵台帳の現行鍵と対かを本番で確かめてから保存する
 *
 * Web版（https）から http://127.0.0.1 へ直接 fetch しないのは、Safari がこれを混在コンテンツとして
 * 必ず止めるため（localhost でも同じ。2026-11-30 Safari 26.4 で確認）。ウインドウ間の postMessage なら
 * ブラウザの中だけで渡せ、Chrome のローカルネットワークアクセスの制限も受けない。
 *
 * 受け口は 127.0.0.1 のみ・1回限り・HANDOFF_TIMEOUT_MS で閉じる。
 */

const HANDOFF_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

export type HandoffPayload = {
  state: string;
  uid: string;
  email: string;
  refreshToken: string;
  privateKey: string;
  keyVersion: number;
};

export type HandoffResult = { ok: true; credentials: Credentials } | { ok: false; message: string };

const isPayload = (value: unknown): value is HandoffPayload => {
  const v = value as Partial<HandoffPayload>;
  return (
    typeof v?.state === 'string' &&
    typeof v.uid === 'string' &&
    v.uid.length > 0 &&
    v.uid.length <= 128 &&
    typeof v.email === 'string' &&
    typeof v.refreshToken === 'string' &&
    v.refreshToken.length > 0 &&
    typeof v.privateKey === 'string' &&
    v.privateKey.length > 0 &&
    typeof v.keyVersion === 'number' &&
    Number.isInteger(v.keyVersion) &&
    v.keyVersion >= 1
  );
};

const sameString = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};

/** 受け取った鍵とログイン情報が使えるかを、実際に台帳を読んで確かめる。 */
export const verifyHandoff = async (config: Config, payload: HandoffPayload): Promise<HandoffResult> => {
  const credentials: Credentials = {
    uid: payload.uid,
    email: payload.email,
    refreshToken: payload.refreshToken,
    privateKey: payload.privateKey,
    keyVersion: payload.keyVersion,
    savedAt: new Date().toISOString(),
  };
  const connection = new Connection(config, credentials, async (refreshToken) => {
    credentials.refreshToken = refreshToken;
  });
  try {
    const firestore = await connection.getFirestore();
    const ledger = (await getDoc(doc(firestore, 'publicKeys', payload.uid))).data() as
      | { publicKey?: string; keyVersion?: number }
      | undefined;
    if (!ledger?.publicKey) return { ok: false, message: 'このアカウントの公開鍵が登録されていません' };
    const publicKey = await extractPublicKeyB64(payload.privateKey).catch(() => undefined);
    if (publicKey === undefined) return { ok: false, message: '暗号化キーの形式が正しくありません' };
    if (publicKey !== ledger.publicKey) {
      return { ok: false, message: '暗号化キーが、このアカウントの現在のキーと一致しません。Web版を開き直してからやり直してください' };
    }
    return { ok: true, credentials: { ...credentials, keyVersion: ledger.keyVersion ?? payload.keyVersion } };
  } catch (e) {
    if (e instanceof NotConnectedError) return { ok: false, message: e.message };
    return { ok: false, message: '接続の確認に失敗しました。通信状況を確かめてやり直してください' };
  }
};

const openBrowser = (url: string): void => {
  if (process.env.ECORISMAP_CONNECTOR_OPEN_BROWSER === '0') return;
  // シェルを通さずに渡す（URLに含まれる & などをシェルに解釈させない）
  if (process.platform === 'darwin') execFile('open', [url]);
  else if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url]);
  else execFile('xdg-open', [url]);
};

type PendingHandoff = { url: string; promise: Promise<HandoffResult>; server: Server };

/** 受け渡しの受け口。同時に1つだけ開く。 */
export class HandoffReceiver {
  private pending?: PendingHandoff;

  constructor(private config: Config) {}

  get isWaiting(): boolean {
    return this.pending !== undefined;
  }

  /**
   * 受け口を開き、ブラウザで「起点ページ」（http://127.0.0.1:<port>/）を開く。開いている途中なら、その受け口をそのまま使う。
   * onAccepted は確かめ終えた接続情報を保存する処理。Web版へ「接続しました」と返す前に済ませる
   * （返したあとに保存すると、利用者がすぐClaudeに戻ったときに、まだ未接続に見える）。
   */
  async start(onAccepted: (credentials: Credentials) => Promise<void>): Promise<{ url: string; promise: Promise<HandoffResult> }> {
    if (this.pending) return this.pending;
    const state = randomBytes(32).toString('base64url');
    let settle: (result: HandoffResult) => void = () => undefined;
    const promise = new Promise<HandoffResult>((resolvePromise) => {
      settle = resolvePromise;
    });

    const reply = (res: ServerResponse, status: number, body: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    let port = 0;
    let handled = false;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const selfHost = `127.0.0.1:${port}`;
      // 別名（DNSリバインディング等）で来た要求は受けない
      if (req.headers.host !== selfHost) {
        res.writeHead(403).end();
        return;
      }
      if (req.method === 'GET' && (req.url === '/' || req.url?.startsWith('/?'))) {
        const nonce = randomBytes(16).toString('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'Referrer-Policy': 'no-referrer',
        });
        res.end(launcherPage({ nonce, connectUrl: this.connectUrl(port, state), webOrigin: this.config.webOrigin }));
        return;
      }
      // 送れるのは起点ページ（同じ 127.0.0.1:<port>）だけ。Web版のページから直接は送らせない
      if (req.headers.origin !== `http://${selfHost}`) {
        res.writeHead(403).end();
        return;
      }
      if (req.method !== 'POST' || req.url !== '/handoff' || !(req.headers['content-type'] ?? '').startsWith('application/json')) {
        reply(res, 404, { ok: false });
        return;
      }
      if (handled) {
        reply(res, 409, { ok: false, message: 'この接続はすでに使われました。Claudeからやり直してください' });
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) req.destroy();
        else chunks.push(chunk);
      });
      req.on('end', async () => {
        let payload: unknown;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          reply(res, 400, { ok: false, message: '送られた内容を読めません' });
          return;
        }
        if (!isPayload(payload)) {
          reply(res, 400, { ok: false, message: '送られた内容が足りません' });
          return;
        }
        if (!sameString(payload.state, state)) {
          // 別の接続ページ（古いタブなど）からの送信。受け口は閉じずに待ち続ける
          reply(res, 403, { ok: false, message: '接続の確認コードが一致しません。Claudeからやり直してください' });
          return;
        }
        handled = true;
        let result = await verifyHandoff(this.config, payload);
        if (result.ok) {
          try {
            await onAccepted(result.credentials);
          } catch {
            result = { ok: false, message: 'このPCに接続情報を保存できませんでした' };
          }
        }
        reply(res, result.ok ? 200 : 422, result.ok ? { ok: true } : { ok: false, message: result.message });
        finish(result);
      });
    });

    const finish = (result: HandoffResult) => {
      clearTimeout(timer);
      // 起点ページへの応答を返し終えてから閉じる
      setTimeout(() => server.close(), 100).unref();
      this.pending = undefined;
      settle(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, message: '接続ページでの確認が時間内に終わりませんでした。もう一度やり直してください' }),
      HANDOFF_TIMEOUT_MS
    );
    timer.unref();

    await new Promise<void>((resolvePromise, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolvePromise());
    });
    port = (server.address() as AddressInfo).port;
    this.pending = { url: `http://127.0.0.1:${port}/`, promise, server };
    openBrowser(this.pending.url);
    return this.pending;
  }

  /** Web版の接続ページのURL。Web版はここから開かれ、受け取ったものを開いた元（起点ページ）へ postMessage で返す。 */
  private connectUrl(port: number, state: string): string {
    const url = new URL(this.config.webUrl);
    url.searchParams.set('connector', '1');
    url.searchParams.set('port', String(port));
    url.searchParams.set('state', state);
    return url.toString();
  }

  stop(): void {
    this.pending?.server.close();
    this.pending = undefined;
  }
}

/** 起点ページ。Web版を開き、Web版から postMessage で受け取ったものを受け口へ送る。 */
const launcherPage = (params: { nonce: string; connectUrl: string; webOrigin: string }): string => `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EcorisMap と Claude の接続</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic",sans-serif;max-width:560px;margin:64px auto;padding:0 24px;color:#222;line-height:1.7}
h1{font-size:20px}button{font-size:16px;padding:12px 24px;border:0;border-radius:8px;background:#2196f3;color:#fff;cursor:pointer}
button:disabled{background:#9e9e9e;cursor:default}#status{margin-top:24px;white-space:pre-wrap}.ok{color:#2e7d32}.ng{color:#c62828}
</style></head><body>
<h1>EcorisMap と Claude デスクトップを接続します</h1>
<p>下のボタンで EcorisMap の Web 版が開きます。ログインして「接続する」を押すと、このパソコンの Claude デスクトップから EcorisMap を読めるようになります。</p>
<p>接続が終わるまで、このページは閉じないでください。</p>
<button id="open">EcorisMap を開いて接続</button>
<div id="status"></div>
<script nonce="${params.nonce}">
(() => {
  const connectUrl = ${JSON.stringify(params.connectUrl).replace(/</g, '\\u003c')};
  const webOrigin = ${JSON.stringify(params.webOrigin).replace(/</g, '\\u003c')};
  const button = document.getElementById('open');
  const status = document.getElementById('status');
  const show = (text, cls) => { status.textContent = text; status.className = cls || ''; };
  let win = null;
  let done = false;
  button.addEventListener('click', () => {
    win = window.open(connectUrl, 'ecorismap-connect');
    if (!win) { show('ウインドウを開けませんでした。ポップアップを許可してからもう一度押してください。', 'ng'); return; }
    show('開いた EcorisMap の画面で、ログインして「接続する」を押してください。');
  });
  window.addEventListener('message', async (event) => {
    if (done || !win || event.source !== win || event.origin !== webOrigin) return;
    const data = event.data;
    if (!data || data.type !== 'ecorismap-connector-handoff') return;
    done = true;
    button.disabled = true;
    show('確かめています…');
    let result;
    try {
      const response = await fetch('/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data.payload) });
      const body = await response.json().catch(() => ({}));
      result = { ok: response.ok && body.ok === true, message: typeof body.message === 'string' ? body.message : undefined };
    } catch (e) {
      result = { ok: false, message: 'Claude デスクトップの接続の受け口に届きませんでした。Claude からもう一度接続してください。' };
    }
    win.postMessage({ type: 'ecorismap-connector-result', ok: result.ok, message: result.message }, webOrigin);
    if (result.ok) show('接続しました。このページは閉じてかまいません。Claude に戻って続けてください。', 'ok');
    else show('接続できませんでした。' + (result.message ? '\\n' + result.message : ''), 'ng');
  });
})();
</script></body></html>`;

