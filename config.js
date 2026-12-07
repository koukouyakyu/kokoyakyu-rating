/*
  高校野球レーティング - 接続設定

  Supabase の接続先と、レーティング計算の基本値です。
  K値（大会別）と新チーム継承率は Supabase の管理画面側の設定が優先されます。

  注意:
  - ここに書くのは Publishable key だけです。
  - sb_secret_... や Service Role key は
    絶対に GitHub へアップロードしないでください。
*/

window.APP_CONFIG = {
  // Supabase Project URL
  supabaseUrl: "https://sbupvnuqbafestxiarkd.supabase.co",

  // Supabase Publishable key
  supabasePublishableKey:
    "sb_publishable_SdmaFoqdL0K9ENQLe2VXHw_TheG63ye",

  // レーティング計算の基本値
  rating: {
    // 全校の初期レーティング
    initial: 1500,

    // 期待値計算 We = 1 / (1 + 10^(-D / divisor))
    divisor: 600,

    // 大会の種類が分からない試合に使うK値（通常は使われません）
    defaultK: 25,

    // 大会別のK値は Supabase の tournament_k_settings で設定します
    tournamentK: {}
  }
};
