// 高校野球レーティング：静的ページ生成スクリプト
// GitHub Actions から実行され、_site/ に公開用ファイル一式を作ります。
//   node build-static.mjs --check         … 公開中のページが最新データと同じか調べる（定期実行用）
//   node build-static.mjs                 … Supabase から取得して生成
//   node build-static.mjs --fixture f.json … 保存済みデータで生成（動作確認用）
//
// 生成するもの
//   index.html                     … トップページ（ランキング上位20校と集計値を書き込み、JavaScript を待たずに表示できるようにする）
//   data/ratings.json              … トップページのランキング用のレーティング一覧（rating-core.js の packRatings の形式。集計の時点・公開設定・RD・1年前の順位と、検索用の旧校名・別表記も入れる）
//   data/schools/<ID>.json         … 学校ごとの全試合・レーティング推移・月ごとの順位（学校詳細と順位推移の比較をすぐ表示するため。ID は rating-core.js の schoolDetailPath）
//   data/matches-compact.json      … 過去の日付のランキングなど用の全試合データ（rating-core.js の packMatches の形式。matches-meta.json は照合用）
//   schools/<県>/<学校>/index.html  … レーティング1500以上の学校ごとのページ（推移グラフ・大会別の成績・よく対戦する相手つき）
//   prefectures/…/index.html       … 都道府県別の一覧
//   strength/index.html            … 都道府県の強さランキングと順位の推移（地区は strength/regions/index.html。画面の動きは strength.js）
//   senbatsu/index.html            … 地区別のレーティング上位校（センバツ選考前の参考。秋季地区大会・明治神宮大会の成績つき）
//   senbatsu/<年>/index.html       … センバツの勝ち上がり確率（senbatsu.json に出場校を書いたときだけ。計算は senbatsu-forecast.mjs と bracket.mjs）
//   records/index.html             … 記録（歴代チームの最高レーティング・番狂わせ・秋に伸びた学校）
//   summer/index.html              … 次の夏の甲子園の予想（優勝と、地方大会ごとの代表の確率。summer.mjs と summer-forecast.mjs。抽選のあとの組み合わせは summer.json）
//   reviews/index.html             … 大会の振り返り記事の一覧。記事は reviews/<年>-<大会>/index.html（文章と表は reviews.mjs が作る）
//   qualifiers/<年>/index.html     … 夏の甲子園の地方大会の一覧。大会ごとのトーナメント表は qualifiers/<年>/<大会>/index.html（qualifiers.mjs が作る）
//   fonts/                         … サイトで使うフォント（fonts.json から。作り方は tools/fonts.mjs）
//   sitemap.xml
//
// レーティングの計算は rating-core.js（app.js と共通）で行います。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import './rating-core.js';
import './strength.js';
import { readSetup, senbatsuForecast, tooClose } from './senbatsu-forecast.mjs';
import { tournamentTools } from './kit.mjs';
import { summerQualifiers } from './qualifiers.mjs';
import { tournamentReviews } from './reviews.mjs';
import { summerPage } from './summer.mjs';

const RC = globalThis.KokoyakyuRatingCore, STRENGTH = globalThis.KokoyakyuStrength;
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, '_site');
const SITE = 'https://koukouyakyu.github.io/kokoyakyu-rating/';
const PUBLIC_MIN = 1500;
const PAGE = 1000;
// アクセス解析（Cloudflare Web Analytics）。Cookie を使わず、個人を特定する情報も集めません。
const ANALYTICS_SNIPPET = `<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "55b8ce67f82845d0af605ede6307b28d"}'></script><!-- End Cloudflare Web Analytics -->`;
// サイトに載せないファイル（作業用・旧版の残り）。ページを作るためのプログラム（*.mjs）も載せない（copySiteFiles）
const EXCLUDE = new Set(['_site', '.git', '.github', 'node_modules', 'README.md', 'matches.csv', 'config.json', 'fonts.json', 'senbatsu.json', 'senbatsu-sample.json', 'summer.json', 'summer-sample.json', 'tools', '_work']);

const PREFS = ['北海道','青森','岩手','宮城','秋田','山形','福島','茨城','栃木','群馬','埼玉','千葉','東京','神奈川','新潟','富山','石川','福井','山梨','長野','岐阜','静岡','愛知','三重','滋賀','京都','大阪','兵庫','奈良','和歌山','鳥取','島根','岡山','広島','山口','徳島','香川','愛媛','高知','福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄'];
// 抽選では、関東と東京を同じ地区として分けている（2018〜2026年に、準々決勝より前で当たる組み合わせが一度もない）
const drawRegion = pref => { const region = RC.senbatsuRegion(pref); return region === '東京' ? '関東' : region; };
// センバツの大会区分（準々決勝まで、準決勝・決勝）
const SENBATSU_TYPES = ['spring_koshien_early', 'spring_koshien_final'];
const AUTUMN_TYPES = new Set(['autumn_qualifier', 'autumn_regional', 'meiji_jingu']);
// トップページが読むレーティング一覧（app.js の fetchRatingCacheRows と同じ列）
const RATING_COLUMNS = ['school_key','school_name','prefecture','rating','wins','losses','draws','form','is_joint','all_rank','public_rank','pref_rank','last_game_date','active_last_year'];
const MATCH_COLUMNS = ['id','date','tournament','tournament_type','stage','team_a','pref_a','score_a','team_b','pref_b','score_b','k','source_url','created_at'];
// data/ratings.json に入れる集計の情報（rating_cache_meta の列。app.js はこれで Supabase を待たずに表示を始める）
const META_COLUMNS = ['match_count','school_count','active_school_count','first_match_date','latest_match_date','built_at','cache_version','is_dirty'];

const canonicalPref = RC.canonicalPref;

// ---------- レーティング計算（rating-core.js。app.js と同じ計算） ----------
// data: loadData() の戻り値。学校名辞書をそろえて計算する
function computeRatings(data) {
  const rcfg = RC.ratingConfig(data.appConfig), nameMap = RC.buildSchoolNameMap(data.masters || [], data.variants || []);
  const resolveTeamIdentity = (name, pref) => RC.resolveTeamIdentity(nameMap, name, pref);
  return { rcfg, resolveTeamIdentity, result: RC.buildRatings(data.matches, { ...rcfg, resolveTeamIdentity }) };
}
// 管理画面の再計算で保存した値（rating_current）が、いまの計算方法のものか
const storedIsCurrent = meta => Number(meta?.cache_version || 0) >= RC.RATING_VERSION;
// ページに載せる試合。登録したあと、まだ再計算していない試合は、再計算するまで除く
// 都道府県をまたぐ試合が1つ増えるだけでも、その地区の全校の値が動く。入れて計算すると、保存した値と合わない学校ばかりになり、推移や記録を載せられない
function countedMatches({ meta, matches }, log) {
  if (!meta?.is_dirty || !storedIsCurrent(meta)) return matches;
  const counted = matches.filter(m => !(Date.parse(m.created_at) > Date.parse(meta.built_at)));
  if (counted.length < matches.length) log(`※ 登録したあと、まだ再計算していない ${matches.length - counted.length}試合は載せていません。管理画面の「全試合から再計算して更新」を押してから、作り直してください。`);
  return counted;
}
// 公開するレーティング一覧と集計の情報。ふだんは、保存した値をそのまま使う
// 計算方法を変えたあと、管理画面で再計算するまでの間は、保存した値が前の方法のままなので、ここで計算した値を使う（どのページも新しい方法の値にそろう）
function publishedRatings(data, computed, log) {
  if (storedIsCurrent(data.meta)) return { ratings: data.ratings, meta: data.meta };
  log('※ 保存してあるレーティングが前の計算方法の値なので、ここで計算した値を公開します。管理画面の「全試合から再計算して更新」を押すと、保存した値も新しい方法になります。');
  const today = isoDateJst(new Date().toISOString());
  return { ratings: RC.ratingRows(computed.schools, today), meta: data.meta && { ...data.meta, ...RC.ratingMeta(computed.matches, computed.schools, today, data.meta.built_at) } };
}

function buildTournamentNamer(rows) {
  const key = (y, n) => `${String(y ?? '').trim()}||${String(n ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')}`;
  const map = new Map();
  for (const r of rows) {
    const c = String(r.canonical_name ?? '').trim(); if (!r.year || !c) continue;
    for (let i = 1; i <= 6; i++) if (r[`name_${i}`]) map.set(key(r.year, r[`name_${i}`]), c);
  }
  return (name, date) => map.get(key(String(date || '').slice(0, 4), name)) || String(name ?? '').trim();
}

// ---------- データ取得 ----------
function readConfig() {
  const src = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
  // config.js をそのまま実行して window.APP_CONFIG を読む（レーティング計算の基本値も使うため）
  let app = null;
  try {
    const sandbox = { window: {} };
    vm.runInNewContext(src, sandbox, { filename: 'config.js', timeout: 1000 });
    app = sandbox.window.APP_CONFIG || null;
  } catch (e) { console.warn('config.js を実行できなかったため、接続情報だけを読み取ります:', e.message); }
  const url = app?.supabaseUrl || src.match(/supabaseUrl:\s*"([^"]+)"/)?.[1];
  const key = app?.supabasePublishableKey || src.match(/supabasePublishableKey:\s*\n?\s*"([^"]+)"/)?.[1];
  if (!url || !key) throw new Error('config.js から Supabase の接続情報を読めませんでした');
  return { url, key, app };
}
// 表を最後まで読む。1回に読めるのは1000行までなので、1回目で行数を調べ、残りを数回ずつ同時に読む（1回ずつ順番に読むと、試合の表だけで100回以上待つことになる）
// 途中で切れて行が足りないときは2回まで読み直し、それでもそろわなければ失敗にする（足りないデータでページを作らないため）
const READS_AT_ONCE = 5;
async function fetchAll(cfg, table, select, order) {
  async function readPage(offset, total = null) {
    const q = new URLSearchParams({ select, order, limit: String(PAGE), offset: String(offset) });
    for (let attempt = 0; ; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      let problem;
      try {
        const res = await fetch(`${cfg.url}/rest/v1/${table}?${q}`, { headers: { apikey: cfg.key, Accept: 'application/json', ...(total === null ? { Prefer: 'count=exact' } : {}) } });
        if (!res.ok) throw Object.assign(new Error(`${table} の取得に失敗 (${res.status}): ${(await res.text()).slice(0, 200)}`), { refused: res.status < 500 });
        const rows = await res.json(), count = total ?? Number(/\/(\d+)$/.exec(res.headers.get('content-range') || '')?.[1] ?? NaN);
        if (rows.length === Math.min(PAGE, Math.max(count - offset, 0))) return { rows, count };
        problem = new Error(`${table} を最後まで読めませんでした（${offset + 1}行目から）`);
      } catch (e) { problem = e; }
      if (problem.refused || attempt >= 2) throw problem;
    }
  }
  const { rows, count } = await readPage(0), pages = [rows], offsets = []; for (let offset = PAGE; offset < count; offset += PAGE) offsets.push(offset);
  let next = 0; await Promise.all(Array.from({ length: READS_AT_ONCE }, async () => { while (next < offsets.length) { const i = next++; pages[i + 1] = (await readPage(offsets[i], count)).rows; } }));
  return pages.flat();
}
// 無くてもページを作れる設定（読めなければ app.js と同じく初期値を使う）
async function fetchOptional(cfg, table, select, order) {
  try { return await fetchAll(cfg, table, select, order); }
  catch (e) { console.warn(`${table} を読めないため初期値を使います:`, e.message); return []; }
}
async function loadData(cfg) {
  const [meta, ratings, matches, masters, variants, tAliases, siteRows] = await Promise.all([
    fetchAll(cfg, 'rating_cache_meta', '*', 'id.asc'),
    fetchAll(cfg, 'rating_current', RATING_COLUMNS.join(','), 'all_rank.asc'),
    fetchAll(cfg, 'matches', MATCH_COLUMNS.join(','), 'date.asc,created_at.asc,id.asc'),
    // 学校名辞書は app.js と同じ並び順で読む（同じ名前が複数の学校に登録されているとき、どちらを優先するかをそろえる）
    fetchAll(cfg, 'school_name_master', 'id,prefecture,official_name,display_name', 'prefecture.asc,display_name.asc,id.asc'),
    fetchAll(cfg, 'school_name_variants', 'id,school_id,prefecture,name', 'prefecture.asc,id.asc'),
    fetchAll(cfg, 'tournament_aliases', 'year,name_1,name_2,name_3,name_4,name_5,name_6,canonical_name', 'year.asc'),
    fetchOptional(cfg, 'site_settings', '*', 'id.asc'),
  ]);
  return {
    meta: meta.find(m => Number(m.id) === 1) || meta[0] || null, ratings, matches, masters, variants, tAliases,
    siteSettings: siteRows.find(r => Number(r.id) === 1) || null, appConfig: cfg.app,
  };
}

