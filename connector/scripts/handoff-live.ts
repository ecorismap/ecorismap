/**
 * 接続（Web版からの受け渡し）を本番で通しで確かめる。開発用。
 * 受け口を開いて起点ページのURLを表示し、そこから開いたWeb版で「接続する」が押されるのを待ってから、
 * 受け取った接続でプロジェクト一覧を読む（件数だけ表示。名前は出さない）。
 *
 *   ECORISMAP_CONNECTOR_WEB_URL=http://localhost:8081/ npx tsx scripts/handoff-live.ts
 *
 * 保存先は本番と同じ（macOS はキーチェーン）。解除は Claude の disconnect_ecorismap か --forget。
 */
process.env.ECORISMAP_CONNECTOR_OPEN_BROWSER ??= '0';
const { loadConfig } = await import('../src/config.js');
const { initializeCrypto } = await import('../src/crypto.js');
const { Account } = await import('../src/account.js');
const { EcorisMapReader } = await import('../src/ecorismap.js');

const config = loadConfig();
await initializeCrypto();
const account = new Account(config);

if (process.argv.includes('--forget')) {
  await account.disconnect();
  console.log('保存していた接続情報を消しました');
  process.exit(0);
}

const status = await account.status();
if (!status.connected) {
  const { url, promise } = await account.beginConnect();
  console.log(`起点ページ: ${url}`);
  const result = await promise;
  if (!result.ok) {
    console.log(`接続できませんでした: ${result.message}`);
    process.exit(1);
  }
  console.log(`接続しました（保存先: ${config.useKeychain ? 'キーチェーン' : config.credentialFile}）`);
} else {
  console.log('保存済みの接続を使います');
}

const projects = await new EcorisMapReader(account).listProjects();
const readable = projects.filter((p) => p.readable).length;
console.log(`プロジェクト一覧: ${projects.length}件（名前まで読めた ${readable}件 / 読めない ${projects.length - readable}件）`);
process.exit(0);
