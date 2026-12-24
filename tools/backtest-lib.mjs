// 予想精度の測定（backtest.mjs など）で共通に使う部品。
// レーティングの計算は rating-core.js の buildRatings をそのまま使い、ここでは計算し直さない。
// Node.js と、Mac に入っている JavaScript エンジン（jsc）の両方で動くように書いてある。
import '../rating-core.js';

const RC = globalThis.KokoyakyuRatingCore;
const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
const fs = isNode ? await import('node:fs') : null;
export const print = isNode ? line => console.log(line) : globalThis.print;
export const args = isNode ? process.argv.slice(2) : [...globalThis.arguments];
export const readText = path => isNode ? fs.readFileSync(path, 'utf8') : globalThis.readFile(path);
const readJson = path => JSON.parse(readText(path));
export const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
export const flag = name => args.includes(`--${name}`);

// ---------- 比べる設定 ----------
// rating：レーティングの計算（書いていない項目は、いまのサイトの設定のまま）
//   divisor 更新式の We の除数 ／ retention 新チームへの継承率 ／ margin 得点差の使い方（MARGINS） ／ kScale 区分ごとのK値の倍率
// prob：勝つ確率の出し方。'site' ならサイトの winProbability、null なら更新式の We をそのまま使う。
//   組（group）で書くと、大会区分の組ごとに、合う除数を「決める期間」の試合から求める
//   slope 強い学校どうしの割引き（使う除数 ＝ 除数 ＋ slope ×（低いほうの学校のレーティング − 1500）。同じ差でも、両校が強いほど五分に近づく）
//   floor どんなに差があっても残す番狂わせの割合（0.02 なら、確率は2%〜98%になる）
export const QUALIFIERS = ['autumn_qualifier', 'spring_qualifier', 'summer_qualifier'];
export const REGIONALS = ['autumn_regional', 'spring_regional', 'meiji_jingu', 'kokuspo'];
export const KOSHIEN = ['spring_koshien_early', 'spring_koshien_final', 'summer_main_early', 'summer_main_final'];
export const group = (types, slope = 0, floor = 0) => ({ types, slope, floor });
export const PLANS = {
  site: { label: 'いまの式', rating: {}, prob: 'site' },
  // 勝つ確率に更新式の We をそのまま使う（2026年12月までの出し方）
  old: { label: '前の式', rating: {}, prob: null },
  // いまの式と同じ形で、数字だけを「決める期間」で決め直したもの。サイトの数字は「確かめる期間」の試合も使って決めたので、ほかの案と比べるときはこちらを使う
  now: { label: 'いまの式', rating: {}, prob: [...QUALIFIERS.map(t => group([t], 0.8, 0.02)), group(REGIONALS, 0.8), group(KOSHIEN, 0.8)] },
  // レーティングの計算式ごと変える案（採用していない）
  B: { label: 'B案', rating: { divisor: 300, retention: 0.85, margin: 'sqrt' }, prob: [QUALIFIERS, REGIONALS, KOSHIEN].map(types => group(types, 0.2)) },
};
// 得点差に応じたK値の倍率。どれも1点差が1倍で、勝った側は必ず上がる
export const MARGINS = {
  none: null,
  sqrt: d => Math.sqrt(d),
  sqrt10: d => Math.sqrt(Math.min(10, d)),
  log: d => Math.log2(d + 1),
  pow7: d => Math.pow(d, 0.7),
};

// ---------- データ ----------
// dir：backtest.sh が集めたファイルの場所。matches-compact.json・ratings.json は公開中のもの、辞書は Supabase のもの
export function loadData(dir, root) {
  const at = name => readJson(`${dir}/${name}`);
  const compact = at('matches-compact.json'), published = at('ratings.json');
  const sandbox = {};
  new Function('window', readText(`${root}/config.js`))(sandbox);
  const rcfg = RC.ratingConfig(sandbox.APP_CONFIG);
  const pages = name => { const all = []; for (let i = 0; ; i++) { const page = at(`${name}.${i}.json`); all.push(...page); if (!page.length) return all; } };
  const names = RC.buildSchoolNameMap(pages('masters'), pages('variants'));
  return {
    rows: RC.unpackMatches(compact), builtAt: compact.built_at, published, rcfg,
    kSettings: RC.kSettingsFromRows(published.k_settings),
    retention: RC.retentionRateFrom(published.settings?.new_team_retention_rate ?? 0.5),
    resolveTeamIdentity: (name, pref) => RC.resolveTeamIdentity(names, name, pref),
  };
}