// ---------- HTML 部品 ----------
const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = v => Number(v).toFixed(1);
const fmtDelta = v => { const n = Number(v || 0); return Math.abs(n) < .05 ? '±0.0' : `${n > 0 ? '+' : ''}${n.toFixed(1)}`; };
const MARK = { W: '○', L: '●', D: '△' };
// 回戦の表記（登録データの「1•2回戦」の • を、日本語の中黒「・」にして表示する。app.js の stageLabel と同じ）
const stageText = v => String(v ?? '').replace(/•/g, '・');
const marks = form => String(form || '').split('').map(r => `<span class="match-result-${r}">${MARK[r] || r}</span>`).join('') || '—';
const schoolPath = s => `schools/${encodeURIComponent(s.pref)}/${encodeURIComponent(s.name)}/`;
const prefPath = p => `prefectures/${encodeURIComponent(p)}/`;
const appSchoolLink = s => `${SITE}#${new URLSearchParams({ school: s.name, pref: s.pref })}`;
// 「県内／都内／道内／府内」の言い分け（app.js の prefScope と同じ）
const prefScope = p => p === '北海道' ? '道内' : p === '東京' ? '都内' : (p === '京都' || p === '大阪') ? '府内' : '県内';
// 日本時間の「2026年12月7日 11:26」
const jaDateTime = iso => { const t = Date.parse(iso); if (!Number.isFinite(t)) return ''; const d = new Date(t + 9 * 3600e3); return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
const jaDate = d => { const [y, m, dd] = String(d || '').split('-').map(Number); return y ? `${y}年${m}月${dd}日` : '—'; };
// 一覧の中では「2026/11/25」（app.js の formatDate と同じ）
const slashDate = d => String(d || '').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1/$2/$3');
// 途中で改行しないひとまとまり（見出しの「高校野球レーティング」や「全国12位」など）
const nb = html => `<span class="nb">${html}</span>`;
// 日本時間の日付「2026-12-07」（サイトマップの lastmod 用）
const isoDateJst = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : null; };
// 構造化データ（JSON-LD）。</script> などで HTML が壊れないよう < を書き換える
const jsonLdTag = obj => obj ? `\n  <script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>` : '';
const breadcrumbLd = items => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, ...(url ? { item: url } : {}) })) });
const RESULT_WORDS = { W: '勝ち', L: '負け', D: '引き分け' };
// 直近5試合の ○●△（app.js の formMarks と同じ HTML）
const formMarksHtml = form => { const list = String(form || '').split('').filter(Boolean); if (!list.length) return '—'; return `<span class="form-marks" title="左が古い試合、右端が最新" aria-label="直近${list.length}試合（古い順）：${list.map(r => RESULT_WORDS[r] || r).join('、')}">${list.map(r => `<span class="match-result-${esc(r)}">${MARK[r] || esc(r)}</span>`).join('')}</span>`; };
const deltaClass = v => v > .05 ? 'delta-positive' : v < -.05 ? 'delta-negative' : '';

// ---------- 学校ページのグラフと表 ----------
// きりのよい目盛りの幅（1・2・2.5・5 × 10のべき乗）
function niceStep(range, target = 4) {
  const raw = Math.max(range, 1e-9) / target, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}
const dayNumber = d => Date.parse(`${d}T00:00:00Z`) / 864e5;
// レーティング推移のグラフ（横軸は日付）。history は、rating-core.js の buildRatings が作る学校ごとの推移と、いまの値
// 線は枠いっぱいに伸ばした SVG（0〜100 の座標）で描き、目盛りの文字と印は HTML で重ねる（どの画面の幅でも、文字が同じ大きさで読めるように）
function ratingChartHtml(history, name) {
  const pts = (history || []).filter(h => h && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date)) && Number.isFinite(Number(h.rating)));
  if (pts.length < 2) return '';
  const vals = pts.map(p => Number(p.rating)), lo = Math.min(...vals), hi = Math.max(...vals), f = n => Number(n.toFixed(2));
  const step = niceStep(Math.max(hi - lo, 40)), yMin = Math.floor(lo / step) * step, yMax = Math.max(Math.ceil(hi / step) * step, yMin + step);
  const d0 = dayNumber(pts[0].date), d1 = Math.max(dayNumber(pts.at(-1).date), d0 + 1);
  const x = d => f((dayNumber(d) - d0) / (d1 - d0) * 100), y = v => f((yMax - v) / (yMax - yMin) * 100);
  let grid = '', years = '', labels = '';
  for (let v = yMin; v <= yMax + 1e-9; v += step) { grid += `M0 ${y(v)}H100`; labels += `<span class="plot-y" style="top:${y(v)}%">${Math.round(v)}</span>`; }
  // 年の区切り（1年に満たないときは最初と最後の年月）
  const y0 = Number(pts[0].date.slice(0, 4)), y1 = Number(pts.at(-1).date.slice(0, 4)), ym = d => esc(d.slice(0, 7).replace('-', '/'));
  for (let yr = y0 + 1; yr <= y1; yr++) { const xx = x(`${yr}-01-01`); years += `M${xx} 0V100`; labels += `<span class="plot-x" style="left:${xx}%">${yr}</span>`; }
  if (y0 === y1) labels += `<span class="plot-x is-start" style="left:0">${ym(pts[0].date)}</span><span class="plot-x is-end" style="left:100%">${ym(pts.at(-1).date)}</span>`;
  const last = pts.at(-1), max = pts.reduce((a, p) => Number(p.rating) > Number(a.rating) ? p : a, pts[0]);
  const mx = x(max.date), my = y(Number(max.rating)), side = mx < 14 ? ' is-start' : mx > 86 ? ' is-end' : '';
  const label = `${name}のレーティング推移（${jaDate(pts[0].date)}〜${jaDate(last.date)}）。最高${fmt(max.rating)}（${jaDate(max.date)}）、現在${fmt(last.rating)}`;
  return `<div class="static-plot" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="chart-axis" d="${grid}"/>${years ? `<path class="chart-axis is-year" d="${years}"/>` : ''}<polyline class="chart-line" points="${pts.map(p => `${x(p.date)},${y(Number(p.rating))}`).join(' ')}"/></svg>${labels}<i class="plot-dot" style="left:${x(last.date)}%;top:${y(Number(last.rating))}%"></i><i class="plot-dot" style="left:${mx}%;top:${my}%"></i><span class="plot-peak${side}" style="left:${mx}%;top:${my}%">最高 ${fmt(max.rating)}</span></div>`;
}
// 大会ごとの成績（新しい順）。結果はその大会の最後の試合から「優勝」「準優勝」「◯◯敗退」などにする
// 大会区分の _early / _final（甲子園の準々決勝までと、準決勝以降）は同じ大会としてまとめる
function tournamentResults(games) {
  const groups = new Map();
  for (const g of games) {
    const year = String(g.date || '').slice(0, 4), family = String(g.type || '').replace(/_(?:early|final)$/, '');
    const key = `${year}|${family}|${g.tournament}`;
    if (!groups.has(key)) groups.set(key, { year, type: g.type, name: String(g.tournament || '').trim(), games: [] });
    groups.get(key).games.push(g);
  }
  return [...groups.values()].map(t => {
    const count = r => t.games.filter(g => g.result === r).length, w = count('W'), l = count('L'), d = count('D');
    const last = t.games.at(-1), stage = String(last.stage || '').trim();
    // 「決勝」だけを決勝とみなす（「ブロック決勝」や一次予選などの決勝は大会の優勝ではない）
    const isFinal = /^決勝(?:戦)?$/.test(stage.normalize('NFKC').replace(/\s+/g, '')) && !/予選/.test(t.name);
    const result = last.result === 'W' ? (isFinal ? '優勝' : `${stage || '試合'} 勝利`) : last.result === 'L' ? (isFinal ? '準優勝' : `${stage}敗退`) : `${stage || '試合'} 引き分け`;
    return { name: `${t.year}年 ${t.name}`, year: t.year, type: t.type, match: t.games[0].match, record: `${w}勝${l}敗${d ? `${d}分` : ''}`, result, champion: result === '優勝' };
  }).reverse();
}
// よく対戦する相手：2試合以上対戦した相手を、対戦数の多い順（同じ数なら最近対戦した順）に。games は日付の古い順
function frequentOpponents(games, limit = 8) {
  const byOpp = new Map();
  for (const g of games) {
    if (!byOpp.has(g.opp)) byOpp.set(g.opp, { opp: g.opp, w: 0, l: 0, d: 0, last: null });
    const o = byOpp.get(g.opp);
    if (g.result === 'W') o.w++; else if (g.result === 'L') o.l++; else o.d++;
    o.last = g;
  }
  return [...byOpp.values()].map(o => ({ ...o, n: o.w + o.l + o.d })).filter(o => o.n >= 2)
    .sort((a, b) => b.n - a.n || String(b.last.date).localeCompare(String(a.last.date))).slice(0, limit);
}
// 秋の成績（地区別上位校のページ用）：その年の秋の地区大会と明治神宮大会の結果。地区大会に出ていなければ都道府県大会の結果
// 「2026年 秋季関東大会」→「関東大会」のように、年と「秋季」を外して短くする
function autumnRecord(games, season) {
  const inSeason = games.filter(g => AUTUMN_TYPES.has(g.type) && Number(String(g.date).slice(0, 4)) === season);
  const resultOf = type => { const list = inSeason.filter(g => g.type === type); return list.length ? tournamentResults(list)[0] : null; };
  const shortName = name => String(name || '').replace(/^\d{4}年\s*/, '').replace(/^秋季\s*/, '').trim();
  const regional = resultOf('autumn_regional'), jingu = resultOf('meiji_jingu');
  const parts = [regional || resultOf('autumn_qualifier'), jingu].filter(Boolean);
  return parts.map(t => ({ text: `${shortName(t.name)} ${t.result}`, champion: t.champion }));
}
// 大会ごとのひとまとまりの途中では改行しない
const autumnRecordHtml = (games, season) => autumnRecord(games, season).map((r, i, list) => { const text = esc(r.text); return `<span class="nb">${r.champion ? `<strong>${text}</strong>` : text}${i < list.length - 1 ? '、' : ''}</span>`; }).join('');

// ---------- 記録のページ（records/） ----------
// 登録している試合の始まり（学校ページ・都道府県ページの説明に使う）
const DATA_SINCE = '2018年春以降';
// 「2021年夏以降」の試合か（夏の都道府県大会は、早いところで6月下旬に始まる）
const sinceSummer2021 = g => g.date >= '2021-07-01' || (g.date >= '2021-06-01' && RC.isSummerType(g.type));
// games（日付の古い順）を、新チームへの移行で区切る。1つが「その年のチーム」（新チームの発足から翌年の夏まで）
function splitTeams(games) {
  const teams = []; let current = null;
  for (const g of games) {
    if (!current || g.newTeamBefore) { current = []; teams.push(current); }
    current.push(g);
    if (g.newTeamAfter) current = null;
  }
  return teams;
}
// 大会の振り返り記事（reviews/）を載せ始めた日。サイトマップの lastmod は、これか大会の終わった日の新しいほう
const REVIEWS_SINCE = '2026-12-28';
// 「秋に伸びた学校」に載せるのに必要な、その秋より前の試合数
const RISER_MIN_GAMES = 10;
// schools はランキングの掲載校（レーティング1500以上）で、計算結果が公開中のレーティングと一致した学校だけを渡す
// レーティングに数えない試合（国民スポーツ大会）は、どの記録からも除く
function siteRecords(schools, season, limit = 20) {
  const target = new Set(schools), peaks = [], upsets = [], risers = [];
  for (const s of schools) {
    // 1) 歴代チームの最高レーティング（1チームにつき1つ）
    for (const team of splitTeams(s.games)) {
      let best = null;
      for (const g of team) if (g.rated && sinceSummer2021(g) && (!best || g.after > best.after)) best = g;
      if (best) peaks.push({ s, g: best });
    }
    // 2) 番狂わせ：試合前のレーティングから計算した「勝つ確率」が低かったほうの勝ち
    for (const g of s.games) if (g.rated && g.result === 'W' && g.chance < .5 && target.has(g.opp) && sinceSummer2021(g)) upsets.push({ s, g });
    // 3) その年の秋の公式戦で増えたレーティングの合計
    const autumn = s.games.filter(g => AUTUMN_TYPES.has(g.type) && Number(String(g.date).slice(0, 4)) === season);
    // それまでの試合が少ない学校は、数字がまだ定まらずに大きく動くので、伸びたかどうかは分からない
    if (autumn.length && s.games.filter(g => g.date < autumn[0].date).length >= RISER_MIN_GAMES) risers.push({ s, games: autumn, gain: autumn.reduce((sum, g) => sum + g.after - g.before, 0) });
  }
  return {
    peaks: peaks.sort((a, b) => b.g.after - a.g.after).slice(0, limit),
    upsets: upsets.sort((a, b) => a.g.chance - b.g.chance).slice(0, limit),
    risers: risers.filter(r => r.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, limit),
  };
}

