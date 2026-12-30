// 予想精度の測定（backtest.mjs など）で共通に使う部品。
// いまの方式の計算は rating-core.js の buildRatings をそのまま使い、ここでは計算し直さない。前の方式（Elo）は、比べるためにここにだけ残してある。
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

export const QUALIFIERS = ['autumn_qualifier', 'spring_qualifier', 'summer_qualifier'];
export const KOSHIEN = ['spring_koshien_early', 'spring_koshien_final', 'summer_main_early', 'summer_main_final'];

// ---------- データ ----------
// dir：backtest.sh が集めたファイルの場所。matches-compact.json・ratings.json は公開中のもの、辞書は Supabase のもの
export function loadData(dir, root) {
  const at = name => readJson(`${dir}/${name}`);
  const compact = at('matches-compact.json'), published = RC.unpackRatings(at('ratings.json'));
  const sandbox = {};
  new Function('window', readText(`${root}/config.js`))(sandbox);
  const pages = name => { const all = []; for (let i = 0; ; i++) { const page = at(`${name}.${i}.json`); all.push(...page); if (!page.length) return all; } };
  const names = RC.buildSchoolNameMap(pages('masters'), pages('variants'));
  return {
    rows: RC.unpackMatches(compact), builtAt: compact.built_at, published, rcfg: RC.ratingConfig(sandbox.APP_CONFIG),
    resolveTeamIdentity: (name, pref) => RC.resolveTeamIdentity(names, name, pref),
  };
}

// ---------- 比べる計算方法 ----------
// どちらも戻り値は { label, schools, chance }。schools はレーティングの高い順、chance(a, b, type) は、計算の終わった時点で学校キー a が b に勝つ確率
// rows を渡すと、その試合だけで計算する（大会の直前の値を出すときなど）

// いまの方式（Glicko）。numbers は変えて試す数字（rating-core.js の RATING_NUMBERS と同じ名前。書いていないものは、いまのサイトのまま）
export function glicko(data, { numbers = {}, rows = data.rows } = {}) {
  const { schools, map } = RC.buildRatings(rows, { ...data.rcfg, ...numbers, resolveTeamIdentity: data.resolveTeamIdentity });
  return { label: 'いまの方式', schools, chance: (a, b) => RC.matchOutlook(map.get(a), map.get(b)).chance };
}

// 前の方式（2026年12月までの Elo）。全校1500から始め、K値は大会ごと、新チームになるたびに1500へ半分近づける
const ELO_K = { autumn_qualifier: 25, spring_qualifier: 25, summer_qualifier: 25, autumn_regional: 35, spring_regional: 35, kokuspo: 35, meiji_jingu: 50, spring_koshien_early: 50, summer_main_early: 50, spring_koshien_final: 60, summer_main_final: 60 };
const ELO_WIN = { autumn_qualifier: 54, spring_qualifier: 65, summer_qualifier: 73, autumn_regional: 79, spring_regional: 79, kokuspo: 79, meiji_jingu: 79, spring_koshien_early: 121, summer_main_early: 121, spring_koshien_final: 121, summer_main_final: 121 };
const eloExpect = (diff, divisor) => 1 / (1 + 10 ** (-diff / divisor));
// 前の方式の「勝つ確率」。レーティングの更新に使う見込み（除数600）とは別の式だった
function eloChance(a, b, type) {
  const floor = QUALIFIERS.includes(type) ? 0.02 : 0;
  return floor + (1 - 2 * floor) * eloExpect(a - b, (ELO_WIN[type] ?? 79) + 0.8 * Math.max(0, Math.min(a, b) - 1500));
}
export function elo(data, { rows = data.rows } = {}) {
  const map = new Map(), lastSummer = new Map();
  const list = rows.map(m => RC.normalizeMatch(m, data.resolveTeamIdentity)).sort(RC.compareMatches).map((m, i) => {
    const keys = [RC.schoolKey(m.team_a, m.pref_a), RC.schoolKey(m.team_b, m.pref_b)], type = RC.effectiveTournamentType(m), year = Number(m.date.slice(0, 4));
    if (RC.isSummerType(type)) for (const key of keys) lastSummer.set(`${key}|${year}`, i);
    return { m, keys, type, year };
  });
  const schoolOf = (key, name, pref, isJoint) => { if (!map.has(key)) map.set(key, { key, name, pref, isJoint, rating: 1500, team: null, games: [] }); return map.get(key); };
  const renew = (s, year) => { if (s.team !== null && year > s.team) s.rating = 1500 + (s.rating - 1500) * 0.5 ** (year - s.team); s.team = Math.max(year, s.team ?? year); };
  list.forEach(({ m, keys, type, year }, i) => {
    const a = schoolOf(keys[0], m.team_a, m.pref_a, m.joint_a), b = schoolOf(keys[1], m.team_b, m.pref_b, m.joint_b);
    if (type && type !== 'kokuspo') for (const s of [a, b]) renew(s, RC.isAutumnType(type) ? year : year - 1);
    const ra = a.rating, rb = b.rating, score = m.score_a > m.score_b ? 1 : m.score_a < m.score_b ? 0 : 0.5, delta = (m.k > 0 ? m.k : ELO_K[type] ?? 25) * (score - eloExpect(ra - rb, 600));
    for (const [s, o, before, opponentBefore, r] of [[a, b, ra, rb, score], [b, a, rb, ra, 1 - score]]) {
      s.games.push({ match: m, result: r === 1 ? 'W' : r === 0 ? 'L' : 'D', opponentKey: o.key, opponentPref: o.pref, before, opponentBefore, chance: eloChance(before, opponentBefore, type) });
    }
    a.rating += delta; b.rating -= delta;
    if (RC.isSummerType(type)) for (const s of [a, b]) if (lastSummer.get(`${s.key}|${year}`) === i) { s.team ??= year - 1; renew(s, year); }
  });
  return { label: '前の方式', schools: [...map.values()].sort((x, y) => y.rating - x.rating), chance: (a, b, type) => eloChance(map.get(a).rating, map.get(b).rating, type) };
}

