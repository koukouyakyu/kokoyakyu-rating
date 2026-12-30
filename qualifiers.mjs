// 夏の甲子園の地方大会（qualifiers/）。build-static.mjs が、レーティングの計算結果と、大会のページの部品（kit.mjs の tournamentTools）を渡して呼ぶ
// 決勝が登録されると、次のページ生成で、その大会のページが自動で増える
//   qualifiers/<年>/index.html         … その年の地方大会の一覧
//   qualifiers/<年>/<大会>/index.html  … トーナメント表、大会前の優勝確率、番狂わせ、歴代の優勝校（<大会> は、神奈川・東東京・北北海道 など）
import { prevDay, sum, count, pct, period, roundOf } from './kit.mjs';
import { treeFromResults, roundChances, seedOf } from './bracket.mjs';

// ---------- 決まりごと ----------
// 試合の記録に残らない不戦勝。「年 大会」→ [戦わなかった学校, 不戦勝になった学校, 試合の予定日, 理由（分かっているときだけ、辞退・棄権）]
// 書かないと、その大会のトーナメント表と優勝確率を作れない（build-static.mjs が GitHub の画面に注意を出す）
const WALKOVERS = {
  '2021 新潟': [['中越', '長岡', '2021-07-16', '辞退']],
  '2021 石川': [['星稜', '遊学館', '2021-07-22', '辞退']],
  '2021 東東京': [['板橋', '正則', '2021-07-22']],
  '2021 神奈川': [['城郷', '鎌倉学園', '2021-07-17'], ['藤沢工科', '鶴嶺', '2021-07-17'], ['東海大相模', '藤沢翔陵', '2021-07-24', '辞退']],
  '2021 徳島': [['海部', '小松島', '2021-07-15']],
  '2021 愛媛': [['松山工', '川之江', '2021-07-17']],
  '2022 青森': [['八戸工大二', '八戸工大一', '2022-07-18']],
  '2022 宮城': [['東北生文大', '東北', '2022-07-19'], ['仙台南', '仙台育英', '2022-07-26']],
  '2022 福島': [['ふたば未来学園', '郡山商', '2022-07-18']],
  '2022 群馬': [['西邑楽', '藤岡中央', '2022-07-18']],
  '2022 西東京': [['専大付', '駒大高', '2022-07-19']],
  '2022 新潟': [['長岡工', '開志学園', '2022-07-17']],
  '2022 富山': [['富山北部', '富山商', '2022-07-16', '辞退'], ['高朋', '南砺福野', '2022-07-18', '辞退']],
  '2022 福井': [['羽水', '敦賀', '2022-07-21']],
  '2022 愛知': [['愛知黎明', '豊川', '2022-07-22']],
  '2022 京都': [['同志社', '立命館宇治', '2022-07-16']],
  '2022 大阪': [['長吉', '清教学園', '2022-07-18'], ['春日丘', '高槻北', '2022-07-21']],
  '2022 和歌山': [['新翔', '南部', '2022-07-12']],
  '2022 島根': [['出雲商', '邇摩', '2022-07-16']],
  '2022 愛媛': [['小松', '川之石', '2022-07-09']],
  '2022 福岡': [['春日', '福岡第一', '2022-07-20']],
  '2022 熊本': [['城北', '熊本国府', '2022-07-14']],
  '2022 沖縄': [['宜野座', '興南', '2022-06-26']],
  '2023 大阪': [['市岡', '池田', '2023-07-16']],
  '2023 香川': [['善通寺一', '高瀬', '2023-07-09']],
  '2023 鹿児島': [['山川・加世田常潤・川辺', '樟南二', '2023-07-06', '棄権']],
  '2024 広島': [['廿日市西', '崇徳', '2024-07-19']],
};
// 学校名がまちがって登録されている試合。「年 大会」→ [試合の日, 登録してある名前, 正しい名前]。登録を直したら、消してよい（残っていても害はない）
const WRONG_NAME = {
  '2023 沖縄': [['2023-06-25', '宮古総工', '宮古工・宮古総合実']],
  '2025 大阪': [['2025-07-12', '阪南', '阪南大高']],
};
// 公式の出場校の数（合同チームは1校と数える）。試合の記録が見つからない学校がある大会だけ書く。足りない分を、ページで断る
const ENTRANTS = { '2018 山梨': 35, '2018 鹿児島': 70, '2021 福井': 30, '2021 佐賀': 37, '2022 南北海道': 102, '2022 長野': 76, '2023 山梨': 33, '2024 大阪': 155, '2025 愛媛': 49 };
// 優勝確率を計算するときに、レーティングの誤差を決める回数。大会が400ほどあるので、甲子園（kit.mjs の DRAWS）より少なくする（400回で、±0.3ポイントくらい）
const DRAWS = 400;
// 学校が多い大会の表を分けるときの、1つの表の学校数の上限（これより多ければ、2つ・4つ・8つに分ける）
const BLOCK = 25;
// 番狂わせに入れるのに必要な、両校のそれまでの試合数（少ない学校は数字が定まっていない。2018年は、どの学校も少ないので5試合）
const gamesNeeded = year => year === 2018 ? 5 : 10;
// 毎年2つの大会に分かれる都道府県。歴代の優勝校を、大会ごとに並べる
const ALWAYS_TWO = new Set(['北海道', '東京']);