// ---------- 都道府県・地区の強さランキング（strength/） ----------
// 強さは、その月までの1年間に公式戦に出た学校（合同チームを除く）のうち、レーティング上位の平均
// 計算に使う「都道府県・地区の水準」は、その地域の全校を一緒に動かす補正の値で、強い順には並ばないので使わない（README の「都道府県・地区の強さ」）
const STRENGTH_SINCE = '2018-12'; // 登録している試合の始まり（2018年春）から、春・夏・秋の大会が一回りした月
const STRENGTH_KINDS = {
  pref: { top: 4, areas: PREFS, prefsOf: p => [p] },
  region: { top: 8, areas: RC.SENBATSU_REGIONS.map(([r]) => r), prefsOf: r => RC.SENBATSU_REGIONS.find(([name]) => name === r)[1] },
};
// 月末ごとの強さと上位校。最後の月は、最後の試合の日（latest）までの値。hasPage は、学校ページがある学校か
function strengthHistory(schools, latest, hasPage) {
  const days = RC.monthEnds(`${STRENGTH_SINCE}-01`, latest);
  if (!days.length) return null;
  const single = schools.filter(s => !s.isJoint && PREFS.includes(s.pref));
  const months = days.map(day => {
    const byPref = new Map(PREFS.map(p => [p, []]));
    for (const s of single) if (RC.playedInPastYear(s, day)) byPref.get(s.pref).push({ s, rating: RC.ratingAtDate(s, day) });
    return byPref;
  });
  return Object.fromEntries(Object.entries(STRENGTH_KINDS).map(([kind, { top, areas, prefsOf }]) => {
    const values = areas.map(() => []), best = areas.map(() => []), numbers = new Map(), errors = [];
    const numberOf = s => { if (!numbers.has(s)) numbers.set(s, numbers.size); return numbers.get(s); };
    months.forEach((byPref, m) => areas.forEach((area, a) => {
      const list = prefsOf(area).flatMap(p => byPref.get(p)).sort((x, y) => y.rating - x.rating).slice(0, top), n = list.length;
      values[a].push(n ? Math.round(list.reduce((sum, x) => sum + x.rating, 0) / n * 100) / 100 : null);
      const ids = list.map(x => numberOf(x.s));
      if (ids.join() !== (best[a].at(-1) || [0]).slice(1).join()) best[a].push([m, ...ids]);
      // いまの強さの誤差の目安：上位校の「学校の力」の RD と、都道府県・地区の水準の RD を合わせる
      if (n && m === months.length - 1) {
        const share = new Map(); for (const { s } of list) share.set(s.pref, [(share.get(s.pref)?.[0] || 0) + 1 / n, s.rds[1]]);
        errors.push(Math.sqrt(list.reduce((sum, { s }) => sum + (s.rds[0] / n) ** 2, 0) + [...share.values()].reduce((sum, [w, rd]) => sum + (w * rd) ** 2, 0) + list[0].s.rds[2] ** 2));
      }
    }));
    return [kind, { top, errors, data: { from: STRENGTH_SINCE, areas, linked: kind === 'pref', values, schools: [...numbers.keys()].map(s => hasPage(s.key) ? [s.name, s.pref] : [s.name]), best } }];
  }));
}

// ---------- トップページ（index.html）への書き込み ----------
// JavaScript の読み込み前・検索エンジン向けに、ランキング上位20校と集計値を HTML に入れておく（app.js が同じ内容で描き直す）。
// 運営者が非公開にした機能は最初から隠しておく（app.js が設定を読み込むまでの間だけ見えてしまうのを防ぐ）。
// 書き込む場所が見つからない部分は、何もせずにそのまま残す。
function prerenderIndex(html, { ratings, meta, settings, latest, senbatsuSeason, cup, summer, pastRanks }, log = console.log) {
  let out = html;
  const missing = [];
  const set = (label, re, fn) => { if (re.test(out)) out = out.replace(re, fn); else missing.push(label); };
  const visible = feature => settings?.[`public_${feature}`] !== false;
  // 1) 非公開の機能に hidden を付ける（app.js の applyPublicVisibility と同じ判定）
  out = out.replace(/<([a-z]+)(\s[^>]*?\bdata-public-(?:feature|subfeature|feature-nav)="([a-z_]+)"[^>]*)>/g, (tag, name, attrs, feature) => {
    if (visible(feature)) return tag;
    return /\sclass="/.test(attrs) ? `<${name}${attrs.replace(/\sclass="([^"]*)"/, (m, c) => ` class="${c} hidden"`)}>` : `<${name} class="hidden"${attrs}>`;
  });
  // 2) 集計値
  const num = v => Number(v || 0).toLocaleString('ja-JP');
  if (meta) {
    set('dataStatus', /(<strong id="dataStatus">)[^<]*(<\/strong>)/, (m, a, b) => `${a}${num(meta.match_count)}試合${meta.is_dirty ? '（集計を更新中）' : ''}${b}`);
    // データ更新日：レーティングを計算し直した日（日本時間。app.js の renderSummary と同じ）
    const builtDay = isoDateJst(meta.built_at);
    if (builtDay) set('dataUpdated', /(<strong id="dataUpdated">)[^<]*(<\/strong>)/, (m, a, b) => `${a}${esc(slashDate(builtDay))}${b}`);
    set('schoolCount', /(<strong id="schoolCount">)[^<]*(<\/strong>)/, (m, a, b) => `${a}${num(meta.active_school_count)}${b}`);
  }
  if (latest) set('latestMatchDate', /(<strong id="latestMatchDate">)[^<]*(<\/strong>)/, (m, a, b) => `${a}${esc(slashDate(latest))}${b}`);
  // 3) ランキング上位20校（app.js の renderRanking と同じ HTML。学校名は学校ページへのリンク）
  if (visible('ranking')) {
    const pub = ratings.filter(r => Number(r.public_rank) > 0 && Number(r.rating) >= PUBLIC_MIN).sort((a, b) => Number(a.public_rank) - Number(b.public_rank));
    let lo = PUBLIC_MIN, hi = PUBLIC_MIN + 50;
    for (const r of pub) { const v = Number(r.rating); if (v < lo) lo = v; if (v > hi) hi = v; }
    const plot = { min: Math.floor(lo / 50) * 50, max: Math.ceil(hi / 50) * 50 };
    const linkDetails = visible('school_details');
    // 「1年以上試合なし」の印（app.js の inactiveBadgeHtml と同じ。基準日は最終試合日）
    const cutoff = RC.oneYearBefore(latest);
    const inactiveBadge = r => { const last = String(r.last_game_date || ''); if (!cutoff || !last || last >= cutoff) return ''; const [y, mo, d] = last.split('-').map(Number); return ` <span class="inactive-badge" title="最後の公式戦：${y}年${mo}月${d}日">1年以上試合なし</span>`; };
    const rows = pub.slice(0, 20).map(r => {
      const rank = Number(r.public_rank), name = String(r.school_name || '').trim(), pref = canonicalPref(r.prefecture), rating = Number(r.rating);
      const href = r.is_joint ? `#${new URLSearchParams({ school: name, pref })}` : schoolPath({ name, pref });
      const nameHtml = linkDetails ? `<a class="school-link" href="${esc(href)}"><strong>${esc(name)}</strong></a>` : `<strong>${esc(name)}</strong>`;
      const x = Math.min(100, Math.max(0, (rating - plot.min) / (plot.max - plot.min) * 100));
      return `<tr class="js-ranking-school${rank <= 3 ? ' is-top' : ''}"><td>${rank}</td><td class="ranking-school-cell">${nameHtml}${r.is_joint ? ' <span class="joint-badge">合同</span>' : ''}${inactiveBadge(r)}<span class="ranking-pref-sub">${esc(pref)}</span></td><td class="col-pref">${esc(pref)}</td><td class="rating-cell">${fmt(rating)}</td><td class="col-plot"><span class="rating-plot" aria-hidden="true"><i style="left:${x.toFixed(2)}%"></i></span></td><td class="col-past">${RC.pastRankHtml(rank, pastRanks.get(r.school_key)?.rank)}</td><td class="ranking-form">${formMarksHtml(r.form)}</td></tr>`;
    }).join('');
    const total = pub.length, totalPages = Math.max(1, Math.ceil(total / 20)), end = Math.min(totalPages, 5);
    let pages = '';
    for (let p = 1; p <= end; p++) pages += `<button class="ranking-page-number ${p === 1 ? 'active' : ''}" type="button" data-page="${p}" ${p === 1 ? 'aria-current="page"' : ''}>${p}</button>`;
    if (end < totalPages) pages += `${end < totalPages - 1 ? '<span class="ranking-page-ellipsis">…</span>' : ''}<button class="ranking-page-number" type="button" data-page="${totalPages}">${totalPages}</button>`;
    if (rows) {
      set('rankingBody', /(<tbody id="rankingBody">)(<\/tbody>)/, (m, a, b) => `${a}${rows}${b}`);
      set('ratingPlot', /(<span id="ratingPlotMin">)[^<]*(<\/span><span id="ratingPlotMax">)[^<]*(<\/span>)/, (m, a, b, c) => `${a}${plot.min}${b}${plot.max}${c}`);
      set('rankingPageNumbers', /(<div id="rankingPageNumbers"[^>]*>)(<\/div>)/, (m, a, b) => `${a}${pages}${b}`);
      set('rankingPageStatus', /(<div id="rankingPageStatus"[^>]*>)[^<]*(<\/div>)/, (m, a, b) => `${a}1 / ${totalPages}ページ（1〜${Math.min(20, total)}件目）${b}`);
      set('rankingPrev', /(<button id="rankingPrev" [^>]*?)(>)/, (m, a, b) => `${a}${/\sdisabled\b/.test(a) ? '' : ' disabled'}${b}`);
      if (latest) set('rankingFootnote', /(<p class="footnote" id="rankingFootnote">)(<\/p>)/, (m, a, b) => `${a}${esc(jaDate(latest))}までの全試合を反映したランキング（全国）：${num(total)}チームを掲載（レーティング${PUBLIC_MIN}以上。合同チームを含む）。${b}`);
    }
  }
  // 4) 冒頭の「地区別上位校」へのリンクに、対象の秋の年を入れる（地区別上位校のページの見出しと同じ年）
  if (senbatsuSeason) set('heroSenbatsuLink', /(<a id="heroSenbatsuLink"[^>]*>)[^<]*(<\/a>)/, (m, a, b) => `${a}${senbatsuSeason}年秋 地区別上位校（センバツ${senbatsuSeason + 1}の参考）${b}`);
  // 5) センバツの勝ち上がり確率のページがあるときは、その前にリンクを足す
  if (cup) set('heroSenbatsuLink', /<a id="heroSenbatsuLink"/, link => `<a href="senbatsu/${cup.year}/">センバツ${cup.year} 勝ち上がり確率</a>\n            ${link}`);
  // 6) 夏の甲子園の予想へのリンクに、年を入れる
  if (summer) set('heroSummerLink', /(<a id="heroSummerLink"[^>]*>)[^<]*(<\/a>)/, (m, a, b) => `${a}${summer.linkText}${b}`);
  if (missing.length) log(`※ index.html に書き込めなかった部分：${missing.join('、')}（index.html の該当部分の書き方を確認してください）`);
  return out;
}

