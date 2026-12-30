// 夏の甲子園の予想の計算（summer.mjs と tools/summer-backtest.mjs が使う。公開サイトには載せない）
// 地方大会から甲子園の決勝までを、レーティングだけを使って何千回も最後まで進め、代表になった割合と、勝ち上がった割合を数える
import { seededRandom, seedOf, shiftedPowers, playOut, roundChances, redraws, meetingDepth } from './bracket.mjs';
import { DRAWS, count, roundOf } from './kit.mjs';

// 1つの地方大会で、離しておく強い学校の数（シードの代わり。準々決勝まで当たらない）
const STRONG = 8;
// 甲子園は、代表が決まるたびに、この回数だけ別の組み合わせで進める（地方大会より試合が少なく、すぐ終わるので）
const REPEAT = 8;
// 甲子園の回戦。CUP_ROUNDS[r] に勝つと、[2回戦, 3回戦, 8強, 4強, 決勝, 優勝][r] に進む
export const CUP_ROUNDS = ['1回戦', '2回戦', '3回戦', '準々決勝', '準決勝', '決勝'];
// 第○回。記念大会（第100回など）は、代表の数と地方大会の分け方がいつもと違う
export const edition = year => year - 1918;

// ---------- 大会のいまの状態 ----------
// teams：出る学校の番号。games：登録してある試合 { w, l, round }（古い順。引き分けは除く）。round は「3回戦」「準々決勝」など。strong：離しておく学校の番号
// 戻り値は、bracket.mjs の playOut に渡すもの。負けた学校は入らない。優勝校が決まっていれば { winner }
export function standing(teams, games, strong = []) {
  const numbered = games.map(g => Number(/(\d+)回戦$/.exec(g.round)?.[1] || 0)), last = Math.max(0, ...numbered), named = games.some(g => /準々決勝|準決勝|決勝/.test(g.round));
  // 準々決勝が始まっていれば、その前の回戦の数から、全部の回戦の数が分かる。まだなら、学校の数から決める
  const rounds = named && last ? last + 3 : Math.max(Math.ceil(Math.log2(teams.length)), last + 3);
  const lost = new Set(), next = new Map(), second = new Set(), through = Array(rounds + 1).fill(0); let winner = null, top = 0;
  for (const [k, { w, l, round }] of games.entries()) {
    // その試合が、何番目の回戦か（1から）。回戦が分からない試合は、勝った学校のそれまでの試合の次とみる
    const no = numbered[k] || { 準々決勝: rounds - 2, 準決勝: rounds - 1, 決勝: rounds }[round] || (next.get(w) || 0) + 1;
    lost.add(l); next.set(w, no); second.add(w); if (no > 1) second.add(l); if (round === '決勝') winner = w; top = Math.max(top, no); through[Math.min(no, rounds)]++;
  }
  if (winner !== null) return { winner };
  // 次の試合をしないまま大会が先に進んだ学校は、出ていないか、不戦敗とみて外す。ある回戦を勝ち抜いた学校が出そろったら、その回戦を勝っていない学校はもう残っていない
  // 準々決勝からは、前の回戦が全部終わってから始まる。それより前の回戦は、日程がずれることがあるので、2つ先の回戦が始まってから外す
  const full = Math.max(0, ...through.map((n, no) => no && n >= 2 ** (rounds - no) ? no : 0)), behind = i => { const passed = next.get(i) || 0, need = (passed || 1) + 1; return passed < full || (top >= rounds - 2 ? need < top : need + 2 <= top); };
  const pools = Array.from({ length: rounds }, () => []); for (const i of teams) if (!lost.has(i) && !behind(i)) pools[Math.min(next.get(i) || 0, rounds - 1)].push(i);
  // 2番目の回戦の枠（2の累乗）から、もう埋まった分を引く。まだ戦っていない学校がそれより多い分だけ、最初の回戦が残っている
  const waiting = pools[0].length, first = Math.min(Math.max(waiting - (2 ** (rounds - 1) - second.size), 0), waiting >> 1);
  while (pools.length > 1 && !pools.at(-1).length) pools.pop();
  return { pools, first, strong, apart: strong.length ? Math.max(rounds - 3, 0) : 0, rounds };
}

