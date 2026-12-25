(() => {
  "use strict";

  // league.js が待つ「レーティング一覧の準備完了」（app.js の開始を待つ間も league.js が使えるよう、最初に作る）
  let globalRatingReadyResolved=false;
  let resolveGlobalRatingReady=null;
  if(!window.KOKOYAKYU_RATING_CACHE_READY){
    window.KOKOYAKYU_RATING_CACHE_READY=new Promise(resolve=>{resolveGlobalRatingReady=resolve;});
  }
  // レーティング計算の共通部品（rating-core.js）。index.html で app.js より前に読み込む。
  // 古い index.html や古い rating-core.js がブラウザに残っているときは、ここで新しいものを読み込んでから始める。
  if(window.KokoyakyuRatingCore?.setSearchAliases)main();
  else{
    const script=document.createElement('script');
    script.src='rating-core.js?v=20261224-2';
    script.onload=main;
    script.onerror=()=>{
      console.error('rating-core.js を読み込めませんでした');
      const status=document.getElementById('dataStatus');if(status)status.textContent='読込エラー';
      if(!globalRatingReadyResolved&&resolveGlobalRatingReady){globalRatingReadyResolved=true;resolveGlobalRatingReady(null);}
    };
    document.head.appendChild(script);
  }

  function main(){
  const RC = window.KokoyakyuRatingCore;
  const cfg = window.APP_CONFIG || {};
  const ratingCfg = RC.ratingConfig(cfg);
  const PUBLIC_RATING_MIN = ratingCfg.publicMin;
  const PAGE_SIZE = 1000;
  const DEFAULT_SITE_SETTINGS = Object.freeze({
    id: 1,
    public_k_values: false, public_ranking: true, public_pref_share: true, public_prefectures: true, public_school_details: true,
    public_record_search: true, public_rating_history: true, public_rank_compare: true, public_simulator: true,
    public_correction_proposals: true, public_methodology: true,
    new_team_retention_rate: 0.5
  });
  // 大会区分（11種類のタグ）と既定のK値は rating-core.js にあります
  const TOURNAMENT_TYPES = RC.TOURNAMENT_TYPES;
  const DEFAULT_K_SETTINGS = RC.DEFAULT_K_SETTINGS;

  const state = {
    client: null, session: null, authMode: null, matches: [], schools: [], schoolMap: new Map(),
    ranking: [], prefs: [], proposals: [], editHistory: [], schoolAliases: [], schoolAliasMap: new Map(), schoolMasters: [], schoolMasterById: new Map(), schoolNameMap: new Map(), aliasSuggestions: [], aliasesAvailable: true, schoolMasterAvailable: true, schoolVariantAvailable: true, ready: false, historyYears: '1', compareStartDate: '', compareEndDate: '', rankingDate: '', rankingDateIsLatest: true, selectedSchoolKey: null, schoolSearchHits: [], compareSchoolKeys: [], compareColors: new Map(), compareRange: '3', compareTable: null, historyChartArgs: null, rankCompareSearchHits: [], showDuplicatesOnly: false, duplicateGroups: [], prefExpanded: false, rankingPage: 1, rankingPageSize: 20, rankSnapshotCache: new Map(), historicalRankingCache: new Map(), deferredRenderHandle: null, duplicateCacheDirty: true, matchSortCache: null,
    settings: {...DEFAULT_SITE_SETTINGS}, settingsAvailable: true, settingsSource: 'default',
    kSettings: {...DEFAULT_K_SETTINGS}, kSettingsAvailable: true, kSettingsSource: 'default', missingTournamentTypeCount: 0,
    mergeProposalAKey: null, mergeProposalBKey: null, mergeProposalAHits: [], mergeProposalBHits: [], mergeProposalAvailable: true, correctionProposalAvailable: true, resultProposalMatch: null, resultProposalHits: [], staticMatchIds: null, simSchools: {A: null, B: null}, simSchoolHits: {A: [], B: []}, simTouched: false,
    selectedRankingPrefs: new Set(), prefShareTopN: 100, prefShareSortYear: null, prefShareSortDir: 'desc', editingSchoolAliasId: null, tournamentAliases: [], tournamentAliasesAvailable: true, tournamentAliasMap: new Map(), editingTournamentAliasId: null,
    fullMatchesLoaded: false, fullMatchesPromise: null, ratingCacheAvailable: true, cacheMode: false, cacheMeta: null, cacheActualMeta: null, lazyRenderedSections: new Set(), lazySectionObserver: null,
    schoolDetails: new Map(), schoolDetailPromises: new Map()
  };
  const $ = (id) => document.getElementById(id);
  const els = {
    dataStatus:$('dataStatus'), setupNotice:$('setupNotice'), searchInput:$('searchInput'), rankingPrefChooser:$('rankingPrefChooser'), rankingPrefSummary:$('rankingPrefSummary'), rankingPrefOptions:$('rankingPrefOptions'), rankingPrefSelectAll:$('rankingPrefSelectAll'), rankingPrefClear:$('rankingPrefClear'), ratingMinFilter:$('ratingMinFilter'), ratingMaxFilter:$('ratingMaxFilter'), rankingDate:$('rankingDate'), rankingDateLatest:$('rankingDateLatest'), rankingPageSize:$('rankingPageSize'), rankingPrev:$('rankingPrev'), rankingNext:$('rankingNext'), rankingPageNumbers:$('rankingPageNumbers'), rankingPageStatus:$('rankingPageStatus'), rankingActiveOnly:$('rankingActiveOnly'),
    rankingBody:$('rankingBody'), rankingOthers:$('rankingOthers'), rankingFootnote:$('rankingFootnote'), matchCount:$('matchCount'), dataUpdated:$('dataUpdated'), schoolCount:$('schoolCount'),
    prefCount:$('prefCount'), latestMatchDate:$('latestMatchDate'), prefShareTitle:$('prefShareTitle'), prefShareTopN:$('prefShareTopN'), prefShareStatus:$('prefShareStatus'), prefShareHead:$('prefShareHead'), prefShareBody:$('prefShareBody'), prefCards:$('prefCards'), prefSort:$('prefSort'), prefShowMoreButton:$('prefShowMoreButton'),
    schoolSearch:$('schoolSearch'), schoolSearchResults:$('schoolSearchResults'), schoolLayout:$('schoolLayout'), schoolPref:$('schoolPref'),
    schoolName:$('schoolName'), schoolRecord:$('schoolRecord'), schoolPageLink:$('schoolPageLink'), schoolRating:$('schoolRating'), schoolRank:$('schoolRank'), schoolPrefRank:$('schoolPrefRank'), schoolPrefRankLabel:$('schoolPrefRankLabel'),
    schoolDelta:$('schoolDelta'), schoolForm:$('schoolForm'), historyChart:$('historyChart'), historyTooltip:$('historyTooltip'), recentMatches:$('recentMatches'),
    historyRange:$('historyRange'), historyRangeStatus:$('historyRangeStatus'), matchYearFilter:$('matchYearFilter'),
    publicCorrectionProposal:$('publicCorrectionProposal'), schoolMergeProposalForm:$('schoolMergeProposalForm'), schoolMergeProposalType:$('schoolMergeProposalType'),
    mergeProposalSchoolA:$('mergeProposalSchoolA'), mergeProposalSchoolAResults:$('mergeProposalSchoolAResults'), mergeProposalSchoolASelected:$('mergeProposalSchoolASelected'),
    mergeProposalSchoolB:$('mergeProposalSchoolB'), mergeProposalSchoolBResults:$('mergeProposalSchoolBResults'), mergeProposalSchoolBSelected:$('mergeProposalSchoolBSelected'),
    schoolMergeProposalSubmit:$('schoolMergeProposalSubmit'), schoolMergeProposalClear:$('schoolMergeProposalClear'), schoolMergeProposalMessage:$('schoolMergeProposalMessage'), schoolMergeProposalFields:$('schoolMergeProposalFields'), matchResultProposalFields:$('matchResultProposalFields'), resultProposalMatchSearch:$('resultProposalMatchSearch'), resultProposalMatchResults:$('resultProposalMatchResults'), resultProposalMatchSelected:$('resultProposalMatchSelected'), resultProposalScoreA:$('resultProposalScoreA'), resultProposalScoreB:$('resultProposalScoreB'), resultProposalSourceUrl:$('resultProposalSourceUrl'), resultProposalComment:$('resultProposalComment'),
    rankCompareSearch:$('rankCompareSearch'), rankCompareSearchResults:$('rankCompareSearchResults'), rankCompareSelected:$('rankCompareSelected'), rankCompareStartDate:$('rankCompareStartDate'), rankCompareEndDate:$('rankCompareEndDate'), rankCompareRange:$('rankCompareRange'), rankCompareStatus:$('rankCompareStatus'), rankCompareChart:$('rankCompareChart'), rankCompareTooltip:$('rankCompareTooltip'), rankCompareTableDetails:$('rankCompareTableDetails'), rankCompareTable:$('rankCompareTable'),
    simSchoolA:$('simSchoolA'), simSchoolAResults:$('simSchoolAResults'), simSchoolB:$('simSchoolB'), simSchoolBResults:$('simSchoolBResults'), ratingA:$('ratingA'), ratingB:$('ratingB'), kValue:$('kValue'), simResult:$('simResult'), adminUnavailable:$('adminUnavailable'),
    loginPanel:$('loginPanel'), loginForm:$('loginForm'), loginEmail:$('loginEmail'), loginPassword:$('loginPassword'), loginMessage:$('loginMessage'),
    showResetButton:$('showResetButton'), resetRequestPanel:$('resetRequestPanel'), resetRequestForm:$('resetRequestForm'), resetEmail:$('resetEmail'),
    resetRequestMessage:$('resetRequestMessage'), backToLoginButton:$('backToLoginButton'), passwordSetupPanel:$('passwordSetupPanel'),
    passwordSetupTitle:$('passwordSetupTitle'), passwordSetupDescription:$('passwordSetupDescription'), passwordSetupForm:$('passwordSetupForm'),
    newPassword:$('newPassword'), newPasswordConfirm:$('newPasswordConfirm'), passwordSetupMessage:$('passwordSetupMessage'),
    adminPanel:$('adminPanel'), adminEmail:$('adminEmail'), logoutButton:$('logoutButton'), ratingCacheRebuildButton:$('ratingCacheRebuildButton'), ratingCacheAdminStatus:$('ratingCacheAdminStatus'), matchForm:$('matchForm'), matchFormTitle:$('matchFormTitle'),
    editingMatchId:$('editingMatchId'), matchDate:$('matchDate'), tournament:$('tournament'), tournamentType:$('tournamentType'), stage:$('stage'), teamA:$('teamA'), prefA:$('prefA'),
    scoreA:$('scoreA'), teamB:$('teamB'), prefB:$('prefB'), scoreB:$('scoreB'), matchK:$('matchK'), sourceUrl:$('sourceUrl'),
    saveMatchButton:$('saveMatchButton'), cancelEditButton:$('cancelEditButton'), matchFormMessage:$('matchFormMessage'), adminMatchesBody:$('adminMatchesBody'),
    adminMatchKeyword:$('adminMatchKeyword'), adminMatchDate:$('adminMatchDate'), adminMatchTournament:$('adminMatchTournament'), adminMatchSchool:$('adminMatchSchool'),
    adminMatchSearchStatus:$('adminMatchSearchStatus'), adminMatchClear:$('adminMatchClear'), duplicateStatus:$('duplicateStatus'), duplicateScanButton:$('duplicateScanButton'),
    reloadButton:$('reloadButton'), reloadProposalsButton:$('reloadProposalsButton'), proposalAdminList:$('proposalAdminList'), duplicateMergeList:$('duplicateMergeList'), duplicateSelectAll:$('duplicateSelectAll'), duplicateMergeButton:$('duplicateMergeButton'), normalizeTournamentButton:$('normalizeTournamentButton'), normalizeTournamentStatus:$('normalizeTournamentStatus'), aliasPref:$('aliasPref'), aliasNamesContainer:$('aliasNamesContainer'), aliasAddNameButton:$('aliasAddNameButton'), aliasCanonical:$('aliasCanonical'), aliasAddButton:$('aliasAddButton'), aliasCancelEditButton:$('aliasCancelEditButton'), aliasRefreshButton:$('aliasRefreshButton'), aliasMessage:$('aliasMessage'), aliasList:$('aliasList'), aliasListPrefFilter:$('aliasListPrefFilter'), aliasSuggestionList:$('aliasSuggestionList'), tournamentAliasYear:$('tournamentAliasYear'), tournamentAliasName1:$('tournamentAliasName1'), tournamentAliasName2:$('tournamentAliasName2'), tournamentAliasName3:$('tournamentAliasName3'), tournamentAliasName4:$('tournamentAliasName4'), tournamentAliasName5:$('tournamentAliasName5'), tournamentAliasName6:$('tournamentAliasName6'), tournamentAliasCanonical:$('tournamentAliasCanonical'), tournamentAliasSaveButton:$('tournamentAliasSaveButton'), tournamentAliasCancelEditButton:$('tournamentAliasCancelEditButton'), tournamentAliasRefreshButton:$('tournamentAliasRefreshButton'), tournamentAliasMessage:$('tournamentAliasMessage'), tournamentAliasYearFilter:$('tournamentAliasYearFilter'), tournamentAliasList:$('tournamentAliasList'), schoolReplaceFrom:$('schoolReplaceFrom'), schoolReplaceTo:$('schoolReplaceTo'), schoolReplaceMode:$('schoolReplaceMode'), schoolReplacePreviewButton:$('schoolReplacePreviewButton'), schoolReplaceApplyButton:$('schoolReplaceApplyButton'), schoolReplaceStatus:$('schoolReplaceStatus'), schoolReplacePreview:$('schoolReplacePreview'), reloadHistoryButton:$('reloadHistoryButton'), editHistoryList:$('editHistoryList'), heroInitial:$('heroInitial'), heroDivisor:$('heroDivisor'), heroK:$('heroK'), heroFormula:$('heroFormula'), methodKText:$('methodKText'),
    siteSettingsForm:$('siteSettingsForm'), siteNewTeamRetention:$('siteNewTeamRetention'), siteAutumnQualifierK:$('siteAutumnQualifierK'), siteAutumnRegionalK:$('siteAutumnRegionalK'), siteMeijiJinguK:$('siteMeijiJinguK'), siteSpringKoshienEarlyK:$('siteSpringKoshienEarlyK'), siteSpringKoshienFinalK:$('siteSpringKoshienFinalK'), siteSpringQualifierK:$('siteSpringQualifierK'), siteSpringRegionalK:$('siteSpringRegionalK'), siteSummerQualifierK:$('siteSummerQualifierK'), siteSummerMainEarlyK:$('siteSummerMainEarlyK'), siteSummerMainFinalK:$('siteSummerMainFinalK'), siteKokuspoK:$('siteKokuspoK'), siteSettingsMessage:$('siteSettingsMessage'), matchKValues:$('matchKValues'), ratingHistoryBlock:$('ratingHistoryBlock'), heroRetention:$('heroRetention'), methodRetentionText:$('methodRetentionText')
  };

  try{
    const savedPrefShareTopN=Math.trunc(Number(localStorage.getItem('kokoyakyu_pref_share_top_n')));
    if(Number.isFinite(savedPrefShareTopN)&&savedPrefShareTopN>=1&&savedPrefShareTopN<=1000){
      state.prefShareTopN=savedPrefShareTopN;
      if(els.prefShareTopN)els.prefShareTopN.value=String(savedPrefShareTopN);
    }
  }catch(_){}
  function publishGlobalRatingSnapshot(value){
    const rows=Array.isArray(value)?value:state.schools;
    if(Array.isArray(rows)&&rows.length){
      window.KOKOYAKYU_RATING_SNAPSHOT=rows.map(s=>({
        school_key:s.key,school_name:s.name,prefecture:canonicalPref(s.pref),rating:Number(s.rating),is_joint:Boolean(s.isJoint),active_last_year:Boolean(s.activeLastYear??hasOfficialGameInPastYear(s)),all_rank:Number(s.allRank)||null,public_rank:Number(s.publicRank)||null,pref_rank:Number(s.prefRank)||null
      }));
    }
    if(!globalRatingReadyResolved&&resolveGlobalRatingReady){globalRatingReadyResolved=true;resolveGlobalRatingReady(window.KOKOYAKYU_RATING_SNAPSHOT||null);}
    window.dispatchEvent(new CustomEvent('kokoyakyu:ratings-ready',{detail:window.KOKOYAKYU_RATING_SNAPSHOT||null}));
  }
  const RESULT_MARKS={W:'○',L:'●',D:'△'};
  const RESULT_WORDS={W:'勝ち',L:'負け',D:'引き分け'};
  function resultMark(r){return RESULT_MARKS[r]||escapeHtml(r);}
  function formMarks(form){const list=String(form||'').split('').filter(Boolean);if(!list.length)return '—';return `<span class="form-marks" title="左が古い試合、右端が最新" aria-label="直近${list.length}試合（古い順）：${list.map(r=>RESULT_WORDS[r]||r).join('、')}">${list.map(r=>`<span class="match-result-${r}">${resultMark(r)}</span>`).join('')}</span>`;}
  function adminRequested(){try{if(location.hash==='#admin')sessionStorage.setItem('kokoyakyuShowAdmin','1');return sessionStorage.getItem('kokoyakyuShowAdmin')==='1';}catch(_e){return location.hash==='#admin';}}
  function syncOperatorVisibility(signed){const el=document.getElementById('admin');if(el)el.classList.toggle('operator-hidden',!(signed||state.authMode||detectAuthModeFromUrl()||adminRequested()));}
  function escapeHtml(v){return String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');}
  // 出典URLは http / https のものだけリンクにする（投稿された javascript: などのURLを開かせない）
  function safeHttpUrl(v){const s=String(v??'').trim();if(!s)return '';try{const u=new URL(s,location.href);return u.protocol==='http:'||u.protocol==='https:'?u.href:'';}catch(_e){return '';}}
  function authRedirectUrl(){return `${location.origin}${location.pathname}`;}
  function detectAuthModeFromUrl(){const q=new URLSearchParams(location.search),h=new URLSearchParams(location.hash.replace(/^#/,''));const t=h.get('type')||q.get('type');return t==='recovery'?'recovery':t==='invite'?'invite':null;}
  function getAuthErrorFromUrl(){const q=new URLSearchParams(location.search),h=new URLSearchParams(location.hash.replace(/^#/,''));return h.get('error_description')||q.get('error_description')||h.get('error')||q.get('error')||null;}
  function clearAuthUrl(){history.replaceState({},document.title,authRedirectUrl());}
  function isConfigReady(){const u=String(cfg.supabaseUrl||''),k=String(cfg.supabasePublishableKey||'');return u.startsWith('https://')&&u.includes('.supabase.co')&&!u.includes('PASTE_')&&k.length>20&&!k.includes('PASTE_');}

  // 学校名・都道府県・大会名の正規化とレーティング計算は rating-core.js の共通部品を使う（build-static.mjs と同じ計算）
  const normalizeJointName=RC.normalizeJointName;
  const canonicalPref=RC.canonicalPref;
  const PREFECTURE_ORDER=Object.freeze(['北海道','青森','岩手','宮城','秋田','山形','福島','茨城','栃木','群馬','埼玉','千葉','東京','神奈川','新潟','富山','石川','福井','山梨','長野','岐阜','静岡','愛知','三重','滋賀','京都','大阪','兵庫','奈良','和歌山','鳥取','島根','岡山','広島','山口','徳島','香川','愛媛','高知','福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄']);
  const PREFECTURE_ORDER_INDEX=new Map(PREFECTURE_ORDER.map((pref,index)=>[pref,index]));
  function comparePrefectureOrder(a,b){
    const pa=canonicalPref(a),pb=canonicalPref(b),ia=PREFECTURE_ORDER_INDEX.get(pa),ib=PREFECTURE_ORDER_INDEX.get(pb);
    if(ia!==undefined&&ib!==undefined)return ia-ib;
    if(ia!==undefined)return -1;if(ib!==undefined)return 1;
    return pa.localeCompare(pb,'ja');
  }
  const REGION_PREFS=RC.REGION_PREFS;
  const canonicalTournament=RC.canonicalTournament;
  function tournamentAliasNameKey(name){return String(name??'').normalize('NFKC').trim().replace(/\s+/g,' ');}
  function rebuildTournamentAliasMap(){
    state.tournamentAliasMap=new Map();
    for(const row of state.tournamentAliases){
      const year=String(row.year??'').trim();
      const canonical=String(row.canonical_name??'').trim();
      if(!year||!canonical)continue;
      for(let i=1;i<=6;i++){
        const name=String(row[`name_${i}`]??'').trim();
        if(name)state.tournamentAliasMap.set(`${year}||${tournamentAliasNameKey(name)}`,canonical);
      }
      state.tournamentAliasMap.set(`${year}||${tournamentAliasNameKey(canonical)}`,canonical);
    }
  }
  function canonicalTournamentForYear(name,year){
    const key=`${String(year??'').trim()}||${tournamentAliasNameKey(name)}`;
    return state.tournamentAliasMap.get(key)||canonicalTournament(name);
  }
  const schoolKey=RC.schoolKey;
  function formatRating(v){return Number(v).toFixed(1);}
  // 回戦の表記（登録データの「1•2回戦」の • を、日本語の中黒「・」にして表示する。build-static.mjs の stageText と同じ）
  function stageLabel(v){return String(v??'').replace(/•/g,'・');}
  // 日本時間の日付「2026-12-18」（レーティングを計算し直した時刻 built_at から）
  function jstDateOf(iso){const t=Date.parse(iso||'');return Number.isFinite(t)?new Date(t+9*3600e3).toISOString().slice(0,10):'';}
  // 日付の表記：一覧やグラフは「2026/11/25」、文の中は「2026年11月25日」（build-static.mjs の slashDate・jaDate と同じ）
  function formatDate(v){return String(v??'').replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$1/$2/$3');}
  function jaDate(v){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v??''));return m?`${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`:String(v??'');}
  // 「187勝27敗」。引き分けがあるときだけ「3分」を付ける
  function recordText(w,l,d){return `${Number(w||0)}勝${Number(l||0)}敗${Number(d||0)?`${Number(d)}分`:''}`;}
  function schoolGameCount(s){return s?.games?.length||Number(s?.wins||0)+Number(s?.losses||0)+Number(s?.draws||0);}
  function formatDelta(v){const n=Number(v||0);if(Math.abs(n)<.05)return '±0.0';return `${n>0?'+':''}${n.toFixed(1)}`;}
  function deltaClass(v){return v>.05?'delta-positive':v<-.05?'delta-negative':'';}
  function expectation(a,b){return RC.expectation(a,b,ratingCfg.divisor);}

  function tournamentTypeLabel(type){return TOURNAMENT_TYPES[type]?.label||type||'未設定';}
  const inferTournamentTypeLegacy=RC.inferTournamentTypeLegacy;
  const effectiveTournamentType=RC.effectiveTournamentType;
  function kForType(type){return RC.kForType(type,state.kSettings,ratingCfg.defaultK);}
  function inferK(match){return RC.inferK(match,{kForType,defaultK:ratingCfg.defaultK});}
  function prefScope(pref){const p=String(pref||'');return p==='北海道'?'道内':p==='東京'?'都内':(p==='京都'||p==='大阪')?'府内':'県内';}
  function newTeamRetentionRate(){return RC.retentionRateFrom(setting('new_team_retention_rate'));}
  function normalizeMatch(m){return RC.normalizeMatch(m,resolveTeamIdentity);}
  const compareMatches=RC.compareMatches;
  function schoolMatchesArea(school,area){if(!area)return true;if(REGION_PREFS[area])return REGION_PREFS[area].includes(school?.pref);return Boolean(school?.areas?.has(area)||school?.pref===area);}

  // レーティング計算（rating-core.js）。K値・新チーム継承率・学校名辞書は、その時点の設定と辞書を使う
  function ratingContext(){
    return {initial:ratingCfg.initial,divisor:ratingCfg.divisor,defaultK:ratingCfg.defaultK,publicMin:PUBLIC_RATING_MIN,kForType,retentionRate:newTeamRetentionRate(),resolveTeamIdentity};
  }
  function buildRatings(raw){return RC.buildRatings(raw,ratingContext());}
  function median(v){if(!v.length)return null;const s=[...v].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;}
  function average(v){return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;}
  function buildPrefStats(schools){const g=new Map();for(const s of schools){if(s.isJoint)continue;if(!g.has(s.pref))g.set(s.pref,[]);g.get(s.pref).push(s);}return [...g].map(([pref,items])=>{const d=[...items].sort((a,b)=>b.rating-a.rating||a.name.localeCompare(b.name,'ja')),values=d.map(x=>x.rating),n=Math.max(1,Math.ceil(d.length*.25));return{pref,count:items.length,topSchool:d[0]?.name||'—',topRating:d[0]?.rating??null,median:median(values),top5:average(values.slice(0,5)),top25:average(values.slice(0,n))};});}

  // GitHub Actions が作る全試合データ（data/matches-meta.json の file）を優先して使う（Supabaseの転送量を減らし、表示も速くするため）。
  // 高速表示データと同じ時点のものだけ採用し、管理者ログイン中は常にSupabaseから最新を取得する。
  // 新しい形式（rating-core.js の packMatches）は試合IDを持たないので、修正提案を送るときだけ data/match-ids.json から引く（resolveMatchId）
  async function fetchStaticMatches(){
    if(state.session?.user||!state.cacheMeta?.built_at)return null;
    try{
      const want=Date.parse(state.cacheMeta.built_at),v=encodeURIComponent(state.cacheMeta.built_at);
      const metaRes=await fetch(`data/matches-meta.json?v=${v}`,{cache:'no-cache'});
      if(!metaRes.ok)return null;
      const meta=await metaRes.json();
      if(Date.parse(meta?.built_at)!==want)return null;
      if(meta.format===RC.MATCHES_FORMAT&&/^data\/[\w.-]+\.json$/.test(String(meta.file||''))){
        const res=await fetch(`${meta.file}?v=${v}`);
        if(!res.ok)return null;
        const rows=RC.unpackMatches(await res.json(),{builtAt:state.cacheMeta.built_at});
        if(rows&&/^data\/[\w.-]+\.json$/.test(String(meta.ids_file||'')))state.staticMatchIds={builtAt:state.cacheMeta.built_at,file:meta.ids_file,promise:null};
        return rows;
      }
      const res=await fetch(`data/matches.json?v=${v}`);
      if(!res.ok)return null;
      const json=await res.json();
      if(Date.parse(json?.built_at)!==want||!Array.isArray(json.rows)||!Array.isArray(json.columns)||json.rows.length!==Number(json.match_count))return null;
      const cols=json.columns;
      return json.rows.map(r=>Object.fromEntries(cols.map((c,i)=>[c,r[i]])));
    }catch(e){console.warn('静的な試合データを使えないため、Supabaseから読み込みます。',e);return null;}
  }
  async function fetchAllMatches(){
    const staticRows=await fetchStaticMatches();
    if(staticRows)return staticRows;
    const columns='id,date,tournament,tournament_type,stage,team_a,pref_a,score_a,team_b,pref_b,score_b,k,source_url,created_at';
    // 1ページ分を読む。受信が途中で切れると、supabase-js は壊れた本文をそのまま error.message に入れて返すか、行が無いまま成功として返す。
    // 足りない内容で計算すると、ずれたレーティングを公開してしまうので、行数まで確かめる。そろわないときは2回まで読み直し、それでもだめならエラーにする（計算も保存もしない）
    async function fetchPage(from,total=null){
      const size=total===null?PAGE_SIZE:Math.min(PAGE_SIZE,total-from);
      for(let attempt=0;attempt<3;attempt++){
        if(attempt)await new Promise(resolve=>setTimeout(resolve,attempt*1000));
        const res=await state.client.from('matches').select(columns,total===null?{count:'exact'}:{}).order('date',{ascending:true}).order('created_at',{ascending:true}).order('id',{ascending:true}).range(from,from+size-1);
        if(res.error&&res.status>=400)throw res.error; // サーバーが断ったときは、読み直しても変わらない
        const rows=res.data||[],count=total??res.count;
        if(!res.error&&Number.isInteger(count)&&rows.length===Math.min(size,count-from))return {rows,count};
        console.warn(`試合データを最後まで受信できませんでした（${from+1}件目から）。`);
      }
      throw new Error('試合データを最後まで受信できませんでした。');
    }
    const {rows,count}=await fetchPage(0),CONCURRENCY=4;
    for(let from=PAGE_SIZE;from<count;from+=PAGE_SIZE*CONCURRENCY){
      const starts=Array.from({length:CONCURRENCY},(_,i)=>from+i*PAGE_SIZE).filter(start=>start<count);
      for(const page of await Promise.all(starts.map(start=>fetchPage(start,count))))rows.push(...page.rows);
    }
    return rows;
  }
  async function fetchRatingCacheMeta(){
    if(!state.client)return {data:null,error:new Error('Supabase client unavailable')};
    const columns='id,match_count,school_count,active_school_count,first_match_date,latest_match_date,built_at,cache_version,is_dirty';
    let res=await state.client.from('rating_cache_meta').select(columns).eq('id',1).maybeSingle();
    if(res.error&&/is_dirty/i.test(res.error.message||'')){
      res=await state.client.from('rating_cache_meta').select('id,match_count,school_count,active_school_count,first_match_date,latest_match_date,built_at,cache_version').eq('id',1).maybeSingle();
      if(!res.error&&res.data)res.data={...res.data,is_dirty:false};
    }
    return res;
  }
  async function fetchRatingCacheRows(){
    const columns='school_key,school_name,prefecture,rating,last_delta,wins,losses,draws,form,is_joint,all_rank,public_rank,pref_rank,first_game_date,last_game_date,active_last_year';
    const all=[];
    for(let from=0;;from+=PAGE_SIZE){
      const r=await state.client.from('rating_current').select(columns).order('all_rank',{ascending:true}).range(from,from+PAGE_SIZE-1);
      if(r.error)throw r.error;
      const rows=r.data||[];all.push(...rows);
      if(rows.length<PAGE_SIZE)break;
    }
    return all;
  }
  // data/ratings.json：レーティング一覧に加え、集計の時点（meta）・公開設定（settings）・K値（k_settings）も入っている（build-static.mjs）
  async function fetchStaticRatingRows(){
    try{
      const res=await fetch('data/ratings.json',{cache:'no-cache'});
      if(!res.ok)return null;
      const json=await res.json();
      if(!json?.built_at||!Array.isArray(json.columns)||!Array.isArray(json.rows))return null;
      const cols=json.columns,obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:null;
      const meta=obj(json.meta)&&Date.parse(json.meta.built_at)===Date.parse(json.built_at)?json.meta:null;
      const rows=json.rows.map(r=>Object.fromEntries(cols.map((c,i)=>[c,r[i]])));
      // 旧校名・別表記（[行番号, 名前, …]）を検索に登録する。辞書を読み込み済みなら、そちら（rebuildSchoolAliasMap）を使う
      if(!state.schoolMasters.length)RC.setSearchAliases(new Map((json.aliases||[]).filter(([i])=>rows[i]).map(([i,...names])=>[ratingRowKey(rows[i]),names])));
      return {built_at:json.built_at,meta,settings:obj(json.settings),kSettings:Array.isArray(json.k_settings)?json.k_settings:null,rows};
    }catch(_){return null;}
  }
  // Supabase の設定をまだ読めていない間は、data/ratings.json に入っている公開設定と K値を使う（非公開の機能が一瞬見えたりしないように）
  function applyStaticSettings(staticCache){
    if(!staticCache)return;
    if(state.settingsSource==='default'&&staticCache.settings){state.settings={...DEFAULT_SITE_SETTINGS,...staticCache.settings};state.settingsSource='static';}
    if(state.kSettingsSource==='default'&&staticCache.kSettings?.length){state.kSettings=RC.kSettingsFromRows(staticCache.kSettings);state.kSettingsSource='static';}
    renderStaticConfig();applyPublicVisibility();
  }
  function publicSettingsSignature(){return JSON.stringify(Object.keys(DEFAULT_SITE_SETTINGS).filter(k=>k.startsWith('public_')).map(k=>setting(k)!==false));}
  function ratingRowKey(row){return String(row.school_key||schoolKey(String(row.school_name||'').trim(),canonicalPref(row.prefecture)));}
  function schoolFromRatingCache(row){
    const pref=canonicalPref(row.prefecture),name=String(row.school_name||'').trim(),key=ratingRowKey(row);
    const rating=Number(row.rating),lastDelta=Number(row.last_delta||0),wins=Number(row.wins||0),losses=Number(row.losses||0),draws=Number(row.draws||0);
    return {key,name,pref,rating:Number.isFinite(rating)?rating:ratingCfg.initial,lastDelta:Number.isFinite(lastDelta)?lastDelta:0,wins,losses,draws,form:String(row.form||''),isJoint:Boolean(row.is_joint),allRank:Number(row.all_rank)||null,publicRank:Number(row.public_rank)||null,prefRank:Number(row.pref_rank)||null,rank:Number(row.public_rank)||null,firstGameDate:row.first_game_date||null,lastGameDate:row.last_game_date||null,activeLastYear:Boolean(row.active_last_year),history:[],games:[],areas:new Set([pref]),cacheOnly:true,lastTransitionYear:null,autumnSeasonYears:new Set()};
  }
  function cacheIsStale(){return Boolean(state.cacheMeta?.is_dirty);}
  function cacheStatusLabel(){
    const count=Number(state.cacheMeta?.match_count||0).toLocaleString('ja-JP');
    return cacheIsStale()?`${count}試合（集計を更新中）`:`${count}試合`;
  }
  // レーティング一覧（rating_current と同じ列の行）を画面に反映する。source は 'static'（data/ratings.json）か 'supabase'
  function applyRatingRows(rows,meta,source){
    const schools=rows.map(schoolFromRatingCache).sort((a,b)=>(a.allRank||999999)-(b.allRank||999999)||a.name.localeCompare(b.name,'ja'));
    const map=new Map(schools.map(x=>[x.key,x]));
    const publicSchools=schools.filter(s=>s.publicRank!==null&&s.rating>=PUBLIC_RATING_MIN).sort((a,b)=>(a.publicRank||999999)-(b.publicRank||999999));
    const rerender=state.ready;
    state.ratingCacheSource=source;state.cacheMeta=meta;state.cacheActualMeta=null;state.schoolDetails=new Map();state.schoolDetailPromises=new Map();state.schoolMap=map;state.schools=schools;state.ranking=publicSchools;state.prefs=buildPrefStats(schools);state.matches=[];state.fullMatchesLoaded=false;state.cacheMode=true;state.ready=true;markMatchDataChanged();
    // 表示済みの画面を新しいデータで描き直すときは、遅れて描く部分（都道府県別・学校詳細など）も描き直す
    if(rerender)state.lazyRenderedSections.clear();
    setDataStatus(cacheStatusLabel());publishGlobalRatingSnapshot(schools);renderAll(true);return true;
  }
  // 一般の閲覧者：Supabase の応答を待たずに、data/ratings.json（集計の時点・公開設定つき）で先に表示する
  function showStaticRatingCache(staticCache){
    if(state.session?.user||!staticCache?.meta||!staticCache.rows?.length)return false;
    try{return applyRatingRows(staticCache.rows,staticCache.meta,'static');}
    catch(e){console.warn('data/ratings.json を表示できませんでした。',e);return false;}
  }
  // early：init で先に始めておいた読み込み（{meta, rows}）。無ければここで読み込む
  // shownStatic：data/ratings.json で表示済み。最新の集計と同じ時点なら、集計の状態（更新中かどうか）だけを反映する
  async function loadRatingCache(early=null,{shownStatic=false}={}){
    if(!state.client)return false;
    try{
      // 一般の閲覧者は GitHub Pages の data/ratings.json を使う（Supabase の通信量を節約）。
      // 中身が最新の集計（rating_cache_meta.built_at）と一致しないとき・運営者ログイン中は Supabase から読む。
      const [metaResp,staticCache]=await Promise.all([
        early?.meta||fetchRatingCacheMeta(),
        state.session?.user?Promise.resolve(null):(early?.rows||fetchStaticRatingRows())
      ]);
      if(metaResp.error)throw metaResp.error;
      if(!metaResp.data)return shownStatic&&state.ratingCacheSource==='static';
      const staticOk=Boolean(staticCache&&Date.parse(staticCache.built_at)===Date.parse(metaResp.data.built_at)&&staticCache.rows.length);
      if(shownStatic&&staticOk&&state.ratingCacheSource==='static'&&!state.session?.user){
        state.cacheMeta={...state.cacheMeta,...metaResp.data};setDataStatus(cacheStatusLabel());return true;
      }
      const rows=staticOk?staticCache.rows:await fetchRatingCacheRows();
      if(!rows.length)return false;
      return applyRatingRows(rows,metaResp.data,staticOk?'static':'supabase');
    }catch(error){
      // data/ratings.json で表示済みなら、Supabase に届かなくてもそのまま使う
      if(shownStatic&&state.ratingCacheSource==='static'){console.warn('最新の集計を確認できなかったため、公開中のデータで表示しています。',error);return true;}
      state.ratingCacheAvailable=false;
      if(!globalRatingReadyResolved&&resolveGlobalRatingReady){globalRatingReadyResolved=true;resolveGlobalRatingReady(null);}
      console.warn('高速表示キャッシュを利用できません。従来方式へ切り替えます。',error);
      return false;
    }
  }
  // 学校名・大会名の辞書を読み込む。読み込めたら true（読み込めなかったときは、次に呼ばれたときに読み直す）
  async function ensureNameDictionaries(){
    if(!state.client)return false;
    if(!state.dictionaryPromise){
      state.dictionaryPromise=(async()=>{
        let schoolOk=false,tournamentOk=true;
        const tasks=[loadSchoolAliases().then(ok=>{schoolOk=ok;})];
        if(state.session?.user)tasks.push(loadTournamentAliases().then(ok=>{tournamentOk=ok!==false;}));
        else tasks.push((async()=>{
          const {data,error}=await state.client.from('tournament_aliases').select('id,year,name_1,name_2,name_3,name_4,name_5,name_6,canonical_name');
          if(!error){state.tournamentAliases=data||[];rebuildTournamentAliasMap();}
          else{tournamentOk=false;console.warn('tournament_aliases unavailable:',error.message);}
        })());
        await Promise.all(tasks);
        return schoolOk&&tournamentOk;
      })().catch(e=>{console.warn('名称辞書の読み込みに失敗しました',e);return false;});
    }
    const ok=await state.dictionaryPromise;
    if(!ok)state.dictionaryPromise=null;
    return ok;
  }
  async function ensureFullMatches(reason='詳細データ', forceRefresh=false){
    // 管理画面からCSVをSupabaseへ直接インポートした後でも、
    // 再計算時は必ずDBの最新状態を取り直せるようにする。
    if(forceRefresh){
      if(state.fullMatchesPromise){
        try{await state.fullMatchesPromise;}catch(_e){}
      }
      state.fullMatchesLoaded=false;
      state.fullMatchesPromise=null;
      // 学校名・大会名の辞書も読み直す（データベースへ直接登録した名前を、ページを開き直さなくても計算に使えるようにする）
      state.dictionaryPromise=null;
    }
    if(state.fullMatchesLoaded)return true;
    if(state.fullMatchesPromise)return state.fullMatchesPromise;
    state.fullMatchesPromise=(async()=>{
      setDataStatus(`${reason}を読み込み中…`);
      try{
        // 学校名・大会名の辞書を読み込んでから計算する（管理者が作る高速表示データと同じ条件にそろえる）
        // 読み込みの途中で表示中の集計が新しい時点に変わったら（init は data/ratings.json を先に表示するため）、その時点の全試合データで読み直す
        let matches=[],dictOk=false;
        for(let tries=0;tries<3;tries++){
          const builtAt=state.cacheMeta?.built_at??null;
          [matches,dictOk]=await Promise.all([fetchAllMatches(),ensureNameDictionaries()]);
          const nowBuiltAt=state.cacheMeta?.built_at??null;if(nowBuiltAt===builtAt||Date.parse(nowBuiltAt)===Date.parse(builtAt))break;
        }
        // 公開中のレーティングは、辞書で表記の違いをまとめて計算している。辞書なしで計算すると同じ学校が別の学校に分かれ、公開中の値と食い違うため計算しない
        // 運営者の計算結果は公開用に保存されるので、全試合を読み込んだ後の読み直しでも同じように計算しない
        if(!dictOk&&(state.cacheMode||isAdmin())){
          setDataStatus(cacheStatusLabel());
          showSetupNotice(isAdmin()?'学校名・大会名の辞書を読み込めなかったため、計算を中止しました。公開中のレーティングは変わっていません。時間をおいて、もう一度お試しください。':'学校名の辞書を読み込めなかったため、過去の日付のランキングや順位の推移などを計算できませんでした。時間をおいて、もう一度お試しください。');
          return false;
        }
        if(isAdmin()&&!await ensureLiveSettings()){
          setDataStatus(cacheStatusLabel());
          showSetupNotice('K係数と新チーム継承率の設定を読み込めなかったため、計算を中止しました。公開中のレーティングは変わっていません。時間をおいて、もう一度お試しください。');
          return false;
        }
        state.matches=matches;state.missingTournamentTypeCount=matches.filter(m=>!m.tournament_type).length;
        const r=buildRatings(matches);state.schoolMap=r.map;state.schools=r.schools;state.ranking=r.publicSchools;state.prefs=buildPrefStats(r.schools);state.fullMatchesLoaded=true;state.cacheMode=false;state.ready=true;markMatchDataChanged();setDataStatus(`${matches.length.toLocaleString('ja-JP')}試合`);publishGlobalRatingSnapshot(r.schools);
        if(state.missingTournamentTypeCount)console.warn(`大会タグ未設定: ${state.missingTournamentTypeCount}試合。upgrade-tournament-tags.sql を実行してください。`);
        renderAll(true);return true;
      }catch(e){console.error(e);setDataStatus('読込エラー');showSetupNotice(`Supabaseから試合データを取得できませんでした。<br><code>${escapeHtml(e.message)}</code>`);return false;}
      finally{state.fullMatchesPromise=null;}
    })();
    return state.fullMatchesPromise;
  }
  function currentRatingCacheRows(){
    return state.schools.map(s=>({
      school_key:s.key,school_name:s.name,prefecture:canonicalPref(s.pref),rating:Number(s.rating),last_delta:Number(s.lastDelta||0),wins:Number(s.wins||0),losses:Number(s.losses||0),draws:Number(s.draws||0),form:String(s.form||''),is_joint:Boolean(s.isJoint),all_rank:Number(s.allRank)||null,public_rank:Number(s.publicRank)||null,pref_rank:Number(s.prefRank)||null,first_game_date:s.firstGameDate||s.history?.[0]?.date||null,last_game_date:s.games?.at(-1)?.match?.date||s.history?.at(-1)?.date||null,active_last_year:hasOfficialGameInPastYear(s),updated_at:new Date().toISOString()
    }));
  }
  async function persistRatingCache({silent=false}={}){
    if(!state.client||!state.session?.user||!state.fullMatchesLoaded)return false;
    const button=els.ratingCacheRebuildButton,status=els.ratingCacheAdminStatus;
    // 保存は公開用のレーティングをすべて入れ替えるので、試合が0件のまま保存すると、データベースから全校のレーティングが消える
    if(!state.matches.length){if(status)status.textContent='試合データが0件のため、保存しませんでした。公開中のレーティングは変わっていません。';return false;}
    if(button)button.disabled=true;if(status&&!silent)status.textContent='高速表示キャッシュを保存中…';
    try{
      const rows=currentRatingCacheRows();
      const dates=state.matches.map(m=>m.date).filter(Boolean).sort();
      const meta={id:1,match_count:state.matches.length,school_count:state.schools.filter(s=>!s.isJoint).length,active_school_count:state.schools.filter(s=>!s.isJoint&&hasOfficialGameInPastYear(s)).length,first_match_date:dates[0]||null,latest_match_date:dates.at(-1)||null,built_at:new Date().toISOString(),cache_version:2,is_dirty:false};
      const rpc=await state.client.rpc('replace_rating_cache',{p_rows:rows,p_meta:meta});
      if(rpc.error){
        console.warn('replace_rating_cache RPC unavailable; batch fallback:',rpc.error.message);
        const del=await state.client.from('rating_current').delete().neq('school_key','');if(del.error)throw del.error;
        for(let i=0;i<rows.length;i+=500){const r=await state.client.from('rating_current').upsert(rows.slice(i,i+500),{onConflict:'school_key'});if(r.error)throw r.error;}
        let mr=await state.client.from('rating_cache_meta').upsert(meta,{onConflict:'id'});if(mr.error&&/is_dirty/i.test(mr.error.message||'')){const legacy={...meta};delete legacy.is_dirty;mr=await state.client.from('rating_cache_meta').upsert(legacy,{onConflict:'id'});}if(mr.error)throw mr.error;
      }
      state.ratingCacheAvailable=true;state.cacheMeta=meta;state.cacheActualMeta=null;publishGlobalRatingSnapshot(state.schools);
      if(status)status.textContent=`更新完了：${meta.match_count.toLocaleString('ja-JP')}試合・${rows.length.toLocaleString('ja-JP')}チーム（${new Date(meta.built_at).toLocaleString('ja-JP')}）`;
      return true;
    }catch(e){console.error(e);if(status)status.textContent=`キャッシュ更新に失敗しました: ${e.message||e}`;return false;}
    finally{if(button)button.disabled=false;}
  }
  async function rebuildRatingCache(){
    if(!state.session?.user)return;
    const status=els.ratingCacheAdminStatus;
    if(status)status.textContent='全試合と学校名・大会名の辞書を読み込んで、レーティングを再計算しています…';
    // ここではメモリ上の古い試合データや辞書を再利用せず、Supabaseから必ず全件再取得する。
    const ok=await ensureFullMatches('レーティング再計算用の全試合',true);
    if(ok)await persistRatingCache();
    else if(status)status.textContent='再計算できませんでした。公開中のレーティングは変わっていません。時間をおいて、もう一度お試しください。';
  }

  function markMatchDataChanged(){state.rankSnapshotCache.clear();state.historicalRankingCache.clear();state.duplicateCacheDirty=true;state.matchSortCache=null;}
  function rebuildFromLocalMatches(deferSecondary=true){const r=buildRatings(state.matches);state.schoolMap=r.map;state.schools=r.schools;state.ranking=r.publicSchools;state.prefs=buildPrefStats(r.schools);state.missingTournamentTypeCount=state.matches.filter(m=>!m.tournament_type).length;state.fullMatchesLoaded=true;state.cacheMode=false;markMatchDataChanged();setDataStatus(`${state.matches.length.toLocaleString('ja-JP')}試合`);renderAll(deferSecondary);}
  async function loadMatches(){const ok=await ensureFullMatches('全試合',true);if(ok&&state.session?.user&&state.ratingCacheAvailable)await persistRatingCache({silent:true});return ok;}
  function setDataStatus(t){els.dataStatus.textContent=t;}
  function showSetupNotice(h){els.setupNotice.innerHTML=h;els.setupNotice.classList.remove('hidden');}
  function hideSetupNotice(){els.setupNotice.classList.add('hidden');els.setupNotice.innerHTML='';}
  function isAdmin(){return Boolean(state.session?.user);}
  function setting(key){return state.settings?.[key] ?? DEFAULT_SITE_SETTINGS[key];}
  function featureVisible(name){return isAdmin() || setting(`public_${name}`)!==false;}
  function autumnQualifierK(){return kForType('autumn_qualifier');}
  function autumnRegionalK(){return kForType('autumn_regional');}
  function meijiJinguK(){return kForType('meiji_jingu');}
  function springKoshienEarlyK(){return kForType('spring_koshien_early');}
  function springKoshienFinalK(){return kForType('spring_koshien_final');}
  function springQualifierK(){return kForType('spring_qualifier');}
  function springRegionalK(){return kForType('spring_regional');}
  function summerQualifierK(){return kForType('summer_qualifier');}
  function summerMainEarlyK(){return kForType('summer_main_early');}
  function summerMainFinalK(){return kForType('summer_main_final');}
  function kokuspoK(){return kForType('kokuspo');}
  function configuredKValues(){return Object.keys(TOURNAMENT_TYPES).map(kForType);}
  function ratingVisibleSchools(){return isAdmin()?state.schools:state.ranking;}
  function canViewSchoolRating(school){return Boolean(school)&&(isAdmin()||school.rating>=PUBLIC_RATING_MIN);}
  function syncPublicSettingToggles(){
    document.querySelectorAll('.admin-public-toggle').forEach(label=>{
      const input=label.querySelector('[data-setting]');
      label.classList.toggle('hidden',!isAdmin());
      if(input){input.checked=setting(input.dataset.setting)!==false;input.disabled=!isAdmin();}
    });
  }
  function applyPublicVisibility(){
    document.querySelectorAll('[data-public-feature]').forEach(el=>el.classList.toggle('hidden',!featureVisible(el.dataset.publicFeature)));
    document.querySelectorAll('[data-public-subfeature]').forEach(el=>el.classList.toggle('hidden',!featureVisible(el.dataset.publicSubfeature)));
    document.querySelectorAll('[data-public-feature-nav]').forEach(el=>el.classList.toggle('hidden',!featureVisible(el.dataset.publicFeatureNav)));
    syncPublicSettingToggles();
  }
  const LAZY_SECTION_RENDERERS={
    'pref-share-trend':()=>renderPrefShareTrend(),
    'prefectures':()=>renderPrefCards(),
    'schools':()=>renderSchoolProfile(),
    'rank-compare':()=>{renderRankCompareSelected();renderRankCompareChart();},
    'simulator':()=>fillSimDefaults(),
    'admin':()=>{renderAdminMatches();renderAliasSuggestions();syncSiteSettingsForm();}
  };
  function sectionNearViewport(el,margin=650){if(!el||el.classList.contains('hidden'))return false;const r=el.getBoundingClientRect();return r.bottom>=-margin&&r.top<=window.innerHeight+margin;}
  function renderLazySection(id,force=false){const fn=LAZY_SECTION_RENDERERS[id],el=document.getElementById(id);if(!fn||!el||el.classList.contains('hidden'))return;if(!force&&state.lazyRenderedSections.has(id))return;fn();state.lazyRenderedSections.add(id);}
  function renderVisibleLazySections(force=false){for(const id of Object.keys(LAZY_SECTION_RENDERERS)){const el=document.getElementById(id);if(sectionNearViewport(el))renderLazySection(id,force);}}
  function setupLazySectionRendering(){
    if(state.lazySectionObserver){renderVisibleLazySections(false);return;}
    if('IntersectionObserver' in window){
      state.lazySectionObserver=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){const id=entry.target.id;renderLazySection(id,false);}}},{rootMargin:'650px 0px'});
      for(const id of Object.keys(LAZY_SECTION_RENDERERS)){const el=document.getElementById(id);if(el)state.lazySectionObserver.observe(el);}
    }
    renderVisibleLazySections(false);
  }
  function renderSecondaryViews(){setupLazySectionRendering();renderVisibleLazySections(true);syncSiteSettingsForm();}
  function scheduleSecondaryViews(){
    if(state.deferredRenderHandle!==null){if('cancelIdleCallback' in window)cancelIdleCallback(state.deferredRenderHandle);else clearTimeout(state.deferredRenderHandle);}
    const run=()=>{state.deferredRenderHandle=null;setupLazySectionRendering();};
    state.deferredRenderHandle='requestIdleCallback' in window?requestIdleCallback(run,{timeout:900}):setTimeout(run,250);
  }
  function renderAll(deferSecondary=false){hideSetupNotice();applyPublicVisibility();renderSummary();renderPrefFilter();renderRanking();syncSiteSettingsForm();if(deferSecondary)scheduleSecondaryViews();else renderSecondaryViews();}
  function hasOfficialGameInPastYear(school){
    if(school?.cacheOnly)return Boolean(school.activeLastYear);
    if(!school||!Array.isArray(school.games)||!school.games.length)return false;
    const now=new Date();
    const cutoff=new Date(now);
    cutoff.setFullYear(cutoff.getFullYear()-1);
    cutoff.setHours(0,0,0,0);
    return school.games.some(g=>{
      const dateText=g?.match?.date;
      if(!dateText)return false;
      const d=new Date(`${dateText}T00:00:00`);
      return Number.isFinite(d.getTime())&&d>=cutoff&&d<=now;
    });
  }
  function renderSummary(){
    const matchCount=state.fullMatchesLoaded?state.matches.length:Number(state.cacheActualMeta?.match_count??state.cacheMeta?.match_count??0);
    const activeCount=state.fullMatchesLoaded?state.schools.filter(s=>!s.isJoint&&hasOfficialGameInPastYear(s)).length:Number(state.cacheMeta?.active_school_count||state.schools.filter(s=>!s.isJoint&&s.activeLastYear).length);
    const latest=state.fullMatchesLoaded?state.matches.map(m=>m.date).filter(Boolean).sort().at(-1):(state.cacheActualMeta?.latest_match_date||state.cacheMeta?.latest_match_date);
    if(els.matchCount)els.matchCount.textContent=Number(matchCount||0).toLocaleString('ja-JP');if(els.dataUpdated)els.dataUpdated.textContent=formatDate(jstDateOf(state.cacheMeta?.built_at))||'—';els.schoolCount.textContent=Number(activeCount||0).toLocaleString('ja-JP');if(els.prefCount)els.prefCount.textContent=state.prefs.length.toLocaleString('ja-JP');els.latestMatchDate.textContent=formatDate(latest)||'—';
  }
  function renderPrefFilter(){
    if(!els.rankingPrefOptions)return;
    const source=ratingVisibleSchools();
    const prefs=[...new Set(source.map(s=>canonicalPref(s.pref)).filter(Boolean))].sort(comparePrefectureOrder);
    state.selectedRankingPrefs=new Set([...state.selectedRankingPrefs].filter(p=>prefs.includes(p)));
    els.rankingPrefOptions.innerHTML=prefs.map(p=>`<label class="ranking-pref-option"><input type="checkbox" value="${escapeHtml(p)}" ${state.selectedRankingPrefs.has(p)?'checked':''}><span>${escapeHtml(p)}</span></label>`).join('');
    updateRankingPrefSummary();
  }
  function updateRankingPrefSummary(){
    if(!els.rankingPrefSummary)return;
    const selected=[...state.selectedRankingPrefs];
    els.rankingPrefSummary.textContent=!selected.length?'全国':selected.length<=3?selected.join('・'):`${selected.length}都道府県`;
    if(els.rankingPrefClear)els.rankingPrefClear.disabled=!selected.length;
    const available=[...(els.rankingPrefOptions?.querySelectorAll('input[type="checkbox"]')||[])].map(input=>input.value);
    if(els.rankingPrefSelectAll)els.rankingPrefSelectAll.disabled=Boolean(available.length)&&available.every(pref=>state.selectedRankingPrefs.has(pref));
  }
  function syncRankingDateInput(forceLatest=false){
    if(!els.rankingDate)return;
    const {first,last}=compareDatasetBounds();
    if(!first||!last){els.rankingDate.value='';return;}
    els.rankingDate.min=first;els.rankingDate.max=last;
    if(forceLatest||state.rankingDateIsLatest||!state.rankingDate)state.rankingDate=last;
    if(state.rankingDate<first)state.rankingDate=first;
    if(state.rankingDate>last)state.rankingDate=last;
    state.rankingDateIsLatest=state.rankingDate===last;
    els.rankingDate.value=state.rankingDate;
    if(els.rankingDateLatest)els.rankingDateLatest.disabled=state.rankingDateIsLatest;
  }
  function historicalSchoolState(school,dateString){
    const h=school?.history||[];if(!h.length)return null;
    let lo=0,hi=h.length-1,idx=-1;
    while(lo<=hi){const mid=(lo+hi)>>1;if(String(h[mid].date)<=dateString){idx=mid;lo=mid+1;}else hi=mid-1;}
    if(idx<0)return null;
    const games=(school.games||[]).filter(g=>String(g?.match?.date||'')<=dateString),last=h[idx];
    return {...school,rating:last.rating,lastDelta:last.delta,form:games.slice(-5).map(g=>g.result).join(''),lastGameDate:games.at(-1)?.match?.date||null,snapshotDate:dateString};
  }
  function rankingRowsAtDate(dateString){
    const key=`${isAdmin()?'admin':'public'}|ranking|${dateString}`;
    if(state.historicalRankingCache.has(key))return state.historicalRankingCache.get(key);
    const rows=[];
    for(const school of state.schools){
      const snap=historicalSchoolState(school,dateString);if(!snap)continue;
      if(!isAdmin()&&snap.rating<PUBLIC_RATING_MIN)continue;
      rows.push(snap);
    }
    rows.sort((a,b)=>b.rating-a.rating||a.name.localeCompare(b.name,'ja')||a.pref.localeCompare(b.pref,'ja'));
    rows.forEach((row,i)=>row.snapshotRank=i+1);
    state.historicalRankingCache.set(key,rows);
    return rows;
  }

  /* ===== rev49: ランキングの分布ドット ===== */
  let ratingPlotIntroDone=false;
  function ratingPlotScale(rows){
    let lo=PUBLIC_RATING_MIN,hi=PUBLIC_RATING_MIN+50;
    for(const r of rows){const v=Number(r.rating);if(!Number.isFinite(v))continue;if(v<lo)lo=v;if(v>hi)hi=v;}
    return {min:Math.floor(lo/50)*50,max:Math.ceil(hi/50)*50};
  }
  function ratingPlotHtml(rating,plot){
    const v=Number(rating);if(!Number.isFinite(v)||!plot)return '';
    const x=Math.min(100,Math.max(0,(v-plot.min)/(plot.max-plot.min)*100));
    return `<span class="rating-plot" aria-hidden="true"><i style="left:${x.toFixed(2)}%"></i></span>`;
  }
  function syncRatingPlotHead(plot){
    const lo=document.getElementById('ratingPlotMin'),hi=document.getElementById('ratingPlotMax');
    if(lo)lo.textContent=String(plot.min);if(hi)hi.textContent=String(plot.max);
    // 初回表示のときだけ、ドットが目盛りの左端から位置へ動く
    if(!ratingPlotIntroDone&&els.rankingBody.querySelector('.rating-plot')){ratingPlotIntroDone=true;els.rankingBody.classList.add('plot-intro');setTimeout(()=>els.rankingBody.classList.remove('plot-intro'),1400);}
  }
  function renderRanking(){
    syncRankingDateInput(false);
    const q=normalizeSearchText(els.searchInput.value);
    const latestDate=compareDatasetBounds().last||'';
    const date=state.rankingDate||latestDate||'';
    const source=(!state.fullMatchesLoaded&&(!date||date===latestDate))?ratingVisibleSchools():(date?rankingRowsAtDate(date):ratingVisibleSchools());
    const minText=String(els.ratingMinFilter?.value??'').trim(),maxText=String(els.ratingMaxFilter?.value??'').trim();
    const minRating=minText===''?null:Number(minText),maxRating=maxText===''?null:Number(maxText);
    const selectedPrefs=state.selectedRankingPrefs;
    const activeCutoff=oneYearBefore(date),activeOnly=Boolean(els.rankingActiveOnly?.checked);
    const rankScope=source.filter(s=>!selectedPrefs.size||selectedPrefs.has(canonicalPref(s.pref))).map((s,i)=>({...s,displayRank:selectedPrefs.size?i+1:(s.snapshotRank??(isAdmin()?s.allRank:s.publicRank))}));
    const hits=q?new Set(RC.searchSchools(rankScope,q)):null;
    const allRows=rankScope.filter(s=>(!hits||hits.has(s))&&(minRating===null||!Number.isFinite(minRating)||s.rating>=minRating)&&(maxRating===null||!Number.isFinite(maxRating)||s.rating<=maxRating)&&(!activeOnly||!isInactiveAt(s,activeCutoff)));
    const plot=ratingPlotScale(rankScope);
    const total=allRows.length,pageSize=[20,50,100].includes(Number(state.rankingPageSize))?Number(state.rankingPageSize):20;
    const totalPages=Math.max(1,Math.ceil(total/pageSize));
    state.rankingPage=Math.min(Math.max(1,Number(state.rankingPage)||1),totalPages);
    const start=(state.rankingPage-1)*pageSize,rows=allRows.slice(start,start+pageSize);
    els.rankingBody.innerHTML=rows.length?rows.map(s=>`<tr class="js-ranking-school${Number(s.displayRank)<=3?' is-top':''}"><td>${s.displayRank}</td><td class="ranking-school-cell">${rankingSchoolNameHtml(s)}${aliasNoteHtml(s,q)}${s.isJoint?' <span class="joint-badge">合同</span>':''}${inactiveBadgeHtml(s,activeCutoff)}<span class="ranking-pref-sub">${escapeHtml(s.pref)}</span></td><td class="col-pref">${escapeHtml(s.pref)}</td><td class="rating-cell">${formatRating(s.rating)}</td><td class="col-plot">${ratingPlotHtml(s.rating,plot)}</td><td class="${deltaClass(s.lastDelta)}">${formatDelta(s.lastDelta)}</td><td class="ranking-form">${formMarks(s.form)}</td></tr>`).join(''):`<tr><td colspan="7" class="empty">${q?`「${escapeHtml(els.searchInput.value.trim())}」に一致する学校は、ランキング（レーティング${PUBLIC_RATING_MIN}以上）にありません。`:'該当する学校がありません。絞り込みの条件を変えてみてください。'}</td></tr>`;
    renderRankingOthers(q,total);
    if(els.rankingPageSize)els.rankingPageSize.value=String(pageSize);
    if(els.rankingPrev)els.rankingPrev.disabled=state.rankingPage<=1;
    if(els.rankingNext)els.rankingNext.disabled=state.rankingPage>=totalPages||total===0;
    renderRankingPageNumbers(totalPages,total);
    if(els.rankingPageStatus)els.rankingPageStatus.textContent=total?`${state.rankingPage} / ${totalPages}ページ（${start+1}〜${Math.min(start+pageSize,total)}件目）`:'0件';
    const rangeLabel=`${minRating!==null&&Number.isFinite(minRating)?formatRating(minRating):'下限なし'}〜${maxRating!==null&&Number.isFinite(maxRating)?formatRating(maxRating):'上限なし'}`;
    const dateLabel=date?`${jaDate(date)}までの全試合を反映した`:'最新の';
    const prefLabel=selectedPrefs.size?[...selectedPrefs].join('・'):'全国';
    els.rankingFootnote.textContent=isAdmin()?`${dateLabel}管理者ランキング（${prefLabel}）：該当 ${total}チーム。レーティング範囲 ${rangeLabel}。`:`${dateLabel}ランキング（${prefLabel}）：${Number(total).toLocaleString('ja-JP')}チームを掲載（レーティング${PUBLIC_RATING_MIN}以上。合同チームを含む）${(minRating!==null&&Number.isFinite(minRating))||(maxRating!==null&&Number.isFinite(maxRating))?`。絞り込み：${rangeLabel}`:''}${activeOnly?'。直近1年に試合のある学校のみ表示':''}。`;
    els.rankingBody.querySelectorAll('.js-ranking-school').forEach((r,i)=>r.onclick=e=>{if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();navigateToSchool(rows[i].key);});
    updateRankingFilterToggle();
    syncRatingPlotHead(plot);
  }
  // 検索した名前の学校がランキング（1500以上）に載っていないとき、戦績を見られる学校を案内する
  function renderRankingOthers(q,total){
    const box=els.rankingOthers;if(!box)return;
    const found=q&&!isAdmin()&&state.rankingDateIsLatest&&featureVisible('record_search')&&featureVisible('school_details')
      ?RC.searchSchools(state.schools.filter(s=>!s.isJoint&&!canViewSchoolRating(s)),q,true):[];
    box.classList.toggle('hidden',!found.length);
    if(!found.length){box.innerHTML='';return;}
    const shown=found.slice(0,8);
    box.innerHTML=`<span>${total?'ほかに、':''}ランキング対象外（レーティング${PUBLIC_RATING_MIN}未満）で、戦績を見られる学校：</span>${shown.map((s,i)=>`<span><button class="text-link" type="button" data-index="${i}">${escapeHtml(s.name)}（${escapeHtml(s.pref)}）</button>${aliasNoteHtml(s,q)}</span>`).join('')}${found.length>shown.length?`<span>ほか${found.length-shown.length}校</span>`:''}`;
    box.querySelectorAll('button').forEach(b=>b.onclick=()=>navigateToSchool(shown[Number(b.dataset.index)].key));
  }
  function renderRankingPageNumbers(totalPages,total){
    if(!els.rankingPageNumbers)return;
    if(!total){els.rankingPageNumbers.innerHTML='';return;}
    const current=state.rankingPage;
    let start=Math.max(1,current-2),end=Math.min(totalPages,start+4);
    start=Math.max(1,end-4);
    const parts=[];
    if(start>1){parts.push(`<button class="ranking-page-number" type="button" data-page="1">1</button>`);if(start>2)parts.push('<span class="ranking-page-ellipsis">…</span>');}
    for(let page=start;page<=end;page++)parts.push(`<button class="ranking-page-number ${page===current?'active':''}" type="button" data-page="${page}" ${page===current?'aria-current="page"':''}>${page}</button>`);
    if(end<totalPages){if(end<totalPages-1)parts.push('<span class="ranking-page-ellipsis">…</span>');parts.push(`<button class="ranking-page-number" type="button" data-page="${totalPages}">${totalPages}</button>`);}
    els.rankingPageNumbers.innerHTML=parts.join('');
  }
  function goToRankingPage(page){
    const n=Number(page);if(!Number.isFinite(n)||n<1)return;state.rankingPage=n;renderRanking();document.getElementById('ranking')?.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function prefShareSnapshotDates(){
    const {first,last}=compareDatasetBounds();
    if(!first||!last)return[];
    const firstYear=Number(first.slice(0,4)),lastYear=Number(last.slice(0,4));
    if(!Number.isInteger(firstYear)||!Number.isInteger(lastYear))return[];
    const out=[];
    for(let year=firstYear;year<=lastYear;year++)out.push({year,date:year===lastYear?last:`${year}-12-31`,latest:year===lastYear});
    return out;
  }
  function publicRankingForShareAtDate(dateString){
    const key=`public|pref-share|${dateString}`;
    if(state.historicalRankingCache.has(key))return state.historicalRankingCache.get(key);
    const rows=[];
    for(const school of state.schools){
      const rating=ratingAtDate(school,dateString);
      if(rating===null||rating<PUBLIC_RATING_MIN)continue;
      rows.push({key:school.key,name:school.name,pref:canonicalPref(school.pref),rating,isJoint:school.isJoint});
    }
    rows.sort((a,b)=>b.rating-a.rating||a.name.localeCompare(b.name,'ja')||comparePrefectureOrder(a.pref,b.pref));
    state.historicalRankingCache.set(key,rows);
    return rows;
  }
  function readPrefShareTopN(){
    const n=Math.trunc(Number(els.prefShareTopN?.value||state.prefShareTopN||100));
    return Number.isFinite(n)?Math.min(1000,Math.max(1,n)):100;
  }
  function renderPrefShareTrend(){
    if(!els.prefShareHead||!els.prefShareBody)return;
    const n=readPrefShareTopN();
    state.prefShareTopN=n;
    if(els.prefShareTopN&&String(els.prefShareTopN.value)!==String(n))els.prefShareTopN.value=String(n);
    try{localStorage.setItem('kokoyakyu_pref_share_top_n',String(n));}catch(_){}
    if(els.prefShareTitle)els.prefShareTitle.textContent=`ベスト${n}に占める都道府県の割合推移`;
    if(!state.fullMatchesLoaded){
      const top=state.ranking.slice(0,n),denominator=top.length,counts=new Map();
      for(const school of top){const pref=canonicalPref(school.pref);if(pref)counts.set(pref,(counts.get(pref)||0)+1);}
      const year=String(state.cacheMeta?.latest_match_date||'').slice(0,4)||'最新';
      const sortDir=state.prefShareSortDir==='asc'?'asc':'desc';
      const prefs=[...PREFECTURE_ORDER];
      if(String(state.prefShareSortYear||'')===String(year))prefs.sort((a,b)=>{const av=counts.get(a)||0,bv=counts.get(b)||0,diff=sortDir==='asc'?av-bv:bv-av;return diff||comparePrefectureOrder(a,b);});
      const active=String(state.prefShareSortYear||'')===String(year),indicator=active?(sortDir==='desc'?'▼':'▲'):'↕';
      els.prefShareHead.innerHTML=`<tr><th class="pref-share-sticky">都道府県</th><th><button type="button" class="pref-share-sort-button${active?' active':''}" data-pref-share-sort-year="${escapeHtml(year)}" aria-label="${escapeHtml(year)}年の割合で並び替え">${escapeHtml(year)}（最新）<small>${denominator}校</small><span class="pref-share-sort-indicator" aria-hidden="true">${indicator}</span></button></th></tr>`;
      els.prefShareBody.innerHTML=prefs.map(pref=>{const count=counts.get(pref)||0,pct=denominator?count/denominator*100:0;return `<tr><th class="pref-share-sticky" scope="row">${escapeHtml(pref)}</th><td><span class="pref-share-count">${count}校</span><span class="pref-share-percent">${pct.toFixed(1)}%</span></td></tr>`;}).join('');
      if(els.prefShareStatus){els.prefShareStatus.innerHTML='過去の年度は、全試合データを読み込むと表示されます。 <button id="prefShareLoadHistory" class="btn secondary small" type="button">過去推移を読み込む</button>';els.prefShareStatus.querySelector('#prefShareLoadHistory')?.addEventListener('click',async()=>{const b=els.prefShareStatus.querySelector('#prefShareLoadHistory');if(b)b.disabled=true;const ok=await ensureFullMatches('都道府県割合推移用の全試合');if(ok)renderPrefShareTrend();});}
      return;
    }
    const snapshots=prefShareSnapshotDates();
    if(!snapshots.length){
      els.prefShareHead.innerHTML='<tr><th>都道府県</th></tr>';
      els.prefShareBody.innerHTML='<tr><td class="empty">集計できる試合データがありません。</td></tr>';
      if(els.prefShareStatus)els.prefShareStatus.textContent='';
      return;
    }
    const columns=snapshots.map(s=>{
      const rows=publicRankingForShareAtDate(s.date),top=rows.slice(0,n),denominator=top.length,counts=new Map();
      for(const school of top){const pref=canonicalPref(school.pref);if(pref)counts.set(pref,(counts.get(pref)||0)+1);}
      return {...s,denominator,counts};
    });
    if(state.prefShareSortYear&&!columns.some(c=>String(c.year)===String(state.prefShareSortYear)))state.prefShareSortYear=null;
    const sortYear=state.prefShareSortYear?String(state.prefShareSortYear):null;
    const sortDir=state.prefShareSortDir==='asc'?'asc':'desc';
    els.prefShareHead.innerHTML=`<tr><th class="pref-share-sticky">都道府県</th>${columns.map(c=>{
      const active=sortYear===String(c.year),indicator=active?(sortDir==='desc'?'▼':'▲'):'↕';
      return `<th><button type="button" class="pref-share-sort-button${active?' active':''}" data-pref-share-sort-year="${c.year}" aria-label="${c.year}年の割合で並び替え">${c.year}${c.latest?'（最新）':''}<small>${c.denominator}校</small><span class="pref-share-sort-indicator" aria-hidden="true">${indicator}</span></button></th>`;
    }).join('')}</tr>`;
    let prefs=[...PREFECTURE_ORDER];
    if(sortYear){
      const col=columns.find(c=>String(c.year)===sortYear);
      if(col)prefs.sort((a,b)=>{
        const av=col.counts.get(a)||0,bv=col.counts.get(b)||0,diff=sortDir==='asc'?av-bv:bv-av;
        return diff||comparePrefectureOrder(a,b);
      });
    }
    els.prefShareBody.innerHTML=prefs.map(pref=>`<tr><th class="pref-share-sticky" scope="row">${escapeHtml(pref)}</th>${columns.map(c=>{const count=c.counts.get(pref)||0,pct=c.denominator?count/c.denominator*100:0;return `<td><span class="pref-share-count">${count}校</span><span class="pref-share-percent">${pct.toFixed(1)}%</span></td>`;}).join('')}</tr>`).join('');
    const latest=columns.at(-1),first=columns[0],sortNote=sortYear?` ${sortYear}年を${sortDir==='desc'?'降順':'昇順'}で表示中。`:'';
    if(els.prefShareStatus)els.prefShareStatus.textContent=`対象：公開ランキングの上位${n}校。${first.year}〜${latest.year}を比較（${latest.year}年は${latest.date}時点）。公開対象校が${n}校未満の年は、実際の掲載校数を母数にしています。${sortNote}`;
  }

  function renderPrefCards(){
    const mode=els.prefSort?.value||'top25';
    const data=[...state.prefs].sort((a,b)=>(b[mode]??-Infinity)-(a[mode]??-Infinity)||(b.topRating??0)-(a.topRating??0));
    const visible=state.prefExpanded?data:data.slice(0,6);
    els.prefCards.innerHTML=visible.length?visible.map((x,i)=>`<article class="pref-card"><h3>${i+1}. ${escapeHtml(x.pref)} <span>${x.count}校</span></h3><div class="pref-metrics"><div class="${mode==='topRating'?'metric-active':''}"><span>${prefScope(x.pref)}1位 ${escapeHtml(x.topSchool)}</span><strong>${formatRating(x.topRating)}</strong></div><div class="${mode==='median'?'metric-active':''}"><span>中央値</span><strong>${formatRating(x.median)}</strong></div><div class="${mode==='top5'?'metric-active':''}"><span>上位5校平均</span><strong>${formatRating(x.top5)}</strong></div><div class="${mode==='top25'?'metric-active':''}"><span>上位25%平均</span><strong>${formatRating(x.top25)}</strong></div></div></article>`).join(''):'<div class="empty">データがありません。</div>';
    if(els.prefShowMoreButton){
      const hasMore=data.length>6;
      els.prefShowMoreButton.classList.toggle('hidden',!hasMore);
      els.prefShowMoreButton.textContent=state.prefExpanded?'6都道府県だけ表示':`もっと見る（残り${Math.max(0,data.length-6)}）`;
    }
  }

  // 学校詳細で検索できる学校。「1500未満の学校の検索」を公開しているときは全校、していないときはランキングの掲載校だけ
  function searchableSchools(){return featureVisible('record_search')?state.schools:ratingVisibleSchools();}
  // 学校名ではなく旧校名・別表記で見つかった学校に、その名前を添える（「彩星工科 別名：神戸村野工」）
  function aliasNoteHtml(school,q){const alias=RC.matchedSearchAlias(school,q);return alias?` <small class="alias-note">別名：${escapeHtml(alias)}</small>`:'';}
  function hideSchoolSearchResults(){state.schoolSearchHits=[];if(els.schoolSearchResults){els.schoolSearchResults.classList.add('hidden');els.schoolSearchResults.innerHTML='';}}
  function renderSchoolSearch(){
    if(!els.schoolSearch||!els.schoolSearchResults)return;
    const q=normalizeSearchText(els.schoolSearch.value);if(!q){hideSchoolSearchResults();return;}
    if(!state.ready){els.schoolSearchResults.innerHTML='<div class="school-search-empty">データを読み込んでいます…</div>';els.schoolSearchResults.classList.remove('hidden');return;}
    const hits=RC.searchSchools(searchableSchools(),q).slice(0,30);state.schoolSearchHits=hits;
    els.schoolSearchResults.innerHTML=hits.length?hits.map(s=>`<button class="school-search-item" type="button"><strong>${escapeHtml(s.name)}${aliasNoteHtml(s,q)}</strong><span>${escapeHtml(s.pref)} · ${canViewSchoolRating(s)?`レーティング ${formatRating(s.rating)}${s.publicRank?` · 全国${s.publicRank}位`:''}`:'戦績のみ'} · ${schoolGameCount(s)}試合</span></button>`).join(''):'<div class="school-search-empty">該当する学校がありません。学校名の一部だけで探してみてください。</div>';
    els.schoolSearchResults.classList.remove('hidden');
    els.schoolSearchResults.querySelectorAll('.school-search-item').forEach((b,i)=>b.onclick=()=>selectSchoolSearchHit(i));
  }
  function selectSchoolSearchHit(index){const school=state.schoolSearchHits[index];if(!school)return;els.schoolSearch.value='';hideSchoolSearchResults();navigateToSchool(school.key);}
  function resolveSchool(key){if(!key)return null;if(state.schoolMap.has(key))return state.schoolMap.get(key);const raw=String(key);try{const parts=raw.split('::');if(parts.length===2){const normalized=schoolKey(decodeURIComponent(parts[1]),decodeURIComponent(parts[0]));if(state.schoolMap.has(normalized))return state.schoolMap.get(normalized);}}catch(_e){}return state.schools.find(s=>s.key===raw)||null;}
  /* ===== rev48: 学校ページのURL共有 / アンカー位置ずれ補正 / スマホ絞り込み ===== */
  const BASE_TITLE=document.title;
  const USER_SCROLL_EVENTS=['wheel','touchstart','keydown','mousedown'];
  let hashAlignStop=null,userInteractedBeforeReady=false;
  const markEarlyInteraction=()=>{userInteractedBeforeReady=true;};
  USER_SCROLL_EVENTS.forEach(ev=>window.addEventListener(ev,markEarlyInteraction,{capture:true,passive:true}));
  function schoolHashFor(key){const p=String(key||'').split('::');if(p.length!==2)return '#schools';try{return '#'+new URLSearchParams({school:decodeURIComponent(p[1]),pref:decodeURIComponent(p[0])}).toString();}catch(_e){return '#schools';}}
  function hashHasSchool(hash){return /(^|&)school=/.test(String(hash||'').replace(/^#/,''));}
  function schoolFromHash(hash){
    if(!hashHasSchool(hash))return null;
    const p=new URLSearchParams(String(hash).replace(/^#/,''));const name=(p.get('school')||'').trim(),pref=(p.get('pref')||'').trim();if(!name)return null;
    if(pref){const hit=resolveSchool(`${encodeURIComponent(pref)}::${encodeURIComponent(name)}`)||resolveSchool(schoolKey(name,pref));if(hit)return hit;}
    // 「白鴎」と「白鷗」、「〇〇高校」のような書き方の違いは、同じ学校とみなす。都道府県も指定されていれば、旧校名・別表記からも開く
    const same=state.schools.filter(s=>!pref||canonicalPref(s.pref)===canonicalPref(pref)).map(s=>[RC.schoolSearchTier(s,name),s]).filter(([tier])=>tier<(pref?1:.5));
    return same.sort(([t,a],[u,b])=>t-u||Number(b.name===name)-Number(a.name===name)||(a.allRank||999999)-(b.allRank||999999))[0]?.[1]||null;
  }
  // 学校ごとのページ（build-static.mjs が作る schools/<県>/<学校>/）。公開中のランキングに載っている、合同チームでない学校だけにある
  function staticSchoolPath(s){const cur=s&&state.schoolMap.get(s.key);if(isAdmin()||!cur||cur.isJoint||!cur.publicRank||!(cur.rating>=PUBLIC_RATING_MIN))return null;return `schools/${encodeURIComponent(cur.pref)}/${encodeURIComponent(cur.name)}/`;}
  // リンク先は学校ページ（新しいタブで開く・共有・検索エンジン用）。クリックしたときは、これまでどおりこの画面の学校詳細を開く（renderRanking）
  function rankingSchoolNameHtml(s){const name=`<strong>${escapeHtml(s.name)}</strong>`;return featureVisible('school_details')?`<a class="school-link" href="${escapeHtml(staticSchoolPath(s)||schoolHashFor(s.key))}">${name}</a>`:name;}
  // 基準日の1年前の日付。最後の試合がこれより前の学校は「1年以上試合なし」（レーティングは最後の試合の時点のまま）
  function oneYearBefore(date){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date||''));return m?`${Number(m[1])-1}-${m[2]}-${m[3]}`:'';}
  function schoolLastGameDate(s){return s?.lastGameDate||s?.games?.at(-1)?.match?.date||null;}
  function isInactiveAt(s,cutoff){const last=schoolLastGameDate(s);return Boolean(cutoff&&last&&String(last)<cutoff);}
  function inactiveBadgeHtml(s,cutoff){if(!isInactiveAt(s,cutoff))return '';const [y,m,d]=String(schoolLastGameDate(s)).split('-').map(Number);return ` <span class="inactive-badge" title="最後の公式戦：${y}年${m}月${d}日">1年以上試合なし</span>`;}
  function setSchoolTitle(school){if(school)document.title=`${school.name}（${school.pref}）| 高校野球レーティング`;}
  function replaceSchoolUrl(school){const h=schoolHashFor(school.key);if(location.hash!==h){try{history.replaceState(history.state,'',h);}catch(_e){}}}
  // 学校を選んだとき：URL の # を変えて開く（ブラウザの「戻る」で、前に見ていた学校やランキングへ戻れる）
  function navigateToSchool(key){const h=schoolHashFor(key);if(location.hash===h)openSchool(key,true,{updateUrl:false});else location.hash=h;}
  function prepareSectionsBefore(target){
    // 目的のセクションより上にある遅延描画セクションを先に描画し、スクロール後に位置がずれないようにする
    if(!state.ready||!target)return;
    for(const id of Object.keys(LAZY_SECTION_RENDERERS)){const el=document.getElementById(id);if(!el||el.classList.contains('hidden'))continue;if(el===target||el.contains(target)||(el.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING))renderLazySection(id,false);}
  }
  function scrollToSection(target,{smooth=false,keepAligned=false}={}){
    if(hashAlignStop){hashAlignStop();hashAlignStop=null;}
    const go=behavior=>{const m=parseFloat(getComputedStyle(target).scrollMarginTop)||0;window.scrollTo({top:Math.max(0,target.getBoundingClientRect().top+window.scrollY-m),behavior});};
    go(smooth?'smooth':'instant');
    if(!keepAligned||!('ResizeObserver' in window))return;
    // 読み込み直後は他の部品（リーグ表など）が後から描画されて高さが変わるため、しばらく位置を合わせ続ける。利用者が操作したら止める。
    const ro=new ResizeObserver(()=>go('instant'));ro.observe(document.body);
    const stop=()=>{ro.disconnect();clearTimeout(timer);USER_SCROLL_EVENTS.forEach(ev=>window.removeEventListener(ev,stop,true));if(hashAlignStop===stop)hashAlignStop=null;};
    const timer=setTimeout(stop,4000);
    USER_SCROLL_EVENTS.forEach(ev=>window.addEventListener(ev,stop,{capture:true,passive:true}));
    hashAlignStop=stop;
  }
  function applyHashRoute({initial=false}={}){
    if(location.hash==='#admin')syncOperatorVisibility(Boolean(state.session?.user));
    if(initial)USER_SCROLL_EVENTS.forEach(ev=>window.removeEventListener(ev,markEarlyInteraction,true));
    if(!state.ready)return false;
    const hash=location.hash;
    if(!hash||hash.length<2){document.title=BASE_TITLE;return false;}
    // 読み込み中に利用者がすでにスクロールしていたら、勝手に移動しない
    const keep=initial&&!userInteractedBeforeReady,move=!initial||!userInteractedBeforeReady;
    if(hashHasSchool(hash)){
      const section=document.getElementById('schools');if(!section||section.classList.contains('hidden')||!featureVisible('school_details'))return false;
      prepareSectionsBefore(section);
      const school=schoolFromHash(hash);
      if(school)openSchool(school.key,false,{updateUrl:false});else{document.title=BASE_TITLE;showSchoolNotFound(hash);}
      if(move)scrollToSection(section,{smooth:!initial,keepAligned:keep});
      return Boolean(school);
    }
    let id;try{id=decodeURIComponent(hash.slice(1));}catch(_e){return false;}
    const target=id&&document.getElementById(id);
    if(!target)return false;
    document.title=BASE_TITLE;
    prepareSectionsBefore(target);
    if(move)scrollToSection(target,{smooth:!initial,keepAligned:keep});
    return true;
  }
  function bindHashRouting(){window.addEventListener('hashchange',()=>applyHashRoute());}
  function bindRankingFilterToggle(){
    const btn=document.getElementById('rankingFilterToggle'),box=btn?.closest('.controls');if(!btn||!box)return;
    btn.addEventListener('click',()=>{const open=!box.classList.contains('filters-open');box.classList.toggle('filters-open',open);btn.setAttribute('aria-expanded',String(open));});
  }
  function updateRankingFilterToggle(){
    const btn=document.getElementById('rankingFilterToggle');if(!btn)return;
    const latest=compareDatasetBounds().last||'';let n=0;
    if(state.selectedRankingPrefs?.size)n++;
    if(String(els.ratingMinFilter?.value??'').trim()!==''||String(els.ratingMaxFilter?.value??'').trim()!=='')n++;
    if(state.rankingDate&&latest&&state.rankingDate!==latest)n++;
    if(els.rankingActiveOnly?.checked)n++;
    btn.textContent=n?`絞り込み（${n}）`:'絞り込み';btn.classList.toggle('has-active',n>0);
  }
  // URL で指定された学校が見つからないとき：案内を出し、「学校を探す」に学校名を入れて検索結果を見せる
  function showSchoolNotFound(hash){
    const box=document.getElementById('schoolNotFound');if(!box)return;
    const p=new URLSearchParams(String(hash).replace(/^#/,'')),name=(p.get('school')||'').trim(),pref=(p.get('pref')||'').trim();
    const query=name&&els.schoolSearch?RC.resolveSchoolQuery(searchableSchools(),name):null;
    box.textContent=`「${name}${pref?`（${pref}）`:''}」に一致する学校が見つかりませんでした。学校名の表記が変わった可能性があります。${query?`「学校を探す」に「${query}」の検索結果を表示しています。`:'「学校を探す」で別の表記を試してみてください。'}`;
    box.classList.remove('hidden');
    if(query){els.schoolSearch.value=query;renderSchoolSearch();}
  }
  // 最初の表示：URL の # で学校や見出しが指定されていればそこへ。なければ「?q=学校名」の検索
  function applyFirstRoute(){if(!applyHashRoute({initial:true})&&!hashHasSchool(location.hash))applySearchQuery();}
  // 学校別ページなどの検索欄から「?q=学校名」で来たとき：1校に決まればその学校を開き、決まらなければ検索結果を見せる
  function applySearchQuery(){
    const q=(new URLSearchParams(location.search).get('q')||'').trim(),section=document.getElementById('schools');
    if(!q||!state.ready||!els.schoolSearch||!section||section.classList.contains('hidden')||!featureVisible('school_details'))return false;
    // 一致する学校が1校なら、そのまま開く。旧校名・別表記での一致は、ほかに候補が無いときだけ（「柏」で県柏を開かず、候補を並べる）
    const list=searchableSchools(),query=RC.resolveSchoolQuery(list,q)||q,exact=list.filter(s=>RC.schoolSearchTier(s,query)<1);
    prepareSectionsBefore(section);
    if(exact.length===1&&(RC.schoolSearchTier(exact[0],query)===0||RC.searchSchools(list,q).length===1)){try{history.replaceState(history.state,'',location.pathname);}catch(_e){}openSchool(exact[0].key,false);}else{els.schoolSearch.value=query;renderSchoolSearch();}
    if(!userInteractedBeforeReady)scrollToSection(section,{keepAligned:true});
    return true;
  }
  function hideSchoolNotFound(){const box=document.getElementById('schoolNotFound');if(box&&!box.classList.contains('hidden')){box.classList.add('hidden');box.textContent='';}}
  function openSchool(key,scroll=false,opts={}){if(!featureVisible('school_details'))return;const school=resolveSchool(key);if(!school)return;hideSchoolNotFound();state.selectedSchoolKey=school.key;renderSchoolProfile();setSchoolTitle(school);if(opts.updateUrl!==false)replaceSchoolUrl(school);if(scroll){const target=document.querySelector('#schools');if(target){prepareSectionsBefore(target);requestAnimationFrame(()=>scrollToSection(target,{smooth:true}));}}}
  function renderSchoolProfile(){
    const school=state.schoolMap.get(state.selectedSchoolKey)||ratingVisibleSchools()[0]||state.schools[0];
    if(!school){els.schoolName.textContent='試合データがありません';clearChart(els.historyChart);els.recentMatches.innerHTML='<div class="empty">試合データがありません。</div>';return;}
    state.selectedSchoolKey=school.key;els.schoolPref.textContent=school.pref;els.schoolName.textContent=school.name;
    const gameCount=state.fullMatchesLoaded?school.games.length:Number(school.wins||0)+Number(school.losses||0)+Number(school.draws||0);
    els.schoolRecord.textContent=`${gameCount}試合 ${recordText(school.wins,school.losses,school.draws)}${school.isJoint?' · 合同チーム':''}`;
    // 学校ページ（大会別の成績・よく対戦する相手。共有用）へのリンク。公開中のランキングに載っている学校だけ
    if(els.schoolPageLink){const page=staticSchoolPath(school);els.schoolPageLink.classList.toggle('hidden',!page);if(page)els.schoolPageLink.href=page;}
    const ratingVisible=canViewSchoolRating(school);els.schoolLayout?.classList.toggle('is-record-only',!ratingVisible);els.schoolRating.textContent=ratingVisible?formatRating(school.rating):'非公開';els.schoolRank.textContent=ratingVisible?`${isAdmin()?school.allRank:school.publicRank}位`:'—';if(els.schoolPrefRankLabel)els.schoolPrefRankLabel.textContent=`${prefScope(school.pref)}順位`;if(els.schoolPrefRank)els.schoolPrefRank.textContent=ratingVisible&&school.prefRank?`${school.prefRank}位`:'—';els.schoolDelta.textContent=ratingVisible?formatDelta(school.lastDelta):'—';els.schoolDelta.className=ratingVisible?deltaClass(school.lastDelta):'';els.schoolForm.innerHTML=formMarks(school.form);
    renderYearRecords([]);
    const detail=state.fullMatchesLoaded?null:schoolDetailFor(school);
    if(!state.fullMatchesLoaded&&!detail){
      if(schoolDetailAvailable(school)){
        // 学校別データ（数KB）を読んでから表示する。読めなければ下の「履歴を読み込む」に切り替わる
        if(els.historyRangeStatus)els.historyRangeStatus.textContent='試合履歴を読み込み中…';
        chartMessage(els.historyChart,'読み込み中…');
        renderMatchFilters([]);
        els.recentMatches.innerHTML='<div class="empty">試合履歴を読み込み中…</div>';
        loadSchoolDetail(school).then(()=>{if(state.selectedSchoolKey===school.key&&!state.fullMatchesLoaded)renderSchoolProfile();});
        return;
      }
      if(els.historyRangeStatus)els.historyRangeStatus.textContent='詳細履歴は必要なときだけ読み込みます。';
      chartMessage(els.historyChart,'「履歴を読み込む」で推移を表示します');
      renderMatchFilters([]);
      els.recentMatches.innerHTML='<div class="empty lazy-detail-box">試合履歴とレーティング推移は、全試合データを読み込むと表示されます（数秒かかります）。<br><button id="schoolLoadFullHistory" class="btn secondary small" type="button">この学校の履歴を読み込む</button></div>';
      els.recentMatches.querySelector('#schoolLoadFullHistory')?.addEventListener('click',async e=>{e.currentTarget.disabled=true;const key=school.key;const ok=await ensureFullMatches('学校詳細用の全試合');if(ok){state.selectedSchoolKey=key;renderSchoolProfile();}});
      return;
    }
    const games=detail?detail.games:school.games,history=detail?detail.history:school.history;
    renderHistoryChart(history,ratingVisible,games);renderMatchFilters(games);renderRecentMatches(games,ratingVisible);renderYearRecords(ratingVisible?[]:games);
  }
  // ---------- 学校別データ（data/schools/*.json。build-static.mjs が作る） ----------
  // 全試合（数MB）を読み込まずに、1校分の試合とレーティング推移だけを読む。
  // 使うのは「公開中のランキング（data/ratings.json）を表示中」の一般閲覧者だけ。中身が合わないときは従来どおり全試合を読み込む。
  function schoolDetailAvailable(school){
    return Boolean(school)&&state.cacheMode&&!state.fullMatchesLoaded&&!isAdmin()&&state.ratingCacheSource==='static'&&Boolean(state.cacheMeta?.built_at)&&state.schoolDetails.get(school.key)!=='failed';
  }
  function schoolDetailFor(school){const d=school&&state.schoolDetails.get(school.key);return d&&d!=='failed'?d:null;}
  // 学校詳細を全試合なしで表示できるか（読み込み済み、またはこれから学校別データを読める）
  function schoolDetailUsable(school){return Boolean(schoolDetailFor(school))||schoolDetailAvailable(school);}
  function loadSchoolDetail(school){
    const key=school.key;
    if(state.schoolDetailPromises.has(key))return state.schoolDetailPromises.get(key);
    const builtAt=state.cacheMeta?.built_at,details=state.schoolDetails;
    const promise=(async()=>{
      try{
        const res=await fetch(`${RC.schoolDetailPath(key)}?v=${encodeURIComponent(builtAt)}`);
        if(!res.ok)throw new Error(`HTTP ${res.status}`);
        const detail=RC.unpackSchoolDetail(await res.json(),{key,builtAt});
        if(!detail)throw new Error('データの時点が一致しません');
        // 公開中のランキングと同じ結果か確かめる（試合数と、最後のレーティング）
        const total=Number(school.wins||0)+Number(school.losses||0)+Number(school.draws||0);
        if(detail.games.length!==total)throw new Error('試合数が一致しません');
        if(canViewSchoolRating(school)){
          const last=detail.history.at(-1);
          if(!detail.withRatings||!last||Math.abs(Number(last.rating)-Number(school.rating))>1e-3)throw new Error('レーティングが一致しません');
        }
        details.set(key,detail);
      }catch(e){
        console.warn(`学校別データを使えないため、全試合の読み込みで表示します（${school.name}）`,e);
        details.set(key,'failed');
      }finally{state.schoolDetailPromises.delete(key);}
    })();
    state.schoolDetailPromises.set(key,promise);
    return promise;
  }
  function gameYears(games){return [...new Set(games.map(g=>String(g.match.date||'').slice(0,4)).filter(Boolean))].sort().reverse();}
  function yearRecordText(games,year){const count=r=>games.filter(g=>g.result===r&&String(g.match.date||'').startsWith(year)).length;return recordText(count('W'),count('L'),count('D'));}
  function renderMatchFilters(games){if(!els.matchYearFilter)return;const old=els.matchYearFilter.value,years=gameYears(games);els.matchYearFilter.innerHTML='<option value="">全期間</option>'+years.map(y=>`<option value="${y}">${y}年（${yearRecordText(games,y)}）</option>`).join('');if(years.includes(old))els.matchYearFilter.value=old;}
  // レーティング1500未満の学校：順位や推移の代わりに、年ごとの成績と夏の大会の最後の試合を出す
  function renderYearRecords(games){
    const box=document.getElementById('schoolYearRecords');if(!box)return;
    const rows=gameYears(games).map(y=>{
      const last=games.filter(g=>String(g.match.date).startsWith(y)&&/^summer_/.test(effectiveTournamentType(g.match)||'')).at(-1);
      return `<tr><th scope="row">${y}年</th><td>${yearRecordText(games,y)}</td><td>${last?`<span class="match-result-${last.result}">${resultMark(last.result)}</span> ${escapeHtml(last.opponent)} <span class="match-score">${last.scored} - ${last.allowed}</span>${last.match.stage?`（${escapeHtml(stageLabel(last.match.stage))}）`:''}`:'—'}</td></tr>`;
    });
    box.innerHTML=rows.length?`<h4>年ごとの成績</h4><div class="table-card"><table><thead><tr><th scope="col">年</th><th scope="col">成績</th><th scope="col">夏の大会の最後の試合</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`:'';
  }
  function renderRecentMatches(games,publicRating=true){
    const year=els.matchYearFilter?.value||'';const list=[...games].filter(g=>!year||String(g.match.date).startsWith(year)).reverse();
    if(!list.length){els.recentMatches.innerHTML='<div class="empty">試合がありません。</div>';return;}
    const showK=featureVisible('k_values');
    els.recentMatches.innerHTML=list.map(game=>{
      const m=game.match,sourceUrl=safeHttpUrl(m.source_url),source=sourceUrl?` · <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">出典</a>`:'',kText=showK?` · K=${inferK(m)}`:'';
      const change=publicRating?`<span class="match-change" title="この試合の前後のレーティング">${formatRating(game.before)} → ${formatRating(game.after)} <b class="${deltaClass(game.delta)}">${formatDelta(game.delta)}</b></span>`:'';
      const regression=publicRating&&Number(game.postNewTeamTransitions)>0?`<div class="match-meta">この試合の後、新チームへの移行：${formatRating(game.matchAfter)} → ${formatRating(game.regressionTo)}</div>`:'';
      const edit=isAdmin()?`<div class="match-actions"><button class="btn secondary small js-edit-record" data-id="${escapeHtml(m.id)}" type="button">この戦績を編集</button></div>`:'';
      return `<div class="match-row"><div class="match-meta">${escapeHtml(formatDate(m.date))} · ${escapeHtml(m.tournament)} ${escapeHtml(stageLabel(m.stage))}${source}${kText}</div><div class="match-main"><strong class="match-result-${game.result}">${resultMark(game.result)} <button class="school-link js-open-opponent" type="button">${escapeHtml(game.opponent)}</button> <span class="match-score">${game.scored} - ${game.allowed}</span></strong>${change}</div>${regression}${edit}</div>`;
    }).join('');
    els.recentMatches.scrollTop=0;
    els.recentMatches.querySelectorAll('.js-open-opponent').forEach((b,i)=>b.onclick=()=>navigateToSchool(list[i].opponentKey));
    els.recentMatches.querySelectorAll('.js-edit-record').forEach(b=>b.onclick=()=>startEdit(b.dataset.id));
  }

  function parseLocalDate(date){const [y,m,d]=String(date||'').split('-').map(Number);return new Date(y,m-1,d);}
  function toDateString(date){const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,'0'),d=String(date.getDate()).padStart(2,'0');return `${y}-${m}-${d}`;}
  function latestDatasetDate(){if(!state.fullMatchesLoaded&&state.cacheMeta?.latest_match_date)return parseLocalDate(state.cacheMeta.latest_match_date);const dates=state.matches.map(m=>m.date).filter(Boolean).sort();return dates.length?parseLocalDate(dates.at(-1)):new Date();}
  function historyWindow(history){
    const actual=[...history].filter(h=>h.date).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const matchCount=points=>points.filter(p=>p.eventType!=='regression').length;
    if(!actual.length)return {points:[],actualCount:0,start:null,end:null,label:''};
    const end=latestDatasetDate();
    if(state.historyYears==='all'){
      const start=parseLocalDate(actual[0].date),points=actual.map(p=>({...p,synthetic:false}));
      const last=points.at(-1);
      if(parseLocalDate(last.date)<end)points.push({...last,date:toDateString(end),synthetic:true,opponent:null});
      return {points,actualCount:matchCount(actual),start,end,label:'全期間'};
    }
    if(state.historyYears==='newteam'){
      const autumnStarts=actual.filter(p=>p.eventType!=='regression'&&p.isAutumnFirstGame);
      if(!autumnStarts.length)return {points:[],actualCount:0,start:null,end,label:'新チーム以降',missingNewTeam:true};
      const first=autumnStarts.at(-1),start=parseLocalDate(first.date);
      const inRange=actual.filter(p=>parseLocalDate(p.date)>=start&&parseLocalDate(p.date)<=end).map(p=>({...p,synthetic:false}));
      const points=[...inRange];
      if(points.length){const last=points.at(-1);if(parseLocalDate(last.date)<end)points.push({...last,date:toDateString(end),synthetic:true,opponent:null});}
      return {points,actualCount:matchCount(inRange),start,end,label:'新チーム以降'};
    }
    const years=Math.max(1,Number(state.historyYears)||1),start=new Date(end);start.setFullYear(start.getFullYear()-years);
    const inRange=actual.filter(p=>{const d=parseLocalDate(p.date);return d>=start&&d<=end;}).map(p=>({...p,synthetic:false}));
    const prior=[...actual].reverse().find(p=>parseLocalDate(p.date)<start);
    const points=[];
    if(prior)points.push({...prior,date:toDateString(start),synthetic:true,opponent:null});
    points.push(...inRange);
    if(points.length){const last=points.at(-1);if(parseLocalDate(last.date)<end)points.push({...last,date:toDateString(end),synthetic:true,opponent:null});}
    return {points,actualCount:matchCount(inRange),start,end,label:`過去${state.historyYears}年`};
  }
  // ---------- グラフ共通：表示幅に合わせて描く・なぞると値を出す ----------
  // 1目盛り＝1px で描くので、スマホでも文字が縮まない
  function chartWidth(svg,fallback=720){const w=Math.floor(svg?.parentElement?.clientWidth||0);return w>=240?w:fallback;}
  function setChartSize(svg,width,height){svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.__drawnWidth=width;}
  function clearChart(svg){if(!svg)return;bindChartScrub(svg,null);svg.innerHTML='';}
  function chartMessage(svg,text,height=120){
    if(!svg)return;const width=chartWidth(svg);clearChart(svg);setChartSize(svg,width,height);
    svg.innerHTML=`<text x="${width/2}" y="${height/2}" text-anchor="middle" class="chart-private">${escapeHtml(text)}</text>`;
  }
  // カーソルを合わせる・指で横になぞる・左右の矢印キーで、いちばん近い位置（xs の番号）の値を出す
  function bindChartScrub(svg,opts){
    svg.__hideTip?.();
    if(!opts?.xs?.length){svg.onpointerdown=svg.onpointermove=svg.onpointerleave=svg.onkeydown=svg.onblur=null;svg.__hideTip=null;return;}
    const {xs,show,hide}=opts;let index=-1;
    const at=i=>{index=Math.max(0,Math.min(xs.length-1,i));show(index);};
    const clear=()=>{if(index<0)return;index=-1;hide();};
    const nearest=e=>{const r=svg.getBoundingClientRect(),x=(e.clientX-r.left)*svg.viewBox.baseVal.width/Math.max(1,r.width);let best=0;for(let i=1;i<xs.length;i++)if(Math.abs(xs[i]-x)<Math.abs(xs[best]-x))best=i;return best;};
    svg.onpointerdown=svg.onpointermove=e=>at(nearest(e));
    svg.onpointerleave=e=>{if(e.pointerType==='mouse')clear();};
    svg.onkeydown=e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();at(index<0?xs.length-1:index+(e.key==='ArrowRight'?1:-1));}
      else if(e.key==='Escape')clear();
    };
    svg.onblur=clear;svg.__hideTip=clear;
  }
  // 指で出した説明は、グラフの外を触るか画面を動かしたら消す。画面の幅が変わったら描き直す
  function bindChartPage(){
    const charts=[els.historyChart,els.rankCompareChart].filter(Boolean);
    document.addEventListener('pointerdown',e=>charts.forEach(svg=>{if(!svg.contains(e.target))svg.__hideTip?.();}));
    window.addEventListener('scroll',()=>charts.forEach(svg=>svg.__hideTip?.()),{passive:true});
    if(!('ResizeObserver' in window))return;
    const redraw=new Map([[els.historyChart,()=>{if(state.historyChartArgs)renderHistoryChart(...state.historyChartArgs);}],[els.rankCompareChart,()=>renderRankCompareChart()]]);
    let frame=0;
    const ro=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>charts.forEach(svg=>{const w=Math.floor(svg.parentElement?.clientWidth||0);if(w>=240&&svg.__drawnWidth&&Math.abs(w-svg.__drawnWidth)>1)redraw.get(svg)();}));});
    charts.forEach(svg=>svg.parentElement&&ro.observe(svg.parentElement));
  }
  // 説明の中身。学校名などは文字として入れる（HTML として解釈させない）
  function tipLine(tag,text,className=''){const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;return el;}
  // グラフの点（viewBox の座標）の上に説明を置く。side を付けると、点の左右の空いている側に置く（学校が多いときに線を隠さない）
  function placeChartTip(tip,svg,x,y,side=false){
    tip.classList.remove('hidden');
    const r=svg.getBoundingClientRect(),k=r.width/Math.max(1,svg.viewBox.baseVal.width),px=r.left+x*k,py=r.top+y*k,w=tip.offsetWidth,h=tip.offsetHeight,gap=14,maxLeft=window.innerWidth-w-8;
    let left=px-w/2,top=py-h-gap;
    if(side){
      const room={right:px+gap<=maxLeft,left:px-w-gap>=8},toLeft=room.left&&(px>r.left+r.width/2||!room.right);
      if(toLeft||room.right){left=toLeft?px-w-gap:px+gap;top=r.top+8;}else top=r.top-h-8;
      if(top<8)top=Math.max(8,Math.min(r.top+8,window.innerHeight-h-8));
    }else if(top<8)top=py+gap;
    tip.style.left=`${Math.max(8,Math.min(left,maxLeft))}px`;tip.style.top=`${top}px`;
  }
  // きりのよい目盛りの幅（1・2・2.5・5 × 10のべき乗。build-static.mjs の niceStep と同じ）
  function niceStep(range,target=4){const raw=Math.max(range,1e-9)/target,mag=10**Math.floor(Math.log10(raw)),n=raw/mag;return (n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*mag;}
  function renderHistoryChart(history,ratingVisible=true,games=[]){
    const svg=els.historyChart;state.historyChartArgs=[history,ratingVisible,games];
    const setStatus=text=>{if(els.historyRangeStatus)els.historyRangeStatus.textContent=text;};
    // 1500未満の学校では、推移のかたまりごと隠している（.is-record-only）
    if(!ratingVisible){clearChart(svg);setStatus('');return;}
    const windowData=historyWindow(history),h=windowData.points;
    if(windowData.missingNewTeam){setStatus('');chartMessage(svg,'この秋の公式戦の記録がありません');return;}
    if(!h.length){setStatus(windowData.label);chartMessage(svg,'この期間の公式戦はありません');return;}
    const best=h.reduce((a,p)=>p.rating>a.rating?p:a,h[0]);
    setStatus(`${windowData.label}（${formatDate(toDateString(windowData.start))}〜${formatDate(toDateString(windowData.end))}）：${windowData.actualCount}試合・最高 ${formatRating(best.rating)}（${formatDate(best.date)}）`);
    // 縦軸の目盛りは 10・20・25・50・100 などのきりのよい値にする。横軸は1試合ごとに等間隔
    const width=chartWidth(svg),height=width<480?220:250,padL=42,padR=14,padT=26,padB=30,vals=h.map(p=>p.rating),minV=Math.min(...vals),maxV=Math.max(...vals),spread=Math.max(20,maxV-minV),step=niceStep(spread*1.3,4),yMin=Math.floor((minV-spread*.12)/step)*step,yMax=Math.ceil((maxV+spread*.12)/step)*step;
    const x=i=>h.length===1?(padL+width-padR)/2:padL+i/(h.length-1)*(width-padL-padR),y=v=>height-padB-(v-yMin)/(yMax-yMin)*(height-padT-padB);
    const ticks=[];for(let v=yMin;v<=yMax+1e-9;v+=step)ticks.push(v);
    const grid=ticks.map(v=>`<line class="chart-axis" x1="${padL}" y1="${y(v)}" x2="${width-padR}" y2="${y(v)}"/><text class="chart-label" x="${padL-8}" y="${y(v)+4}" text-anchor="end">${Math.round(v)}</text>`).join('');
    const pts=h.map((p,i)=>`${x(i)},${y(p.rating)}`).join(' '),baseline=height-padB;
    const area=`${x(0)},${baseline} ${pts} ${x(h.length-1)},${baseline}`;
    // 点が混み合う期間（スマホの5年など）では、丸印を小さくするか省いて線だけにする
    const gap=(width-padL-padR)/Math.max(1,h.length-1),r=gap>=8?2.8:gap>=4.5?2:0;
    const dots=h.map((p,i)=>{
      if(p.synthetic)return '';const cx=x(i),cy=y(p.rating);
      if(p.eventType==='regression'){const d=gap>=4.5?5.2:4;return `<polygon class="chart-regression-dot" points="${cx},${cy-d} ${cx+d},${cy} ${cx},${cy+d} ${cx-d},${cy}"/>`;}
      return r?`<circle class="chart-dot" cx="${cx}" cy="${cy}" r="${r}"/>`:'';
    }).join('');
    const bi=h.indexOf(best),bx=x(bi),peakAnchor=bx>width*.8?'end':bx<width*.25?'start':'middle';
    const peak=`<circle class="chart-peak-dot" cx="${bx}" cy="${y(best.rating)}" r="4"/><text class="chart-peak-label" x="${bx}" y="${y(best.rating)-10}" text-anchor="${peakAnchor}">最高 ${formatRating(best.rating)}</text>`;
    const labelIndexes=[0,Math.floor((h.length-1)/2),h.length-1].filter((v,i,a)=>a.indexOf(v)===i);
    const labels=labelIndexes.map((idx,i)=>`<text class="chart-date-label" x="${x(idx)}" y="${height-9}" text-anchor="${i===0?'start':i===labelIndexes.length-1?'end':'middle'}">${escapeHtml(formatDate(h[idx].date))}</text>`).join('');
    bindChartScrub(svg,null);setChartSize(svg,width,height);
    svg.innerHTML=`${grid}<polygon class="chart-area" points="${area}" fill="var(--accent)"/><polyline class="chart-line" points="${pts}"/>${dots}${peak}${labels}<g class="chart-cursor" visibility="hidden"><line y1="${padT-8}" y2="${baseline}"/><circle r="5"/></g>`;
    const cursor=svg.querySelector('.chart-cursor'),tip=els.historyTooltip,at=h.map((p,i)=>p.synthetic?-1:i).filter(i=>i>=0);
    if(!tip||!at.length)return;
    bindChartScrub(svg,{xs:at.map(x),hide:()=>{tip.classList.add('hidden');cursor.setAttribute('visibility','hidden');},show:n=>{
      const p=h[at[n]],cx=x(at[n]),cy=y(p.rating),line=cursor.querySelector('line'),dot=cursor.querySelector('circle');
      line.setAttribute('x1',cx);line.setAttribute('x2',cx);dot.setAttribute('cx',cx);dot.setAttribute('cy',cy);cursor.setAttribute('visibility','visible');
      if(p.eventType==='regression')tip.replaceChildren(tipLine('strong',`${formatRating(p.regressionFrom)} → ${formatRating(p.regressionTo)}`),tipLine('span','新チームへの移行（1500に近づける調整）'),tipLine('span',p.regressionTiming==='after_summer_final'?`${formatDate(p.date)} 夏の最後の試合の後`:`${formatDate(p.date)} の試合の前`));
      else{
        const g=games[Number(p.gameNumber)-1],title=tipLine('strong',formatRating(p.rating));title.append(' ',tipLine('b',formatDelta(p.delta),deltaClass(p.delta)));
        tip.replaceChildren(title,tipLine('span',`${formatDate(p.date)}${g?` ${RESULT_MARKS[g.result]||''} ${g.opponent} ${g.scored} - ${g.allowed}`:p.opponent?` ${p.opponent}戦`:''}`),...(g?[tipLine('span',`${g.match.tournament||''} ${stageLabel(g.match.stage)}`.trim(),'chart-tip-sub')]:[]));
      }
      placeChartTip(tip,svg,cx,cy);
    }});
  }

  function ratingAtDate(school,dateString){
    const h=school?.history||[]; if(!h.length)return null; let lo=0,hi=h.length-1,ans=-1;
    while(lo<=hi){const mid=(lo+hi)>>1;if(String(h[mid].date)<=dateString){ans=mid;lo=mid+1;}else hi=mid-1;}
    return ans>=0?h[ans].rating:null;
  }
  function compareDatasetBounds(){
    if(!state.fullMatchesLoaded&&state.cacheMeta)return {first:state.cacheMeta.first_match_date||null,last:state.cacheMeta.latest_match_date||null};
    const dates=state.matches.map(m=>m.date).filter(Boolean).sort();
    if(!dates.length)return {first:null,last:null};
    return {first:dates[0],last:dates.at(-1)};
  }
  // 表示期間は「3年」などのボタンか、開始日・終了日の入力（compareRange が 'custom'）で決まる
  function syncRankCompareRange(){
    const {first,last}=compareDatasetBounds();if(!els.rankCompareStartDate||!els.rankCompareEndDate||!first||!last)return;
    if(state.compareRange!=='custom'){
      const start=parseLocalDate(last);if(state.compareRange!=='all')start.setFullYear(start.getFullYear()-Number(state.compareRange));
      const from=toDateString(start);state.compareStartDate=state.compareRange==='all'||from<first?first:from;state.compareEndDate=last;
    }
    // 入力中の欄は書き換えない（日付をキーボードで打っている途中の値を消さない）
    for(const [input,value] of [[els.rankCompareStartDate,state.compareStartDate],[els.rankCompareEndDate,state.compareEndDate]]){input.min=first;input.max=last;if(document.activeElement!==input)input.value=value;}
    els.rankCompareRange?.querySelectorAll('[data-range]').forEach(b=>{const on=b.dataset.range===state.compareRange;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});
  }
  function setRankCompareDates(){
    const {first,last}=compareDatasetBounds();if(!first||!last)return;
    const clamp=(v,fallback)=>!v?fallback:v<first?first:v>last?last:v;
    state.compareRange='custom';state.compareStartDate=clamp(els.rankCompareStartDate.value,first);state.compareEndDate=clamp(els.rankCompareEndDate.value,last);
    renderRankCompareChart();
  }
  function monthSnapshots(){
    const {first,last}=compareDatasetBounds();if(!first||!last)return[];
    const startText=state.compareStartDate||first,endText=state.compareEndDate||last;
    if(startText>endText)return[];
    const start=parseLocalDate(startText),end=parseLocalDate(endText);
    const out=[startText],cursor=new Date(start.getFullYear(),start.getMonth()+1,1);
    while(cursor<=end){const monthEnd=new Date(cursor.getFullYear(),cursor.getMonth()+1,0),d=monthEnd>end?end:monthEnd;out.push(toDateString(d));cursor.setMonth(cursor.getMonth()+1);}
    if(out.at(-1)!==endText)out.push(endText);
    return [...new Set(out)];
  }
  function rankSnapshot(dateString){
    const cacheKey=`${isAdmin()?'admin':'public'}|${dateString}`;
    if(state.rankSnapshotCache.has(cacheKey))return state.rankSnapshotCache.get(cacheKey);
    const rows=[];
    for(const school of state.schools){const rating=ratingAtDate(school,dateString);if(rating===null)continue;if(!isAdmin()&&rating<PUBLIC_RATING_MIN)continue;rows.push({key:school.key,rating});}
    rows.sort((a,b)=>b.rating-a.rating||(a.key<b.key?-1:a.key>b.key?1:0));
    const ranks=new Map();rows.forEach((row,i)=>ranks.set(row.key,i+1));
    state.rankSnapshotCache.set(cacheKey,ranks);
    return ranks;
  }
  function historicalRank(school,dateString){return rankSnapshot(dateString).get(school?.key)??null;}
  const COMPARE_MAX=10;
  // 学校ごとの線の色（0〜9番）。選んでいる間は変えない（ほかの学校を外しても、残った学校の色は同じ）
  function compareSlot(key){
    if(!state.compareColors.has(key)){const used=new Set(state.compareColors.values());let slot=0;while(used.has(slot))slot++;state.compareColors.set(key,slot);}
    return state.compareColors.get(key);
  }
  function renderRankCompareSearch(){
    if(!els.rankCompareSearch||!els.rankCompareSearchResults)return;const q=normalizeSearchText(els.rankCompareSearch.value);
    if(!q){state.rankCompareSearchHits=[];els.rankCompareSearchResults.innerHTML='';els.rankCompareSearchResults.classList.add('hidden');return;}
    const selected=new Set(state.compareSchoolKeys),source=ratingVisibleSchools();
    const hits=RC.searchSchools(source.filter(s=>!selected.has(s.key)),q).slice(0,20);
    state.rankCompareSearchHits=hits;els.rankCompareSearchResults.innerHTML=hits.length?hits.map(s=>`<button class="school-search-item" type="button"><strong>${escapeHtml(s.name)}${aliasNoteHtml(s,q)}</strong><span>${escapeHtml(s.pref)} · ${isAdmin()&&s.rating<PUBLIC_RATING_MIN?`レーティング ${formatRating(s.rating)} · 管理者表示`:`レーティング ${formatRating(s.rating)}`}</span></button>`).join(''):'<div class="school-search-empty">該当する学校がありません。</div>';
    els.rankCompareSearchResults.classList.remove('hidden');els.rankCompareSearchResults.querySelectorAll('.school-search-item').forEach((b,i)=>b.onclick=()=>addRankCompareSchool(i));
  }
  function addRankCompareSchool(index){
    const s=state.rankCompareSearchHits[index];if(!s||state.compareSchoolKeys.includes(s.key))return;if(state.compareSchoolKeys.length>=COMPARE_MAX){if(els.rankCompareStatus)els.rankCompareStatus.textContent=`比べられるのは${COMPARE_MAX}校までです。ほかの学校を外してから追加してください。`;return;}
    state.compareSchoolKeys.push(s.key);els.rankCompareSearch.value='';state.rankCompareSearchHits=[];els.rankCompareSearchResults.innerHTML='';els.rankCompareSearchResults.classList.add('hidden');renderRankCompareSelected();renderRankCompareChart();loadRankCompareHistory();refocusSearch(els.rankCompareSearch);
  }
  // 「全国上位5校を追加」：現在の全国ランキング上位の学校をまとめて比較に加える（選んでいない学校だけ、最大10校まで）
  function addTopRankCompareSchools(n=5){
    const top=state.ranking.filter(s=>!s.isJoint).slice(0,n).filter(s=>!state.compareSchoolKeys.includes(s.key));
    const room=Math.max(0,COMPARE_MAX-state.compareSchoolKeys.length),add=top.slice(0,room);
    if(!add.length){if(els.rankCompareStatus)els.rankCompareStatus.textContent=room?'全国上位5校はすでに追加しています。':`比べられるのは${COMPARE_MAX}校までです。ほかの学校を外してから追加してください。`;return;}
    state.compareSchoolKeys.push(...add.map(s=>s.key));renderRankCompareSelected();renderRankCompareChart();loadRankCompareHistory();
  }
  // 学校を追加したら、順位推移に必要な全試合データをそのまま読み込む（読み込みボタンを押す手間をなくす）
  function loadRankCompareHistory(){
    if(state.fullMatchesLoaded||!state.compareSchoolKeys.length)return;
    const pending=ensureFullMatches('順位推移用の全試合');renderRankCompareChart();
    pending.then(ok=>{if(ok){renderRankCompareSelected();renderRankCompareChart();}else renderRankCompareChart();});
  }
  function removeRankCompareSchool(key){state.compareSchoolKeys=state.compareSchoolKeys.filter(k=>k!==key);renderRankCompareSelected();renderRankCompareChart();}
  // 選んだ学校の一覧（グラフの凡例を兼ねる）
  function renderRankCompareSelected(){
    if(!els.rankCompareSelected)return;const allowed=new Set(ratingVisibleSchools().map(s=>s.key));state.compareSchoolKeys=state.compareSchoolKeys.filter(k=>allowed.has(k)).slice(0,COMPARE_MAX);
    for(const key of [...state.compareColors.keys()])if(!state.compareSchoolKeys.includes(key))state.compareColors.delete(key);
    const chosen=state.compareSchoolKeys.map(resolveSchool).filter(Boolean);
    els.rankCompareSelected.innerHTML=chosen.length?chosen.map(s=>{const rank=isAdmin()?s.allRank:s.publicRank;return `<span class="rank-school-chip cmp-${compareSlot(s.key)}"><i class="cmp-key" aria-hidden="true"></i><span>${escapeHtml(s.name)}<small>（${escapeHtml(s.pref)}）</small></span>${rank?`<b>${rank}位</b>`:''}<button type="button" class="js-remove-rank-school" data-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(s.name)}を比較から外す">×</button></span>`;}).join(''):'<span class="muted">学校名で検索して追加するか、「全国上位5校を追加」を押してください。</span>';
    els.rankCompareSelected.querySelectorAll('.js-remove-rank-school').forEach(b=>b.onclick=()=>removeRankCompareSchool(b.dataset.key));
  }
  const NICE_RANKS=[1,2,3,5,10,20,30,50,100,200,300,500,1000,2000,3000,5000,10000];
  // 横軸の目盛り：表示する幅に合わせて、1・2・3・6か月または1・2年ごとの月初めに付ける
  function monthTicks(startMs,endMs,plotWidth){
    const months=Math.max(1,(endMs-startMs)/2629800000),step=[1,2,3,6,12,24].find(m=>plotWidth/(months/m)>=62)||24,out=[],from=new Date(startMs);
    for(let d=new Date(from.getFullYear(),from.getMonth()+1,1);+d<=endMs;d=new Date(d.getFullYear(),d.getMonth()+1,1)){
      if(step>=12?d.getMonth()===0&&d.getFullYear()%(step/12)===0:d.getMonth()%step===0)out.push({ms:+d,label:step>=12?`${d.getFullYear()}年`:`${d.getFullYear()}/${d.getMonth()+1}`});
    }
    return out;
  }
  function renderRankCompareChart(){
    const svg=els.rankCompareChart;if(!svg)return;syncRankCompareRange();
    const chosen=state.compareSchoolKeys.map(resolveSchool).filter(Boolean).slice(0,COMPARE_MAX);
    const setStatus=text=>{if(els.rankCompareStatus)els.rankCompareStatus.textContent=text;};
    const finish=table=>{state.compareTable=table;renderRankCompareTable();};
    // 学校を選ぶまでは、期間の入力とグラフの枠を隠す（空の大きな枠を出さない）
    svg.closest('.rank-compare-card')?.classList.toggle('is-empty',!chosen.length);
    if(!chosen.length){clearChart(svg);setStatus('');finish(null);return;}
    if(!state.fullMatchesLoaded){
      // 読み込み中（学校を追加したときに自動で始まる）は待つよう案内し、まだ始まっていなければ読み込みボタンを出す
      const loading=Boolean(state.fullMatchesPromise);finish(null);
      chartMessage(svg,loading?'全試合データを読み込んでいます…':'全試合データを読み込むと表示します',220);
      if(loading)setStatus('数秒かかります。');
      else if(els.rankCompareStatus){els.rankCompareStatus.innerHTML='順位推移は、全試合データを読み込むと表示されます（数秒かかります）。 <button id="rankCompareLoadHistory" class="btn secondary small" type="button">順位推移を読み込む</button>';els.rankCompareStatus.querySelector('#rankCompareLoadHistory')?.addEventListener('click',e=>{e.currentTarget.disabled=true;loadRankCompareHistory();});}
      return;
    }
    const dates=monthSnapshots();
    if(!dates.length){chartMessage(svg,'開始日は終了日より前にしてください',220);setStatus('期間の指定を確かめてください。');finish(null);return;}
    const series=chosen.map(s=>({school:s,slot:compareSlot(s.key),values:dates.map(d=>({rank:historicalRank(s,d),rating:ratingAtDate(s,d)}))}));
    const ranks=series.flatMap(x=>x.values.map(v=>v.rank).filter(Number.isFinite));
    if(!ranks.length){chartMessage(svg,'この期間の公開順位データがありません',220);setStatus('');finish(null);return;}
    // 縦軸は順位の対数に近い目盛り（1位と10位の差も、100位と1000位の差も読めるように、上位ほど間隔を広くする）
    const width=chartWidth(svg,900),height=width<480?300:360,wide=width>=640,padL=46,padR=wide?142:14,padT=16,padB=30,bottom=height-padB,plotW=width-padL-padR;
    const low=NICE_RANKS.filter(v=>v<=Math.min(...ranks)).at(-1),high=NICE_RANKS.find(v=>v>low&&v>=Math.max(...ranks))||Math.max(...ranks);
    const scale=r=>Math.log(r+3),y=r=>padT+(scale(r)-scale(low))/(scale(high)-scale(low))*(bottom-padT);
    const times=dates.map(d=>parseLocalDate(d).getTime()),span=times.at(-1)-times[0],xAt=ms=>span?padL+(ms-times[0])/span*plotW:padL+plotW/2,xs=times.map(xAt);
    const yTicks=[];for(const r of NICE_RANKS){if(r<low||r>high)continue;if(r===high){while(yTicks.length>1&&y(high)-y(yTicks.at(-1))<20)yTicks.pop();yTicks.push(r);}else if(!yTicks.length||y(r)-y(yTicks.at(-1))>=20)yTicks.push(r);}
    const grid=yTicks.map(r=>`<line class="rank-chart-grid" x1="${padL}" y1="${y(r)}" x2="${width-padR}" y2="${y(r)}"/><text class="rank-chart-label" x="${padL-8}" y="${y(r)+4}" text-anchor="end">${r}位</text>`).join('');
    let xTicks=monthTicks(times[0],times.at(-1),plotW);if(xTicks.length<2)xTicks=[...new Set([times[0],times.at(-1)])].map(ms=>({ms,label:formatDate(toDateString(new Date(ms)))}));
    const xLabels=xTicks.map(t=>{const px=xAt(t.ms),anchor=px<padL+18?'start':px>width-18?'end':'middle';return `<line class="rank-chart-grid" x1="${px}" y1="${bottom}" x2="${px}" y2="${bottom+5}"/><text class="rank-chart-label" x="${px}" y="${height-8}" text-anchor="${anchor}">${t.label}</text>`;}).join('');
    // 1500未満だった時期は順位がないので、線を切る
    const lines=series.map(ser=>{
      const chunks=[];let cur=[];ser.values.forEach((v,i)=>{if(Number.isFinite(v.rank))cur.push([xs[i],y(v.rank)]);else if(cur.length){chunks.push(cur);cur=[];}});if(cur.length)chunks.push(cur);
      const last=ser.values.at(-1).rank;
      return `<g class="cmp-${ser.slot}">${chunks.map(c=>c.length>1?`<polyline class="cmp-line" points="${c.map(q=>q.join(',')).join(' ')}"/>`:`<circle class="cmp-dot" cx="${c[0][0]}" cy="${c[0][1]}" r="3"/>`).join('')}${Number.isFinite(last)?`<circle class="cmp-dot" cx="${xs.at(-1)}" cy="${y(last)}" r="4"/>`:''}</g>`;
    }).join('');
    // 広い画面では、線の右端に学校名を付ける。近い線どうしは縦にずらし、細い線でつなぐ
    const ends=wide?series.map(ser=>({ser,rank:ser.values.at(-1).rank})).filter(e=>Number.isFinite(e.rank)).sort((a,b)=>a.rank-b.rank):[],lineH=17;
    ends.forEach((e,i)=>{e.y=y(e.rank);e.ly=i?Math.max(e.y,ends[i-1].ly+lineH):e.y;});
    for(let i=ends.length-1,limit=bottom;i>=0;i--){ends[i].ly=Math.min(ends[i].ly,limit);limit=ends[i].ly-lineH;}
    const names=ends.map(e=>{const px=xs.at(-1),n=e.ser.school.name;return `<g class="cmp-${e.ser.slot}"><path class="cmp-leader" d="M${px+6},${e.y} L${px+16},${e.ly}"/><text class="cmp-name" x="${px+20}" y="${e.ly+4}">${e.rank}位 ${escapeHtml(n.length>8?`${n.slice(0,7)}…`:n)}</text></g>`;}).join('');
    clearChart(svg);setChartSize(svg,width,height);
    svg.innerHTML=`${grid}${xLabels}${lines}${names}<g class="chart-cursor" visibility="hidden"><line y1="${padT-6}" y2="${bottom}"/>${series.map(ser=>`<circle class="cmp-dot cmp-${ser.slot}" r="5"/>`).join('')}</g>`;
    setStatus(`${formatDate(dates[0])}〜${formatDate(dates.at(-1))}の各月末の全国順位${isAdmin()?'（管理者：全校対象）':`（レーティング${PUBLIC_RATING_MIN}以上の学校の中での順位）`}。グラフをなぞると、その時点の順位が出ます。`);
    finish({dates,series});
    const cursor=svg.querySelector('.chart-cursor'),line=cursor.querySelector('line'),dots=[...cursor.querySelectorAll('circle')],tip=els.rankCompareTooltip;if(!tip)return;
    bindChartScrub(svg,{xs,hide:()=>{tip.classList.add('hidden');cursor.setAttribute('visibility','hidden');},show:i=>{
      line.setAttribute('x1',xs[i]);line.setAttribute('x2',xs[i]);cursor.setAttribute('visibility','visible');
      series.forEach((ser,k)=>{const r=ser.values[i].rank,on=Number.isFinite(r);dots[k].setAttribute('visibility',on?'inherit':'hidden');if(on){dots[k].setAttribute('cx',xs[i]);dots[k].setAttribute('cy',y(r));}});
      const rows=[...series].sort((a,b)=>(a.values[i].rank??Infinity)-(b.values[i].rank??Infinity)).map(ser=>{
        const v=ser.values[i],row=tipLine('span','',`chart-tip-row cmp-${ser.slot}`);
        row.append(tipLine('i','','cmp-key'),tipLine('b',compareRankText(v)),tipLine('span',ser.school.name),tipLine('span',Number.isFinite(v.rank)?formatRating(v.rating):'','chart-tip-sub'));return row;
      });
      tip.replaceChildren(tipLine('span',formatDate(dates[i]),'chart-tip-date'),...rows);
      placeChartTip(tip,svg,xs[i],padT,true);
    }});
  }
  function compareRankText(v){return Number.isFinite(v.rank)?`${v.rank}位`:Number.isFinite(v.rating)?`${PUBLIC_RATING_MIN}未満`:'記録なし';}
  // グラフと同じ内容の表（新しい順）。開いたときだけ作る
  function renderRankCompareTable(){
    const box=els.rankCompareTableDetails,table=els.rankCompareTable,data=state.compareTable;if(!box||!table)return;
    box.classList.toggle('hidden',!data);
    table.innerHTML=data&&box.open?`<thead><tr><th scope="col">時点</th>${data.series.map(x=>`<th scope="col">${escapeHtml(x.school.name)}</th>`).join('')}</tr></thead><tbody>${data.dates.map((d,i)=>`<tr><th scope="row">${formatDate(d)}</th>${data.series.map(x=>`<td>${compareRankText(x.values[i])}</td>`).join('')}</tr>`).reverse().join('')}</tbody>`:'';
  }

  function proposalSchoolLabel(school){return school?`${school.name}（${school.pref}）`:'';}
  function proposalSideEls(side){return side==='A'?{input:els.mergeProposalSchoolA,results:els.mergeProposalSchoolAResults,selected:els.mergeProposalSchoolASelected,hitsKey:'mergeProposalAHits',keyKey:'mergeProposalAKey'}:{input:els.mergeProposalSchoolB,results:els.mergeProposalSchoolBResults,selected:els.mergeProposalSchoolBSelected,hitsKey:'mergeProposalBHits',keyKey:'mergeProposalBKey'};}
  function currentProposalType(){return String(els.schoolMergeProposalType?.value||'same_school_different_names');}
  function selectedResultProposalMatch(){return state.resultProposalMatch||null;}
  // 修正提案に使う試合ID。公開データ（data/matches-compact.json）から読んだ試合は ID を持たないので、
  // 同じ並びの data/match-ids.json から引く。それも使えなければ、日付・学校・得点・大会が同じ試合を Supabase で1件に絞れたときだけ使う
  async function resolveMatchId(m){
    if(m?.id!==null&&m?.id!==undefined&&m.id!=='')return m.id;
    const src=state.staticMatchIds;
    if(Number.isInteger(m?.static_index)&&src&&Date.parse(src.builtAt)===Date.parse(state.cacheMeta?.built_at)){
      try{
        if(!src.promise)src.promise=(async()=>{const res=await fetch(`${src.file}?v=${encodeURIComponent(src.builtAt)}`);if(!res.ok)return null;const j=await res.json();return j?.format===RC.MATCH_IDS_FORMAT&&Date.parse(j.built_at)===Date.parse(src.builtAt)&&Array.isArray(j.ids)?j.ids:null;})().catch(()=>null);
        const id=(await src.promise)?.[m.static_index];
        if(id!==null&&id!==undefined&&id!=='')return id;
      }catch(e){console.warn('試合IDの一覧を読めませんでした。',e);}
    }
    if(!state.client||!m?.date)return null;
    const {data,error}=await state.client.from('matches').select('id').eq('date',m.date).eq('team_a',m.team_a).eq('team_b',m.team_b).eq('score_a',m.score_a).eq('score_b',m.score_b).eq('tournament',m.tournament).limit(2);
    return !error&&data?.length===1?data[0].id:null;
  }
  function resultProposalMatchLabel(m){if(!m)return '';const v=normalizeMatch(m);return `${v.date} ${v.team_a} ${v.score_a}-${v.score_b} ${v.team_b}（${v.tournament}）`;}
  function updateProposalMode(){
    const resultMode=currentProposalType()==='match_result';
    els.schoolMergeProposalFields?.classList.toggle('hidden',resultMode);
    els.matchResultProposalFields?.classList.toggle('hidden',!resultMode);
    updateMergeProposalSelection();updateResultProposalSelection();
  }
  function updateMergeProposalSelection(){
    const a=resolveSchool(state.mergeProposalAKey),b=resolveSchool(state.mergeProposalBKey),active=currentProposalType()==='same_school_different_names';
    if(els.mergeProposalSchoolASelected){els.mergeProposalSchoolASelected.textContent=a?proposalSchoolLabel(a):'未選択';els.mergeProposalSchoolASelected.classList.toggle('muted',!a);}
    if(els.mergeProposalSchoolBSelected){els.mergeProposalSchoolBSelected.textContent=b?proposalSchoolLabel(b):'未選択';els.mergeProposalSchoolBSelected.classList.toggle('muted',!b);}
    if(els.schoolMergeProposalSubmit&&active){els.schoolMergeProposalSubmit.textContent='この2校を同一校として提案';els.schoolMergeProposalSubmit.disabled=!a||!b||a.key===b.key||a.pref!==b.pref;}
  }
  function updateResultProposalSelection(){
    const m=selectedResultProposalMatch(),active=currentProposalType()==='match_result';
    if(els.resultProposalMatchSelected){els.resultProposalMatchSelected.textContent=m?resultProposalMatchLabel(m):'未選択';els.resultProposalMatchSelected.classList.toggle('muted',!m);}
    if(els.schoolMergeProposalSubmit&&active){const sa=Number(els.resultProposalScoreA?.value),sb=Number(els.resultProposalScoreB?.value);els.schoolMergeProposalSubmit.textContent='試合結果の修正を提案';els.schoolMergeProposalSubmit.disabled=!m||!Number.isInteger(sa)||sa<0||!Number.isInteger(sb)||sb<0;}
  }
  function renderMergeProposalSearch(side){
    const refs=proposalSideEls(side),q=normalizeSearchText(refs.input?.value||'');if(!refs.results)return;
    if(!q){state[refs.hitsKey]=[];refs.results.innerHTML='';refs.results.classList.add('hidden');return;}
    const other=resolveSchool(side==='A'?state.mergeProposalBKey:state.mergeProposalAKey);const hits=RC.searchSchools(state.schools.filter(s=>!other||(s.pref===other.pref&&s.key!==other.key)),q).slice(0,30);state[refs.hitsKey]=hits;
    refs.results.innerHTML=hits.length?hits.map((s,i)=>`<button class="school-search-item js-merge-proposal-school" type="button" data-index="${i}"><strong>${escapeHtml(s.name)}${aliasNoteHtml(s,q)}</strong><span>${escapeHtml(s.pref)} · ${(s.games?.length||(Number(s.wins||0)+Number(s.losses||0)+Number(s.draws||0)))}試合</span></button>`).join(''):'<div class="school-search-empty">該当する学校がありません。</div>';
    refs.results.classList.remove('hidden');refs.results.querySelectorAll('.js-merge-proposal-school').forEach(b=>b.onclick=()=>selectMergeProposalSchool(side,Number(b.dataset.index)));
  }
  function selectMergeProposalSchool(side,index){
    const refs=proposalSideEls(side),school=state[refs.hitsKey]?.[index];if(!school)return;
    state[refs.keyKey]=school.key;refs.input.value='';refs.results.innerHTML='';refs.results.classList.add('hidden');state[refs.hitsKey]=[];setMessage(els.schoolMergeProposalMessage,'');updateMergeProposalSelection();
  }
  function renderResultProposalSearch(){
    const q=normalizeSearchText(els.resultProposalMatchSearch?.value||'');if(!els.resultProposalMatchResults)return;
    if(!q){state.resultProposalHits=[];els.resultProposalMatchResults.innerHTML='';els.resultProposalMatchResults.classList.add('hidden');return;}
    if(!state.fullMatchesLoaded){els.resultProposalMatchResults.innerHTML='<div class="school-search-empty">試合検索には詳細データが必要です。<br><button id="resultProposalLoadMatches" class="btn secondary small" type="button">試合データを読み込む</button></div>';els.resultProposalMatchResults.classList.remove('hidden');els.resultProposalMatchResults.querySelector('#resultProposalLoadMatches')?.addEventListener('click',async e=>{e.currentTarget.disabled=true;const ok=await ensureFullMatches('修正提案用の全試合');if(ok)renderResultProposalSearch();});return;}
    const hits=matchesNewestFirst().filter(m=>{const v=normalizeMatch(m);return normalizeSearchText([m.date,m.tournament,m.stage,m.team_a,m.team_b,v.tournament,v.team_a,v.team_b,m.score_a,m.score_b].join(' ')).includes(q);}).slice(0,30);state.resultProposalHits=hits;
    els.resultProposalMatchResults.innerHTML=hits.length?hits.map((m,i)=>{const v=normalizeMatch(m);return `<button class="school-search-item js-result-proposal-match" type="button" data-index="${i}"><strong>${escapeHtml(v.date)} ${escapeHtml(v.team_a)} ${v.score_a}-${v.score_b} ${escapeHtml(v.team_b)}</strong><span>${escapeHtml(v.tournament)}${v.stage?` · ${escapeHtml(stageLabel(v.stage))}`:''}</span></button>`;}).join(''):'<div class="school-search-empty">該当する試合がありません。</div>';
    els.resultProposalMatchResults.classList.remove('hidden');els.resultProposalMatchResults.querySelectorAll('.js-result-proposal-match').forEach(b=>b.onclick=()=>selectResultProposalMatch(Number(b.dataset.index)));
  }
  function selectResultProposalMatch(index){
    const m=state.resultProposalHits?.[index];if(!m)return;state.resultProposalMatch=m;state.resultProposalHits=[];if(els.resultProposalMatchSearch)els.resultProposalMatchSearch.value='';if(els.resultProposalMatchResults){els.resultProposalMatchResults.innerHTML='';els.resultProposalMatchResults.classList.add('hidden');}if(els.resultProposalScoreA)els.resultProposalScoreA.value=String(m.score_a);if(els.resultProposalScoreB)els.resultProposalScoreB.value=String(m.score_b);setMessage(els.schoolMergeProposalMessage,'');updateResultProposalSelection();
  }
  function clearMergeProposalForm(keepMessage=false){
    state.mergeProposalAKey=null;state.mergeProposalBKey=null;state.mergeProposalAHits=[];state.mergeProposalBHits=[];state.resultProposalMatch=null;state.resultProposalHits=[];
    [els.mergeProposalSchoolA,els.mergeProposalSchoolB,els.resultProposalMatchSearch,els.resultProposalScoreA,els.resultProposalScoreB,els.resultProposalSourceUrl,els.resultProposalComment].forEach(x=>{if(x)x.value='';});[els.mergeProposalSchoolAResults,els.mergeProposalSchoolBResults,els.resultProposalMatchResults].forEach(x=>{if(x){x.innerHTML='';x.classList.add('hidden');}});if(!keepMessage)setMessage(els.schoolMergeProposalMessage,'');updateMergeProposalSelection();updateResultProposalSelection();
  }
  async function submitSchoolMergeProposal(e){
    e.preventDefault();if(!state.client)return;
    if(currentProposalType()==='match_result'){
      const m=selectedResultProposalMatch(),scoreA=Number(els.resultProposalScoreA?.value),scoreB=Number(els.resultProposalScoreB?.value);if(!m)return setMessage(els.schoolMergeProposalMessage,'対象試合を検索して選択してください。','error');if(!Number.isInteger(scoreA)||scoreA<0||!Number.isInteger(scoreB)||scoreB<0)return setMessage(els.schoolMergeProposalMessage,'正しい得点を0以上の整数で入力してください。','error');if(scoreA===m.score_a&&scoreB===m.score_b)return setMessage(els.schoolMergeProposalMessage,'現在登録されている得点と同じです。','error');
      setMessage(els.schoolMergeProposalMessage,'送信中…');if(els.schoolMergeProposalSubmit)els.schoolMergeProposalSubmit.disabled=true;
      const matchId=await resolveMatchId(m);
      if(matchId===null){setMessage(els.schoolMergeProposalMessage,'対象試合を特定できませんでした。時間をおいて、もう一度お試しください。','error');updateResultProposalSelection();return;}
      const {error}=await state.client.from('match_result_proposals').insert({match_id:matchId,proposed_score_a:scoreA,proposed_score_b:scoreB,source_url:String(els.resultProposalSourceUrl?.value||'').trim()||null,comment:String(els.resultProposalComment?.value||'').trim()||null,status:'pending'});
      if(error){state.correctionProposalAvailable=false;const duplicate=error.code==='23505';setMessage(els.schoolMergeProposalMessage,duplicate?'同じ試合・同じ得点の修正提案はすでに送信されています。':`送信できませんでした: ${error.message}。管理者は match_result_proposals テーブルを確認してください。`,'error');updateResultProposalSelection();return;}
      state.correctionProposalAvailable=true;clearMergeProposalForm(true);setMessage(els.schoolMergeProposalMessage,'試合結果の修正提案を送信しました。ありがとうございます。','success');return;
    }
    const a=resolveSchool(state.mergeProposalAKey),b=resolveSchool(state.mergeProposalBKey);if(!a||!b)return setMessage(els.schoolMergeProposalMessage,'2つの学校を検索して選択してください。','error');if(a.key===b.key)return setMessage(els.schoolMergeProposalMessage,'同じ学校は選択できません。','error');if(a.pref!==b.pref)return setMessage(els.schoolMergeProposalMessage,'同一校の別名提案は同じ都道府県の学校同士で選択してください。','error');
    const pair=[`${a.pref}||${a.name}`,`${b.pref}||${b.name}`].sort((x,y)=>x.localeCompare(y,'ja'));setMessage(els.schoolMergeProposalMessage,'送信中…');if(els.schoolMergeProposalSubmit)els.schoolMergeProposalSubmit.disabled=true;
    const {error}=await state.client.from('school_merge_proposals').insert({proposal_type:'same_school_different_names',school_a_name:a.name,school_a_pref:a.pref,school_b_name:b.name,school_b_pref:b.pref,pair_key:`${pair[0]}<>${pair[1]}`});
    if(error){state.mergeProposalAvailable=false;const duplicate=error.code==='23505';setMessage(els.schoolMergeProposalMessage,duplicate?'同じ組み合わせの提案はすでに送信されています。':`送信できませんでした: ${error.message}。管理者は upgrade-school-merge-proposals.sql を実行してください。`,'error');updateMergeProposalSelection();return;}
    state.mergeProposalAvailable=true;clearMergeProposalForm(true);setMessage(els.schoolMergeProposalMessage,'提案を送信しました。ありがとうございます。','success');
  }

  async function loadProposals(){
    if(!state.client||!state.session?.user||!els.proposalAdminList)return;
    const [legacyRes,mergeRes,resultRes]=await Promise.all([
      state.client.from('correction_proposals').select('id,match_id,field_name,proposed_value,source_url,comment,status,created_at').order('created_at',{ascending:false}).limit(100),
      state.client.from('school_merge_proposals').select('id,proposal_type,school_a_name,school_a_pref,school_b_name,school_b_pref,status,created_at').order('created_at',{ascending:false}).limit(100),
      state.client.from('match_result_proposals').select('id,match_id,proposed_score_a,proposed_score_b,source_url,comment,status,created_at').order('created_at',{ascending:false}).limit(100)
    ]);
    const items=[];
    if(!mergeRes.error){items.push(...(mergeRes.data||[]).map(x=>({...x,_kind:'school_merge'})));state.mergeProposalAvailable=true;}else{state.mergeProposalAvailable=false;console.warn('school_merge_proposals unavailable:',mergeRes.error.message);}
    if(!legacyRes.error)items.push(...(legacyRes.data||[]).map(x=>({...x,_kind:'match'})));else console.warn('correction_proposals unavailable:',legacyRes.error.message);
    if(!resultRes.error){items.push(...(resultRes.data||[]).map(x=>({...x,_kind:'match_result'})));state.correctionProposalAvailable=true;}else{state.correctionProposalAvailable=false;console.warn('match_result_proposals unavailable:',resultRes.error.message);}
    state.proposals=items.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,100);renderAdminProposals();
    if(!state.proposals.length&&mergeRes.error&&legacyRes.error&&resultRes.error)els.proposalAdminList.innerHTML='<div class="empty">提案テーブルを読み込めません。必要なアップグレードSQLを確認してください。</div>';
  }
  function renderAdminProposals(){
    if(!els.proposalAdminList)return;if(!state.proposals.length){els.proposalAdminList.innerHTML='<div class="empty">提案はありません。</div>';return;}
    els.proposalAdminList.innerHTML=state.proposals.map(p=>{
      if(p._kind==='school_merge')return `<div class="proposal-admin-item"><div class="match-meta">学校名重複提案 · ${escapeHtml(p.created_at||'')} · 状態: ${escapeHtml(p.status||'pending')}</div><strong>${escapeHtml(p.school_a_name)}（${escapeHtml(p.school_a_pref)}） ⇔ ${escapeHtml(p.school_b_name)}（${escapeHtml(p.school_b_pref)}）</strong><p>同じ高校が別の名前で登録されている、という提案です。</p><div class="match-actions"><button class="btn primary small js-proposal-resolve" type="button" data-kind="school_merge" data-id="${escapeHtml(p.id)}">対応済み</button><button class="btn secondary small js-proposal-dismiss" type="button" data-kind="school_merge" data-id="${escapeHtml(p.id)}">却下</button></div></div>`;
      const m=state.matches.find(x=>x.id===p.match_id),mv=m?normalizeMatch(m):null,matchText=mv?`${mv.date} ${mv.team_a} ${mv.score_a}-${mv.score_b} ${mv.team_b}`:`試合ID: ${p.match_id}`;
      if(p._kind==='match_result')return `<div class="proposal-admin-item"><div class="match-meta">試合結果の修正 · ${escapeHtml(matchText)} · ${escapeHtml(p.created_at||'')} · 状態: ${escapeHtml(p.status||'pending')}</div><strong>提案スコア: ${escapeHtml(p.proposed_score_a)}-${escapeHtml(p.proposed_score_b)}</strong>${p.comment?`<p>${escapeHtml(p.comment)}</p>`:''}${safeHttpUrl(p.source_url)?`<a href="${escapeHtml(safeHttpUrl(p.source_url))}" target="_blank" rel="noopener noreferrer">出典を開く</a>`:''}<div class="match-actions"><button class="btn secondary small js-proposal-edit" type="button" data-match="${escapeHtml(p.match_id)}">元試合を編集</button><button class="btn primary small js-proposal-resolve" type="button" data-kind="match_result" data-id="${escapeHtml(p.id)}">対応済み</button><button class="btn secondary small js-proposal-dismiss" type="button" data-kind="match_result" data-id="${escapeHtml(p.id)}">却下</button></div></div>`;
      return `<div class="proposal-admin-item"><div class="match-meta">${escapeHtml(matchText)} · ${escapeHtml(p.created_at||'')} · 状態: ${escapeHtml(p.status||'pending')}</div><strong>${escapeHtml(p.field_name)}: ${escapeHtml(p.proposed_value)}</strong>${p.comment?`<p>${escapeHtml(p.comment)}</p>`:''}${safeHttpUrl(p.source_url)?`<a href="${escapeHtml(safeHttpUrl(p.source_url))}" target="_blank" rel="noopener noreferrer">出典を開く</a>`:''}<div class="match-actions"><button class="btn secondary small js-proposal-edit" type="button" data-match="${escapeHtml(p.match_id)}">元試合を編集</button><button class="btn primary small js-proposal-resolve" type="button" data-kind="match" data-id="${escapeHtml(p.id)}">対応済み</button><button class="btn secondary small js-proposal-dismiss" type="button" data-kind="match" data-id="${escapeHtml(p.id)}">却下</button></div></div>`;
    }).join('');
    els.proposalAdminList.querySelectorAll('.js-proposal-edit').forEach(b=>b.onclick=()=>startEdit(b.dataset.match));els.proposalAdminList.querySelectorAll('.js-proposal-resolve').forEach(b=>b.onclick=()=>updateProposalStatus(b.dataset.id,'resolved',b.dataset.kind));els.proposalAdminList.querySelectorAll('.js-proposal-dismiss').forEach(b=>b.onclick=()=>updateProposalStatus(b.dataset.id,'dismissed',b.dataset.kind));
  }
  async function updateProposalStatus(id,status,kind='match'){const table=kind==='school_merge'?'school_merge_proposals':kind==='match_result'?'match_result_proposals':'correction_proposals';const {error}=await state.client.from(table).update({status}).eq('id',id);if(error)return alert(error.message);await loadProposals();}

  function renderSimulator(){
    renderSimHeadToHead();
    const a=Number(els.ratingA.value),b=Number(els.ratingB.value),k=parseOptionalK(els.kValue.value).value;
    if(!els.ratingA.value||!els.ratingB.value||![a,b].every(Number.isFinite)||k===null){els.simResult.innerHTML='<p class="muted">2校を選ぶか、両方のレーティングを入れてください。</p>';return;}
    if(state.simSchools.A&&state.simSchools.A===state.simSchools.B){els.simResult.innerHTML='<p class="muted">学校Aと学校Bに同じ学校が入っています。別の学校を選んでください。</p>';return;}
    // e はレーティングの更新に使う期待値。勝つ確率は大会の種類によって変わる別の式で、100% とは言い切らない
    const e=expectation(a,b),win=RC.winProbability(a,b,els.kValue.selectedOptions?.[0]?.dataset.type,ratingCfg);
    const pa=Math.min(99.9,Math.max(.1,Math.round(win*1000)/10)),pb=Math.round((100-pa)*10)/10,names=['A','B'].map(simSideLabel);
    const row=(label,result)=>{const d=k*(result-e);return `<tr><th scope="row">${escapeHtml(label)}</th>${[[a,d],[b,-d]].map(([r,x])=>`<td><strong>${formatRating(r+x)}</strong> <span class="${deltaClass(x)}">${formatDelta(x)}</span></td>`).join('')}</tr>`;};
    els.simResult.innerHTML=`<h3 class="sim-result-title">勝つ確率（目安）</h3>
      <div class="sim-chance"><p><span>${escapeHtml(names[0])}</span><strong>${pa.toFixed(1)}%</strong></p><p><span>${escapeHtml(names[1])}</span><strong>${pb.toFixed(1)}%</strong></p></div>
      <div class="sim-bar" aria-hidden="true"><i class="cmp-0" style="flex-grow:${pa}"></i><i class="cmp-2" style="flex-grow:${pb}"></i></div>
      <h3 class="sim-result-title">試合後のレーティング</h3>
      <div class="table-card"><table class="sim-table"><thead><tr><th scope="col">結果</th>${names.map(n=>`<th scope="col">${escapeHtml(n)}</th>`).join('')}</tr></thead><tbody>${row(`${names[0]}の勝ち`,1)}${row('引き分け',.5)}${row(`${names[1]}の勝ち`,0)}</tbody></table></div>`;
  }
  // 学校を選んでいない側は「学校A」「学校B」。同じ名前の学校どうしのときは都道府県を付ける
  function simSideLabel(side){
    const at=x=>state.simSchools[x]?state.schoolMap.get(state.simSchools[x]):null,s=at(side),other=at(side==='A'?'B':'A');
    return !s?`学校${side}`:other&&other.name===s.name?`${s.name}（${s.pref}）`:s.name;
  }
  function setSimSchool(side,school){const refs=simSideEls(side);state.simSchools[side]=school.key;if(refs.input)refs.input.value=`${school.name}（${school.pref}）`;if(refs.rating)refs.rating.value=formatRating(school.rating);}
  // はじめて表示するときは、全国1位と2位の対戦を入れておく。選んだ学校のレーティングは、データが新しくなったら入れ直す
  function fillSimDefaults(){
    if(!state.ready)return;
    if(!state.simTouched&&!state.simSchools.A&&!state.simSchools.B){const [a,b]=state.ranking.filter(s=>!s.isJoint);if(a&&b){setSimSchool('A',a);setSimSchool('B',b);}}
    else for(const side of ['A','B']){const s=state.simSchools[side]&&state.schoolMap.get(state.simSchools[side]);if(s&&canViewSchoolRating(s))setSimSchool(side,s);}
    renderSimulator();
  }
  // ---------- シミュレーター：2校とも学校名から選んだときは、過去の公式戦での対戦成績も出す ----------
  // 学校別データ（1校数KB）から探す。学校Aのデータが使えないときは、学校Bのデータを勝ち負けを入れ替えて使う
  function simHeadToHeadGames(a,b){
    const pick=g=>({date:g.match.date,tournament:g.match.tournament,stage:g.match.stage,result:g.result,scored:g.scored,allowed:g.allowed});
    // 全試合データを読み込み済みなら、それを使う（運営者ログイン中もこちら）
    if(state.fullMatchesLoaded&&Array.isArray(a.games))return a.games.filter(g=>g.opponentKey===b.key).map(pick);
    const da=state.schoolDetails.get(a.key),db=state.schoolDetails.get(b.key);
    if(da&&da!=='failed')return da.games.filter(g=>g.opponentKey===b.key).map(pick);
    if(db&&db!=='failed')return db.games.filter(g=>g.opponentKey===a.key).map(pick).map(g=>({...g,result:g.result==='W'?'L':g.result==='L'?'W':g.result,scored:g.allowed,allowed:g.scored}));
    return null;
  }
  function renderSimHeadToHead(){
    const box=document.getElementById('simHeadToHead');if(!box)return;
    const a=state.simSchools.A?state.schoolMap.get(state.simSchools.A):null,b=state.simSchools.B?state.schoolMap.get(state.simSchools.B):null;
    if(!a||!b||a.key===b.key){box.innerHTML='';box.classList.add('hidden');state.simH2HPair=null;return;}
    const games=simHeadToHeadGames(a,b);
    if(!games){
      const da=state.schoolDetails.get(a.key),db=state.schoolDetails.get(b.key);
      if(da==='failed'&&db==='failed'){box.innerHTML='';box.classList.add('hidden');return;}
      const pair=`${a.key}|${b.key}`;if(state.simH2HPair===pair&&!box.classList.contains('hidden'))return;state.simH2HPair=pair;
      box.innerHTML='<p class="muted">過去の対戦を調べています…</p>';box.classList.remove('hidden');
      (da==='failed'?loadSchoolDetail(b):loadSchoolDetail(a)).then(()=>{if(state.simH2HPair===pair){state.simH2HPair=null;renderSimHeadToHead();}});
      return;
    }
    state.simH2HPair=null;
    const count=r=>games.filter(g=>g.result===r).length,w=count('W'),l=count('L'),d=count('D');
    const recent=[...games].sort((x,y)=>String(y.date).localeCompare(String(x.date))).slice(0,5);
    box.innerHTML=games.length
      ?`<h3 class="sim-h2h-title">過去の公式戦での対戦</h3><p class="sim-h2h-summary">${escapeHtml(a.name)}から見て <strong>${recordText(w,l,d)}</strong></p><ul class="sim-h2h-list">${recent.map(g=>`<li><span class="sim-h2h-date">${escapeHtml(formatDate(g.date))}</span><span class="sim-h2h-score"><span class="match-result-${escapeHtml(g.result)}">${resultMark(g.result)}</span> ${escapeHtml(g.scored)}-${escapeHtml(g.allowed)}</span><span class="sim-h2h-tournament">${escapeHtml(g.tournament)} ${escapeHtml(stageLabel(g.stage))}</span></li>`).join('')}</ul>${games.length>5?`<p class="footnote">新しい順に5試合（全${games.length}試合）。</p>`:''}`
      :`<p class="muted">収録している公式戦では、${escapeHtml(a.name)}と${escapeHtml(b.name)}の対戦はありません。</p>`;
    box.classList.remove('hidden');
  }
  // ---------- シミュレーター：学校名から選ぶ（公開中のランキングの学校。選ぶと現在のレーティングが入る） ----------
  function simSideEls(side){return side==='A'?{input:els.simSchoolA,results:els.simSchoolAResults,rating:els.ratingA}:{input:els.simSchoolB,results:els.simSchoolBResults,rating:els.ratingB};}
  function hideSimSchoolResults(side){const refs=simSideEls(side);state.simSchoolHits[side]=[];if(refs.results){refs.results.innerHTML='';refs.results.classList.add('hidden');}}
  function renderSimSchoolSearch(side){
    const refs=simSideEls(side);if(!refs.input||!refs.results)return;
    state.simTouched=true;
    // 学校名を書き換えたら、選んでいた学校は解除する（レーティングの数値はそのまま）
    if(state.simSchools[side]){state.simSchools[side]=null;renderSimulator();}
    const q=normalizeSearchText(refs.input.value);
    if(!q){hideSimSchoolResults(side);return;}
    if(!state.ready){refs.results.innerHTML='<div class="school-search-empty">データを読み込んでいます…</div>';refs.results.classList.remove('hidden');return;}
    const hits=RC.searchSchools(ratingVisibleSchools(),q).slice(0,20);state.simSchoolHits[side]=hits;
    refs.results.innerHTML=hits.length?hits.map((s,i)=>`<button class="school-search-item js-sim-school" type="button" data-index="${i}"><strong>${escapeHtml(s.name)}${aliasNoteHtml(s,q)}</strong><span>${escapeHtml(s.pref)} · レーティング ${formatRating(s.rating)}</span></button>`).join(''):`<div class="school-search-empty">該当する学校がありません。${isAdmin()?'':`レーティング${PUBLIC_RATING_MIN}以上の学校から選べます。`}</div>`;
    refs.results.classList.remove('hidden');
    refs.results.querySelectorAll('.js-sim-school').forEach(b=>b.onclick=()=>selectSimSchool(side,Number(b.dataset.index)));
  }
  function selectSimSchool(side,index){
    const refs=simSideEls(side),s=state.simSchoolHits[side]?.[index];if(!s)return;
    hideSimSchoolResults(side);setSimSchool(side,s);renderSimulator();refocusSearch(refs.input);
  }
  function bindSimSchoolPickers(){
    for(const side of ['A','B']){
      const refs=simSideEls(side);if(!refs.input)continue;
      refs.input.addEventListener('input',()=>renderSimSchoolSearch(side));
      bindSearchEnter(refs.input,()=>state.simSchoolHits[side],index=>selectSimSchool(side,index));
      // 入っている学校名は、欄を選ぶと全体を選択する（そのまま次の学校名を打てる）
      refs.input.addEventListener('focus',()=>refs.input.select());
      // レーティングを手で書き換えたら、選んでいた学校は解除する
      refs.rating?.addEventListener('input',()=>{state.simTouched=true;if(!state.simSchools[side])return;state.simSchools[side]=null;refs.input.value='';renderSimulator();});
    }
  }

  async function loadSiteSettings(){
    if(!state.client)return;
    // league.js（リーグ編成）も同じ設定を読むので、問い合わせ結果を共有する（Supabase への同じ問い合わせを1回にする）
    const request=Promise.resolve(state.client.from('site_settings').select('*').eq('id',1).maybeSingle());
    if(!window.KOKOYAKYU_SITE_SETTINGS_REQUEST)window.KOKOYAKYU_SITE_SETTINGS_REQUEST=request;
    const {data,error}=await request;
    if(error||!data){
      console.warn('site_settings unavailable:',error?.message);
      // data/ratings.json の公開設定を使っているときは、そのまま残す（既定値に戻すと非公開の機能が見えてしまう）
      if(state.settingsSource!=='static'){state.settings={...DEFAULT_SITE_SETTINGS};state.settingsSource='default';}
      state.settingsAvailable=false;renderStaticConfig();applyPublicVisibility();return;
    }
    state.settings={...DEFAULT_SITE_SETTINGS,...data};state.settingsSource='live';state.settingsAvailable=true;renderStaticConfig();applyPublicVisibility();
  }
  async function loadTournamentKSettings(){
    if(!state.client)return;
    const {data,error}=await state.client.from('tournament_k_settings').select('type,label,k');
    if(error||!data?.length){
      console.warn('tournament_k_settings unavailable:',error?.message);
      if(state.kSettingsSource!=='static'){state.kSettings={...DEFAULT_K_SETTINGS};state.kSettingsSource='default';}
      state.kSettingsAvailable=false;renderStaticConfig();return;
    }
    state.kSettings=RC.kSettingsFromRows(data);state.kSettingsSource='live';state.kSettingsAvailable=true;renderStaticConfig();
  }
  // K係数と新チーム継承率を、データベースから読めているか確かめる（読めていないときは、もう一度読む）
  // 運営者の計算結果は公開用に保存されるので、読めないまま既定値で計算して、全校の値をずらさないようにする
  async function ensureLiveSettings(){
    if(state.settingsSource!=='live')await loadSiteSettings();
    if(state.kSettingsSource!=='live')await loadTournamentKSettings();
    return state.settingsSource==='live'&&state.kSettingsSource==='live';
  }
  function syncSiteSettingsForm(){
    if(!els.siteSettingsForm)return;
    const pairs=[
      [els.siteAutumnQualifierK,autumnQualifierK()],[els.siteAutumnRegionalK,autumnRegionalK()],[els.siteMeijiJinguK,meijiJinguK()],[els.siteSpringKoshienEarlyK,springKoshienEarlyK()],[els.siteSpringKoshienFinalK,springKoshienFinalK()],
      [els.siteSpringQualifierK,springQualifierK()],[els.siteSpringRegionalK,springRegionalK()],[els.siteSummerQualifierK,summerQualifierK()],[els.siteSummerMainEarlyK,summerMainEarlyK()],[els.siteSummerMainFinalK,summerMainFinalK()],[els.siteKokuspoK,kokuspoK()]
    ];
    pairs.forEach(([el,value])=>{if(el)el.value=value;});
    if(els.siteNewTeamRetention)els.siteNewTeamRetention.value=(newTeamRetentionRate()*100).toFixed(0);
    syncPublicSettingToggles();
    if(els.siteSettingsMessage&&!state.kSettingsAvailable)els.siteSettingsMessage.textContent='大会タグ設定テーブルがまだありません。upgrade-tournament-tags.sql を一度実行してください。';
  }
  async function handleSiteSettingsSave(e){
    e.preventDefault();if(!state.session?.user)return;
    if(!state.fullMatchesLoaded){const ok=await ensureFullMatches('レーティング再計算用の全試合');if(!ok)return;}
    const fields={
      autumn_qualifier:els.siteAutumnQualifierK,autumn_regional:els.siteAutumnRegionalK,meiji_jingu:els.siteMeijiJinguK,spring_koshien_early:els.siteSpringKoshienEarlyK,spring_koshien_final:els.siteSpringKoshienFinalK,
      spring_qualifier:els.siteSpringQualifierK,spring_regional:els.siteSpringRegionalK,summer_qualifier:els.siteSummerQualifierK,summer_main_early:els.siteSummerMainEarlyK,summer_main_final:els.siteSummerMainFinalK,kokuspo:els.siteKokuspoK
    };
    const values={};
    for(const [type,el] of Object.entries(fields)){
      const parsed=parseOptionalK(el?.value);
      if(parsed.error||parsed.value===null||parsed.value>200){
        el?.focus();
        return setMessage(els.siteSettingsMessage,'K値は0より大きく200以下の数値を入力してください（例：20、30、40、50）。','error');
      }
      values[type]=parsed.value;
    }
    const retentionPercent=Number(els.siteNewTeamRetention?.value);
    if(!Number.isFinite(retentionPercent)||retentionPercent<0||retentionPercent>100){
      els.siteNewTeamRetention?.focus();
      return setMessage(els.siteSettingsMessage,'新チーム移行時のレーティング継承率は0〜100%で入力してください。','error');
    }
    const now=new Date().toISOString();
    const rows=Object.entries(values).map(([type,k])=>({type,label:TOURNAMENT_TYPES[type].label,k,updated_at:now}));
    setMessage(els.siteSettingsMessage,'保存中…');
    const {data:siteData,error:siteError}=await state.client.from('site_settings').update({new_team_retention_rate:retentionPercent/100,updated_at:now}).eq('id',1).select().single();
    if(siteError)return setMessage(els.siteSettingsMessage,`継承率を保存できませんでした: ${siteError.message}。upgrade-rev31-new-team-retention.sql を実行してください。`,'error');
    const {data,error}=await state.client.from('tournament_k_settings').upsert(rows,{onConflict:'type'}).select('type,k');
    if(error)return setMessage(els.siteSettingsMessage,`K係数を保存できませんでした: ${error.message}。upgrade-tournament-tags.sql を実行済みか確認してください。`,'error');
    state.settings={...DEFAULT_SITE_SETTINGS,...state.settings,...siteData};
    const next={...state.kSettings};for(const row of (data||[]))next[row.type]=Number(row.k);
    state.kSettings=next;state.kSettingsAvailable=true;
    const r=buildRatings(state.matches);state.schoolMap=r.map;state.schools=r.schools;state.ranking=r.publicSchools;state.prefs=buildPrefStats(r.schools);markMatchDataChanged();
    renderStaticConfig();renderAll();await persistRatingCache({silent:true});setMessage(els.siteSettingsMessage,'K係数と新チーム継承率を保存しました。レーティングを再計算し、高速表示キャッシュも更新しました。','success');
  }

  async function handlePublicSettingChange(input){
    if(!state.session?.user||!input?.dataset?.setting)return;
    const key=input.dataset.setting,desired=Boolean(input.checked);
    input.disabled=true;
    const {data,error}=await state.client.from('site_settings').update({[key]:desired,updated_at:new Date().toISOString()}).eq('id',1).select().single();
    if(error){
      input.checked=!desired;
      input.disabled=false;
      alert(`公開設定を保存できませんでした: ${error.message}`);
      return;
    }
    state.settings={...DEFAULT_SITE_SETTINGS,...data};
    input.disabled=false;
    renderStaticConfig();
    applyPublicVisibility();
    renderSchoolProfile();
  }

  async function restoreSession(){state.authMode=detectAuthModeFromUrl();const ae=getAuthErrorFromUrl();if(ae)showSetupNotice(`<strong>認証リンクを処理できませんでした。</strong> ${escapeHtml(ae)}`);state.client.auth.onAuthStateChange((event,session)=>{state.session=session;if(event==='PASSWORD_RECOVERY')state.authMode='recovery';else if(event==='SIGNED_IN'&&detectAuthModeFromUrl()==='invite')state.authMode='invite';renderAuth();if(state.ready)renderAll();});const {data,error}=await state.client.auth.getSession();if(!error){state.session=data.session;renderAuth();if(state.ready)renderAll();}}
  // 管理画面の「高速表示キャッシュ」に、いまの集計の状態を表示する
  function renderCacheAdminStatus(){
    const status=els.ratingCacheAdminStatus,meta=state.cacheMeta;if(!status)return;
    if(!meta){status.textContent='高速表示キャッシュはまだ作成されていません。SQL実行後、「全試合から再計算して更新」を押してください。';return;}
    const built=meta.built_at?new Date(meta.built_at).toLocaleString('ja-JP'):'—';
    status.textContent=`現在のキャッシュ：${Number(meta.match_count||0).toLocaleString('ja-JP')}試合 / 更新 ${built}${cacheIsStale()?'（試合DBとの差分あり・更新推奨）':''}`;
  }
  function renderAuth(){const signed=Boolean(state.session?.user),needs=signed&&(state.authMode==='invite'||state.authMode==='recovery');syncOperatorVisibility(signed);els.loginPanel.classList.toggle('hidden',signed||needs);els.resetRequestPanel.classList.add('hidden');els.passwordSetupPanel.classList.toggle('hidden',!needs);els.adminPanel.classList.toggle('hidden',!signed||needs);if(needs){const inv=state.authMode==='invite';els.passwordSetupTitle.textContent=inv?'初回パスワードを設定':'新しいパスワードを設定';els.passwordSetupDescription.textContent=inv?'招待が確認されました。今後の管理者ログインに使うパスワードを設定してください。':'新しいパスワードを設定してください。';return;}if(signed){els.adminEmail.textContent=state.session.user.email||state.session.user.id;renderCacheAdminStatus();syncSiteSettingsForm();applyPublicVisibility();renderAdminMatches();loadProposals();loadEditHistory();loadSchoolAliases();loadTournamentAliases();}else{resetSchoolAliasEditor(false);resetTournamentAliasEditor(false);applyPublicVisibility();}}
  function setMessage(el,t,type=''){if(!el)return;el.textContent=t;el.className=`form-message${type?` ${type}`:''}`;}
  async function handleLogin(e){e.preventDefault();setMessage(els.loginMessage,'ログイン中…');const {error}=await state.client.auth.signInWithPassword({email:els.loginEmail.value.trim(),password:els.loginPassword.value});if(error)return setMessage(els.loginMessage,error.message,'error');state.authMode=null;clearAuthUrl();els.loginPassword.value='';setMessage(els.loginMessage,'');}
  function showResetRequest(){els.resetEmail.value=els.loginEmail.value.trim();els.loginPanel.classList.add('hidden');els.resetRequestPanel.classList.remove('hidden');}
  function backToLogin(){els.resetRequestPanel.classList.add('hidden');els.loginPanel.classList.remove('hidden');}
  async function handleResetRequest(e){e.preventDefault();setMessage(els.resetRequestMessage,'送信中…');const {error}=await state.client.auth.resetPasswordForEmail(els.resetEmail.value.trim(),{redirectTo:authRedirectUrl()});setMessage(els.resetRequestMessage,error?error.message:'再設定メールを送信しました。',error?'error':'success');}
  async function handlePasswordSetup(e){e.preventDefault();const p=els.newPassword.value,c=els.newPasswordConfirm.value;if(p.length<8)return setMessage(els.passwordSetupMessage,'パスワードは8文字以上にしてください。','error');if(p!==c)return setMessage(els.passwordSetupMessage,'確認用パスワードが一致しません。','error');const {error}=await state.client.auth.updateUser({password:p});if(error)return setMessage(els.passwordSetupMessage,error.message,'error');state.authMode=null;clearAuthUrl();renderAuth();}
  async function handleLogout(){const {error}=await state.client.auth.signOut();if(error)alert(error.message);state.authMode=null;}

  function duplicateSignature(match){
    const m=normalizeMatch(match),a=schoolKey(m.team_a,m.pref_a),b=schoolKey(m.team_b,m.pref_b);
    const left={key:a,score:Number(m.score_a)},right={key:b,score:Number(m.score_b)};const sides=a<=b?[left,right]:[right,left];
    return [String(m.date||''),sides[0].key,sides[0].score,sides[1].key,sides[1].score].join('|');
  }
  // 片方の学校だけで見た署名（日付・学校・自校得点・相手得点）。相手校の表記違いによる重複を見つけるのに使う
  function sideSignatures(match){
    const m=normalizeMatch(match);
    return [[schoolKey(m.team_a,m.pref_a),m.score_a,m.score_b],[schoolKey(m.team_b,m.pref_b),m.score_b,m.score_a]].map(([k,f,a])=>[String(m.date||''),k,Number(f),Number(a)].join('|'));
  }
  function findDuplicateGroups(matches=state.matches){
    const groups=new Map();for(const m of matches){const sig=duplicateSignature(m);if(!groups.has(sig))groups.set(sig,[]);groups.get(sig).push(m);}
    const exact=[...groups.values()].filter(g=>g.length>1);
    const inExact=new Set(exact.flat().map(m=>String(m.id)));
    // 同じ日に同じ学校が同じ得点で2試合ある＝相手校の表記違いの可能性
    const side=new Map();for(const m of matches){for(const sig of sideSignatures(m)){if(!side.has(sig))side.set(sig,[]);side.get(sig).push(m);}}
    const near=[],seen=new Set();
    for(const g of side.values()){
      const uniq=[...new Map(g.map(m=>[String(m.id),m])).values()];
      if(uniq.length<2||uniq.every(m=>inExact.has(String(m.id))))continue;
      const key=uniq.map(m=>String(m.id)).sort().join(',');if(seen.has(key))continue;seen.add(key);
      uniq.near=true;near.push(uniq);
    }
    return [...exact,...near].sort((a,b)=>String(b[0]?.date||'').localeCompare(String(a[0]?.date||'')));
  }
  function findDuplicateForPayload(payload,excludeId=''){
    const sig=duplicateSignature(payload),sides=new Set(sideSignatures(payload));
    const others=state.matches.filter(m=>String(m.id)!==String(excludeId||''));
    return others.find(m=>duplicateSignature(m)===sig)||others.find(m=>sideSignatures(m).some(x=>sides.has(x)))||null;
  }
  function duplicateQuality(m){return (m.source_url?8:0)+(m.stage?3:0)+(m.tournament_type?3:0)+(m.k!==null&&m.k!==''?2:0)+(m.tournament_original&&m.tournament_original!==canonicalTournament(m.tournament_original)?0:1);}
  function duplicateKeeper(group){return [...group].sort((a,b)=>duplicateQuality(b)-duplicateQuality(a)||String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.id).localeCompare(String(b.id)))[0];}
  function syncDuplicateSelectionState(){
    const boxes=[...(els.duplicateMergeList?.querySelectorAll('.js-merge-duplicate')||[])],checked=boxes.filter(b=>b.checked).length;
    if(els.duplicateSelectAll){els.duplicateSelectAll.disabled=!boxes.length;els.duplicateSelectAll.checked=Boolean(boxes.length)&&checked===boxes.length;els.duplicateSelectAll.indeterminate=checked>0&&checked<boxes.length;}
    if(els.duplicateMergeButton){els.duplicateMergeButton.disabled=checked===0;els.duplicateMergeButton.textContent=checked?`選択した${checked}組を一括統合`:'選択した重複を一括統合';}
  }
  function setAllDuplicateChecks(checked){els.duplicateMergeList?.querySelectorAll('.js-merge-duplicate').forEach(b=>{b.checked=checked;});syncDuplicateSelectionState();}
  function renderDuplicateMergeList(){
    if(!els.duplicateMergeList)return;
    if(!state.duplicateGroups.length){els.duplicateMergeList.innerHTML='<div class="empty">重複候補はありません。</div>';if(els.duplicateSelectAll){els.duplicateSelectAll.checked=false;els.duplicateSelectAll.indeterminate=false;els.duplicateSelectAll.disabled=true;}if(els.duplicateMergeButton)els.duplicateMergeButton.disabled=true;return;}
    els.duplicateMergeList.innerHTML=state.duplicateGroups.map((group,i)=>{const keep=duplicateKeeper(group);return `<label class="duplicate-group"><input class="js-merge-duplicate" type="checkbox" data-index="${i}"><span><strong>${escapeHtml(group[0].date)} ${escapeHtml(group[0].team_a_display||group[0].team_a)} ${group[0].score_a}-${group[0].score_b} ${escapeHtml(group[0].team_b_display||group[0].team_b)}</strong><small>${group.near?'相手校の表記違いの可能性 · ':''}${group.length}件重複 · 残す候補: ${escapeHtml(keep.tournament)}${keep.source_url?' · 出典あり':''}</small>${group.map(m=>`<code>${group.near?`${escapeHtml(m.team_a_display||m.team_a)} ${m.score_a}-${m.score_b} ${escapeHtml(m.team_b_display||m.team_b)} / `:''}${escapeHtml(m.tournament)} / ${escapeHtml(m.stage||'—')} / ${escapeHtml(String(m.id))}</code>`).join('')}</span></label>`;}).join('');
    syncDuplicateSelectionState();
  }
  function updateDuplicateStatus(){
    if(state.duplicateCacheDirty){state.duplicateGroups=findDuplicateGroups();state.duplicateCacheDirty=false;}const ids=new Set(state.duplicateGroups.flat().map(m=>String(m.id)));
    if(state.showDuplicatesOnly&&!ids.size)state.showDuplicatesOnly=false;
    if(els.duplicateStatus)els.duplicateStatus.textContent=state.duplicateGroups.length?`重複候補 ${state.duplicateGroups.length}組 / ${ids.size}件`:'重複候補なし';
    if(els.duplicateScanButton)els.duplicateScanButton.textContent=state.showDuplicatesOnly?'通常表示に戻す':'重複試合を検知';
    renderDuplicateMergeList();return ids;
  }
  function toggleDuplicateView(){state.showDuplicatesOnly=!state.showDuplicatesOnly;renderAdminMatches();}
  async function mergeCheckedDuplicates(){
    const checked=[...(els.duplicateMergeList?.querySelectorAll('.js-merge-duplicate:checked')||[])].map(x=>Number(x.dataset.index)).filter(Number.isInteger);
    if(!checked.length)return alert('統合する重複候補にチェックを入れてください。');
    if(!confirm(`${checked.length}組の重複を統合します。各組で情報が多い1件を残し、他を削除します。よろしいですか？`))return;
    els.duplicateMergeButton.disabled=true;els.duplicateMergeButton.textContent='統合中…';
    try{
      for(const idx of checked){const group=state.duplicateGroups[idx];if(!group?.length)continue;const keep=duplicateKeeper(group),others=group.filter(m=>String(m.id)!==String(keep.id));const merged={tournament:canonicalTournament(keep.tournament_original||keep.tournament),tournament_type:keep.tournament_type||others.find(x=>x.tournament_type)?.tournament_type||inferTournamentTypeLegacy(keep),stage:keep.stage||others.find(x=>x.stage)?.stage||null,k:keep.k??others.find(x=>x.k!==null&&x.k!=='')?.k??null,source_url:keep.source_url||others.find(x=>x.source_url)?.source_url||null};const up=await state.client.from('matches').update(merged).eq('id',keep.id);if(up.error)throw up.error;const ids=others.map(x=>x.id);if(ids.length){const del=await state.client.from('matches').delete().in('id',ids);if(del.error)throw del.error;}}
      await loadMatches();await loadEditHistory();
    }catch(e){alert(`重複統合に失敗しました: ${e.message||e}`);}finally{syncDuplicateSelectionState();}
  }

  function parseOptionalK(value){
    const raw=String(value??'').normalize('NFKC').replace(/,/g,'').trim();
    if(!raw)return {value:null,error:null};
    const n=Number(raw);
    if(!Number.isFinite(n)||n<=0)return {value:null,error:'K値は正の数で入力してください。空欄なら大会レベルから自動判定します。'};
    return {value:n,error:null};
  }
  function readMatchForm(){
    const parsedK=parseOptionalK(els.matchK.value),su=els.sourceUrl.value.trim();
    const formYear=String(els.matchDate.value||'').slice(0,4);return{date:els.matchDate.value,tournament:canonicalTournamentForYear(els.tournament.value,formYear),tournament_type:String(els.tournamentType?.value||'').trim(),stage:els.stage.value.trim()||null,team_a:els.teamA.value.trim(),pref_a:els.prefA.value.trim(),score_a:Number(els.scoreA.value),team_b:els.teamB.value.trim(),pref_b:els.prefB.value.trim(),score_b:Number(els.scoreB.value),k:parsedK.value,_kError:parsedK.error,source_url:su||null};
  }
  function validateMatchPayload(p){if(!p.date)return'試合日を入力してください。';if(!p.tournament)return'大会名を入力してください。';if(!TOURNAMENT_TYPES[p.tournament_type])return'大会区分（11種類のタグ）を選択してください。';if(!p.team_a||!p.team_b)return'両校の学校名を入力してください。';if(!p.pref_a||!p.pref_b)return'両校の都道府県を入力してください。';if(!Number.isInteger(p.score_a)||p.score_a<0||!Number.isInteger(p.score_b)||p.score_b<0)return'得点を確認してください。';if(p._kError)return p._kError;if(schoolKey(p.team_a,p.pref_a)===schoolKey(p.team_b,p.pref_b))return'同じチーム同士の試合は登録できません。';return null;}
  async function handleMatchSubmit(e){
    e.preventDefault();if(!state.session?.user)return setMessage(els.matchFormMessage,'管理者ログインが必要です。','error');
    if(!state.fullMatchesLoaded){setMessage(els.matchFormMessage,'試合データを読み込み中…');const ok=await ensureFullMatches('試合登録用の全試合');if(!ok)return setMessage(els.matchFormMessage,'試合データを読み込めませんでした。','error');}
    let p=readMatchForm(),ve=validateMatchPayload(p);if(ve)return setMessage(els.matchFormMessage,ve,'error');delete p._kError;
    const aliasCheck=applyKnownAliasesToPayload(p);
    if(aliasCheck.changes.length&&confirm(`学校名の別名辞書に一致しました。\n\n${aliasCheck.changes.join('\n')}\n\n統一名に変更して登録しますか？`))p=aliasCheck.payload;
    const id=els.editingMatchId.value,dup=findDuplicateForPayload(p,id);if(dup)return setMessage(els.matchFormMessage,`重複の可能性が高い試合が既に登録されています：${dup.date} ${dup.team_a_display||dup.team_a} ${dup.score_a}-${dup.score_b} ${dup.team_b_display||dup.team_b}（${dup.tournament}）`,'error');
    setMessage(els.matchFormMessage,id?'更新中…':'登録中…');const columns='id,date,tournament,tournament_type,stage,team_a,pref_a,score_a,team_b,pref_b,score_b,k,source_url,created_at';const q=id?state.client.from('matches').update(p).eq('id',id).select(columns).single():state.client.from('matches').insert(p).select(columns).single();const r=await q;if(r.error)return setMessage(els.matchFormMessage,r.error.message,'error');if(id){const at=state.matches.findIndex(m=>String(m.id)===String(id));if(at>=0)state.matches[at]=r.data;else state.matches.push(r.data);}else state.matches.push(r.data);rebuildFromLocalMatches(true);resetMatchForm();setMessage(els.matchFormMessage,id?'試合を更新しました。':'試合を登録しました。','success');renderAliasSuggestions();await persistRatingCache({silent:true});await loadEditHistory();
  }
  function resetMatchForm(){els.matchForm.reset();els.editingMatchId.value='';els.matchFormTitle.textContent='試合を登録';els.saveMatchButton.textContent='試合を登録';els.cancelEditButton.classList.add('hidden');els.matchDate.value=new Date().toISOString().slice(0,10);if(els.tournamentType)els.tournamentType.value='';}
  function startEdit(id){const m=state.matches.find(x=>x.id===id);if(!m)return;els.editingMatchId.value=m.id;els.matchDate.value=m.date||'';els.tournament.value=m.tournament_original||m.tournament||'';if(els.tournamentType)els.tournamentType.value=m.tournament_type||inferTournamentTypeLegacy(m)||'';els.stage.value=m.stage||'';els.teamA.value=m.team_a_display||m.team_a||'';els.prefA.value=m.pref_a||'';els.scoreA.value=m.score_a??'';els.teamB.value=m.team_b_display||m.team_b||'';els.prefB.value=m.pref_b||'';els.scoreB.value=m.score_b??'';els.matchK.value=m.k??'';els.sourceUrl.value=m.source_url||'';els.matchFormTitle.textContent='試合を編集';els.saveMatchButton.textContent='変更を保存';els.cancelEditButton.classList.remove('hidden');document.querySelector('#admin').scrollIntoView({behavior:'smooth'});}
  async function deleteMatch(id){const m=state.matches.find(x=>String(x.id)===String(id));if(!m||!confirm(`${m.date} ${m.team_a} ${m.score_a}-${m.score_b} ${m.team_b}\nこの試合を削除しますか？`))return;const {error}=await state.client.from('matches').delete().eq('id',id);if(error)return alert(error.message);state.matches=state.matches.filter(x=>String(x.id)!==String(id));rebuildFromLocalMatches(true);await persistRatingCache({silent:true});await loadEditHistory();}
  function normalizeSearchText(v){return RC.normalizeSearchText(v);}
  function matchesNewestFirst(){if(!state.matchSortCache)state.matchSortCache=[...state.matches].sort(compareMatches).reverse();return state.matchSortCache;}
  function renderAdminMatches(){
    if(!els.adminMatchesBody||!state.session?.user){if(els.adminMatchesBody)els.adminMatchesBody.innerHTML='';if(els.adminMatchSearchStatus)els.adminMatchSearchStatus.textContent='';return;}
    if(!state.fullMatchesLoaded){
      els.adminMatchesBody.innerHTML='<tr><td colspan="4" class="empty">試合一覧は必要な時だけ読み込みます。<br><button id="adminLoadMatches" class="btn secondary small" type="button">試合データを読み込む</button></td></tr>';
      if(els.adminMatchSearchStatus)els.adminMatchSearchStatus.textContent='試合一覧を操作する時だけ全試合を読み込みます。';
      els.adminMatchesBody.querySelector('#adminLoadMatches')?.addEventListener('click',async e=>{e.currentTarget.disabled=true;const ok=await ensureFullMatches('管理画面の試合一覧用の全試合');if(ok)renderAdminMatches();});
      return;
    }
    const keyword=normalizeSearchText(els.adminMatchKeyword?.value);
    const date=String(els.adminMatchDate?.value||'').trim();
    const tournament=normalizeSearchText(els.adminMatchTournament?.value);
    const school=normalizeSearchText(els.adminMatchSchool?.value);
    const duplicateIds=updateDuplicateStatus();
    const active=Boolean(keyword||date||tournament||school||state.showDuplicatesOnly);
    let rows=matchesNewestFirst();
    if(state.showDuplicatesOnly)rows=rows.filter(m=>duplicateIds.has(String(m.id)));
    if(active){
      rows=rows.filter(m=>{
        const teamA=normalizeSearchText(m.team_a_display||m.team_a), teamB=normalizeSearchText(m.team_b_display||m.team_b);
        const prefA=normalizeSearchText(m.pref_a), prefB=normalizeSearchText(m.pref_b);
        const tour=normalizeSearchText(m.tournament), stage=normalizeSearchText(m.stage);
        const haystack=normalizeSearchText([m.date,m.tournament,m.stage,m.team_a_display||m.team_a,m.pref_a,m.score_a,m.team_b_display||m.team_b,m.pref_b,m.score_b,m.source_url].join(' '));
        return (!date||m.date===date)
          &&(!tournament||tour.includes(tournament)||stage.includes(tournament))
          &&(!school||teamA.includes(school)||teamB.includes(school)||prefA.includes(school)||prefB.includes(school))
          &&(!keyword||haystack.includes(keyword));
      });
    }
    const total=rows.length, limit=active?200:100, shown=rows.slice(0,limit);
    if(els.adminMatchSearchStatus)els.adminMatchSearchStatus.textContent=state.showDuplicatesOnly?`重複候補 ${total.toLocaleString('ja-JP')}件を表示中`:active?`該当 ${total.toLocaleString('ja-JP')}試合${total>limit?`（先頭${limit}件を表示）`:''}`:`最新${Math.min(total,limit).toLocaleString('ja-JP')}試合を表示`;
    els.adminMatchesBody.innerHTML=shown.length?shown.map(m=>`<tr><td>${escapeHtml(m.date)}${duplicateIds.has(String(m.id))?' <span class="duplicate-badge">重複候補</span>':''}</td><td>${escapeHtml(m.tournament)}<br><span class="tournament-type-badge">${escapeHtml(tournamentTypeLabel(m.tournament_type||inferTournamentTypeLegacy(m)))}</span>${m.stage?`<br><span class="muted">${escapeHtml(m.stage)}</span>`:''}</td><td>${escapeHtml(m.team_a_display||m.team_a)} ${m.score_a} - ${m.score_b} ${escapeHtml(m.team_b_display||m.team_b)}</td><td><div class="action-buttons"><button class="btn secondary small js-edit" data-id="${escapeHtml(m.id)}" type="button">編集</button><button class="btn danger small js-delete" data-id="${escapeHtml(m.id)}" type="button">削除</button></div></td></tr>`).join(''):'<tr><td colspan="4" class="empty">該当する試合がありません。</td></tr>';
    els.adminMatchesBody.querySelectorAll('.js-edit').forEach(b=>b.onclick=()=>startEdit(b.dataset.id));
    els.adminMatchesBody.querySelectorAll('.js-delete').forEach(b=>b.onclick=()=>deleteMatch(b.dataset.id));
  }
  function clearAdminMatchSearch(){
    [els.adminMatchKeyword,els.adminMatchTournament,els.adminMatchSchool].forEach(x=>{if(x)x.value='';});
    if(els.adminMatchDate)els.adminMatchDate.value='';state.showDuplicatesOnly=false;
    renderAdminMatches();
  }

  async function normalizeTournamentNames(){
    if(!state.session?.user)return;const changes=state.matches.map(m=>({id:m.id,from:m.tournament_original||m.tournament,to:canonicalTournament(m.tournament_original||m.tournament)})).filter(x=>x.from&&x.to&&x.from!==x.to);
    if(!changes.length){if(els.normalizeTournamentStatus)els.normalizeTournamentStatus.textContent='表記揺れは見つかりませんでした。';return;}
    if(!confirm(`${changes.length}試合の大会名を標準表記へ変更します。編集履歴に記録されます。よろしいですか？`))return;
    els.normalizeTournamentButton.disabled=true;if(els.normalizeTournamentStatus)els.normalizeTournamentStatus.textContent='修正中…';
    try{for(const c of changes){const {error}=await state.client.from('matches').update({tournament:c.to}).eq('id',c.id);if(error)throw error;}if(els.normalizeTournamentStatus)els.normalizeTournamentStatus.textContent=`${changes.length}試合を標準表記へ修正しました。`;await loadMatches();await loadEditHistory();}catch(e){if(els.normalizeTournamentStatus)els.normalizeTournamentStatus.textContent=`失敗: ${e.message||e}`;}finally{els.normalizeTournamentButton.disabled=false;}
  }
  function rawPrefVariants(pref){const p=canonicalPref(pref);if(p==='東京')return ['東京','東東京','西東京'];if(p==='北海道')return ['北海道','北北海道','南北海道'];return [p];}
  function aliasPrefKey(pref){return canonicalPref(String(pref??'').trim());}
  function aliasNameKey(name){return normalizeSearchText(name);}
  function schoolAliasLookupKey(pref,name){return `${aliasPrefKey(pref)}||${aliasNameKey(name)}`;}
  const schoolTargetFromMaster=RC.schoolTargetFromMaster;
  function rebuildSchoolAliasMap(){
    // 学校名の読み替え表（計算に使う）は rating-core.js で作る。build-static.mjs も同じ表で計算する
    state.schoolNameMap=RC.buildSchoolNameMap(state.schoolMasters,state.schoolAliases);
    if(state.schoolMasters.length)RC.setSearchAliases(RC.buildSearchAliases(state.schoolMasters,state.schoolAliases));
    state.schoolAliasMap=new Map();state.schoolMasterById=new Map();
    for(const master of state.schoolMasters)state.schoolMasterById.set(String(master.id),master);
    // 管理画面用：別名ごとの統一名と、統一名と異なる別名の一覧
    for(const a of state.schoolAliases){
      const master=state.schoolMasterById.get(String(a.school_id||''));
      const target=schoolTargetFromMaster(master)||{master_id:null,prefecture:aliasPrefKey(a.prefecture),primary_name:String(a.canonical_name||'').trim(),display_name:String(a.canonical_name||'').trim()};
      const alias=String(a.alias_name||a.name||'').trim();if(!alias)continue;
      a.alias_name=alias;a.canonical_name=target.display_name;
      const key=schoolAliasLookupKey(a.prefecture,alias);if(!key||key.endsWith('||'))continue;
      if(aliasNameKey(alias)!==aliasNameKey(target.display_name))state.schoolAliasMap.set(key,a);
    }
  }
  function resolveTeamIdentity(name,pref){return RC.resolveTeamIdentity(state.schoolNameMap,name,pref);}
  function findKnownAlias(name,pref){const key=schoolAliasLookupKey(pref,name);if(!key||key.endsWith('||'))return null;return state.schoolAliasMap.get(key)||null;}
  // Supabaseは1回に最大1000行までしか返さないため、辞書は分割して全件取得する
  async function fetchAllRows(table,columns,orderColumns){
    const all=[];
    for(let from=0;;from+=PAGE_SIZE){
      let q=state.client.from(table).select(columns);
      for(const c of orderColumns)q=q.order(c,{ascending:true});
      const r=await q.range(from,from+PAGE_SIZE-1);
      if(r.error)return {data:null,error:r.error};
      if(!Array.isArray(r.data))return {data:null,error:new Error(`${table} を最後まで受信できませんでした。`)}; // 受信が途中で切れると、行が無いまま成功になることがある
      all.push(...r.data);
      if(r.data.length<PAGE_SIZE)break;
    }
    return {data:all,error:null};
  }
  // 表そのものが無いときのエラー（通信の失敗などの一時的なエラーと区別する）
  function isMissingTableError(e){return /^(PGRST205|42P01)$/.test(String(e?.code||''));}
  // 学校名の辞書を読み込む。読み込めたら true を返す（読み込めないときと、表が無くて旧辞書を表示しているだけのときは false）
  async function loadSchoolAliases(){
    if(!state.client)return false;
    const masterRes=await fetchAllRows('school_name_master','id,prefecture,official_name,display_name,created_at,updated_at',['prefecture','display_name','id']);
    const variantRes=await fetchAllRows('school_name_variants','id,school_id,prefecture,name,created_at,updated_at',['prefecture','id']);
    // 読み込めなかったときは、空の辞書や旧辞書に切り替えず、読み込み済みの辞書を残す（同じ学校が別の学校に分かれた計算結果を保存しないため）
    // 旧辞書（school_aliases）を表示するのは、まだ辞書を読み込んでいなくて、表そのものが無いときだけ
    const errors=[masterRes.error,variantRes.error].filter(Boolean),loaded=state.schoolMasterAvailable&&state.schoolVariantAvailable&&state.schoolMasters.length>0;
    if(errors.length&&(loaded||!errors.every(isMissingTableError))){
      console.warn('学校名の辞書を読み込めませんでした。',errors[0]);
      if(!loaded){state.aliasesAvailable=false;renderAliasList();}
      if(els.aliasMessage)els.aliasMessage.textContent='学校名辞書を読み込めませんでした。時間をおいて、もう一度お試しください。';
      return false;
    }
    state.schoolMasterAvailable=!masterRes.error;state.schoolVariantAvailable=!variantRes.error;
    if(state.schoolMasterAvailable&&state.schoolVariantAvailable){
      state.schoolMasters=masterRes.data||[];
      state.schoolAliases=(variantRes.data||[]).map(v=>({...v,alias_name:String(v.name||'').trim(),canonical_name:''}));
      state.aliasesAvailable=true;
    }else{
      const legacy=await state.client.from('school_aliases').select('id,prefecture,alias_name,canonical_name,school_id,created_at,updated_at').order('prefecture',{ascending:true}).order('alias_name',{ascending:true});
      state.aliasesAvailable=!legacy.error;state.schoolAliases=legacy.error?[]:(legacy.data||[]);state.schoolMasters=[];
      if(!legacy.error){
        const grouped=new Map();
        for(const a of state.schoolAliases){const k=`${aliasPrefKey(a.prefecture)}||${String(a.canonical_name||'').trim()}`;if(!grouped.has(k))grouped.set(k,{id:k,prefecture:aliasPrefKey(a.prefecture),official_name:a.canonical_name,display_name:a.canonical_name});}
        state.schoolMasters=[...grouped.values()];
      }
    }
    rebuildSchoolAliasMap();renderAliasPrefFilter();renderAliasList();
    if(els.aliasMessage){
      if(state.schoolMasterAvailable&&state.schoolVariantAvailable)els.aliasMessage.textContent='';
      else if(state.aliasesAvailable)els.aliasMessage.textContent='旧辞書を互換表示しています。school_name_master / school_name_variants を有効にすると無制限の名称編集が使えます。';
      else els.aliasMessage.textContent='学校名辞書を読み込めません。upgrade-rev27.sql の実行状況を確認してください。';
    }
    if(state.ready&&state.fullMatchesLoaded)rebuildFromLocalMatches(true);
    return state.schoolMasterAvailable&&state.schoolVariantAvailable;
  }
  function schoolAliasGroupKey(master){return String(master?.id??'');}
  function namesForSchoolMaster(master){
    if(!master)return [];
    let rows=[];
    if(state.schoolMasterAvailable&&state.schoolVariantAvailable)rows=state.schoolAliases.filter(a=>String(a.school_id||'')===String(master.id));
    else rows=state.schoolAliases.filter(a=>aliasPrefKey(a.prefecture)===aliasPrefKey(master.prefecture)&&aliasNameKey(a.canonical_name)===aliasNameKey(master.display_name));
    const seen=new Set(),out=[];
    for(const row of rows){const n=String(row.alias_name||row.name||'').trim(),k=aliasNameKey(n);if(!n||!k||seen.has(k)||k===aliasNameKey(master.display_name))continue;seen.add(k);out.push(n);}
    return out;
  }
  function schoolAliasGroups(){
    return state.schoolMasters.map(master=>({key:schoolAliasGroupKey(master),masterId:String(master.id),master,prefecture:aliasPrefKey(master.prefecture),canonical_name:String(master.display_name||master.official_name||'').trim(),rows:state.schoolAliases.filter(a=>String(a.school_id||'')===String(master.id)),aliases:namesForSchoolMaster(master)})).sort((a,b)=>comparePrefectureOrder(a.prefecture,b.prefecture)||a.canonical_name.localeCompare(b.canonical_name,'ja'));
  }
  function schoolAliasGroupByKey(key){return schoolAliasGroups().find(g=>String(g.key)===String(key))||null;}
  // 試合データに出てくる学校名ごとの試合ID（「都道府県||学校名」→ 試合ID）。辞書の全校の件数を、試合データを1回読むだけで数えるために使う
  function matchIdsByTeamName(){
    const index=new Map();
    for(const m of state.matches)for(const [team,pref] of [[m.team_a,m.pref_a],[m.team_b,m.pref_b]]){
      const key=`${canonicalPref(pref)}||${String(team||'').trim()}`,ids=index.get(key);
      if(ids)ids.push(String(m.id));else index.set(key,[String(m.id)]);
    }
    return index;
  }
  function schoolAliasGroupStats(group,index=matchIdsByTeamName()){
    const perName=new Map(),matchIds=new Set();let appearances=0;
    for(const name of new Set(group.aliases.map(x=>String(x||'').trim()).filter(Boolean))){
      const ids=index.get(`${group.prefecture}||${name}`)||[];
      perName.set(name,ids.length);appearances+=ids.length;for(const id of ids)matchIds.add(id);
    }
    return {matches:matchIds.size,appearances,perName};
  }
  function renderAliasPrefFilter(){
    if(!els.aliasListPrefFilter)return;const previous=els.aliasListPrefFilter.value,prefs=[...new Set(schoolAliasGroups().map(g=>g.prefecture).filter(Boolean))].sort(comparePrefectureOrder);els.aliasListPrefFilter.innerHTML='<option value="">すべて</option>'+prefs.map(p=>`<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');if(prefs.includes(previous))els.aliasListPrefFilter.value=previous;
  }
  function renderAliasList(){
    if(!els.aliasList)return;if(!state.aliasesAvailable){els.aliasList.innerHTML='<div class="empty">学校名辞書を読み込めません。</div>';return;}
    const pref=els.aliasListPrefFilter?.value||'',groups=schoolAliasGroups().filter(g=>!pref||g.prefecture===pref);
    if(!groups.length){els.aliasList.innerHTML=`<div class="empty">${pref?'この都道府県の名称辞書はありません。':'登録済み名称辞書はありません。'}</div>`;return;}
    const index=matchIdsByTeamName();
    els.aliasList.innerHTML=groups.map(g=>{const stats=schoolAliasGroupStats(g,index),counts=g.aliases.map(n=>`${escapeHtml(n)} ${Number(stats.perName.get(n)||0).toLocaleString('ja-JP')}箇所`).join(' / '),status=g.aliases.length?(stats.appearances?`候補 ${stats.matches.toLocaleString('ja-JP')}試合・${stats.appearances.toLocaleString('ja-JP')}箇所（${counts}）`:'候補 0件（現在の試合データに未統合の一致なし）'):'別名はまだ登録されていません。';return `<div class="school-alias-item"><div class="school-alias-item-main"><strong>${escapeHtml(g.prefecture)}：${g.aliases.length?g.aliases.map(escapeHtml).join(' / '):'（名称なし）'} <span class="school-alias-arrow">→</span> ${escapeHtml(g.canonical_name)}</strong><small>${status}</small></div><div class="dictionary-row-actions"><button class="btn secondary small js-alias-edit" type="button" data-key="${escapeHtml(g.key)}">編集</button><button class="btn primary small js-alias-integrate" type="button" data-key="${escapeHtml(g.key)}" ${stats.appearances?'':'disabled'}>DB統合</button><button class="btn danger small js-alias-delete" type="button" data-key="${escapeHtml(g.key)}">削除</button></div></div>`;}).join('');
    els.aliasList.querySelectorAll('.js-alias-edit').forEach(b=>b.onclick=()=>beginEditSchoolAlias(b.dataset.key));els.aliasList.querySelectorAll('.js-alias-integrate').forEach(b=>b.onclick=()=>integrateSchoolAlias(b.dataset.key));els.aliasList.querySelectorAll('.js-alias-delete').forEach(b=>b.onclick=()=>deleteSchoolAlias(b.dataset.key));
  }
  function renderAliasSuggestions(){renderAliasList();}
  function renderSchoolAliasNameInputs(names=['','','']){
    if(!els.aliasNamesContainer)return;const values=(names&&names.length?names:['','','']).map(x=>String(x||''));while(values.length<3)values.push('');
    els.aliasNamesContainer.innerHTML=values.map((value,i)=>`<div class="alias-name-row"><label><span>名称${i+1}</span><input class="alias-name-input" type="text" value="${escapeHtml(value)}" placeholder="${i===0?'例：専修大松戸':'任意'}" autocomplete="off" /></label><button class="btn secondary small alias-name-remove ${values.length<=1?'hidden':''}" type="button" aria-label="名称${i+1}を削除">削除</button></div>`).join('');
  }
  function resetSchoolAliasEditor(clear=true){state.editingSchoolAliasId=null;if(clear){if(els.aliasPref)els.aliasPref.value='';if(els.aliasCanonical)els.aliasCanonical.value='';}renderSchoolAliasNameInputs(['','','']);if(els.aliasAddButton)els.aliasAddButton.textContent='名称辞書に登録';els.aliasCancelEditButton?.classList.add('hidden');}
  function beginEditSchoolAlias(key){const g=schoolAliasGroupByKey(key);if(!g)return;state.editingSchoolAliasId=g.key;if(els.aliasPref)els.aliasPref.value=g.prefecture||'';if(els.aliasCanonical)els.aliasCanonical.value=g.canonical_name||'';renderSchoolAliasNameInputs(g.aliases.length?g.aliases:['']);if(els.aliasAddButton)els.aliasAddButton.textContent='変更を保存';els.aliasCancelEditButton?.classList.remove('hidden');els.aliasPref?.focus();setMessage(els.aliasMessage,`${g.aliases.length}件の登録済み名称をすべて読み込みました。`,'success');}
  function schoolAliasEditorNames(){const seen=new Set(),out=[];for(const input of els.aliasNamesContainer?.querySelectorAll('.alias-name-input')||[]){const n=String(input.value||'').trim(),k=aliasNameKey(n);if(!n||!k||seen.has(k))continue;seen.add(k);out.push(n);}return out;}
  // 学校名の辞書を変えると、全試合で計算し直して公開用に保存する。全試合をまだ読み込んでいなければ先に読み込み、読み込めなければ辞書も変えない
  async function ensureMatchesForSchoolAliases(){
    if(state.fullMatchesLoaded)return true;
    setMessage(els.aliasMessage,'試合データを読み込み中…');if(els.aliasAddButton)els.aliasAddButton.disabled=true;
    const ok=await ensureFullMatches('学校名辞書の反映に使う全試合');
    if(!ok)await state.dictionaryPromise;// 並行して読み込んでいる辞書が後から読み終わると、下のメッセージが消えてしまうため
    if(els.aliasAddButton)els.aliasAddButton.disabled=false;
    setMessage(els.aliasMessage,ok?'':'試合データや辞書を読み込めなかったため、学校名辞書は変更していません。時間をおいて、もう一度お試しください。',ok?'':'error');
    return ok;
  }
  async function addSchoolAlias(){
    if(!state.session?.user||!state.schoolMasterAvailable||!state.schoolVariantAvailable)return setMessage(els.aliasMessage,'school_name_master / school_name_variants が必要です。','error');
    if(!await ensureMatchesForSchoolAliases())return;
    const prefecture=aliasPrefKey(els.aliasPref?.value),names=schoolAliasEditorNames(),canonical_name=String(els.aliasCanonical?.value||'').trim();if(!prefecture||!names.length||!canonical_name)return setMessage(els.aliasMessage,'都道府県・名称1以上・統一名を入力してください。','error');if(names.some(n=>aliasNameKey(n)===aliasNameKey(canonical_name)))return setMessage(els.aliasMessage,'名称には統一名と同じ文字列を入れないでください。','error');
    const oldGroup=state.editingSchoolAliasId?schoolAliasGroupByKey(state.editingSchoolAliasId):null,oldMasterId=oldGroup?.masterId||null;
    for(const name of names){const conflict=state.schoolAliases.find(a=>aliasPrefKey(a.prefecture)===prefecture&&aliasNameKey(a.alias_name)===aliasNameKey(name)&&String(a.school_id||'')!==String(oldMasterId||''));if(conflict){const other=state.schoolMasterById.get(String(conflict.school_id||''));return setMessage(els.aliasMessage,`${prefecture}の「${name}」はすでに「${other?.display_name||'別の学校'}」に登録されています。`,'error');}}
    const displayConflict=state.schoolMasters.find(m=>aliasPrefKey(m.prefecture)===prefecture&&aliasNameKey(m.display_name)===aliasNameKey(canonical_name)&&String(m.id)!==String(oldMasterId||''));if(displayConflict)return setMessage(els.aliasMessage,`${prefecture}の統一名「${canonical_name}」は別の学校で使用されています。`,'error');
    setMessage(els.aliasMessage,oldGroup?'更新中…':'登録中…');let master;
    if(oldGroup){const r=await state.client.from('school_name_master').update({prefecture,official_name:canonical_name,display_name:canonical_name,updated_at:new Date().toISOString()}).eq('id',oldGroup.masterId).select('id,prefecture,official_name,display_name').single();if(r.error)return setMessage(els.aliasMessage,`統一名を更新できませんでした: ${r.error.message}`,'error');master=r.data;}else{const r=await state.client.from('school_name_master').insert({prefecture,official_name:canonical_name,display_name:canonical_name,updated_at:new Date().toISOString()}).select('id,prefecture,official_name,display_name').single();if(r.error)return setMessage(els.aliasMessage,`名称グループを作成できませんでした: ${r.error.message}`,'error');master=r.data;}
    const keep=new Set();for(const name of names){const r=await state.client.from('school_name_variants').upsert({school_id:master.id,prefecture,name,updated_at:new Date().toISOString()},{onConflict:'prefecture,name'});if(r.error)return setMessage(els.aliasMessage,`「${name}」を保存できませんでした: ${r.error.message}`,'error');keep.add(aliasNameKey(name));}
    if(oldGroup){const obsolete=oldGroup.rows.filter(r=>!keep.has(aliasNameKey(r.alias_name))).map(r=>r.id);if(obsolete.length){const d=await state.client.from('school_name_variants').delete().in('id',obsolete);if(d.error)return setMessage(els.aliasMessage,`削除した名称の反映に失敗しました: ${d.error.message}`,'error');}}
    resetSchoolAliasEditor(true);
    if(!await loadSchoolAliases())return setMessage(els.aliasMessage,'学校名辞書は保存しましたが、読み直せなかったため、レーティングにはまだ反映していません。「全試合から再計算して更新」を押してください。','error');
    rebuildFromLocalMatches(true);await persistRatingCache({silent:true});setMessage(els.aliasMessage,oldGroup?'学校名辞書を更新しました。登録済み名称はすべて保持・反映されています。':'学校名辞書に登録しました。','success');
  }
  async function integrateSchoolAlias(key){const g=schoolAliasGroupByKey(key);if(!g)return;const stats=schoolAliasGroupStats(g);if(!stats.appearances)return setMessage(els.aliasMessage,'現在の試合データに未統合の候補はありません。');if(!confirm(`${g.prefecture}の ${g.aliases.join(' / ')} を「${g.canonical_name}」へDB統合します。\n対象：${stats.matches}試合・${stats.appearances}箇所\nRatingは統合後に再計算します。よろしいですか？`))return;setMessage(els.aliasMessage,'DB統合中…');const prefVariants=rawPrefVariants(g.prefecture),names=g.aliases;const a=await state.client.from('matches').update({team_a:g.canonical_name}).in('pref_a',prefVariants).in('team_a',names);if(a.error)return setMessage(els.aliasMessage,`統合に失敗しました: ${a.error.message}`,'error');const b=await state.client.from('matches').update({team_b:g.canonical_name}).in('pref_b',prefVariants).in('team_b',names);if(b.error)return setMessage(els.aliasMessage,`統合に失敗しました: ${b.error.message}`,'error');await loadMatches();await loadEditHistory();await loadSchoolAliases();setMessage(els.aliasMessage,`${stats.matches.toLocaleString('ja-JP')}試合・${stats.appearances.toLocaleString('ja-JP')}箇所を「${g.canonical_name}」へ統合しました。`,'success');}
  async function deleteSchoolAlias(key){const g=schoolAliasGroupByKey(key);if(!g)return;if(!confirm(`${g.prefecture}：${g.aliases.join(' / ')} → ${g.canonical_name}\nこの名称グループを削除しますか？\n試合データ自体は削除されません。`))return;if(!await ensureMatchesForSchoolAliases())return;if(g.masterId&&!String(g.masterId).includes('||')){await state.client.from('school_aliases').delete().eq('school_id',g.masterId);const d=await state.client.from('school_name_master').delete().eq('id',g.masterId);if(d.error)return alert(d.error.message);}else{const ids=g.rows.map(r=>r.id);const d=await state.client.from('school_aliases').delete().in('id',ids);if(d.error)return alert(d.error.message);}if(String(state.editingSchoolAliasId)===String(key))resetSchoolAliasEditor(true);if(!await loadSchoolAliases())return setMessage(els.aliasMessage,'名称グループは削除しましたが、学校名辞書を読み直せなかったため、レーティングにはまだ反映していません。「全試合から再計算して更新」を押してください。','error');rebuildFromLocalMatches(true);await persistRatingCache({silent:true});}
  function applyKnownAliasesToPayload(payload){const p={...payload},changes=[];for(const side of ['a','b']){const teamField=`team_${side}`,prefField=`pref_${side}`,resolved=resolveTeamIdentity(p[teamField],p[prefField]);if(!resolved.matched||resolved.name===p[teamField])continue;const raw=p[teamField];changes.push(`${aliasPrefKey(p[prefField])}：${raw} → ${resolved.name}`);p[teamField]=resolved.name;}return {payload:p,changes};}

  function tournamentAliasNames(row){return [1,2,3,4,5,6].map(i=>String(row?.[`name_${i}`]||'').trim()).filter(Boolean);}
  function resetTournamentAliasEditor(clear=true){
    state.editingTournamentAliasId=null;
    if(clear){[els.tournamentAliasYear,els.tournamentAliasName1,els.tournamentAliasName2,els.tournamentAliasName3,els.tournamentAliasName4,els.tournamentAliasName5,els.tournamentAliasName6,els.tournamentAliasCanonical].forEach(x=>{if(x)x.value='';});}
    if(els.tournamentAliasSaveButton)els.tournamentAliasSaveButton.textContent='大会名辞書に登録';
    els.tournamentAliasCancelEditButton?.classList.add('hidden');
  }
  // 大会名の辞書を読み込む。読み込めなかったら false を返す（読み込み済みの辞書は残す）
  async function loadTournamentAliases(){
    if(!state.client||!state.session?.user||!els.tournamentAliasList)return;
    const {data,error}=await state.client.from('tournament_aliases').select('id,year,name_1,name_2,name_3,name_4,name_5,name_6,canonical_name,created_at,updated_at').order('year',{ascending:false}).order('canonical_name',{ascending:true});
    if(error&&(state.tournamentAliases.length||!isMissingTableError(error))){console.warn('大会名の辞書を読み込めませんでした。',error);if(els.tournamentAliasMessage)els.tournamentAliasMessage.textContent='大会名辞書を読み込めませんでした。時間をおいて、もう一度お試しください。';return false;}
    if(error){state.tournamentAliases=[];state.tournamentAliasMap=new Map();state.tournamentAliasesAvailable=false;renderTournamentAliasYearFilter();renderTournamentAliasList();if(els.tournamentAliasMessage)els.tournamentAliasMessage.textContent='大会名辞書テーブルがありません。upgrade-tournament-aliases.sql を一度実行してください。';return false;}
    state.tournamentAliases=data||[];state.tournamentAliasesAvailable=true;rebuildTournamentAliasMap();renderTournamentAliasYearFilter();renderTournamentAliasList();if(els.tournamentAliasMessage)els.tournamentAliasMessage.textContent='';
  }
  function renderTournamentAliasYearFilter(){
    if(!els.tournamentAliasYearFilter)return;const old=els.tournamentAliasYearFilter.value,years=[...new Set(state.tournamentAliases.map(r=>String(r.year)).filter(Boolean))].sort((a,b)=>Number(b)-Number(a));els.tournamentAliasYearFilter.innerHTML='<option value="">すべて</option>'+years.map(y=>`<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join('');if(years.includes(old))els.tournamentAliasYearFilter.value=old;
  }
  function tournamentAliasStats(row){
    const allNames=tournamentAliasNames(row),names=allNames.filter(n=>n!==String(row.canonical_name||'').trim()),perName=new Map(allNames.map(n=>[n,0]));
    const start=`${row.year}-01-01`,end=`${Number(row.year)+1}-01-01`;let candidateMatches=0,canonicalMatches=0;
    for(const m of state.matches){const date=String(m.date||'');if(date<start||date>=end)continue;const t=String(m.tournament||m.tournament_original||'').trim();if(t===String(row.canonical_name||'').trim())canonicalMatches++;if(names.includes(t)){candidateMatches++;perName.set(t,(perName.get(t)||0)+1);}else if(perName.has(t)){perName.set(t,(perName.get(t)||0)+1);}}
    return {candidateMatches,canonicalMatches,perName,names};
  }
  function renderTournamentAliasList(){
    if(!els.tournamentAliasList)return;if(!state.tournamentAliasesAvailable){els.tournamentAliasList.innerHTML='<div class="empty">upgrade-tournament-aliases.sql の実行後に利用できます。</div>';return;}
    const year=els.tournamentAliasYearFilter?.value||'',rows=state.tournamentAliases.filter(r=>!year||String(r.year)===year);
    if(!rows.length){els.tournamentAliasList.innerHTML='<div class="empty">登録済み大会名はありません。</div>';return;}
    els.tournamentAliasList.innerHTML=rows.map(r=>{const names=tournamentAliasNames(r),stats=tournamentAliasStats(r),detail=names.map((n,i)=>`大会名${i+1}「${escapeHtml(n)}」 ${Number(stats.perName.get(n)||0).toLocaleString('ja-JP')}試合`).join(' / ');return `<div class="school-alias-item tournament-alias-item"><div class="school-alias-item-main"><strong>${escapeHtml(r.year)}年度：${escapeHtml(names.join(' / ')||'—')} <span class="school-alias-arrow">→</span> ${escapeHtml(r.canonical_name)}</strong><small><b>候補 ${stats.candidateMatches.toLocaleString('ja-JP')}試合</b> ／ 統一済み ${stats.canonicalMatches.toLocaleString('ja-JP')}試合</small><small class="dictionary-match-breakdown">${detail||'登録名称なし'}</small></div><div class="dictionary-row-actions"><button class="btn secondary small js-tournament-alias-edit" type="button" data-id="${escapeHtml(r.id)}">編集</button><button class="btn primary small js-tournament-alias-integrate" type="button" data-id="${escapeHtml(r.id)}" ${stats.candidateMatches?'':'disabled'}>DB統合</button><button class="btn danger small js-tournament-alias-delete" type="button" data-id="${escapeHtml(r.id)}">削除</button></div></div>`;}).join('');
    els.tournamentAliasList.querySelectorAll('.js-tournament-alias-edit').forEach(b=>b.onclick=()=>beginEditTournamentAlias(b.dataset.id));
    els.tournamentAliasList.querySelectorAll('.js-tournament-alias-integrate').forEach(b=>b.onclick=()=>integrateTournamentAlias(b.dataset.id));
    els.tournamentAliasList.querySelectorAll('.js-tournament-alias-delete').forEach(b=>b.onclick=()=>deleteTournamentAlias(b.dataset.id));
  }
  function beginEditTournamentAlias(id){
    const r=state.tournamentAliases.find(x=>String(x.id)===String(id));if(!r)return;state.editingTournamentAliasId=String(r.id);if(els.tournamentAliasYear)els.tournamentAliasYear.value=r.year||'';for(let i=1;i<=6;i++){const el=els[`tournamentAliasName${i}`];if(el)el.value=r[`name_${i}`]||'';}if(els.tournamentAliasCanonical)els.tournamentAliasCanonical.value=r.canonical_name||'';if(els.tournamentAliasSaveButton)els.tournamentAliasSaveButton.textContent='変更を保存';els.tournamentAliasCancelEditButton?.classList.remove('hidden');els.tournamentAliasYear?.focus();
  }
  async function saveTournamentAlias(){
    if(!state.session?.user||!state.tournamentAliasesAvailable)return;const year=Number(els.tournamentAliasYear?.value),canonical_name=String(els.tournamentAliasCanonical?.value||'').trim();const payload={year,canonical_name,updated_at:new Date().toISOString()};for(let i=1;i<=6;i++)payload[`name_${i}`]=String(els[`tournamentAliasName${i}`]?.value||'').trim()||null;
    const names=tournamentAliasNames(payload);if(!Number.isInteger(year)||year<1900||year>2100)return setMessage(els.tournamentAliasMessage,'年度を正しく入力してください。','error');if(!canonical_name)return setMessage(els.tournamentAliasMessage,'統一名を入力してください。','error');if(!names.length)return setMessage(els.tournamentAliasMessage,'大会名を1つ以上入力してください。','error');
    setMessage(els.tournamentAliasMessage,state.editingTournamentAliasId?'更新中…':'登録中…');const result=state.editingTournamentAliasId?await state.client.from('tournament_aliases').update(payload).eq('id',state.editingTournamentAliasId):await state.client.from('tournament_aliases').insert(payload);if(result.error)return setMessage(els.tournamentAliasMessage,`保存できませんでした: ${result.error.message}`,'error');const edited=Boolean(state.editingTournamentAliasId);resetTournamentAliasEditor(true);await loadTournamentAliases();setMessage(els.tournamentAliasMessage,edited?'大会名辞書を更新しました。':'大会名辞書に登録しました。','success');
  }
  async function integrateTournamentAlias(id){
    const r=state.tournamentAliases.find(x=>String(x.id)===String(id));if(!r)return;const stats=tournamentAliasStats(r),names=stats.names;
    if(!names.length)return setMessage(els.tournamentAliasMessage,'統合対象の別名がありません。','success');if(!stats.candidateMatches)return setMessage(els.tournamentAliasMessage,'この年度に一致する未統合の大会名はありません。','success');
    const start=`${r.year}-01-01`,end=`${Number(r.year)+1}-01-01`;if(!confirm(`${r.year}年度の大会名 ${names.length}種類を「${r.canonical_name}」へ統合します。\n対象 ${stats.candidateMatches.toLocaleString('ja-JP')}試合。\nよろしいですか？`))return;
    setMessage(els.tournamentAliasMessage,'データベース統合中…');const {error}=await state.client.from('matches').update({tournament:r.canonical_name}).gte('date',start).lt('date',end).in('tournament',names);if(error)return setMessage(els.tournamentAliasMessage,`統合に失敗しました: ${error.message}`,'error');await loadMatches();await loadEditHistory();renderTournamentAliasList();setMessage(els.tournamentAliasMessage,`${stats.candidateMatches.toLocaleString('ja-JP')}試合の大会名を「${r.canonical_name}」へ統合しました。候補数も更新しました。`,'success');
  }
  async function deleteTournamentAlias(id){const r=state.tournamentAliases.find(x=>String(x.id)===String(id));if(!r)return;if(!confirm(`${r.year}年度「${r.canonical_name}」の名称辞書を削除しますか？`))return;const {error}=await state.client.from('tournament_aliases').delete().eq('id',id);if(error)return alert(error.message);if(String(state.editingTournamentAliasId)===String(id))resetTournamentAliasEditor(true);await loadTournamentAliases();}

  function schoolReplacementSpec(){
    return {
      from:String(els.schoolReplaceFrom?.value||'').trim(),
      to:String(els.schoolReplaceTo?.value||'').trim(),
      mode:String(els.schoolReplaceMode?.value||'contains')
    };
  }
  function replaceSchoolNameValue(value,from,to,mode){
    const raw=String(value??'').trim();
    if(!raw||!from)return raw;
    if(mode==='exact')return raw===from?to:raw;
    return raw.includes(from)?raw.split(from).join(to):raw;
  }
  function collectSchoolNameChanges(){
    const {from,to,mode}=schoolReplacementSpec();
    if(!from||!to||from===to)return [];
    const changes=[];
    for(const m of state.matches){
      const oldA=String(m.team_a??'').trim(), oldB=String(m.team_b??'').trim();
      const newA=replaceSchoolNameValue(oldA,from,to,mode), newB=replaceSchoolNameValue(oldB,from,to,mode);
      if(newA===oldA&&newB===oldB)continue;
      const payload={};
      if(newA!==oldA)payload.team_a=newA;
      if(newB!==oldB)payload.team_b=newB;
      changes.push({id:m.id,date:m.date,tournament:m.tournament,oldA,oldB,newA,newB,payload});
    }
    return changes;
  }
  function renderSchoolNameReplacementPreview(){
    if(!els.schoolReplaceStatus||!els.schoolReplacePreview||!els.schoolReplaceApplyButton)return;
    const {from,to,mode}=schoolReplacementSpec();
    if(!from||!to){
      els.schoolReplaceStatus.textContent='変更前と変更後を入力してください。';
      els.schoolReplacePreview.innerHTML='';
      els.schoolReplacePreview.classList.add('hidden');
      els.schoolReplaceApplyButton.disabled=true;
      return;
    }
    if(from===to){
      els.schoolReplaceStatus.textContent='変更前と変更後が同じです。';
      els.schoolReplacePreview.innerHTML='';
      els.schoolReplacePreview.classList.add('hidden');
      els.schoolReplaceApplyButton.disabled=true;
      return;
    }
    const changes=collectSchoolNameChanges();
    const appearances=changes.reduce((n,c)=>n+(c.oldA!==c.newA?1:0)+(c.oldB!==c.newB?1:0),0);
    if(!changes.length){
      els.schoolReplaceStatus.textContent=`「${from}」に該当する学校名は見つかりませんでした。`;
      els.schoolReplacePreview.innerHTML='';
      els.schoolReplacePreview.classList.add('hidden');
      els.schoolReplaceApplyButton.disabled=true;
      return;
    }
    els.schoolReplaceStatus.textContent=`${changes.length.toLocaleString('ja-JP')}試合・${appearances.toLocaleString('ja-JP')}校名が変更対象です。${mode==='contains'?'文字列置換':'完全一致'}で確認しています。`;
    const examples=[];
    for(const c of changes){
      if(c.oldA!==c.newA)examples.push([c.oldA,c.newA,c.date,c.tournament]);
      if(c.oldB!==c.newB)examples.push([c.oldB,c.newB,c.date,c.tournament]);
      if(examples.length>=10)break;
    }
    els.schoolReplacePreview.innerHTML=examples.map(([a,b,date,tournament])=>`<div class="school-normalize-preview-row"><span>${escapeHtml(a)}<br><small class="muted">${escapeHtml(date||'')} ${escapeHtml(tournament||'')}</small></span><span class="arrow">→</span><strong>${escapeHtml(b)}</strong></div>`).join('')+(appearances>examples.length?`<div class="school-normalize-preview-more">ほか ${(appearances-examples.length).toLocaleString('ja-JP')}件</div>`:'');
    els.schoolReplacePreview.classList.remove('hidden');
    els.schoolReplaceApplyButton.disabled=false;
  }
  function resetSchoolNameReplacementPreview(){
    if(els.schoolReplaceStatus)els.schoolReplaceStatus.textContent='';
    if(els.schoolReplacePreview){els.schoolReplacePreview.innerHTML='';els.schoolReplacePreview.classList.add('hidden');}
    if(els.schoolReplaceApplyButton)els.schoolReplaceApplyButton.disabled=true;
  }
  async function applySchoolNameReplacement(){
    if(!state.session?.user)return;
    const {from,to,mode}=schoolReplacementSpec();
    const changes=collectSchoolNameChanges();
    if(!changes.length){renderSchoolNameReplacementPreview();return;}
    const appearances=changes.reduce((n,c)=>n+(c.oldA!==c.newA?1:0)+(c.oldB!==c.newB?1:0),0);
    if(!confirm(`${changes.length.toLocaleString('ja-JP')}試合・${appearances.toLocaleString('ja-JP')}校名を一括修正します。\n\n${mode==='contains'?`「${from}」を「${to}」へ文字列置換`:`「${from}」と完全一致する学校名を「${to}」へ変更`}\n\nRatingは修正後の学校名で全試合を再計算します。よろしいですか？`))return;
    els.schoolReplaceApplyButton.disabled=true;
    if(els.schoolReplacePreviewButton)els.schoolReplacePreviewButton.disabled=true;
    if(els.schoolReplaceStatus)els.schoolReplaceStatus.textContent='一括修正中…';
    let completed=false;
    try{
      let done=0;
      for(const c of changes){
        const {error}=await state.client.from('matches').update(c.payload).eq('id',c.id);
        if(error)throw error;
        done++;
        if(els.schoolReplaceStatus&&(done===changes.length||done%25===0))els.schoolReplaceStatus.textContent=`一括修正中… ${done.toLocaleString('ja-JP')} / ${changes.length.toLocaleString('ja-JP')}試合`;
      }
      completed=true;
      if(els.schoolReplaceStatus)els.schoolReplaceStatus.textContent=`完了：${changes.length.toLocaleString('ja-JP')}試合・${appearances.toLocaleString('ja-JP')}校名を修正しました。`;
      if(els.schoolReplacePreview){els.schoolReplacePreview.innerHTML='';els.schoolReplacePreview.classList.add('hidden');}
      await loadMatches();
      await loadEditHistory();
    }catch(e){
      if(els.schoolReplaceStatus)els.schoolReplaceStatus.textContent=`失敗: ${e.message||e}`;
    }finally{
      if(els.schoolReplacePreviewButton)els.schoolReplacePreviewButton.disabled=false;
      if(els.schoolReplaceApplyButton)els.schoolReplaceApplyButton.disabled=true;
      if(!completed)renderSchoolNameReplacementPreview();
    }
  }

  async function loadEditHistory(){
    if(!state.client||!state.session?.user||!els.editHistoryList)return;const {data,error}=await state.client.from('match_edit_history').select('id,match_id,action,old_data,new_data,changed_by,changed_at').order('changed_at',{ascending:false}).limit(100);if(error){els.editHistoryList.innerHTML=`<div class="empty">編集履歴を読み込めません: ${escapeHtml(error.message)}</div>`;return;}state.editHistory=data||[];renderEditHistory();
  }
  function historyMatchLabel(row){const d=row.new_data||row.old_data||{};return `${d.date||'—'} ${d.team_a||'—'} ${d.score_a??'—'}-${d.score_b??'—'} ${d.team_b||'—'}`;}
  function renderEditHistory(){if(!els.editHistoryList)return;if(!state.editHistory.length){els.editHistoryList.innerHTML='<div class="empty">編集履歴はありません。</div>';return;}els.editHistoryList.innerHTML=state.editHistory.map(h=>{const old=h.old_data||{},nw=h.new_data||{},fields=['date','tournament','tournament_type','stage','team_a','pref_a','score_a','team_b','pref_b','score_b','k','source_url'];const changed=h.action==='UPDATE'?fields.filter(f=>JSON.stringify(old[f]??null)!==JSON.stringify(nw[f]??null)).map(f=>`${f}: ${old[f]??'—'} → ${nw[f]??'—'}`).join(' / '):h.action==='DELETE'?'削除':'新規登録';return `<div class="edit-history-item"><div class="match-meta">${escapeHtml(h.changed_at||'')} · ${escapeHtml(h.action)}</div><strong>${escapeHtml(historyMatchLabel(h))}</strong><p>${escapeHtml(changed||'変更内容なし')}</p></div>`;}).join('');}

  function debounce(fn,delay=160){let timer=null;return (...args)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...args),delay);};}
  const renderRankingDebounced=debounce(()=>{state.rankingPage=1;renderRanking();},140);
  const renderPrefShareDebounced=debounce(()=>renderPrefShareTrend(),180);
  const renderSchoolSearchDebounced=debounce(()=>renderSchoolSearch(),120);

  // ---------- 学校を探す欄（学校詳細・順位推移・シミュレーター・修正提案）の共通の操作 ----------
  // 日本語入力の変換を確定する Enter では、候補を選ばない
  function isComposingKey(e){return e.isComposing||e.keyCode===229;}
  // Enter で候補のいちばん上を選ぶ（候補を出しているときだけ）
  function bindSearchEnter(input,hits,select){
    input?.addEventListener('keydown',e=>{
      if(e.key!=='Enter'||isComposingKey(e))return;e.preventDefault();
      if(hits()?.length&&!input.closest('.school-search-wrap')?.querySelector('.school-search-results')?.classList.contains('hidden'))select(0);
    });
  }
  // 選んだあと、続けて検索できるように欄へ戻る（スマホではキーボードが開いてしまうので戻らない）
  function refocusSearch(input){if(window.matchMedia?.('(hover: hover)').matches)input?.focus({preventScroll:true});}
  // ↓↑で候補を移動、Esc で閉じる。欄の外を押しても閉じ、欄をもう一度押すと候補を出し直す
  function bindSearchLists(){
    document.addEventListener('keydown',e=>{
      const wrap=e.target.closest?.('.school-search-wrap'),list=wrap?.querySelector('.school-search-results');if(!list||list.classList.contains('hidden')||isComposingKey(e))return;
      const input=wrap.querySelector('input'),items=[...list.querySelectorAll('button')],at=items.indexOf(document.activeElement);
      if(e.key==='ArrowDown'&&items.length){e.preventDefault();items[Math.min(items.length-1,at+1)].focus();}
      else if(e.key==='ArrowUp'&&at>=0){e.preventDefault();(at?items[at-1]:input).focus();}
      else if(e.key==='Escape'){e.preventDefault();list.classList.add('hidden');if(at>=0)input.focus();}
    });
    document.addEventListener('click',e=>document.querySelectorAll('.school-search-results:not(.hidden)').forEach(list=>{if(!list.closest('.school-search-wrap')?.contains(e.target))list.classList.add('hidden');}));
    for(const [input,render] of [[els.schoolSearch,renderSchoolSearch],[els.rankCompareSearch,renderRankCompareSearch]])input?.addEventListener('click',()=>{if(input.value.trim())render();});
  }

  function bindEvents(){els.siteSettingsForm?.addEventListener('submit',handleSiteSettingsSave);document.querySelectorAll('.admin-public-toggle [data-setting]').forEach(input=>input.addEventListener('change',()=>handlePublicSettingChange(input)));els.searchInput.addEventListener('input',renderRankingDebounced);els.rankingPrefOptions?.addEventListener('change',e=>{const input=e.target.closest('input[type=\"checkbox\"]');if(!input)return;if(input.checked)state.selectedRankingPrefs.add(input.value);else state.selectedRankingPrefs.delete(input.value);updateRankingPrefSummary();state.rankingPage=1;renderRanking();});els.rankingPrefSelectAll?.addEventListener('click',()=>{const prefs=[...(els.rankingPrefOptions?.querySelectorAll('input[type=\"checkbox\"]')||[])].map(input=>input.value);state.selectedRankingPrefs=new Set(prefs);renderPrefFilter();state.rankingPage=1;renderRanking();});els.rankingPrefClear?.addEventListener('click',()=>{state.selectedRankingPrefs.clear();renderPrefFilter();state.rankingPage=1;renderRanking();});els.prefShareTopN?.addEventListener('input',()=>{if(String(els.prefShareTopN.value||'').trim())renderPrefShareDebounced();});els.prefShareTopN?.addEventListener('change',()=>renderPrefShareTrend());els.prefShareHead?.addEventListener('click',e=>{const b=e.target.closest('[data-pref-share-sort-year]');if(!b)return;const year=String(b.dataset.prefShareSortYear||'');if(state.prefShareSortYear===year)state.prefShareSortDir=state.prefShareSortDir==='desc'?'asc':'desc';else{state.prefShareSortYear=year;state.prefShareSortDir='desc';}renderPrefShareTrend();});[els.ratingMinFilter,els.ratingMaxFilter].forEach(x=>x?.addEventListener('input',renderRankingDebounced));els.rankingDate?.addEventListener('change',async()=>{state.rankingDate=els.rankingDate.value;state.rankingDateIsLatest=state.rankingDate===compareDatasetBounds().last;state.rankingPage=1;if(!state.rankingDateIsLatest&&!state.fullMatchesLoaded){const ok=await ensureFullMatches('過去ランキング用の全試合');if(!ok){state.rankingDateIsLatest=true;syncRankingDateInput(true);renderRanking();return;}}renderRanking();});els.rankingDateLatest?.addEventListener('click',()=>{state.rankingDateIsLatest=true;syncRankingDateInput(true);state.rankingPage=1;renderRanking();});els.rankingPageSize?.addEventListener('change',()=>{state.rankingPageSize=Number(els.rankingPageSize.value)||20;state.rankingPage=1;renderRanking();});els.rankingActiveOnly?.addEventListener('change',()=>{state.rankingPage=1;renderRanking();});els.rankingPrev?.addEventListener('click',()=>{if(state.rankingPage>1){state.rankingPage--;renderRanking();document.getElementById('ranking')?.scrollIntoView({behavior:'smooth',block:'start'});}});els.rankingNext?.addEventListener('click',()=>{state.rankingPage++;renderRanking();document.getElementById('ranking')?.scrollIntoView({behavior:'smooth',block:'start'});});els.rankingPageNumbers?.addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)goToRankingPage(b.dataset.page);});els.prefSort?.addEventListener('change',()=>{state.prefExpanded=false;renderPrefCards();});els.prefShowMoreButton?.addEventListener('click',()=>{state.prefExpanded=!state.prefExpanded;renderPrefCards();});els.schoolSearch?.addEventListener('input',renderSchoolSearchDebounced);bindSearchEnter(els.schoolSearch,()=>{renderSchoolSearch();return state.schoolSearchHits;},selectSchoolSearchHit);els.historyRange?.addEventListener('click',async e=>{const b=e.target.closest('[data-years]');if(!b)return;state.historyYears=b.dataset.years;els.historyRange.querySelectorAll('button').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});if(!state.fullMatchesLoaded&&!schoolDetailUsable(state.schoolMap.get(state.selectedSchoolKey))){const key=state.selectedSchoolKey;const ok=await ensureFullMatches('学校履歴用の全試合');if(!ok)return;if(key)state.selectedSchoolKey=key;}renderSchoolProfile();});els.matchYearFilter?.addEventListener('change',async()=>{if(!state.fullMatchesLoaded&&!schoolDetailUsable(state.schoolMap.get(state.selectedSchoolKey))){const key=state.selectedSchoolKey;const ok=await ensureFullMatches('学校戦績用の全試合');if(!ok)return;if(key)state.selectedSchoolKey=key;}renderSchoolProfile();});els.rankCompareSearch?.addEventListener('input',renderRankCompareSearch);bindSearchEnter(els.rankCompareSearch,()=>state.rankCompareSearchHits,addRankCompareSchool);[els.rankCompareStartDate,els.rankCompareEndDate].forEach(x=>{x?.addEventListener('change',setRankCompareDates);x?.addEventListener('blur',()=>setTimeout(syncRankCompareRange));});els.rankCompareRange?.addEventListener('click',e=>{const b=e.target.closest('[data-range]');if(!b)return;state.compareRange=b.dataset.range;renderRankCompareChart();});els.rankCompareTableDetails?.addEventListener('toggle',renderRankCompareTable);document.getElementById('rankCompareAddTop')?.addEventListener('click',()=>addTopRankCompareSchools(5));[els.ratingA,els.ratingB,els.kValue].forEach(i=>i.addEventListener('input',renderSimulator));bindSimSchoolPickers();els.kValue?.addEventListener('input',()=>{els.kValue.dataset.userEdited='1';});els.loginForm.addEventListener('submit',handleLogin);els.showResetButton.addEventListener('click',showResetRequest);els.resetRequestForm.addEventListener('submit',handleResetRequest);els.backToLoginButton.addEventListener('click',backToLogin);els.passwordSetupForm.addEventListener('submit',handlePasswordSetup);els.logoutButton.addEventListener('click',handleLogout);els.ratingCacheRebuildButton?.addEventListener('click',rebuildRatingCache);els.matchForm.addEventListener('submit',handleMatchSubmit);els.cancelEditButton.addEventListener('click',resetMatchForm);els.reloadButton.addEventListener('click',loadMatches);[els.adminMatchKeyword,els.adminMatchTournament,els.adminMatchSchool].forEach(x=>x?.addEventListener('input',renderAdminMatches));els.adminMatchDate?.addEventListener('change',renderAdminMatches);els.adminMatchClear?.addEventListener('click',clearAdminMatchSearch);els.duplicateScanButton?.addEventListener('click',async()=>{if(!state.fullMatchesLoaded){const ok=await ensureFullMatches('重複検知用の全試合');if(!ok)return;}toggleDuplicateView();});els.duplicateSelectAll?.addEventListener('change',()=>setAllDuplicateChecks(els.duplicateSelectAll.checked));els.duplicateMergeList?.addEventListener('change',e=>{if(e.target.closest('.js-merge-duplicate'))syncDuplicateSelectionState();});els.duplicateMergeButton?.addEventListener('click',mergeCheckedDuplicates);els.normalizeTournamentButton?.addEventListener('click',async()=>{if(!state.fullMatchesLoaded){const ok=await ensureFullMatches('大会名修正用の全試合');if(!ok)return;}normalizeTournamentNames();});els.aliasAddButton?.addEventListener('click',addSchoolAlias);els.aliasAddNameButton?.addEventListener('click',()=>{const names=[...(els.aliasNamesContainer?.querySelectorAll('.alias-name-input')||[])].map(x=>x.value);names.push('');renderSchoolAliasNameInputs(names);const inputs=els.aliasNamesContainer?.querySelectorAll('.alias-name-input');inputs?.[inputs.length-1]?.focus();});els.aliasNamesContainer?.addEventListener('click',e=>{const b=e.target.closest('.alias-name-remove');if(!b)return;const row=b.closest('.alias-name-row');row?.remove();const names=[...(els.aliasNamesContainer?.querySelectorAll('.alias-name-input')||[])].map(x=>x.value);renderSchoolAliasNameInputs(names.length?names:['']);});els.aliasCancelEditButton?.addEventListener('click',()=>resetSchoolAliasEditor(true));els.aliasRefreshButton?.addEventListener('click',async()=>{if(!state.fullMatchesLoaded){const ok=await ensureFullMatches('学校名候補検出用の全試合');if(!ok)return;}renderAliasSuggestions();if(els.aliasMessage)setMessage(els.aliasMessage,'登録済み試合を再検出しました。','success');});els.aliasListPrefFilter?.addEventListener('change',renderAliasList);els.tournamentAliasSaveButton?.addEventListener('click',saveTournamentAlias);els.tournamentAliasCancelEditButton?.addEventListener('click',()=>resetTournamentAliasEditor(true));els.tournamentAliasRefreshButton?.addEventListener('click',loadTournamentAliases);els.tournamentAliasYearFilter?.addEventListener('change',renderTournamentAliasList);els.schoolMergeProposalForm?.addEventListener('submit',submitSchoolMergeProposal);els.schoolMergeProposalType?.addEventListener('change',()=>{clearMergeProposalForm(false);updateProposalMode();});els.mergeProposalSchoolA?.addEventListener('input',()=>renderMergeProposalSearch('A'));els.mergeProposalSchoolB?.addEventListener('input',()=>renderMergeProposalSearch('B'));bindSearchEnter(els.mergeProposalSchoolA,()=>state.mergeProposalAHits,index=>selectMergeProposalSchool('A',index));bindSearchEnter(els.mergeProposalSchoolB,()=>state.mergeProposalBHits,index=>selectMergeProposalSchool('B',index));els.resultProposalMatchSearch?.addEventListener('input',renderResultProposalSearch);bindSearchEnter(els.resultProposalMatchSearch,()=>state.resultProposalHits,selectResultProposalMatch);[els.resultProposalScoreA,els.resultProposalScoreB].forEach(x=>x?.addEventListener('input',updateResultProposalSelection));els.schoolMergeProposalClear?.addEventListener('click',()=>clearMergeProposalForm(false));els.schoolReplacePreviewButton?.addEventListener('click',renderSchoolNameReplacementPreview);els.schoolReplaceApplyButton?.addEventListener('click',applySchoolNameReplacement);[els.schoolReplaceFrom,els.schoolReplaceTo].forEach(x=>x?.addEventListener('input',resetSchoolNameReplacementPreview));els.schoolReplaceMode?.addEventListener('change',resetSchoolNameReplacementPreview);els.reloadProposalsButton?.addEventListener('click',loadProposals);els.reloadHistoryButton?.addEventListener('click',loadEditHistory);bindSearchLists();}

  function renderStaticConfig(){const showK=featureVisible('k_values'),vals=configuredKValues(),lo=Math.min(...vals),hi=Math.max(...vals),retentionPct=(newTeamRetentionRate()*100).toFixed(0);if(els.heroInitial)els.heroInitial.textContent=ratingCfg.initial;if(els.heroDivisor)els.heroDivisor.textContent=ratingCfg.divisor;if(els.heroK)els.heroK.textContent=showK?`大会により ${lo}〜${hi}`:'大会の格に応じて変動';if(els.heroRetention)els.heroRetention.textContent=`${retentionPct}%`;if(els.heroFormula)els.heroFormula.textContent="R' = R + K × (W − We)";if(els.kValue&&els.kValue.tagName==='SELECT'){const cur=els.kValue.selectedOptions?.[0]?.dataset.type||'summer_qualifier';els.kValue.innerHTML=Object.entries(TOURNAMENT_TYPES).map(([t,v])=>`<option value="${kForType(t)}" data-type="${t}"${t===cur?' selected':''}>${escapeHtml(v.label)}${showK?`（K=${kForType(t)}）`:''}</option>`).join('');}else if(els.kValue&&!els.kValue.dataset.userEdited)els.kValue.value=showK?summerQualifierK():ratingCfg.defaultK;if(els.matchK)els.matchK.placeholder='大会タグから自動決定（空欄でOK）';if(els.matchKValues)els.matchKValues.innerHTML=[...new Set(vals)].sort((a,b)=>a-b).map(v=>`<option value="${v}"></option>`).join('');if(els.methodKText)els.methodKText.textContent=showK?`K値（1試合で動く幅）：秋季予選${autumnQualifierK()} / 秋季地区${autumnRegionalK()} / 神宮${meijiJinguK()} / 春甲子園1回戦〜準々決勝${springKoshienEarlyK()} / 春甲子園準決勝・決勝${springKoshienFinalK()} / 春季予選${springQualifierK()} / 春季地区${springRegionalK()} / 夏予選${summerQualifierK()} / 夏甲子園1回戦〜準々決勝${summerMainEarlyK()} / 夏甲子園準決勝・決勝${summerMainFinalK()} / 国スポ${kokuspoK()}。大会名ではなく各試合の大会タグで決定し、手動Kがある場合だけ手動値を優先します。`:'K値（1試合で動く幅）は大会の格に応じて決まり、甲子園などの全国大会ほど大きくなります。';if(els.methodRetentionText)els.methodRetentionText.textContent=`3年生が引退して新チームになるときは、1500からの差の${retentionPct}%だけを引き継ぎます。各校の夏の大会の最後の試合を反映した直後に行い、夏の大会に出なかった年の分は、次の公式戦の直前にまとめて行います。`;syncSiteSettingsForm();renderSimulator();}
  async function init(){bindEvents();bindHashRouting();bindRankingFilterToggle();bindChartPage();updateProposalMode();renderStaticConfig();renderSimulator();resetMatchForm();resetSchoolAliasEditor(false);if(!isConfigReady()){setDataStatus('要設定');showSetupNotice('<strong>Supabaseの接続情報が未設定です。</strong> config.js を設定してください。');els.loginPanel.classList.add('hidden');els.adminUnavailable.textContent='config.jsを設定すると利用できます。';els.adminUnavailable.classList.remove('hidden');if(!globalRatingReadyResolved&&resolveGlobalRatingReady){globalRatingReadyResolved=true;resolveGlobalRatingReady(null);}return;}state.client=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey);window.KOKOYAKYU_SUPABASE=state.client;els.adminUnavailable.classList.add('hidden');
    // 設定とログイン状態を確かめている間に、ランキングのデータも読み始める（表示までの待ち時間を短くする）
    const early={meta:fetchRatingCacheMeta(),rows:fetchStaticRatingRows()};
    const settingsReady=Promise.all([loadSiteSettings(),loadTournamentKSettings()]);
    // 一般の閲覧者は data/ratings.json（公開設定・集計の時点つき）が届きしだい表示し、Supabase の応答は後から照合に使う
    const staticCache=await early.rows;applyStaticSettings(staticCache);
    await restoreSession();
    const shownStatic=showStaticRatingCache(staticCache);
    if(shownStatic)applyFirstRoute();
    const shownSettings=publicSettingsSignature();
    await settingsReady;
    // 公開設定が data/ratings.json を作った後に変わっていたら、新しい設定で描き直す
    if(shownStatic&&publicSettingsSignature()!==shownSettings)renderAll(true);
    const cached=await loadRatingCache(early,{shownStatic});
    // ログインしたまま開いたときは、集計を読み込む前に管理画面を表示しているので、集計の状態を書き直す
    if(isAdmin())renderCacheAdminStatus();
    if(cached&&!shownStatic)applyFirstRoute();if(!cached){setDataStatus('キャッシュ未作成');showSetupNotice('<strong>高速表示キャッシュがありません。</strong> 管理者でログインし「全試合から再計算して更新」を1回実行してください。通常閲覧では全試合を自動読み込みしません。');if(!globalRatingReadyResolved&&resolveGlobalRatingReady){globalRatingReadyResolved=true;resolveGlobalRatingReady(null);}}}
  init().catch(e=>{console.error(e);setDataStatus('エラー');showSetupNotice(`<code>${escapeHtml(e.message||e)}</code>`);});
  }
})();
