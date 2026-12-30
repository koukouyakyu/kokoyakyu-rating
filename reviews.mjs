// 大会の振り返り記事（reviews/）。build-static.mjs が、レーティングの計算結果と HTML の部品を渡して呼ぶ
// 文章も表も、登録してある試合から毎回作る。大会が終わる（決勝が登録される）と、その大会の記事が次のページ生成で自動で増える
//   reviews/index.html             … 記事の一覧と、甲子園の大会どうしの比較
//   reviews/<年>-spring-koshien/   … 春の甲子園（2020年は中止。代わりの交流試合は reviews/2020-koryu-shiai/）
//   reviews/<年>-spring/           … 春季大会（都道府県大会と地区大会）
//   reviews/<年>-summer-koshien/   … 夏の甲子園（地方大会から）
//   reviews/<年>-autumn/           … 秋季大会（都道府県大会・地区大会・明治神宮大会）
import { flat, prevDay, sum, mean, count, signed, pct, reachText, share, odds, tsu, dateParts, period, monthDay, roundOf, stageLabel, isSideGame, hitRate, DRAWS } from './kit.mjs';

// ---------- 決まりごと ----------
// 都道府県大会・地方大会の「番狂わせ」に入れるのに必要な、それまでの試合数。少ない学校は、数字がまだ定まっていない（記録が始まった2018年は、どの学校も少ないので5試合）
const gamesNeeded = start => start < '2019-01-01' ? 5 : 10;
// 「伸びた学校」に入れるのに必要な、それまでの試合数（少ない学校は、数字が定まるまでの大きな動きが混ざる）
const RISER_GAMES = 10;
// 都道府県大会・地方大会の番狂わせは、大会前の全国順位がここまでの学校が敗れた試合から選ぶ
const UPSET_RANK = 100;
// 試合の記録に残らない不戦勝。[戦わなかった学校, 都道府県, その回戦, 不戦勝になった学校, 結果の書き方（書かなければ「辞退」）]
// 甲子園は「年-大会」、明治神宮大会は「年-jingu」、地区大会は「年-大会-地区」に書く。書かないと、その大会のトーナメント表と優勝確率を作れない
const WALKOVERS = {
  '2021-summer-koshien': [['宮崎商', '宮崎', '2回戦', '智辯和歌山'], ['東北学院', '宮城', '2回戦', '松商学園']],
  '2022-spring-koshien': [['広島商', '広島', '2回戦', '大阪桐蔭']],
  '2025-summer-koshien': [['広陵', '広島', '2回戦', '津田学園']],
  '2022-autumn-東京': [['立正大立正', '東京', '2回戦', '国士舘', '不戦敗']],
};
// 甲子園の出場校の数（記念大会では増える）。これより少ないときは、試合の記録が抜けているとみて、トーナメント表と優勝確率を載せない
const ENTRANTS = { 'spring-koshien': 32, 'summer-koshien': 49 };
// 夏の地方大会の途中で出場を辞退した学校（敗れた試合がない）
const LEFT_QUALIFIER = { 2021: [['東海大相模', '神奈川'], ['星稜', '石川']] };
// 中止になった大会（記事の代わりに、一覧で「中止」と出す）
const CANCELLED = new Set(['2020-spring', '2020-summer-koshien', '2020-jingu']);
// 春季大会の地区大会。記録がない地区を、記事に書くため
const SPRING_AREAS = ['北海道', '東北', '関東', '北信越', '東海', '近畿', '中国', '四国', '九州'];
const KINDS = { 'spring-koshien': '春の甲子園', spring: '春季大会', 'summer-koshien': '夏の甲子園', autumn: '秋季大会' };
// 大会区分（rating-core.js の TOURNAMENT_TYPES）→ 記事の中での段階
const PARTS = {
  spring_koshien_early: 'springMain', spring_koshien_final: 'springMain', spring_qualifier: 'springPref', spring_regional: 'springArea',
  summer_qualifier: 'summerPref', summer_main_early: 'summerMain', summer_main_final: 'summerMain',
  autumn_qualifier: 'autumnPref', autumn_regional: 'autumnArea', meiji_jingu: 'jingu',
};
const AREA = /北海道|東北|関東|東京|北信越|東海|近畿|中国|四国|九州/;
const DEPTH = ['優勝', '準優勝', 'ベスト4', 'ベスト8', '3回戦敗退', '2回戦敗退', '1回戦敗退'];

