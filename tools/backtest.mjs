// 過去の試合を、それぞれの試合直前のレーティングで予想し直し、的中率と「予想と実際のずれ」を測る。
//
//   sh tools/backtest.sh             … サイトで使っている勝つ確率の式を、大会の種類ごとに測る
//   sh tools/backtest.sh --compare   … 前の式・いまの式・B案（レーティングの計算式ごと変える案）を並べる
//   sh tools/backtest.sh --sweep     … K値・継承率・得点差の使い方を1つずつ変えて比べる
//
// 期間を変えるとき（試合が増えたあとに測り直すときなど）
//   --tune 2021-07-01:2024-07-01     … 確率の数字を決める期間（終わりの日は含まない）
//   --eval 2024-07-01:               … 確かめる期間（終わりを空けると最新まで）
//
// 結果は Markdown の表で出る。ファイルに残すときは「> 結果.md」を付ける。サイトや Supabase には何も書き込まない。
import { loadData, rate, pregame, within, chance, measure, probabilityRules, fitRule, group, table, print, pct, points, count, option, flag, PLANS, QUALIFIERS, REGIONALS, KOSHIEN } from './backtest-lib.mjs';

const RC = globalThis.KokoyakyuRatingCore;
const data = loadData(option('data'), option('root'));
const period = (name, fallback) => { const [from, to] = String(option(name, fallback)).split(':'); return { from, to: to || null }; };
const tune = period('tune', '2021-07-01:2024-07-01'), evalp = period('eval', '2024-07-01:');
if (!tune.to || tune.to > evalp.from) throw new Error('決める期間（--tune）は、確かめる期間（--eval）より前に終わるようにしてください');
const show = p => `${p.from}〜${p.to ? `${p.to}の前日` : '最新'}`;

const CLASSES = [
  ['すべて', null],
  ['都道府県大会', QUALIFIERS], ['　秋の予選', ['autumn_qualifier']], ['　春の予選', ['spring_qualifier']], ['　夏の予選', ['summer_qualifier']],
  ['地区大会', ['autumn_regional', 'spring_regional']], ['明治神宮大会', ['meiji_jingu']], ['国民スポーツ大会', ['kokuspo']],
  ['甲子園', KOSHIEN], ['　センバツ', KOSHIEN.slice(0, 2)], ['　夏の甲子園', KOSHIEN.slice(2)],
];
const pick = (games, types) => types ? games.filter(g => types.includes(g.type)) : games;

// ---------- 計算 ----------
const runs = new Map(); // 同じレーティングの計算は1回だけにする
function run(plan) {
  const key = JSON.stringify(plan.rating);
  if (!runs.has(key)) { const result = rate(data, plan.rating); runs.set(key, { result, games: pregame(result) }); }
  const { result, games } = runs.get(key);
  return { plan, result, games, rules: probabilityRules(plan, within(games, tune.from, tune.to), data) };
}

// 計算が公開中のレーティングと一致するか（一致しなければ、下の数字はいまのサイトの成績ではない）
function checkPublished(result) {
  const { columns, rows } = data.published, at = name => columns.indexOf(name);
  const byKey = new Map(result.schools.map(s => [s.key, s.rating]));
  const same = rows.filter(r => Math.abs((byKey.get(RC.schoolKey(String(r[at('school_name')]).trim(), RC.canonicalPref(r[at('prefecture')]))) ?? NaN) - r[at('rating')]) < 1e-3).length;
  print(`公開中のレーティングとの照合：${count(rows.length)}校中 ${count(same)}校が一致${same === rows.length ? '' : '（※一致しない学校があります。サイトを作り直したあとに測り直してください）'}`);
}

function accuracyTable(title, run_, games) {
  print(`### ${title}\n`);
  table(['大会の種類', '試合', '的中率', '予想の平均', 'ずれ（pt）', '対数損失'], CLASSES.map(([label, types]) => {
    const m = measure(pick(games, types), run_.rules);
    return [label, count(m.games), `${pct(m.accuracy)}${m.decided < 1000 ? ` ±${(m.error * 196).toFixed(0)}` : ''}`, pct(m.predicted), points(m.gap), Number.isFinite(m.loss) ? m.loss.toFixed(4) : '—'];
  }));
}

