import type { Config } from './config.js';
import { CredentialStore, type Credentials } from './credentials.js';
import { Connection, NotConnectedError } from './firebase.js';
import { HandoffReceiver, type HandoffResult } from './handoff.js';

/**
 * 接続の状態（未接続・接続待ち・接続済み）をまとめて持つ。
 * ツールはここから Connection を受け取って読む。失効していたら保存済みの情報を消し、接続し直しを求める。
 */
export class Account {
  private store: CredentialStore;
  private receiver: HandoffReceiver;
  private connection?: Connection;
  private loaded = false;

  constructor(private config: Config) {
    this.store = new CredentialStore(config);
    this.receiver = new HandoffReceiver(config);
  }

  private use(credentials: Credentials): Connection {
    this.connection = new Connection(this.config, credentials, async (refreshToken) => {
      await this.store.save({ ...credentials, refreshToken });
    });
    return this.connection;
  }

  /** 接続先の設定（Storage の場所など）。 */
  get configuration(): Config {
    return this.config;
  }

  /** 接続済みなら Connection を返す。未接続・失効なら NotConnectedError。 */
  async getConnection(): Promise<Connection> {
    if (!this.connection && !this.loaded) {
      this.loaded = true;
      const saved = await this.store.load();
      if (saved) this.use(saved);
    }
    if (!this.connection) {
      throw new NotConnectedError(
        this.receiver.isWaiting
          ? 'ブラウザで開いた接続用のページから、接続の確認を済ませてください'
          : 'EcorisMapと接続していません。connect_ecorismap で接続してください'
      );
    }
    return this.connection;
  }

  /** 失効が分かったときに呼ぶ。保存済みの情報を消す。 */
  async forget(): Promise<void> {
    this.connection = undefined;
    await this.store.clear();
  }

  async status(): Promise<{ connected: boolean; email?: string; waiting: boolean }> {
    try {
      const connection = await this.getConnection();
      return { connected: true, email: connection.email, waiting: false };
    } catch {
      return { connected: false, waiting: this.receiver.isWaiting };
    }
  }

  /**
   * 接続を始める。ブラウザで接続ページを開き、waitMs まで受け渡しを待つ。
   * 待ちきれなければ受け口は開いたまま返す（あとで受け渡しが届けば、その時点で接続済みになる）。
   */
  async connect(waitMs: number): Promise<{ result?: HandoffResult; url: string }> {
    const { url, promise } = await this.beginConnect();
    const timeout = new Promise<undefined>((resolvePromise) => setTimeout(() => resolvePromise(undefined), waitMs).unref());
    const result = await Promise.race([promise, timeout]);
    return { result, url };
  }

  /** 受け口を開いて接続ページのURLを返す。promise は受け渡しが済む（または時間切れになる）と解決する。 */
  beginConnect(): Promise<{ url: string; promise: Promise<HandoffResult> }> {
    return this.receiver.start(async (credentials) => {
      await this.store.save(credentials);
      this.use(credentials);
    });
  }

  async disconnect(): Promise<void> {
    this.receiver.stop();
    await this.forget();
  }
}
