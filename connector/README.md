# EcorisMap Claudeコネクタ（試作）

EcorisMapの共有プロジェクトを、Claudeデスクトップから読むためのローカルMCPサーバー。
復号は利用者のPCで行う。設計と残りの課題は [docs/CLAUDE_CONNECTOR_DESIGN.md](../docs/CLAUDE_CONNECTOR_DESIGN.md)。

**エミュレータ専用。** 本番にはつながない（projectId は `demo-` で始まるものだけ受け付ける）。

## 動かす

```bash
cd connector
npm install
npm run emu:smoke   # エミュレータ起動 → 検証データ作成 → MCP経由で全ツールを呼んで確認 → 終了
npm test            # 単体テスト
```

前提: Java 21、9099番と8080番が空いていること（`yarn emu` や `yarn e2e:web:emu` と同時には動かせない）。

## Claudeデスクトップから試す

1. エミュレータを起動したままにする: `npm run emu:start`
2. 別の端末で検証データを作る: `npm run seed`
3. Claudeデスクトップの設定（`~/Library/Application Support/Claude/claude_desktop_config.json`）に追加して再起動する。

```json
{
  "mcpServers": {
    "ecorismap": {
      "command": "npx",
      "args": ["tsx", "/絶対パス/ecorismap/connector/src/index.ts"]
    }
  }
}
```

4. 「EcorisMapのプロジェクト一覧を見せて」「猛禽類調査2026の確認地点を種名ごとに数えて」などと頼む。

エミュレータは止めるとデータが消える。起動し直したら `npm run seed` もやり直す。

## 構成

| ファイル | 役割 |
|---|---|
| `src/index.ts` | 起動（ログイン → MCPサーバーをstdioで開始） |
| `src/server.ts` | ツールの定義（読み取り3本） |
| `src/ecorismap.ts` | 鍵の開封・Firestoreからの読み出し・復号 |
| `src/crypto.ts` `src/chunks.ts` | アプリから写した暗号処理と世代選択 |
| `src/geojson.ts` | 記録 → GeoJSON、絞り込み、写真情報の除去 |
| `scripts/seed-emulator.ts` | 検証データ（読める・読めないの各パターン） |
| `scripts/smoke.ts` | MCPクライアントとして全ツールを呼ぶ通し確認 |
