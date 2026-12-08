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
| `get_layer_records` | 地物をGeoJSONで返す。`filters` で数・日付・時刻の範囲、部分一致、候補、空かで絞れる（日付・月・年だけの指定はその期間全体） |
| `summarize_layer` | 項目ごとの件数（`groupBy`、日付は日・週・月・年でまとめる）と統計（`stats`）だけを返す。記録は返さない |
| `search_projects` | 参加しているプロジェクトをまたいで、文字・項目の条件・レイヤ名で探す。約40秒で区切り、続きは `projectIds` で探す |
| `get_record_photos` | 記録の写真を画像で返す。Storage から本人の権限で読み、このPCで復号し、向きを直して長辺1568pxに縮める。`size: preview` は記録の中の縮小版 |

| `list_survey_presets` | 調査用プロジェクトに使える地図・野帳のプリセット、独自の項目の形式、公開範囲の意味 |
| `draft_survey_project` | 新しいプロジェクト（地図・野帳のレイヤ・調査範囲・最初に表示する位置）の下書き。何も書かずに要約と draftId を返す |
| `create_survey_project` | 確認した下書き（draftId と同じ名前）のとおりに作る。このPCで暗号化して保存し、読み戻して確かめる |

プロジェクトの作成は新しいプロジェクトだけで、既存のプロジェクトには書かない。作った人がオーナーになる。
調査範囲は利用者のファイル・座標からだけ面にする（地名なら最初に表示する位置だけ）。種名などの候補リスト（辞書）はまだ載せない。
作成は1時間に5件まで。途中で失敗したら作りかけを消す。

写真は、元の写真が読めないとき（クラウドに上がっていない・HEIC 形式・大きすぎる）は記録の中の縮小版を理由つきで返す。
読んだレイヤは5分ほど覚えておき、Firestore の版が変わっていなければ復号し直さない（横断検索だけは確かめずに使う）。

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
| `src/geojson.ts` | 記録 → GeoJSON、写真情報の除去（写真名と写真idだけ残す） |
| `src/filters.ts` | 絞り込み・集計（値の形はアプリの Data.ts・DataEditCheck.tsx に合わせる） |
| `src/photos.ts` | 写真の保存先・Storage からの読み出し・縮小（jpeg-js）・EXIF の向き |
| `scripts/seed-emulator.ts` | 検証データ（読める・読めないの各パターン） |
| `scripts/smoke.ts` | 受け渡しと全ツールの通し確認（エミュレータ） |
| `scripts/handoff-live.ts` | 本番での受け渡しの確認 |
| `scripts/appcheck-feasibility.ts` | 本番でのApp Checkの確認 |
