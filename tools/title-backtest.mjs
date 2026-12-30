// 過去の大会の優勝確率を、開幕の前日のレーティングで計算し、実際の結果と比べる。
//   SCRIPT=title-backtest.mjs sh tools/backtest.sh    （bracket.mjs が要る）
// 比べる計算は2つ
//   掛け合わせ：1試合ごとの勝つ確率（rating-core.js の matchOutlook）を、勝ち上がる順に掛け合わせる
//   いまの計算：レーティングの誤差の範囲で各校の力を変えながら何度も計算し、平均する（bracket.mjs の roundChances。大会の振り返りとセンバツの勝ち上がり確率に載せているもの）
// 組み合わせは登録済みの結果から組み立てる。記録がそろわない大会（不戦勝があった大会など）と、6校未満の大会は除く。
// 夏の甲子園の準々決勝からの組み合わせは、開幕前には決まっていないが、ここでは実際の組み合わせを使う。
import { loadData, glicko, table, print, pct, option } from './backtest-lib.mjs';
import { treeFromResults, roundChances, seedOf } from '../bracket.mjs';

const RC = globalThis.KokoyakyuRatingCore, data = loadData(option('data'), option('root'));
const from = option('from', '2018-06-01'), draws = Number(option('draws', 300)); // draws：力のずれを決める回数（1回ごとに、向きを逆にしたものも計算する）
const flat = v => String(v ?? '').normalize('NFKC').replace(/\s+/g, ''), prevDay = d => new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
const KINDS = [['春の甲子園', /^spring_koshien/], ['夏の甲子園', /^summer_main/], ['明治神宮大会', /^meiji_jingu$/], ['春季地区大会', /^spring_regional$/], ['秋季地区大会', /^autumn_regional$/], ['夏の地方大会', /^summer_qualifier$/]];
const STAGES = ['優勝', '決勝に進む', 'ベスト4に入る']; // 決勝・準決勝・準々決勝に勝つこと

// ---------- 大会ごとの試合 ----------
const { schools } = glicko(data), sides = new Map(), cups = new Map();
for (const s of schools) for (const g of s.games) { if (!sides.has(g.match)) sides.set(g.match, []); sides.get(g.match).push({ s, g }); }
for (const m of [...sides.keys()].sort(RC.compareMatches)) {
  const type = RC.effectiveTournamentType(m) || '', kind = KINDS.find(([, re]) => re.test(type))?.[0];
  if (!kind || m.date < from || /決定戦/.test(flat(m.stage))) continue;
  const name = `${m.date.slice(0, 4)} ${/甲子園|神宮/.test(kind) ? kind : RC.tournamentLabel(m)}`;
  if (!cups.has(name)) cups.set(name, { name, kind, games: [] });
  cups.get(name).games.push(m);
}

// ---------- 掛け合わせるだけの計算 ----------
function multiplied(tree, win, size) {
  const chances = [], walk = (node, depth) => {
    if (!Array.isArray(node)) return [[node, 1]];
    const [a, b] = node.map(x => walk(x, depth + 1)), row = chances[depth] ??= new Float64Array(size);
    return [[a, b], [b, a]].flatMap(([own, other]) => own.map(([i, p]) => [i, row[i] = p * other.reduce((sum, [j, q]) => sum + q * win(i, j), 0)]));
  };
  walk(tree, 0); return chances;
}

// ---------- 大会ごとに計算する ----------
const results = [], skipped = [];
for (const { name, kind, games } of cups.values()) {
  const day = prevDay(games[0].date), list = [], at = new Map(), numberOf = s => { if (!at.has(s.key)) { at.set(s.key, list.length); list.push(s); } return at.get(s.key); };
  const played = games.map(m => { const [x, y] = sides.get(m), i = numberOf(x.s), j = numberOf(y.s); return x.g.result === 'D' ? null : x.g.result === 'W' ? { w: i, l: j, top: i } : { w: j, l: i, top: i }; }).filter(Boolean);
  const tree = list.length < 6 ? null : treeFromResults(played, list.length);
  if (!tree || !/(^|[^準])決勝戦?$/.test(flat(games.at(-1).stage))) { skipped.push(name); continue; }
  const teams = list.map(s => ({ rating: RC.ratingAtDate(s, day) ?? s.games[0].before, rds: RC.rdsAtDate(s, day), pref: s.pref, region: s.level.region }));
  const reached = STAGES.map(() => new Set()), mark = (node, depth) => { if (Array.isArray(node) && depth < reached.length) { reached[depth].add(node.game.w); node.forEach(x => mark(x, depth + 1)); } };
  mark(tree, 0);
  const cells = chances => STAGES.map((_, d) => [...(chances[d] || [])].flatMap((p, i) => p > 0 ? [{ p, hit: reached[d].has(i) }] : []));
  results.push({ kind, runs: [multiplied(tree, (i, j) => RC.matchOutlook(teams[i], teams[j]).chance, teams.length), roundChances(teams, () => tree, { seed: seedOf(name), draws })].map(cells) });
}

