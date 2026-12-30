// 夏の甲子園の予想ページ（summer/）。build-static.mjs が、レーティングの計算結果と、大会のページの部品（kit.mjs の tournamentTools）を渡して呼ぶ
// 計算は summer-forecast.mjs。載せる内容は、登録してある試合から自動で切り替わる
//   before     … 秋の明治神宮大会が終わってから、夏の地方大会が始まるまで：優勝の予想（上位20校）と、地方大会ごとの代表の予想
//   qualifiers … 地方大会の途中：敗れた学校を除いて、残りの試合を計算し直す
//   cup        … 代表が出そろってから、甲子園の決勝まで：代表校が勝ち上がる確率。抽選のあとは、組み合わせを summer.json に書く（書き方は README）
//   over       … 甲子園の決勝が終わってから、秋の明治神宮大会が終わるまで：優勝校と、振り返り記事・トーナメント表へのリンクだけ
import { DRAWS, sum, reachText, monthDay } from './kit.mjs';
import { summerForecast, targetYear, edition } from './summer-forecast.mjs';

// 優勝の予想に載せる学校の数と、地方大会ごとに載せる学校の数
const TOP = 20, NEAR = 3;
// 過去の夏で試した結果。SCRIPT=summer-backtest.mjs sh tools/backtest.sh --draws 4000 で出した数字（計算を変えたら、測り直して書きかえる）
const BACKTEST = {
  when: '2026年12月', since: 2019, cups: 343, expected: 131, hits: 131, top3: 235, june: 141, // june：同じことを6月10日の時点（--day 06-10）で試したとき、いちばん確率の高い学校が代表になった大会
  // [予想した確率, 予想の平均, 実際に代表になった割合, 学校の数]
  bins: [['45%以上', .571, .621, 95], ['30〜45%', .363, .364, 151], ['20〜30%', .246, .230, 226], ['10〜20%', .142, .138, 543], ['5〜10%', .072, .083, 648], ['5%未満', .003, .002, 22249]],
  // [年, 優勝校, 都道府県, 前の年の12月の時点の優勝の確率, 代表になる確率, 優勝の確率がいちばん高かった学校, その都道府県, その確率]
  champions: [[2026, '智辯和歌山', '和歌山', .020, .565, '山梨学院', '山梨', .099], [2025, '沖縄尚学', '沖縄', .009, .456, '健大高崎', '群馬', .108], [2024, '京都国際', '京都', .009, .327, '大阪桐蔭', '大阪', .134], [2023, '慶應義塾', '神奈川', .001, .093, '大阪桐蔭', '大阪', .332], [2022, '仙台育英', '宮城', .037, .613, '大阪桐蔭', '大阪', .259], [2021, '智辯和歌山', '和歌山', .012, .385, '大阪桐蔭', '大阪', .110], [2019, '履正社', '大阪', .012, .144, '大阪桐蔭', '大阪', .088]],
};

// 0% と 100% は、結果が決まったときだけ「敗退」「決定」と書く。計算上の小さな確率は「<1%」、大きな確率は「>99%」
const percent = (p, digits = 0) => { const unit = 10 ** -digits; return p * 100 >= 100 - unit / 2 ? `&gt;${100 - unit}%` : reachText(p, digits); };

