// 過去の試合を、それぞれの試合直前のレーティングで予想し直し、的中率・「予想と実際のずれ」・地域や試合数による偏りを測る。
//
//   sh tools/backtest.sh             … いまの方式を測る
//   sh tools/backtest.sh --compare   … 前の方式（2026年12月までの Elo）と並べ、順位の変わり方も出す
//   sh tools/backtest.sh --sweep     … 計算の数字（rating-core.js の RATING_NUMBERS）を1つずつ変えて比べる
//
// 期間を変えるとき（試合が増えたあとに測り直すときなど）
//   --tune 2021-07-01:2024-07-01     … 数字を決める期間（終わりの日は含まない）
//   --eval 2024-07-01:               … 確かめる期間（終わりを空けると最新まで）
//
// 結果は Markdown の表で出る。ファイルに残すときは「> 結果.md」を付ける。サイトや Supabase には何も書き込まない。
import { loadData, glicko, elo, pregame, within, measure, bias, biasBy, spread, table, print, pct, points, count, option, flag, QUALIFIERS, KOSHIEN } from './backtest-lib.mjs';

const RC = globalThis.KokoyakyuRatingCore;
const data = loadData(option('data'), option('root'));
const period = (name, fallback) => { const [from, to] = String(option(name, fallback)).split(':'); return { from, to: to || null }; };
const tune = period('tune', '2021-07-01:2024-07-01'), evalp = period('eval', '2024-07-01:');
if (!tune.to || tune.to > evalp.from) throw new Error('決める期間（--tune）は、確かめる期間（--eval）より前に終わるようにしてください');
const show = p => `${p.from}〜${p.to ? `${p.to}の前日` : '最新'}`;
const run = result => ({ ...result, games: pregame(result) });

const CLASSES = [
  ['すべて', null],
  ['都道府県大会', QUALIFIERS], ['　秋の予選', ['autumn_qualifier']], ['　春の予選', ['spring_qualifier']], ['　夏の予選', ['summer_qualifier']],
  ['地区大会', ['autumn_regional', 'spring_regional']], ['明治神宮大会', ['meiji_jingu']], ['国民スポーツ大会（レーティングには数えない）', ['kokuspo']],
  ['甲子園', KOSHIEN], ['　センバツ', KOSHIEN.slice(0, 2)], ['　夏の甲子園', KOSHIEN.slice(2)],
];
const pick = (games, types) => types ? games.filter(g => types.includes(g.type)) : games;
const region = RC.senbatsuRegion, same = v => v;

// ---------- 表 ----------
// 計算が公開中のレーティングと一致するか（一致しなければ、下の数字はいまのサイトの成績ではない）
function checkPublished(result) {
  const { rows, meta } = data.published || {};
  if (Number(meta?.cache_version || 0) < RC.RATING_VERSION) return print('公開中のサイトは、まだ前の計算方法の値です（照合は、サイトを作り直したあとにできます）。');
  const byKey = new Map(result.schools.map(s => [s.key, s.rating]));
  const matched = rows.filter(r => Math.abs((byKey.get(r.school_key) ?? NaN) - r.rating) < 1e-3).length;
  print(`公開中のレーティングとの照合：${count(rows.length)}校中 ${count(matched)}校が一致${matched === rows.length ? '' : '（※一致しない学校があります。サイトを作り直したあとに測り直してください）'}`);
}

function accuracyTable(runs, p) {
  print(`### 当たり具合：${show(p)}\n`);
  const several = runs.length > 1, head = r => several ? `${r.label}：` : '', lists = runs.map(r => within(r.games, p.from, p.to));
  table(['大会の種類', '試合', ...runs.flatMap(r => [`${head(r)}的中率`, `${head(r)}ずれ（pt）`, `${head(r)}対数損失`])], CLASSES.map(([label, types]) => {
    const all = lists.map(games => measure(pick(games, types)));
    return [label, count(all[0].games), ...all.flatMap(m => [`${pct(m.accuracy)}${m.decided < 1000 ? ` ±${(m.error * 196).toFixed(0)}` : ''}`, points(m.gap), Number.isFinite(m.loss) ? m.loss.toFixed(4) : '—'])];
  }));
}

// 「60%」と言った試合で、本当に60%勝っているか
function reliabilityTable(runs) {
  const bins = [[.5, .55], [.55, .6], [.6, .7], [.7, .8], [.8, .9], [.9, .95], [.95, 1.01]], lists = runs.map(r => within(r.games, tune.from).filter(g => g.score !== 0.5 && g.p !== 0.5));
  print(`### 予想した確率ごとの、実際に勝った割合：${show({ from: tune.from })}\n`);
  table(['本命の予想', ...runs.flatMap(r => [`${r.label}：予想の平均`, '実際', '試合'])], bins.map(([lo, hi]) => [`${Math.round(lo * 100)}〜${Math.min(100, Math.round(hi * 100))}%`, ...lists.flatMap(list => {
    const m = measure(list.filter(g => { const p = Math.max(g.p, 1 - g.p); return p >= lo && p < hi; }));
    return [pct(m.predicted), pct(m.accuracy), count(m.games)];
  })]));
}

