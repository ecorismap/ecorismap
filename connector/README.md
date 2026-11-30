# EcorisMap Claudeコネクタ（試作）

EcorisMapの共有プロジェクトを、Claudeデスクトップから読むためのローカルMCPサーバー。
復号は利用者のPCで行う。設計と残りの課題は [docs/CLAUDE_CONNECTOR_DESIGN.md](../docs/CLAUDE_CONNECTOR_DESIGN.md)。

## 使い方（本番）

1. 拡張機能のファイル（`ecorismap-claude-connector-<版>.mcpb`）を開き、Claudeデスクトップの画面でインストールする。
   作り方は下の「配布物を作る」。開発中にソースから直接動かすときは、Claudeデスクトップの設定
   （`~/Library/Application Support/Claude/claude_desktop_config.json`）に `"command": "npx", "args": ["tsx", "/絶対パス/ecorismap/connector/src/index.ts"]` を追加する。

2. チャットで「EcorisMapのプロジェクト一覧を見せて」などと頼む。未接続なら、Claudeが `connect_ecorismap` を呼び、
   ブラウザで接続用のページ（`http://127.0.0.1:<port>/`）が開く。「EcorisMap を開いて接続」を押し、開いたWeb版で
   ログイン（必要ならPINで暗号化キーを復元）して「接続する」を押す。
3. 接続情報はmacOSのキーチェーン（それ以外のOSはホーム下の `.ecorismap-connector/`、本人だけが読める権限）に保存され、
   次からは頼むだけで読める。解除はチャットで「EcorisMapとの接続を解除して」（`disconnect_ecorismap`）。

コネクタ専用のAPIキーが要る（アプリのキーはWebページからしか使えないため）。`ECORISMAP_CONNECTOR_API_KEY` か
`connector/.local/connector-api-key.txt`（gitの管理対象外）に置く。

接続ページはまだ本番のWeb版にデプロイしていない。開発サーバーや手元のWeb版で試すときは
`ECORISMAP_CONNECTOR_WEB_URL=https://www.ecoris.co.jp/pukiwiki/map/ecorismap/`（または `http://localhost:8081/`）を付ける
（`scripts/handoff-live.ts` 参照）。

## ツール

| ツール | 内容 |
|---|---|
| `connect_ecorismap` | 接続用のページを開き、Web版から受け取って接続する（PINやパスワードは会話に出さない） |
| `disconnect_ecorismap` | このPCに保存した接続情報を消す |
| `list_projects` | 所属するプロジェクトの名前・概要・役割・メンバー数。読めないものは理由つき |
| `get_project_layers` | レイヤ名・種別（点/線/面）・属性項目 |
| `get_layer_records` | 地物をGeoJSONで返す。件数・範囲・属性の一致で絞れる |

## 開発

```bash
cd connector
npm install
npm run emu:smoke   # エミュレータ起動 → 検証データ作成 → 受け渡しと全ツールを通しで確認 → 終了
npm test            # 単体テスト
```

エミュレータで動かすときは `ECORISMAP_CONNECTOR_MODE=emulator`（`npm run start:emulator`）。
projectId は `demo-` で始まるものだけ受け付ける。前提: Java 21、9099番と8080番が空いていること。

## 配布物を作る

```bash
cd connector
npm run build:mcpb   # → dist/ecorismap-claude-connector-<版>.mcpb
```

- 依存を esbuild で1つのファイル（`server/index.mjs`）にまとめ、暗号ライブラリのwasm・アイコン・manifest と一緒に固める。
- コネクタ専用のAPIキーを埋め込む（`ECORISMAP_CONNECTOR_API_KEY` か `.local/connector-api-key.txt`）。
- 版を上げるときは `package.json` と `src/version.ts` を揃えて上げる（揃っていなければビルドが止まる）。
- 古い版を使えなくするには、functions の `MIN_CONNECTOR_VERSION` を上げて `getConnectorAppCheckToken` をデプロイする。
- 同梱版をエミュレータで確かめる: `.mcpb` を展開し、`SMOKE_SERVER=<展開先>/server/index.mjs npm run smoke`。

## 構成

| ファイル | 役割 |
|---|---|
| `src/index.ts` | 起動（MCPサーバーをstdioで開始） |
| `src/server.ts` | ツールの定義 |
| `src/account.ts` | 接続の状態（未接続・接続待ち・接続済み） |
| `src/handoff.ts` | Web版からの受け渡しの受け口と起点ページ（127.0.0.1・一度きり・10分・postMessage） |
| `src/credentials.ts` | 接続情報の保存（キーチェーン／ファイル） |
| `src/firebase.ts` | IDトークンの更新・App Checkトークンの取得・Firestore |
| `src/config.ts` | 本番／エミュレータの切り替え |
| `src/version.ts` | コネクタの版（発行関数で古い版を断る） |
| `scripts/build-mcpb.ts` | 配布物（.mcpb）を作る |
| `src/ecorismap.ts` | 鍵の開封・読み出し・復号 |
| `src/crypto.ts` `src/chunks.ts` | アプリから写した暗号処理と世代選択 |
| `src/geojson.ts` | 記録 → GeoJSON、絞り込み、写真情報の除去 |
| `scripts/seed-emulator.ts` | 検証データ（読める・読めないの各パターン） |
| `scripts/smoke.ts` | 受け渡しと全ツールの通し確認（エミュレータ） |
| `scripts/handoff-live.ts` | 本番での受け渡しの確認 |
| `scripts/appcheck-feasibility.ts` | 本番でのApp Checkの確認 |