// 「60%」と言った試合で、本当に60%勝っているか
function reliabilityTable(list, games) {
  const bins = [[.5, .55], [.55, .6], [.6, .7], [.7, .8], [.8, .9], [.9, .95], [.95, 1.01]];
  print('### 予想した確率ごとの、実際に勝った割合\n');
  table(['本命の予想', ...list.flatMap(r => [`${r.plan.label}：実際`, '試合'])], bins.map(([lo, hi]) => [`${Math.round(lo * 100)}〜${Math.min(100, Math.round(hi * 100))}%`, ...list.flatMap(r => {
    const inBin = games(r).filter(g => { if (g.draw || g.diff === 0) return false; const c = chance(g, r.rules[g.type]), p = Math.max(c, 1 - c); return p >= lo && p < hi; });
    return [inBin.length ? pct(inBin.filter(g => g.diff > 0).length / inBin.length, 0) : '—', count(inBin.length)];
  })]));
}

// ---------- 出力 ----------
// --sweep は backtest.sh が3つに分けて同時に走らせる（--part 1/3 など）。見出しは最初の1つだけが出す
const [part, parts] = String(option('part', '1/1')).split('/').map(Number);
const now = flag('sweep') && part > 1 ? null : run(PLANS.site);
if (now) {
  print(`# 予想精度の測定\n\n${count(now.games.length)}試合（${data.builtAt} に集計したデータ）。`);
  checkPublished(now.result);
  print('的中率＝レーティングが上の学校（本命）が勝った割合。ずれ＝実際−予想（＋は控えめ、−は強気すぎ）。±は標本の少ない区分の95%の誤差（pt）。\n');
}