// json：summer.json の内容。spring：センバツの勝ち上がり確率のページがある年。quals・reviews：地方大会のページと、振り返り記事（リンク先に使う）。prefs：都道府県の並び
export function summerPage({ RC, rcfg, computed, html, tools, quals, reviews, prefs, latest, json = null, spring = null }) {
  const { esc, nb } = html, { MIN, shown, kit } = tools, k = kit('../'), PATH = 'summer/';
  const year = targetYear(RC, computed.matches), prev = quals.years.filter(y => y < year).at(0), cupName = `第${edition(year)}回全国高校野球選手権`, title = `夏の甲子園${year}`, warnings = [];
  let f = null; try { f = summerForecast({ RC, rcfg, computed, groups: quals.groups, year, prefs, json }); } catch (error) { if (error.isSetup) throw error; warnings.push(`予想を計算できなかったので、数字を載せていません（${error.message}）`); }
  if (f) warnings.push(...f.warnings);
  const jsonNote = json?.bracket?.length && json.year !== year ? `summer.json は${json.year}年のものなので、使っていません` : '';

  // ---------- 部品 ----------
  const rankText = s => s.publicRank ? `全国${s.publicRank}位` : '', schoolOf = i => f.teams[i].s, cupOf = i => f.cups[f.teams[i].cup];
  const sub = (s, place) => `<span class="static-sub">${nb(esc(place))}<span class="static-narrow-inline"> ${nb(shown(s.rating))}${s.publicRank ? ` ${nb(rankText(s))}` : ''}</span></span>`;
  const ratingCell = s => `<td class="static-wide">${shown(s.rating)}${s.publicRank ? `<span class="static-sub">${rankText(s)}</span>` : ''}</td>`;
  const table = (heads, rows) => `<div class="table-card"><table class="static-table static-results static-forecast">
        <thead><tr>${heads}</tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table></div>`;
  const review = y => reviews.pathFor('summer_main_final', y), listOf = y => quals.yearPath(y);
  const links = list => `<p class="page-links">${list.filter(([path]) => path !== null && path !== undefined).map(([path, text]) => `<a href="${k.rel}${path}">${text}</a>`).join('')}</p>`;
  const hero = (heading, lines, toc = []) => `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${k.rel}">トップ</a> › ${title} 予想</nav>
    <section class="static-hero">
      <p class="eyebrow">SUMMER KOSHIEN ${year}</p>
      <h1>${nb(title)} ${nb(heading)}</h1>${lines.filter(Boolean).map(t => `
      <p class="muted">${t}</p>`).join('')}${toc.length ? `
      <nav class="page-links" aria-label="このページの内容">${toc.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</nav>` : ''}
    </section>`;
  const DISCLAIMER = 'レーティングだけを使った非公式の独自計算で、結果を断定するものではありません。';
  const HOW = `レーティングには誤差があるので、各校の力を誤差の範囲で少しずつ変えながら${(DRAWS * 2).toLocaleString('en-US')}回計算し、平均しています（<a href="${k.rel}#method">レーティングの計算方法</a>）。`;

  // ---------- 代表が決まるまで ----------
  function fieldBody() {
    const { teams, cups, represent, reach, decided, unplaced } = f, started = f.stage === 'qualifiers', order = teams.map((_, i) => i).sort((a, b) => reach[5][b] - reach[5][a] || represent[b] - represent[a]), isIn = i => cupOf(i).now.winner === i;
    const open = cups.map((c, no) => ({ ...c, no, best: [...c.list].sort((a, b) => represent[b] - represent[a]) })), waiting = open.filter(c => c.now.winner === undefined), sure = waiting.reduce((a, c) => represent[c.best[0]] > represent[a.best[0]] ? c : a), wild = waiting.reduce((a, c) => represent[c.best[0]] < represent[a.best[0]] ? c : a);
    const last = reviews.facts.find(x => x.year === prev && x.kind === 'summer-koshien')?.list.find(e => e.result === '優勝')?.s, lastAt = last ? teams.findIndex(t => t.s === last) : -1, top = order[0], five = sum(order.slice(0, 5), i => reach[5][i]);
    const cards = [
      k.card('優勝の確率がいちばん高い', k.link(schoolOf(top)), `優勝 ${percent(reach[5][top], 1)}・${nb(isIn(top) ? '代表に決定' : `代表になる確率 ${percent(represent[top])}`)}`),
      k.card('代表にいちばん近い', k.link(schoolOf(sure.best[0])), `${esc(sure.name)}大会で ${percent(represent[sure.best[0]])}`),
      k.card('いちばんの激戦', `<a href="#${esc(wild.name)}">${esc(wild.name)}大会</a>`, `いちばん高い${esc(schoolOf(wild.best[0]).name)}でも ${percent(represent[wild.best[0]])}`),
      ...(lastAt >= 0 ? [k.card(`${prev}年の優勝校`, k.link(last), reach[5][lastAt] > 0 ? `優勝 ${percent(reach[5][lastAt], 1)}（${order.indexOf(lastAt) + 1}番目）・${nb(isIn(lastAt) ? '代表に決定' : `代表 ${percent(represent[lastAt])}`)}` : `${year}年は地方大会で敗退`)] : []),
    ];
    const cell = p => p > 0 ? percent(p) : '—';
    const rows = order.slice(0, TOP).map((i, no) => { const s = schoolOf(i); return `<tr><td>${no + 1}</td><td class="static-school">${k.link(s)}${sub(s, cupOf(i).name)}</td>${ratingCell(s)}<td>${isIn(i) ? '決定' : cell(represent[i])}</td>${[2, 3, 4].map(r => `<td>${cell(reach[r][i])}</td>`).join('')}<td><strong>${percent(reach[5][i], 1)}</strong></td></tr>`; });
    // 地方大会ごと。地区の見出しをはさんで、北から南へ並べる
    const factOf = (name, y) => quals.facts.find(x => x.name === name && x.year === y), three = c => `<ol class="forecast-near">${c.best.filter(i => represent[i] > 0).slice(0, NEAR).map(i => `<li><b>${percent(represent[i])}</b><span>${k.link(schoolOf(i))}</span><i style="width:${(represent[i] * 100).toFixed(1)}%"></i></li>`).join('')}</ol>`;
    const cupRow = c => { const now = factOf(c.name, year), before = factOf(c.name, prev), page = now || before, left = c.now.pools ? sum(c.now.pools, p => p.length) : 0; return `<tr id="${esc(c.name)}"><td>${page ? `<a href="${k.rel}${page.path}">${esc(c.name)}</a>` : esc(c.name)}${started && c.games.length && left ? `<span class="static-sub">残り${left}校</span>` : ''}</td><td>${c.now.winner === undefined ? three(c) : `<p class="forecast-decided"><span>代表</span>${k.link(schoolOf(c.now.winner))}</p>`}</td><td class="static-wide">${before ? `${k.link(before.champ.s)}<span class="static-sub">${before.champ.order}番目から</span>` : '—'}</td></tr>`; };
    const regions = RC.SENBATSU_REGIONS.map(([region, list]) => [region, open.filter(c => list.includes(c.pref))]).filter(([, list]) => list.length);
    const memorial = edition(year) % 10 === 0 ? `第${edition(year)}回は記念大会なので、代表の数や地方大会の分け方が、いつもの年と変わることがあります。ここでは${cups.length}大会として計算しています。` : '';
    const missing = unplaced.length ? `北海道と東京の学校は、いちばん新しい夏に出た大会に入れています。夏の大会に出た記録がない${unplaced.length}校（${unplaced.slice(0, 3).map(s => esc(s.name)).join('、')}${unplaced.length > 3 ? 'など' : ''}）は、入れていません。` : '北海道と東京の学校は、いちばん新しい夏に出た大会に入れています。';
    return `${hero('優勝と代表の予想', [
      `${year}年の夏の甲子園（${cupName}）で優勝する確率と、${cups.length}の地方大会で代表になる確率です。${esc(latest)}の試合までのレーティングから計算しています。`,
      started ? `地方大会が始まりました。${decided ? `${cups.length}大会のうち${decided}大会で代表が決まっています。` : ''}敗れた学校を除き、残りの試合を計算し直しています。${DISCLAIMER}` : `春の大会、夏の地方大会と、試合の結果が登録されるたびに計算し直すので、数字は変わっていきます。${DISCLAIMER}`,
    ], [['title', '優勝の予想'], ['cups', '地方大会ごとの予想'], ['past', '過去の夏で試した結果'], ['how', '計算のしかた']])}
    <div class="stats-row review-cards">${cards.join('')}</div>${k.section('title', `優勝の予想（上位${TOP}校）`, `${k.p(`優勝の確率がいちばん高いのは${k.link(schoolOf(top))}の${percent(reach[5][top], 1)}です。上位5校を合わせると${percent(five)}で、残りの${percent(1 - five)}は、そのほかの学校です。`, started ? '' : `夏までには、春の大会があり、新入生も入ります。<a href="#past">過去の夏で試したとき</a>も、この時期に確率がいちばん高かった学校が優勝した年はありませんでした。`)}
      ${table('<th>順</th><th>学校</th><th class="static-wide">レーティング</th><th>代表</th><th>8強</th><th>4強</th><th>決勝</th><th>優勝</th>', rows)}
      <p class="footnote">代表：夏の甲子園に出る確率。8強・4強・決勝・優勝：代表になれない場合も含めた、そこまで勝ち進む確率。</p>`)}${k.section('cups', '地方大会ごとの代表の予想', `${k.p(`代表になる確率の高い${NEAR}校です。棒の長さも、確率を表しています。`, `大会名を押すと、${started ? '終わった大会は今年の、終わっていない大会は' : ''}${prev}年のトーナメント表が開きます。`)}
      <div class="table-card"><table class="static-table review-table forecast-cups">
        <thead><tr><th>大会</th><th>代表になる確率</th><th class="static-wide">${prev}年の代表</th></tr></thead>${regions.map(([region, list]) => `
        <tbody><tr class="forecast-region"><th colspan="3" scope="rowgroup">${esc(region)}</th></tr>${list.map(cupRow).join('')}</tbody>`).join('')}
      </table></div>
      <p class="footnote">${prev}年の代表の下は、その大会の出場校の中で、大会前のレーティングが何番目だったかです。</p>`)}${k.section('past', '過去の夏で試した結果', pastBody())}${k.section('how', '計算のしかた', `<ul class="review-notes">
        <li>地方大会から甲子園の決勝までを、レーティングだけを使って最後まで戦わせ、代表になった割合と勝ち進んだ割合を数えています。${HOW}</li>
        <li>${started ? `${year}年の地方大会に出ている学校と、まだ試合のない学校（${year - 1}年6月からあとに公式戦に出た学校）で計算しています。` : `${year - 1}年6月からあとに公式戦に出た${teams.length.toLocaleString('en-US')}校が、地方大会に出るとみています。合同チームは、組み合わせが毎年変わるので入れていません。`}${missing}${memorial}</li>
        <li>組み合わせは決まっていないので、毎回くじを引き直しています。地方大会では、シードの代わりに、レーティングの高い8校を準々決勝まで当たらないように離しています。</li>
        <li>新入生の加入、けが、選手の成長、投手の疲れなどは考えていません。</li>
      </ul>
      ${links([[listOf(prev), `${prev}年の地方大会のトーナメント表`], [review(prev), `${prev}年 夏の甲子園の振り返り`], spring ? [`senbatsu/${spring}/`, `センバツ${spring} 勝ち上がり確率`] : ['senbatsu/', '地区別のレーティング上位校']])}`)}`;
  }
  function pastBody() {
    const B = BACKTEST, link = (name, pref) => { const s = computed.map.get(RC.schoolKey(name, pref)); return s ? k.link(s) : esc(name); };
    return `${k.p(`同じ計算を、${B.since}年から${B.champions[0][0]}年までの夏（中止になった2020年を除く）について、前の年の12月の時点で試しました。`, `代表になる確率がいちばん高い学校が、本当に代表になったのは${B.cups}大会のうち${B.hits}大会です。計算上の見込みも${B.expected}大会でした。上位3校の中から代表が出たのは${B.top3}大会（${Math.round(B.top3 / B.cups * 100)}%）です。`, `地方大会が始まる直前の6月に試しても${B.june}大会で、あまり増えません。`)}
      ${k.table(`<th>${nb('予想した')}${nb('確率')}</th><th>${nb('予想の')}${nb('平均')}</th><th>${nb('実際に代表に')}${nb('なった割合')}</th><th>${nb('学校の')}${nb('数')}</th>`, B.bins.map(([name, p, hit, n]) => `<tr><td>${name}</td><td>${reachText(p)}</td><td><strong>${reachText(hit)}</strong></td><td>${n.toLocaleString('en-US')}</td></tr>`), 'forecast-bins')}
      ${k.p(`一方、優勝校を前の年のうちに当てるのは、とても難しいことも分かりました。優勝の確率がいちばん高かった学校が優勝した年はなく、優勝校に付けていた確率は、高くても${percent(Math.max(...B.champions.map(c => c[3])), 1)}でした。`)}
      ${k.table(`<th>夏</th><th>優勝校</th><th>${nb('優勝の')}${nb('確率')}</th><th>${nb('代表の')}${nb('確率')}</th><th class="static-wide">確率がいちばん高かった学校</th>`, B.champions.map(([y, name, pref, p, rep, best, bestPref, bestP]) => `<tr><td>${y}年</td><td class="static-school">${link(name, pref)}<span class="static-sub static-narrow-only">${nb('いちばん高かったのは')}${nb(`${esc(best)} ${percent(bestP, 1)}`)}</span></td><td><strong>${percent(p, 1)}</strong></td><td>${percent(rep)}</td><td class="static-wide">${link(best, bestPref)} ${percent(bestP, 1)}</td></tr>`), 'forecast-champs')}
      <p class="footnote">優勝の確率・代表の確率：前の年の12月31日までの試合から計算した、その優勝校の確率です。どちらの表も、${B.when}に測りました。</p>`;
  }

  // ---------- 代表が決まってから ----------
  function cupBody() {
    const { reps, reach, won, lost, gone, cupGames, setup, isDrawn } = f, order = [...reps].sort((a, b) => { for (let r = 5; r >= 0; r--) if (reach[r][a] !== reach[r][b]) return reach[r][b] - reach[r][a]; return won[b] - won[a] || schoolOf(b).rating - schoolOf(a).rating; }), lastDay = cupGames.at(-1)?.date, alive = order.filter(i => lost[i] < 0 && !gone.has(i)), top = alive[0];
    // 列は、2回戦から決勝までの試合（CUP_ROUNDS の 1〜5）に勝つこと。敗れた回戦の列に「敗退」、そのあとは「—」。相手の辞退で勝ち上がった学校は、試合がなくても「進出」
    const cell = (i, r) => {
      const isGone = gone.has(i) && lost[i] < 0, out = isGone ? Math.max(won[i] + 1, 1) : lost[i] < 0 ? Infinity : Math.max(lost[i], 1);
      if (r >= out) return r > out ? '—' : isGone ? '辞退' : r === 5 ? '準優勝' : '敗退';
      return won[i] >= r || reach[r][i] > 1 - 1e-9 ? (r === 5 ? '優勝' : '進出') : percent(reach[r][i], r === 5 ? 1 : 0);
    };
    // まだ試合をしていない学校の、最初の相手
    const first = new Map(); if (isDrawn) for (const [a, b] of setup.bracket) for (const [x, y] of [[a, b], [b, a]]) if (Array.isArray(x)) { first.set(x[0], x[1].name); first.set(x[1], x[0].name); } else first.set(x, Array.isArray(y) ? `${y[0].name}と${y[1].name}の勝った方` : y.name);
    const rows = order.map((i, no) => { const s = schoolOf(i), out = lost[i] >= 0 || gone.has(i), next = won[i] < 0 && !out ? first.get(s) : ''; return `<tr${out ? ' class="is-out"' : ''}><td>${out ? '—' : no + 1}</td><td class="static-school">${k.link(s)}${sub(s, cupOf(i).name)}${next ? `<span class="static-sub">最初の相手：${esc(next)}</span>` : ''}</td>${ratingCell(s)}${[1, 2, 3, 4].map(r => `<td>${cell(i, r)}</td>`).join('')}<td><strong>${cell(i, 5)}</strong></td></tr>`; });
    const REDRAW = '準々決勝と準決勝の相手は、大会の途中の抽選で決まるので、ありえる組み合わせを平均しています。', basis = [
      lastDay ? `${monthDay(lastDay)}までの結果を反映して、残りの試合を計算し直しています。` : '', isDrawn ? `${lastDay ? '' : '抽選で決まった組み合わせで計算しています。'}${REDRAW}` : lastDay ? 'これからの組み合わせは登録していないので、残った学校どうしの相手を、毎回くじで決めながら計算しています。' : '組み合わせの抽選の前なので、相手を毎回くじで決めながら計算しています。',
    ].join('');
    const cards = [k.card('優勝の確率がいちばん高い', k.link(schoolOf(top)), `優勝 ${percent(reach[5][top], 1)}`), ...alive.slice(1, 4).map((i, no) => k.card(`${no + 2}番目`, k.link(schoolOf(i)), `優勝 ${percent(reach[5][i], 1)}`))];
    return `${hero('優勝の予想', [
      `${year}年の夏の甲子園（${cupName}）に出場する${reps.length}校が、それぞれどこまで勝ち上がるかの確率です。${lastDay ? '' : `${esc(latest)}の試合までのレーティングから計算しています。`}${basis}`, DISCLAIMER,
    ])}
    <div class="stats-row review-cards">${cards.join('')}</div>${k.section('title', '勝ち上がる確率', `${table('<th>順</th><th>学校</th><th class="static-wide">レーティング</th><th>3回戦</th><th>8強</th><th>4強</th><th>決勝</th><th>優勝</th>', rows)}
      <p class="footnote">優勝の確率が高い順です。3回戦・8強・4強・決勝は、そこまで勝ち進む確率。敗れた学校は、勝ち進んだ順に並べています。四捨五入しているので、優勝の確率を足しても100%ちょうどにならないことがあります。</p>`)}${k.section('how', '計算のしかた', `<ul class="review-notes">
        <li>いまのレーティングと、その誤差の目安から計算しています。${HOW}</li>
        <li>けが、体調、投手の疲れ、相性などは考えていません。</li>
      </ul>
      ${links([[listOf(year), `${year}年の地方大会のトーナメント表`], [review(prev), `${prev}年 夏の甲子園の振り返り`], ['reviews/', '大会の振り返りの一覧']])}`)}`;
  }

  // ---------- 決勝が終わってから、次の夏の予想を始めるまで ----------
  function overBody() {
    const champion = f.won.findIndex(r => r === 5), final = f.cupGames.filter(g => g.w === champion).at(-1), runner = schoolOf(final.l);
    return `${hero(`優勝は${esc(schoolOf(champion).name)}`, [
      `${cupName}は、${monthDay(final.date)}の決勝で${k.full(schoolOf(champion))}が${k.full(runner)}を破り、優勝しました。`, `次の夏（${year + 1}年）の予想は、秋の明治神宮大会が終わる11月ごろに載せます。`,
    ])}
    <section class="static-section">
      <h2>${year}年の夏を振り返る</h2>
      ${links([[review(year), `${year}年 夏の甲子園の振り返り`], [listOf(year), `${year}年の地方大会のトーナメント表`], ['reviews/', '大会の振り返りの一覧']])}
    </section>`;
  }
  const waitingBody = () => `${hero('予想', ['いま、予想の数字を準備しています。しばらくしてから、もう一度開いてください。'])}`;

  // ---------- ページと、ほかのページで使う数字 ----------
  const stage = f ? f.stage : 'waiting', body = { before: fieldBody, qualifiers: fieldBody, cup: cupBody, over: overBody, waiting: waitingBody }[stage](), isOpen = ['before', 'qualifiers', 'cup'].includes(stage);
  const best = f && isOpen ? f.teams.map((_, i) => i).sort((a, b) => f.reach[5][b] - f.reach[5][a]).slice(0, 3).map(i => schoolOf(i).name).join('、') : '', at = new Map(f && isOpen ? f.teams.map((t, i) => [t.s.key, i]) : []);
  return {
    path: PATH, rel: k.rel, body, year, stage, warnings, jsonNote, crumbs: [['トップ', ''], [`${title} 予想`]],
    // トップページや、ほかのページからのリンクの文字
    linkText: isOpen ? `${title} ${stage === 'cup' ? '優勝の予想' : '優勝と代表の予想'}` : '夏の甲子園の予想',
    title: `${title} ${stage === 'cup' ? '優勝の予想（確率）' : stage === 'over' ? '予想と結果' : '優勝・代表校の予想（確率）'} | 高校野球レーティング`,
    description: stage === 'cup' ? `${cupName}（${year}年の夏の甲子園）に出場する${f.reps.length}校の、8強・4強・決勝に進む確率と優勝する確率を、独自のレーティングから計算して掲載。優勝の確率が高いのは${best}の順。`
      : isOpen ? `${cupName}（${year}年の夏の甲子園）で優勝する確率と、${f.cups.length}の地方大会で代表になる確率を、独自のレーティングから計算して掲載。優勝の確率が高いのは${best}の順。`
        : `${cupName}（${year}年の夏の甲子園）の予想のページ。優勝する確率と、地方大会ごとの代表になる確率を、独自のレーティングから計算します。`,
    summary: f ? `${year}年・${{ before: '地方大会の前', qualifiers: `地方大会の途中（代表決定 ${f.decided}/${f.cups.length}）`, cup: `代表決定後（組み合わせ ${f.isDrawn ? 'あり' : 'なし'}・甲子園の試合 ${f.cupGames.length}）`, over: '決勝終了' }[stage]}・${f.teams.length}校` : `${year}年・計算できず`,
    // ある学校の確率（学校のページに載せる）。敗退した学校、代表になる確率が1%に満たない学校は null
    chanceOf(key) {
      const i = at.get(key); if (i === undefined || f.lost[i] >= 0 || f.gone.has(i)) return null;
      const isIn = cupOf(i).now.winner === i; return !isIn && f.represent[i] < .01 ? null : { represent: isIn ? null : percent(f.represent[i]), title: percent(f.reach[5][i], 1) };
    },
    // ある都道府県の、代表の予想の場所（都道府県のページからのリンク）
    placesIn: pref => f && (stage === 'before' || stage === 'qualifiers') ? f.cups.filter(c => c.pref === pref).map(c => ({ name: c.name, path: `${PATH}#${encodeURIComponent(c.name)}` })) : [],
  };
}