// 都道府県ごとの、1つの新チーム（合同チームを除く）が1年に戦う公式戦の平均。測る期間に始まった年度のうち、終わったものだけを数える
function gamesPerYear(result) {
  const from = Number(tune.from.slice(0, 4)), to = Number(result.games.reduce((last, g) => g.date > last ? g.date : last, '').slice(0, 4)), sums = new Map();
  for (const s of result.schools) {
    if (s.isJoint) continue;
    const years = new Map();
    for (const g of s.games) { const team = Number(g.match.date.slice(0, 4)) - (RC.isAutumnType(RC.effectiveTournamentType(g.match)) ? 0 : 1); if (team >= from && team < to) years.set(team, (years.get(team) || 0) + 1); }
    const sum = sums.get(s.pref) || [0, 0]; for (const n of years.values()) { sum[0] += n; sum[1]++; } sums.set(s.pref, sum);
  }
  return new Map([...sums].map(([pref, [games, teams]]) => [pref, games / teams]));
}
// 地域のレベルの差や試合数の差が、予想に偏りとして残っていないか
function biasTables(runs) {
  const lists = runs.map(r => within(r.games, tune.from)), cell = b => b ? `${points(b.gap)} ±${(b.error * 100).toFixed(1)}` : '—';
  print(`## 偏り：${show({ from: tune.from })}\n\n数字は「実際の勝率 − 予想」（pt）と95%の誤差。＋は低く見すぎ、−は高く見すぎ。\n`);
  print('### 地区ごと（地区をまたぐ試合）\n');
  const regions = lists.map(games => biasBy(games, region));
  table(['地区', '試合', ...runs.map(r => r.label)], RC.SENBATSU_REGIONS.map(([name]) => [name, count(regions[0].get(name)?.games || 0), ...regions.map(map => cell(map.get(name)))]));
  const prefs = lists.map(games => biasBy(games, same));
  print('### 都道府県ごと（都道府県をまたぐ試合）\n');
  table(['', ...runs.map(r => r.label)], [
    [`偏り全体の大きさ（偏りが無ければ${prefs[0].size}前後）`, ...prefs.map(map => spread(map).toFixed(1))],
    ['誤差の範囲を超えてずれている都道府県', ...prefs.map(map => [...map].filter(([, b]) => Math.abs(b.z) > 1.96).sort((x, y) => Math.abs(y[1].z) - Math.abs(x[1].z)).map(([name, b]) => `${name} ${points(b.gap)}`).join('、') || 'なし')],
  ]);
  print('### 1校あたりの年間試合数の差（都道府県をまたぐ試合。年間試合数の多い都道府県の側から見た数字）\n');
  const perYear = gamesPerYear(runs[0]), byPref = [...perYear].sort((x, y) => x[1] - y[1]), end = ([name, n]) => `${name} ${n.toFixed(1)}試合`;
  print(`1つの新チームが戦う公式戦は、都道府県の平均で ${end(byPref[0])}〜${end(byPref.at(-1))}。\n`);
  const gaps = lists.map(games => games.filter(g => g.pref !== g.opponentPref).map(g => { const d = perYear.get(g.pref) - perYear.get(g.opponentPref); return { d: Math.abs(d), pair: d > 0 ? [g.p, g.score] : [1 - g.p, 1 - g.score] }; }));
  table(['年間試合数の差', '試合', ...runs.map(r => r.label)], [[.5, 1.5], [1.5, 3], [3, Infinity]].map(([lo, hi]) => {
    const all = gaps.map(list => bias(list.filter(x => x.d >= lo && x.d < hi).map(x => x.pair)));
    return [hi === Infinity ? `${lo}試合以上` : `${lo}〜${hi}試合`, count(all[0].games), ...all.map(cell)];
  }));
  print('### 新チームになってからの試合数の差（試合数の多い側から見た数字）\n');
  const bins = [[1, 2], [3, 5], [6, 9], [10, Infinity]], moreSide = (games, inter, lo, hi) => games.filter(g => (g.pref !== g.opponentPref) === inter && Math.abs(g.more) >= lo && Math.abs(g.more) <= hi).map(g => g.more > 0 ? [g.p, g.score] : [1 - g.p, 1 - g.score]);
  table(['試合数の差', ...['都道府県の中', '都道府県をまたぐ'].flatMap(where => [`${where}：試合`, ...runs.map(r => r.label)])], bins.map(([lo, hi]) => [hi === Infinity ? `${lo}試合以上` : `${lo}〜${hi}試合`, ...[false, true].flatMap(inter => {
    const all = lists.map(games => bias(moreSide(games, inter, lo, hi)));
    return [count(all[0].games), ...all.map(cell)];
  })]));
}