// tools：kit.mjs の tournamentTools。quals：夏の地方大会のまとめ（qualifiers.mjs）
export function tournamentReviews({ RC, computed, matches, rcfg, resolveTeamIdentity, label, html, tools, quals }) {
  const { esc, nb, slashDate } = html, { MIN, shown, mark, sides, atTheTime, duel, upsetsOf, entries, bracketOf, gaps, kit } = tools;
  const typeOf = m => RC.effectiveTournamentType(m) || '';
  const keyOf = ([name, pref]) => RC.schoolKey(name, pref);

  // ---------- 試合を、年と段階ごとに分ける ----------
  const years = new Map();
  for (const m of computed.matches) {
    const type = typeOf(m);
    // 2023年春の北海道大会（全道大会）は、区分が都道府県大会で登録してあるので、名前で見分ける
    const part = type === 'spring_qualifier' && /全道大会/.test(flat(m.tournament_original)) ? 'springArea' : PARTS[type];
    if (!part || sides.get(m)?.length !== 2) continue;
    const y = Number(m.date.slice(0, 4)); if (!years.has(y)) years.set(y, {});
    (years.get(y)[part] ??= []).push(m);
  }
  const firstYear = Math.min(...years.keys());

  // 記録が始まった2018年の春は、どの学校も1500から始まり、試合の前の数字では比べられない。その年の春と夏の全試合から計算した数字で、あとから見直す
  const lookingBack = (() => {
    const list = matches.filter(m => String(m.date).startsWith(`${firstYear}-`) && /^(?:spring|summer)_/.test(typeOf(m))); if (!list.length) return null;
    const past = RC.buildRatings(list, { ...rcfg, newTeamRd: 0, resolveTeamIdentity }), of = s => past.map.get(s.key), ranks = RC.ranksOnDate(past.schools, list.map(m => m.date).sort().at(-1), MIN);
    return { hindsight: true, ranks: () => ranks, rating: s => of(s).rating, before: x => of(x.s).rating, chance: x => RC.matchOutlook(of(x.s), of(x.other)).chance };
  })();

  // 大会を通じて伸びた学校。gamesOf(s) は、その学校の対象の試合。pool：対象になった学校の数
  function risersOf(gamesOf) {
    const out = [];
    for (const s of computed.schools) {
      if (s.isJoint) continue;
      const games = gamesOf(s); if (!games.length || games[0].before < MIN || s.games.indexOf(games[0]) < RISER_GAMES) continue;
      out.push({ s, games, gain: sum(games, g => g.after - g.before), w: count(games, g => g.result === 'W'), l: count(games, g => g.result === 'L'), d: count(games, g => g.result === 'D'), over: count(games, g => g.result === 'W' && g.chance < .5) });
    }
    return Object.assign(out.filter(r => r.gain > 0).sort((a, b) => b.gain - a.gain), { pool: out.length });
  }
  // 都道府県大会・地方大会の番狂わせ：大会前に全国の上位にいた学校が敗れた試合。rankOf(s) は、大会前の全国順位
  function prefUpsets(list, view, rankOf, start) {
    const need = gamesNeeded(start);
    return upsetsOf(list.map(m => duel(m, view)).filter(d => !d.draw && (view.hindsight || (d.w.no >= need && d.l.no >= need)))).map(d => ({ ...d, rank: rankOf(d.l.s) })).filter(d => d.rank && d.rank <= UPSET_RANK);
  }
  // 大会前の全国上位校のうち、次の大会（甲子園・地区大会）に進めなかった学校。最後に敗れた試合を添える
  function missedOf(list, reached, rankOf, left = []) {
    const set = new Set(list), gone = new Set(left.map(keyOf)), out = [];
    for (const s of computed.schools) {
      if (s.isJoint || reached.has(s.key)) continue;
      const loss = gone.has(s.key) ? null : s.games.filter(g => set.has(g.match) && g.result === 'L').at(-1); if (!loss && !gone.has(s.key)) continue;
      const rank = rankOf(s); if (rank) out.push({ s, rank, loss });
    }
    return out.sort((a, b) => a.rank - b.rank);
  }

  // ---------- 1回目：大会ごとに数字を出す ----------
  // 甲子園（春・夏）と、2020年の交流試合
  // turn：その年の最初の秋の試合の日。rating-core.js の startSeason が、この日に全国の水準をそろえる。夏の甲子園の途中になるので、記事で断る
  function koshienFacts(year, kind, main, pref, turn) {
    const view = kind === 'spring-koshien' && year === firstYear ? lookingBack : atTheTime, slug = `${year}-${kind}`, walkovers = WALKOVERS[slug] || [];
    const list = entries(main, view, walkovers), duels = main.map(m => duel(m, view)), start = main[0].date, end = main.at(-1).date;
    const champ = list.find(e => e.result === '優勝') || null, runner = list.find(e => e.result === '準優勝') || null, after = atTheTime.ranks(end);
    const f = { year, kind, slug, view, walkovers, start, end, turn: turn >= start && turn <= end ? turn : null, main, list, duels, champ, runner, after, final: duels.filter(d => !d.draw && roundOf(d.m) === '決勝').at(-1) || null, upsets: upsetsOf(duels), hit: hitRate(duels), risers: [...list].filter(e => e.gain > 0).sort((a, b) => b.gain - a.gain), bracket: champ && bracketOf(slug, main, list, duels, view, walkovers, { redraw: kind === 'summer-koshien', least: ENTRANTS[kind] }) };
    if (!pref?.length) return f;
    // 夏は、地方大会から見る
    const base = prevDay(pref[0].date), ranks = view.ranks(base), reached = new Set(list.map(e => e.s.key)), all = new Set([...pref, ...main]), played = new Set(pref.flatMap(m => sides.get(m).map(x => x.s.key))), rankOf = s => ranks.get(s.key)?.rank ?? null;
    const top20 = computed.schools.filter(s => played.has(s.key) && rankOf(s) && rankOf(s) <= 20);
    return { ...f, pref: { list: pref, base, rankOf, start: pref[0].date, hit: hitRate(pref.map(m => duel(m, view))), upsets: prefUpsets(pref, view, rankOf, pref[0].date), missed: missedOf(pref, reached, rankOf, LEFT_QUALIFIER[year]), risers: risersOf(s => s.games.filter(g => all.has(g.match))), top20: { n: top20.length, reached: count(top20, s => reached.has(s.key)) }, cups: quals.facts.filter(q => q.year === year) } };
  }
  // 春季大会・秋季大会
  function seasonFacts(year, kind, pref, area, jingu, base) {
    const view = kind === 'spring' && year === firstYear ? lookingBack : atTheTime, all = [...(pref || []), ...area, ...(jingu || [])], start = all.map(m => m.date).sort()[0], end = all.map(m => m.date).sort().at(-1), set = new Set(all), first = new Map();
    // 大会前の全国順位：甲子園が終わった日のもの。九州などでは、それより前に大会が始まっているので、その学校の最初の試合の前の日で見る
    for (const m of all) for (const { s } of sides.get(m)) if (!first.has(s.key) || m.date < first.get(s.key)) first.set(s.key, m.date);
    const rankOf = s => { const d = first.get(s.key), day = d && d <= base ? prevDay(d) : base; return view.ranks(day).get(s.key)?.rank ?? null; };
    const byArea = new Map(); for (const m of area) { const name = AREA.exec(label(m))?.[0] || AREA.exec(flat(m.tournament_original))?.[0] || '北海道'; if (!byArea.has(name)) byArea.set(name, []); byArea.get(name).push(m); }
    const areas = RC.SENBATSU_REGIONS.map(([name]) => name).filter(name => byArea.has(name)).map(name => {
      const id = `${year}-${kind}-${name}`, walkovers = WALKOVERS[id] || [], main = byArea.get(name).filter(m => !isSideGame(m)), list = entries(main, view, walkovers), duels = main.map(m => duel(m, view)), final = duels.filter(d => !d.draw && roundOf(d.m) === '決勝').at(-1) || null, champ = list.find(e => e.result === '優勝') || null;
      return { name, main, list, final, champ, bracket: champ && bracketOf(id, main, list, duels, view, walkovers) };
    });
    const cupId = `${year}-jingu`, cupWalkovers = WALKOVERS[cupId] || [], cup = jingu?.length ? { main: jingu, list: entries(jingu, view, cupWalkovers), duels: jingu.map(m => duel(m, view)) } : null;
    if (cup) { cup.champ = cup.list.find(e => e.result === '優勝') || null; cup.runner = cup.list.find(e => e.result === '準優勝') || null; cup.final = cup.duels.filter(d => !d.draw && roundOf(d.m) === '決勝').at(-1) || null; cup.bracket = cup.champ && bracketOf(cupId, jingu, cup.list, cup.duels, view, cupWalkovers); }
    // 地区大会に出た学校（代表決定戦だけの学校は、出ていないほうに入れる）。明治神宮大会だけに出る学校はない
    const reached = new Set(areas.flatMap(a => a.list.map(e => e.s.key))), top20 = computed.schools.filter(s => first.has(s.key) && rankOf(s) && rankOf(s) <= 20), bigDuels = [...area, ...(jingu || [])].map(m => duel(m, view));
    return {
      year, kind, slug: `${year}-${kind}`, view, start, end, base, rankOf, set, after: atTheTime.ranks(end), count: all.length, prefCount: (pref || []).length, areas, cup,
      upsets: upsetsOf(bigDuels), prefUpsets: prefUpsets(pref || [], view, rankOf, start), missed: missedOf([...(pref || []), ...area.filter(isSideGame)], reached, rankOf), top20: { n: top20.length, reached: count(top20, s => reached.has(s.key)) },
      risers: view.hindsight ? [] : risersOf(s => s.games.filter(g => set.has(g.match))),
      hits: [['都道府県大会', hitRate((pref || []).map(m => duel(m, view)))], ['地区大会', hitRate(area.map(m => duel(m, view)))], ...(cup ? [['明治神宮大会', hitRate(cup.duels)]] : [])].filter(([, h]) => h.n),
      // 北海道と東京の地区大会は、同じ都道府県の学校どうしなので、都道府県の比べものには入れない
      prefs: tally(areas.filter(a => a.name !== '北海道' && a.name !== '東京').flatMap(a => a.list), s => s.pref),
    };
  }
  // 出場校を、地区や都道府県ごとにまとめる。expected：勝つ確率の合計（見込みの勝ち数）
  function tally(list, keyOfSchool) {
    const map = new Map(); for (const e of list) { const k = keyOfSchool(e.s); if (!map.has(k)) map.set(k, { name: k, n: 0, w: 0, l: 0, d: 0, expected: 0 }); const t = map.get(k); t.n++; t.w += e.w; t.l += e.l; t.d += e.d; t.expected += sum(e.duels.filter(x => x.g.result !== 'D'), x => x.chance); }
    return [...map.values()].map(t => ({ ...t, diff: t.w - t.expected })).sort((a, b) => b.diff - a.diff || b.w - a.w);
  }

  // 登録の途中などで1つの大会の記事が作れなくても、サイト全体の更新は止めない。その記事だけ載せずに、build-static.mjs が GitHub の画面に注意を出す
  const failed = [], attempt = (name, make) => { try { return make(); } catch (error) { failed.push({ name, error }); return null; } };
  const facts = [], add = (year, kind, make) => { const f = attempt(`${year}年 ${KINDS[kind]}`, make); if (f) facts.push(f); }, isDone = main => main?.some(m => { const [a] = sides.get(m); return roundOf(m) === '決勝' && a.g.result !== 'D'; });
  for (const [year, p] of [...years].sort(([a], [b]) => a - b)) {
    const turn = [p.autumnPref, p.autumnArea].filter(Boolean).map(list => list[0].date).sort()[0] || null, next = years.get(year + 1), koryu = p.springMain?.some(m => /交流試合/.test(m.tournament_original));
    if (koryu) add(year, 'spring-koshien', () => ({ ...koshienFacts(year, 'spring-koshien', p.springMain, null, turn), slug: `${year}-koryu-shiai`, koryu: true })); else if (isDone(p.springMain)) add(year, 'spring-koshien', () => koshienFacts(year, 'spring-koshien', p.springMain));
    // 春季大会は、9つの地区大会の決勝がそろうか、夏の甲子園が始まったら載せる（中止になった地区大会があっても、夏には載る）
    if (p.springArea) add(year, 'spring', () => { const f = seasonFacts(year, 'spring', p.springPref, p.springArea, null, p.springMain?.at(-1).date || prevDay(p.springArea[0].date)); return count(f.areas, a => a.champ) >= 9 || p.summerMain ? f : null; });
    if (isDone(p.summerMain)) add(year, 'summer-koshien', () => koshienFacts(year, 'summer-koshien', p.summerMain, p.summerPref, turn));
    // 秋季大会は、明治神宮大会の決勝が終わるか、次の年の試合が始まったら載せる
    if (p.autumnArea && (isDone(p.jingu) || next)) add(year, 'autumn', () => seasonFacts(year, 'autumn', p.autumnPref, p.autumnArea, p.jingu, (p.summerMain || p.springMain).at(-1).date));
  }
  const factOf = (year, kind) => facts.find(f => f.year === year && f.kind === kind) || null;
  const nameOf = f => f.koryu ? '甲子園高校野球交流試合' : KINDS[f.kind], fullName = f => `${f.year}年 ${nameOf(f)}`, pathOf = f => `reviews/${f.slug}/`;

  // ---------- 2回目：文章と表にする ----------
  // 「準決勝で大阪桐蔭（大阪）に2-5で敗れました」
  const lossText = (e, full) => e.left ? `${e.left}を前に出場を辞退しました` : e.loss ? `${roundOf(e.loss.match)}で${full(computed.map.get(e.loss.opponentKey))}に${mark(e.loss)}で敗れました` : '';
  const winText = (e, full) => { const g = e.games.find(x => x.result === 'W'); return g ? `${roundOf(g.match)}で${full(computed.map.get(g.opponentKey))}に${mark(g)}で勝ちましたが、` : ''; };
  const hitText = h => { const diff = h.z >= 1 ? 'それより多く、順当な結果の多い大会でした' : h.z <= -1 ? 'それより少なく、番狂わせの多い大会でした' : 'ほぼ見込みどおりの結果でした'; return `${h.n}試合のうち、レーティングが上の学校が勝ったのは${h.won}試合（${share(h.won, h.n)}）です。勝つ確率から計算した見込みは${h.expected.toFixed(1)}試合で、${diff}。`; };
  // 平均。1500未満の学校が入っていると、平均から数字が分かってしまうので、除いて出す
  const average = list => { const open = list.filter(e => e.pre >= MIN); return `${Math.round(mean(open, e => e.pre))}${open.length < list.length ? `（${MIN}未満の学校を除く）` : ''}`; };
  const rankWord = r => r ? `全国${r}位` : `${MIN}未満`;
  const areaName = a => `${a.name}大会`;

  // 記録が始まった年の夏と秋は、数字が粗いことを、はじめに断る
  const earlyNote = f => f.year === firstYear && !f.view.hindsight ? `<p class="review-early">このサイトの記録は${firstYear}年の春から始まりました。この大会のころは1校あたりの試合が少なく、レーティングはまだ大まかな目安です。</p>` : '';
  // 記事の終わりの説明と、ほかの記事へのリンク
  function notes(f, k) {
    const rough = f.start < '2021-07-01' && !f.view.hindsight, items = [
      f.view.hindsight ? `このサイトの記録は${firstYear}年の春から始まるので、この大会の時点のレーティングはありません。代わりに、${firstYear}年の春と夏の全試合から計算したレーティングで、あとから見直しています。その後の夏の活躍も数字に入っている点に注意してください。` : 'レーティングは、いまの計算方法で2018年からの全試合を計算し直した、その時点の値です。当時このサイトに出ていた数字ではありません。計算方法や試合の記録を直すと、変わることがあります。',
      rough ? `記録は${firstYear}年の春から始まるので、この大会のころは1校あたりの試合が少なく、数字はいまより粗くなっています。` : '',
      `「勝つ確率」は、${f.view.hindsight ? 'あとから見直した' : '両校の試合前の'}レーティングと誤差の目安から計算した、勝率の目安です。`,
      [f, f.cup, ...(f.areas || [])].some(x => x?.bracket?.odds) ? `「優勝確率」は、開幕前のレーティングと実際の組み合わせから計算した目安です。レーティングには誤差があるので、各校の力を誤差の範囲で少しずつ変えながら${(DRAWS * 2).toLocaleString('en-US')}回計算し、平均しています。けが、体調、投手の疲れなどは考えていません。` : '',
      f.view.hindsight ? '' : '「伸び」は、大会の試合で増えたレーティングの合計です。',
      f.view.hindsight ? '' : `レーティングは、同じ地区や都道府県の学校の試合でも少し動きます。${f.turn ? `${monthDay(f.turn)}には、新しいチームに向けて全国の水準をそろえる、毎年の調整も入りました。` : ''}そのため、「開幕前」の数字と試合の表の数字は、その学校が試合をしていなくても違うことがあります。`,
      `レーティング${MIN}未満の学校の数字は公開していないので、「${MIN}未満」と書いています。学校名は、いまの名前です。`,
      '文章と表は、登録してある試合の結果から自動で作っています。',
    ].filter(Boolean);
    const same = facts.filter(x => x.kind === f.kind), at = same.indexOf(f), links = [[same[at - 1], '前の年'], [same[at + 1], '次の年']].filter(([x]) => x).map(([x, t]) => `<a href="${k.rel}${pathOf(x)}">${t}：${esc(fullName(x))}</a>`);
    const others = facts.filter(x => x.year === f.year && x !== f).map(x => `<a href="${k.rel}${pathOf(x)}">${esc(fullName(x))}</a>`);
    return `${k.section('about', 'この記事の数字について', `<ul class="review-notes">${items.map(t => `<li>${t}</li>`).join('')}</ul>
      <p><a href="${k.rel}#method">レーティングの計算方法</a></p>`)}
    <nav class="static-section review-more" aria-label="ほかの記事">
      <h2>ほかの大会の振り返り</h2>
      <p class="page-links">${[...links, ...others].join('')}<a href="${k.rel}reviews/">すべての記事を見る</a></p>
    </nav>`;
  }
  const hero = (f, k, lead, toc) => `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${k.rel}">トップ</a> › <a href="${k.rel}reviews/">大会の振り返り</a> › ${esc(fullName(f))}</nav>
    <section class="static-hero">
      <p class="eyebrow">TOURNAMENT REVIEW</p>
      <h1>${nb(`${f.year}年`)} ${nb(esc(nameOf(f)))}を${nb('レーティングで')}${nb('振り返る')}</h1>
      <p class="muted">${lead}</p>
      <nav class="page-links" aria-label="このページの内容">${toc.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</nav>
    </section>`;

  // 表：出場校。上から10校を出し、残りは開いて見る
  function entryTable(f, k, list) {
    const back = f.view.hindsight, row = e => `<tr${e.result === '優勝' ? ' class="is-champion"' : ''}><td>${e.order}</td><td class="static-school">${k.split(e.s)}${e.rank ? `<span class="static-sub">${rankWord(e.rank)}</span>` : ''}</td><td>${shown(e.pre)}</td><td>${e.result}</td>${back ? '' : `<td>${e.games.length ? `<span class="${e.gain > .5 ? 'delta-positive' : e.gain < -.5 ? 'delta-negative' : ''}">${signed(e.gain)}</span>` : '—'}</td>`}</tr>`;
    const heads = `<th>順</th><th>学校</th><th>${back ? '夏のあと' : '開幕前'}</th><th>結果</th>${back ? '' : '<th>増減</th>'}`;
    if (list.length <= 14) return k.table(heads, list.map(row), 'review-entries');
    return `${k.table(heads, list.slice(0, 10).map(row), 'review-entries')}
      <details class="review-all"><summary>残りの${list.length - 10}校も見る</summary>${k.table(heads, list.slice(10).map(row), 'review-entries')}</details>`;
  }
  // 夏の地方大会の試合は、その大会のトーナメント表を開けるようにする
  const eventOf = (k, m) => k.event(m, quals.pathFor(m));
  // when：全国順位がいつのものか（都道府県大会・地方大会の表だけ）
  const upsetRow = (k, when) => (d, i) => `<tr><td>${i + 1}</td><td class="static-school">${nb(`<span class="match-result-W">○</span> ${k.full(d.w.s)}`)} <strong>${d.score}</strong> ${nb(k.full(d.l.s))}<span class="static-sub">${when ? `敗れた学校は${when}に全国${d.rank}位` : `レーティング ${shown(d.w.before)} 対 ${shown(d.l.before)}`}</span><span class="static-sub static-narrow-only">${eventOf(k, d.m)}</span></td><td><strong>${pct(d.chance)}</strong></td><td class="static-wide static-event">${eventOf(k, d.m)}</td></tr>`;
  const UPSET_HEADS = '<th>順</th><th>試合</th><th>勝つ確率</th><th class="static-wide">大会</th>';
  // before(s)：大会前の全国順位
  const riserRow = (k, before, after) => (r, i) => { const a = before(r.s), b = after.get(r.s.key)?.rank, move = `${a ? `${a}位` : `${MIN}未満`} → ${b ? `${b}位` : `${MIN}未満`}`; return `<tr><td>${i + 1}</td><td class="static-school">${k.split(r.s)}<span class="static-sub static-narrow-only">${nb(k.wld(r))} · ${nb(`全国 ${move}`)}</span></td><td><strong class="delta-positive">${signed(r.gain)}</strong></td><td>${r.over}勝</td><td class="static-wide">${k.wld(r)}</td><td class="static-wide">${move}</td></tr>`; };
  const RISER_HEADS = '<th>順</th><th>学校</th><th>伸び</th><th>格上<span class="static-wide">に勝利</span></th><th class="static-wide">成績</th><th class="static-wide">全国順位</th>';
  const riserRule = (lead, risers, f) => `${lead}それまでの記録が${RISER_GAMES}試合に満たない学校と、大会前に${MIN}未満だった学校は除いています。${f.year === firstYear ? `${firstYear}年は記録が始まったばかりなので、対象は${risers.pool}校だけです。` : ''}`;
  const tallyTable = (k, name, list) => k.table(`<th>${name}</th><th>出場</th><th>成績</th><th><span class="static-wide">勝ち数の</span>見込み</th><th>差</th>`, list.map(t => `<tr><td>${esc(t.name)}</td><td>${t.n}校</td><td>${k.wld(t)}</td><td>${t.expected.toFixed(1)}勝</td><td><span class="${t.diff > .05 ? 'delta-positive' : t.diff < -.05 ? 'delta-negative' : ''}">${t.diff > 0 ? '+' : ''}${t.diff.toFixed(1)}</span></td></tr>`), 'review-tally');
  const missedTable = (k, list, when = '大会前') => k.table(`<th>${when}</th><th>学校</th><th>敗れた試合</th>`, list.map(x => `<tr><td>${x.rank}位</td><td class="static-school">${k.split(x.s)}</td><td class="static-event">${x.loss ? `${eventOf(k, x.loss.match)} ${nb(`<span class="match-result-L">●</span> ${x.loss.scored}-${x.loss.allowed} ${esc(x.loss.opponent)}`)}` : '地方大会の途中で出場を辞退'}</td></tr>`), 'review-missed');

  // トーナメント表の見方
  const bracketGuide = (b, plain = '') => `<p class="bracket-guide">勝った学校の線を濃くしています。<span class="nb"><i></i>は、</span>レーティングが下の学校が勝った試合です。${b.odds ? '学校名の横の％は、開幕前の優勝確率です。' : plain}線が合わさるところに触れると、勝った学校がその試合に勝つ確率が出ます。</p>`;

  // ---------- 甲子園の記事 ----------
  // 開幕前の優勝確率。確率の高い10校と優勝校を棒で見せ、全校の勝ち上がる確率は開いて見る
  function oddsSection(f, k) {
    const { list, champ } = f, n = list.length, order = [...list].sort((a, b) => a.oddsOrder - b.oddsOrder), best = order[0], most = best.reach[0];
    const row = e => `<tr${e === champ ? ' class="is-champion"' : ''}><td>${e.oddsOrder}</td><td class="static-school">${k.split(e.s)}</td><td class="review-share"><div><span><i style="width:${(e.reach[0] / most * 100).toFixed(1)}%"></i></span><strong>${reachText(e.reach[0])}</strong></div></td><td>${e.result}</td></tr>`;
    const all = e => `<tr${e === champ ? ' class="is-champion"' : ''}><td>${e.oddsOrder}</td><td class="static-school">${k.split(e.s)}<span class="static-sub static-narrow-only">${e.result}</span></td>${[3, 2, 1].map(d => `<td>${reachText(e.reach[d], 0)}</td>`).join('')}<td><strong>${reachText(e.reach[0])}</strong></td><td class="static-wide">${e.result}</td></tr>`;
    return k.section('odds', '開幕前の優勝確率', `${k.p(champ === best ? `優勝確率が${n}校の中で最も高かった${k.full(champ.s)}が、そのまま優勝しました。確率は${odds(most)}でした。` : `優勝した${k.full(champ.s)}の優勝確率は${odds(champ.reach[0])}で、${n}校中${champ.oddsOrder}番目でした。最も高かったのは${k.full(best.s)}の${pct(most)}です。${lossText(best, k.full)}。`, `確率の高い5校を合わせると${pct(sum(order.slice(0, 5), e => e.reach[0]))}でした。${n}校が同じ力なら、1校あたり${pct(1 / n)}になります。`)}
      ${k.table('<th>順</th><th>学校</th><th>優勝確率</th><th>結果</th>', order.filter(e => e.oddsOrder <= 10 || e === champ).map(row), 'review-odds')}
      <details class="review-all"><summary>全${n}校の勝ち上がり確率も見る</summary>${k.table('<th>順</th><th>学校</th><th>8強</th><th>4強</th><th>決勝</th><th>優勝</th><th class="static-wide">結果</th>', order.map(all), 'review-reach')}</details>
      <p class="footnote">${esc(slashDate(prevDay(f.start)))}の時点のレーティングと、組み合わせから計算した目安です。${f.bracket.redrawn ? '準々決勝と準決勝の相手は、勝ち残った学校の抽選で決まり、開幕前には分からないので、ありえる組み合わせを平均しています。' : ''}${f.walkovers.length ? '開幕してからの出場辞退は、考えに入れていません。' : ''}</p>`);
  }
  const bracketSection = (f, k, gone) => k.section('bracket', 'トーナメント表', `${bracketGuide(f.bracket, 'この大会は、開幕前のレーティングがないので、優勝確率は出していません。')}
      ${k.bracket(f.bracket, f.list)}${f.kind === 'summer-koshien' || gone ? `
      <p class="footnote">${f.kind === 'summer-koshien' ? '準々決勝からの組み合わせは、勝ち残った学校の抽選で決まったものです。' : ''}${gone}</p>` : ''}${f.pref?.cups.length ? `
      <p class="page-links"><a href="${k.rel}${quals.yearPath(f.year)}">${f.year}年の地方大会（${f.pref.cups.length}大会）のトーナメント表</a></p>` : ''}`);
  function koshienArticle(f) {
    const k = kit('../../'), { list, champ, runner, final, upsets, risers, hit, pref } = f, back = f.view.hindsight, n = list.length, name = nameOf(f), isSummer = f.kind === 'summer-koshien', when = back ? '夏のあとの' : '開幕前の';
    const top = list[0], low = list.at(-1), upset = upsets[0], pUpset = pref?.upsets[0], riser = risers[0], same = facts.filter(x => x.kind === f.kind && x.champ && !x.view.hindsight), least = Math.max(...same.map(x => x.champ.order));
    // 優勝校
    const road = champ.duels.filter(x => x.g.result !== 'D'), hard = [...road].sort((a, b) => a.chance - b.chance)[0], over = count(road, x => x.chance < .5), bye = f.walkovers.find(w => w[3] === champ.s.name);
    const orderText = champ.order === 1 ? '最も高いレーティングの学校が、そのまま頂点に立ちました。' : !back && same.length >= 5 && champ.order === least && count(same, x => x.champ.order === least) === 1 ? `${same[0].year}年以降の${name}では、最も低い順番からの優勝です。` : '';
    const summary = [
      k.p(`${k.full(champ.s)}が、決勝で${k.full(runner.s)}を${nb(final.score)}で破って優勝しました。`, `${when}レーティングは${shown(champ.pre)}で、出場${n}校の中で${champ.order}番目${champ.rank ? `（全国${champ.rank}位）` : ''}${champ.reach ? `、優勝確率は${pct(champ.reach[0])}` : ''}でした。`, orderText, springChampText(f, k)),
      k.p(top === champ ? `2番目に高かったのは${k.full(list[1].s)}の${shown(list[1].pre)}です。${lossText(list[1], k.full)}。` : `${when}レーティングが最も高かったのは${top.s === springChamp(f) ? '、春の甲子園で優勝した' : ''}${k.full(top.s)}の${shown(top.pre)}です。${lossText(top, k.full)}。`, `最も低かったのは${low.pre >= MIN ? `${k.full(low.s)}の${shown(low.pre)}` : `${k.full(low.s)}で、${MIN}未満`}です。${winText(low, k.full)}${lossText(low, k.full)}。`),
      upset ? k.p(`いちばんの番狂わせは、${roundOf(upset.m)}で${k.full(upset.w.s)}が${k.full(upset.l.s)}を${nb(upset.score)}で破った試合です。${esc(upset.w.s.name)}が勝つ確率は${pct(upset.chance)}でした。`, pUpset ? `地方大会では、全国${pUpset.rank}位だった${k.full(pUpset.l.s)}が、${k.full(pUpset.w.s)}に${mark(pUpset.l.g)}で敗れました（${esc(pUpset.w.s.name)}が勝つ確率は${pct(pUpset.chance)}）。` : '') : '',
      // あとから見直した大会は、その大会の試合も計算に入っていて「上の学校が勝った割合」が高く出るので、書かない
      back ? '' : k.p(`甲子園の試合でレーティングを最も伸ばしたのは、${riser.s === champ.s ? `優勝した${esc(champ.s.name)}` : k.full(riser.s)}の${signed(riser.gain)}です。`, hitText(hit)),
    ];
    const cards = [
      k.card('優勝', k.link(champ.s), `${esc(champ.s.pref)}・${back ? '夏のあと' : '開幕前'}は${n}校中${champ.order}番目${champ.reach ? `・${nb(`優勝確率 ${pct(champ.reach[0])}`)}` : ''}`),
      k.card(`${when}最高`, k.link(top.s), `${shown(top.pre)}・${top.result}`), k.card(`${when}最低`, k.link(low.s), `${shown(low.pre)}・${low.result}`),
      ...(upset ? [k.card('いちばんの番狂わせ', `${k.link(upset.w.s)}`, `${upset.score} ${esc(upset.l.s.name)}・${nb(`勝つ確率 ${pct(upset.chance)}`)}`)] : []),
      ...(back ? [] : [k.card('最も伸びた学校', k.link(riser.s), `${signed(riser.gain)}・${riser.result}`)]),
    ];
    const roadRows = road.map(x => ({ round: roundOf(x.m), html: `<tr><td>${roundOf(x.m)}</td><td class="static-school">${k.split(x.other)}<span class="static-sub">レーティング ${shown(f.view.before({ s: x.other, g: { before: x.g.opponentBefore } }))}</span></td><td>${x.g.scored}-${x.g.allowed}</td><td><strong>${pct(x.chance)}</strong></td></tr>` }));
    if (bye) roadRows.splice(roadRows.findIndex(r => r.round !== '1回戦'), 0, { html: `<tr><td>${bye[2]}</td><td class="static-school">${esc(bye[0])}（${esc(bye[1])}）</td><td>不戦勝</td><td>—</td></tr>` });
    // 出場校
    const best8 = list.filter(e => DEPTH.indexOf(e.result) >= 0 && DEPTH.indexOf(e.result) <= 3), topIn = count(list.slice(0, 8), e => best8.includes(e)), first = list.filter(e => !e.w && !e.left), gone = f.walkovers.map(([name, , round, other]) => `${esc(name)}は${round}を前に出場を辞退し、${esc(other)}が不戦勝になりました。`).join('');
    const rows = DEPTH.map(result => ({ name: result, items: list.filter(e => e.result === result).map(e => ({ s: e.s, v: e.pre, pick: e.order <= 8 })) })).filter(r => r.items.length);
    // 地区別
    const rare = count(upsets, d => d.chance < .3), regions = tally(list, s => RC.senbatsuRegion(s.pref)), good = regions[0], bad = regions.at(-1);
    // 好カード
    const cardsBig = [...f.duels].sort((a, b) => (b.a.before + b.b.before) - (a.a.before + a.b.before)).slice(0, 5);
    const toc = [...(f.bracket?.odds ? [['odds', '優勝確率']] : []), ...(f.bracket ? [['bracket', 'トーナメント表']] : []), ['road', '優勝校'], ['schools', '出場校'], ['upsets', '番狂わせ'], ...(back ? [] : [['risers', '伸びた学校']]), ...(pref ? [['missed', '届かなかった強豪']] : f.kind === 'spring-koshien' && !back ? [['autumn', '秋の優勝校']] : []), ['regions', '地区別'], ['big', '好カード']];
    const body = `${hero(f, k, `${period(f.start, f.end)}、出場${n}校・${f.main.length}試合。${pref ? `${dateParts(pref.start)[1]}月に始まった地方大会の${pref.list.length.toLocaleString('en-US')}試合も合わせて、` : ''}レーティングから見た大会の姿をまとめました。${back ? `${firstYear}年の春と夏の全試合から計算したレーティングで、あとから見直しています。` : ''}`, toc)}
    <div class="stats-row review-cards">${cards.join('')}</div>
    <section class="review-lead">${summary.join('')}${earlyNote(f)}</section>${f.bracket?.odds ? oddsSection(f, k) : ''}${f.bracket ? bracketSection(f, k, gone) : ''}${
      k.section('road', `${esc(champ.s.name)}の勝ち上がり`, `${k.p(bye ? `${bye[2]}は、相手の${esc(bye[0])}が出場を辞退したため、不戦勝でした。` : '', `いちばん勝つ確率が低かったのは、${roundOf(hard.m)}の${esc(hard.other.name)}戦の${pct(hard.chance)}です。`, over ? `${road.length}試合のうち${over}試合は、レーティングが上の相手でした。` : `${road.length}試合とも、相手よりレーティングが上でした。`)}
      ${k.table('<th>回戦</th><th>相手</th><th>スコア</th><th>勝つ確率</th>', roadRows.map(r => r.html), 'review-road')}`)}${
      k.section('schools', '出場校のレーティングと結果', `${k.p(`${when}上位8校のうち、ベスト8に残ったのは${topIn}校でした。`, `ベスト8の平均は${average(best8)}、最初の試合で敗れた${first.length}校の平均は${average(first)}です。`)}
      ${k.dots(rows, '点は1校。右にあるほどレーティングが高い学校です。点に触れると、学校名と数字が出ます。', `${when}上位8校`, 'そのほか')}
      ${entryTable(f, k, list)}
      <p class="footnote">${back ? '' : `開幕前：${esc(slashDate(prevDay(f.start)))}の時点のレーティング。`}学校名の下は、${back ? '夏の大会のあと' : 'そのとき'}の全国順位。${back ? '' : '増減：甲子園の試合で動いたレーティングの合計。'}${f.bracket ? '' : gone}</p>`)}${
      k.section('upsets', '番狂わせ', `${k.p(`甲子園では、レーティングが下の学校が勝った試合が${upsets.length}試合ありました。`, rare ? `そのうち${rare}試合は、勝つ確率が30%未満でした。` : '勝つ確率が30%未満だった学校の勝ちは、ありませんでした。')}
      ${k.table(UPSET_HEADS, upsets.slice(0, 5).map(upsetRow(k)), 'static-records')}${pref ? `
      <h3>地方大会の番狂わせ</h3>
      ${k.table(UPSET_HEADS, pref.upsets.slice(0, 8).map(upsetRow(k, '大会前')), 'static-records')}
      <p class="footnote">地方大会は、大会前に全国${UPSET_RANK}位以内だった学校が敗れた試合から選んでいます。それまでの記録が${gamesNeeded(pref.start)}試合に満たない学校の試合は除きます。</p>` : ''}`)}${back ? '' :
      k.section('risers', 'レーティングを伸ばした学校', `${k.p(`甲子園の試合だけで見ると、1位は${esc(riser.s.name)}の${signed(riser.gain)}です。`, 'レーティングが上の相手に勝つほど、大きく伸びます。')}
      ${k.table(RISER_HEADS, risers.slice(0, 5).map(e => ({ ...e, over: count(e.duels, x => x.g.result === 'W' && x.chance < .5) })).map(riserRow(k, s => list.find(e => e.s === s).rank, f.after)), 'static-records review-risers')}${pref ? `
      <h3>地方大会から通して伸びた学校</h3>
      ${k.table(RISER_HEADS, pref.risers.slice(0, f.year === firstYear ? 5 : 10).map(riserRow(k, pref.rankOf, f.after)), 'static-records review-risers')}` : ''}
      <p class="footnote">格上に勝利：試合の前のレーティングが上の相手に勝った数。全国順位は、${pref ? '甲子園だけの表は開幕前と閉幕後、通しの表は地方大会の前と甲子園の閉幕後' : '開幕前と閉幕後'}。${pref ? riserRule('通しの表では、', pref.risers, f) : ''}</p>`)}${pref ? missedSection(f, k) : ''}${f.kind === 'spring-koshien' && !back ? autumnSection(f, k) : ''}${
      k.section('regions', '地区別の成績', `${k.p(`勝つ確率から計算した見込みより、最も多く勝ったのは${esc(good.name)}（${k.wld(good)}、見込み${good.expected.toFixed(1)}勝）、最も少なかったのは${esc(bad.name)}（${k.wld(bad)}、見込み${bad.expected.toFixed(1)}勝）です。`)}
      ${tallyTable(k, '地区', regions)}
      <p class="footnote">見込み：1試合ごとの勝つ確率を足したもの。差がプラスなら、レーティングから見た期待より多く勝っています。</p>`)}${
      k.section('big', 'レーティングで見た好カード', `${k.p('両校のレーティングの平均が高かった順に、5試合を並べました。')}
      ${k.table('<th>試合</th><th>両校の平均</th><th class="static-wide">回戦</th>', cardsBig.map(d => `<tr><td class="static-school">${nb(`${d.draw ? '△' : '<span class="match-result-W">○</span>'} ${k.full(d.a.s)}`)} <strong>${d.a.g.scored}-${d.a.g.allowed}</strong> ${nb(k.full(d.b.s))}<span class="static-sub">レーティング ${shown(d.a.before)} 対 ${shown(d.b.before)}</span><span class="static-sub static-narrow-only">${roundOf(d.m)}</span></td><td><strong>${shown((d.a.before + d.b.before) / 2)}</strong></td><td class="static-wide">${roundOf(d.m)}<span class="static-sub">${esc(slashDate(d.m.date))}</span></td></tr>`), 'review-big')}`)}${notes(f, k)}`;
    return {
      ...head(f), body, section: 'reviews',
      title: `${fullName(f)}をレーティングで振り返る | 高校野球レーティング`,
      description: `${fullName(f)}をレーティングから振り返る記事。優勝した${champ.s.name}は${when}レーティングが${n}校中${champ.order}番目。${top === champ ? '' : `最も高かった${top.s.name}と、`}最も低かった${low.s.name}の結果、番狂わせ、${f.bracket?.odds ? '開幕前の優勝確率、' : ''}${f.bracket ? 'トーナメント表、' : ''}${back ? '' : '大会で伸びた学校、'}${pref ? '地方大会で敗れた強豪、' : ''}地区別の成績をまとめました。`,
    };
  }
  // 夏の記事に、春の甲子園の優勝校がどうなったかを添える
  const springChamp = f => f.pref ? factOf(f.year, 'spring-koshien')?.champ?.s || null : null;
  function springChampText(f, k) {
    const c = springChamp(f); if (!c) return '';
    if (c === f.champ.s) return '春の甲子園でも優勝していて、春夏連覇です。';
    if (c === f.list[0].s) return ''; // 開幕前にいちばん高かった学校として、このあとの文で書く
    const e = f.list.find(x => x.s === c); if (e) return `春の甲子園で優勝した${k.full(c)}は、${lossText(e, k.full)}。`;
    if ((LEFT_QUALIFIER[f.year] || []).some(x => keyOf(x) === c.key)) return `春の甲子園で優勝した${k.full(c)}は、地方大会の途中で出場を辞退しました。`;
    const set = new Set(f.pref.list), loss = c.games.filter(g => set.has(g.match) && g.result === 'L').at(-1); return loss ? `春の甲子園で優勝した${k.full(c)}は、${[esc(label(loss.match).replace(/^夏の/, '')), esc(stageLabel(loss.match))].filter(Boolean).join('の')}で${esc(loss.opponent)}に${mark(loss)}で敗れ、出場できませんでした。` : '';
  }
  // 夏：甲子園に届かなかった強豪
  function missedSection(f, k) {
    // cups：地方大会ごとのまとめ（qualifiers.mjs）。優勝校が、大会前のレーティングでその大会の何番目だったか
    const { pref } = f, { cups } = pref, last = Math.max(...cups.map(c => c.champ.order)), far = cups.filter(c => c.champ.order === last), cupName = c => `<a href="${k.rel}${c.path}">${esc(c.name)}大会</a>に出た${c.rows.length}校`;
    return k.section('missed', '甲子園に届かなかった強豪', `${k.p(`地方大会の前に全国20位以内だった${pref.top20.n}校のうち、甲子園に出たのは${pref.top20.reached}校でした。`, cups.length ? `${cups.length}の地方大会のうち、大会前のレーティングがいちばん高い学校が代表になったのは${count(cups, c => c.champ.order === 1)}大会です${cups.every(c => c.champ.reach) ? `（優勝確率からの見込みは${sum(cups, c => c.rows[0].reach[0]).toFixed(1)}大会）` : ''}。` : '', last <= 1 || f.year === firstYear ? '' : far.length === 1 ? `最も低い順番から代表になったのは${k.full(far[0].champ.s)}で、${cupName(far[0])}の中で${last}番目でした。` : `最も低い順番から代表になったのは${far.map(c => k.full(c.champ.s)).join('と')}で、それぞれ${far.map(cupName).join('、')}の中で${last}番目でした。`)}
      ${missedTable(k, pref.missed.slice(0, 10))}
      <p class="footnote">地方大会の前（${esc(slashDate(pref.base))}）の全国順位が高い順に10校。地方大会の試合で、レーティングが上の学校が勝った割合は${share(pref.hit.won, pref.hit.n)}でした（見込みは${share(pref.hit.expected, pref.hit.n)}）。</p>`);
  }
  // 春：前の年の秋の地区大会で優勝した学校の結果と、出場しなかった上位校
  function autumnSection(f, k) {
    const autumn = factOf(f.year - 1, 'autumn'); if (!autumn) return '';
    const of = new Map(f.list.map(e => [e.s.key, e])), ranks = f.view.ranks(prevDay(f.start)), rows = autumn.areas.filter(a => a.champ), out = rows.map(a => of.get(a.champ.s.key)), absent = computed.schools.filter(s => !s.isJoint && ranks.get(s.key)?.rank <= 50 && !of.has(s.key)).sort((a, b) => ranks.get(a.key).rank - ranks.get(b.key).rank).slice(0, 8);
    const best = count(out, e => e && DEPTH.indexOf(e.result) >= 0 && DEPTH.indexOf(e.result) <= 3), cupChamp = autumn.cup?.champ, cupEntry = cupChamp && of.get(cupChamp.s.key);
    const autumnOf = s => { for (const a of autumn.areas) { const e = a.list.find(x => x.s === s); if (e) return `${areaName(a)} ${e.result}`; } const g = s.games.filter(g => g.match.date.startsWith(`${f.year - 1}-`) && typeOf(g.match) === 'autumn_qualifier'), loss = g.filter(x => x.result === 'L').at(-1); return loss ? `${label(loss.match)} ${stageLabel(loss.match)}敗退` : g.length ? `${label(g.at(-1).match)}まで` : '秋の記録なし'; };
    return k.section('autumn', `${nb('秋の地区大会の優勝校と、')}${nb('出場しなかった上位校')}`, `${k.p(`前の年の秋に地区大会で優勝した${rows.length}校のうち、ベスト8に残ったのは${best}校でした。`, cupEntry ? `秋の明治神宮大会で優勝した${k.full(cupChamp.s)}は、${cupEntry.result === '優勝' ? '春も優勝しました' : lossText(cupEntry, k.full)}。` : '')}
      ${k.table('<th>地区</th><th>秋の優勝校</th><th>開幕前</th><th>春の結果</th>', rows.map((a, i) => `<tr><td>${esc(a.name)}</td><td class="static-school">${k.split(a.champ.s)}</td><td>${out[i] ? `${out[i].order}番目` : '—'}</td><td>${out[i] ? out[i].result : '出場なし'}</td></tr>`), 'review-autumn')}
      <h3>出場しなかった全国上位の学校</h3>
      ${k.table('<th>開幕前</th><th>学校</th><th>秋の成績</th>', absent.map(s => `<tr><td>${ranks.get(s.key).rank}位</td><td class="static-school">${k.split(s)}</td><td class="static-event">${esc(autumnOf(s))}</td></tr>`), 'review-missed')}
      <p class="footnote">センバツの出場校は、秋の大会の成績などをもとに選ばれます。開幕前のレーティングが全国50位以内で、出場しなかった学校を上から最大8校並べています。</p>`);
  }

  // ---------- 2020年の交流試合 ----------
  function koryuArticle(f) {
    const k = kit('../../'), { list, upsets, risers, hit } = f, n = list.length, top = list[0], low = list.at(-1), upset = upsets[0], riser = risers[0];
    const result = e => { const g = e.games[0]; return `${full1(e.games[0], k)}に${mark(g)}で${g.result === 'W' ? '勝ちました' : g.result === 'L' ? '敗れました' : '引き分けました'}`; };
    const games = [...f.duels].sort((a, b) => (a.m.date < b.m.date ? -1 : a.m.date > b.m.date ? 1 : 0)), regions = tally(list, s => RC.senbatsuRegion(s.pref));
    const rows = [['勝った学校', 'W'], ['敗れた学校', 'L']].map(([name, r]) => ({ name, items: list.filter(e => e.games[0].result === r).map(e => ({ s: e.s, v: e.pre, pick: e.order <= 8 })) })).filter(r => r.items.length);
    const body = `${hero(f, k, `${period(f.start, f.end)}、出場${n}校・${f.main.length}試合。中止になった春の甲子園の出場校が、甲子園で1試合ずつ戦いました。`, [['games', '全試合'], ['schools', '出場校'], ['upsets', '番狂わせ'], ['regions', '地区別']])}
    <div class="stats-row review-cards">${[k.card('開幕前の最高', k.link(top.s), `${shown(top.pre)}・${MARKS[top.games[0].result]}`), k.card('開幕前の最低', k.link(low.s), `${shown(low.pre)}・${MARKS[low.games[0].result]}`), k.card('いちばんの番狂わせ', k.link(upset.w.s), `${upset.score} ${esc(upset.l.s.name)}・${nb(`勝つ確率 ${pct(upset.chance)}`)}`), k.card('最も伸びた学校', k.link(riser.s), signed(riser.gain)), k.card('上の学校の勝ち', `${hit.won}試合`, `${hit.n}試合のうち（${share(hit.won, hit.n)}）`)].join('')}</div>
    <section class="review-lead">${[
      k.p('2020年は、新型コロナウイルスの影響で春と夏の甲子園が中止になりました。', `この交流試合は、春の甲子園に出るはずだった${n}校が、8月に1試合ずつ戦ったものです。勝ち上がりはないので、優勝校はありません。`),
      k.p(`開幕前のレーティングが最も高かったのは${k.full(top.s)}の${shown(top.pre)}（全国${top.rank}位）で、${result(top)}。`, `最も低かったのは${k.full(low.s)}の${shown(low.pre)}で、${result(low)}。`),
      k.p(`いちばんの番狂わせは、${k.full(upset.w.s)}が${k.full(upset.l.s)}を${nb(upset.score)}で破った試合です。${esc(upset.w.s.name)}が勝つ確率は${pct(upset.chance)}でした。`, hitText(hit)),
    ].join('')}</section>${
      k.section('games', '全試合', `${k.table('<th>日付</th><th>試合</th><th>勝つ確率</th>', games.map(d => `<tr><td>${esc(slashDate(d.m.date).slice(5))}</td><td class="static-school">${nb(`${d.draw ? '△' : '<span class="match-result-W">○</span>'} ${k.full(d.a.s)}`)} <strong>${d.a.g.scored}-${d.a.g.allowed}</strong> ${nb(k.full(d.b.s))}<span class="static-sub">レーティング ${shown(d.a.before)} 対 ${shown(d.b.before)}</span></td><td><strong>${pct(d.a.chance)}</strong></td></tr>`), 'review-koryu')}
      <p class="footnote">勝つ確率：勝った学校の、試合の前の値です。${f.turn ? `レーティングは、初日の${monthDay(f.turn)}に毎年の調整が入ったので、「開幕前」の数字より低めになっています。` : ''}</p>`)}${
      k.section('schools', '出場校のレーティング', `${k.dots(rows, '点は1校。右にあるほどレーティングが高い学校です。点に触れると、学校名と数字が出ます。', '開幕前の上位8校', 'そのほか')}
      ${entryTable(f, k, list.map(e => ({ ...e, result: MARKS[e.games[0].result] })))}
      <p class="footnote">開幕前：${esc(slashDate(prevDay(f.start)))}の時点のレーティング。学校名の下は、そのときの全国順位。増減：交流試合で動いたレーティング。</p>`)}${
      k.section('upsets', '番狂わせ', `${k.p(`レーティングが下の学校が勝った試合は、${upsets.length}試合ありました。`)}
      ${k.table(UPSET_HEADS, upsets.slice(0, 5).map(upsetRow(k)), 'static-records')}`)}${
      k.section('regions', '地区別の成績', `${tallyTable(k, '地区', regions)}
      <p class="footnote">見込み：1試合ごとの勝つ確率を足したもの。差がプラスなら、レーティングから見た期待より多く勝っています。</p>`)}${notes(f, k)}`;
    return { ...head(f), body, section: 'reviews', title: `${fullName(f)}をレーティングで振り返る | 高校野球レーティング`, description: `中止になった春の甲子園の出場校が戦った、${fullName(f)}の全${f.main.length}試合をレーティングから振り返る記事。開幕前に最も高かった${top.s.name}と最も低かった${low.s.name}の結果、番狂わせ、地区別の成績を掲載。` };
  }
  const MARKS = { W: '勝ち', L: '負け', D: '引き分け' }, full1 = (g, k) => k.full(computed.map.get(g.opponentKey));

  // ---------- 春季大会・秋季大会の記事 ----------
  function seasonArticle(f) {
    const k = kit('../../'), { areas, cup, upsets, risers, missed } = f, back = f.view.hindsight, isAutumn = f.kind === 'autumn', when = back ? '夏のあとの' : '開幕前の', done = areas.filter(a => a.champ);
    // 本命が勝った大会と、最も低い順番から優勝した学校
    const straight = count(done, a => a.champ.order === 1), place = a => a.champ.order / a.list.length, lowest = Math.max(...done.map(place)), far = done.filter(a => place(a) === lowest), placeText = a => `${areaName(a)}の${a.list.length}校中${a.champ.order}番目`;
    // 北海道と東京の地区大会は、同じ都道府県の学校どうしなので、ほかの地区大会の出場校とは比べない
    const wide = areas.filter(a => a.name !== '北海道' && a.name !== '東京'), wideList = wide.flatMap(a => a.list.map(e => ({ ...e, area: a }))).sort((a, b) => b.pre - a.pre), top = areas.flatMap(a => a.list.map(e => ({ ...e, area: a }))).sort((a, b) => b.pre - a.pre)[0], low = wideList.at(-1);
    const upset = upsets[0], pUpset = f.prefUpsets[0], riser = risers[0], moved = r => { const a = f.rankOf(r.s), b = f.after.get(r.s.key)?.rank; return a && b && b < a ? `、全国順位は${a}位から${b}位に上がりました` : 'です'; };
    const areaCount = `${tsu(areas.length)}地区大会`, stageOfUpset = d => `${label(d.m).replace(/^[春秋]季/, '')}の${roundOf(d.m)}`, lost = isAutumn ? [] : SPRING_AREAS.filter(name => !areas.some(a => a.name === name));
    const summary = [
      cup?.champ ? k.p(`秋を締めくくる明治神宮大会は、${k.full(cup.champ.s)}が決勝で${k.full(cup.runner.s)}を${nb(cup.final.score)}で破って優勝しました。`, `開幕前のレーティングは${shown(cup.champ.pre)}で、出場${cup.list.length}校の中で${cup.champ.order}番目${cup.champ.rank ? `（全国${cup.champ.rank}位）` : ''}${cup.champ.reach ? `、優勝確率は${pct(cup.champ.reach[0])}` : ''}でした。`) : isAutumn ? k.p(CANCELLED.has(`${f.year}-jingu`) ? '新型コロナウイルスの影響で明治神宮大会が中止になり、秋は地区大会までで終わりました。' : '明治神宮大会の記録は、まだありません。') : '',
      k.p(straight ? `${areaCount}のうち、${when}レーティングが出場校でいちばん高い学校が優勝したのは${straight}大会です。` : `${areaCount}のうち、${when}レーティングが出場校でいちばん高い学校が優勝した大会は、ありませんでした。`, done.length && done.every(a => a.bracket?.odds) ? `開幕前の優勝確率を足した見込みは、${sum(done, a => a.list[0].reach[0]).toFixed(1)}大会でした。` : '', far[0]?.champ.order > 1 ? `出場校の中で最も下の位置から優勝したのは${far.map(a => k.full(a.champ.s)).join('と')}で、${far.length > 1 ? 'それぞれ' : ''}${far.map(placeText).join('、')}でした。` : '', lost.length ? `${lost.join('・')}大会は、この年の記録がありません。` : ''),
      k.p(koshienChampText(f, k)),
      k.p(upset ? `${isAutumn && cup ? '地区大会と明治神宮大会' : '地区大会'}でいちばんの番狂わせは、${stageOfUpset(upset)}で${k.full(upset.w.s)}が${k.full(upset.l.s)}を${nb(upset.score)}で破った試合です。${esc(upset.w.s.name)}が勝つ確率は${pct(upset.chance)}でした。` : '', pUpset ? `都道府県大会では、${back ? '夏のあとに' : '大会前に'}全国${pUpset.rank}位だった${k.full(pUpset.l.s)}が、${k.full(pUpset.w.s)}に${mark(pUpset.l.g)}で敗れました（${esc(pUpset.w.s.name)}が勝つ確率は${pct(pUpset.chance)}）。` : ''),
      riser ? k.p(`${f.year === firstYear ? `それまでの記録が${RISER_GAMES}試合以上ある学校の中で、` : ''}${isAutumn ? 'この秋' : 'この春'}にレーティングを最も伸ばしたのは${k.full(riser.s)}です。`, `${k.wld(riser)}で${signed(riser.gain)}${moved(riser)}。`) : '',
    ];
    const cards = [
      ...(cup?.champ ? [k.card('明治神宮大会 優勝', k.link(cup.champ.s), `${esc(cup.champ.s.pref)}・開幕前は${cup.list.length}校中${cup.champ.order}番目`)] : [k.card('本命が優勝した地区大会', `${straight}大会`, `${areas.length}大会のうち`)]),
      k.card('地区大会で最高', k.link(top.s), `${shown(top.pre)}・${nb(areaName(top.area))} ${nb(top.result)}`), k.card('地区大会で最低', k.link(low.s), `${shown(low.pre)}・${nb(areaName(low.area))} ${nb(low.result)}`),
      ...(upset ? [k.card('いちばんの番狂わせ', k.link(upset.w.s), `${upset.score} ${esc(upset.l.s.name)}・${nb(`勝つ確率 ${pct(upset.chance)}`)}`)] : []),
      ...(riser ? [k.card('最も伸びた学校', k.link(riser.s), `${signed(riser.gain)}・${k.wld(riser)}`)] : []),
    ];
    const toc = [...(cup ? [['jingu', '明治神宮大会']] : []), ['areas', '地区大会'], ['upsets', '番狂わせ'], ...(risers.length ? [['risers', '伸びた学校']] : []), ['missed', '早く敗れた上位校'], ['prefs', '都道府県別'], ...(back ? [] : [['top', '大会後の上位校']])];
    const jinguHtml = !cup ? '' : k.section('jingu', '明治神宮大会', `${k.p(`出場${cup.list.length}校を、${when}レーティングの順に並べました。`, cup.bracket?.odds ? (() => { const best = cup.list.find(e => e.oddsOrder === 1); return best === cup.champ ? `開幕前の優勝確率が最も高かった${esc(best.s.name)}（${pct(best.reach[0])}）が、そのまま優勝しました。` : `開幕前の優勝確率が最も高かったのは${esc(best.s.name)}の${pct(best.reach[0])}で、優勝した${esc(cup.champ.s.name)}は${pct(cup.champ.reach[0])}（${cup.champ.oddsOrder}番目）でした。`; })() : '')}
      ${entryTable(f, k, cup.list)}
      <p class="footnote">開幕前：${esc(slashDate(prevDay(cup.main[0].date)))}の時点のレーティング。学校名の下は、そのときの全国順位。増減：明治神宮大会の試合で動いたレーティングの合計。</p>${cup.bracket ? `
      <h3>トーナメント表</h3>
      ${bracketGuide(cup.bracket)}
      ${k.bracket(cup.bracket, cup.list)}` : ''}`);
    const champRow = a => { const c = a.champ, r0 = c && f.rankOf(c.s), r1 = f.after.get(c?.s.key)?.rank, move = `${r0 ? `${r0}位` : `${MIN}未満`} → ${r1 ? `${r1}位` : `${MIN}未満`}`; return c ? `<tr><td>${esc(a.name)}</td><td class="static-school">${k.split(c.s)}<span class="static-sub">決勝 ${a.final.score} ${esc(a.final.l.s.name)}</span>${back ? '' : `<span class="static-sub static-narrow-only">${nb(`全国 ${move}`)}</span>`}</td><td>${c.order}番目<span class="static-sub">${a.list.length}校中</span></td>${back ? '' : `<td>${c.reach ? `<strong>${reachText(c.reach[0])}</strong>` : '—'}</td><td class="static-wide">${move}</td>`}</tr>` : `<tr><td>${esc(a.name)}</td><td colspan="${back ? 2 : 4}">決勝の記録がありません</td></tr>`; };
    const endRow = a => { const hi = a.list[0], lo = a.list.at(-1), cell = e => `<td class="static-school">${k.split(e.s)}<span class="static-sub">${shown(e.pre)}（${e.result}）</span></td>`; return `<tr><td>${esc(a.name)}</td>${cell(hi)}${cell(lo)}</tr>`; };
    const body = `${hero(f, k, `${period(f.start, f.end)}、${f.count.toLocaleString('en-US')}試合。都道府県大会と${areaCount}${cup ? '、明治神宮大会' : ''}を、レーティングから見直しました。${back ? `${firstYear}年の春と夏の全試合から計算したレーティングを使っています。` : ''}`, toc)}
    <div class="stats-row review-cards">${cards.join('')}</div>
    <section class="review-lead">${summary.join('')}${earlyNote(f)}</section>${jinguHtml}${
      k.section('areas', '地区大会の優勝校と出場校', `${k.table(`<th>地区</th><th>優勝</th><th>${back ? '夏のあと' : '開幕前'}</th>${back ? '' : '<th>優勝確率</th><th class="static-wide">全国順位</th>'}`, areas.map(champRow), 'review-champs')}
      <p class="footnote">${back ? '夏のあと：出場校をレーティング順に並べたときの順番。' : `開幕前：出場校をレーティング順に並べたときの順番。優勝確率：その地区大会が開幕する前の確率。全国順位：${isAutumn ? '秋' : '春'}の大会の前と、すべて終わったあと。${springCaution(f)}`}</p>
      ${areas.some(a => a.bracket) ? `<h3>地区大会のトーナメント表</h3>
      ${bracketGuide(areas.find(a => a.bracket).bracket)}
      ${areas.filter(a => a.bracket).map(a => `<details class="review-all"><summary>${esc(areaName(a))}（${a.list.length}校・優勝 ${esc(a.champ.s.name)}）</summary>${k.bracket(a.bracket, a.list)}</details>`).join('\n      ')}` : ''}
      <h3>出場校のレーティング</h3>
      ${k.dots(areas.map(a => ({ name: esc(a.name), items: a.list.map(e => ({ s: e.s, v: e.pre, pick: e === a.champ })) })), '点は1校。右にあるほどレーティングが高い学校です。点に触れると、学校名と数字が出ます。', '優勝校', 'そのほかの出場校')}
      ${k.table('<th>地区</th><th>最も高い学校</th><th>最も低い学校</th>', areas.map(endRow), 'review-ends')}
      <p class="footnote">北海道${isAutumn ? 'と東京の地区大会は、その都道府県' : 'の地区大会は、道内'}の学校だけで戦うので、ほかの地区より低い学校も出ます。上の「地区大会で最低」は、${isAutumn ? 'この2つ' : '北海道'}を除いて選びました。</p>`)}${
      k.section('upsets', '番狂わせ', `<h3>地区大会${cup ? '・明治神宮大会' : ''}</h3>
      ${k.table(UPSET_HEADS, upsets.slice(0, 5).map(upsetRow(k)), 'static-records')}
      <h3>都道府県大会</h3>
      ${k.table(UPSET_HEADS, f.prefUpsets.slice(0, 8).map(upsetRow(k, back ? '夏のあと' : '大会前')), 'static-records')}
      <p class="footnote">都道府県大会は、${back ? '夏のあと' : '大会前'}に全国${UPSET_RANK}位以内だった学校が敗れた試合から選んでいます。${back ? '' : `それまでの記録が${gamesNeeded(f.start)}試合に満たない学校の試合は除きます。`}</p>
      ${back ? '' : `${k.table('<th>大会</th><th>試合</th><th>上の学校が勝った割合</th><th>見込み</th>', f.hits.map(([t, h]) => `<tr><td>${t}</td><td>${h.n.toLocaleString('en-US')}</td><td><strong>${share(h.won, h.n)}</strong></td><td>${share(h.expected, h.n)}</td></tr>`), 'review-hits')}
      <p class="footnote">見込み：1試合ごとの勝つ確率から計算した割合。引き分けは除きます。</p>`}`)}${risers.length ? k.section('risers', 'レーティングを伸ばした学校', `${k.table(RISER_HEADS, risers.slice(0, 10).map(riserRow(k, f.rankOf, f.after)), 'static-records review-risers')}
      <p class="footnote">伸び：${isAutumn ? '秋' : '春'}の公式戦で増えたレーティングの合計${isAutumn ? '' : '（春の甲子園は含みません）'}。格上に勝利：試合の前のレーティングが上の相手に勝った数。全国順位：大会前と、${isAutumn ? '秋' : '春'}の大会がすべて終わったあと。${riserRule('', risers, f)}</p>`) : ''}${
      k.section('missed', '都道府県大会で敗れた上位校', `${k.p(`${back ? '夏のあとに' : '大会前に'}全国20位以内だった学校のうち、地区大会に進んだのは${f.top20.reached}校、進めなかったのは${f.top20.n - f.top20.reached}校でした。`)}
      ${missedTable(k, missed.slice(0, 10), back ? '夏のあと' : '大会前')}
      <p class="footnote">${back ? '夏のあとの全国順位が高い順に10校。' : `大会前の全国順位が高い順に10校。大会前の順位は、${esc(slashDate(f.base))}のものです。それより早く${isAutumn ? '秋' : '春'}の大会が始まった学校は、最初の試合の前の日のものなので、同じ順位が並んだり、20位以内がちょうど20校にならなかったりします。`}</p>`)}${
      k.section('prefs', '地区大会で見込みより勝った都道府県', `${tallyTable(k, '都道府県', f.prefs.slice(0, 8))}
      <p class="footnote">見込み：1試合ごとの勝つ確率を足したもの。差が大きい順に8つ。北海道${isAutumn ? 'と東京' : ''}は、地区大会が同じ都道府県どうしの試合なので除いています。</p>`)}${back ? '' : topSection(f, k, isAutumn)}${notes(f, k)}`;
    return {
      ...head(f), body, section: 'reviews', title: `${fullName(f)}をレーティングで振り返る | 高校野球レーティング`,
      description: `${fullName(f)}（都道府県大会・地区大会${cup ? '・明治神宮大会' : ''}）をレーティングから振り返る記事。${cup?.champ ? `明治神宮大会で優勝${riser?.s === cup.champ.s ? 'し、レーティングも最も伸ばし' : 'し'}た${cup.champ.s.name}、` : ''}${areas.length}地区の優勝校と${when}順番、番狂わせ${riser && riser.s !== cup?.champ?.s ? `、最も伸びた${riser.s.name}` : ''}、地区大会のトーナメント表、都道府県大会で敗れた上位校を数字でまとめました。`,
    };
  }
  // 春の地区大会は、いちばん高い学校が見込みほど優勝していない。続いているあいだは、確率が高めに出ていると断る
  function springCaution(f) {
    if (f.kind !== 'spring') return '';
    const known = facts.filter(x => x.kind === 'spring').flatMap(x => x.areas).filter(a => a.champ && a.bracket?.odds), p = known.map(a => a.list[0].reach[0]), won = count(known, a => a.champ.order === 1), expected = sum(p);
    return known.length >= 20 && (won - expected) / Math.sqrt(sum(p, x => x * (1 - x))) <= -1 ? `春の地区大会は、いちばん高い学校の優勝が、${known.length}大会で${won}回と、見込みの${expected.toFixed(1)}回より少なくなっています。春の優勝確率は、上位の学校で高めに出ていると見てください。` : '';
  }
  // その年の甲子園（秋の記事では夏、春の記事では春）で優勝した学校が、この大会でどうなったか
  function koshienChampText(f, k) {
    const isAutumn = f.kind === 'autumn', c = factOf(f.year, isAutumn ? 'summer-koshien' : 'spring-koshien')?.champ?.s; if (!c) return '';
    const lead = `${isAutumn ? '夏' : '春'}の甲子園で優勝した${k.full(c)}は、`, at = [...(f.cup ? [['明治神宮大会', f.cup.list]] : []), ...f.areas.map(a => [areaName(a), a.list])].map(([name, list]) => [name, list.find(e => e.s === c)]).find(([, e]) => e);
    if (at) return `${lead}${at[1].result === '優勝' ? `${at[0]}でも優勝しました` : at[1].loss ? `${at[0]}の${lossText(at[1], k.full)}` : `${at[0]}に出場しました`}。`;
    const loss = c.games.filter(g => f.set.has(g.match) && g.result === 'L').at(-1); return loss ? `${lead}${[esc(label(loss.match).replace(/^[春秋]季/, '')), esc(stageLabel(loss.match))].filter(Boolean).join('の')}で${k.full(computed.map.get(loss.opponentKey))}に${mark(loss)}で敗れ、地区大会に進めませんでした。` : '';
  }
  function topSection(f, k, isAutumn) {
    const list = computed.schools.filter(s => f.after.get(s.key)?.rank <= 10).sort((a, b) => f.after.get(a.key).rank - f.after.get(b.key).rank), next = isAutumn && factOf(f.year + 1, 'spring-koshien');
    return k.section('top', `${nb(`${isAutumn ? '秋' : '春'}の大会が終わったあとの`)}${nb('全国上位10校')}`, `${k.table('<th>順位</th><th>学校</th><th>レーティング</th><th>大会前の順位</th>', list.map(s => { const a = f.after.get(s.key), b = f.rankOf(s); return `<tr><td>${a.rank}</td><td class="static-school">${k.split(s)}</td><td>${shown(a.rating)}</td><td>${b ? RC.pastRankHtml(a.rank, b, '位') : `${MIN}未満`}</td></tr>`; }), 'review-top')}
      <p class="footnote">大会前の順位は、${esc(slashDate(f.base))}のものです。それより早く${isAutumn ? '秋' : '春'}の大会が始まった学校は、最初の試合の前の日のものなので、同じ順位が並ぶことがあります。</p>
      ${next ? `<p><a href="${k.rel}${pathOf(next)}">翌年の${esc(nameOf(next))}の振り返りを読む</a></p>` : isAutumn && !years.get(f.year + 1) ? `<p><a href="${k.rel}senbatsu/">センバツに向けた、地区別のレーティング上位校</a></p>` : ''}`);
  }

  const head = f => ({ kind: f.kind, year: f.year, path: pathOf(f), rel: '../../', end: f.end, crumbs: [['トップ', ''], ['大会の振り返り', 'reviews/'], [fullName(f)]], priority: '0.7' });
  const write = f => f.koryu ? koryuArticle(f) : f.kind === 'spring' || f.kind === 'autumn' ? seasonArticle(f) : koshienArticle(f);
  // 作れない記事があったら外して、書き直す（ほかの記事に、外した記事へのリンクが残らないように）
  let articles = []; for (let left = -1; left !== facts.length;) { left = facts.length; articles = facts.slice().map(f => { const a = attempt(fullName(f), () => write(f)); if (!a) facts.splice(facts.indexOf(f), 1); return a; }).filter(Boolean); }

  // ---------- 記事の一覧 ----------
  function indexPage() {
    const k = kit('../'), latest = facts.at(-1), cups = facts.filter(f => f.champ), judged = cups.filter(f => !f.view.hindsight);
    const rise = f => f.risers[0] && `最も伸びた学校 ${nb(`${esc(f.risers[0].s.name)} ${signed(f.risers[0].gain)}`)}`, shock = f => f.upsets[0] ? `番狂わせ ${nb(`${esc(f.upsets[0].w.s.name)} ${f.upsets[0].score}`)} ${nb(esc(f.upsets[0].l.s.name))}` : '';
    const line = f => f.koryu ? ['春の甲子園の出場校が1試合ずつ', shock(f)] : f.champ ? [`優勝 ${esc(f.champ.s.name)}`, `${f.view.hindsight ? '夏のあと' : '開幕前'}は${f.list.length}校中${f.champ.order}番目`]
      : [f.cup?.champ ? `明治神宮大会 優勝 ${nb(esc(f.cup.champ.s.name))}` : f.kind === 'autumn' ? `明治神宮大会は${CANCELLED.has(`${f.year}-jingu`) ? '中止' : '記録なし'}` : rise(f) || `${tsu(f.areas.length)}地区大会`, f.kind === 'autumn' ? rise(f) || shock(f) : shock(f)];
    const cell = (year, kind) => {
      const f = factOf(year, kind); if (f) { const [a, b] = line(f); return `<a class="review-item" href="${k.rel}${pathOf(f)}"><strong>${esc(nameOf(f))}</strong><span>${a}</span><small>${b}</small></a>`; }
      return CANCELLED.has(`${year}-${kind}`) ? `<div class="review-item is-none"><strong>${KINDS[kind]}</strong><span>中止</span></div>` : '';
    };
    const yearList = [...new Set([...facts.map(f => f.year), ...quals.years])].sort((a, b) => b - a), first = count(judged, f => f.champ.order === 1), in5 = count(judged, f => f.champ.order <= 5), lowest = [...judged].sort((a, b) => b.champ.order - a.champ.order)[0], biggest = [...judged].filter(f => f.upsets[0]).sort((a, b) => a.upsets[0].chance - b.upsets[0].chance)[0];
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${k.rel}">トップ</a> › 大会の振り返り</nav>
    <section class="static-hero">
      <p class="eyebrow">TOURNAMENT REVIEWS</p>
      <h1>${nb('高校野球')}${nb('大会の振り返り')}</h1>
      <p class="muted">${firstYear}年からの春と夏の甲子園、春季大会、秋季大会を、レーティングから振り返る記事です。優勝校は開幕前に何番目だったか、最も高かった学校と低かった学校はどうなったか、番狂わせはどの試合か、どの学校が伸びたかを、大会ごとにまとめています。開幕前の優勝確率と、トーナメント表も載せています。夏の甲子園の地方大会は、全部の大会のトーナメント表があります。</p>
      <nav class="page-links" aria-label="このページの内容"><a href="${k.rel}${pathOf(latest)}">いちばん新しい記事：${esc(fullName(latest))}</a><a href="${k.rel}summer/">夏の甲子園の予想</a>${judged.length ? '<a href="#compare">甲子園の大会を比べる</a>' : ''}</nav>
    </section>${yearList.map(y => `
    <section id="y${y}" class="static-section">
      <h2>${y}年</h2>
      <div class="review-list">${Object.keys(KINDS).map(kind => cell(y, kind)).join('')}</div>${quals.yearPath(y) ? `
      <p class="page-links"><a href="${k.rel}${quals.yearPath(y)}">${y}年 夏の地方大会のトーナメント表（${count(quals.facts, q => q.year === y)}大会）</a></p>` : ''}
    </section>`).join('')}${
      !judged.length ? '' : k.section('compare', '甲子園の大会を比べる', `${k.p(`開幕前のレーティングが分かる${judged.length}大会のうち、いちばん高い学校が優勝したのは${first}大会、上位5校の中から優勝したのは${in5}大会です。`, judged.every(f => f.bracket?.odds) ? `開幕前の優勝確率を足した見込みは、いちばん高い学校が${sum(judged, f => f.list[0].reach[0]).toFixed(1)}大会、上位5校が${sum(judged, f => sum(f.list.slice(0, 5), e => e.reach[0])).toFixed(1)}大会です。` : '', `最も低い順番から優勝したのは、${esc(fullName(lowest))}の${k.full(lowest.champ.s)}で、${lowest.list.length}校中${lowest.champ.order}番目でした。`, `いちばんの番狂わせは、${esc(fullName(biggest))}の${roundOf(biggest.upsets[0].m)}で${k.full(biggest.upsets[0].w.s)}が${k.full(biggest.upsets[0].l.s)}を${nb(biggest.upsets[0].score)}で破った試合です。${esc(biggest.upsets[0].w.s.name)}が勝つ確率は${pct(biggest.upsets[0].chance)}でした。`)}
      ${k.table(`<th>大会</th><th>優勝</th><th>開幕前<span class="static-wide">の順番</span></th><th>${nb('優勝')}${nb('確率')}</th><th>${nb('上の学校')}${nb('の勝ち')}</th><th class="static-wide">いちばんの番狂わせ</th>`, [...cups].reverse().map(f => { const u = f.upsets[0]; return `<tr><td><a href="${k.rel}${pathOf(f)}">${f.year}年 ${f.kind === 'spring-koshien' ? '春' : '夏'}</a></td><td class="static-school">${k.split(f.champ.s)}<span class="static-sub static-narrow-only">番狂わせ：${[esc(u.w.s.name), u.score, esc(u.l.s.name)].map(nb).join(' ')}</span></td><td>${f.champ.order}番目<span class="static-sub">${f.list.length}校中</span></td><td>${f.champ.reach ? pct(f.champ.reach[0]) : '—'}</td><td>${f.view.hindsight ? '—' : `${share(f.hit.won, f.hit.n)}<span class="static-sub">見込み${share(f.hit.expected, f.hit.n)}</span>`}</td><td class="static-wide static-event">${esc(u.w.s.name)} ${u.score} ${esc(u.l.s.name)}（${roundOf(u.m)}、${pct(u.chance)}）</td></tr>`; }), 'review-compare')}
      <p class="footnote">優勝確率：優勝した学校の、開幕前の確率。上の学校の勝ち：試合の前のレーティングが上の学校が勝った割合。見込みは、1試合ごとの勝つ確率から計算した割合です。${lookingBack && cups.some(f => f.view.hindsight) ? `${firstYear}年の春は、その年の春と夏の全試合から計算したレーティングで見直しているので、上の文と、「優勝確率」「上の学校の勝ち」には入れていません。` : ''}</p>`)}`;
    return { path: 'reviews/', rel: '../', body, section: 'reviews', end: latest.end, priority: '0.8', crumbs: [['トップ', ''], ['大会の振り返り']], title: '高校野球 大会の振り返り（甲子園・春季大会・秋季大会） | 高校野球レーティング', description: `${firstYear}年からの春夏の甲子園・春季大会・秋季大会を、レーティングから振り返る記事の一覧。優勝校の開幕前の順番、最高と最低のレーティングの学校、番狂わせ、伸びた学校を大会ごとに掲載。` };
  }

  // 大会区分と年から、その大会の記事のページを返す（学校ページの「大会別の成績」からのリンク用）。都道府県大会・地方大会は、記事では一部しか扱わないので返さない
  const LINKED = { springMain: 'spring-koshien', springArea: 'spring', summerMain: 'summer-koshien', autumnArea: 'autumn', jingu: 'autumn' };
  const pathFor = (type, year) => { const f = factOf(Number(year), LINKED[PARTS[type]]); return f ? pathOf(f) : null; };
  return { pages: facts.length ? [indexPage(), ...articles] : [], latest: facts.length ? { path: pathOf(facts.at(-1)), name: fullName(facts.at(-1)) } : null, pathFor, facts, failed, gaps };
}