// ---------- 地方大会から決勝まで ----------
// teams ：学校ごとの { rating, rds, pref, region }
// blocks：地方大会ごとの standing（学校の番号は teams の並び順）
// main  ：甲子園の standing を作る関数。main(代表の番号の並び) を、代表が決まるたびに呼ぶ
// 戻り値：represent[i]（代表になる確率）、passed[r][i]（甲子園の r 番目の回戦を通る確率。最後が優勝）
export function playSummer(teams, blocks, { seed, draws, main = reps => standing(reps, []) }) {
  const n = teams.length, random = seededRandom(seed), { power, next, apply } = shiftedPowers(teams, random), marks = blocks.map(b => { const at = new Uint8Array(n); for (const i of b.strong || []) at[i] = 1; return { ...b, strong: at }; });
  const represent = new Float64Array(n), passed = Array.from({ length: Math.ceil(Math.log2(blocks.length)) }, () => new Float64Array(n)), one = 1 / (2 * draws);
  for (let k = 0; k < draws; k++) {
    next();
    for (const sign of [1, -1]) {
      apply(sign);
      const reps = marks.map(b => b.winner ?? playOut(b, power, random)), cup = main(reps); for (const i of reps) represent[i] += one;
      for (let t = 0; t < REPEAT; t++) playOut(cup, power, random, passed);
    }
  }
  return { represent, passed: passed.map(row => row.map(v => v * one / REPEAT)) };
}

// ---------- どの年の夏を予想するか ----------
// 秋の明治神宮大会が終わったら、次の年の夏。それまでは、いちばん新しい試合のある年の夏
export function targetYear(RC, matches) {
  const last = matches.reduce((d, m) => m.date > d ? m.date : d, '').slice(0, 4);
  return Number(last) + (matches.some(m => m.date.startsWith(last) && RC.effectiveTournamentType(m) === 'meiji_jingu' && roundOf(m) === '決勝') ? 1 : 0);
}