// ---------- 結果 ----------
const LABELS = ['掛け合わせ', 'いまの計算'], sum = (list, f) => list.reduce((t, x) => t + f(x), 0), mean = (list, f) => sum(list, f) / list.length;
const clamp = p => Math.min(1 - 1e-9, Math.max(1e-9, p)), loss = cells => mean(cells, ({ p, hit }) => -Math.log(clamp(hit ? p : 1 - p)));
const champion = r => r[0].find(c => c.hit).p, best = r => r[0].reduce((a, b) => b.p > a.p ? b : a);
print('## 優勝確率と実際の結果\n');
print(`${from} 以降に始まった${results.length}大会。開幕の前日のレーティングと、実際の組み合わせで計算（除いた大会 ${skipped.length}）。\n`);
print('### 当たり具合（対数損失。小さいほどよい）\n');
const gap = results.map(r => Math.log(clamp(champion(r.runs[1]))) - Math.log(clamp(champion(r.runs[0])))), avg = mean(gap, x => x), error = Math.sqrt(mean(gap, x => (x - avg) ** 2) / gap.length);
table(['', ...LABELS], [['優勝校に付けていた確率', ...LABELS.map((_, k) => mean(results, r => -Math.log(clamp(champion(r.runs[k])))).toFixed(4))], ...STAGES.map((s, d) => [`${s}（全校）`, ...LABELS.map((_, k) => loss(results.flatMap(r => r.runs[k][d])).toFixed(5))])]);
print(`優勝校に付けていた確率の差（いまの計算のほうがよければプラス）：${avg.toFixed(3)} ± ${error.toFixed(3)}\n`);
print('### 優勝確率がいちばん高い学校が優勝した回数\n');
const favourite = list => [list.length, ...LABELS.flatMap((_, k) => { const top = list.map(r => best(r.runs[k])); return [sum(top, c => c.p).toFixed(1), top.filter(c => c.hit).length]; }), (() => { const top = list.map(r => best(r.runs[1])), sd = Math.sqrt(sum(top, c => c.p * (1 - c.p))); return ((top.filter(c => c.hit).length - sum(top, c => c.p)) / sd).toFixed(1); })()];
table(['大会', '数', ...LABELS.flatMap(l => [`${l}：見込み`, '実際']), 'いまの計算の z'], [['すべて', ...favourite(results)], ...KINDS.map(([kind]) => [kind, results.filter(r => r.kind === kind)]).filter(([, list]) => list.length).map(([kind, list]) => [kind, ...favourite(list)])]);
print('z は、見込みとの差が偶然の幅（標準偏差）の何倍か。±2を超えると、偶然とは考えにくい。\n');
for (const [d, stage] of STAGES.entries()) {
  print(`### 予想した確率ごとの、実際の割合：${stage}\n`);
  table(['予想', ...LABELS.flatMap(l => [`${l}：予想の平均`, '実際', '数'])], [[0, .02], [.02, .05], [.05, .1], [.1, .2], [.2, .3], [.3, .4], [.4, .6], [.6, 1.01]].map(([lo, hi]) => [`${Math.round(lo * 100)}〜${Math.min(100, Math.round(hi * 100))}%`, ...LABELS.flatMap((_, k) => { const list = results.flatMap(r => r.runs[k][d]).filter(c => c.p >= lo && c.p < hi); return [pct(mean(list, c => c.p)), pct(mean(list, c => Number(c.hit))), list.length]; })]));
}