// 優勝確率。計算の回数に合わせて、10%未満は小数1けた、それより上は整数で書く
const percent = p => p < .0005 ? '&lt;0.1%' : p < .0995 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`;

// ---------- 試合を、年と大会ごとにまとめる ----------
// 戻り値は 年 → 大会の名前 → { main, list }。main は本大会、list は支部予選も入れた全部の試合（古い順）
// 北海道は2025年まで、支部予選を勝ち上がった学校が南・北の大会に出ていた。支部予選は、その学校が出ている南・北の大会に入れる
export function qualifierGroups({ RC, computed, label }) {
  const years = new Map(), keysOf = list => new Set(list.flatMap(m => [RC.schoolKey(m.team_a, m.pref_a), RC.schoolKey(m.team_b, m.pref_b)]));
  for (const m of computed.matches) {
    if (RC.effectiveTournamentType(m) !== 'summer_qualifier') continue;
    const year = Number(m.date.slice(0, 4)), name = label(m).replace(/^夏の/, ''), branch = branchOf(name); if (!years.has(year)) years.set(year, { cups: new Map(), branches: new Map() });
    const { cups, branches } = years.get(year), [map, key] = branch ? [branches, name] : [cups, name.replace(/大会$/, '')];
    if (!map.has(key)) map.set(key, { main: [], list: [] });
    if (!branch) map.get(key).main.push(m);
    map.get(key).list.push(m);
  }
  for (const [year, { cups, branches }] of years) {
    const mains = ['北北海道', '南北海道'].filter(n => cups.has(n)).map(n => [n, keysOf(cups.get(n).main)]);
    for (const [, { list }] of branches) { const keys = keysOf(list), [to] = mains.map(([n, set]) => [n, count([...keys], k => set.has(k))]).sort((a, b) => b[1] - a[1])[0] || []; if (to) cups.get(to).list.push(...list); }
    for (const g of cups.values()) g.list.sort(RC.compareMatches);
    years.set(year, cups);
  }
  return years;
}
// 「北海道 函館支部予選」→「函館支部」
const branchOf = name => /(\S+支部)予選/.exec(name)?.[1] || null;

export function summerQualifiers({ RC, computed, label, html, tools, prefs }) {
  const { esc, nb, slashDate, prefPath } = html, { MIN, shown, mark, sides, atTheTime, duel, upsetsOf, entries, kit } = tools;
  const years = qualifierGroups({ RC, computed, label }), gaps = [], failed = [];
  // 夏の甲子園が始まった年は、どの地方大会も終わっている
  const over = new Set(computed.matches.filter(m => /^summer_main_/.test(RC.effectiveTournamentType(m) || '')).map(m => Number(m.date.slice(0, 4))));

  // ---------- 1つの大会をまとめる ----------
  function factsOf(year, name, { main, list }) {
    // 2021年は、回戦の名前が「不明」のまま登録してある大会があるので、終わった年は、最後の試合を決勝とみる
    const decided = m => sides.get(m)[0].g.result !== 'D', final = main.filter(m => roundOf(m) === '決勝' && decided(m)).at(-1) || (over.has(year) ? main.filter(decided).at(-1) : null); if (!final) return null;
    const id = `${year} ${name}`, pref = sides.get(final)[0].s.pref, walkovers = WALKOVERS[id] || [], day = prevDay(list[0].date), isPair = (m, ...names) => names.every(n => m.team_a === n || m.team_b === n);
    // 不戦勝が、点数の付いた試合として登録されていることがある。ここでは試合に数えない
    const played = list.filter(m => !walkovers.some(([loser, winner, date]) => m.date === date && isPair(m, loser, winner))), duels = played.map(m => duel(m, atTheTime));
    let rows = entries(played, atTheTime, walkovers.map(([school]) => [school, pref]));
    // 学校名のまちがいを直す。その試合の前の数字は、まちがった学校のものなので、勝つ確率は出さない
    for (const [date, from, to] of WRONG_NAME[id] || []) {
      const wrong = rows.find(e => e.s.name === from), right = rows.find(e => e.s.name === to), at = wrong ? wrong.games.findIndex(g => g.match.date === date) : -1; if (!right || at < 0) continue;
      const [g] = wrong.games.splice(at, 1), d = duels.find(x => x.m === g.match), k = { W: 'w', L: 'l', D: 'd' }[g.result];
      right.games.push(g); right[k]++; wrong[k]--; if (g.result === 'L') right.loss = g;
      (d.a.s === wrong.s ? d.a : d.b).s = right.s; d.chance = NaN;
      const foe = rows.find(e => e !== right && e.loss?.match === g.match); if (foe) foe.loss = { ...foe.loss, opponent: right.s.name, opponentKey: right.s.key };
      if (!wrong.games.length) rows = rows.filter(e => e !== wrong);
    }
    // 大会前の順番。レーティングが同じ学校（はじめて記録に出てきた学校どうしなど）は、同じ順番にする
    rows.forEach((e, i) => { const above = rows[i - 1]; e.order = above && above.pre - e.pre < 1e-6 ? above.order : i + 1; });
    const number = new Map(rows.map((e, i) => [e.s.key, i])), numberOf = school => rows.findIndex(e => e.s.name === school);
    const games = duels.filter(d => !d.draw).map(d => { const w = number.get(d.w.s.key), l = number.get(d.l.s.key); return { w, l, top: d.m.score_a > d.m.score_b ? w : l, date: d.m.date, d }; });
    for (const [loser, winner, date, word = '不戦敗'] of walkovers) { const w = numberOf(winner), l = numberOf(loser), at = games.findIndex(g => (g.w === w || g.l === w) && g.date >= date); if (l >= 0) games.splice(at < 0 ? games.length : at, 0, { w, l, top: w, date, word }); }
    const tree = treeFromResults(games, rows.length), f = { year, name, id, pref, start: list[0].date, end: final.date, main, list, games: played.length, rows, duels, tree, walkovers, missing: Math.max((ENTRANTS[id] || 0) - rows.length, 0), branched: list.length > main.length, path: `qualifiers/${year}/${encodeURIComponent(name)}/`, final: duels.find(d => d.m === final) };
    if (tree) { nameRounds(f); addChances(f, day); }
    // 表が1つにまとまらず、決勝という名前の試合もないときは、決勝の登録がまだかもしれない。優勝校をまちがえないように、ページを作らない
    else { gaps.push(id); if (roundOf(final) !== '決勝') return null; }
    f.champ = rows.find(e => e.s === f.final.w.s); f.runner = rows.find(e => e.s === f.final.l.s);
    Object.assign(f.champ, { result: '優勝' }); Object.assign(f.runner, { result: '準優勝' });
    const need = gamesNeeded(year); f.upsets = upsetsOf(duels).filter(d => d.w.no >= need && d.l.no >= need); // NaN（学校名のまちがいを直した試合）は入らない
    return f;
  }
  // 決勝から数えて、試合に回戦の名前を付け、敗れた学校の結果を書く（登録してある回戦の名前は、年によって「1・2回戦」「不明」などがあって、そろっていないため）
  function nameRounds({ tree, rows }) {
    const height = node => Array.isArray(node) ? 1 + Math.max(...node.map(height)) : 0, branchName = node => node.game.d ? branchOf(label(node.game.d.m)) : null, LAST = ['決勝', '準決勝', '準々決勝'], RESULT = ['準優勝', 'ベスト4', 'ベスト8'];
    // 支部予選のある大会は、本大会の部分だけの回戦の数
    const mainHeight = node => Array.isArray(node) && !branchName(node) ? 1 + Math.max(...node.map(mainHeight)) : 0;
    const walk = (node, depth, total, branch) => {
      if (!Array.isArray(node)) return;
      const inside = branch || branchName(node); if (inside && !branch) { depth = 0; total = height(node); }
      const { game } = node, round = inside ? (depth ? `${total - depth}回戦` : '代表決定戦') : LAST[depth] || `${total - depth}回戦`, loser = rows[game.l];
      Object.assign(game, { round, branch: inside }); loser.lostAt = `${inside ? `${inside}予選 ` : ''}${round}`;
      loser.result = !inside && RESULT[depth] && !game.word ? RESULT[depth] : `${loser.lostAt}${game.word || '敗退'}`; if (game.word) loser.left = loser.lostAt;
      node.forEach(x => walk(x, depth + 1, total, inside));
    };
    walk(tree, 0, mainHeight(tree), null);
  }
  function addChances({ id, tree, rows }, day) {
    const chances = roundChances(rows.map(e => ({ rating: e.pre, rds: RC.rdsAtDate(e.s, day), pref: e.s.pref, region: e.s.level.region })), () => tree, { seed: seedOf(id), draws: DRAWS });
    rows.forEach((e, i) => { e.reach = [chances[0][i]]; });
    [...rows].sort((a, b) => b.reach[0] - a.reach[0]).forEach((e, i) => { e.oddsOrder = i + 1; });
  }

  // 1つの大会のまとめが作れなくても、サイト全体の更新は止めない
  const attempt = (name, make) => { try { return make(); } catch (error) { failed.push({ name, error }); return null; } };
  // 大会の並び：北から南へ。同じ都道府県の中は、北・東を先にする
  const place = f => prefs.indexOf(f.pref) * 2 + (/^[南西]/.test(f.name) && f.name !== f.pref ? 1 : 0);
  const byYear = new Map([...years].map(([year, cups]) => [year, [...cups].map(([name, g]) => attempt(`${year} ${name}`, () => factsOf(year, name, g))).filter(Boolean).sort((a, b) => place(a) - place(b))]).filter(([, list]) => list.length).sort(([a], [b]) => b - a));
  const facts = [...byYear.values()].flat(), pathOf = new Map(facts.flatMap(f => f.list.map(m => [m, f.path])));
  const familyOf = f => ALWAYS_TWO.has(f.pref) ? f.name : f.pref, families = new Map(); for (const f of facts) { const k = familyOf(f); if (!families.has(k)) families.set(k, []); families.get(k).push(f); }

  // ---------- 文章と表 ----------
  const cupName = f => `夏の${f.name}大会`, yearPath = year => `qualifiers/${year}/`, edition = year => `第${year - 1918}回全国高校野球選手権`;
  const lossText = (e, full) => e.left ? (e.result.endsWith('不戦敗') ? `${e.left}で不戦敗になりました` : `${e.left}を前に出場を辞退しました`) : e.loss ? `${e.lostAt || roundOf(e.loss.match)}で${full(computed.map.get(e.loss.opponentKey))}に${mark(e.loss)}で敗れました` : '';
  const chanceText = f => f.champ.reach ? `優勝確率${percent(f.champ.reach[0])}` : '';
  // 甲子園での結果（reviews：reviews.mjs の戻り値）と、それを文章にしたもの
  const atKoshien = (reviews, f) => reviews.facts.find(x => x.year === f.year && x.kind === 'summer-koshien')?.list.find(e => e.s === f.champ.s)?.result || '';
  const koshienText = r => !r ? '' : r === '優勝' ? '夏の甲子園でも優勝しました。' : r === '準優勝' ? '夏の甲子園では準優勝でした。' : /^ベスト/.test(r) ? `夏の甲子園では、${r}まで勝ち進みました。` : /敗退$/.test(r) ? `夏の甲子園では、${r.slice(0, -2)}で敗れました。` : /辞退$/.test(r) ? `夏の甲子園は、${r.slice(0, -2)}を前に出場を辞退しました。` : '';

  function detailPage(f, reviews) {
    const k = kit('../../../'), { year, rows, champ, runner, final, upsets, tree } = f, n = rows.length, top = rows[0], upset = upsets[0], roundName = d => tree ? gameOf.get(d) : roundOf(d.m), gameOf = new Map();
    if (tree) (function walk(node) { if (!Array.isArray(node)) return; if (node.game.d) gameOf.set(node.game.d, `${node.game.branch ? `${node.game.branch}予選 ` : ''}${node.game.round}`); node.forEach(walk); })(tree);
    const family = families.get(familyOf(f)), review = reviews.pathFor('summer_main_final', year), koshien = atKoshien(reviews, f), order = tree ? [...rows].sort((a, b) => a.oddsOrder - b.oddsOrder) : [];
    const cards = [
      k.card('優勝', k.link(champ.s), `大会前は${n}校中${champ.order}番目${champ.reach ? `・${nb(chanceText(f))}` : ''}`), k.card('準優勝', k.link(runner.s), `${nb(`決勝 ${final.l.g.scored}-${final.l.g.allowed}`)}・${nb(`大会前は${runner.order}番目`)}`),
      k.card('大会前の最高', k.link(top.s), `${shown(top.pre)}・${top.result}`), ...(upset ? [k.card('いちばんの番狂わせ', k.link(upset.w.s), `${upset.score} ${esc(upset.l.s.name)}・${nb(`勝つ確率 ${pct(upset.chance)}`)}`)] : []),
    ];
    const lead = [
      k.p(`${k.link(champ.s)}が、決勝で${k.link(runner.s)}を${nb(final.score)}で破って優勝しました。`, `大会前のレーティングは${shown(champ.pre)}で、${n}校の中で${champ.order}番目${champ.reach ? `、優勝確率は${percent(champ.reach[0])}` : ''}でした。`, koshienText(koshien)),
      top === champ ? '' : k.p(`大会前のレーティングが最も高かったのは${k.link(top.s)}の${shown(top.pre)}です。${lossText(top, k.link)}。`),
      year === 2018 ? '<p class="review-early">このサイトの記録は2018年の春から始まりました。この大会のころは1校あたりの試合が少なく、レーティングはまだ大まかな目安です。</p>' : '',
    ].join('');
    const oddsRow = e => `<tr${e === champ ? ' class="is-champion"' : ''}><td>${e.oddsOrder}</td><td class="static-school">${k.link(e.s)}<span class="static-sub">${shown(e.pre)}</span></td><td class="review-share"><div><span><i style="width:${(e.reach[0] / order[0].reach[0] * 100).toFixed(1)}%"></i></span><strong>${percent(e.reach[0])}</strong></div></td><td>${e.result}</td></tr>`;
    const day = m => esc(slashDate(m.date).slice(5)), gone = f.walkovers.map(([loser, winner, , word]) => { const e = rows.find(x => x.s.name === loser), round = e?.left || ''; return word === '辞退' ? `${esc(loser)}は${round}を前に出場を辞退し、${esc(winner)}が不戦勝になりました。` : word === '棄権' ? `${esc(loser)}は棄権し、${esc(winner)}が不戦勝になりました。${e ? '' : 'このチームは登録してある試合がないので、校数と表には入れていません。'}` : `${round}の${esc(winner)}と${esc(loser)}の試合は、${esc(winner)}の不戦勝です。`; }).join('');
    const toc = [...(tree ? [['bracket', 'トーナメント表'], ['odds', '優勝確率']] : []), ...(upsets.length ? [['upsets', '番狂わせ']] : []), ['past', '歴代の優勝校']];
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${k.rel}">トップ</a> › <a href="${k.rel}reviews/">大会の振り返り</a> › <a href="${k.rel}${yearPath(year)}">${year}年 夏の地方大会</a> › ${esc(f.name)}</nav>
    <section class="static-hero">
      <p class="eyebrow">SUMMER QUALIFIER ${year}</p>
      <h1>${nb(`${year}年`)} ${nb(esc(cupName(f)))}</h1>
      <p class="muted">${period(f.start, f.end)}、${n}校・${f.games}試合。夏の甲子園（${edition(year)}）の代表を決める大会です。${f.branched ? '校数と試合数には、支部予選も入れています。' : ''}</p>
      <nav class="page-links" aria-label="このページの内容">${toc.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</nav>
    </section>
    <div class="stats-row review-cards">${cards.join('')}</div>
    <section class="review-lead">${lead}</section>${tree ? k.section('bracket', 'トーナメント表', `<p class="bracket-guide">勝った学校の線を濃くしています。<span class="nb"><i></i>は、</span>レーティングが下の学校が勝った試合です。学校名の横の％は、大会前の優勝確率です（1%未満は書いていません）。線が合わさるところに触れると、勝った学校がその試合に勝つ確率が出ます。</p>
      ${bracketHtml(f, k)}
      <p class="footnote">学校の上下の並びは、試合の日付から組み立てました。実際の組み合わせ表とは違うことがあります。${gone}${f.missing ? `公式の出場校は${n + f.missing}校で、このうち${f.missing}校は試合の記録が見つからないので、表に入っていません。` : ''}</p>`) + k.section('odds', '大会前の優勝確率', `${k.table('<th>順</th><th>学校</th><th>優勝確率</th><th>結果</th>', order.filter(e => e.oddsOrder <= 8 || e === champ).map(oddsRow), 'review-odds')}
      <p class="footnote">${esc(slashDate(prevDay(f.start)))}の時点のレーティングと、組み合わせから計算した目安です。学校名の下は、そのときのレーティング。レーティングには誤差があるので、各校の力を誤差の範囲で少しずつ変えながら${(DRAWS * 2).toLocaleString('en-US')}回計算し、平均しています。${f.walkovers.length ? '開幕してからの出場辞退は、考えに入れていません。' : ''}</p>`) : ''}${upsets.length ? k.section('upsets', '番狂わせ', `${k.table('<th>順</th><th>試合</th><th>勝つ確率</th><th class="static-wide">回戦</th>', upsets.slice(0, 5).map((d, i) => `<tr><td>${i + 1}</td><td class="static-school">${nb(`<span class="match-result-W">○</span> ${k.link(d.w.s)}`)} <strong>${d.score}</strong> ${nb(k.link(d.l.s))}<span class="static-sub">レーティング ${shown(d.w.before)} 対 ${shown(d.l.before)}</span><span class="static-sub static-narrow-only">${day(d.m)} ${esc(roundName(d))}</span></td><td><strong>${pct(d.chance)}</strong></td><td class="static-wide static-event">${day(d.m)} ${esc(roundName(d))}</td></tr>`), 'static-records')}
      <p class="footnote">勝つ確率：勝った学校の、試合の前の勝率の目安です。それまでの記録が${gamesNeeded(year)}試合に満たない学校の試合は除いています。</p>`) : ''}${
      k.section('past', `${esc(familyOf(f))}大会の歴代の優勝校`, `${k.table(`<th>年</th><th>優勝</th><th>大会前</th><th>${nb('優勝')}${nb('確率')}</th><th>甲子園</th>`, family.map(x => `<tr${x === f ? ' class="is-current"' : ''}><td>${x === f ? x.year : `<a href="${k.rel}${x.path}">${x.year}</a>`}${x.name === familyOf(f) ? '' : `<span class="static-sub">${esc(x.name)}</span>`}</td><td class="static-school">${k.link(x.champ.s)}<span class="static-sub">決勝 ${x.final.score} ${nb(esc(x.final.l.s.name))}</span></td><td>${x.champ.order}番目<span class="static-sub">${x.rows.length}校中</span></td><td>${x.champ.reach ? percent(x.champ.reach[0]) : '—'}</td><td>${atKoshien(reviews, x) || '—'}</td></tr>`), 'review-past')}
      <p class="footnote">大会前：出場校を、大会前のレーティングの高い順に並べたときの順番。年を押すと、その年のトーナメント表が開きます。${family.some(x => x.year === 2021) && family.some(x => x.year === 2019) ? '2020年は、新型コロナウイルスの影響で、夏の甲子園と地方大会が中止になりました。' : ''}</p>`)}
    <section class="static-section">
      <h2>このページの数字について</h2>
      <ul class="review-notes">
        <li>レーティングは、いまの計算方法で2018年からの全試合を計算し直した、その時点の値です。${MIN}未満の学校の数字は公開していないので、「${MIN}未満」と書いています。</li>
        <li>試合の結果は、このサイトに登録してあるものです。学校名は、いまの名前です。</li>
      </ul>
      <p class="page-links"><a href="${k.rel}${yearPath(year)}">${year}年の地方大会の一覧</a>${review ? `<a href="${k.rel}${review}">${year}年 夏の甲子園の振り返り</a>` : ''}<a href="${k.rel}${prefPath(f.pref)}">${esc(f.pref)}の学校のランキング</a><a href="${k.rel}#method">レーティングの計算方法</a></p>
    </section>`;
    return {
      path: f.path, rel: k.rel, body, end: f.end, priority: '0.6', crumbs: [['トップ', ''], ['大会の振り返り', 'reviews/'], [`${year}年 夏の地方大会`, yearPath(year)], [f.name]],
      title: `${year}年 ${cupName(f)}のトーナメント表と優勝確率 | 高校野球レーティング`,
      description: `${year}年 ${cupName(f)}（${edition(year)}の地方大会）の${n}校${tree ? 'のトーナメント表' : 'の結果'}。優勝は${champ.s.name}で、決勝は${runner.s.name}に${final.score}。${tree ? '大会前の優勝確率、' : ''}番狂わせ、歴代の優勝校をレーティングとあわせて掲載。`,
    };
  }
  // 学校の少ない大会は1つの表か、決勝の手前で分けた表。多い大会は、勝ち残った4校か8校の表と、そこまでの4つか8つの表に分ける。支部予選のある大会は、本大会の表と、支部予選の表に分ける
  function bracketHtml(f, k) {
    const chance = e => e.reach[0] < .01 ? '' : percent(e.reach[0]), { rows, tree, branched } = f; if (!branched && rows.length <= BLOCK * 2) return k.bracket({ tree }, rows, { chance });
    const depth = rows.length <= BLOCK * 4 ? 2 : 3, winner = node => rows[node.game.w].s.name, LETTERS = 'ABCDEFGH';
    return `<h3>${branched ? `${esc(f.name)}大会` : depth === 2 ? '準決勝から' : '準々決勝から'}</h3>
      ${k.bracket({ tree }, rows, {
        chance, cut: branched ? node => Boolean(node.game.branch) : (node, d) => d === depth,
        blockName: (node, no) => branched ? { id: `block-${no + 1}`, title: `${esc(node.game.branch)}予選 <small>代表 ${esc(winner(node))}</small>`, short: node.game.branch.replace(/支部$/, '') } : { id: `block-${LETTERS[no].toLowerCase()}`, title: `${LETTERS[no]}ブロック <small>${depth === 2 ? '4強' : '8強'} ${esc(winner(node))}</small>`, short: LETTERS[no] },
      })}`;
  }

  // その年の一覧
  function yearPage(year, list, reviews) {
    const k = kit('../../'), start = list.map(f => f.start).sort()[0], end = list.map(f => f.end).sort().at(-1), cups = years.get(year), review = reviews.pathFor('summer_main_final', year), waiting = cups.size - list.length, done = list.filter(f => f.champ.reach), first = count(list, f => f.champ.order === 1), in3 = count(list, f => f.champ.order <= 3), far = [...list].sort((a, b) => b.champ.order - a.champ.order)[0], rare = [...done].sort((a, b) => a.champ.reach[0] - b.champ.reach[0])[0];
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${k.rel}">トップ</a> › <a href="${k.rel}reviews/">大会の振り返り</a> › ${year}年 夏の地方大会</nav>
    <section class="static-hero">
      <p class="eyebrow">SUMMER QUALIFIERS ${year}</p>
      <h1>${nb(`${year}年`)} ${nb('夏の地方大会')}</h1>
      <p class="muted">夏の甲子園（${edition(year)}）の代表を決める地方大会の、優勝校とトーナメント表です。${waiting ? `決勝が終わった${list.length}大会を載せています。残りの${waiting}大会は、終わったものから増えていきます。` : `${period(start, end)}に、${list.length}大会・${sum(list, f => f.rows.length).toLocaleString('en-US')}校が戦いました。`}大会名を押すと、トーナメント表が開きます。</p>${review ? `
      <p class="page-links"><a href="${k.rel}${review}">${year}年 夏の甲子園の振り返り</a></p>` : ''}
    </section>
    <section class="static-section">
      ${k.p(`大会前のレーティングがいちばん高い学校が優勝したのは${first}大会です${done.length === list.length ? `（優勝確率からの見込みは${sum(list, f => f.rows[0].reach[0]).toFixed(1)}大会）` : ''}。上位3校の中から優勝したのは${in3}大会です。`, far.champ.order > 1 ? `最も低い順番から優勝したのは${esc(far.name)}大会の${k.link(far.champ.s)}で、${far.rows.length}校中${far.champ.order}番目でした。` : '', rare && rare !== far ? `優勝確率が最も低かった優勝校は、${esc(rare.name)}大会の${k.link(rare.champ.s)}（${percent(rare.champ.reach[0])}）です。` : '')}
      ${k.table(`<th>大会</th><th>優勝</th><th>大会前</th><th>${nb('優勝')}${nb('確率')}</th><th class="static-wide">甲子園</th>`, list.map(f => `<tr><td><a href="${k.rel}${f.path}">${esc(f.name)}</a></td><td class="static-school">${k.link(f.champ.s)}<span class="static-sub">決勝 ${f.final.score} ${nb(esc(f.final.l.s.name))}</span></td><td>${f.champ.order}番目<span class="static-sub">${f.rows.length}校中</span></td><td><strong>${f.champ.reach ? percent(f.champ.reach[0]) : '—'}</strong></td><td class="static-wide">${atKoshien(reviews, f) || '—'}</td></tr>`), 'review-champs')}
      <p class="footnote">大会前：その大会の出場校を、大会前のレーティングの高い順に並べたときの順番。優勝確率：大会が始まる前の、優勝校の確率です。${year === 2018 ? '2018年は第100回の記念大会で、56大会ありました。記録が始まった年なので、レーティングはまだ大まかな目安です。' : ''}</p>
    </section>
    <nav class="static-section review-more" aria-label="ほかの年">
      <h2>ほかの年の地方大会</h2>
      <p class="page-links">${[...byYear.keys()].filter(y => y !== year).map(y => `<a href="${k.rel}${yearPath(y)}">${y}年</a>`).join('')}</p>
    </nav>`;
    return {
      path: yearPath(year), rel: k.rel, body, end, priority: '0.7', crumbs: [['トップ', ''], ['大会の振り返り', 'reviews/'], [`${year}年 夏の地方大会`]],
      title: `${year}年 夏の甲子園 地方大会の優勝校とトーナメント表 | 高校野球レーティング`,
      description: `${year}年夏の甲子園（${edition(year)}）の地方大会${waiting ? '' : `、全${list.length}大会`}の優勝校と決勝のスコア、大会前の優勝確率の一覧。各大会のトーナメント表も見られます。`,
    };
  }
  const pages = reviews => [...byYear].flatMap(([year, list]) => { const out = list.map(f => attempt(f.id, () => detailPage(f, reviews))).filter(Boolean); return out.length ? [yearPage(year, list, reviews), ...out] : []; });

  return {
    facts, failed, gaps, pages, groups: years, years: [...byYear.keys()], yearPath: year => byYear.has(year) ? yearPath(year) : null,
    // 試合から、その大会のページを返す（学校ページの「大会別の成績」からのリンク用）。まだページがなければ null
    pathFor: m => pathOf.get(m) || null,
    // ある都道府県の、いちばん新しい年の大会
    latestIn: pref => { const list = facts.filter(f => f.pref === pref); return list.filter(f => f.year === list[0]?.year); },
  };
}
