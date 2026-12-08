import { deleteApp, initializeApp, initializeServerApp, type FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import type { Config } from './config.js';
import type { Credentials } from './credentials.js';
import { CONNECTOR_VERSION } from './version.js';

/** 古い版のコネクタへの案内。利用者がそのまま読める文にする（Claude がこのまま伝える）。 */
export const outdatedMessage = (minVersion: unknown): string =>
  `EcorisMapのClaude拡張機能が古くなっています（この版: ${CONNECTOR_VERSION}` +
  (typeof minVersion === 'string' ? `、必要な版: ${minVersion} 以上` : '') +
  '）。EcorisMapのWeb版のアカウント設定「Claudeデスクトップと接続」から最新の拡張機能をダウンロードし、' +
  'インストールし直してください。接続し直す必要はありません';

/** 接続が無い・切れた。revoked=true はログイン情報の失効（保存済みの情報を捨てて接続し直してもらう）。 */
export class NotConnectedError extends Error {
  constructor(
    message: string,
    readonly revoked = false
  ) {
    super(message);
  }
}

/** コネクタが古く、発行関数に断られた。接続し直しても直らないので、更新だけを案内する。 */
export class OutdatedConnectorError extends NotConnectedError {}

type IdToken = { token: string; uid: string; expiresAtMs: number };
type AppCheckToken = { token: string; expiresAtMs: number };

// 期限ぎりぎりで使うと、問い合わせの途中で切れることがある。余裕を持って取り直す
const RENEW_MARGIN_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;

/** IDトークンの中身から uid と期限を読む（署名の検証はサーバーが行う。ここでは使い分けにだけ使う）。 */
const decodeIdToken = (token: string): { uid: string; expMs: number } => {
  const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
    user_id?: string;
    sub?: string;
    exp?: number;
  };
  return { uid: payload.user_id ?? payload.sub ?? '', expMs: (payload.exp ?? 0) * 1000 };
};

/** 失効を意味する更新エラー。これ以外（通信の失敗など）では接続を捨てない。 */
const REVOKED_ERRORS = ['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN', 'INVALID_GRANT_TYPE'];

/**
 * リフレッシュトークンから、IDトークン・App Check トークン・Firestore を用意する。
 * - IDトークンの更新（securetoken）は App Check なしで通る（段階Aで確認）
 * - App Check トークンは getConnectorAppCheckToken で発行（段階B）。エミュレータでは不要
 * - Firestore は「サーバー向けのアプリ」に両トークンを渡して使う。トークンが変わったら作り直す
 */
export class Connection {
  private idToken?: IdToken;
  private appCheckToken?: AppCheckToken;
  private app?: { app: FirebaseApp; firestore: Firestore; idToken: string; appCheckToken?: string };

  constructor(
    private config: Config,
    private credentials: Credentials,
    /** 更新で新しいリフレッシュトークンが返ったときに保存する */
    private onRefreshTokenRotated: (refreshToken: string) => Promise<void>
  ) {}

  get uid(): string {
    return this.credentials.uid;
  }

  get email(): string {
    return this.credentials.email;
  }

  get privateKey(): string {
    return this.credentials.privateKey;
  }

