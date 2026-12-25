/*
  高校野球レーティング - 接続設定

  Supabase の接続先です。
  レーティング計算の数字は rating-core.js の RATING_NUMBERS にあります。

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
    "sb_publishable_SdmaFoqdL0K9ENQLe2VXHw_TheG63ye"
};
