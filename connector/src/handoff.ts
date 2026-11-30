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
 * 2. 既定のブラウザで Web版の接続ページ（?connector=1&port=…&state=…）を開く
 * 3. ログイン済みのWeb版が確認画面を出し、利用者が押したときだけ POST /handoff で送ってくる
 * 4. state・送り元（Origin）・中身を確かめ、受け取った鍵が公開鍵台帳の現行鍵と対かを本番で確かめてから保存する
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
   * 受け口を開いてブラウザで接続ページを開く。開いている途中なら、その受け口をそのまま使う。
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

    const corsHeaders = {
      'Access-Control-Allow-Origin': this.config.webOrigin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      // https のページから手元のPCへの通信に、ブラウザが求める許可（Private Network Access）
      'Access-Control-Allow-Private-Network': 'true',
      Vary: 'Origin',
    };
    const reply = (res: ServerResponse, status: number, body: object) => {
      res.writeHead(status, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    let handled = false;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      // 送り元は接続ページのオリジンだけ。他のサイトから送らせない
      if (req.headers.origin !== this.config.webOrigin) {
        res.writeHead(403).end();
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders).end();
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
          // 別の接続ページ（古いタブや、他人が用意したリンク）からの送信。受け口は閉じずに待ち続ける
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
      server.close();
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
    const { port } = server.address() as AddressInfo;
    const url = new URL(this.config.webUrl);
    url.searchParams.set('connector', '1');
    url.searchParams.set('port', String(port));
    url.searchParams.set('state', state);
    this.pending = { url: url.toString(), promise, server };
    openBrowser(this.pending.url);
    return this.pending;
  }

  stop(): void {
    this.pending?.server.close();
    this.pending = undefined;
  }
}