  async getIdToken(): Promise<IdToken> {
    if (this.idToken && Date.now() < this.idToken.expiresAtMs - RENEW_MARGIN_MS) return this.idToken;
    const response = await fetch(this.config.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.credentials.refreshToken }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => ({}))) as {
      id_token?: string;
      refresh_token?: string;
      error?: { message?: string };
    };
    if (!response.ok || typeof json.id_token !== 'string') {
      const reason = json.error?.message ?? `HTTP ${response.status}`;
      if (REVOKED_ERRORS.some((code) => reason.startsWith(code))) {
        throw new NotConnectedError('ログイン情報が失効しています。EcorisMapと接続し直してください', true);
      }
      throw new Error(`IDトークンを更新できませんでした（${reason}）`);
    }
    const { uid, expMs } = decodeIdToken(json.id_token);
    if (uid !== this.credentials.uid) {
      throw new NotConnectedError('ログイン情報が、受け取った暗号化キーのアカウントと一致しません。接続し直してください', true);
    }
    this.idToken = { token: json.id_token, uid, expiresAtMs: expMs };
    if (typeof json.refresh_token === 'string' && json.refresh_token !== this.credentials.refreshToken) {
      this.credentials = { ...this.credentials, refreshToken: json.refresh_token };
      await this.onRefreshTokenRotated(json.refresh_token);
    }
    return this.idToken;
  }

  private async getAppCheckToken(idToken: string): Promise<AppCheckToken | undefined> {
    if (!this.config.appCheckEndpoint) return undefined;
    if (this.appCheckToken && Date.now() < this.appCheckToken.expiresAtMs - RENEW_MARGIN_MS) return this.appCheckToken;
    const response = await fetch(this.config.appCheckEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ data: { connectorVersion: CONNECTOR_VERSION } }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => ({}))) as {
      result?: { token?: string; expireTimeMillis?: number };
      error?: { status?: string; message?: string; details?: { minVersion?: unknown } };
    };
    if (!response.ok || typeof json.result?.token !== 'string') {
      if (json.error?.status === 'UNAUTHENTICATED') {
        throw new NotConnectedError('ログイン情報が失効しています。EcorisMapと接続し直してください', true);
      }
      if (json.error?.status === 'FAILED_PRECONDITION' && json.error.message === 'connector-outdated') {
        // 接続情報は消さない（更新すれば、そのまま使える）
        throw new OutdatedConnectorError(outdatedMessage(json.error.details?.minVersion), false);
      }
      if (json.error?.status === 'RESOURCE_EXHAUSTED') {
        throw new Error('短時間に接続を繰り返したため、一時的に止められています。しばらく待ってからやり直してください');
      }
      throw new Error(`App Check トークンを取得できませんでした（${json.error?.status ?? `HTTP ${response.status}`}）`);
    }
    this.appCheckToken = { token: json.result.token, expiresAtMs: json.result.expireTimeMillis ?? Date.now() + 30 * 60 * 1000 };
    return this.appCheckToken;
  }

  /**
   * Cloud Storage を本人の権限で読むための要求ヘッダー（REST）。
   * 写真の保存先の URL にあるトークン（?token=）はルールを素通りするので使わず、IDトークンと App Check で読む。
   */
  async getStorageHeaders(): Promise<{ [name: string]: string }> {
    const idToken = await this.getIdToken();
    const appCheckToken = await this.getAppCheckToken(idToken.token);
    return {
      Authorization: `Firebase ${idToken.token}`,
      ...(appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken.token } : {}),
    };
  }

  /** 本人の権限（Security Rules）で読む Firestore。Admin SDK は使わない。 */
  async getFirestore(): Promise<Firestore> {
    const idToken = await this.getIdToken();
    const appCheckToken = await this.getAppCheckToken(idToken.token);
    if (this.app && this.app.idToken === idToken.token && this.app.appCheckToken === appCheckToken?.token) {
      return this.app.firestore;
    }
    const previous = this.app;
    const options = { projectId: this.config.projectId, apiKey: this.config.apiKey };
    let app: FirebaseApp;
    let firestore: Firestore;
    if (this.config.emulator) {
      // サーバー向けのアプリは、受け取ったIDトークンを本番のログインAPIで確かめようとするので、エミュレータでは使えない。
      // エミュレータの Firestore には、IDトークンと同じ中身を「模擬トークン」として渡す（Rules は同じように効く）
      app = initializeApp(options, `connector-${Date.now()}`);
      firestore = getFirestore(app);
      connectFirestoreEmulator(firestore, this.config.emulator.host, this.config.emulator.firestorePort, {
        mockUserToken: {
          sub: idToken.uid,
          user_id: idToken.uid,
          email: this.credentials.email,
          email_verified: true,
          firebase: { sign_in_provider: 'password', identities: {} },
        },
      });
    } else {
      app = initializeServerApp(options, {
        authIdToken: idToken.token,
        ...(appCheckToken ? { appCheckToken: appCheckToken.token } : {}),
      });
      await getAuth(app).authStateReady();
      firestore = getFirestore(app);
    }
    this.app = { app, firestore, idToken: idToken.token, appCheckToken: appCheckToken?.token };
    if (previous) await deleteApp(previous.app).catch(() => undefined);
    return firestore;
  }
}