// 試合ごとの予想と結果を、片方の学校（どちらでもよい）から見た形で1つずつ取り出す
//   p：試合前に付けていた勝つ確率 ／ score：結果（勝ち1・引き分け0.5・負け0） ／ more：新チームになってからその試合までに戦った試合数の、相手との差
export function pregame(result) {
  const byMatch = new Map();
  for (const s of result.schools) {
    const played = new Map();
    for (const g of s.games) {
      const type = RC.effectiveTournamentType(g.match), team = Number(g.match.date.slice(0, 4)) - (RC.isAutumnType(type) ? 0 : 1), n = played.get(team) || 0, game = byMatch.get(g.match);
      played.set(team, n + 1);
      if (game) game.more -= n;
      else byMatch.set(g.match, { date: g.match.date, type, pref: s.pref, opponentPref: g.opponentPref, p: g.chance, score: g.result === 'W' ? 1 : g.result === 'L' ? 0 : 0.5, more: n });
    }
  }
  return [...byMatch.values()];
}
export const within = (games, from, to) => games.filter(g => g.date >= from && (!to || g.date < to));

// ---------- 指標 ----------
const clamp = p => Math.min(1 - 1e-9, Math.max(1e-9, p));
const lossOf = g => -(g.score * Math.log(clamp(g.p)) + (1 - g.score) * Math.log(clamp(1 - g.p)));
// 的中率：本命（勝つ確率が5割を超えていた学校）が勝った割合。引き分けと、ちょうど五分の試合は除く
// 予想：本命の勝つ確率の平均。ずれ：実際 − 予想（プラスは控えめ、マイナスは強気すぎ）
// 対数損失：確率の当たり具合（小さいほど良い。五分五分と言い続けると0.693）
export function measure(games) {
  let n = 0, hit = 0, predicted = 0, loss = 0;
  for (const g of games) {
    loss += lossOf(g);
    if (g.score === 0.5 || g.p === 0.5) continue;
    n++; predicted += Math.max(g.p, 1 - g.p); if ((g.p > 0.5) === (g.score === 1)) hit++;
  }
  const accuracy = hit / n, mean = predicted / n;
  return { games: games.length, decided: n, accuracy, predicted: mean, gap: accuracy - mean, loss: loss / games.length, error: Math.sqrt(accuracy * (1 - accuracy) / n) };
}
// 偏り：[勝つ確率, 結果] の並びの、実際 − 予想（プラスは低く見すぎ、マイナスは高く見すぎ）。error は95%の誤差、z は標準誤差の何倍ずれているか
export function bias(list) {
  let sum = 0, variance = 0;
  for (const [p, score] of list) { sum += score - p; variance += p * (1 - p); }
  return { games: list.length, gap: sum / list.length, error: 1.96 * Math.sqrt(variance) / list.length, z: sum / Math.sqrt(variance) };
}
// 学校の集まり（地区・都道府県）ごとの偏り。nameOf(都道府県) が違う学校どうしの試合だけを、両校の側から数える
export function biasBy(games, nameOf) {
  const lists = new Map(), add = (name, p, score) => { if (!lists.has(name)) lists.set(name, []); lists.get(name).push([p, score]); };
  for (const g of games) {
    const a = nameOf(g.pref), b = nameOf(g.opponentPref); if (a === b) continue;
    add(a, g.p, g.score); add(b, 1 - g.p, 1 - g.score);
  }
  return new Map([...lists].map(([name, list]) => [name, bias(list)]));
}
// 偏り全体の大きさ（z の2乗の和）。偏りが無ければ、集まりの数と同じくらいになる
export const spread = map => [...map.values()].reduce((sum, b) => sum + b.z ** 2, 0);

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
