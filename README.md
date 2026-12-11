# 高校野球レーティング

https://koukouyakyu.github.io/kokoyakyu-rating/

全国の高校野球公式戦（2021年夏以降）の結果から、学校ごとのレーティングを独自に計算して公開する非公式のデータ分析サイトです。

## 主な機能
- 全国ランキング（都道府県・レーティング範囲・基準日で絞り込み）
- 都道府県の強さの比較
- 学校詳細（レーティング推移・全試合の戦績）、学校別・都道府県別の静的ページ
- 順位推移の比較、試合シミュレーター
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
- `build-static.mjs`：学校別・都道府県別ページとサイトマップ、閲覧用データ（`data/ratings.json`・`data/matches.json`・学校別の `data/schools/*.json`）を生成
- `.github/workflows/pages.yml`：GitHub Pages への公開。ファイル更新時と、データが変わったとき（毎時確認）に作り直します

学校詳細は、まず学校別データ（1校あたり数KB）で表示します。生成時の計算結果が公開中のレーティングと一致した学校だけ作るため、一致しない学校や運営者ログイン中は、従来どおり全試合を読み込んで表示します。

`app.js` などを更新したら、`index.html` の `?v=` を新しい値にしてください（ブラウザに古いファイルが残らないようにするため）。`rating-core.js` の `?v=` は `app.js` の先頭にも同じ値があります。

データは Supabase（無料プラン）に保存しています。Service Role key などの秘密の鍵はリポジトリに置かないでください。
