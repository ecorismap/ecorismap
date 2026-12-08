# Claudeコネクタ設計（利用者PCで復号するローカルMCP）

2026-11-29 作成。状態: **読み取り専用。3章の受け渡しと4章のApp Checkまで実装し、開発サーバーのWeb版（Safari・Chrome）と本番のFirebaseで接続を確認済み（2026-11-30）**。接続ページは本番のWeb版に未デプロイ。

## 1. 目的と決めたこと

EcorisMapの利用者が、自分のClaudeから組織の共有プロジェクト（ポイント・軌跡・属性）を読み、集計や報告書づくりに使えるようにする。

- 共有プロジェクトは端末で暗号化しており、サーバーには暗号文しかない。この説明を崩さないため、**復号は利用者のPCで行う**。
- そのため、claude.aiの「コネクタの追加」（インターネット上のMCPサーバーへ接続する方式）ではなく、**Claudeデスクトップに入れるローカルMCPサーバー**として提供する。
- 代償: claude.aiのWeb版・スマホアプリからは使えない（了承済み）。
- サーバー側で復号する方式は採らない。接続中は利用者の秘密鍵と平文が運営者のサーバーを通ることになり、「サーバーには暗号文しかない」と言えなくなるため。

## 2. 構成

```
Claudeデスクトップ ──(stdio)── ローカルMCPサーバー（Node, connector/） ──(HTTPS)── Firebase
                                 ・Firebaseへログイン                          （暗号文のみ）
                                 ・識別秘密鍵をPC内に保管
                                 ・DEKの開封とデータの復号
```

読み取りの手順（アプリのWeb版と同じ）:

1. `projects` を `membersUid array-contains uid` で一覧する。
2. `projects/{id}/keys/{uid}` の `encDek` を、自分の識別秘密鍵で開封する。署名者は `publicKeys/{wrapperUid}`（合わなければ `history` の旧世代）で検証する。
3. 開封した鍵が、プロジェクトの `dekPublicKey` と対になっているか確かめる（`keys/*` はメンバーも書けるので、対でなければ採用しない）。
4. プロジェクト名（`projects/{id}.encdata`）、レイヤ定義（`settings/default.encdata`）、地物（`data/*` の `encdata`）をDEKで復号する。`data` は「レイヤ×利用者×公開範囲」ごとに、最新の完全な世代のチャンクだけを連結してから復号する。

### 利用者に必ず伝えること

- Claudeが読んだ内容は**Anthropicへ送られる**。暗号で守られるのは「EcorisMapのサーバー」に対してであり、Claudeに読ませた分はその外に出る。
- 説明文の案: 「この拡張機能は、あなたのPCでプロジェクトを復号し、Claudeが求めた部分だけをClaudeへ渡します。渡した内容はAnthropicのサービスで処理されます。EcorisMapのサーバーに平文が送られることはありません。」

### Claudeへ渡さないもの

- PIN・識別秘密鍵・DEK。
- 写真の復号鍵とダウンロードURL、サムネイル（記録には写真の枚数と名前だけを残す）。
- 他のメンバーの現在地（`position`）。

## 3. ログインと鍵の受け渡し（実装済み）

**PINをClaudeの会話に入力させてはならない**（入力した時点でAnthropicへ送られる）。PINによる復元は回数制限（5回連続で1時間）も消費するため、コネクタではPINを使わず、ログイン済みのWeb版から鍵を受け取る。

1. MCPサーバーが `127.0.0.1` の空きポートで一度きりの受け口を開き、使い捨ての `state` を作る。
2. 既定のブラウザで受け口の「起点ページ」`http://127.0.0.1:<port>/` を開く。
3. 利用者が起点ページの「EcorisMap を開いて接続」を押すと、Web版を `?connector=1&port=<port>&state=<state>` 付きの別ウインドウで開く。
4. Web版（ログイン済み・鍵あり）が確認画面を出す。「このPCのClaude拡張機能へ、ログイン情報と暗号鍵を渡します」と明示し、
   利用者が押したときだけ、開いた元（起点ページ）へ `postMessage` で渡す（`targetOrigin` は `http://127.0.0.1:<port>` に固定）。
