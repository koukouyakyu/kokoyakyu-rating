/*
  高校野球レーティング - 上のメニュー

  スマートフォンの幅では、メニューの項目を「メニュー」のボタンにまとめている（見た目は styles.css の「上の帯」）。ここでは、その開け閉めだけをする。
  トップページ（index.html）・ほかのページ（build-static.mjs の page）・404のページ（404.html）で使う。
*/
(() => {
  'use strict';
  const button = document.getElementById('menuButton'), nav = document.getElementById('siteNav');
  if (!button || !nav) return;
  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
  const toggle = open => { button.setAttribute('aria-expanded', String(open)); nav.classList.toggle('is-open', open); };
  button.addEventListener('click', () => toggle(!isOpen()));
  // 項目を選んだとき、メニューの外を触ったとき、Esc を押したときに閉じる
  nav.addEventListener('click', e => { if (e.target.closest('a')) toggle(false); });
  document.addEventListener('pointerdown', e => { if (isOpen() && !nav.contains(e.target) && !button.contains(e.target)) toggle(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) { toggle(false); button.focus(); } });
})();
