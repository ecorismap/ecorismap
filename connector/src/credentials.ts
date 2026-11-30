import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Config } from './config.js';

/**
 * Web版から受け取ったログイン情報と識別秘密鍵。PCの外には出さない（Claudeにも渡さない）。
 * - macOS（本番）: キーチェーン。値はコマンドの引数に載せず、security の対話モードへ標準入力で渡す
 *   （引数に載せると、同じPCの他のプロセスから ps で一瞬見える）
 * - それ以外: 本人だけが読めるファイル（0600）
 */
export type Credentials = {
  uid: string;
  email: string;
  refreshToken: string;
  privateKey: string;
  keyVersion: number;
  savedAt: string;
};

const KEYCHAIN_SERVICE = 'EcorisMap Claude connector';

const isCredentials = (value: unknown): value is Credentials => {
  const v = value as Partial<Credentials>;
  return (
    typeof v?.uid === 'string' &&
    typeof v.email === 'string' &&
    typeof v.refreshToken === 'string' &&
    typeof v.privateKey === 'string' &&
    typeof v.keyVersion === 'number'
  );
};

const run = (command: string, args: string[], input?: string): Promise<{ code: number; stdout: string }> =>
  new Promise((resolvePromise) => {
    const child = execFile(command, args, { encoding: 'utf8', maxBuffer: 1024 * 1024 }, (error, stdout) => {
      const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
      resolvePromise({ code, stdout: stdout ?? '' });
    });
    if (input !== undefined) child.stdin?.end(input);
  });

export class CredentialStore {
  constructor(private config: Config) {}

  async load(): Promise<Credentials | undefined> {
    let text: string | undefined;
    if (this.config.useKeychain) {
      const result = await run('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', this.config.projectId, '-w']);
      if (result.code === 0) text = Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
    } else {
      text = await readFile(this.config.credentialFile, 'utf8').catch(() => undefined);
    }
    if (!text) return undefined;
    try {
      const parsed: unknown = JSON.parse(text);
      return isCredentials(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  async save(credentials: Credentials): Promise<void> {
    const text = JSON.stringify(credentials);
    if (this.config.useKeychain) {
      // base64 にして、対話モードのコマンド行で引用符の扱いに困らないようにする
      const value = Buffer.from(text, 'utf8').toString('base64');
      const command = `add-generic-password -U -s "${KEYCHAIN_SERVICE}" -a "${this.config.projectId}" -w "${value}"\n`;
      const result = await run('security', ['-i'], command);
      if (result.code !== 0) throw new Error('キーチェーンに保存できませんでした');
      return;
    }
    await mkdir(dirname(this.config.credentialFile), { recursive: true, mode: 0o700 });
    await writeFile(this.config.credentialFile, text, { mode: 0o600 });
  }

  async clear(): Promise<void> {
    if (this.config.useKeychain) {
      await run('security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', this.config.projectId]);
      return;
    }
    await rm(this.config.credentialFile, { force: true });
  }
}
