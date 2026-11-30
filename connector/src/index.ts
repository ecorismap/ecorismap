import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Account } from './account.js';
import { loadConfig } from './config.js';
import { initializeCrypto } from './crypto.js';
import { createServer } from './server.js';
import { CONNECTOR_VERSION } from './version.js';

// stdout はMCPの通信に使うので、ログは stderr へ出す
const main = async () => {
  const config = loadConfig();
  // 暗号ライブラリの初期化は fetch を一時的に隠すので、通信を始める前に済ませる
  await initializeCrypto();
  const server = createServer(new Account(config));
  await server.connect(new StdioServerTransport());
  // Claude側が接続を閉じたら終了する（Firebaseの接続が残っているとプロセスが自然には終わらない）
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));
  console.error(`[ecorismap-connector] ${CONNECTOR_VERSION} 起動しました（${config.mode === 'emulator' ? 'エミュレータ' : '本番'}: ${config.projectId}）`);
};

main().catch((e) => {
  console.error('[ecorismap-connector] 起動に失敗しました:', e instanceof Error ? e.message : e);
  process.exit(1);
});