5. 起点ページは送り元が開いたWeb版のウインドウとオリジンであることを確かめ、同じオリジンの `POST /handoff` で受け口へ送る。
6. MCPサーバーは `state` を照合し、受け取った鍵を確かめてからOSのキーチェーン（macOSのキーチェーン／Windowsの資格情報マネージャー）へ保存して受け口を閉じる。
   結果は起点ページから Web版へ `postMessage` で返す。

**Web版から `http://127.0.0.1` へ直接送らない理由（2026-11-30）**: 最初は Web版が受け口へ直接 `fetch` していたが、
Safari 26.4 は https のページから `http://127.0.0.1`／`http://localhost` への通信を混在コンテンツとして必ず止めた。
ウインドウ間の `postMessage` はブラウザの中だけで渡るため、Safari でも Chrome でも通り、Chrome のローカルネットワークアクセスの制限も受けない。

注意点:

- 受け口は `127.0.0.1` のみ・1回限り・10分で失効。`state` が合わない要求は捨てる。
- 受け口が受け付けるのは、Host が `127.0.0.1:<port>`（DNSリバインディング対策）で、Origin が起点ページ自身の送信だけ。
- 接続ページは、`port` と `state` 以外のパラメータを受け取らない（渡す相手を外部へ変えられないようにする）。
  悪意のあるサイトがWeb版を開いても、開いた元のオリジンが `http://127.0.0.1:<port>` でなければ `postMessage` は届かない。
- 解除（PC側の鍵とトークンの削除）は、そのPCのClaudeで `disconnect_ecorismap`。
- アプリには「全端末からログアウト」のような、アカウント側からまとめて失効させる機能は無い。リフレッシュトークンを失効させる手段は、
  パスワード変更（Firebaseが他のセッションを失効させる、と理解しているが未確認）か、運営者による失効（Admin SDK の revokeRefreshTokens）。
- 許可はブラウザ×アカウントごと（既定は許可しない・保存先は localStorage、`src/lib/connector/permission.ts`）。
  アカウント設定の「Claudeデスクトップと接続」（手順画面）で拡張機能をダウンロードするときに、説明つきの確認で許可する。
  接続ページが開いたブラウザでまだ許可していなければ、案内で突き返さずに、確認を「許可して接続」にしてその場で許可する
  （Claudeが開く既定のブラウザと、ダウンロードしたブラウザが違っても③が途切れないように。2026-11-30）。
  取り消しても、すでに接続したPCは切れない（コネクタは利用者のPCで動くので、Web版の設定では止められない）。

### 実装（2026-11-30）

- Web版: `src/components/atoms/ConnectorHandoff.web.tsx`（App直下に常駐）と `src/lib/connector/handoffRequest.ts`。
  Web版はURLで画面を切り替えない作りなので、接続ページは専用の画面ではなく「`?connector=1&port=…&state=…` 付きで開かれたら、
  ログインと暗号化キーがそろうのを待って確認ダイアログを出す」形にした。依頼の印は読んだ直後にアドレス欄から消す。
  送る鍵は `findLocalKeyMatchingLedger`（台帳の現行鍵と一致するものだけ）。リフレッシュトークンはWeb版のログインのものをそのまま渡す。
- コネクタ: `connector/src/handoff.ts`（受け口）・`account.ts`（状態）・`credentials.ts`（保存）・`firebase.ts`（トークン）。
  受け口は起点ページ（HTML、スクリプトは nonce つきCSPで縛る）と `POST /handoff` だけを持つ。受け取った鍵は、
  受け取ったログインで台帳 `publicKeys/{uid}` を読んで現行鍵と対かを確かめてから保存し、起点ページへ返事をする。
- 確認: エミュレータの通し確認（起点ページ・別名Host・Web版からの直接送信・他サイト・確認コード違い・中身不足・古い鍵・1回で閉じる・解除）と、
  開発サーバー（https://www.ecoris.co.jp/pukiwiki/map/ecorismap/・本番のFirebase）から Safari 26.4 と Chrome 158 のそれぞれで
  受け渡し → キーチェーン保存 → 本番の一覧52件の読み取り（2026-11-30）。Claudeデスクトップ（本番モード）での記録の読み出しも確認済み。

## 4. App Check（実装済み）

