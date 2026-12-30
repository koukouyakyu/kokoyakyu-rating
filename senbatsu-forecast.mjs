// センバツの勝ち上がり確率（build-static.mjs が使う。公開サイトには載せない）
// ここにあるのは、出場校と組み合わせのファイルの読み方と、抽選の決まり。確率は bracket.mjs の roundChances で計算する（大会の振り返りの「優勝確率」と同じ）
import { treeOf, seededRandom, seedOf, roundChances } from './bracket.mjs';

const SIZE = 32;
// 早くてもこの回戦で当たる → 同じ山に入れてはいけない、その山の学校数（準々決勝なら、同じ4校の山に入れない）
const APART = { '1回戦': 1, '2回戦': 2, '準々決勝': 4, '準決勝': 8, '決勝': 16 };

// ---------- 出場校と組み合わせのファイル（senbatsu.json。書き方は README） ----------
// find({ name, pref })：登録済みの学校を1つに決める値（学校キー）を返す。無ければ null
// 出場校が空なら null。書き方に誤りがあれば、直すところをすべて書いたエラーにする
export function readSetup(json, find) {
  const written = list => (Array.isArray(list) ? list : []).filter(v => String(v ?? '').trim());
  const names = written(json?.teams).map(t => String(t).trim());
  if (!names.length) return null;
  const problems = [], year = json.year;
  if (!Number.isInteger(year)) problems.push('year に大会の年（2027 など）を書いてください');
  const teams = names.map(text => {
    const [, name, pref] = text.match(/^(.+?)\s*[（(]\s*([^（）()]+?)\s*[）)]$/) || [], key = name ? find({ name, pref }) : null;
    if (!name) problems.push(`teams の「${text}」は「学校名（都道府県）」の形で書いてください`);
    else if (!key) problems.push(`teams の「${text}」が、登録済みの学校に見つかりません`);
    return { text, name, pref, key };
  });
  if (teams.length !== SIZE) problems.push(`teams が${teams.length}校です。${SIZE}校書いてください`);
  teams.forEach((t, i) => { if (t.key && teams.findIndex(x => x.key === t.key) < i) problems.push(`teams に「${t.text}」が2回書かれています`); });
  // bracket と withdrawn は学校名だけでよい（同じ名前の学校が2校出るときは「海星（長崎）」のように書く）
  const indexOf = (text, where) => {
    const t = String(text ?? '').trim(), hit = teams.flatMap((x, i) => x.name === t || x.text === t ? [i] : []);
    if (hit.length === 1) return hit[0];
    problems.push(hit.length ? `${where} の「${t}」は2校あります。「学校名（都道府県）」の形で書いてください` : `${where} の「${t}」が teams にありません`);
    return null;
  };
  const games = (Array.isArray(json.bracket) ? json.bracket : []).filter(g => written(g).length);
  const bracket = games.flatMap(g => written(g).map(t => indexOf(t, 'bracket')));
  if (games.length && (games.length !== SIZE / 2 || games.some(g => written(g).length !== 2))) problems.push(`bracket には、1回戦の${SIZE / 2}試合を2校ずつ書いてください`);
  else if (games.length && !bracket.includes(null) && new Set(bracket).size !== SIZE) problems.push('bracket に、同じ学校が2回書かれています');
  const first = (key, usual) => { const v = json.firstMeeting?.[key] ?? usual; if (!APART[v]) problems.push(`firstMeeting の「${v}」は、${Object.keys(APART).join('・')} のどれかにしてください`); return v; };
  const setup = {
    year, teams, bracket: games.length ? bracket : null, withdrawn: new Set(written(json.withdrawn).map(t => indexOf(t, 'withdrawn'))),
    firstMeeting: { region: first('sameRegion', '準々決勝'), pref: first('samePrefecture', '決勝') },
  };
  if (problems.length) throw new Error(`senbatsu.json を直してください。\n${problems.map(p => `・${p}`).join('\n')}`);
  return setup;
}

