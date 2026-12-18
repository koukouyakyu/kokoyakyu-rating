# 高校野球レーティング

https://koukouyakyu.github.io/kokoyakyu-rating/

全国の高校野球公式戦（2021年夏以降）の結果から、学校ごとのレーティングを独自に計算して公開する非公式のデータ分析サイトです。

## 主な機能
- 全国ランキング（都道府県・レーティング範囲・基準日・直近1年に試合のある学校で絞り込み）
- 都道府県の強さの比較
- 学校詳細（レーティング推移・全試合の戦績）、学校別・都道府県別の静的ページ（学校別はレーティング推移のグラフと大会別の成績つき）
- 順位推移の比較、試合シミュレーター（学校名から選べる）
- 一般からの修正提案、運営者用の試合登録・名称辞書・編集履歴

## レーティングの計算
- 初期値：1500
- 期待値：`We = 1 / (1 + 10^(-D/600))`（D＝自校 − 相手）
- 更新：`R' = R + K × (W − We)`（勝ち=1、引き分け=0.5、負け=0）
- K値：大会の種類ごとに設定（Supabase の `tournament_k_settings`）
- 新チーム移行：`R = 1500 + (R − 1500) × 継承率`（Supabase の `site_settings`）

計算は `rating-core.js` にまとめてあり、サイト本体（`app.js`）と公開用ページの生成（`build-static.mjs`）の両方が同じファイルを使います。計算方法を変えるときは `rating-core.js` を直してください。

## 構成
- `index.html` / `app.js` / `league.js` / `styles.css` / `theme.css`：サイト本体
- `rating-core.js`：レーティング計算の共通部品（大会区分・K値・新チーム移行・学校名の読み替え）
- `config.js`：Supabase の接続先（Publishable key のみ）
- `build-static.mjs`：学校別・都道府県別ページとサイトマップ、閲覧用データ（`data/ratings.json`・`data/matches-compact.json`・`data/match-ids.json`・学校別の `data/schools/*.json`）を生成。`index.html` にもランキング上位20校と集計値を書き込みます
- `404.html`：見つからないページ用。無くなった学校ページの URL（学校名の表記が変わったときなど）は、トップページの学校詳細へ移します
- `.github/workflows/pages.yml`：GitHub Pages への公開。ファイル更新時と、データが変わったとき（毎時確認）に作り直します

学校詳細は、まず学校別データ（1校あたり数KB）で表示します。生成時の計算結果が公開中のレーティングと一致した学校だけ作るため、一致しない学校や運営者ログイン中は、従来どおり全試合を読み込んで表示します。

トップページは、一般の閲覧者には `data/ratings.json`（集計の時点・公開設定・K値つき）が届いた時点でランキングを表示し、Supabase の応答は後から照合に使います（集計の時点が違えば Supabase の最新の内容で描き直します。Supabase に届かないときも公開中のデータで表示を続けます）。

全試合データ `data/matches-compact.json` は、文字列を辞書にまとめた列ごとの形式です（`rating-core.js` の `packMatches` / `unpackMatches`）。試合ID は同じ並びの `data/match-ids.json` に分けてあり、修正提案を送るときだけ読み込みます。

`app.js` などを更新したら、`index.html` の `?v=` を新しい値にしてください（ブラウザに古いファイルが残らないようにするため）。`rating-core.js` の `?v=` は `app.js` の先頭にも同じ値があります。生成ページの CSS（`static-pages.css` など）の `?v=` は、`index.html` の `styles.css?v=` と同じ値が自動で付きます。

データは Supabase（無料プラン）に保存しています。Service Role key などの秘密の鍵はリポジトリに置かないでください。