// ---------- 出そうな学校を、地方大会ごとに分ける ----------
// 1つの都道府県から代表が2校出るのは、北海道と東京（記念大会の年は、ほかにもある）。どちらに出るかは、その学校がいちばん新しい夏に出た大会と同じとみる
const TWO = { 北海道: ['北北海道', '南北海道'], 東京: ['東東京', '西東京'] };
// groups：夏の地方大会の試合を、年と大会ごとにまとめたもの（qualifiers.mjs の qualifierGroups）
// 前の年の6月からあとに公式戦に出た学校が、夏の地方大会に出るとみる（合同チームは、組み合わせが毎年変わるので入れない）。その夏の地方大会に出た学校は、そのとおりに分ける
// 戻り値：teams は { s（学校）, cup（大会の番号） }、cups は { name, pref, list（学校の番号）, games }、unplaced は、北・南北海道や東・西東京のどちらに出るか分からない学校
export function summerField({ RC, computed, groups, year, prefs }) {
  const cupsOf = y => groups.get(y) || new Map(), prefOf = ({ list }) => list[0].pref_a, sidesOf = m => [RC.schoolKey(m.team_a, m.pref_a), RC.schoolKey(m.team_b, m.pref_b)], since = `${year - 1}-06-01`;
  const past = [...groups.keys()].filter(y => y < year).sort((a, b) => a - b), names = new Map(prefs.map(pref => [pref, TWO[pref] || [pref]]));
  // その夏の試合が、知らない名前の大会で登録されていれば（記念大会で2つに分かれた県など）、その名前で分ける
  const now = new Map(); for (const [name, g] of cupsOf(year)) now.set(prefOf(g), [...(now.get(prefOf(g)) || []), name]);
  for (const [pref, list] of now) if (!list.every(n => names.get(pref)?.includes(n))) names.set(pref, list);
  // 学校 → いちばん新しい夏に出た大会
  const latest = new Map(), entered = new Map(); for (const y of [...past, year]) for (const [name, g] of cupsOf(y)) for (const m of g.list) for (const key of sidesOf(m)) (y === year ? entered : latest).set(key, name);
  const cups = [...names].flatMap(([pref, list]) => list.map(name => ({ name, pref, list: [], games: [] }))), at = new Map(cups.map((c, i) => [c.name, i])), teams = [], unplaced = [], number = new Map();
  for (const s of computed.schools) {
    const own = entered.get(s.key), options = names.get(s.pref) || []; if (!own && (s.isJoint || !(s.games.at(-1)?.match.date >= since) || !options.length)) continue;
    const name = own || (options.length === 1 ? options[0] : options.find(n => n === latest.get(s.key))), cup = at.get(name); if (cup === undefined) { unplaced.push(s); continue; }
    number.set(s.key, teams.length); cups[cup].list.push(teams.length); teams.push({ s, cup });
  }
  for (const [name, g] of cupsOf(year)) cups[at.get(name)]?.games.push(...g.list.flatMap(m => gameOf(RC, m, number)));
  return { teams, cups: cups.filter(c => c.list.length), unplaced, number };
}
// 試合 → { w, l, round, date }。引き分けは空
function gameOf(RC, m, number) {
  if (m.score_a === m.score_b) return [];
  const [a, b] = [number.get(RC.schoolKey(m.team_a, m.pref_a)), number.get(RC.schoolKey(m.team_b, m.pref_b))]; if (a === undefined || b === undefined) return [];
  return [{ w: m.score_a > m.score_b ? a : b, l: m.score_a > m.score_b ? b : a, round: roundOf(m), date: m.date }];
}

// ---------- 甲子園の組み合わせのファイル（summer.json。書き方は README） ----------
// reps：代表校。その名前だけで書ける。find(名前, 都道府県)：代表校の試合が登録される前でも、「学校名（都道府県）」の形なら見つける
// 組み合わせが空か、ほかの年のものなら null。書き方に誤りがあれば、直すところをすべて書いたエラーにする
const setupError = text => Object.assign(new Error(`summer.json を直してください。\n${text}`), { isSetup: true });
export function readSummer(json, year, reps, find) {
  const isEmpty = v => Array.isArray(v) ? v.every(isEmpty) : !String(v ?? '').trim(), games = (Array.isArray(json?.bracket) ? json.bracket : []).filter(g => !isEmpty(g)), withdrawn = (Array.isArray(json?.withdrawn) ? json.withdrawn : []).filter(v => !isEmpty(v));
  if (json?.year !== year || (!games.length && !withdrawn.length)) return null;
  const problems = [], used = [];
  const school = (text, where) => {
    const t = String(text).trim(), [, name, pref] = t.match(/^(.+?)\s*[（(]\s*([^（）()]+?)\s*[）)]$/) || [null, t, null], hit = reps.filter(s => s.name === name && (!pref || s.pref === pref));
    if (hit.length === 1) return hit[0];
    const s = pref && find(name, pref); if (s) return s;
    problems.push(hit.length ? `${where} の「${t}」は${hit.length}校あります。「学校名（都道府県）」の形で書いてください` : `${where} の「${t}」が、代表校に見つかりません${pref ? '' : '。「学校名（都道府県）」の形で書いてみてください'}`);
    return null;
  };
  const side = x => { if (!Array.isArray(x)) return use(school(x, 'bracket')); if (x.length !== 2 || x.some(Array.isArray)) { problems.push(`bracket の1回戦は、2校を [ ] で囲んで書いてください（${JSON.stringify(x)}）`); return null; } return x.map(t => use(school(t, 'bracket'))); };
  const use = s => { if (s && used.includes(s)) problems.push(`bracket に「${s.name}（${s.pref}）」が2回書かれています`); if (s) used.push(s); return s; };
  let bracket = null;
  if (games.length) {
    if (games.length !== 16 || games.some(g => !Array.isArray(g) || g.length !== 2 || g.some(isEmpty))) problems.push('bracket には、2回戦の16試合を、[片方, もう片方] の形で書いてください');
    else bracket = games.map(g => g.map(side));
  }
  const out = withdrawn.map(t => school(t, 'withdrawn'));
  if (bracket) for (const s of reps) if (!used.includes(s)) problems.push(`bracket に、代表の「${s.name}（${s.pref}）」がありません`);
  if (problems.length) throw setupError(problems.map(p => `・${p}`).join('\n'));
  return { bracket, withdrawn: out, schools: bracket ? used : null };
}