// 前の方式から、ランキングがどう変わるか
function rankingTables(before, after) {
  const listed = r => r.schools.filter(s => s.rating >= data.rcfg.publicMin), lists = [before, after].map(listed), ranks = lists.map(list => new Map(list.map((s, i) => [s.key, i + 1])));
  print('## ランキングの変わり方\n');
  table(['', before.label, after.label], [
    ['掲載する学校（1500以上）', ...lists.map(l => `${count(l.length)}校`)],
    ...[1, 20, 100].map(n => [`${n}位のレーティング`, ...lists.map(l => l[n - 1].rating.toFixed(0))]),
    ...RC.SENBATSU_REGIONS.map(([name]) => [`上位100校のうち ${name}`, ...lists.map(l => `${l.slice(0, 100).filter(s => region(s.pref) === name).length}校`)]),
  ]);
  print('### 上位20校\n');
  const both = new Map([...lists[0].slice(0, 20), ...lists[1].slice(0, 20)].map(s => [s.key, s])), place = n => n ? `${n}位` : '圏外';
  table(['学校', before.label, after.label], [...both.values()].sort((x, y) => (ranks[1].get(x.key) ?? 1e9) - (ranks[1].get(y.key) ?? 1e9)).map(s => [`${s.name}（${s.pref}）`, ...ranks.map(r => place(r.get(s.key)))]));
}

// ---------- 数字を1つずつ変えて比べる ----------
const N = RC.RATING_NUMBERS;
const SWEEP = [
  ['いまのまま', {}],
  ['新チームで広げる RD を 60 に', { newTeamRd: 60 }], ['新チームで広げる RD を 100 に', { newTeamRd: 100 }],
  ['都道府県・地区の水準を使わない', { prefRd: 0, prefYearlyRd: 0, regionRd: 0, regionYearlyRd: 0, levelPull: 0 }],
  ['水準の RD をすべて半分に', { prefRd: N.prefRd / 2, prefYearlyRd: N.prefYearlyRd / 2, regionRd: N.regionRd / 2, regionYearlyRd: N.regionYearlyRd / 2 }],
  ['水準の RD をすべて2倍に', { prefRd: N.prefRd * 2, prefYearlyRd: N.prefYearlyRd * 2, regionRd: N.regionRd * 2, regionYearlyRd: N.regionYearlyRd * 2 }],
  ['上位校の平均を近づけない', { levelPull: 0 }], ['上位校の平均を2割近づける', { levelPull: 0.2 }], ['比べる上位校を4校に', { levelTop: 4 }], ['比べる上位校を16校に', { levelTop: 16 }],
  ['合同チームも1500から', { jointInitial: 1500 }],
  ['あとから出てきた学校も1500から', { lateInitial: N.initial }], ['あとから出てきた学校を1000から', { lateInitial: 1000 }], ['あとから出てきた学校を1200から', { lateInitial: 1200 }],
];
// backtest.sh が3つに分けて同時に走らせる（--part 1/3 など）。見出しは最初の1つだけが出す
function sweep() {
  const [part, parts] = String(option('part', '1/1')).split('/').map(Number), size = Math.ceil(SWEEP.length / parts);
  const head = ['設定', '決める期間：的中率', '対数損失', '確かめる期間：的中率', '対数損失', '県をまたぐ試合の対数損失', '地区の偏り', '都道府県の偏り', '掲載する学校'];
  if (part === 1) print(`# 計算の数字を変えたときの比較\n\n決める期間：${show(tune)}　／　確かめる期間：${show(evalp)}\n県をまたぐ試合の対数損失と偏りは、2つの期間を合わせたもの。偏りは、地区なら10、都道府県なら47に近いほど小さい。\n\n| ${head.join(' | ')} |\n|${head.map((_, i) => i ? '--:' : ':--').join('|')}|`);
  for (const [label, numbers] of SWEEP.slice((part - 1) * size, part * size)) {
    const r = run(glicko(data, { numbers })), a = measure(within(r.games, tune.from, tune.to)), b = measure(within(r.games, evalp.from, evalp.to)), all = within(r.games, tune.from), inter = measure(all.filter(g => g.pref !== g.opponentPref));
    print(`| ${[label, pct(a.accuracy), a.loss.toFixed(4), pct(b.accuracy), b.loss.toFixed(4), inter.loss.toFixed(4), spread(biasBy(all, region)).toFixed(1), spread(biasBy(all, same)).toFixed(1), `${count(r.schools.filter(s => s.rating >= data.rcfg.publicMin).length)}校`].join(' | ')} |`);
  }
}

// ---------- 出力 ----------
if (flag('sweep')) sweep();
else {
  const now = run(glicko(data)), runs = flag('compare') ? [run(elo(data)), now] : [now];
  print(`# 予想精度の測定\n\n${count(now.games.length)}試合（${data.builtAt} に集計したデータ）。`);
  checkPublished(now);
  print('的中率＝本命（勝つ確率が高いほうの学校）が勝った割合。ずれ＝実際−予想（＋は控えめ、−は強気すぎ）。±は標本の少ない区分の95%の誤差（pt）。\n');
  for (const p of [tune, evalp]) accuracyTable(runs, p);
  reliabilityTable(runs);
  biasTables(runs);
  if (runs.length > 1) rankingTables(...runs);
}
