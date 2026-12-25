// 過去のセンバツ（2021年以降）の勝ち上がり確率を、大会直前のレーティングで計算し、実際の結果と比べる。
//   SCRIPT=senbatsu-backtest.mjs sh tools/backtest.sh    （senbatsu-forecast.mjs が要る）
// 前の方式（Elo）といまの方式を並べて出す。レーティングは、大会ごとに、開幕の前日までの試合だけで計算し直す。
// 勝ち上がりの計算は、公開ページと同じ senbatsu-forecast.mjs を使う。
// 組み合わせは登録済みの結果から組み立てる。不戦勝（2022年の2回戦）は、相手の学校が次の試合に出てこないことから見つけ、勝ち進んだものとして数える。
import { loadData, glicko, elo, table, print, pct, option } from './backtest-lib.mjs';
import { treeChances } from '../senbatsu-forecast.mjs';

const RC = globalThis.KokoyakyuRatingCore, data = loadData(option('data'), option('root'));
const [from, to] = String(option('tune', '2021-07-01:2024-07-01')).split(':'), FIRST_YEAR = 2021; // 計算の数字を決めた期間と、最初に比べる大会
const TYPES = ['spring_koshien_early', 'spring_koshien_final'];
// 1回戦から順の回戦（36校の年は3回戦がある）
const ORDER = ['1回戦', '2回戦', '3回戦', '準々決勝', '準決勝', '決勝'];
const STAGES = ['ベスト16', '8強', '4強', '決勝', '優勝'];

// ---------- 大会ごとの組み合わせと結果 ----------
function readTournament(result, year) {
  const teams = [], games = [];
  for (const s of result.schools) {
    const own = s.games.filter(g => g.match.date.startsWith(`${year}-`) && TYPES.includes(RC.effectiveTournamentType(g.match)));
    if (own.length) teams.push({ key: s.key, name: s.name, own });
  }
  const at = new Map(teams.map((t, i) => [t.key, i]));
  teams.forEach((t, i) => t.own.forEach(g => { if (g.result === 'W') games.push({ round: ORDER.indexOf(g.match.stage), win: i, lose: at.get(g.opponentKey) }); }));
  const rounds = ORDER.map((_, r) => r).filter(r => games.some(g => g.round === r)), last = rounds.at(-1);
  const champion = games.find(g => g.round === last).win, lost = new Set(games.map(g => g.lose));
  // 勝ったのに次の試合が無い学校（優勝校を除く）＝ 次の試合を辞退した学校
  const gone = teams.map((_, i) => i).filter(i => i !== champion && !lost.has(i)).map(i => ({ i, round: Math.max(...games.filter(g => g.win === i).map(g => g.round)) }));
  const walkovers = [];
  const build = (i, k) => {
    if (k < 0) return i;
    const game = games.find(g => g.round === rounds[k] && (g.win === i || g.lose === i));
    if (game) return [build(game.win, k - 1), build(game.lose, k - 1)];
    if (k === 0) return i; // 36校の年は、1回戦の無い学校がある
    const other = gone.find(x => x.round === rounds[k - 1]); // 不戦勝の相手
    walkovers.push([i, other.i]); return [build(i, k - 1), build(other.i, k - 1)];
  };
  const tree = build(champion, rounds.length - 1), leaves = n => Array.isArray(n) ? n.flatMap(leaves) : [n];
  if (new Set(leaves(tree)).size !== teams.length) throw new Error(`${year}年の組み合わせを組み立てられませんでした`);
  // その学校が実際に進んだところ（[ベスト16, 8強, 4強, 決勝, 優勝] の 1 か 0）
  const reached = teams.map(() => [0, 0, 0, 0, 0]), size = n => leaves(n).length;
  const mark = (node, depth) => { if (!Array.isArray(node)) return node; const w = [mark(node[0], depth + 1), mark(node[1], depth + 1)]; const winner = games.some(g => g.win === w[0] && g.lose === w[1]) || walkovers.some(([a, b]) => a === w[0] && b === w[1]) ? w[0] : w[1]; if (depth < 5) reached[winner][4 - depth] = 1; return winner; };
  mark(tree, 0);
  return { year, teams, tree, reached, walkovers, champion, games, size: size(tree) };
}

const years = [...new Set(data.rows.filter(m => TYPES.includes(RC.effectiveTournamentType(m))).map(m => Number(m.date.slice(0, 4))))].filter(y => y >= FIRST_YEAR);
const all = glicko(data), tournaments = years.map(year => readTournament(all, year));
const runs = [elo, glicko].map(method => {
  let label;
  const cups = tournaments.map(t => {
    const opening = t.teams.flatMap(x => x.own.map(g => g.match.date)).sort()[0], before = method(data, { rows: data.rows.filter(m => m.date < opening) });
    label = before.label;
    const win = (i, j, depth) => before.chance(t.teams[i].key, t.teams[j].key, TYPES[depth < 2 ? 1 : 0]), odds = treeChances(t.tree, win, t.teams.length);
    return { ...t, p: t.teams.map((_, i) => [4, 3, 2, 1, 0].map(d => odds[d][i])) };
  });
  return { label, cups };
});