if (flag('compare')) {
  const list = [run(PLANS.old), run(PLANS.now), run(PLANS.B)];
  const evalGames = r => within(r.games, evalp.from, evalp.to);
  print(`確率の数字を決める期間：${show(tune)}　／　確かめる期間：${show(evalp)}\n「いまの式」も、サイトの数字ではなく、決める期間だけで決め直した数字で比べている。\n`);
  // 「強い学校どうし」は、いまのレーティングで両校とも1550以上の試合（どの案でも同じ試合を比べる）
  const strong = new Set(now.games.filter(g => g.low >= 1550).map(g => g.match.created_at));
  const classes = CLASSES.flatMap(([label, types]) => [[label, types, null], ...(types === QUALIFIERS ? [['　強い学校どうし（両校1550以上）', types, strong]] : [])]);
  print('## 確かめる期間の成績\n');
  table(['大会の種類', '試合', ...list.map(r => `${r.plan.label}：的中率`), ...list.map(r => `${r.plan.label}：ずれ`), ...list.map(r => `${r.plan.label}：対数損失`)], classes.map(([label, types, only]) => {
    const m = list.map(r => measure(pick(evalGames(r), types).filter(g => !only || only.has(g.match.created_at)), r.rules));
    return [label, count(m[0].games), ...m.map(x => `${pct(x.accuracy)}${x.decided < 1000 ? ` ±${(x.error * 196).toFixed(0)}` : ''}`), ...m.map(x => points(x.gap)), ...m.map(x => x.loss.toFixed(4))];
  }));
  reliabilityTable(list, evalGames);

  print('## ランキングへの影響\n');
  const isPage = s => s.rating >= data.rcfg.publicMin && !s.isJoint;
  table(['', ...list.map(r => r.plan.label)], [
    ['ランキングの掲載（1500以上）', ...list.map(r => `${count(r.result.publicSchools.length)}校`)],
    ['学校ページ（合同チームを除く）', ...list.map(r => `${count(r.result.schools.filter(isPage).length)}校`)],
    ['1位のレーティング', ...list.map(r => r.result.schools[0].rating.toFixed(0))],
    ['20位のレーティング', ...list.map(r => r.result.schools[19].rating.toFixed(0))],
  ]);
  const B = list[2], rankNow = new Map(now.result.publicSchools.map(s => [s.key, s])), rankB = new Map(B.result.publicSchools.map(s => [s.key, s]));
  const gone = now.result.publicSchools.filter(s => !rankB.has(s.key)).length, added = B.result.publicSchools.filter(s => !rankNow.has(s.key)).length;
  print(`B案では ${count(added)}校が新しく載り、${count(gone)}校が載らなくなる。\n`);
  print('### 全国上位20校（いまの式とB案）\n');
  const keys = [...new Set([...now.result.publicSchools.slice(0, 20), ...B.result.publicSchools.slice(0, 20)].map(s => s.key))];
  table(['学校', 'いま', 'B案', '順位の動き', 'レーティング（いま→B案）'], keys.map(k => [rankNow.get(k), rankB.get(k)]).sort((x, y) => (x[0]?.publicRank ?? 1e9) - (y[0]?.publicRank ?? 1e9)).map(([a, b]) => {
    const s = a || b, move = a && b ? a.publicRank - b.publicRank : 0;
    return [`${s.name}（${s.pref}）`, a ? `${a.publicRank}位` : '圏外', b ? `${b.publicRank}位` : '圏外', move > 0 ? `↑${move}` : move < 0 ? `↓${-move}` : '→', `${a ? a.rating.toFixed(0) : '—'} → ${b ? b.rating.toFixed(0) : '—'}`];
  }));

  print(`## 数字を決め直すときの値（確かめる期間も含めた、${tune.from} 以降の全試合で決めたもの）\n`);
  table(['案', '区分', 'サイトの除数', '決め直した除数', '割引き', '確率の範囲', '試合'], list.slice(1).flatMap(r => r.plan.prob.map(g => {
    const games = within(r.games, tune.from).filter(x => g.types.includes(x.type)), rule = fitRule(games, g);
    return [r.plan.label, g.types.map(t => RC.TOURNAMENT_TYPES[t].label).join('・'), r.plan === PLANS.now ? RC.WIN_DIVISORS[g.types[0]] : '—', rule.divisor.toFixed(0), rule.slope.toFixed(1), `${pct(rule.floor, 0)}〜${pct(1 - rule.floor, 0)}`, count(games.length)];
  })));
} else if (flag('sweep')) {
  // 1つずつ変えて比べる。確率の数字は、どの設定も同じ3区分で「決める期間」に合わせる
  const three = [QUALIFIERS, REGIONALS, KOSHIEN].map(types => group(types)), S = (label, rating) => ({ label, rating, prob: three });
  const scale = (types, v) => Object.fromEntries(types.map(t => [t, v]));
  const groups = [
    ['K値（更新式の除数を下げる＝K値を上げるのと同じ働き）', [S('いまのまま', {}), S('2倍', { divisor: 300 }), S('4倍', { divisor: 150 })]],
    ['大会ごとのK値の比率', [S('地区・全国も予選と同じK値', { kScale: { ...scale(['autumn_regional', 'spring_regional', 'kokuspo'], 25 / 35), ...scale(['meiji_jingu', 'spring_koshien_early', 'summer_main_early'], .5), ...scale(['spring_koshien_final', 'summer_main_final'], 25 / 60) } }), S('全国だけ2倍', { kScale: scale(['meiji_jingu', ...KOSHIEN], 2) }), S('秋だけ1.4倍', { kScale: scale(['autumn_qualifier'], 1.4) })]],
    ['継承率', [S('70%', { retention: .7 }), S('85%', { retention: .85 }), S('100%', { retention: 1 })]],
    ['得点差（継承率はいまのまま）', [S('√得点差', { margin: 'sqrt' }), S('得点差の0.7乗', { margin: 'pow7' }), S('対数', { margin: 'log' })]],
    ['組み合わせ', [S('継承率85%＋√得点差', { retention: .85, margin: 'sqrt' }), S('継承率85%＋√得点差＋除数300（B案）', PLANS.B.rating), S('継承率100%＋得点差の0.7乗＋除数350', { retention: 1, margin: 'pow7', divisor: 350 })]],
  ];
  if (now) print(`確率の数字を決める期間：${show(tune)}　／　確かめる期間：${show(evalp)}\n`);
  for (const [title, plans] of groups.filter((_, i) => Math.floor(i * parts / groups.length) === part - 1)) {
    print(`### ${title}\n`);
    table(['設定', '決める期間：的中率', '対数損失', '確かめる期間：的中率', 'ずれ', '対数損失', '甲子園の的中率', '1500以上'], plans.map(plan => {
      const r = run(plan), a = measure(within(r.games, tune.from, tune.to), r.rules), ev = within(r.games, evalp.from, evalp.to), b = measure(ev, r.rules), k = measure(pick(ev, KOSHIEN), r.rules);
      runs.delete(JSON.stringify(plan.rating)); // 1設定ごとに捨てる（全部残すとメモリを使いすぎる）
      return [plan.label, pct(a.accuracy), a.loss.toFixed(4), pct(b.accuracy), points(b.gap), b.loss.toFixed(4), pct(k.accuracy), `${count(r.result.publicSchools.length)}校`];
    }));
  }
} else {
  for (const p of [{ from: tune.from, to: null }, evalp]) accuracyTable(`いまの式：${show(p)}`, now, within(now.games, p.from, p.to));
  reliabilityTable([now], r => within(r.games, tune.from));
}
