// 勝ち上がる確率の計算と、トーナメント表の形（大会の振り返り・地方大会・センバツと夏の甲子園の予想のページが使う。公開サイトには載せない）
// 学校は番号（0から）で表す。組み合わせは「木」で表し、木は、学校の番号か [片方の山, もう片方の山]

const Q = Math.LN10 / 400;

// ---------- 組み合わせの木 ----------
// 組み合わせ表の並び（隣どうしが1回戦、その勝者どうしが2回戦…）を木にする
export const treeOf = order => order.length === 1 ? order[0] : [treeOf(order.slice(0, order.length / 2)), treeOf(order.slice(order.length / 2))];
const leavesOf = node => Array.isArray(node) ? node.flatMap(leavesOf) : [node];

// 試合の結果から木を作る。games：{ w, l, top }（勝った学校、敗れた学校、表で上に置く学校）を古い順に並べたもの。引き分けた試合は除いておく
// 木の枝には、その試合を game として付ける。早く始まった山を上に置く
// 1つの木にまとまらなければ null（試合の記録が足りないときや、記録に残らない不戦勝があるとき）
export function treeFromResults(games, size) {
  const now = new Map(), lost = new Set(); let root = null;
  for (const [no, game] of games.entries()) {
    const { w, l, top } = game; if (lost.has(w) || lost.has(l)) return null;
    const node = [w, l].map(i => now.get(i) ?? i), start = x => Array.isArray(x) ? x.first : no;
    if (start(node[0]) - start(node[1]) > 0 || (start(node[0]) === start(node[1]) && top === l)) node.reverse();
    root = Object.assign(node, { game, first: Math.min(...node.map(start)) });
    lost.add(l); now.set(w, root);
  }
  return root && games.length === size - 1 && leavesOf(root).length === size ? root : null;
}

// いちばん早く出てくる学校と、いちばん遅く出てくる学校の、出てくる回戦の差。シードが1回戦だけにある大会なら1まで。2つ以上なら、途中の試合の記録が抜けている
export function entryGap(tree) {
  const depths = []; (function walk(node, depth) { if (Array.isArray(node)) node.forEach(x => walk(x, depth + 1)); else depths.push(depth); })(tree, 0);
  return Math.max(...depths) - Math.min(...depths);
}

// 夏の甲子園は、開幕前の抽選で決まるのは3回戦まで。準々決勝と準決勝の相手は、勝ち残った学校がその場の抽選で決める
// 準々決勝は、同じ日に3回戦を戦った学校どうしになる（2018〜2026年の32試合すべて）。ありえる組み合わせ（ふつうは27通り）を、すべて木にして返す
// dayOf(試合)：その試合の日
export function treesBeforeRedraw(tree, dayOf) {
  const blocks = tree.flatMap(half => half.flatMap(quarter => quarter)); if (blocks.length !== 8 || !blocks.every(Array.isArray)) return [tree];
  const days = new Map(); for (const b of blocks) { const d = dayOf(b.game); if (!days.has(d)) days.set(d, []); days.get(d).push(b); }
  const groups = [...days.values()]; return redraws(groups.every(g => g.length % 2 === 0) ? groups : [blocks]);
}
// 3回戦の8つの山を、同じ日のものどうしにまとめた groups から、準々決勝と準決勝のありえる組み合わせを、すべて木にして返す
export const redraws = groups => groups.map(pairings).reduce((all, options) => all.flatMap(x => options.map(y => [...x, ...y]))).flatMap(pairings);
// 2校が当たるのは、決勝からいくつ前の試合か（決勝が0、準決勝が1）
export function meetingDepth(tree, i, j, depth = 0) { const at = tree.map(x => leavesOf(x)), a = at.findIndex(x => x.includes(i)), b = at.findIndex(x => x.includes(j)); return a !== b ? depth : meetingDepth(tree[a], i, j, depth + 1); }
// 偶数個のものを2つずつ組にする、すべての組み方
const pairings = list => list.length ? list.slice(1).flatMap((x, i) => pairings(list.filter((_, j) => j && j !== i + 1)).map(rest => [[list[0], x], ...rest])) : [[]];

