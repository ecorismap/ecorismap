#!/usr/bin/env node
/**
 * Web (Metro) ビルド用の静的アセットを public/static/ へコピーする。
 *
 * webpack 時代の CopyWebpackPlugin 相当。Metro は wasm/data を「アセット」として
 * 自動コピーしないため、HTTP 配信できるよう public/ 配下へ置く。
 *  - gdal3.js: PDF.web.ts の initGdalJs({ path: 'static' }) が /static/gdal3.* を参照
 *  - pdf.worker: PDF.web.ts の GlobalWorkerOptions.workerSrc = '/static/pdf.worker.min.mjs'
 *
 * public/static/ は生成物のため .gitignore 済み。`yarn web` / `yarn build:web` の前に実行する。
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nodeModules = path.join(root, 'node_modules');
const destDir = path.join(root, 'public', 'static');

// [node_modules からの相対パス, コピー先ファイル名]
const assets = [
  ['gdal3.js/dist/package/gdal3.js', 'gdal3.js'],
  ['gdal3.js/dist/package/gdal3WebAssembly.wasm', 'gdal3WebAssembly.wasm'],
  ['gdal3.js/dist/package/gdal3WebAssembly.data', 'gdal3WebAssembly.data'],
  // 非min版を配信する。min版にはgeo抽出パッチ(patches/pdfjs-dist+4.5.136.patch)が当たらず、
  // PDFインポート時の地理参照(page._pageInfo.geo)取得が失敗するため。配信名は従来どおり。
  ['pdfjs-dist/build/pdf.worker.mjs', 'pdf.worker.min.mjs'],
  // SQLite.web.ts の sqlite3InitModule({ locateFile: f => `/static/${f}` }) が参照
  ['@sqlite.org/sqlite-wasm/sqlite-wasm/jswasm/sqlite3.wasm', 'sqlite3.wasm'],
];

try {
  fs.mkdirSync(destDir, { recursive: true });
} catch (e) {
  console.warn(`copy-web-assets: could not create ${destDir}: ${e.message}`);
  process.exit(0);
}

for (const [rel, name] of assets) {
  const src = path.join(nodeModules, rel);
  const dest = path.join(destDir, name);
  try {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dest);
    } else {
      console.warn(`copy-web-assets: source not found, skipping: ${rel}`);
    }
  } catch (e) {
    console.warn(`copy-web-assets: could not copy ${rel}: ${e.message}`);
  }
}

// Claudeデスクトップの拡張機能（.mcpb）。アカウント設定の「Claudeデスクトップと接続」からダウンロードさせる。
// connector/ で `npm run build:mcpb` を済ませておくと、その版を public/connector/EcorisMap.mcpb として同梱する
// （いつも同じURLで最新版を配るため、ファイル名に版は付けない）。無ければ警告だけ出す。
// 中にコネクタ専用のAPIキーが入るので、public/connector/ は .gitignore 済み。
try {
  const connectorVersion = JSON.parse(fs.readFileSync(path.join(root, 'connector', 'package.json'), 'utf8')).version;
  const mcpb = path.join(root, 'connector', 'dist', `ecorismap-claude-connector-${connectorVersion}.mcpb`);
  const connectorDir = path.join(root, 'public', 'connector');
  if (fs.existsSync(mcpb)) {
    fs.mkdirSync(connectorDir, { recursive: true });
    fs.copyFileSync(mcpb, path.join(connectorDir, 'EcorisMap.mcpb'));
  } else {
    console.warn(`copy-web-assets: Claude拡張機能が未ビルドです（cd connector && npm run build:mcpb）: ${path.relative(root, mcpb)}`);
  }
} catch (e) {
  console.warn(`copy-web-assets: could not copy the Claude extension: ${e.message}`);
}
