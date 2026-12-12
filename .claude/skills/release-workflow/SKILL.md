---
name: release-workflow
description: リリース・ホットフィックス・バージョン更新・リリースタグ・プルリクエストの手順。リリースの準備をする、バージョンを上げる、タグを打つ、hotfixブランチを切る、CHANGELOGやアプリ内の更新情報を更新する、PRを作るときに使用。
---

# リリース・ホットフィックスの手順

ブランチと配信先の対応、コミットとマージの基本は`.claude/rules/git-workflow.md`にある。
ここはリリース時にだけ要る手順。

## 配信トラックを分けている理由

`main`は内部テスト（internal）、`hotfix/*`と`release/*`はクローズドテスト（alpha）へ配信される。
開発中の次期バージョンと、出荷済みへの修正とで、テスターの手元が入れ替わらないようにするため。
iOSはTestFlightに複数バージョンのビルドが並存できるので振り分けは不要（配布グループはApp Store Connectで設定する）。

## リリースの流れ
テストしたビルドをそのまま出荷する。`main`へ入れただけではリリースにしない:

1. （必要なら）`release/*`でバージョン更新・CHANGELOG・更新情報を仕上げ、`main`へ`--no-ff`マージ
2. `main`をpushして内部テスト（internal）・TestFlightへ上げる
3. 内部テストで動作確認する（`docs/E2E_TEST_ITEMS.md`の「リリース前にやること」を含む）
4. 問題なければ、**そのビルドを**リリースにする（Play Consoleで本番へ昇格、App Store Connectで審査提出）
5. その時点で、そのビルドの元になった`main`のコミットにタグを打つ

問題が見つかったら`main`で修正して2からやり直す（タグは打たない）。

## リリースタグ
リリースにすると決めたビルドの元のコミットに、注釈付きタグを打つ:
```bash
git tag -a v0.6.1 <ビルドしたコミット> -m "0.6.1（2026-09-20リリース）"
```
モバイルアプリは審査に数日かかり、ユーザーは古い版を使い続ける。
「実際に出荷したコミット」がタグで特定できないと、緊急修正をどこから
切ればよいか分からなくなる。マージした時点ではまだテスト前なので打たない。

## マージ

### release → main
- ローカルで`--no-ff`マージする。タグはこの時点では打たず、内部テストを通って
  リリースにすると決めたときに打つ（上記「リリースの流れ」）

### hotfix → main
出荷済みバージョンへの緊急修正は、`main`からではなく**リリースタグから**切る。
`main`には未リリースの機能が入っているため、そこから切ると出荷していない変更まで
巻き込んでしまう。

```bash
git checkout -b hotfix/0.6.2 v0.6.1
# 修正・バージョン更新 → pushしてクローズドテストで確認 → 問題なければリリース
git tag -a v0.6.2 hotfix/0.6.2 -m "0.6.2（ホットフィックス）"   # テストしたhotfix側のコミットに打つ
git checkout main
git merge --no-ff hotfix/0.6.2   # 修正をmainへ取り込む
```
タグは`main`のマージ地点ではなく、ビルドしたhotfix側のコミットに打つ
（`main`のマージ地点には出荷していない変更が含まれる）。
`main`側が大きく進んでいて素直にマージできない場合は、該当コミットだけを
`git cherry-pick`で取り込む。

## バージョン更新

セマンティックバージョニング。バージョンの実体は**ネイティブ側の2か所**にある:

| プラットフォーム | ファイル | キー |
|---|---|---|
| iOS | `ios/ecorismap.xcodeproj/project.pbxproj` | `MARKETING_VERSION`（2箇所） |
| Android | `android/app/build.gradle` | `versionName` |

ビルド番号は iOS が `CURRENT_PROJECT_VERSION`、Android が `versionCode`
（環境変数`VERSION_CODE`で上書き可）。

`package.json`と`app.json`の`version`は`1.0.0`のまま使っていない。
アプリのバージョンとして参照・更新しないこと。

リリース時はあわせて次も更新する:
- `CHANGELOG.md`（英語）
- アプリ内の更新情報（`src/components/organisms/HomeModalUpdateInfo.tsx` と
  `src/i18n/{ja,en}/translation.json`）

## プルリクエスト

通常の統合はローカルマージで行う。PRは明示的な指示があったときのみ作成する。

### タイトル形式
```
[種類] 変更内容の要約
```

### 本文テンプレート
```markdown
## 概要
[変更内容の説明]

## 変更内容
- [変更点1]
- [変更点2]

## テスト
- [ ] 型チェック通過
- [ ] リント通過
- [ ] テスト通過
- [ ] iOS動作確認
- [ ] Android動作確認
- [ ] Web動作確認

## 関連Issue
#XXX
```
