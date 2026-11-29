import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { assertEmulatorOnly, loadCredentials } from './config.js';
import { initializeCrypto } from './crypto.js';
import { EcorisMapReader } from './ecorismap.js';
import { signIn } from './firebase.js';
import { createServer } from './server.js';

// stdout はMCPの通信に使うので、ログは stderr へ出す
const main = async () => {
  assertEmulatorOnly();
  // 暗号ライブラリの初期化は fetch を一時的に隠すので、通信を始める前に済ませる
  await initializeCrypto();
  const session = await signIn(loadCredentials());
  const server = createServer(new EcorisMapReader(session));
  await server.connect(new StdioServerTransport());
  // Claude側が接続を閉じたら終了する（Firebaseの接続が残っているとプロセスが自然には終わらない）
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));
  console.error('[ecorismap-connector] 起動しました（エミュレータ接続）');
};

main().catch((e) => {
  console.error('[ecorismap-connector] 起動に失敗しました:', e instanceof Error ? e.message : e);
  process.exit(1);
});