Firestore・Storage・ログイン（identitytoolkit）・すべてのcallableでApp Checkを強制しているため、素のNodeからは本番につながらない。

- 案: **カスタムプロバイダ**。コネクタ用のアプリをFirebaseに登録し、新しい関数がIDトークン（メール確認済み）を検証したうえで `getAppCheck().createToken(<コネクタのApp ID>)` を返す。発行には利用者ごとの回数制限を付ける。
- この関数自身はApp Checkを要求できない（トークンを取る前に呼ぶため）。IDトークンの検証が唯一の関門になる。
- App Checkの意味は「正規のアプリからの通信に限る」から「登録済み利用者なら自作クライアントでも通る」へ少し弱まる。Rulesとメール確認は従来どおり効く。

### 段階Bの状態（2026-11-30）

- 関数 `getConnectorAppCheckToken`（functionsリポジトリ `src/connector-appcheck-func.ts`）を本番へデプロイ済み。発行条件: メール確認済み・パスワードログイン・IDトークン未失効・1人1時間30回まで。有効期間1時間。
- コネクタ用アプリ「EcorisMap Claude connector」（`1:498883984098:web:ac52d9d14f6c7b3130bcbb`）を登録済み。
- 関数の実行アカウント（`498883984098-compute@`）に、自分の名前でトークンへ署名する権限（サービスアカウント トークン作成者）を付与済み。既存の関数も同じアカウントを使うので、同じ署名ができるようになっている。
- **本番で確認済み**: 関数で発行したコネクタ用トークン（有効約60分）で、本番のFirestoreを読めた（所属84件）。デバッグトークンは不要になった。
- アプリ登録のときにFirebaseが「Browser key (auto created by Firebase)」を1本自動で作った（Firebase向けAPIのみ・アプリの制限なし）。コネクタは専用キーを使うので不要と判断し、2026-11-30に削除した（アプリ・コネクタのキーとは別物で、どこからも参照されていないことを確認済み）。以前からある同名のキー（2025-05作成、Web版が使用）は残している。

### 段階Aの結果（2026-11-29、本番で確認）

開発用のデバッグトークンで得たApp Checkトークンを使い、Nodeから本番へ接続した（`connector/scripts/appcheck-feasibility.ts`）。

| 確認 | 結果 |
|---|---|
| アプリのAPIキー（Browser key）でのトークン取得 | 拒否（HTTPリファラー制限。Nodeは送り元が空になる） |
| コネクタ専用APIキーでのトークン取得 | 通った |
| ログイン（App Checkなし／あり） | 拒否／通った |
| Firestoreの読み取り（App Checkなし／あり） | 拒否／通った（`initializeServerApp` に `authIdToken` と `appCheckToken` を渡す方式） |
| ログイン情報の更新（App Checkなし／あり） | どちらも通った（更新にはApp Checkが要らない） |
| PINでの鍵の復元（`restoreKeyBackup`） | 通った |
| 新方式プロジェクトの復号（鍵の開封→対の照合→名前の復号） | 79件すべて名前まで読めた（鍵なし・不一致・失敗0件） |

分かったこと:

- **コネクタ専用のAPIキーが必要**。作成済み: 「EcorisMap Claude connector」、アプリケーションの制限なし、使えるAPIは Identity Toolkit・Token Service・Firebase App Check・Cloud Firestore の4つだけ。アプリのキーの制限は緩めない。
- 強制は意図どおり効いている（App Checkなしではログインも読み取りも拒否される）。
- コネクタに写した暗号処理で、アプリが実際に書いた本番データを読める（復号は利用者のPC内だけで行い、名前はどこにも出力していない）。
- 方式は成り立つ。3章の受け渡しで渡すのはリフレッシュトークンでよく、IDトークンの更新はApp Checkなしで行える。App Checkトークンは、読み取りのたびに有効なもの（有効期間1時間）を付ける。

残っていること:

- デバッグトークンは開発者用で配れない。利用者向けには、上のカスタムプロバイダの関数が要る（段階B）。
- `initializeServerApp` のFirestoreは、一度の問い合わせ（`getDocs`）で確認した。リアルタイムの購読は使っていないし、コネクタでも使わない。

### コネクタの版の確認（2026-11-30）

