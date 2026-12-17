/**
 * Claudeデスクトップの拡張機能（.mcpb）を作る。
 *
 *   npm run build:mcpb   → dist/ecorismap-claude-connector-<版>.mcpb
 *
 * - src/index.ts を esbuild で1つのファイル（server/index.mjs）にまとめる。依存（firebase・MCP SDK・暗号）はすべて同梱
 * - 暗号ライブラリの wasm（libfoundation.wasm）は、読み込み元と同じ場所に置く
 * - コネクタ専用のAPIキーを埋め込む（秘密ではないがリポジトリには書かない。環境変数か .local のファイルから読む）
 * - 版は src/version.ts・package.json・manifest で揃っていることを確かめる（発行関数の版確認に使うため）
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { CONNECTOR_VERSION } from '../src/version.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'build', 'mcpb');
const distDir = resolve(root, 'dist');
const require = createRequire(import.meta.url);

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string };
if (pkg.version !== CONNECTOR_VERSION) {
  throw new Error(`版が揃っていません（package.json ${pkg.version} / src/version.ts ${CONNECTOR_VERSION}）`);
}

const apiKey = (() => {
  const fromEnv = process.env.ECORISMAP_CONNECTOR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    return readFileSync(resolve(root, '.local', 'connector-api-key.txt'), 'utf8').trim();
  } catch {
    return '';
  }
})();
if (!apiKey) throw new Error('コネクタ専用のAPIキーがありません（ECORISMAP_CONNECTOR_API_KEY か .local/connector-api-key.txt）');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(resolve(outDir, 'server'), { recursive: true });

await build({
  entryPoints: [resolve(root, 'src', 'index.ts')],
  outfile: resolve(outDir, 'server', 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // 同梱した CommonJS の依存と、wasm を __dirname から探す暗号ライブラリのために、ESM でも require/__dirname を使えるようにする
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      'const require = __createRequire(import.meta.url);',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __pathDirname(__filename);',
    ].join('\n'),
  },
  define: { __ECORISMAP_CONNECTOR_API_KEY__: JSON.stringify(apiKey) },
  legalComments: 'external',
  logLevel: 'warning',
});

// 暗号ライブラリ（virgil-crypto の Node 版）は、読み込み元のフォルダから libfoundation.wasm を読む
const wasm = resolve(dirname(require.resolve('@virgilsecurity/core-foundation/node.es.js')), 'libfoundation.wasm');
copyFileSync(wasm, resolve(outDir, 'server', 'libfoundation.wasm'));
copyFileSync(resolve(root, '..', 'src', 'assets', 'icon.png'), resolve(outDir, 'icon.png'));

const manifest = {
  manifest_version: '0.3',
  name: 'ecorismap',
  display_name: 'EcorisMap',
  version: CONNECTOR_VERSION,
  description: 'EcorisMap の共有プロジェクトを Claude から読み取り、調査用のプロジェクトを作ります',
  long_description:
    'EcorisMap の組織アカウントで参加している共有プロジェクトの一覧・レイヤ・記録（ポイント・ライン・ポリゴン）を、Claude デスクトップから読めるようにします。' +
    '地図・野帳・調査範囲をそろえた新しい調査用プロジェクトも作れます（既存のプロジェクトには書き込みません）。' +
    '暗号化されたデータは、このパソコンの中だけで復号します。接続には EcorisMap の Web 版でのログインと、アカウント設定での許可が必要です。' +
    '読み込んだデータは、Claude が答えるために Anthropic のサービスで処理されます。原則として AI の学習には使われません。',
  author: { name: 'EcorisMap' },
  homepage: 'https://ecorismap.web.app/',
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/index.mjs',
    mcp_config: { command: 'node', args: ['${__dirname}/server/index.mjs'] },
  },
  tools: [
    { name: 'connect_ecorismap', description: 'EcorisMap と接続する（ブラウザで Web 版を開いてログイン情報を受け取る）' },
    { name: 'disconnect_ecorismap', description: 'EcorisMap との接続を解除し、このパソコンに保存した接続情報を消す' },
    { name: 'list_projects', description: '参加している共有プロジェクトの一覧' },
    { name: 'get_project_layers', description: 'プロジェクトのレイヤと属性項目' },
    { name: 'get_layer_records', description: 'レイヤの記録を GeoJSON で読む（数・日付の範囲や部分一致で絞れる）' },
    { name: 'summarize_layer', description: '項目ごとの件数や数の統計を出す（記録は返さない）' },
    { name: 'search_projects', description: '参加しているプロジェクトをまたいで記録を探す' },
    { name: 'get_record_photos', description: '記録の写真を画像として見る（このパソコンで復号する）' },
    { name: 'list_survey_presets', description: '調査用プロジェクトに使える地図と野帳のプリセット' },
    { name: 'draft_survey_project', description: '調査用プロジェクト（地図・野帳・調査範囲）の下書きを作る（書き込まない）' },
    { name: 'create_survey_project', description: '確認した下書きのとおりに新しいプロジェクトを作る' },
  ],
  compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: '>=20.0.0' } },
  keywords: ['EcorisMap', 'GIS', '野外調査'],
};
writeFileSync(resolve(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

mkdirSync(distDir, { recursive: true });
const output = resolve(distDir, `ecorismap-claude-connector-${CONNECTOR_VERSION}.mcpb`);
rmSync(output, { force: true });
const mcpb = resolve(root, 'node_modules', '.bin', 'mcpb');
execFileSync(mcpb, ['validate', resolve(outDir, 'manifest.json')], { stdio: 'inherit' });
execFileSync(mcpb, ['pack', outDir, output], { stdio: 'inherit' });
console.log(`\n作成しました: ${output}`);
