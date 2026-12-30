// 大会のページの部品（reviews.mjs・qualifiers.mjs・summer.mjs が使う。公開サイトには載せない）
// 数字や回戦の書き方、試合と出場校の数え方、表・点の図・トーナメント表の HTML
import { treeFromResults, entryGap, treesBeforeRedraw, roundChances, seedOf, layoutOf } from './bracket.mjs';

// ---------- 数字と言葉 ----------
export const ROUNDS = ['1回戦', '2回戦', '3回戦', '準々決勝', '準決勝', '決勝'];
export const flat = v => String(v ?? '').normalize('NFKC').replace(/\s+/g, '');
export const prevDay = d => new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
export const sum = (list, f = x => x) => list.reduce((t, x) => t + f(x), 0);
export const mean = (list, f = x => x) => list.length ? sum(list, f) / list.length : null;
export const count = (list, f) => list.filter(f).length;
export const signed = v => { const n = Math.round(v); return n > 0 ? `+${n}` : n < 0 ? String(n) : '±0'; };
export const pct = p => `${(p * 100).toFixed(1)}%`;
// 勝ち上がる確率。計算上の小さな確率は「<0.1%」のように書く
export const reachText = (p, digits = 1) => { const unit = 10 ** -digits; return p * 100 < unit / 2 ? `&lt;${unit}%` : `${(p * 100).toFixed(digits)}%`; };
export const share = (a, b) => `${Math.round(a / b * 100)}%`;
// 小さい確率には「約○回に1回」を添える
export const odds = p => p > .6 ? pct(p) : `${pct(p)}（約${Math.round(1 / p)}回に1回）`;
export const tsu = n => n < 10 ? `${n}つの` : `${n}の`;
export const dateParts = d => String(d).split('-').map(Number);
export const period = (a, b) => { const [y, m, d] = dateParts(a), [, m2, d2] = dateParts(b); return `${y}年${m}月${d}日〜${m === m2 ? '' : `${m2}月`}${d2}日`; };
export const monthDay = d => { const [, m, day] = dateParts(d); return `${m}月${day}日`; };
// 本大会・地区大会の回戦名。「近畿大会準決勝」「決勝戦」のような書き方をそろえる
// 明治神宮大会は、準々決勝を「2回戦」と登録してある年がある。戻り値は、どのページでもそのまま HTML に入れるので、HTML の記号になる文字は外す
export const roundOf = m => { const s = flat(m.stage).replace(/[<>&"']/g, '').replace(/•/g, '・'), r = /(準々決勝|準決勝|決勝)(?:戦)?$/.exec(s)?.[1] || /\d+(?:・\d+)?回戦$/.exec(s)?.[0] || s; return m.tournament_type === 'meiji_jingu' && r === '2回戦' ? '準々決勝' : r; };
// 都道府県大会の回戦名は、登録してある書き方のまま出す。分からないものは出さない
export const stageLabel = m => { const s = String(m.stage ?? '').replace(/•/g, '・').trim(); return /不明/.test(s) ? '' : s; };
// 勝ち上がりに関わらない試合（代表決定戦・順位決定戦・3位決定戦）
export const isSideGame = m => /決定戦/.test(flat(m.stage));
// レーティングが上の学校が勝った割合と、見込み（勝つ確率の合計）。z は、見込みとの差が、ふつうの振れ幅の何倍か
export function hitRate(duels) {
  const list = duels.filter(d => !d.draw && d.chance !== .5), p = list.map(d => Math.max(d.chance, 1 - d.chance)), won = count(list, d => d.chance > .5), expected = sum(p);
  return { n: list.length, won, expected, z: list.length ? (won - expected) / Math.sqrt(sum(p, x => x * (1 - x))) : 0 };
}
// 優勝確率を計算するときに、レーティングの誤差を決める回数（多いほど細かいばらつきが減る。4000回で、±0.1ポイントくらい）
export const DRAWS = 4000;
// トーナメント表は、これより多い学校が出る大会では、決勝の手前で2つに分ける
const SPLIT_OVER = 24;

// 試合の記録とレーティングから、大会のページに載せるものを作る道具一式
// label(試合)：大会の名前。hasPage(学校キー)：学校のページがあるか。html：build-static.mjs の HTML の部品
export function tournamentTools({ RC, computed, rcfg, hasPage, label, html }) {
  const { esc, nb, schoolPath, slashDate } = html, MIN = rcfg.publicMin;
  const shown = v => v >= MIN ? String(Math.round(v)) : `${MIN}未満`;
  // 文章の中のスコア（行の途中で割れないように、ひとまとまりにする）
  const mark = g => nb(`${g.scored}-${g.allowed}`);
  // 試合 → 両校の記録。no は、その学校の何試合目か（0から）
  const sides = new Map();
  for (const s of computed.schools) s.games.forEach((g, no) => { if (!sides.has(g.match)) sides.set(g.match, []); sides.get(g.match).push({ s, g, no }); });

  // 比べるときに使う数字。ふだんは、大会や試合の前のレーティング
  const rankCache = new Map();
  const atTheTime = {
    ranks(day) { if (!rankCache.has(day)) rankCache.set(day, RC.ranksOnDate(computed.schools, day, MIN)); return rankCache.get(day); },
    rating: (s, day) => RC.ratingAtDate(s, day) ?? s.games[0].before, before: x => x.g.before, chance: x => x.g.chance,
  };

  // 1試合。w：勝った側、l：敗れた側、chance：勝った側の「勝つ確率」（試合の前）
  function duel(m, view) {
    const [a, b] = sides.get(m).map((x, i, both) => ({ ...x, other: both[1 - i].s }));
    for (const x of [a, b]) { x.before = view.before(x); x.chance = view.chance(x); }
    if (a.g.result === 'D') return { m, a, b, draw: true };
    const [w, l] = a.g.result === 'W' ? [a, b] : [b, a];
    return { m, a: w, b: l, w, l, chance: w.chance, score: `${w.g.scored}-${w.g.allowed}` };
  }
  const upsetsOf = duels => duels.filter(d => !d.draw && d.chance < .5).sort((a, b) => a.chance - b.chance);
  // ある学校の、その大会での結果。games は、その大会の試合（古い順）
  function resultOf(games) {
    const final = games.filter(g => roundOf(g.match) === '決勝' && g.result !== 'D').at(-1); if (final) return { result: final.result === 'W' ? '優勝' : '準優勝', loss: final.result === 'L' ? final : null };
    const loss = games.filter(g => g.result === 'L').at(-1); if (!loss) return { result: '—', loss: null };
    const round = roundOf(loss.match); return { result: round === '準決勝' ? 'ベスト4' : round === '準々決勝' ? 'ベスト8' : `${round}敗退`, loss };
  }
  // 出場校を、開幕前のレーティングの高い順に並べる。order：その中での順番、rank：全国順位、gain：大会の試合で増えたレーティング
  function entries(list, view, walkovers = []) {
    const day = prevDay(list[0].date), ranks = view.ranks(day), map = new Map(), add = s => { if (!map.has(s.key)) map.set(s.key, { s, games: [], duels: [] }); return map.get(s.key); };
    for (const m of list) { const d = duel(m, view); for (const x of [d.a, d.b]) { const e = add(x.s); e.games.push(x.g); e.duels.push({ ...x, m }); } }
    for (const [name, pref, round, , word = '辞退'] of walkovers) { const s = computed.map.get(RC.schoolKey(name, pref)); if (s) Object.assign(add(s), { left: round, word }); }
    const out = [...map.values()].map(e => ({ ...e, ...(e.left ? { result: `${e.left}${e.word}`, loss: null } : resultOf(e.games)), pre: view.rating(e.s, day), rank: ranks.get(e.s.key)?.rank ?? null, gain: sum(e.games, g => g.after - g.before), w: count(e.games, g => g.result === 'W'), l: count(e.games, g => g.result === 'L'), d: count(e.games, g => g.result === 'D') }));
    out.sort((a, b) => b.pre - a.pre || (a.s.key < b.s.key ? -1 : 1)).forEach((e, i) => { e.order = i + 1; });
    return out;
  }
  // 本大会・地区大会・明治神宮大会の組み合わせの木。学校の番号は、出場校（list）の並び順
  // 開幕前のレーティングが分かる大会では、出場校それぞれに、勝ち上がる確率も付ける。reach：[優勝, 決勝に進む, 4強, 8強] の確率、oddsOrder：優勝確率の高い順の順番
  // 試合の記録が抜けているときや、WALKOVERS に書いていない不戦勝があるときは null（least：出場校の数。これより少なければ抜けているとみる）
  const gaps = [];
  function bracketOf(name, main, list, duels, view, walkovers, { redraw = false, least = 0 } = {}) {
    const number = new Map(list.map((e, i) => [e.s.key, i])), games = duels.filter(d => !d.draw).map(d => ({ w: number.get(d.w.s.key), l: number.get(d.l.s.key), top: number.get(RC.schoolKey(d.m.team_a, d.m.pref_a)), round: roundOf(d.m), d }));
    // 不戦勝は、勝った学校の次の回戦の試合の前に入れる
    for (const [school, pref, round, other] of walkovers) {
      const l = number.get(RC.schoolKey(school, pref)), w = list.findIndex(e => e.s.name === other), next = games.findIndex(g => (g.w === w || g.l === w) && ROUNDS.indexOf(g.round) > ROUNDS.indexOf(round));
      games.splice(next < 0 ? games.length : next, 0, { w, l, top: w, round });
    }
    const tree = treeFromResults(games, list.length); if (!tree || entryGap(tree) > 1 || list.length < least) { gaps.push(name); return null; }
    if (view.hindsight) return { tree };
    const day = prevDay(main[0].date), teams = list.map(e => ({ rating: e.pre, rds: RC.rdsAtDate(e.s, day), pref: e.s.pref, region: e.s.level.region })), trees = redraw ? treesBeforeRedraw(tree, g => g.d?.m.date) : [tree];
    const chances = roundChances(teams, k => trees[k % trees.length], { seed: seedOf(name), draws: DRAWS });
    // その回戦の試合がない学校（シード）は、必ず進む
    list.forEach((e, i) => { e.reach = [0, 1, 2, 3].map(d => chances[d]?.[i] || 1); });
    [...list].sort((a, b) => b.reach[0] - a.reach[0]).forEach((e, i) => { e.oddsOrder = i + 1; });
    return { tree, odds: true, redrawn: trees.length > 1 };
  }

  // ---------- HTML ----------
  function kit(rel) {
    const link = s => hasPage(s.key) ? `<a href="${rel}${schoolPath(s)}">${esc(s.name)}</a>` : esc(s.name), full = s => `${link(s)}（${esc(s.pref)}）`, split = s => `${link(s)}${nb(`（${esc(s.pref)}）`)}`;
    const table = (heads, rows, cls = '') => `<div class="table-card"><table class="static-table review-table${cls ? ` ${cls}` : ''}">
        <thead><tr>${heads}</tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table></div>`;
    const section = (id, title, body) => `
    <section id="${id}" class="static-section">
      <h2>${title}</h2>
      ${body}
    </section>`;
    const p = (...lines) => { const text = lines.filter(Boolean).join(''); return text ? `<p class="review-text">${text}</p>` : ''; };
    const card = (name, main, note) => `<div><span>${name}</span><strong>${main}</strong><small>${note}</small></div>`;
    const wld = r => `${r.w}勝${r.l}敗${r.d ? `${r.d}分` : ''}`;
    // 「2026/07/12 夏の神奈川大会 3回戦」。path：その大会のページがあれば、大会の名前から開けるようにする
    const event = (m, path) => `${nb(esc(slashDate(m.date)))} ${path ? `<a href="${rel}${path}">${esc(label(m))}</a>` : esc(label(m))} ${esc(stageLabel(m))}`.trim();
    // 点の図。1行に1つの段階（結果や地区）を置き、横はレーティング。点が重ならないように、近いものは段をずらす
    function dots(rows, note, pickName, otherName) {
      const values = rows.flatMap(r => r.items.map(x => x.v)), open = values.filter(v => v >= MIN), under = open.length < values.length;
      const lo = under ? MIN : Math.floor(Math.min(...open) / 100) * 100, hi = Math.ceil(Math.max(...open) / 100) * 100, x = v => Number(((Math.max(v, lo) - lo) / (hi - lo) * 100).toFixed(1));
      const step = hi - lo > 900 ? 300 : hi - lo > 500 ? 200 : 100, ticks = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
      const body = rows.map(r => {
        const lanes = [], few = r.items.filter(i => i.v < MIN), marks = r.items.filter(i => i.v >= MIN).sort((a, b) => a.v - b.v).map(i => { const at = x(i.v); let lane = lanes.findIndex(end => at - end >= 3.7); if (lane < 0) lane = lanes.push(at) - 1; else lanes[lane] = at; return { ...i, at, lane }; });
        const high = Math.max(lanes.length, few.length ? 1 : 0, 1), avg = mean(marks, i => i.v), side = at => at < 18 ? ' is-start' : at > 82 ? ' is-end' : '';
        const underDot = few.length ? `<i class="review-dot is-under is-start" style="left:0;top:50%" tabindex="-1" data-tip="${esc(few.map(i => i.s.name).slice(0, 3).join('、'))}${few.length > 3 ? `など${few.length}校` : ''} ${MIN}未満"></i>` : '';
        // 1校だけの段階（優勝・準優勝）は、学校名を点の横に書く
        const only = r.items.length === 1 && marks[0], named = only ? `<b class="review-name${only.at > 70 ? ' is-left' : ''}" style="left:${only.at}%">${esc(only.s.name)}</b>` : '';
        return `<div class="review-row"><span>${r.name}<small>${r.items.length}校</small></span><div class="review-track" style="height:${high * 11 + 11}px">${marks.length > 1 ? `<i class="review-mean" style="left:${x(avg)}%"></i>` : ''}${underDot}${marks.map(i => `<i class="review-dot${i.pick ? ' is-pick' : ''}${side(i.at)}" style="left:${i.at}%;top:${11 * i.lane + 11}px" tabindex="-1" data-tip="${esc(i.s.name)} ${Math.round(i.v)}"></i>`).join('')}${named}</div></div>`;
      }).join('');
      return `<figure class="review-plot">
        <p class="review-legend"><span><i class="review-dot is-pick"></i>${pickName}</span><span><i class="review-dot"></i>${otherName}</span>${under ? `<span><i class="review-dot is-under"></i>${MIN}未満</span>` : ''}<span><i class="review-mean"></i>平均</span></p>
        <div class="review-rows" aria-hidden="true"><div class="review-grid">${ticks.map(v => `<i style="left:${x(v)}%"></i>`).join('')}</div>${body}<div class="review-axis">${ticks.map(v => `<span style="left:${x(v)}%">${v}</span>`).join('')}</div></div>
        <figcaption class="footnote">${note}${under ? `平均は、${MIN}未満の学校を除いています。` : ''}</figcaption>
      </figure>`;
    }
    // トーナメント表。学校を上から並べ、右へ勝ち上がる。学校が多い大会は決勝の手前で2つに分け、広い画面では左右に向かい合わせる
    // 線の場所（--x・--w は回戦、--y・--h は学校の段）は bracket.mjs の layoutOf、見た目は static-pages.css の「トーナメント表」
    // cut(枝, 決勝からの深さ)：その山を、別の表に分けるか（学校の多い地方大会で使う）。分けたときは、勝ち残りの表と、山ごとの表を順に並べる
    // blockName(枝, 番号)：分けた山の { id, title, short }。short は、勝ち残りの表で学校名の横に書き、押すとその山へ移る。chance(出場校)：名前の列の右端に書く、優勝確率
    function bracket({ tree }, list, { cut = null, blockName = null, chance = e => reachText(e.reach[0]) } = {}) {
      const onePref = new Set(list.map(e => e.s.pref)).size === 1, odds = list.some(e => e.reach);
      const outcome = e => e.result === '優勝' || !e.loss ? e.result : `${e.lostAt || roundOf(e.loss.match)}で${e.loss.opponent}に${e.loss.scored}-${e.loss.allowed}で敗退`;
      // 3校以上の合同チームは「○○など5校」と短く書く
      const short = s => { const parts = s.isJoint ? s.name.split('・') : []; return parts.length > 2 ? `${parts[0]}など${parts.length}校` : s.name; };
      const name = (e, small) => `<li${e.result === '優勝' ? ' class="is-champion"' : ''}>${hasPage(e.s.key) ? link(e.s) : `<span${short(e.s) === e.s.name ? '' : ` title="${esc(e.s.name)}"`}>${esc(short(e.s))}</span>`}${small ? `<small>${small}</small>` : ''}${e.reach ? `<b>${chance(e)}</b>` : ''}<span class="sr-only">${esc(outcome(e))}</span></li>`;
      const head = round => round.length > 3 && round.endsWith('決勝') ? `${round.slice(0, -2)}<span class="bracket-long">決勝</span>` : round;
      const play = cols => ({ game, col, y, sides }) => {
        const { d, w, round } = game, tip = d ? `${round} ${d.w.s.name} ${d.score} ${d.l.s.name}${Number.isFinite(d.chance) ? `\n${d.w.s.name}が勝つ確率 ${pct(d.chance)}` : ''}` : `${round} ${list[w].s.name}の不戦勝`;
        return `${sides.map((s, at) => { const won = s.who === w; return `<i class="${at ? 'is-low' : 'is-high'}${won ? ' is-won' : ''}${d ? '' : ' is-walk'}" style="--x:${s.x};--w:${col + 1 - s.x};--y:${at ? y : s.y};--h:${Math.abs(s.y - y)}">${d ? (won ? d.w : d.l).g.scored : won ? '不戦勝' : ''}</i>`; }).join('')}<b class="${[d && d.chance < .5 && 'is-upset', col > cols - 3 && 'is-end'].filter(Boolean).join(' ')}" style="--x:${col + 1};--y:${y}" tabindex="-1" data-tip="${esc(tip)}"></b>`;
      };
      const half = (node, small = e => onePref ? '' : esc(e.s.pref)) => {
        const { leaves, games, cols, y } = layoutOf(node), rounds = Array.from({ length: cols }, (_, c) => { const names = games.filter(g => g.col === c).map(g => g.game.round); return names.find(x => !x.includes('・')) || names[0]; });
        return `<div class="bracket-half" style="--rows:${leaves.length};--cols:${cols}">
        <div class="bracket-heads" aria-hidden="true">${rounds.map(r => `<span>${head(r)}</span>`).join('')}</div>
        <ul class="bracket-names">${leaves.map(i => name(list[i], small(list[i]))).join('')}</ul>
        <div class="bracket-lines" aria-hidden="true">${games.map(play(cols)).join('')}<i class="is-out" style="--y:${y}"></i></div>
      </div>`;
      };
      const looks = `${onePref ? ' is-local' : ''}${odds ? '' : ' is-plain'}`;
      if (cut) {
        const blocks = [], top = (function trim(node, depth) { if (!Array.isArray(node)) return node; if (cut(node, depth)) { blocks.push(node); return node.game.w; } return Object.assign(node.map(x => trim(x, depth + 1)), { game: node.game }); })(tree, 0);
        const names = new Map(blocks.map((node, no) => [node.game.w, blockName(node, no)]));
        return `<div class="bracket${looks}">${half(top, e => { const b = names.get(list.indexOf(e)); return b ? `<a href="#${b.id}">${b.short}</a>` : ''; })}</div>
      <div class="bracket-blocks">${blocks.map(node => { const { id, title } = names.get(node.game.w); return `
        <section id="${id}"><h3>${title}</h3><div class="bracket${looks}">${half(node, () => '')}</div></section>`; }).join('')}
      </div>`;
      }
      const isSplit = list.length > SPLIT_OVER, { d } = tree.game, side = node => (Array.isArray(node) ? node.game.w : node) === tree.game.w ? d.w : d.l;
      return `<div class="bracket${isSplit ? ' is-split' : ''}${looks}">
      ${isSplit ? `${half(tree[0])}
      <p class="bracket-final"><small>決勝</small>${tree.map(node => { const x = side(node); return `<span${x === d.w ? ' class="is-won"' : ''}>${esc(x.s.name)}<b>${x.g.scored}</b></span>`; }).join('')}</p>
      ${half(tree[1])}` : half(tree)}
    </div>`;
    }
    return { rel, link, full, split, table, section, p, card, wld, event, dots, bracket };
  }

  return { MIN, shown, mark, sides, atTheTime, duel, upsetsOf, entries, bracketOf, gaps, kit };
}
