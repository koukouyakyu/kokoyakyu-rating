#!/bin/sh
# 過去の試合を予想し直して、レーティングの的中率と「予想と実際のずれ」を測る（使い方は backtest.mjs の先頭）。
#   sh tools/backtest.sh [--compare | --sweep]
# Node.js があれば Node.js で、無ければ Mac に入っている JavaScript エンジンで動く。
# 試合は公開中のサイトのデータから、学校名の辞書は Supabase から読むだけで、どこにも書き込まない。
# 集めたファイルを使い回すとき（通信を減らしたいとき）は、DATA=フォルダ を前に付ける。
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SCRIPT=${SCRIPT:-backtest.mjs}
if [ -z "${DATA:-}" ]; then
  DATA=$(mktemp -d); trap 'rm -rf "$DATA"' EXIT
fi
if [ ! -s "$DATA/matches-compact.json" ]; then
  SITE=https://koukouyakyu.github.io/kokoyakyu-rating
  API=$(sed -nE 's/.*supabaseUrl: *"([^"]+)".*/\1/p' "$ROOT/config.js")/rest/v1
  KEY=$(sed -nE 's/.*"(sb_publishable_[^"]+)".*/\1/p' "$ROOT/config.js")
  mkdir -p "$DATA"
  for f in matches-compact.json ratings.json; do curl -fsS --compressed -o "$DATA/$f" "$SITE/data/$f"; done
  # 学校名の辞書は1000件ずつ、続きが無くなるまで（masters.0.json、masters.1.json …。最後は空の [] になる）
  pages() {
    i=0
    while :; do
      curl -fsS --compressed -H "apikey: $KEY" -o "$DATA/$1.$i.json" "$API/$2&limit=1000&offset=$((i * 1000))"
      [ "$(wc -c < "$DATA/$1.$i.json")" -gt 4 ] || break
      i=$((i + 1))
    done
  }
  pages masters 'school_name_master?select=id,prefecture,official_name,display_name&order=prefecture.asc,display_name.asc,id.asc'
  pages variants 'school_name_variants?select=id,school_id,prefecture,name&order=prefecture.asc,id.asc'
fi
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
run() {
  if command -v node >/dev/null 2>&1; then node "$ROOT/tools/$SCRIPT" --data "$DATA" --root "$ROOT" "$@"
  elif [ -x "$JSC" ]; then "$JSC" -m "$ROOT/tools/$SCRIPT" -- --data "$DATA" --root "$ROOT" "$@"
  else echo 'Node.js が必要です（https://nodejs.org/）' >&2; exit 1; fi
}
case " $* " in
  *' --sweep '*) # 設定が多いので3つに分けて同時に計算し、順番につなげて出す
    OUT=$(mktemp -d)
    for i in 1 2 3; do run "$@" --part "$i/3" > "$OUT/$i.md" & eval "P$i=\$!"; done
    ok=0; for i in 1 2 3; do eval "wait \$P$i" || ok=1; done
    cat "$OUT/1.md" "$OUT/2.md" "$OUT/3.md"; rm -rf "$OUT"; exit "$ok" ;;
  *) run "$@" ;;
esac
