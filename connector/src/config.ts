import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * コネクタの接続先。
 * - production（既定）: 本番の EcorisMap。接続はWeb版からの受け渡し（設計書3章）、App Check は関数で発行（4章）
 * - emulator: 手元のFirebaseエミュレータ。テストと検証データ用。projectId は demo- で始まるものだけ
 */
export type Mode = 'production' | 'emulator';

const connectorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// テストで同梱版のサーバーを動かすときは、接続情報の置き場所を揃えるために上書きできる
export const LOCAL_DIR = process.env.ECORISMAP_CONNECTOR_LOCAL_DIR ?? resolve(connectorRoot, '.local');

const readMode = (): Mode => {
  const value = process.env.ECORISMAP_CONNECTOR_MODE ?? 'production';
  if (value !== 'production' && value !== 'emulator') {
    throw new Error(`ECORISMAP_CONNECTOR_MODE は production か emulator です（指定: ${value}）`);
  }
  return value;
};

/**
 * コネクタ専用のAPIキー。アプリのキーはWebページからの要求しか通さないので使えない。
 * 秘密ではない（配布物に入る）が、リポジトリが公開なのでソースには書かず、環境変数かローカルのファイルから読む。
 */
// 配布物（.mcpb）では、ビルド時に esbuild の define でキーを埋め込む（scripts/build-mcpb.ts）
declare const __ECORISMAP_CONNECTOR_API_KEY__: string | undefined;
const BUNDLED_API_KEY = typeof __ECORISMAP_CONNECTOR_API_KEY__ === 'string' ? __ECORISMAP_CONNECTOR_API_KEY__ : undefined;

const readApiKey = (mode: Mode): string => {
  if (mode === 'emulator') return 'emulator-only';
  const fromEnv = process.env.ECORISMAP_CONNECTOR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  if (BUNDLED_API_KEY) return BUNDLED_API_KEY;
  try {
    const fromFile = readFileSync(resolve(LOCAL_DIR, 'connector-api-key.txt'), 'utf8').trim();
    if (fromFile) return fromFile;
  } catch {
    // 下で案内する
  }
  throw new Error('コネクタ専用のAPIキーがありません（ECORISMAP_CONNECTOR_API_KEY か connector/.local/connector-api-key.txt）');
};

export type Config = {
  mode: Mode;
  projectId: string;
  apiKey: string;
  /** 接続ページを開くWeb版のURL。受け渡しの要求は、このURLのオリジンからだけ受け付ける */
  webUrl: string;
  webOrigin: string;
  /** IDトークンの更新（securetoken） */
  tokenEndpoint: string;
  /** コネクタ用 App Check トークンを発行する関数。エミュレータでは使わない（App Check を検査しないため） */
  appCheckEndpoint?: string;
  emulator?: { host: string; authPort: number; firestorePort: number; storagePort: number };
  /** 写真を読む Cloud Storage（REST）。ルールは本人の権限で効く */
  storage: { baseUrl: string; bucket: string };
  /** ログイン情報と鍵の保存先。production は macOS ならキーチェーン、それ以外はホーム下のファイル */
  credentialFile: string;
  useKeychain: boolean;
};

const PRODUCTION_PROJECT_ID = 'ecorismap';
const REGION = 'asia-northeast1';

export const loadConfig = (): Config => {
  const mode = readMode();
  const apiKey = readApiKey(mode);
  if (mode === 'emulator') {
    const projectId = process.env.ECORISMAP_CONNECTOR_PROJECT_ID ?? 'demo-ecorismap-connector';
    if (!projectId.startsWith('demo-')) {
      throw new Error(`エミュレータでは projectId は demo- で始まる必要があります（指定: ${projectId}）`);
    }
    const host = '127.0.0.1';
    const webUrl = process.env.ECORISMAP_CONNECTOR_WEB_URL ?? 'http://localhost:8082/';
    return {
      mode,
      projectId,
      apiKey,
      webUrl,
      webOrigin: new URL(webUrl).origin,
      tokenEndpoint: `http://${host}:9099/securetoken.googleapis.com/v1/token?key=${apiKey}`,
      emulator: { host, authPort: 9099, firestorePort: 8080, storagePort: 9199 },
      storage: { baseUrl: `http://${host}:9199`, bucket: `${projectId}.appspot.com` },
      credentialFile: resolve(LOCAL_DIR, `credentials-${projectId}.json`),
      useKeychain: false,
    };
  }
  const webUrl = process.env.ECORISMAP_CONNECTOR_WEB_URL ?? 'https://ecorismap.web.app/app/';
  const webOrigin = new URL(webUrl).origin;
  // 開発中に手元のWeb版（http://localhost）で受け渡すことはあるが、それ以外の http は受け付けない
  if (!webUrl.startsWith('https://') && new URL(webUrl).hostname !== 'localhost') {
    throw new Error(`Web版のURLは https で指定してください（指定: ${webUrl}）`);
  }
  return {
    mode,
    projectId: PRODUCTION_PROJECT_ID,
    apiKey,
    webUrl,
    webOrigin,
    tokenEndpoint: `https://securetoken.googleapis.com/v1/token?key=${apiKey}`,
    appCheckEndpoint: `https://${REGION}-${PRODUCTION_PROJECT_ID}.cloudfunctions.net/getConnectorAppCheckToken`,
    storage: { baseUrl: 'https://firebasestorage.googleapis.com', bucket: `${PRODUCTION_PROJECT_ID}.appspot.com` },
    credentialFile: resolve(homedir(), '.ecorismap-connector', `credentials-${PRODUCTION_PROJECT_ID}.json`),
    useKeychain: process.platform === 'darwin' && process.env.ECORISMAP_CONNECTOR_NO_KEYCHAIN !== '1',
  };
};