// ---------- レーティングの計算（rating-core.js の buildRatings） ----------
export function rate(data, rating = {}) {
  const kFor = type => RC.kForType(type, data.kSettings, data.rcfg.defaultK) * (rating.kScale?.[type] ?? 1);
  const margin = MARGINS[rating.margin ?? 'none'];
  const ctx = {
    initial: data.rcfg.initial, divisor: rating.divisor ?? data.rcfg.divisor, defaultK: data.rcfg.defaultK, publicMin: data.rcfg.publicMin,
    kForType: kFor, retentionRate: rating.retention ?? data.retention, resolveTeamIdentity: data.resolveTeamIdentity,
  };
  // 得点差を使うときは、試合ごとのK値（手動Kと同じ欄）に倍率をかけたものを渡す
  const rows = !margin ? data.rows : data.rows.map(m => ({ ...m, k: RC.inferK(m, ctx) * margin(Math.max(1, Math.abs(Number(m.score_a) - Number(m.score_b)))) }));
  return RC.buildRatings(rows, ctx);
}
// 試合ごとに「勝った側 − 負けた側」の試合直前のレーティング差（diff）と、低いほうの学校のレーティング（low）を取り出す（引き分けは draw）
export function pregame(result) {
  const byMatch = new Map();
  for (const school of result.schools) for (const g of school.games) {
    let game = byMatch.get(g.match);
    if (!game) byMatch.set(g.match, game = { date: g.match.date, type: RC.effectiveTournamentType(g.match), draw: g.result === 'D', diff: 0, low: Infinity, seen: false, match: g.match });
    game.low = Math.min(game.low, g.before);
    if (g.result === 'W') game.diff += g.before;
    else if (g.result === 'L') game.diff -= g.before;
    else { game.diff += game.seen ? -g.before : g.before; game.seen = true; }
  }
  return [...byMatch.values()];
}

// ---------- 勝つ確率 ----------
export const within = (games, from, to) => games.filter(g => g.date >= from && (!to || g.date < to));
// rule：{ divisor, slope, floor }（意味は PLANS の説明のとおり）か、サイトの式を使う { site }。戻り値は diff の側（ふつうは実際に勝った側）が勝つ確率
export const chance = (game, rule) => rule.site
  ? RC.winProbability(game.low + Math.max(0, game.diff), game.low + Math.max(0, -game.diff), game.type, rule.site)
  : rule.floor + (1 - 2 * rule.floor) * RC.expectation(game.diff, 0, rule.divisor + rule.slope * Math.max(0, game.low - 1500));
const clamp = p => Math.min(1 - 1e-9, Math.max(1e-9, p));
const logLoss = (games, rule) => {
  let sum = 0;
  for (const g of games) { const p = clamp(chance(g, rule)); sum -= g.draw ? (Math.log(p) + Math.log(1 - p)) / 2 : Math.log(p); }
  return sum / games.length;
};
// 対数損失が最小になる除数（黄金分割で探す）。差が大きいほど勝つ、という関係が見えないときは上限に近い値になる
export function fitRule(games, { slope = 0, floor = 0 } = {}) {
  const ratio = (Math.sqrt(5) - 1) / 2, loss = divisor => logLoss(games, { divisor, slope, floor });
  let lo = 20, hi = 1500, a = hi - ratio * (hi - lo), b = lo + ratio * (hi - lo), la = loss(a), lb = loss(b);
  while (hi - lo > 0.01) {
    if (la < lb) { hi = b; b = a; lb = la; a = hi - ratio * (hi - lo); la = loss(a); }
    else { lo = a; a = b; la = lb; b = lo + ratio * (hi - lo); lb = loss(b); }
  }
  return { divisor: (lo + hi) / 2, slope, floor };
}
// plan の確率の出し方を、fitGames（決める期間）から決める。戻り値は 大会区分 → rule
export function probabilityRules(plan, fitGames, data) {
  const map = {};
  if (plan.prob === 'site') { for (const type of Object.keys(RC.TOURNAMENT_TYPES)) map[type] = { site: data.rcfg }; return map; }
  for (const type of Object.keys(RC.TOURNAMENT_TYPES)) map[type] = { divisor: plan.rating.divisor ?? data.rcfg.divisor, slope: 0, floor: 0 };
  for (const g of plan.prob || []) { const rule = fitRule(fitGames.filter(x => g.types.includes(x.type)), g); for (const type of g.types) map[type] = rule; }
  return map;
}

// ---------- 指標 ----------
// 的中率：レーティングが上の学校（本命）が勝った割合。引き分けと、試合前のレーティングが同じ試合は除く
// 予想：本命の勝つ確率の平均。ずれ：実際 − 予想（プラスは控えめ、マイナスは強気すぎ）
// 対数損失：確率の当たり具合（小さいほど良い。五分五分と言い続けると0.693）
export function measure(games, rules) {
  let n = 0, hit = 0, predicted = 0, loss = 0;
  for (const g of games) {
    const p = clamp(chance(g, rules[g.type]));
    loss -= g.draw ? (Math.log(p) + Math.log(1 - p)) / 2 : Math.log(p);
    if (g.draw || g.diff === 0) continue;
    n++; predicted += Math.max(p, 1 - p); if (g.diff > 0) hit++;
  }
  const accuracy = hit / n, mean = predicted / n;
  return { games: games.length, decided: n, accuracy, predicted: mean, gap: accuracy - mean, loss: loss / games.length, error: Math.sqrt(accuracy * (1 - accuracy) / n) };
}

// ---------- 表示 ----------
export const pct = (v, digits = 1) => Number.isFinite(v) ? `${(v * 100).toFixed(digits)}%` : '—';
export const points = v => Number.isFinite(v) ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}` : '—';
export const count = v => Number(v).toLocaleString('ja-JP');
export function table(head, rows) {
  print(`| ${head.join(' | ')} |`);
  print(`|${head.map((_, i) => i ? '--:' : ':--').join('|')}|`);
  for (const row of rows) print(`| ${row.join(' | ')} |`);
  print('');
}