// ---------- 予想 ----------
// 戻り値の stage：before（地方大会の前）・qualifiers（地方大会の途中）・cup（代表が決まってから）・over（決勝が終わった）
//   represent[i]：代表になる確率。reach[r][i]：甲子園の r 番目の回戦（CUP_ROUNDS）を通る確率。i は teams の番号
//   won[i]・lost[i]：甲子園で、結果の決まっている回戦（won は通ったいちばん後の回戦、lost は敗れた回戦。どちらも、なければ -1）
// prefs：都道府県の並び（大会も、この順に並べる）
export function summerForecast({ RC, rcfg, computed, groups, year, prefs, json = null, draws = DRAWS }) {
  const field = summerField({ RC, computed, groups, year, prefs }), { teams, cups, number } = field, warnings = [];
  // rating-core.js は、夏のいちばん新しい試合のあとに、新チームに代わる分の誤差を足している（applySummerTransitionAfterMatch）。勝ち残っている学校には、まだ早いので、その分を戻す
  const rdsOf = ({ rds, games }) => { const g = games.at(-1), extra = g.match.date.startsWith(`${year}-`) ? g.postNewTeamTransitions * rcfg.newTeamRd ** 2 : 0; return extra ? [Math.sqrt(Math.max(rds[0] ** 2 - extra, 0)), ...rds.slice(1)] : rds; };
  const numbers = i => { const { s } = teams[i]; return { rating: s.rating, rds: rdsOf(s), pref: s.pref, region: s.level.region }; };
  for (const c of cups) c.now = standing(c.list, c.games, [...c.list].sort((a, b) => teams[b].s.rating - teams[a].s.rating).slice(0, STRONG));
  // 甲子園の試合。甲子園に出た学校は、地方大会の決勝が登録されていなくても、代表とみる
  const cupGames = computed.matches.filter(m => m.date.startsWith(`${year}-`) && /^summer_main_/.test(RC.effectiveTournamentType(m) || '')).flatMap(m => gameOf(RC, m, number)); for (const { w, l } of cupGames) for (const i of [w, l]) cups[teams[i].cup].now = { winner: i };
  const setup = readSummer(json, year, cups.flatMap(c => c.now.winner === undefined ? [] : [teams[c.now.winner].s]), (name, pref) => computed.map.get(RC.schoolKey(name, pref)) || null);
  if (setup?.bracket) for (const s of setup.schools) { const i = number.get(s.key); if (i === undefined) throw setupError(`・bracket の「${s.name}（${s.pref}）」は、${year - 1}年6月からあとの試合の記録がありません。学校名を確かめてください`); cups[teams[i].cup].now = { winner: i }; }
  const reps = cups.map(c => c.now.winner), decided = count(reps, i => i !== undefined), started = cups.some(c => c.games.length), won = teams.map(() => -1), lost = teams.map(() => -1), gone = new Set((setup?.withdrawn || []).map(s => number.get(s.key)));
  for (const { w, l, round } of cupGames) { const r = CUP_ROUNDS.indexOf(round); if (r < 0) continue; won[w] = Math.max(won[w], r); won[l] = Math.max(won[l], r - 1); lost[l] = r; }
  const base = { ...field, year, warnings, decided, reps, won, lost, gone, cupGames, setup, draws, isDrawn: Boolean(setup?.bracket) }, seed = seedOf(`${year}-summer-koshien`);
  if (decided < cups.length) {
    const { represent, passed } = playSummer(teams.map((_, i) => numbers(i)), cups.map(c => c.now), { seed, draws });
    return { ...base, stage: started ? 'qualifiers' : 'before', represent, reach: passed };
  }
  // 代表が出そろってから。ここからは、代表校だけで計算する
  const small = new Map(reps.map((i, k) => [i, k])), list = reps.map(numbers), games = cupGames.map(g => ({ ...g, w: small.get(g.w), l: small.get(g.l) })), out = new Set([...gone].map(i => small.get(i))), wide = rows => rows.map(row => { const all = new Float64Array(teams.length); reps.forEach((i, k) => { all[i] = row[k]; }); return all; });
  const represent = new Float64Array(teams.length); for (const i of reps) represent[i] = 1;
  const stage = won.includes(5) ? 'over' : 'cup';
  if (!setup?.bracket) {
    const cup = standing(list.map((_, k) => k), games); if (cup.pools) cup.pools = cup.pools.map(p => p.filter(k => !out.has(k)));
    const reach = cup.winner !== undefined ? CUP_ROUNDS.map(() => new Float64Array(list.length)) : playSummer(list, list.map((_, k) => ({ winner: k })), { seed, draws, main: () => cup }).passed;
    return { ...base, stage, represent, reach: wide(reach) };
  }
  // 組み合わせが決まっているとき。3回戦までは書いてあるとおり、準々決勝と準決勝は、ありえる組み合わせを平均する。終わった試合と合わないものは除く
  const at = s => small.get(number.get(s.key)), blocks = setup.bracket.map(g => g.map(x => Array.isArray(x) ? x.map(at) : at(x))).reduce((all, g, k) => (k % 2 ? all.at(-1).push(g) : all.push([g]), all), []);
  const fits = tree => games.every(g => { const r = CUP_ROUNDS.indexOf(g.round); return r < 3 || r > 4 || meetingDepth(tree, g.w, g.l) === 5 - r; });
  const trees = [[blocks.slice(0, 4), blocks.slice(4)], [blocks]].map(days => redraws(days).filter(fits)).find(x => x.length) || redraws([blocks.slice(0, 4), blocks.slice(4)]);
  const n = list.length, done = new Map(games.map(g => [g.w * n + g.l, 1])); for (const g of games) done.set(g.l * n + g.w, 0);
  const rows = roundChances(list, k => trees[k % trees.length], { seed, draws, decided: (i, j) => done.get(i * n + j) ?? (out.has(i) !== out.has(j) ? Number(out.has(j)) : null) });
  // 登録済みの試合のとおりに勝ち上がらない（並びの書きまちがいか、出場辞退の書き忘れ）
  for (const g of games) { const row = rows[5 - CUP_ROUNDS.indexOf(g.round)]; if (row && (row[g.l] > 1e-9 || row[g.w] < 1 - 1e-9)) warnings.push(`登録済みの「${g.round} ${teams[reps[g.w]].s.name}が${teams[reps[g.l]].s.name}に勝ち」が、bracket と合いません。並び順と、出場を辞退した学校（withdrawn）を確かめてください`); }
  // rows[深さ] は決勝から。1回戦のない学校は、2回戦から
  return { ...base, stage, represent, reach: wide(CUP_ROUNDS.map((_, r) => rows[5 - r] || new Float64Array(n))) };
}