// ---------- 抽選の決まり ----------
// teams：{ region, pref } の配列。学校ごとに、同じ山に入れない相手とその山の学校数を並べる
const apartFrom = (teams, firstMeeting) => teams.map((a, i) => teams.flatMap((b, j) => i === j ? [] : [
  ...(a.region === b.region ? [[j, APART[firstMeeting.region]]] : []), ...(a.pref === b.pref ? [[j, APART[firstMeeting.pref]]] : []),
]));
// 書かれた組み合わせ（bracket）のうち、決まりより早く当たる組 [i, j]（並び順の書き間違いに気づくため）
export function tooClose(setup, teams) {
  const at = teams.map((_, i) => setup.bracket.indexOf(i)), apart = apartFrom(teams, setup.firstMeeting);
  return teams.flatMap((_, i) => [...new Set(apart[i].filter(([j, size]) => i < j && Math.floor(at[i] / size) === Math.floor(at[j] / size)).map(([j]) => j))].map(j => [i, j]));
}

// ---------- 組み合わせが決まる前：抽選の決まりに合う組み合わせを次々に作る ----------
// 2校の場所を入れ替え、決まりに合わない組が増えたら元に戻す、を繰り返す
// 学校が多くてすべては分けられないとき（同じ県から3校など）は、いちばん離せた形になる。forced はそのとき残る組の数
export function drawMaker(teams, firstMeeting, random) {
  const n = teams.length, order = teams.map((_, i) => i), at = [...order], apart = apartFrom(teams, firstMeeting);
  const clashes = i => { let c = 0; for (const [j, size] of apart[i]) if (Math.floor(at[i] / size) === Math.floor(at[j] / size)) c++; return c; };
  const place = (i, x) => { order[x] = i; at[i] = x; };
  const step = () => {
    const x = Math.floor(random() * n), y = Math.floor(random() * n), i = order[x], j = order[y], before = clashes(i) + clashes(j);
    place(i, y); place(j, x);
    if (clashes(i) + clashes(j) > before) { place(i, x); place(j, y); }
  };
  for (let k = 0; k < 50000; k++) step();
  return { forced: order.reduce((c, i) => c + clashes(i), 0) / 2, next() { for (let k = 0; k < 40; k++) step(); return order; } };
}

// ---------- 出場校ごとの勝ち上がり確率 ----------
// setup：readSetup の戻り値
// teams：学校ごとの { rating, rds, pref, region }（確率の計算に使う。bracket.mjs の roundChances に渡すもの）
// places：学校ごとの { region, pref }（抽選の決まりに使う。region は抽選の地区で、teams のものとは東京の扱いが違う）
// results：終わった試合の [勝った学校の番号, 負けた学校の番号]。組み合わせを書く前は使わない
// 戻り値 teams[i]：[2回戦, 8強, 4強, 決勝, 優勝]。終わった試合で決まったところは、ちょうど 1 か 0 になる
export function senbatsuForecast(setup, { teams, places, results = [], draws = 20000 }) {
  let treeAt, decided = null, forced = 0;
  if (setup.bracket) {
    const pair = (i, j) => i * SIZE + j, won = new Set(results.map(([w, l]) => pair(w, l))), out = setup.withdrawn, tree = treeOf(setup.bracket);
    treeAt = () => tree;
    // 結果のある試合はそのとおりに、片方が辞退した試合は残ったほうの勝ちにする
    decided = (i, j) => won.has(pair(i, j)) ? 1 : won.has(pair(j, i)) ? 0 : out.has(i) !== out.has(j) ? Number(out.has(j)) : null;
  } else {
    // 計算のたびに、別の組み合わせを使う
    const maker = drawMaker(places, setup.firstMeeting, seededRandom(setup.year));
    treeAt = () => treeOf(maker.next()); forced = maker.forced;
  }
  const rows = roundChances(teams, treeAt, { seed: seedOf(`${setup.year}-spring-koshien`), draws, decided });
  return { teams: setup.teams.map((_, i) => rows.map(row => row[i]).reverse()), draws, forced };
}