// ---------- 乱数 ----------
// 毎回同じ順に出る乱数（同じレーティングなら、ページを作り直しても確率が変わらないように）
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// 平均0・標準偏差1の正規分布に従う乱数
function normalRandom(random) {
  let spare = null;
  return () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let x, y, r; do { x = 2 * random() - 1; y = 2 * random() - 1; r = x * x + y * y; } while (!r || r >= 1);
    const f = Math.sqrt(-2 * Math.log(r) / r); spare = y * f; return x * f;
  };
}
// 大会の名前などの文字から、乱数の始まりの数を決める
export const seedOf = text => [...String(text)].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);

// ---------- 勝ち上がる確率 ----------
// レーティングには誤差があり、本当の力は、もう少し上かもしれないし、下かもしれない。そのずれを RD（誤差の目安）に合わせて乱数で決める
//   teams：学校ごとの { rating, rds, pref, region }。rds は [学校の力, 都道府県の水準, 地区の水準] の RD（rating-core.js の matchOutlook に渡すものと同じ）
// next() で新しいずれを決め、apply(1) か apply(-1) で、そのずれを足した力と、逆向きに足した力を power に入れる（i が j に勝つ確率は power[i] / (power[i] + power[j])）
export function shiftedPowers(teams, random) {
  const n = teams.length, normal = normalRandom(random), number = keys => { const list = [...new Set(keys)], no = new Map(list.map((k, i) => [k, i])); return [list.length, keys.map(k => no.get(k))]; };
  const [prefs, prefOf] = number(teams.map(t => t.pref)), [regions, regionOf] = number(teams.map(t => t.region)), middle = teams.reduce((s, t) => s + t.rating, 0) / n;
  const shift = new Float64Array(n), power = new Float64Array(n);
  return {
    power,
    next() { const prefShift = Array.from({ length: prefs }, normal), regionShift = Array.from({ length: regions }, normal); teams.forEach((t, i) => { shift[i] = t.rds[0] * normal() + t.rds[1] * prefShift[prefOf[i]] + t.rds[2] * regionShift[regionOf[i]]; }); },
    apply(sign) { for (let i = 0; i < n; i++) power[i] = Math.exp(Q * (teams[i].rating - middle + sign * shift[i])); },
  };
}

// 組み合わせが決まっているとき：ずれを決めては、その力のとおりに勝ち上がる確率を計算する。これを何度も繰り返して平均する
// 1試合ごとの確率を掛け合わせるだけだと、本命に高く出すぎる。ある学校が思ったより弱ければ、どの試合でも負けやすく、試合ごとに別々の話ではないため
//   teams  ：shiftedPowers と同じ
//   treeAt ：k 回目の計算に使う木を返す関数
//   draws  ：ずれを決める回数。1回ごとに、ずれの向きを逆にしたものも計算する
//   decided：結果が決まっている試合。decided(i, j) は、i が勝ったなら 1、敗れたなら 0、これからなら null
// 戻り値 [depth][i]：その試合に i が勝つ確率（0 が優勝、1 が決勝に進む、2 が4強…）
export function roundChances(teams, treeAt, { seed, draws, decided = null }) {
  const n = teams.length, { power, next, apply } = shiftedPowers(teams, seededRandom(seed));
  const known = decided && Float64Array.from({ length: n * n }, (_, k) => decided(Math.floor(k / n), k % n) ?? -1);
  const plans = new WeakMap(), planOf = tree => { if (!plans.has(tree)) plans.set(tree, planGames(tree)); return plans.get(tree); };
  // 学校を組み合わせ表の並び（order）に置き直して計算する。どの試合も、となり合う2つの山（from〜mid の手前と、mid〜to の手前）の対戦になるので、速い
  const strength = new Float64Array(n), alive = new Float64Array(n), won = new Float64Array(n), sums = [];
  for (let k = 0; k < draws; k++) {
    const { order, games } = planOf(treeAt(k)), size = order.length; next();
    for (const sign of [1, -1]) {
      apply(sign); for (let i = 0; i < size; i++) strength[i] = power[order[i]]; alive.fill(1);
      for (let g = 0; g < games.length; g++) {
        const { from, mid, to, depth } = games[g], sum = sums[depth] ??= new Float64Array(n); won.fill(0, mid, to);
        for (let i = from; i < mid; i++) {
          const own = strength[i], ownAlive = alive[i], row = known ? order[i] * n : 0; let total = 0;
          for (let j = mid; j < to; j++) { const fixed = known ? known[row + order[j]] : -1, p = fixed >= 0 ? fixed : own / (own + strength[j]); total += alive[j] * p; won[j] += ownAlive * (1 - p); }
          won[i] = total;
        }
        for (let i = from; i < to; i++) sum[order[i]] += alive[i] *= won[i];
      }
    }
  }
  return sums.map(row => row.map(v => v / (2 * draws)));
}
// 木を、早い回戦から順の試合の並びにする。order：組み合わせ表の並び（上から）。from・mid・to：その試合に関わる学校の、order の中での範囲
function planGames(tree) {
  const order = [], games = [], walk = (node, depth) => { const from = order.length; if (!Array.isArray(node)) { order.push(node); return; } walk(node[0], depth + 1); const mid = order.length; walk(node[1], depth + 1); games.push({ from, mid, to: order.length, depth }); };
  walk(tree, 0); return { order: Int32Array.from(order), games };
}

