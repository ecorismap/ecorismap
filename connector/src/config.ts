import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 試作の設定。エミュレータ専用で、本番にはつながない。
 * projectId は demo- で始まるものだけ受け付ける（demo- のIDは実在のプロジェクトに届かない）。
 */

export const PROJECT_ID = process.env.ECORISMAP_CONNECTOR_PROJECT_ID ?? 'demo-ecorismap-connector';
export const EMULATOR_HOST = '127.0.0.1';
export const AUTH_EMULATOR_PORT = 9099;
export const FIRESTORE_EMULATOR_PORT = 8080;

export const assertEmulatorOnly = (): void => {
  if (!PROJECT_ID.startsWith('demo-')) {
    throw new Error(
      `この試作はエミュレータ専用です。projectId は demo- で始まる必要があります（指定: ${PROJECT_ID}）`
    );
  }
};

const connectorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CREDENTIALS_PATH = resolve(connectorRoot, '.local', 'credentials.json');

/**
 * ログイン情報と識別秘密鍵。試作では seed が書くローカルファイルから読む。
 * 本番では、ログイン済みのWeb版から受け取ってOSのキーチェーンに置く（設計書3章）。
 */
export type Credentials = { email: string; password: string; privateKey: string };

export const loadCredentials = (): Credentials => {
  const path = process.env.ECORISMAP_CONNECTOR_CREDENTIALS ?? DEFAULT_CREDENTIALS_PATH;
  let parsed: Partial<Credentials>;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<Credentials>;
  } catch {
    throw new Error(`ログイン情報のファイルを読めません: ${path}（先に npm run seed を実行）`);
  }
  if (typeof parsed.email !== 'string' || typeof parsed.password !== 'string' || typeof parsed.privateKey !== 'string') {
    throw new Error(`ログイン情報のファイルの形式が違います: ${path}`);
  }
  return { email: parsed.email, password: parsed.password, privateKey: parsed.privateKey };
};
