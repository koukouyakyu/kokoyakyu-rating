/*
  高校野球レーティング - 学校ページ・都道府県ページなどの上にある「学校名で検索」

  欄に触れたときに、学校の一覧（data/ratings.json）と検索の共通部品（rating-core.js）を読み込んで候補を出します。
  - レーティング1500以上の学校 … その学校のページへ移る
  - 1500未満の学校・合同チーム … トップページの学校詳細（戦績）へ移る
  読み込めないときや、候補が出る前に Enter を押したときは、トップページの検索（?q=学校名）へ移ります。

  読み込み方：<script src="（トップまでの相対パス）site-search.js" data-core="（同）rating-core.js?v=…" defer></script>
*/
(() => {
  'use strict';
  const script = document.currentScript;
  const input = document.getElementById('siteSearch'), box = document.getElementById('siteSearchResults');
  if (!script || !input || !box) return;
  const base = new URL('.', script.src).href;
  const PUBLIC_MIN = 1500, MAX_HITS = 12;
  let schools = null, loading = null;

  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // 日本語入力の変換を確定する Enter では、候補を選ばない
  const isComposing = e => e.isComposing || e.keyCode === 229;
  const hide = () => { box.classList.add('hidden'); box.innerHTML = ''; };
  const links = () => [...box.querySelectorAll('a')];

  function loadCore() {
    if (window.KokoyakyuRatingCore?.searchSchools) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = script.dataset.core || `${base}rating-core.js`;
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  async function loadSchools() {
    const [data] = await Promise.all([
      fetch(`${base}data/ratings.json`).then(res => { if (!res.ok) throw new Error(`ratings.json ${res.status}`); return res.json(); }),
      loadCore(),
    ]);
    const RC = window.KokoyakyuRatingCore, at = Object.fromEntries(data.columns.map((c, i) => [c, i])), settings = data.settings || {};
    // 1500未満の学校は、運営者が検索を公開しているときだけ候補に出す（トップページの「学校を探す」と同じ）
    const showAll = settings.public_record_search !== false && settings.public_school_details !== false;
    const all = data.rows.map(r => {
      const name = String(r[at.school_name] ?? '').trim(), pref = RC.canonicalPref(r[at.prefecture]);
      const rank = Number(r[at.public_rank]) || 0, listed = rank > 0 && Number(r[at.rating]) >= PUBLIC_MIN;
      return { key: RC.schoolKey(name, pref), name, pref, rank: listed ? rank : 0, joint: Boolean(r[at.is_joint]) };
    });
    // 旧校名・別表記（[行番号, 名前, …]）でも探せるようにする
    RC.setSearchAliases?.(new Map((data.aliases || []).filter(([i]) => all[i]).map(([i, ...names]) => [all[i].key, names])));
    schools = all.filter(s => showAll || (s.rank && !s.joint));
  }
  function load() {
    loading = loading || loadSchools().catch(e => { console.error('学校の一覧を読み込めませんでした', e); loading = null; hide(); });
    return loading;
  }

  const hrefOf = s => s.rank && !s.joint
    ? `${base}schools/${encodeURIComponent(s.pref)}/${encodeURIComponent(s.name)}/`
    : `${base}#${new URLSearchParams({ school: s.name, pref: s.pref })}`;

  async function render() {
    const q = input.value.trim();
    if (!q) { hide(); return; }
    if (!schools) {
      box.innerHTML = '<div class="school-search-empty">データを読み込んでいます…</div>';
      box.classList.remove('hidden');
      await load();
      if (!schools || input.value.trim() !== q) return;
    }
    const RC = window.KokoyakyuRatingCore, hits = RC.searchSchools(schools, q);
    // 学校名ではなく旧校名・別表記で見つかった学校には、その名前を添える
    const aliasNote = s => { const alias = RC.matchedSearchAlias?.(s, q); return alias ? ` <small class="alias-note">別名：${esc(alias)}</small>` : ''; };
    box.innerHTML = hits.length
      ? hits.slice(0, MAX_HITS).map(s => `<a class="school-search-item" href="${esc(hrefOf(s))}"><strong>${esc(s.name)}${aliasNote(s)}</strong><span>${esc(s.pref)} · ${s.rank ? `全国${s.rank}位` : '戦績のみ'}</span></a>`).join('')
        + (hits.length > MAX_HITS ? `<div class="school-search-empty">ほか${(hits.length - MAX_HITS).toLocaleString('ja-JP')}校。学校名を続けて入力すると絞り込めます。</div>` : '')
      : '<div class="school-search-empty">該当する学校がありません。学校名の一部だけで探してみてください。</div>';
    box.classList.remove('hidden');
  }

  let timer = null;
  // 欄に入ったら一覧を読み始める。欄をもう一度押すと、閉じた候補を出し直す
  input.addEventListener('focus', load);
  input.addEventListener('click', () => { if (box.classList.contains('hidden')) render(); });
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 120); });
  // Enter：候補が出ていれば、いちばん上の学校へ。出ていなければ、そのまま送信してトップページで探す
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || isComposing(e)) return;
    // 打ち終えてすぐ押したときも、いまの文字の候補から選ぶ
    if (schools) { clearTimeout(timer); render(); }
    const first = links()[0];
    if (!input.value.trim()) e.preventDefault();
    else if (first) { e.preventDefault(); location.href = first.href; }
  });
  // ↓↑で候補を移動、Esc で閉じる
  input.form.addEventListener('keydown', e => {
    if (isComposing(e) || box.classList.contains('hidden')) return;
    const items = links(), at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); items[Math.min(items.length - 1, at + 1)].focus(); }
    else if (e.key === 'ArrowUp' && at >= 0) { e.preventDefault(); (at ? items[at - 1] : input).focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); hide(); input.focus(); }
  });
  document.addEventListener('click', e => { if (!input.form.contains(e.target)) hide(); });
})();