// CSS・スクリプトの ?v=（ブラウザに古いファイルが残らないようにする値）。buildSite が index.html と同じ値にする
// assetQuery は styles.css?v=、coreQuery は rating-core.js?v= の値
let assetQuery = '', coreQuery = '';
// 上のメニューと下の一覧の項目：[名前, リンク先, 表示, 公開設定の名前]。同じ項目を、トップページ（index.html）と404のページ（404.html）にも書いてある（変えるときは3か所とも直す）
// 公開設定の名前があるものは、運営者が非公開にしているあいだ出さない（buildSite が navItems に入れる）。「学校を探す」は、どのページの上にも検索欄があるので、上のメニューには出さない
// nav-long で囲んだ文字は、上のメニューが1行に並ぶ広い画面では隠す（styles.css）
const NAV = [
  ['ranking', '#ranking', 'ランキング', 'ranking'], ['prefectures', 'prefectures/', '都道府県別'], ['strength', 'strength/', '都道府県の強さ'], ['senbatsu', 'senbatsu/', '地区別上位校'], ['summer', 'summer/', '<span class="nav-long">夏の甲子園の</span>予想'], ['reviews', 'reviews/', '大会の振り返り'], ['records', 'records/', '記録'],
  ['schools', '#schools', '学校を探す', 'school_details'], ['rank-compare', '#rank-compare', '順位推移', 'rank_compare'], ['simulator', '#simulator', 'シミュレーター', 'simulator'], ['method', '#method', '計算方法', 'methodology'],
];
let navItems = NAV;
// section：上のメニューのうち、いま見ているページの項目。script：このページだけで使うスクリプト
function page({ rel, title, description, canonical, body, updated, section = '', jsonLd = null, script = '' }) {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta name="theme-color" content="#F6F7F4" />
  <meta property="og:locale" content="ja_JP" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="高校野球レーティング" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:image" content="${SITE}ogp.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="${SITE}ogp.png" />
  <link rel="icon" href="${rel}favicon.svg" type="image/svg+xml" />
  <link rel="icon" href="${rel}favicon-32.png" sizes="32x32" type="image/png" />
  <link rel="apple-touch-icon" href="${rel}apple-touch-icon.png" />
  <link rel="stylesheet" href="${rel}fonts/fonts.css${assetQuery}" />
  <link rel="stylesheet" href="${rel}styles.css${assetQuery}" />
  <link rel="stylesheet" href="${rel}theme.css${assetQuery}" />
  <link rel="stylesheet" href="${rel}static-pages.css${assetQuery}" />
  <noscript><style>.header-inner { flex-wrap: wrap !important; } .menu-button { display: none !important; } .nav { display: flex !important; flex-wrap: wrap; position: static !important; }</style></noscript>${jsonLdTag(jsonLd)}
</head>
<body class="static-page">
  <a class="skip-link" href="#mainContent">本文へ移動</a>
  <header class="site-header">
    <div class="wrap header-inner">
      <div class="brand-block"><a href="${rel}" class="brand">高校野球レーティング</a></div>
      <form class="site-search" action="${rel}" method="get" role="search">
        <input id="siteSearch" name="q" type="search" placeholder="学校検索" aria-label="学校名で検索" autocomplete="off" />
        <div id="siteSearchResults" class="school-search-results hidden"></div>
      </form>
      <button id="menuButton" class="menu-button" type="button" aria-expanded="false" aria-controls="siteNav"><i aria-hidden="true"></i>メニュー</button>
      <nav id="siteNav" class="nav" aria-label="メインメニュー">
${navItems.filter(([id]) => id !== 'schools').map(([id, href, label]) => `        <a href="${rel}${href}"${id === section ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
      </nav>
    </div>
  </header>
  <main id="mainContent" class="wrap static-main">
${body}
    <p class="footnote static-updated">データ：${esc(updated)}。本サイトは非公式のデータ分析サイトで、高野連・各学校・大会主催者・新聞社等とは関係ありません。レーティングは試合結果から独自に計算したもので、公式な評価・順位ではありません。</p>
  </main>
  <footer>
    <div class="wrap footer-inner">
      <div class="footer-about"><strong>高校野球レーティング</strong><span>非公式・独自算出の高校野球データ分析サイト</span><span>© 2026</span></div>
      <nav class="footer-links" aria-label="サイトの一覧">
${navItems.map(([, href, label]) => `        <a href="${rel}${href}">${label}</a>`).join('\n')}
        <a href="${rel}#about">このサイトについて</a>
        <a href="https://x.com/kokoyakyurating" target="_blank" rel="noopener">X（@kokoyakyurating）</a>
      </nav>
    </div>
  </footer>
  <script src="${rel}menu.js${assetQuery}" defer></script>
  <script src="${rel}site-search.js${assetQuery}" data-core="${rel}rating-core.js${coreQuery}" defer></script>${script ? `
  <script src="${rel}${script}${assetQuery}" defer></script>` : ''}
</body>
</html>
`;
}

// ---------- 生成 ----------
// options.indexHtml：トップページ（index.html）の元の内容。渡すとランキング上位などを書き込んだ index.html も作る
// options.senbatsu：senbatsu.json の内容。出場校が書いてあれば、センバツの勝ち上がり確率のページも作る
// options.summer：summer.json の内容。組み合わせが書いてあれば、夏の甲子園の予想に使う
function buildSite(data, log = console.log, options = {}) {
  const files = new Map(); // 相対パス -> 内容
  const matches = countedMatches(data, log);
  const tName = buildTournamentNamer(data.tAliases);
  const { rcfg, resolveTeamIdentity, result: computed } = computeRatings({ ...data, matches });
  const { ratings, meta } = publishedRatings(data, computed, log);
  const builtAt = meta?.built_at || null;
  const latest = meta?.latest_match_date || matches.at(-1)?.date || '';
  const updated = [builtAt ? `${jaDateTime(builtAt)}更新` : '', latest ? `${jaDate(latest)}の試合まで反映` : ''].filter(Boolean).join('（') + (builtAt && latest ? '）' : '') || '最新';
  const builtDate = isoDateJst(builtAt) || new Date().toISOString().slice(0, 10);
  const cssVersion = String(options.indexHtml || '').match(/styles\.css\?v=([\w.-]+)/)?.[1];
  const coreVersion = String(options.indexHtml || '').match(/rating-core\.js\?v=([\w.-]+)/)?.[1];
  assetQuery = cssVersion ? `?v=${cssVersion}` : '';
  coreQuery = coreVersion ? `?v=${coreVersion}` : '';
  // 1年前の順位（ランキングと学校ページの「1年前」）と、月ごとの順位（順位推移の比較。学校別の詳細データに入れる）。どちらも、その日のレーティングが1500以上の学校の中での順位
  const pastRanks = RC.ranksOnDate(computed.schools, RC.oneYearBefore(latest), rcfg.publicMin);
  const rankSpan = [computed.matches[0]?.date || latest, latest], monthDays = RC.monthEnds(...rankSpan), monthRanks = monthDays.map(day => RC.ranksOnDate(computed.schools, day, rcfg.publicMin));
  // 公開設定（site_settings の public_*）。Supabase で誰でも読める値だけを載せる
  const publicSettings = Object.fromEntries(Object.entries(data.siteSettings || {}).filter(([k, v]) => /^public_/.test(k) && typeof v === 'boolean'));
  navItems = NAV.filter(([, , , feature]) => !feature || publicSettings[`public_${feature}`] !== false);

  // 1) 履歴読み込み用の全試合データ（app.js が built_at を照合して使う）
  //    文字列を辞書にまとめた形式（rating-core.js の packMatches）で、計算と同じ順に並べて書く
  files.set('data/matches-compact.json', JSON.stringify(RC.packMatches([...matches].sort(RC.compareMatches), builtAt)));
  files.set('data/matches-meta.json', JSON.stringify({ built_at: builtAt, match_count: matches.length, format: RC.MATCHES_FORMAT, file: 'data/matches-compact.json' }));

  // 1b) トップページ用のレーティング一覧（rating-core.js の packRatings の形式）。閲覧者はここから読むので Supabase の通信量を使わない（app.js が built_at を照合）
  //     集計の時点（meta）・公開設定も入れ、app.js は Supabase の応答を待たずにランキングを表示する
  //     RD と1年前の順位（past_rank）は rating_current に無いので、ここで計算した値を足す。学校ごとの rd は「学校の力」の RD、level_rds は都道府県ごとの [都道府県の水準, 地区の水準] の RD（rating-core.js の matchOutlook が使う）
  //     旧校名・別表記でも探せるように、学校名の辞書の名前も付ける（検索でだけ使う）
  const round1 = v => Number.isFinite(v) ? RC.roundRd(v) : null;
  const packedRatings = RC.packRatings(ratings.map(r => ({ ...r, rd: round1(computed.map.get(r.school_key)?.rds[0]), past_rank: pastRanks.get(r.school_key)?.rank ?? null })), {
    builtAt, activeFrom: RC.oneYearBefore(isoDateJst(builtAt)), settings: publicSettings, aliases: RC.buildSearchAliases(data.masters, data.variants),
    meta: meta ? Object.fromEntries(META_COLUMNS.map(c => [c, meta[c] ?? null])) : null,
    levelRds: Object.fromEntries(Object.entries(computed.levelRds).map(([pref, rds]) => [pref, rds.map(round1)])),
  });
  files.set('data/ratings.json', JSON.stringify(packedRatings));
  log(`検索用の旧校名・別表記：${packedRatings.aliases.length}校 ${packedRatings.aliases.reduce((n, a) => n + a.length - 1, 0)}件`);
  // 地区別上位校の対象の秋（秋の大会の試合がある最後の年）。トップページのリンクと地区別上位校のページで使う
  const senbatsuSeason = matches.reduce((y, m) => AUTUMN_TYPES.has(m.tournament_type) ? Math.max(y, Number(String(m.date).slice(0, 4)) || 0) : y, 0);
  // センバツの出場校と組み合わせ。出場校が空のあいだは null で、ページもリンクも作らない
  const ratedKeys = new Set(ratings.map(r => r.school_key));
  const cup = readSetup(options.senbatsu, ({ name, pref }) => { const key = RC.schoolKey(resolveTeamIdentity(name, pref).name, pref); return ratedKeys.has(key) ? key : null; });

  // 2) 学校ごとの試合一覧（rating-core.js で計算した結果を、公開中のレーティング一覧の学校に結びつける）
  const schools = ratings.map(r => ({
    key: r.school_key, name: String(r.school_name), pref: canonicalPref(r.prefecture), rating: Number(r.rating),
    pastRank: pastRanks.get(r.school_key)?.rank ?? null, wins: Number(r.wins || 0), losses: Number(r.losses || 0), draws: Number(r.draws || 0),
    form: String(r.form || ''), isJoint: Boolean(r.is_joint), allRank: r.all_rank, publicRank: r.public_rank, prefRank: r.pref_rank,
    rds: computed.map.get(r.school_key)?.rds || [rcfg.initialRd, rcfg.prefRd, rcfg.regionRd], lastGame: r.last_game_date, games: [],
  }));
  const byKey = new Map(schools.map(s => [s.key, s])), tournamentName = m => RC.tournamentLabel({ ...m, tournament_original: tName(m.tournament_original, m.date) });
  const unmatchedMatches = new Set();
  for (const c of computed.schools) {
    const s = byKey.get(c.key);
    for (const g of c.games) {
      const m = g.match, opp = byKey.get(g.opponentKey);
      if (!s || !opp) { unmatchedMatches.add(m); continue; }
      s.games.push({
        match: m, date: m.date, tournament: tournamentName(m), type: m.tournament_type, stage: stageText(m.stage), result: g.result, opp, scored: g.scored, allowed: g.allowed,
        rated: g.rated, delta: g.delta, before: g.before, after: g.after, oppBefore: g.opponentBefore, chance: g.chance, newTeamBefore: g.preNewTeamTransitions > 0, newTeamAfter: g.postNewTeamTransitions > 0,
      });
    }
  }
  const unmatched = unmatchedMatches.size;
  log(`学校 ${schools.length}校 / 試合 ${matches.length}件 / 学校を特定できなかった試合 ${unmatched}件`);

  // 2b) 学校別の詳細データ（学校詳細で、全試合を読み込まずにすぐ表示するため）
  //     計算結果が公開中のレーティング（rating_current）と一致した学校だけ作る。合わない学校は従来どおり全試合を読み込んで表示する
  const rowByKey = new Map(ratings.map(r => [r.school_key, r]));
  const detailFiles = new Map(); // ファイル名 -> 学校キー（別の学校と同じファイル名になったら、どちらも作らない）
  const historyByKey = new Map(); // 学校キー -> レーティング推移（公開中のレーティングと計算結果が一致した学校だけ。学校ページのグラフ用）。右端は、いまの値
  let detailMismatch = 0;
  for (const c of computed.schools) {
    const r = rowByKey.get(c.key);
    const same = r && Math.abs(c.rating - Number(r.rating)) < 1e-3 && c.wins === Number(r.wins || 0) && c.losses === Number(r.losses || 0) && c.draws === Number(r.draws || 0);
    if (!same) { detailMismatch++; continue; }
    const lastDate = c.history.at(-1).date;
    historyByKey.set(c.key, [...c.history, { date: latest > lastDate ? latest : lastDate, rating: c.rating }]);
    const file = RC.schoolDetailPath(c.key);
    if (detailFiles.has(file)) { files.delete(file); detailFiles.set(file, null); continue; }
    detailFiles.set(file, c.key);
    // レーティング1500未満の学校は、サイトの表示と同じく推移を載せない（ランキングの値 data/ratings.json と同じ丸めで判定）
    const includeRatings = Math.round(Number(r.rating) * 1e4) / 1e4 >= rcfg.publicMin;
    // 月ごとの順位。はじめての試合より前の月は null、1500未満だった月は [0]
    const ranks = includeRatings ? { span: rankSpan, list: monthDays.map((day, i) => { const at = monthRanks[i].get(c.key); return at ? [at.rank, round1(at.rating)] : c.history[0].date <= day ? [0] : null; }) } : null;
    files.set(file, JSON.stringify(RC.packSchoolDetail(c, { builtAt, includeRatings, ranks })));
  }
  const detailCount = [...detailFiles.values()].filter(Boolean).length;
  const detailCollided = [...detailFiles.values()].filter(v => v === null).length;
  log(`学校別データ ${detailCount}校（計算結果が公開中のレーティングと合わず省略 ${detailMismatch}校${detailCollided ? ` / ファイル名の重複で省略 ${detailCollided}件` : ''}）`);
  if (ratings.length && detailCount < ratings.length * 0.9) log('※ 多くの学校で計算結果が合いません。rating-core.js の計算と、管理画面の「レーティングの更新」の状態を確認してください。');

  const isPublic = s => !s.isJoint && s.publicRank && s.rating >= PUBLIC_MIN;
  const publicSchools = schools.filter(isPublic).sort((x, y) => x.publicRank - y.publicRank);
  const byPref = new Map(PREFS.map(p => [p, []]));
  for (const s of schools) if (!s.isJoint && byPref.has(s.pref)) byPref.get(s.pref).push(s);
  for (const list of byPref.values()) list.sort((x, y) => y.rating - x.rating);
  const oppLink = (s, rel) => isPublic(s) ? `<a href="${rel}${schoolPath(s)}">${esc(s.name)}</a>` : esc(s.name);
  // サイトマップの lastmod：学校ページはその学校の最後の試合日、それ以外は集計した日
  const urls = [{ loc: SITE, priority: '1.0', lastmod: builtDate }];
  const lastGameOf = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s.lastGame || '')) ? String(s.lastGame) : (s.games.at(-1)?.date || null);
  // 都道府県・地区の強さ（都道府県ページと、強さランキングのページで使う）
  const paged = new Set(publicSchools.map(s => s.key)), strength = strengthHistory(computed.schools, latest, key => paged.has(key));
  const strengthRanks = strength ? STRENGTH.ranksAt(strength.pref.data, strength.pref.data.values[0].length - 1) : [];

  // 夏の地方大会のまとめと、大会の振り返り記事（学校ページの「大会別の成績」からもリンクする）
  const html = { esc, nb, schoolPath, prefPath, slashDate }, tools = tournamentTools({ RC, computed, rcfg, hasPage: key => paged.has(key), label: tournamentName, html });
  const quals = summerQualifiers({ RC, computed, label: tournamentName, html, tools, prefs: PREFS });
  const reviews = tournamentReviews({ RC, computed, matches, rcfg, resolveTeamIdentity, label: tournamentName, html, tools, quals });
  // 夏の甲子園の予想（学校ページと都道府県ページにも、その学校・都道府県の数字やリンクを載せる）
  const summer = summerPage({ RC, rcfg, computed, html, tools, quals, reviews, prefs: PREFS, latest: jaDate(latest), json: options.summer, spring: cup?.year });
  if (options.indexHtml) files.set('index.html', prerenderIndex(options.indexHtml, { ratings, meta, settings: publicSettings, latest, senbatsuSeason, cup, summer, pastRanks }, log));

  // 3) 学校ページ
  for (const s of publicSchools) {
    const rel = '../../../';
    const recent = s.games.slice(-15).reverse();
    const prefList = byPref.get(s.pref).filter(isPublic);
    const idx = prefList.indexOf(s);
    const neighbors = prefList.slice(Math.max(0, idx - 3), idx + 4);
    const record = `${s.wins}勝${s.losses}敗${s.draws ? `${s.draws}分` : ''}`;
    const chart = ratingChartHtml(historyByKey.get(s.key), s.name);
    const results = tournamentResults(s.games).slice(0, 10);
    const rivals = frequentOpponents(s.games);
    // 夏の地方大会はその大会のトーナメント表、ほかの大会は振り返り記事へ
    const reviewPath = t => quals.pathFor(t.match) || reviews.pathFor(t.type, t.year), reviewLink = t => { const path = reviewPath(t); return path ? `<a href="${rel}${path}">${esc(t.name)}</a>` : esc(t.name); };
    // その試合で動いたレーティング。計算結果が公開中の値と合わない学校では出さない（グラフと同じ）
    const chance = summer.chanceOf(s.key);
    const change = g => !historyByKey.has(s.key) ? '—' : g.rated ? `<span class="${deltaClass(g.delta)}">${fmtDelta(g.delta)}</span>` : '対象外';
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › <a href="${rel}prefectures/">都道府県別</a> › <a href="${rel}${prefPath(s.pref)}">${esc(s.pref)}</a> › ${esc(s.name)}</nav>
    <section class="static-hero">
      <p class="eyebrow">SCHOOL PROFILE</p>
      <h1>${esc(s.name)}<span class="static-pref">（${esc(s.pref)}）</span></h1>
      <p class="muted">${DATA_SINCE}の公式戦 ${s.wins + s.losses + s.draws}試合　${record}</p>${chance ? `
      <p class="page-links"><a href="${rel}${summer.path}">夏の甲子園${summer.year}の予想</a><span>${chance.represent === null ? '出場決定' : `代表になる確率 ${chance.represent}`}・優勝 ${chance.title}</span></p>` : ''}
    </section>
    <div class="stats-row static-stats">
      <div><span>レーティング</span><strong>${fmt(s.rating)}</strong><small class="rating-rd">誤差の目安 ±${RC.shownRd(s.rds)}</small></div>
      <div><span>全国順位</span><strong>${s.publicRank}位</strong></div>
      <div><span>${prefScope(s.pref)}順位</span><strong>${s.prefRank ? `${s.prefRank}位` : '—'}</strong></div>
      <div><span>1年前の全国順位</span><strong>${RC.pastRankHtml(s.publicRank, s.pastRank, '位')}</strong></div>
      <div><span>直近5試合</span><strong class="form-marks">${marks(s.form)}</strong></div>
    </div>${chart ? `
    <section class="static-section">
      <h2>レーティングの推移</h2>
      ${chart}
      <p class="footnote">公式戦1試合ごとのレーティング。右端はいまの値です。試合のない間も、ほかの学校の試合で都道府県や地区の水準が動くと少し変わります（<a href="${rel}#method">計算方法</a>）。</p>
    </section>` : ''}
    <p><a class="btn primary" href="${esc(appSchoolLink(s))}">全試合と詳しい推移を見る</a></p>${results.length ? `
    <section class="static-section">
      <h2>大会別の成績</h2>
      <div class="table-card"><table class="static-table static-results">
        <thead><tr><th>大会</th><th>成績</th><th>結果</th></tr></thead>
        <tbody>${results.map(t => `<tr${t.champion ? ' class="is-champion"' : ''}><td class="static-tournament">${reviewLink(t)}</td><td>${esc(t.record)}</td><td>${t.champion ? `<strong>${esc(t.result)}</strong>` : esc(t.result)}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="footnote">新しい大会から最大10大会。結果はその大会の最後の試合です。${results.some(reviewPath) ? '下線のある大会名を押すと、その大会の振り返り記事が開きます（夏の地方大会は、トーナメント表が開きます）。' : ''}</p>
    </section>` : ''}
    <section class="static-section">
      <h2>最近の試合</h2>
      <div class="table-card"><table class="static-table">
        <thead><tr><th>日付</th><th>結果</th><th>対戦相手</th><th>スコア<span class="static-sub static-narrow-only">増減</span></th><th class="static-wide">増減</th><th class="static-wide">大会</th></tr></thead>
        <tbody>${recent.map(g => `<tr><td>${esc(g.date.slice(5).replace('-', '/'))}<span class="static-year">${esc(g.date.slice(0, 4))}</span></td><td class="match-result-${g.result}">${MARK[g.result]}</td><td class="static-opp">${oppLink(g.opp, rel)}<span class="static-sub">${esc(g.opp.pref)}<span class="static-narrow-inline"> · ${esc(g.tournament)} ${esc(g.stage)}</span></span></td><td>${g.scored} - ${g.allowed}<span class="static-sub static-narrow-only">${change(g)}</span></td><td class="static-wide">${change(g)}</td><td class="static-tournament static-wide">${esc(g.tournament)} ${esc(g.stage)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">試合がありません</td></tr>'}</tbody>
      </table></div>
      <p class="footnote">増減：その試合で動いたレーティング。${recent.some(g => !g.rated) ? '国民スポーツ大会は、レーティングには数えません（対象外）。' : ''}</p>
    </section>${rivals.length ? `
    <section class="static-section">
      <h2>よく対戦する相手</h2>
      <div class="table-card"><table class="static-table static-rivals">
        <thead><tr><th>対戦相手</th><th>対戦数</th><th>成績</th><th class="static-wide">最後の対戦</th></tr></thead>
        <tbody>${rivals.map(o => { const g = o.last, last = `${esc(slashDate(g.date))} <span class="match-result-${g.result}">${MARK[g.result]}</span> ${g.scored}-${g.allowed}`; return `<tr><td class="static-opp">${oppLink(o.opp, rel)}<span class="static-sub">${esc(o.opp.pref)}<span class="static-narrow-inline"> · 最後：${last}</span></span></td><td>${o.n}試合</td><td><strong>${o.w}勝${o.l}敗${o.d ? `${o.d}分` : ''}</strong></td><td class="static-wide">${last}<span class="static-sub">${esc(g.tournament)} ${esc(g.stage)}</span></td></tr>`; }).join('')}</tbody>
      </table></div>
      <p class="footnote">収録している公式戦で2回以上対戦した相手を、対戦数の多い順に最大8校。成績は${esc(s.name)}から見た勝敗です。</p>
    </section>` : ''}
    <section class="static-section">
      <h2>${esc(s.pref)}のレーティング順位（前後の学校）</h2>
      <div class="table-card"><table class="static-table">
        <thead><tr><th>${prefScope(s.pref)}順位</th><th>学校</th><th>レーティング</th><th>全国順位</th></tr></thead>
        <tbody>${neighbors.map(n => `<tr${n === s ? ' class="is-current"' : ''}><td>${n.prefRank ?? '—'}</td><td class="static-school">${n === s ? esc(n.name) : oppLink(n, rel)}</td><td>${fmt(n.rating)}</td><td>${n.publicRank}位</td></tr>`).join('')}</tbody>
      </table></div>
      <p><a href="${rel}${prefPath(s.pref)}">${esc(s.pref)}の学校をすべて見る</a></p>
    </section>`;
    const title = `${s.name}（${s.pref}）の高校野球レーティング・全国順位 | 高校野球レーティング`;
    const description = `${s.name}（${s.pref}）のレーティングは${fmt(s.rating)}で全国${s.publicRank}位、${s.pref}${s.prefRank}位。${DATA_SINCE}の公式戦${record}。${chart ? 'レーティングの推移、' : ''}大会別の成績、最近の試合結果${rivals.length ? '、よく対戦する相手との成績' : ''}と${s.pref}での順位を掲載。`;
    const jsonLd = breadcrumbLd([['トップ', SITE], ['都道府県別', SITE + 'prefectures/'], [s.pref, SITE + prefPath(s.pref)], [s.name]]);
    files.set(`${schoolPath(s)}index.html`, page({ rel, title, description, canonical: SITE + schoolPath(s), body, updated, jsonLd }));
    urls.push({ loc: SITE + schoolPath(s), priority: s.publicRank <= 200 ? '0.7' : '0.5', lastmod: lastGameOf(s) || builtDate });
  }

  // 4) 都道府県ページ
  for (const pref of PREFS) {
    const rel = '../../';
    const all = byPref.get(pref);
    const pub = all.filter(isPublic);
    const links = [
      strengthRanks[PREFS.indexOf(pref)] && `<a href="${rel}strength/#${encodeURIComponent(pref)}">${esc(pref)}の強さは47都道府県で${strengthRanks[PREFS.indexOf(pref)]}位（順位の推移を見る）</a>`,
      ...summer.placesIn(pref).map(({ name, path }) => `<a href="${rel}${path}">夏の甲子園${summer.year} ${esc(name)}の代表の予想</a>`),
      ...quals.latestIn(pref).map(f => `<a href="${rel}${f.path}">${f.year}年 夏の${esc(f.name)}大会のトーナメント表</a>`),
    ].filter(Boolean);
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › <a href="${rel}prefectures/">都道府県別</a> › ${esc(pref)}</nav>
    <section class="static-hero">
      <p class="eyebrow">PREFECTURE</p>
      <h1>${esc(pref)}の${nb('高校野球レーティング')}</h1>
      <p class="muted">${esc(pref)}で${DATA_SINCE}に公式戦を戦った${all.length}校のうち、レーティング${PUBLIC_MIN}以上の${pub.length}校を掲載しています。</p>${links.length ? `
      <p class="page-links">${links.join('')}</p>` : ''}
    </section>
    <div class="table-card"><table class="static-table">
      <thead><tr><th><span class="static-wide">${prefScope(pref)}</span>順位</th><th>学校</th><th>レーティング</th><th class="static-wide">全国順位</th><th class="static-wide">戦績</th><th>直近5試合</th></tr></thead>
      <tbody>${pub.map(s => { const rec = `${s.wins}勝${s.losses}敗${s.draws ? `${s.draws}分` : ''}`; return `<tr><td>${s.prefRank ?? '—'}</td><td class="static-school"><a href="${rel}${schoolPath(s)}">${esc(s.name)}</a><span class="static-sub static-narrow-only">${nb(`全国${s.publicRank}位`)}　${nb(rec)}</span></td><td>${fmt(s.rating)}</td><td class="static-wide">${s.publicRank}位</td><td class="static-wide">${rec}</td><td class="form-marks">${marks(s.form)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">掲載対象の学校がありません</td></tr>'}</tbody>
    </table></div>
    <p class="footnote">直近5試合：○勝ち・●負け・△引き分け（右端が最新）。${PUBLIC_MIN}未満の学校の試合結果は、<a href="${rel}#schools">トップページの「学校を探す」</a>で見られます。</p>`;
    const top = pub.slice(0, 3).map(s => s.name).join('、');
    const jsonLd = breadcrumbLd([['トップ', SITE], ['都道府県別', SITE + 'prefectures/'], [pref]]);
    files.set(`${prefPath(pref)}index.html`, page({ rel, title: `${pref}の高校野球レーティング・強豪校ランキング | 高校野球レーティング`, description: `${pref}の高校野球チームをレーティング順に掲載。${top ? `上位は${top}。` : ''}全国順位・戦績・直近5試合の結果も確認できます。`, canonical: SITE + prefPath(pref), body, updated, section: 'prefectures', jsonLd }));
    // 掲載校のうち最も新しい試合の日
    const prefLast = pub.map(lastGameOf).filter(Boolean).sort().at(-1);
    urls.push({ loc: SITE + prefPath(pref), priority: '0.8', lastmod: prefLast || builtDate });
  }

  // 5) 都道府県一覧
  {
    const rel = '../';
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › 都道府県別</nav>
    <section class="static-hero"><p class="eyebrow">PREFECTURES</p><h1>都道府県別の${nb('高校野球レーティング')}</h1><p class="muted">都道府県を選ぶと、その都道府県の学校をレーティング順に見られます。</p>${strength ? `<p class="page-links"><a href="${rel}strength/">都道府県の強さランキングと順位の推移</a></p>` : ''}</section>
    <div class="table-card"><table class="static-table">
      <thead><tr><th>都道府県</th>${strength ? '<th>強さの順位</th>' : ''}<th>県内1位</th><th>レーティング</th><th class="static-wide">掲載校数</th></tr></thead>
      <tbody>${PREFS.map((p, i) => { const pub = byPref.get(p).filter(isPublic); const t = pub[0]; return `<tr><td><a href="${rel}${prefPath(p)}">${esc(p)}</a><span class="static-sub static-narrow-only">${pub.length}校掲載</span></td>${strength ? `<td>${strengthRanks[i] ? `${strengthRanks[i]}位` : '—'}</td>` : ''}<td class="static-school">${t ? `<a href="${rel}${schoolPath(t)}">${esc(t.name)}</a>` : '—'}</td><td>${t ? fmt(t.rating) : '—'}</td><td class="static-wide">${pub.length}校</td></tr>`; }).join('')}</tbody>
    </table></div>${strength ? `
    <p class="footnote">強さの順位：レーティング上位${strength.pref.top}校の平均で比べた、47都道府県での順位です（<a href="${rel}strength/">都道府県の強さランキング</a>）。</p>` : ''}`;
    files.set('prefectures/index.html', page({ rel, title: '都道府県別の高校野球レーティング | 高校野球レーティング', description: '47都道府県それぞれの高校野球チームを、公式戦の結果から算出したレーティング順に一覧で掲載。', canonical: SITE + 'prefectures/', body, updated, section: 'prefectures', jsonLd: breadcrumbLd([['トップ', SITE], ['都道府県別']]) }));
    urls.push({ loc: SITE + 'prefectures/', priority: '0.8', lastmod: builtDate });
  }

  // 5b) 都道府県・地区の強さランキング。グラフと月の切り替えは strength.js が動かす。JavaScript が動かないときは、表だけを出す
  if (strength) for (const kind of ['pref', 'region']) {
    const isPref = kind === 'pref', rel = isPref ? '../' : '../../', dir = isPref ? 'strength/' : 'strength/regions/';
    const { top, errors, data: history } = strength[kind], view = { rel, ...history }, { areas, values } = view, now = values[0].length - 1;
    const unit = isPref ? '都道府県' : '地区', name = `${unit}の強さランキング`, since = STRENGTH.monthText(view, 0);
    const ranks = STRENGTH.ranksAt(view, now), order = areas.map((_, a) => a).filter(a => ranks[a]).sort((a, b) => ranks[a] - ranks[b]), scale = STRENGTH.scaleAt(view, now);
    // 年ごとの順位：各年の12月。今年は、最後の試合までの順位
    const yearEnds = values[0].map((_, m) => m).filter(m => m === now || STRENGTH.monthParts(view, m)[1] === 12), byYear = yearEnds.map(m => STRENGTH.ranksAt(view, m));
    const bands = isPref ? [5, 10, 20] : [1, 3, 5], band = r => bands.findIndex(n => r <= n) + 1, thisYear = STRENGTH.monthParts(view, now);
    // まん中あたり（上下の2割ずつを除いた範囲）で、順位が1つ違うときの強さの差
    const middle = order.slice(Math.round(order.length * .2), Math.round(order.length * .8)).map(a => values[a][now]), gap = Math.round((middle[0] - middle.at(-1)) / Math.max(1, middle.length - 1));
    const tab = (href, label, on) => `<a href="${rel}${href}"${on ? ' aria-current="page"' : ''}>${label}</a>`;
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › ${isPref ? '' : `<a href="${rel}strength/">都道府県の強さランキング</a> › `}${name}</nav>
    <section class="static-hero">
      <p class="eyebrow">STRENGTH RANKING</p>
      <h1>${nb(`${unit}の`)}${nb('強さランキング')}</h1>
      <p class="muted">レーティング上位${top}校の平均を「強さ」として、${isPref ? '都道府県' : 'センバツの10地区'}を比べています（<a href="#measure">測り方</a>）。${since}からの順位を、月ごとのグラフと<a href="#years">年ごとの表</a>で見られます。</p>
      <nav class="strength-tabs" aria-label="比べる範囲">${tab('strength/', '都道府県', isPref)}${tab('strength/regions/', '地区', !isPref)}</nav>
    </section>
    <noscript><style>.strength-js { display: none; }</style></noscript>
    <section id="trend" class="static-section strength-js">
      <h2>順位の推移</h2>${isPref ? `
      <div class="strength-picker"><div id="strengthPicked" class="rank-compare-selected" aria-live="polite"></div>
        <select id="strengthAdd" aria-label="グラフの線に色を付ける都道府県"><option value="">都道府県に色を付ける</option>${RC.SENBATSU_REGIONS.map(([r, prefs]) => `<optgroup label="${esc(r)}">${prefs.map(p => `<option value="${areas.indexOf(p)}">${esc(p)}</option>`).join('')}</optgroup>`).join('')}</select></div>` : ''}
      <div id="strengthRange" class="range-buttons" role="group" aria-label="グラフの期間">${[[1, '1年'], [3, '3年'], [5, '5年'], [0, '全期間']].map(([n, label]) => `<button class="range-btn${n ? '' : ' active'}" type="button" data-years="${n}" aria-pressed="${!n}">${label}</button>`).join('')}</div>
      <div class="strength-chart ${isPref ? 'is-long' : 'is-short'}"><svg id="strengthChart" class="scrub-chart" role="img" tabindex="0" aria-label="${unit}の強さの順位の推移（${since}から${STRENGTH.monthText(view, now)}まで）。左右の矢印キーで月を、上下の矢印キーで順位を選べます"></svg></div>
      <input id="strengthSlider" class="strength-slider" type="range" min="0" max="${now}" value="${now}" step="1" aria-label="表に出す月" />
      <div id="strengthTip" class="chart-tooltip hidden" role="status" aria-live="polite"></div>
      <p class="footnote">グラフをなぞると、その月の順位と強さが出ます。グラフを押すか、横軸の下のつまみを動かすと、下の表がその月の順位に変わります。${isPref ? '右端の名前を押すと、線に色が付きます。' : ''}</p>
    </section>
    <section id="ranking" class="static-section">
      <div class="strength-head"><h2><span id="strengthMonth">${STRENGTH.monthText(view, now)}</span>の順位</h2>
        <div class="strength-steps strength-js"><button id="strengthPrev" class="btn secondary small" type="button">前の月</button><button id="strengthNext" class="btn secondary small" type="button">次の月</button><button id="strengthLatest" class="btn secondary small" type="button">最新</button></div></div>
      <div class="table-card"><table class="static-table strength-table">
        <thead><tr><th>順位</th><th>${unit}</th><th>強さ</th><th class="static-wide"><span class="plot-scale"><span id="strengthLow">${scale.low}</span><span id="strengthHigh">${scale.high}</span></span></th><th>1年前</th><th class="static-wide">上位${top}校</th></tr></thead>
        <tbody id="strengthRows">${STRENGTH.rowsHtml(view, now)}</tbody>
      </table></div>
    </section>
    <section id="years" class="static-section">
      <h2>年ごとの順位</h2>
      <p class="strength-bands">${bands.map((n, i) => { const from = (bands[i - 1] || 0) + 1; return `<span class="band-${i + 1}">${from < n ? `${from}〜` : ''}${n}位</span>`; }).join('')}</p>
      <div class="table-card"><table class="static-table strength-years">
        <thead><tr><th>${unit}</th>${yearEnds.map(m => `<th>${STRENGTH.monthParts(view, m)[0]}</th>`).join('')}</tr></thead>
        <tbody>${order.map(a => `<tr><th scope="row">${esc(areas[a])}</th>${byYear.map(r => `<td${band(r[a] ?? Infinity) ? ` class="band-${band(r[a])}"` : ''}>${r[a] ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
      <p class="footnote">各年の12月の順位です。${thisYear[1] === 12 ? '' : `${thisYear[0]}年は、${esc(jaDate(latest))}の試合までの順位です。`}</p>
    </section>
    <section id="measure" class="static-section">
      <h2>強さの測り方</h2>
      <p class="muted">その月までの1年間に公式戦に出た学校（合同チームを除く）のうち、レーティング上位${top}校の平均です。${isPref ? '' : '地区は、センバツの地区区分と同じ10地区です。学校の多い地区ほど上位校も多くなるので、高く出やすくなります。'}</p>
      <p class="muted">誤差の目安は±${Math.round(Math.min(...errors))}〜${Math.round(Math.max(...errors))}です。順位のまん中あたりは、1つ違いの差が平均${gap}点なので、近い順位の上下は誤差の範囲と考えてください。</p>
      <p class="muted">強さの数字は、年々少しずつ高くなっています。年をまたいで比べるときは、数字ではなく順位を見てください。</p>
      <p><a href="${rel}#method">レーティングの計算方法</a></p>
    </section>
    <script id="strengthData" type="application/json">${JSON.stringify(view).replace(/</g, '\\u003c')}</script>`;
    const leaders = order.slice(0, 3).map((a, i) => `${i + 1}位${areas[a]}`).join('、');
    const description = `${isPref ? '47都道府県' : `${areas.join('・')}の10地区`}の高校野球の強さを、レーティング上位${top}校の平均で比べたランキング。いまは${leaders}。${since}からの順位の推移を、月ごとのグラフと表で見られます。`;
    const trail = isPref ? [['トップ', SITE], [name]] : [['トップ', SITE], ['都道府県の強さランキング', `${SITE}strength/`], [name]];
    files.set(`${dir}index.html`, page({ rel, title: `高校野球 ${name}と順位の推移 | 高校野球レーティング`, description, canonical: SITE + dir, body, updated, section: 'strength', jsonLd: breadcrumbLd(trail), script: 'strength.js' }));
    urls.push({ loc: SITE + dir, priority: '0.8', lastmod: builtDate });
  }

  // 6) 地区別上位校（センバツ選考前の参考）
  {
    const rel = '../';
    const season = senbatsuSeason;
    const lastAutumn = s => [...s.games].reverse().find(g => AUTUMN_TYPES.has(g.type) && Number(String(g.date).slice(0, 4)) === season);
    const sections = RC.SENBATSU_REGIONS.map(([region, prefs]) => {
      const list = publicSchools.filter(s => prefs.includes(s.pref) && lastAutumn(s)).sort((x, y) => y.rating - x.rating).slice(0, 10);
      return `
    <section class="static-section">
      <h2>${esc(region)}地区</h2>
      <div class="table-card"><table class="static-table">
        <thead><tr><th>順</th><th>学校</th><th>レーティング</th><th class="static-wide">全国順位</th><th class="static-wide">秋の成績</th></tr></thead>
        <tbody>${list.map((s, i) => {
          const g = lastAutumn(s);
          // 最終戦は相手とスコアだけ（大会と回戦は「秋の成績」の最後と同じなので繰り返さない）
          const last = `<span class="match-result-${g.result}">${MARK[g.result]}</span> ${esc(g.opp.name)} ${g.scored}-${g.allowed}`;
          const record = autumnRecordHtml(s.games, season) || '—';
          return `<tr><td>${i + 1}</td><td class="static-school"><a href="${rel}${schoolPath(s)}">${esc(s.name)}</a>（${esc(s.pref)}）<span class="static-sub static-narrow-only static-autumn">${record}</span><span class="static-sub static-narrow-only">最終戦：${last}</span></td><td>${fmt(s.rating)}<span class="static-sub static-narrow-only">全国${s.publicRank}位</span></td><td class="static-wide">${s.publicRank}位</td><td class="static-wide static-autumn">${record}<span class="static-sub">最終戦：${last}</span></td></tr>`;
        }).join('') || '<tr><td colspan="5" class="empty">該当校がありません</td></tr>'}</tbody>
      </table></div>
    </section>`;
    }).join('');
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › 地区別上位校</nav>
    <section class="static-hero">
      <p class="eyebrow">SENBATSU REGIONS</p>
      <h1>${nb(`${season}年秋`)} ${nb('地区別の')}${nb('レーティング上位校')}</h1>
      <p class="muted">センバツ（${season + 1}年春）の地区区分ごとに、${season}年秋の公式戦に出場した学校をレーティングの高い順に並べました。「秋の成績」は${season}年秋の地区大会（地区大会に出ていない学校は都道府県大会）と明治神宮大会での結果、「最終戦」はその秋の最後の公式戦の相手とスコアです。</p>
      <p class="muted">センバツの出場校は、秋季大会の成績などをもとに選考委員会が選びます。この一覧はレーティング順の参考情報で、出場校の予想ではありません。</p>
      <p class="page-links">${cup ? `<a href="${rel}senbatsu/${cup.year}/">センバツ${cup.year} 勝ち上がり確率</a>` : ''}<a href="${rel}${summer.path}">${summer.linkText}</a>${strength ? `<a href="${rel}strength/regions/">地区の強さランキングと順位の推移</a>` : ''}</p>
    </section>${sections}`;
    files.set('senbatsu/index.html', page({ rel, title: `${season}年秋 地区別の高校野球レーティング上位校（センバツ${season + 1}の参考） | 高校野球レーティング`, description: `センバツの地区区分（北海道・東北・関東・東京・北信越・東海・近畿・中国・四国・九州）ごとに、${season}年秋の公式戦に出場した学校をレーティング順に掲載。秋季地区大会・明治神宮大会の成績も確認できます。`, canonical: SITE + 'senbatsu/', body, updated, section: 'senbatsu', jsonLd: breadcrumbLd([['トップ', SITE], ['地区別上位校']]) }));
    urls.push({ loc: SITE + 'senbatsu/', priority: '0.8', lastmod: builtDate });
  }

  // 6b) センバツの勝ち上がり確率（出場校を senbatsu.json に書いたときだけ）
  if (cup) {
    const rel = '../../', { year, bracket, firstMeeting, withdrawn } = cup, title = `センバツ${year} 勝ち上がり確率`, cupName = `第${year - 1928}回選抜高校野球大会`;
    const list = cup.teams.map(t => byKey.get(t.key)), numberOf = new Map(list.map((s, i) => [s, i]));
    // この大会の登録済みの試合
    const games = list.flatMap((s, i) => s.games.filter(g => g.date.startsWith(`${year}-`) && SENBATSU_TYPES.includes(g.type)).map(g => ({ i, j: numberOf.get(g.opp), g })));
    const wins = games.filter(x => x.g.result === 'W' && x.j !== undefined);
    const warn = text => log(`${process.env.GITHUB_ACTIONS ? '::warning::' : '※ '}senbatsu.json：${text}`);
    const places = list.map(s => ({ region: drawRegion(s.pref), pref: s.pref }));
    for (const { i, g } of games.filter(x => x.j === undefined)) warn(`${list[i].name}が対戦した「${g.opp.name}」が teams にありません`);
    if (wins.length && !bracket) warn('試合の結果が登録されていますが、bracket（組み合わせ）が空なので反映していません');
    if (bracket) for (const [i, j] of tooClose(cup, places)) warn(`bracket では、${list[i].name}と${list[j].name}が抽選の決まりより早く当たります。並び順を確かめてください`);
    const { teams: chances, draws, forced } = senbatsuForecast(cup, {
      teams: list.map(s => ({ rating: s.rating, rds: s.rds, pref: s.pref, region: RC.senbatsuRegion(s.pref) })), places,
      results: wins.map(w => [w.i, w.j]),
    });
    if (bracket) for (const { i, j } of wins.filter(w => !chances[w.j].includes(0))) warn(`登録済みの「${list[i].name}が${list[j].name}に勝ち」が bracket の並びと合いません。並び順を確かめてください`);
    // 優勝の確率が高い順。敗退した学校は、勝ち進んだ順（同じならレーティング順）
    const order = list.map((s, i) => i).sort((a, b) => { for (let r = 4; r >= 0; r--) if (chances[a][r] !== chances[b][r]) return chances[b][r] - chances[a][r]; return list[b].rating - list[a].rating; });
    const champion = chances.findIndex(c => c[4] === 1), lastDay = bracket ? wins.map(w => w.g.date).sort().at(-1) : '';
    // 0% と 100% は、結果が決まったときだけ「敗退」「進出」と出す（計算上の小さな確率は「<1%」のように書く）
    const percent = (p, digits) => { const v = p * 100, unit = 10 ** -digits; return v < unit / 2 ? `&lt;${unit}%` : v >= 100 - unit / 2 ? `&gt;${100 - unit}%` : `${v.toFixed(digits)}%`; };
    const cell = (i, r) => {
      const c = chances[i], out = c.indexOf(0);
      if (out >= 0 && r > out) return '—';
      if (r === out) return withdrawn.has(i) ? '辞退' : r === 4 ? '準優勝' : '敗退';
      return c[r] === 1 ? (r === 4 ? '優勝' : '進出') : percent(c[r], r === 4 ? 1 : 0);
    };
    const rows = order.map((i, k) => {
      const s = list[i], shown = isPublic(s), out = chances[i].includes(0);
      const opponent = bracket && chances[i][0] > 0 && chances[i][0] < 1 ? list[bracket[bracket.indexOf(i) ^ 1]] : null;
      return `<tr${i === champion ? ' class="is-champion"' : out ? ' class="is-out"' : ''}><td>${out ? '—' : k + 1}</td><td class="static-school">${oppLink(s, rel)}<span class="static-sub">${nb(esc(s.pref))}${shown ? `<span class="static-narrow-inline"> ${nb(fmt(s.rating))} ${nb(`全国${s.publicRank}位`)}</span>` : ''}</span>${opponent ? `<span class="static-sub">1回戦の相手：${nb(esc(opponent.name))}</span>` : ''}</td><td class="static-wide">${shown ? `${fmt(s.rating)}<span class="static-sub">全国${s.publicRank}位</span>` : '—'}</td>${[0, 1, 2, 3].map(r => `<td>${cell(i, r)}</td>`).join('')}<td><strong>${cell(i, 4)}</strong></td></tr>`;
    }).join('');
    const basis = lastDay ? `${jaDate(lastDay)}までの結果を反映して、残りの試合を計算し直しています。`
      : bracket ? '抽選で決まった組み合わせのとおりに計算しています。'
      : `組み合わせが決まる前なので、抽選の決まりに合う組み合わせを${draws / 1e4}万通り作り、その平均を出しています。`;
    const lead = champion >= 0 ? `
      <p class="muted">${cupName}は、${jaDate(lastDay)}の決勝で${esc(list[champion].name)}（${esc(list[champion].pref)}）が優勝しました。出場した${list.length}校がどこまで勝ち上がったかを載せています。</p>` : `
      <p class="muted">${cupName}に出場する${list.length}校が、それぞれどこまで勝ち上がるかの確率です。優勝の確率が高い順に並べています。${basis}</p>
      <p class="muted">レーティングだけを使った非公式の独自計算で、結果を断定するものではありません。</p>`;
    const notes = [
      champion < 0 && `いまのレーティングと誤差の目安から計算しています（<a href="${rel}#method">計算方法</a>）。レーティングには誤差があるので、各校の力を誤差の範囲で少しずつ変えながら${draws * 2 / 1e4}万回計算し、平均しています。けが、体調、投手の疲れなどは考えていません。四捨五入しているので、優勝の確率を足しても100%ちょうどにならないことがあります。`,
      !bracket && `組み合わせは、同じ地区の学校は${firstMeeting.region}、同じ都道府県の学校は${firstMeeting.pref}まで当たらないように作っています（関東と東京は同じ地区として扱っています）。${forced ? '出場校が多くて分けきれない地区は、できるだけ離しています。' : ''}`,
      !list.every(isPublic) && `レーティング${PUBLIC_MIN}未満の学校は、レーティングと順位を載せていません。`,
    ].filter(Boolean).map(t => `
    <p class="footnote">${t}</p>`).join('');
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › <a href="${rel}senbatsu/">地区別上位校</a> › ${title}</nav>
    <section class="static-hero">
      <p class="eyebrow">SENBATSU ${year}</p>
      <h1>${nb(`センバツ${year}`)} ${nb('勝ち上がり確率')}</h1>${lead}
    </section>
    <div class="table-card"><table class="static-table static-results static-forecast">
      <thead><tr><th>順</th><th>学校</th><th class="static-wide">レーティング</th><th>2回戦</th><th>8強</th><th>4強</th><th>決勝</th><th>優勝</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>${notes}`;
    const description = champion >= 0 ? `${cupName}（センバツ${year}）に出場した${list.length}校がどこまで勝ち上がったかを、レーティングとあわせて掲載。優勝は${list[champion].name}（${list[champion].pref}）。`
      : `${cupName}（センバツ${year}）に出場する${list.length}校の、2回戦・8強・4強・決勝に進む確率と優勝する確率を、独自のレーティングから計算して掲載。優勝の確率が高いのは${order.slice(0, 3).map(i => list[i].name).join('、')}の順。`;
    files.set(`senbatsu/${year}/index.html`, page({ rel, title: `${title}（優勝・決勝・4強・8強） | 高校野球レーティング`, description, canonical: `${SITE}senbatsu/${year}/`, body, updated, section: 'senbatsu', jsonLd: breadcrumbLd([['トップ', SITE], ['地区別上位校', SITE + 'senbatsu/'], [title]]) }));
    urls.push({ loc: `${SITE}senbatsu/${year}/`, priority: '0.8', lastmod: builtDate });
    log(`センバツ${year}：${bracket ? `組み合わせ決定済み・結果 ${wins.length}試合` : `組み合わせ決定前（${draws}通りの平均${forced ? `・分けきれない組 ${forced}` : ''}）`}`);
  }

  // 7) 記録（歴代チームの最高レーティング・番狂わせ・秋に伸びた学校）
  {
    const rel = '../', season = senbatsuSeason;
    const { peaks, upsets, risers } = siteRecords(publicSchools.filter(s => historyByKey.has(s.key)), season);
    const school = s => nb(`<a href="${rel}${schoolPath(s)}">${esc(s.name)}</a>（${esc(s.pref)}）`);
    const event = g => `${nb(esc(slashDate(g.date)))} ${esc(g.tournament)} ${esc(g.stage)}`;
    const wld = games => { const n = r => games.filter(g => g.result === r).length, d = n('D'); return `${n('W')}勝${n('L')}敗${d ? `${d}分` : ''}`; };
    const table = (heads, rows) => `<div class="table-card"><table class="static-table static-records">
        <thead><tr>${heads}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
    const body = `
    <nav class="breadcrumb" aria-label="パンくずリスト"><a href="${rel}">トップ</a> › 記録</nav>
    <section class="static-hero">
      <p class="eyebrow">RECORDS</p>
      <h1>${nb('高校野球')}${nb('レーティングの記録')}</h1>
      <p class="muted">2021年夏以降の公式戦から、レーティングが最も高かったチーム、番狂わせ、${season}年秋に伸びた学校をまとめました。いまのレーティングが${PUBLIC_MIN}以上の学校が対象です。</p>
      <nav class="page-links" aria-label="このページの内容"><a href="#peaks">歴代最高レーティング</a><a href="#upsets">番狂わせ</a><a href="#risers">${season}年秋に伸びた学校</a></nav>
    </section>
    <section id="peaks" class="static-section">
      <h2>歴代最高レーティング</h2>
      ${table('<th>順</th><th>学校</th><th>最高</th><th class="static-wide">最高になった試合</th>', peaks.map(({ s, g }, i) => {
        const game = `${event(g)} <span class="nb"><span class="match-result-${g.result}">${MARK[g.result]}</span> ${g.scored}-${g.allowed} ${esc(g.opp.name)}</span>`;
        return `<tr><td>${i + 1}</td><td class="static-school">${school(s)}<span class="static-sub static-narrow-only">${game}</span></td><td><strong>${fmt(g.after)}</strong></td><td class="static-wide static-event">${game}</td></tr>`;
      }).join(''))}
      <p class="footnote">その試合を終えた時点のレーティング。同じ学校でも、チーム（新チームの発足から翌年の夏まで）ごとに1つずつ数えています。強い学校と弱い学校の差は年々少しずつ広がっているので、最近のチームほど高く出やすくなっています。</p>
    </section>
    <section id="upsets" class="static-section">
      <h2>番狂わせ</h2>
      ${table('<th>順</th><th>試合</th><th>勝つ確率</th><th class="static-wide">大会</th>', upsets.map(({ s, g }, i) => `<tr><td>${i + 1}</td><td class="static-school">${nb(`<span class="match-result-W">○</span> ${school(s)}`)} <strong>${g.scored}-${g.allowed}</strong> ${school(g.opp)}<span class="static-sub">試合前のレーティング ${fmt(g.before)} 対 ${fmt(g.oppBefore)}</span><span class="static-sub static-narrow-only">${event(g)}</span></td><td><strong>${(g.chance * 100).toFixed(1)}%</strong></td><td class="static-wide static-event">${event(g)}</td></tr>`).join(''))}
      <p class="footnote">「勝つ確率」は、両校の試合前のレーティングと誤差の目安（RD）から計算した、勝った学校の勝率の目安です（<a href="${rel}#method">計算方法</a>）。低い順に並べています。</p>
    </section>
    <section id="risers" class="static-section">
      <h2>${season}年秋に伸びた学校</h2>
      ${table('<th>順</th><th>学校</th><th>上昇</th><th class="static-wide">秋の成績</th><th class="static-wide">いまのレーティング</th>', risers.map(({ s, games, gain }, i) => {
        const result = autumnRecordHtml(s.games, season);
        return `<tr><td>${i + 1}</td><td class="static-school">${school(s)}<span class="static-sub static-narrow-only static-autumn">${nb(wld(games))} · ${result}</span></td><td><strong class="delta-positive">${fmtDelta(gain)}</strong><span class="static-sub static-narrow-only">いま ${fmt(s.rating)}</span></td><td class="static-wide static-autumn">${wld(games)}<span class="static-sub">${result}</span></td><td class="static-wide">${fmt(s.rating)}<span class="static-sub">全国${s.publicRank}位</span></td></tr>`;
      }).join('') || '<tr><td colspan="5" class="empty">該当校がありません</td></tr>')}
      <p class="footnote">${season}年秋の都道府県大会・地区大会・明治神宮大会の試合で増えたレーティングの合計です。この秋より前の試合が${RISER_MIN_GAMES}試合に満たない学校は、数字がまだ定まっていないので除いています。</p>
    </section>`;
    files.set('records/index.html', page({ rel, title: '高校野球レーティングの記録（歴代最高・番狂わせ） | 高校野球レーティング', description: `2021年夏以降の高校野球公式戦から、歴代チームの最高レーティング、レーティング差を覆した番狂わせ、${season}年秋に大きく伸びた学校を、それぞれ上位20まで掲載。`, canonical: SITE + 'records/', body, updated, section: 'records', jsonLd: breadcrumbLd([['トップ', SITE], ['記録']]) }));
    urls.push({ loc: SITE + 'records/', priority: '0.8', lastmod: builtDate });
    log(`記録ページ：歴代最高 ${peaks.length}件 / 番狂わせ ${upsets.length}件 / 秋に伸びた学校 ${risers.length}件`);
  }

  // 7b) 大会の振り返り記事と一覧、夏の地方大会のトーナメント表
  const notice = process.env.GITHUB_ACTIONS ? '::warning::' : '※ ', cups = quals.pages(reviews);
  for (const a of [...reviews.pages, ...cups]) {
    files.set(`${a.path}index.html`, page({ rel: a.rel, title: a.title, description: a.description, canonical: SITE + a.path, body: a.body, updated, section: 'reviews', jsonLd: breadcrumbLd(a.crumbs.map(([name, path]) => path === undefined ? [name] : [name, SITE + path])) }));
    urls.push({ loc: SITE + a.path, priority: a.priority, lastmod: a.end > REVIEWS_SINCE ? a.end : REVIEWS_SINCE });
  }
  for (const { name, error } of [...reviews.failed, ...quals.failed]) log(`${notice}「${name}」のページを作れなかったので、載せていません（${error.message}）`);
  for (const name of tools.gaps) log(`${notice}大会の振り返り「${name}」は、試合の記録がそろわないので、トーナメント表と優勝確率を載せていません（不戦勝があったときは、reviews.mjs の WALKOVERS に1行足してください）`);
  for (const name of quals.gaps) log(`${notice}夏の地方大会「${name}」は、試合の記録がそろわないので、トーナメント表と優勝確率を載せていません（不戦勝があったときは、qualifiers.mjs の WALKOVERS に1行足してください）`);
  log(`大会の振り返り：${Math.max(reviews.pages.length - 1, 0)}本${reviews.latest ? `（いちばん新しいもの：${reviews.latest.name}）` : ''} / 夏の地方大会：${quals.facts.length}大会`);

  // 7c) 夏の甲子園の予想
  files.set(`${summer.path}index.html`, page({ rel: summer.rel, title: summer.title, description: summer.description, canonical: SITE + summer.path, body: summer.body, updated, section: 'summer', jsonLd: breadcrumbLd(summer.crumbs.map(([name, path]) => path === undefined ? [name] : [name, SITE + path])) }));
  urls.push({ loc: SITE + summer.path, priority: '0.9', lastmod: builtDate });
  for (const text of summer.warnings) log(`${notice}夏の甲子園の予想：${text}`);
  if (summer.jsonNote) log(summer.jsonNote);
  log(`夏の甲子園の予想：${summer.summary}`);

  // 8) サイトマップ（lastmod はページの中身が最後に変わりうる日。毎回同じ日付にすると検索エンジンが参考にしなくなる）
  files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod || builtDate}</lastmod><priority>${u.priority}</priority></url>`).join('\n')}\n</urlset>\n`);
  log(`生成：学校ページ ${publicSchools.length} / 都道府県ページ ${PREFS.length} / サイトマップ ${urls.length}件`);
  return { files, stats: { schools: schools.length, publicSchools: publicSchools.length, unmatched, matches: matches.length } };
}

// ---------- 実行 ----------
// CSS と JavaScript は、説明だけの行（// と /* */）をのぞいて公開する（読み込む量が2割ほど減る）
const COMMENT_LINES = /^[ \t]*(?:\/\/.*|\/\*(?:(?!\*\/)[\s\S])*\*\/[ \t]*)\n/gm;
function copySiteFiles(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (EXCLUDE.has(e.name) || e.name.endsWith('.mjs')) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copySiteFiles(s, d);
    else if (/\.(?:css|js)$/.test(e.name)) fs.writeFileSync(d, fs.readFileSync(s, 'utf8').replace(COMMENT_LINES, ''));
    else fs.copyFileSync(s, d);
  }
}
// フォント（fonts.json。作り方は tools/fonts.mjs）。使う文字ごとに小さく分けたファイルと、その読み込み方を fonts/ に書き出す。ブラウザは、ページにある文字の分だけを読み込む
// 戻り値は、フォントに入っている文字
function writeFonts() {
  const { notice, faces, slices } = JSON.parse(fs.readFileSync(path.join(ROOT, 'fonts.json'), 'utf8')), dir = path.join(OUT, 'fonts');
  fs.mkdirSync(dir, { recursive: true });
  const rules = slices.flatMap(({ face, file, range, data }) => {
    fs.writeFileSync(path.join(dir, file), Buffer.from(data, 'base64'));
    return faces[face].weights.map(weight => `@font-face{font-family:"${faces[face].family}";font-weight:${weight};font-display:swap;src:url(${file}) format("woff2");unicode-range:${range}}`);
  });
  fs.writeFileSync(path.join(dir, 'fonts.css'), `/*\n${notice.join('\n')}\n*/\n${rules.join('\n')}\n`);
  return new Set(slices.map(s => s.text).join(''));
}
// ページが読み込んでよい場所の決まり（CSP）。ここに無い場所のプログラムや、ページの中に直接書いたプログラムは、ブラウザが動かさない
// 試合や修正の提案の文字に悪意のあるものが混ざっても、管理画面のログイン情報（ブラウザの中にある）を取られないようにするため
// 外のサービスを使うときは、ここにも足す（足さないと動かない。止めた理由は、ブラウザの開発者用のコンソールに出る）
function securityPolicy(isTop) {
  // ログインなどに使う部品（supabase-js）を読み込み、Supabase につなぐのは、トップページだけ
  const library = isTop ? ` ${fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/ data-supabase="([^"]+)"/)[1]}` : '';
  const database = isTop ? ` ${new URL(readConfig().url).origin}` : '';
  return `default-src 'none'; script-src 'self' https://static.cloudflareinsights.com/beacon.min.js${library}; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self' https://cloudflareinsights.com${database}; base-uri 'none'; form-action 'self'`;
}
// 公開するすべての HTML（トップページと生成ページ）に、読み込んでよい場所の決まりと、アクセス解析のコードを入れる。Google の確認用ファイルは除く。
const CHARSET_TAG = '<meta charset="utf-8" />';
function finishPages(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { n += finishPages(p); continue; }
    if (!e.name.endsWith('.html') || /^google[0-9a-f]+\.html$/.test(e.name)) continue;
    const html = fs.readFileSync(p, 'utf8');
    if (!html.includes('</body>') || html.includes('cloudflareinsights')) continue;
    if (!html.includes(CHARSET_TAG)) console.log(`※ ${path.relative(OUT, p)} に ${CHARSET_TAG} の行が無いので、読み込んでよい場所の決まりを入れられませんでした`);
    fs.writeFileSync(p, html.replace(CHARSET_TAG, `${CHARSET_TAG}\n  <meta http-equiv="Content-Security-Policy" content="${securityPolicy(p === path.join(OUT, 'index.html'))}" />`).replace('</body>', `${ANALYTICS_SNIPPET}\n</body>`)); n++;
  }
  return n;
}
function writeFiles(files) {
  for (const [rel, content] of files) {
    const p = path.join(OUT, ...rel.split('/').map(seg => decodeURIComponent(seg)));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

// 公開中のページが Supabase の最新の計算結果（rating_cache_meta.built_at）と同じかを調べる。
// 定期実行ではこの結果を見て、変わっていなければ作り直さない（Supabase の通信量を節約）。
async function checkForUpdate() {
  const cfg = readConfig();
  const live = (await fetchAll(cfg, 'rating_cache_meta', 'id,built_at', 'id.asc')).find(m => Number(m.id) === 1)?.built_at || null;
  let deployed = null;
  try {
    const res = await fetch(`${SITE}data/matches-meta.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) deployed = (await res.json())?.built_at || null;
  } catch { /* 取れなければ作り直す */ }
  const changed = !live || !deployed || Date.parse(live) !== Date.parse(deployed);
  console.log(`公開中: ${deployed || 'なし'} / 最新: ${live || 'なし'} → ${changed ? '作り直す' : '変更なし'}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

// 出場校や組み合わせを書くファイル（senbatsu.json・summer.json。書き方は README）
function readDraw(name) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8')); }
  catch (e) { throw new Error(`${name} を読めませんでした。「,」や「"」の書き忘れや余分がないか確かめてください（${e.message}）`); }
}

async function main() {
  if (process.argv.includes('--check')) return checkForUpdate();
  fs.rmSync(OUT, { recursive: true, force: true });
  copySiteFiles(ROOT, OUT);
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  const fontChars = writeFonts();
  const fixtureIdx = process.argv.indexOf('--fixture');
  let data;
  try {
    if (fixtureIdx > 0) {
      data = JSON.parse(fs.readFileSync(process.argv[fixtureIdx + 1], 'utf8'));
      if (data.appConfig === undefined) { try { data.appConfig = readConfig().app; } catch { data.appConfig = null; } }
    } else data = await loadData(readConfig());
  } catch (e) {
    // 手動の更新（push）ではデータが取れなくてもサイト本体は公開する。定期実行では失敗させ、前回の公開内容を残す。
    if (process.env.GITHUB_EVENT_NAME === 'push') { console.warn('データ取得に失敗したため、生成ページなしで公開します:', e.message); finishPages(OUT); return; }
    throw e;
  }
  if (!data.ratings?.length || !data.matches?.length) throw new Error('取得したデータが空です');
  const unknown = [...new Set([...data.ratings.map(r => r.school_name), ...new Set(data.matches.map(m => m.tournament))].join(''))].filter(c => !fontChars.has(c));
  if (unknown.length) console.log(`※ フォントに入っていない文字：${unknown.join('')}（端末の書体で表示されます。足すときは node tools/fonts.mjs --add ${unknown.join('')}）`);
  const { files } = buildSite(data, console.log, { indexHtml: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), senbatsu: readDraw('senbatsu.json'), summer: readDraw('summer.json') });
  writeFiles(files);
  console.log(`アクセス解析のコードと、読み込んでよい場所の決まりを ${finishPages(OUT)} ページに追加`);
}

export { buildSite, computeRatings, loadData, readConfig };
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  // GitHub Actions では、失敗した理由を実行結果の画面の上に出す（senbatsu.json・summer.json の書き間違いなどに気づけるように）
  main().catch(e => { if (process.env.GITHUB_ACTIONS) console.log(`::error::${String(e.message).replace(/\n/g, '%0A')}`); console.error(e); process.exit(1); });
}