// ---------- 結果 ----------
print('## センバツの勝ち上がり確率と実際の結果\n');
print(`開幕の前日までの試合で計算したレーティングと、実際の組み合わせで計算。いまの方式の数字は ${from}〜${to}の前日 の試合で決めた（2021・2025・2026年のセンバツは入っていない）。\n`);
for (const c of runs[0].cups) print(`- ${c.year}年：${c.teams.length}校、${c.games.length}試合${c.walkovers.map(([a, b]) => `、不戦勝 ${c.teams[a].name}（${c.teams[b].name}が辞退）`).join('')}`);
print('\n### 優勝した学校に付けていた確率（かっこの中は、出場校のなかで何番目に高かったか）\n');
table(['年', '優勝', ...runs.map(r => r.label)], runs[0].cups.map((c, k) => [c.year, c.teams[c.champion].name, ...runs.map(r => { const cup = r.cups[k], p = cup.p[cup.champion][4]; return `${pct(p)}（${1 + cup.p.filter(x => x[4] > p).length}番目）`; })]));
print('### 優勝の確率が最も高かった学校と、実際に進んだところ\n');
const label = (r, n) => STAGES[r.lastIndexOf(1)] || (n === 32 ? '1回戦で敗退' : 'ベスト16の前に敗退');
table(['年', ...runs.map(r => r.label)], runs[0].cups.map((c, k) => [c.year, ...runs.map(r => { const cup = r.cups[k], i = cup.p.reduce((b, x, n) => x[4] > cup.p[b][4] ? n : b, 0); return `${cup.teams[i].name} ${pct(cup.p[i][4])} → ${label(cup.reached[i], cup.teams.length)}`; })]));

const cells = r => r.cups.flatMap(c => c.p.flatMap((row, i) => row.map((p, s) => ({ s, p, hit: c.reached[i][s], year: c.year }))));
const flat = r => r.cups.flatMap(c => { const n = c.teams.length; return c.p.flatMap((row, i) => row.map((_, s) => ({ s, p: [16, 8, 4, 2, 1][s] / n, hit: c.reached[i][s], year: c.year }))); });
const clamp = p => Math.min(1 - 1e-9, Math.max(1e-9, p)), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const loss = list => mean(list.map(({ p, hit }) => -Math.log(clamp(hit ? p : 1 - p))));
const brier = list => mean(list.map(({ p, hit }) => (p - hit) ** 2));
const columns = [['全校同じ確率', flat(runs[0])], ...runs.map(r => [r.label, cells(r)])];
for (const [title, keep] of [['6大会すべて', () => true], ['数字を決めた期間に入っていない3大会（2021・2025・2026年）', c => c.year < Number(from.slice(0, 4)) + 1 || `${c.year}-03` >= to.slice(0, 7)]]) {
  print(`### 当たり具合：${title}（対数損失。小さいほどよい）\n`);
  table(['進むところ', ...columns.map(c => c[0])], [...STAGES.map((s, k) => [s, ...columns.map(([, list]) => loss(list.filter(c => c.s === k && keep(c))).toFixed(4))]), ['5つの平均', ...columns.map(([, list]) => loss(list.filter(keep)).toFixed(4))], ['5つの平均（二乗誤差）', ...columns.map(([, list]) => brier(list.filter(keep)).toFixed(4))]]);
}
print('### 予想した確率ごとの、実際に進んだ割合（5つの段階を合わせたもの）\n');
const bins = [[0, .02], [.02, .05], [.05, .1], [.1, .2], [.2, .35], [.35, .5], [.5, .65], [.65, 1.01]];
table(['予想', ...runs.flatMap(r => [`${r.label}：実際`, '予想の平均', '数'])], bins.map(([lo, hi]) => [`${Math.round(lo * 100)}〜${Math.min(100, Math.round(hi * 100))}%`, ...runs.flatMap(r => { const list = cells(r).filter(c => c.p >= lo && c.p < hi); return list.length ? [pct(mean(list.map(c => c.hit))), pct(mean(list.map(c => c.p))), list.length] : ['—', '—', 0]; })]));
print('### 確率の高い順に選んだ学校が、実際に入った数\n');
table(['選んだ数', ...runs.map(r => r.label), '全校同じ確率なら'], [[16, 0], [8, 1], [4, 2], [1, 4]].map(([n, s]) => [`${STAGES[s]}：上位${n}校`, ...runs.map(r => `${r.cups.reduce((t, c) => t + c.p.map((row, i) => [row[s], c.reached[i][s]]).sort((a, b) => b[0] - a[0]).slice(0, n).reduce((x, y) => x + y[1], 0), 0)} / ${n * runs[0].cups.length}`), `${runs[0].cups.reduce((t, c) => t + n * n / c.teams.length, 0).toFixed(1)}`]));
const total = Math.max(...runs.flatMap(r => r.cups.map(c => Math.abs(c.p.reduce((t, x) => t + x[4], 0) - 1))));
print(`優勝の確率の合計と100%との差（2つの方式・${years.length}大会で最大）：${(total * 100).toExponential(1)}ポイント`);
