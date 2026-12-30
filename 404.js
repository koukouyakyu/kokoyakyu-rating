// 見つからないページ（404.html）で、いちばん先に動く。GitHub Pages は、どの階層の URL でも同じ 404.html を返すので、パスは / から書く。
// 学校ページ（/kokoyakyu-rating/schools/<都道府県>/<学校>/）が無いとき（学校名の表記が変わった・レーティング1500未満になった など）は、
// トップページの学校詳細（#school=…&pref=…）へ移る。見つからない学校なら、トップページが案内と検索結果を表示する。
(function () {
  var base = '/kokoyakyu-rating/', prefix = base + 'schools/';
  if (location.pathname.indexOf(prefix) !== 0) return;
  var parts = location.pathname.slice(prefix.length).split('/').filter(Boolean);
  if (parts.length < 2) return;
  try {
    var pref = decodeURIComponent(parts[0]), name = decodeURIComponent(parts[1]);
    location.replace(base + '#' + new URLSearchParams({ school: name, pref: pref }).toString());
  } catch (e) { /* URL を読めないときは、この案内ページを表示する */ }
})();