コネクタは利用者のPCに配った時点の版のまま動き続ける。データの形や暗号の仕組みを変えたときに古いコネクタが黙って読み違えないよう、
発行関数 `getConnectorAppCheckToken` で版を確かめる。

- コネクタは呼び出しのたびに `data.connectorVersion`（`connector/src/version.ts`）を送る。
- 関数は `MIN_CONNECTOR_VERSION`（functions の `src/connector-appcheck-func.ts`）より古い・送られない・読めない版を
  `failed-precondition` / `connector-outdated`（`details.minVersion` つき）で断る。
- コネクタはこれを受けて、「拡張機能が古くなっています。最新の拡張機能をインストールし直してください」と返す。
  保存した接続情報は消さないので、更新すれば接続し直さずに使える。
- 古いコネクタを止めたいときは、`MIN_CONNECTOR_VERSION` を上げて、この関数だけをデプロイする。
  受け渡しの途中で断られた場合も、同じ案内がWeb版の画面に出る（受け渡しの確認で関数を呼ぶため）。

## 5. 公開範囲の制御（未決）

- 今の設計では、メンバーが自分の権限で読める範囲をそのままClaudeに渡せる。
- 組織として「Claudeへ渡してよいプロジェクト」を管理者が決められるようにするか。やるなら `projects/{id}` に平文の許可フラグを足す（スキーマ・Rules・編集画面の変更）。ただし、コネクタは利用者のPCで動くので、改造されれば無視できる。**技術的な強制ではなく、組織の方針を示す表示**にしかならない点を前提に決める。

## 6. 後の段階

- **書き込み**: 1件の追加でも「レイヤ×利用者×公開範囲」の全体を再暗号化して書き直す（`uploadDataHelper` と同じ世代方式・楽観ロック）。引き継ぎ（`takenOverFrom`）や連番の採番もアプリと同じにする必要があり、重い。読み取りの利用状況を見てから。
- **写真（0.2.0で実装・2026-12-08）**: `get_record_photos`。保存先 `projects/{p}/PHOTO/{layer}/{撮った人}/{写真id}` を記録の url から読み
  （別のプロジェクトを指していれば使わない）、URL の `?token=`（ルールを素通りする）は使わずに、IDトークンと App Check で Storage の REST から読む。
  本番で App Check トークンが Storage にも通ることを確認済み。復号はアプリの `decryptSharedFile` と同じ流し込み方式。
  JPEG は jpeg-js で向きを直して長辺1568pxに縮める（携帯の写真で0.4〜0.8秒）。50MPを超える画像は読み込む前に断る（展開で巨大になる画像への備え）。
  鍵・URL・縮小版のデータは Claude に渡さず、記録には写真名と写真idだけを出す。本番の写真31枚で確認した内訳: 読める27・クラウドに無い3・HEIC 1
  （アプリが HEIC を JPEG にする前の写真）。読めないものは記録の中の縮小版を理由つきで返す。
- **絞り込み・集計・横断検索（0.2.0で実装）**: `filters`・`summarize_layer`・`search_projects`。データは暗号化されていて Firestore で絞れないので、
  レイヤを読んで復号したあとにPCの中で絞る。読んだレイヤは5分覚え、Firestore の data doc の版（id と encryptedAt）が同じなら復号を省く。
  横断検索は約40秒で区切り（Claude のツールの待ち時間に収める）、続きは projectIds で呼び直す。独立レビュー（指摘32件・2段の反証）と本番データで確かめた。
- **配布**: Claudeデスクトップの拡張機能パッケージ（`.mcpb`）にすると決めた（2026-11-30、ユーザー判断）。
  `cd connector && npm run build:mcpb` で `dist/ecorismap-claude-connector-<版>.mcpb` を作る（依存を1ファイルにまとめ、
  暗号ライブラリのwasmとコネクタ専用のAPIキーを同梱。Node はClaudeデスクトップ組み込みのものを使う）。
  利用者はファイルを開いてインストールするだけ。更新は新しい版のファイルを配り直す（上の版の確認で古い版に更新を促す）。
  配信はWeb版と一緒（`scripts/copy-web-assets.js` が `public/connector/EcorisMap.mcpb` に置く → 本番は
  `https://ecorismap.web.app/app/connector/EcorisMap.mcpb`）。いつも同じURLで最新版を配る。
  利用者の入口はWeb版のアカウント設定「Claudeデスクトップと接続」の手順画面（①Claudeデスクトップを入れる→②拡張機能をダウンロード→③Claudeから接続）。
  署名・配り方の経路（ファイルを配る／拡張機能ディレクトリ／組織プランの管理者配布）は未決。
