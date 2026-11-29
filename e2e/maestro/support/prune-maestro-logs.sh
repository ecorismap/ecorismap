#!/bin/bash
# Maestro が実行のたびに ~/.maestro/tests/<日時>/ へ残す記録（ログ・スクリーンショット・画面の階層）を、新しい順に
# 一定数だけ残して消す。1フローあたり数十〜200MBあり、Maestro 自身は14日たつまで消さないので、
# 繰り返し流すと数十GBまで膨らむ（2026-11に36GBになった）。
#
# フローを流す前に呼ぶ。流し終えた直後の記録は次に流すまで残るので、失敗の調査には影響しない。
#
# 環境変数:
#   MAESTRO_KEEP_LOGS  残す数（既定 50。全フローを1回流すとおよそ40個できる）
set -euo pipefail

DIR="$HOME/.maestro/tests"
KEEP="${MAESTRO_KEEP_LOGS:-50}"
case "$KEEP" in
  '' | *[!0-9]*)
    echo "MAESTRO_KEEP_LOGS は0以上の整数で指定してください: $KEEP" >&2
    exit 1
    ;;
esac
[ -d "$DIR" ] || exit 0

# 名前は日時（例: 2026-11-28_021523）なので、名前の降順が新しい順になる。それ以外の名前には触らない
count=0
removed=0
while IFS= read -r name; do
  count=$((count + 1))
  if [ "$count" -gt "$KEEP" ]; then
    rm -rf "${DIR:?}/$name"
    removed=$((removed + 1))
  fi
done < <(ls -1 "$DIR" | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}$' | sort -r)

if [ "$removed" -gt 0 ]; then
  echo "Maestro の古い実行記録を ${removed} 個消しました（$DIR）"
fi
