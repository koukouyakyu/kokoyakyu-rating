// 夏の甲子園の予想（summer/）と同じ計算を、過去の夏で試し、実際の代表と優勝校に比べる。
//   SCRIPT=summer-backtest.mjs sh tools/backtest.sh [--day 12-31] [--draws 1000] [--years 2019,2021]
// day：いつの時点で予想するか。12-31 なら前の年の大みそか、06-10 のように夏より前の日付なら、その年の、地方大会が始まる前。
// その日までの試合だけでレーティングを計算し直し、summer-forecast.mjs で、地方大会から甲子園の決勝までを予想する。予想のページに載せている数字は、この結果（summer.mjs の BACKTEST）。
// 1つの夏に7秒ほどかかる。--years で分けて、同時に動かせる（まとめの表は、その分けた年だけのものになる）。
import { loadData, table, print, pct, option } from './backtest-lib.mjs';
import { qualifierGroups } from '../qualifiers.mjs';
import { summerForecast } from '../summer-forecast.mjs';

const RC = globalThis.KokoyakyuRatingCore, data = loadData(option('data'), option('root'));
const day = option('day', '12-31'), draws = Number(option('draws', 1000)), years = option('years', '2019,2021,2022,2023,2024,2025,2026').split(',').map(Number); // 2020年は中止
const PREFS = RC.SENBATSU_REGIONS.flatMap(([, prefs]) => prefs), label = m => RC.tournamentLabel(m), build = rows => RC.buildRatings(rows, { ...data.rcfg, resolveTeamIdentity: data.resolveTeamIdentity });

// ---------- 実際の結果 ----------
const actual = build(data.rows), winnerOf = m => m.score_a > m.score_b ? RC.schoolKey(m.team_a, m.pref_a) : RC.schoolKey(m.team_b, m.pref_b), isPlayed = m => m.score_a !== m.score_b;
const groups = qualifierGroups({ RC, computed: actual, label }), champions = new Map();
for (const m of actual.matches) if (/^summer_main_/.test(RC.effectiveTournamentType(m) || '') && isPlayed(m)) champions.set(Number(m.date.slice(0, 4)), winnerOf(m)); // いちばん後の試合が決勝

// ---------- 年ごとに予想する ----------
const cells = [], cups = [], titles = [];
for (const year of years) {
  const until = `${day > '10' ? year - 1 : year}-${day}`, computed = build(data.rows.filter(m => m.date <= until)), f = summerForecast({ RC, rcfg: data.rcfg, computed, groups: qualifierGroups({ RC, computed, label }), year, prefs: PREFS, draws });
  const won = new Map([...groups.get(year)].map(([name, { main }]) => [name, winnerOf(main.filter(isPlayed).at(-1))]));
  for (const c of f.cups) {
    const list = c.list.map(i => ({ p: f.represent[i], hit: f.teams[i].s.key === won.get(c.name) })), best = list.reduce((a, b) => b.p > a.p ? b : a); cells.push(...list);
    cups.push({ year, best, champion: list.find(x => x.hit)?.p ?? 0, order: list.filter(x => x.p > (list.find(y => y.hit)?.p ?? 0)).length + 1 });
  }
  const at = f.teams.findIndex(t => t.s.key === champions.get(year)), p = i => f.reach[5][i];
  titles.push({ year, name: actual.map.get(champions.get(year)).name, title: at < 0 ? 0 : p(at), order: at < 0 ? null : f.teams.filter((_, i) => p(i) > p(at)).length + 1, represent: at < 0 ? 0 : f.represent[at], top: f.teams[f.teams.reduce((b, _, i) => p(i) > p(b) ? i : b, 0)].s.name, best: Math.max(...f.reach[5]) });
}

// ---------- 結果 ----------
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0), clamp = p => Math.max(p, 1e-4);
print(`## 夏の甲子園の予想と実際の結果（${day} の時点）\n`);
print(`${years.join('・')}年の夏、${cups.length}の地方大会。\n`);
print(`代表になる確率がいちばん高い学校が代表になった大会：見込み ${sum(cups, c => c.best.p).toFixed(1)}、実際 ${cups.filter(c => c.best.hit).length}。上位3校の中から代表が出た大会：${cups.filter(c => c.order <= 3).length}`);
print(`代表校に付けていた確率の対数損失：${(sum(cups, c => -Math.log(clamp(c.champion))) / cups.length).toFixed(4)}\n`);
print('### 予想した「代表になる確率」ごとの、実際に代表になった割合\n');
table(['予想', '予想の平均', '実際', '代表', '学校'], [[0, .01], [.01, .02], [.02, .05], [.05, .1], [.1, .2], [.2, .3], [.3, .45], [.45, 1.01]].map(([lo, hi]) => { const list = cells.filter(c => c.p >= lo && c.p < hi), hit = list.filter(c => c.hit).length; return [`${Math.round(lo * 100)}〜${Math.min(100, Math.round(hi * 100))}%`, list.length ? pct(sum(list, c => c.p) / list.length) : '—', list.length ? pct(hit / list.length) : '—', hit, list.length]; }));
print('### 優勝校に付けていた確率\n');
table(['年', '優勝校', '優勝の確率', '順番', '代表になる確率', '優勝の確率がいちばん高かった学校'], titles.map(t => [t.year, t.name, pct(t.title), t.order ?? '—', pct(t.represent), `${t.top}（${pct(t.best)}）`]));
