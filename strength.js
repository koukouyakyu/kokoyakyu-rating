/*
  高校野球レーティング - 都道府県・地区の強さランキング（strength/）

  ページの HTML と月ごとのデータは build-static.mjs が作り、このファイルがグラフと月の切り替えを動かします。
  順位の表の行（rowsHtml）は、ページを作るときと、画面で月を切り替えるときの両方で使います。

  データ（<script id="strengthData" type="application/json"> の中身）
  - rel     … サイトのトップまでの相対パス
  - from    … 最初の月（"2018-12"）
  - areas   … 都道府県か地区の名前
  - linked  … 名前に都道府県ページへのリンクを付けるか
  - values  … areas と同じ並びの、月ごとの強さ
  - schools … 上位校の [学校名, 都道府県]。学校ページがない学校は [学校名]
  - best    … areas と同じ並びの、上位校。[何か月目から, schools の番号, …] を、顔ぶれか順番が変わった月だけ入れる
*/
(root => {
  'use strict';
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------- 月ごとの順位（build-static.mjs も使う） ----------
  // m は、最初の月を0とした月の番号
  const monthParts = (data, m) => { const [y, mo] = data.from.split('-').map(Number), n = y * 12 + mo - 1 + m; return [Math.floor(n / 12), n % 12 + 1]; };
  const monthText = (data, m) => { const [y, mo] = monthParts(data, m); return `${y}年${mo}月`; };
  // その月の順位（areas と同じ並び）。強さを出せない月は null
  function ranksAt(data, m) {
    const ranks = data.areas.map(() => null);
    data.areas.map((_, a) => a).filter(a => Number.isFinite(data.values[a][m]))
      .sort((a, b) => data.values[b][m] - data.values[a][m] || a - b).forEach((a, i) => { ranks[a] = i + 1; });
    return ranks;
  }
  // 強さの分布を点で示すときの、左端と右端の値
  function scaleAt(data, m) {
    const list = data.values.map(v => v[m]).filter(Number.isFinite);
    const low = Math.floor(Math.min(...list) / 50) * 50;
    return { low, high: Math.max(low + 50, Math.ceil(Math.max(...list) / 50) * 50) };
  }
  // 順位の高い順に並べた、表の行
  function rowsHtml(data, m) {
    const now = ranksAt(data, m), before = ranksAt(data, m - 12), { low, high } = scaleAt(data, m);
    const change = (rank, old) => rank === old ? '' : `<span class="${rank < old ? 'delta-positive' : 'delta-negative'}">${rank < old ? '↑' : '↓'}${Math.abs(old - rank)}</span>`;
    return data.areas.map((_, a) => a).filter(a => now[a]).sort((a, b) => now[a] - now[b]).map(a => {
      const name = esc(data.areas[a]), value = data.values[a][m];
      const best = (data.best[a].filter(b => b[0] <= m).at(-1) || []).slice(1).map(i => data.schools[i]);
      // 「、」は校名と同じかたまりに入れて、行の頭に来ないようにする
      const list = item => best.map((school, i) => `<span class="nb">${item(school)}${i < best.length - 1 ? '、' : ''}</span>`).join('');
      const link = ([school, pref]) => pref ? `<a href="${data.rel}schools/${encodeURIComponent(pref)}/${encodeURIComponent(school)}/">${esc(school)}</a>` : esc(school);
      return `<tr><td>${now[a]}</td><th scope="row">${data.linked ? `<a href="${data.rel}prefectures/${encodeURIComponent(data.areas[a])}/">${name}</a>` : name}<span class="static-sub static-narrow-only">${list(([school]) => esc(school))}</span></th><td>${value.toFixed(1)}</td><td class="static-wide"><span class="rating-plot" aria-hidden="true"><i style="left:${((value - low) / (high - low) * 100).toFixed(1)}%"></i></span></td><td>${before[a] ? `${before[a]}位${change(now[a], before[a])}` : '—'}</td><td class="static-wide strength-best">${list(link)}</td></tr>`;
    }).join('');
  }
  root.KokoyakyuStrength = Object.freeze({ monthParts, monthText, ranksAt, scaleAt, rowsHtml });

  // ---------- 画面 ----------
  const $ = id => document.getElementById(id), source = typeof document === 'undefined' ? null : $('strengthData');
  if (!source) return;
  const data = JSON.parse(source.textContent), count = data.areas.length, last = data.values[0].length - 1;
  const ranks = data.values[0].map((_, m) => ranksAt(data, m)); // [月][areas の番号]
  const svg = $('strengthChart'), box = svg.parentElement, tip = $('strengthTip'), slider = $('strengthSlider'), chips = $('strengthPicked'), adder = $('strengthAdd');
  const MAX_PICKED = 10;
  const picked = new Map(); // 線に色を付けた地域 -> 色の番号（.cmp-0〜9）。付けている間は変えない
  let years = 0, month = last, plot = null, pointed = null; // years：グラフの期間（0は全期間）。month：表に出している月

  const firstMonth = () => years ? Math.max(0, last - years * 12) : 0;
  function pick(a) {
    if (picked.has(a) || picked.size >= MAX_PICKED) return;
    const used = new Set(picked.values()); let slot = 0; while (used.has(slot)) slot++;
    picked.set(a, slot);
  }
  function toggle(a) { if (!picked.delete(a)) pick(a); drawChips(); drawChart(); }

  // 色を付けた都道府県の一覧（グラフの凡例を兼ねる）と、追加する欄。地区は全部に色を付けるので、どちらもない
  function drawChips() {
    if (!chips) return;
    chips.innerHTML = [...picked].map(([a, slot]) => `<span class="rank-school-chip cmp-${slot}"><i class="cmp-key" aria-hidden="true"></i><span>${esc(data.areas[a])}</span><button type="button" data-area="${a}" aria-label="${esc(data.areas[a])}の色を外す">×</button></span>`).join('');
    const full = picked.size >= MAX_PICKED;
    adder.options[0].textContent = full ? `色を付けられるのは${MAX_PICKED}まで` : '都道府県に色を付ける';
    adder.disabled = full; adder.value = '';
    for (const o of adder.options) if (o.value) o.disabled = picked.has(Number(o.value));
  }

  // 横軸の目盛り：3年までは1・2・3・6か月ごと、それより長ければ1・2・3年ごとのうち、文字が重ならない間隔で付ける
  function monthTicks(from, plotW) {
    const months = last - from, fits = s => plotW * s / months >= (s < 12 ? 56 : 34), step = (months <= 36 ? [1, 2, 3, 6] : [12, 24]).find(fits) || (months <= 36 ? 12 : 36), out = [];
    for (let m = from; m <= last; m++) { const [y, mo] = monthParts(data, m); if ((y * 12 + mo - 1) % step === 0) out.push([m, step < 12 ? `${y}/${mo}` : `${y}`]); }
    return out;
  }
  // 全部の地域の順位を、月ごとに線でつなぐ。右端に、いまの順位と名前を並べる。1目盛り＝1px で描く
  function drawChart() {
    hideTip();
    const width = Math.max(280, Math.floor(box.clientWidth)), from = firstMonth(), rowH = count > 20 ? (width < 640 ? 14 : 15) : 34;
    const padL = 38, padR = 74, padT = rowH / 2 + 2, bottom = padT + (count - 1) * rowH, height = bottom + rowH / 2 + 24, plotW = width - padL - padR;
    const x = m => padL + (m - from) / Math.max(1, last - from) * plotW, y = rank => padT + (rank - 1) * rowH;
    const line = a => { let d = '', pen = 'M'; for (let m = from; m <= last; m++) { const r = ranks[m][a]; if (r) d += `${pen}${x(m).toFixed(1)} ${y(r)}`; pen = r ? 'L' : 'M'; } return d; };
    const ticks = monthTicks(from, plotW).map(([m, label]) => `<line class="rank-chart-grid" x1="${x(m)}" y1="${padT - rowH / 2}" x2="${x(m)}" y2="${bottom + rowH / 2}"/><text class="rank-chart-label" x="${x(m)}" y="${height - 6}" text-anchor="middle">${label}</text>`).join('');
    const rankLabels = data.areas.map((_, i) => i + 1).filter(r => count <= 20 || r === 1 || r % 10 === 0).map(r => `<text class="rank-chart-label" x="${padL - 10}" y="${y(r) + 4}" text-anchor="end">${r}位</text>`).join('');
    const names = data.areas.map((name, a) => { const r = ranks[last][a]; return r ? `<g class="strength-name${picked.has(a) ? ' is-picked' : ''}" data-area="${a}"><rect x="${width - padR + 6}" y="${y(r) - rowH / 2}" width="${padR - 6}" height="${rowH}"/><text x="${width - padR + 26}" y="${y(r) + 4}" text-anchor="end">${r}</text><text x="${width - padR + 32}" y="${y(r) + 4}">${esc(name)}</text></g>` : ''; }).join('');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.innerHTML = `${ticks}${rankLabels}<path class="strength-others" d="${data.areas.map((_, a) => picked.has(a) ? '' : line(a)).join('')}"/>${[...picked].map(([a, slot]) => `<path class="cmp-line cmp-${slot}" d="${line(a)}"/>`).join('')}${[...picked].map(([a, slot]) => ranks[last][a] ? `<circle class="cmp-dot cmp-${slot}" cx="${x(last)}" cy="${y(ranks[last][a])}" r="4"/>` : '').join('')}${names}<line class="strength-month-line" y1="${padT - rowH / 2}" y2="${bottom + rowH / 2}"/><g class="chart-cursor" visibility="hidden"><path class="strength-pointed"/><line y1="${padT - rowH / 2}" y2="${bottom + rowH / 2}"/>${[...picked.values()].map(slot => `<circle class="cmp-dot cmp-${slot}" r="4"/>`).join('')}<circle class="strength-pointed-dot" r="4"/></g>`;
    plot = { width, from, rowH, padL, padR, padT, x, y, line };
    // 月を選ぶつまみを、グラフの横軸にそろえる（つまみの幅は16px）
    slider.min = from; slider.max = last;
    slider.style.marginLeft = `${padL - 8}px`; slider.style.width = `${plotW + 16}px`;
    drawMonthLine();
  }
  function drawMonthLine() {
    const line = svg.querySelector('.strength-month-line'), px = plot.x(month);
    line.setAttribute('x1', px); line.setAttribute('x2', px);
  }

  // 月 m に縦線を合わせて、色を付けた地域と、rank 位の地域の値を出す
  function showTip(m, rank) {
    pointed = { m, rank };
    const cursor = svg.querySelector('.chart-cursor'), [bar] = cursor.getElementsByTagName('line'), px = plot.x(m), a = ranks[m].indexOf(rank);
    bar.setAttribute('x1', px); bar.setAttribute('x2', px); cursor.setAttribute('visibility', 'visible');
    const dot = (el, area) => { const r = ranks[m][area]; el.setAttribute('visibility', r ? 'inherit' : 'hidden'); if (r) { el.setAttribute('cx', px); el.setAttribute('cy', plot.y(r)); } };
    [...picked.keys()].forEach((area, i) => dot(cursor.querySelectorAll('.cmp-dot')[i], area));
    const extra = a >= 0 && !picked.has(a);
    cursor.querySelector('.strength-pointed').setAttribute('d', extra ? plot.line(a) : '');
    dot(cursor.querySelector('.strength-pointed-dot'), extra ? a : -1);
    const cell = (tag, text, className) => { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; return el; };
    const rows = [...picked.keys(), ...(extra ? [a] : [])].filter(area => ranks[m][area]).sort((p, q) => ranks[m][p] - ranks[m][q]).map(area => {
      const row = cell('span', '', `chart-tip-row ${picked.has(area) ? `cmp-${picked.get(area)}` : 'is-pointed'}`);
      row.append(cell('i', '', 'cmp-key'), cell('b', `${ranks[m][area]}位`), cell('span', data.areas[area]), cell('span', data.values[area][m].toFixed(1), 'chart-tip-sub'));
      return row;
    });
    tip.replaceChildren(cell('span', monthText(data, m), 'chart-tip-date'), ...rows);
    tip.classList.remove('hidden');
    // 縦線の左右の、空いている側に置く
    const r = svg.getBoundingClientRect(), k = r.width / plot.width, w = tip.offsetWidth, h = tip.offsetHeight, at = r.left + px * k, right = at + 14 + w <= innerWidth - 8 && (px < plot.width / 2 || at - 14 - w < 8);
    tip.style.left = `${Math.max(8, Math.min(right ? at + 14 : at - 14 - w, innerWidth - w - 8))}px`;
    tip.style.top = `${Math.max(8, Math.min(r.top + plot.y(rank) * k - h / 2, innerHeight - h - 8))}px`;
  }
  function hideTip() { pointed = null; tip.classList.add('hidden'); svg.querySelector('.chart-cursor')?.setAttribute('visibility', 'hidden'); }
  // 指やカーソルの位置に、いちばん近い月と順位
  function nearest(e) {
    const r = svg.getBoundingClientRect(), k = plot.width / Math.max(1, r.width), px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
    return { m: clamp(plot.from + (px - plot.padL) / (plot.width - plot.padL - plot.padR) * (last - plot.from), plot.from, last), rank: clamp((py - plot.padT) / plot.rowH + 1, 1, count) };
  }

  // 表に出す月を変える
  function setMonth(m) {
    month = Math.max(firstMonth(), Math.min(last, m));
    const text = monthText(data, month), { low, high } = scaleAt(data, month);
    $('strengthMonth').textContent = text; $('strengthRows').innerHTML = rowsHtml(data, month);
    $('strengthLow').textContent = low; $('strengthHigh').textContent = high;
    slider.value = month; slider.setAttribute('aria-valuetext', text);
    $('strengthPrev').disabled = month <= firstMonth(); $('strengthNext').disabled = $('strengthLatest').disabled = month >= last;
    drawMonthLine();
  }

  svg.addEventListener('pointerdown', e => { const { m, rank } = nearest(e); showTip(m, rank); });
  svg.addEventListener('pointermove', e => { const { m, rank } = nearest(e); if (pointed?.m !== m || pointed?.rank !== rank) showTip(m, rank); });
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideTip(); });
  // 右端の名前を押すと色を付け外しし、グラフの中を押すと、その月の順位を表に出す
  svg.addEventListener('click', e => { const name = e.target.closest('[data-area]'); if (name) toggle(Number(name.dataset.area)); else setMonth(nearest(e).m); });
  svg.addEventListener('keydown', e => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], at = pointed || { m: month, rank: 1 };
    if (step) showTip(Math.max(plot.from, Math.min(last, at.m + step[0])), Math.max(1, Math.min(count, at.rank + step[1])));
    else if (e.key === 'Enter') setMonth(at.m);
    else if (e.key === 'Escape') hideTip();
    else return;
    e.preventDefault();
  });
  svg.addEventListener('blur', hideTip);
  document.addEventListener('pointerdown', e => { if (!svg.contains(e.target)) hideTip(); });
  addEventListener('scroll', hideTip, { passive: true });
  slider.addEventListener('input', () => setMonth(Number(slider.value)));
  $('strengthPrev').addEventListener('click', () => setMonth(month - 1));
  $('strengthNext').addEventListener('click', () => setMonth(month + 1));
  $('strengthLatest').addEventListener('click', () => setMonth(last));
  for (const button of $('strengthRange').children) button.addEventListener('click', () => {
    years = Number(button.dataset.years);
    for (const b of $('strengthRange').children) { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', b === button); }
    drawChart(); setMonth(month);
  });
  chips?.addEventListener('click', e => { const button = e.target.closest('[data-area]'); if (button) toggle(Number(button.dataset.area)); });
  adder?.addEventListener('change', () => { if (adder.value) toggle(Number(adder.value)); });

  // はじめは、地区は全部、都道府県はいまの上位5つに色を付ける。strength/#神奈川 のように開くと、その都道府県にも付ける
  if (chips) {
    let hash = ''; try { hash = decodeURIComponent(location.hash.slice(1)); } catch { /* 読めない # は無視する */ }
    if (data.areas.includes(hash)) pick(data.areas.indexOf(hash));
    for (let rank = 1; rank <= 5; rank++) if (ranks[last].includes(rank)) pick(ranks[last].indexOf(rank));
  } else data.areas.forEach((_, a) => pick(a));
  drawChips(); drawChart(); setMonth(last);
  if ('ResizeObserver' in root) new ResizeObserver(() => { if (Math.abs(box.clientWidth - plot.width) > 1 && box.clientWidth >= 280) drawChart(); }).observe(box);
})(typeof globalThis !== 'undefined' ? globalThis : this);