- **調査用プロジェクトの作成（0.3.0で実装・2026-12-08）**: `list_survey_presets`・`draft_survey_project`・`create_survey_project`。
  書くのは**新しいプロジェクトだけ**（既存には書かない）。下書き（書き込まない・15分有効・利用者ごと）を利用者に見せ、
  作成は draftId と同じ名前でだけ受け付ける（同じ下書きで2回呼ばれても1つしか作らない。1時間に5件まで）。
  書く順番と形はアプリの createProject と同じ: project（DEK方式）→ keys/自分 → settings/default → 調査範囲の data（COMMON）。
  Rules がプロジェクトの文書を `get()` するので、文書ごとに別々に書く。書いたあとに読み戻し（鍵を開けて DEK と対か、
  設定と調査範囲が書いたとおりか）、途中の失敗や不一致では作りかけのプロジェクトを消す（配下はサーバーの関数が消す）。
  中身は `connector/src/survey.ts` が組み立てる。アプリのプリセット（`src/presets/*.json`）をそのまま取り込み、
  変換（createLayerFromPreset）・既定の地図・固定レイヤ（メモ・軌跡）はアプリから写した。食い違いは
  `src/utils/__tests__/connectorSurvey.test.ts` がアプリの検査（checkLayerInputs・isLayerType・dropUnsafeTileMaps）で見る。
  決めたこと（2026-12-08、ユーザー判断）: 野帳の公開範囲はプリセットのまま（PUBLIC）、既定の点・線・面レイヤは入れない、
  調査範囲の面は利用者のファイル・座標からだけ作る（地名は最初に表示する位置だけ）、作成は1時間5件まで、
  調査範囲は settings の mapRegion と COMMON の「調査範囲」レイヤの両方で持つ。
  あわせてアプリ側は、プロジェクト設定から端末の設定へ取り込む項目を mapType・mapRegion・plugins・updatedAt に絞った
  （設定を書ける経路が増えたため。`pickProjectSettings`）。
  まだやっていないこと: 種名などの辞書（暗号化した SQLite を Storage に置く）、作るときのメンバーの招待、
  調査範囲のファイル（KML・シェープファイル）をPCから読むこと。
- **旧グループ方式のデータ**: コネクタでは読まない（Virgilへの依存を増やさない）。読めなかった件数だけ返す。

## 7. 試作（`connector/`）

既定は本番。`ECORISMAP_CONNECTOR_MODE=emulator` でエミュレータ（`demo-` で始まるIDだけ受け付ける）。

| ツール | 内容 |
|---|---|
| `list_projects` | 所属するプロジェクトの名前・概要・役割・メンバー数。読めないものは理由つき |
| `get_project_layers` | レイヤ名・種別（点/線/面）・属性項目 |
| `get_layer_records` | 地物をGeoJSONで返す。件数上限・範囲（bbox）・属性の一致で絞れる。ジオメトリは全部／代表点／なしを選べる |

試作での割り切り:

- 暗号と世代選択の処理は、アプリの `src/lib/crypto/identity.web.ts`・`src/lib/virgilsecurity/dek.web.ts`・`src/lib/firebase/firestore.ts` の該当部分を写している（アプリ側はReact Native向けのimportを含み、そのままNodeで読めないため）。**本実装では共通の小さなモジュールに切り出して、アプリとコネクタの両方から使う。** それまでの間、写しがアプリと食い違わないことは `src/lib/__tests__/crypto/connectorCompat.test.ts` で突き合わせている（アプリが暗号化したものをコネクタが復号・その逆・世代選択の一致）。
- 管理者による引き継ぎ（`takenOverFrom`）の打ち消しは未対応。同じ記録が2人の名義に並ぶと二重に数える。本実装では `src/utils/recordTakeover.ts` と同じ規則を入れる。
- テンプレート（`TEMPLATE`）の記録は返さない。

動かし方は `connector/README.md`。