// 組み合わせが決まっていないとき：残っている学校を、回戦ごとにでたらめに組んで、大会を最後まで進める（夏の甲子園の予想で、地方大会と甲子園に使う）
//   pools：pools[r] は、r 番目の回戦（0から）から出てくる学校の番号。大会の途中なら、まだ残っている学校を、次に戦う回戦に入れておく
//   first：最初の回戦の試合数。そこで戦わない学校は、そのまま次の回戦へ進む
//   strong・apart：強い学校の印（番号 → 1）。apart 番目より前の回戦では、強い学校どうしを当てず、最初の回戦では戦わないほうに優先して入れる（シードの代わり）
//   passed：passed[r][i] に、i が r 番目の回戦を通った回数を足す（要るときだけ）
// 戻り値は、優勝した学校の番号
export function playOut({ pools, first, strong = null, apart = 0 }, power, random, passed = null) {
  const list = desk; let n = 0; for (const i of pools[0]) list[n++] = i;
  for (let r = 0; ; r++) {
    const games = r ? n >> 1 : first, byes = n - 2 * games;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)), x = list[i]; list[i] = list[j]; list[j] = x; }
    if (r < apart) for (let i = 0, k = 0; i < n; i++) if (strong[list[i]]) { const x = list[i]; list[i] = list[k]; list[k++] = x; }
    // 前から byes 校は戦わずに進む。残りは、前と後ろから1校ずつ組む（強い学校を前に集めてあるので、強い学校どうしは当たらない）。勝った学校を前に詰める
    for (let i = byes, j = n - 1; i < j; i++, j--) { const a = list[i], b = list[j]; if (random() * (power[a] + power[b]) >= power[a]) list[i] = b; }
    n = byes + games;
    if (passed) for (let i = 0; i < n; i++) passed[r][list[i]]++;
    if (r + 1 < pools.length) for (const i of pools[r + 1]) list[n++] = i;
    if (n === 1 && r + 2 >= pools.length) return list[0];
  }
}
const desk = new Int32Array(1024); // playOut が、残っている学校を並べる場所（毎回作り直すと遅いので、使い回す）

// ---------- トーナメント表の形 ----------
// 学校を上から並べ、右へ勝ち上がる表の、線の場所。縦の単位は学校1校分（いちばん上の学校の真ん中が 0.5）、横の単位は回戦1つ分（いちばん早い回戦が 0〜1）
// games：{ game, col, y, sides }。sides は上の山と下の山の { x, y, who }（線の始まりと、その山から出てきた学校）。線は x から col + 1 まで横に引き、そこで y まで縦に引く
export function layoutOf(tree) {
  const leaves = [], games = [], rounds = node => Array.isArray(node) ? 1 + Math.max(...node.map(rounds)) : 0, cols = rounds(tree);
  const walk = (node, col) => {
    if (!Array.isArray(node)) return { x: 0, y: leaves.push(node) - .5, who: node };
    const sides = node.map(x => walk(x, col - 1)), y = (sides[0].y + sides[1].y) / 2;
    games.push({ game: node.game, col, y, sides }); return { x: col + 1, y, who: node.game?.w };
  };
  const { y } = walk(tree, cols - 1);
  return { leaves, games, cols, y };
}
