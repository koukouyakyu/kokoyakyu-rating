/*
  高校野球レーティング - レーティング計算の共通部品

  サイト本体（app.js）と、GitHub Actions のページ生成（build-static.mjs）の両方がこのファイルの計算を使います。
  学校の検索（表記の違いを同じとみなす比べ方）もここにあり、app.js と学校ページなどの検索欄（site-search.js）が使います。
  計算方法（K値・期待値・新チーム移行・学校名の読み替えなど）を変えるときは、このファイルを直してください。
  app.js と build-static.mjs の両方に同じ変更が反映されます。

  使い方
  - ブラウザ：index.html で app.js より前に読み込み、window.KokoyakyuRatingCore から使う
  - Node.js ：import './rating-core.js' の後、globalThis.KokoyakyuRatingCore から使う
*/
(function (root) {
  'use strict';

  // 大会区分（大会タグ）と、管理画面で未設定のときのK値
  const TOURNAMENT_TYPES = Object.freeze({
    autumn_qualifier: {label:'秋季大会予選', k:25},
    autumn_regional: {label:'秋季大会地区大会', k:35},
    meiji_jingu: {label:'明治神宮大会', k:50},
    spring_koshien_early: {label:'春の甲子園 1回戦〜準々決勝', k:50},
    spring_koshien_final: {label:'春の甲子園 準決勝・決勝', k:60},
    spring_qualifier: {label:'春季大会予選', k:25},
    spring_regional: {label:'春季大会地区大会', k:35},
    summer_qualifier: {label:'夏の甲子園予選', k:25},
    summer_main_early: {label:'夏の甲子園本戦 1回戦〜準々決勝', k:50},
    summer_main_final: {label:'夏の甲子園本戦 準決勝・決勝', k:60},
    kokuspo: {label:'国民スポーツ大会', k:35}
  });
  const DEFAULT_K_SETTINGS = Object.freeze(Object.fromEntries(
    Object.entries(TOURNAMENT_TYPES).map(([type,meta])=>[type,meta.k])
  ));
  const AUTUMN_TYPES = ['autumn_qualifier','autumn_regional','meiji_jingu'];
  const SUMMER_TYPES = ['summer_qualifier','summer_main_early','summer_main_final'];
  const SPRING_SUMMER_TYPES = ['spring_koshien_early','spring_koshien_final','spring_qualifier','spring_regional','summer_qualifier','summer_main_early','summer_main_final'];

  // ---------- 設定 ----------
  // config.js（window.APP_CONFIG）から計算の基本値を読む
  function ratingConfig(appConfig){
    const cfg = appConfig || {};
    const defaultK = Number(cfg.rating?.defaultK ?? 20);
    return {
      initial: Number(cfg.rating?.initial ?? 1500),
      divisor: Number(cfg.rating?.divisor ?? 600),
      defaultK: defaultK === 10 ? 20 : defaultK,
      tournamentK: cfg.rating?.tournamentK || {},
      publicMin: Number(cfg.publicRatingMin ?? 1500)
    };
  }
  // Supabase の tournament_k_settings の行から、大会区分ごとのK値を作る
  function kSettingsFromRows(rows){
    const next = {...DEFAULT_K_SETTINGS};
    for(const row of (rows || [])){
      if(TOURNAMENT_TYPES[row.type]){
        const n = Number(row.k);
        if(Number.isFinite(n) && n > 0) next[row.type] = n;
      }
    }
    return next;
  }
  function kForType(type, kSettings, defaultK){
    const n = Number(kSettings?.[type]);
    return Number.isFinite(n) && n > 0 ? n : Number(TOURNAMENT_TYPES[type]?.k ?? defaultK);
  }
  // 新チーム移行時の継承率（site_settings.new_team_retention_rate）。0〜1以外は50%
  function retentionRateFrom(value){
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.5;
  }

  // ---------- 名前の正規化 ----------
  function normalizeSearchText(v){return String(v??'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();}
  function normalizeJointName(name){
    const raw=String(name??'').trim().replace(/[／]/g,'/').replace(/[･・]/g,'・').replace(/\s+/g,' ');
    const parts=raw.split(/\s*(?:・|\/|＆|&|、|,|\+|・)\s*/).filter(Boolean);
    if(parts.length<2) return {name:raw,isJoint:false,members:[raw]};
    const sorted=[...new Set(parts)].sort((a,b)=>a.localeCompare(b,'ja'));
    return {name:sorted.join('・'),isJoint:true,members:sorted};
  }
  function canonicalPref(pref){const p=String(pref??'').trim();if(p==='東東京'||p==='西東京')return '東京';if(p==='北北海道'||p==='南北海道')return '北海道';return p;}
  function canonicalTournament(name){
    const raw=String(name??'').normalize('NFKC').trim().replace(/\s+/g,' '),t=raw.replace(/\s+/g,'');
    if(!raw)return '';
    if(/明治神宮(?:野球)?大会/.test(t))return '明治神宮大会';
    if(/国民スポーツ大会|国スポ|国民体育大会|国体/.test(t))return '国民スポーツ大会';
    if(/選抜高等学校野球大会|選抜高校野球大会|センバツ|春の甲子園/.test(t))return '春の甲子園';
    if(/夏の甲子園/.test(t))return '夏の甲子園';
    const summerNational=t.replace(/^第\d+回/,'');
    if(/^全国(?:高等学校|高校)野球選手権大会$/.test(summerNational))return '夏の甲子園';
    return raw;
  }
  function schoolKey(name,pref){const c=normalizeJointName(name);return `${encodeURIComponent(canonicalPref(pref))}::${encodeURIComponent(c.name)}`;}

  // ---------- 学校名の別名辞書（school_name_master / school_name_variants） ----------
  function schoolNameLookupKey(pref,name){return `${canonicalPref(String(pref??'').trim())}||${normalizeSearchText(name)}`;}
  function schoolTargetFromMaster(master){
    return master?{master_id:String(master.id),prefecture:canonicalPref(String(master.prefecture??'').trim()),primary_name:String(master.display_name||master.official_name||'').trim(),display_name:String(master.display_name||master.official_name||'').trim()}:null;
  }
  // 「都道府県||名前」→ 統一名 の対応表。先に登録された名前を優先する（app.js の読み込み順と同じ順で渡すこと）
  // aliases は school_name_variants の行（name）か、旧 school_aliases の行（alias_name / canonical_name）
  function buildSchoolNameMap(masters,aliases){
    const map=new Map(),byId=new Map();
    for(const master of (masters||[])){
      byId.set(String(master.id),master);
      const target=schoolTargetFromMaster(master);if(!target)continue;
      for(const name of [master.display_name,master.official_name]){
        const key=schoolNameLookupKey(master.prefecture,name);if(name&&key&&!key.endsWith('||')&&!map.has(key))map.set(key,target);
      }
    }
    for(const a of (aliases||[])){
      const master=byId.get(String(a.school_id||''));
      const target=schoolTargetFromMaster(master)||{master_id:null,prefecture:canonicalPref(String(a.prefecture??'').trim()),primary_name:String(a.canonical_name||'').trim(),display_name:String(a.canonical_name||'').trim()};
      const alias=String(a.alias_name||a.name||'').trim();if(!alias)continue;
      const key=schoolNameLookupKey(a.prefecture,alias);if(!key||key.endsWith('||'))continue;
      if(!map.has(key))map.set(key,target);
    }
    return map;
  }
  function resolveSingleSchoolIdentity(nameMap,name,pref){
    const raw=String(name??'').trim(),target=nameMap?.get(schoolNameLookupKey(pref,raw));
    return target?{name:target.display_name||raw,officialName:target.primary_name||null,masterId:target.master_id||null,matched:true}:{name:raw,officialName:null,masterId:null,matched:false};
  }
  // 学校名を統一名へ読み替える。合同チーム（A・B）は各校を読み替えてから並べ直す
  function resolveTeamIdentity(nameMap,name,pref){
    const raw=String(name??'').trim(),direct=resolveSingleSchoolIdentity(nameMap,raw,pref);if(direct.matched)return {...direct,isJoint:false};
    const joint=normalizeJointName(raw);if(!joint.isJoint)return {name:joint.name,officialName:null,masterId:null,matched:false,isJoint:false};
    const parts=joint.members.map(part=>resolveSingleSchoolIdentity(nameMap,part,pref).name),sorted=[...new Set(parts)].sort((a,b)=>a.localeCompare(b,'ja'));
    return {name:sorted.join('・'),officialName:null,masterId:null,matched:parts.some((x,i)=>x!==joint.members[i]),isJoint:true};
  }

  // ---------- 大会区分とK値 ----------
  function isKoshienFinalStage(stage){const s=String(stage||'').normalize('NFKC').replace(/\s+/g,'');return /準決勝/.test(s)||(/決勝/.test(s)&&!/準々決勝/.test(s));}
  // 大会タグが無い古い試合は、大会名から区分を推定する
  function inferTournamentTypeLegacy(match){
    const raw=`${match.tournament_original||match.tournament||''} ${match.stage||''}`;
    const t=raw.normalize('NFKC').replace(/\s+/g,'');
    if(/国民スポーツ|国スポ|国体|国民体育/.test(t)) return 'kokuspo';
    if(/明治神宮/.test(t)) return 'meiji_jingu';
    if(/春の甲子園|選抜|センバツ/.test(t)) return isKoshienFinalStage(match.stage)?'spring_koshien_final':'spring_koshien_early';
    if(/(?:^|年)夏甲子園|夏の甲子園/.test(t) && !/予選|地方大会|支部大会|県大会|府大会|都大会/.test(t)) return isKoshienFinalStage(match.stage)?'summer_main_final':'summer_main_early';
    const summerNational=t.replace(/^第\d+回/,'');
    if(/^全国(?:高等学校|高校)野球選手権大会$/.test(summerNational)) return isKoshienFinalStage(match.stage)?'summer_main_final':'summer_main_early';
    const regionalPattern=/(?:東北|関東|北信越|東海|近畿|中国|四国|九州)(?:地区)?(?:高等学校野球)?大会|地区大会/;
    const explicitQualifier=/予選|地方大会|支部大会|県大会|府大会|都大会/;
    if(/秋季|秋/.test(t)){
      if(explicitQualifier.test(t)) return 'autumn_qualifier';
      if(regionalPattern.test(t)) return 'autumn_regional';
      if(/北海道(?:高等学校野球)?大会/.test(t)&&!/(?:北北海道|南北海道|支部|予選)/.test(t)) return 'autumn_regional';
      return 'autumn_qualifier';
    }
    if(/春季/.test(t)){
      if(explicitQualifier.test(t)) return 'spring_qualifier';
      if(regionalPattern.test(t)) return 'spring_regional';
      if(/北海道(?:高等学校野球)?大会/.test(t)&&!/(?:北北海道|南北海道|支部|予選)/.test(t)) return 'spring_regional';
      return 'spring_qualifier';
    }
    if(/全国(?:高等学校|高校)野球選手権|選手権大会|東東京大会|西東京大会|北北海道大会|南北海道大会|(?:^|年)夏/.test(t)) return 'summer_qualifier';
    return null;
  }
  function effectiveTournamentType(match){
    return TOURNAMENT_TYPES[match?.tournament_type]?match.tournament_type:inferTournamentTypeLegacy(match||{});
  }
  // 試合ごとのK値。手動K（match.k）があれば優先し、無ければ大会区分から決める
  function inferK(match,ctx){
    const direct=Number(match.k); if(Number.isFinite(direct)&&direct>0) return direct;
    const type=TOURNAMENT_TYPES[match.tournament_type]?match.tournament_type:inferTournamentTypeLegacy(match);
    return type?ctx.kForType(type):ctx.defaultK;
  }
  function isAutumnType(type){return AUTUMN_TYPES.includes(type);}
  function isSummerType(type){return SUMMER_TYPES.includes(type);}
  function expectation(a,b,divisor){return 1/(1+Math.pow(10,-(a-b)/divisor));}

  // ---------- 勝つ確率 ----------
  // 試合シミュレーター・記録ページの番狂わせ・センバツの勝ち上がり確率で使う。レーティングの更新に使う期待値（expectation と ctx.divisor）とは別の式。
  // 数字は、2021年7月以降の試合の結果に合うように決めたもの。測り直すときは sh tools/backtest.sh
  // WIN_DIVISORS：レーティングの差を確率に直す数（大会の区分ごと）。小さいほど、同じ差でも強いほうの学校の確率が高い
  const WIN_DIVISORS=Object.freeze({
    autumn_qualifier:54, spring_qualifier:65, summer_qualifier:73,
    autumn_regional:79, spring_regional:79, meiji_jingu:79, kokuspo:79,
    spring_koshien_early:121, spring_koshien_final:121, summer_main_early:121, summer_main_final:121
  });
  const WIN_STRONG_SLOPE=0.8;     // 両校とも初期値（1500）を超えるときは、低いほうが超えた分のこの倍を上の数に足す（強い学校どうしは、同じ差でも五分に近い）
  const WIN_QUALIFIER_FLOOR=0.02; // 都道府県の予選では、どんなに差があっても番狂わせをこの割合だけ残す（確率は2%〜98%）
  // 試合前のレーティングが a の学校が、b の学校に勝つ確率（0〜1）。type は大会の区分（分からないときは地区大会と同じ）
  function winProbability(a,b,type,ctx){
    const divisor=(WIN_DIVISORS[type]??WIN_DIVISORS.autumn_regional)+WIN_STRONG_SLOPE*Math.max(0,Math.min(a,b)-ctx.initial);
    const floor=String(type).endsWith('_qualifier')?WIN_QUALIFIER_FLOOR:0;
    return floor+(1-2*floor)*expectation(a,b,divisor);
  }

  // ---------- 新チーム移行（平均回帰） ----------
  function transitionTargetYearBeforeMatch(match){
    const type=effectiveTournamentType(match);
    const year=Number(String(match?.date||'').slice(0,4));
    if(!Number.isInteger(year)||year<1900||year>2100||!type)return null;
    if(AUTUMN_TYPES.includes(type))return year;
    if(SPRING_SUMMER_TYPES.includes(type))return year-1;
    return null;
  }
  function applyTransitionCount(school,count,ctx){
    const transitions=Math.max(0,Number(count)||0);
    if(!school||!transitions)return 0;
    school.rating=ctx.initial+(school.rating-ctx.initial)*Math.pow(ctx.retentionRate,transitions);
    return transitions;
  }
  function applyMissingTransitionsBeforeMatch(school,match,ctx){
    if(!school)return 0;
    const targetYear=transitionTargetYearBeforeMatch(match);
    if(targetYear===null)return 0;
    if(school.lastTransitionYear===null){school.lastTransitionYear=targetYear;return 0;}
    if(targetYear<=school.lastTransitionYear)return 0;
    const transitions=targetYear-school.lastTransitionYear;
    applyTransitionCount(school,transitions,ctx);
    school.lastTransitionYear=targetYear;
    return transitions;
  }
  function applySummerTransitionAfterMatch(school,year,ctx){
    if(!school||!Number.isInteger(year))return 0;
    if(school.lastTransitionYear===null){
      school.lastTransitionYear=year-1;
    }
    if(year<=school.lastTransitionYear)return 0;
    const transitions=year-school.lastTransitionYear;
    applyTransitionCount(school,transitions,ctx);
    school.lastTransitionYear=year;
    return transitions;
  }

  // ---------- 試合の正規化と並び順 ----------
  // resolveTeam(name, pref) は学校名を統一名へ読み替える関数（resolveTeamIdentity と同じ戻り値）
  function normalizeMatch(m,resolveTeam){
    const prefA=canonicalPref(String(m.pref_a??'').trim()),prefB=canonicalPref(String(m.pref_b??'').trim());
    const rawA=String(m.team_a??'').trim(),rawB=String(m.team_b??'').trim();
    const a=resolveTeam(rawA,prefA),b=resolveTeam(rawB,prefB),tournamentOriginal=String(m.tournament??'').trim();
    const tournamentType=String(m.tournament_type??'').trim();
    return {...m,team_a:a.name,team_b:b.name,team_a_display:rawA,team_b_display:rawB,team_a_official:a.officialName||null,team_b_official:b.officialName||null,joint_a:a.isJoint,joint_b:b.isJoint,pref_a:prefA,pref_b:prefB,tournament_original:tournamentOriginal,tournament:canonicalTournament(tournamentOriginal),tournament_type:TOURNAMENT_TYPES[tournamentType]?tournamentType:null,stage:String(m.stage??'').trim(),score_a:Number(m.score_a),score_b:Number(m.score_b),k:m.k===null||m.k===''?null:Number(m.k)};
  }
  function compareMatches(a,b){return String(a.date).localeCompare(String(b.date))||String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.id||'').localeCompare(String(b.id||''));}
  function getOrCreateSchool(map,name,pref,isJoint,initial){const key=schoolKey(name,pref);if(!map.has(key)){map.set(key,{key,name:normalizeJointName(name).name,pref:canonicalPref(pref),rating:initial,lastDelta:0,wins:0,losses:0,draws:0,history:[],games:[],isJoint:Boolean(isJoint),areas:new Set([String(pref||'').trim()]),lastTransitionYear:null,autumnSeasonYears:new Set()});}else if(isJoint){map.get(key).isJoint=true;}return map.get(key);}
  function addSchoolArea(school,pref,tournament){
    if(!school)return;const p=String(pref||'').trim(),t=String(tournament||'').replace(/\s+/g,'');
    if(p)school.areas.add(p);
    if(/東京/.test(p)||/東京/.test(t)){school.areas.add('東京');if(/西東京/.test(p)||/西東京/.test(t))school.areas.add('西東京');if(/東東京/.test(p)||/東東京/.test(t))school.areas.add('東東京');}
    if(/北海道/.test(p)||/北海道/.test(t)){school.areas.add('北海道');if(/南北海道/.test(p)||/南北海道/.test(t))school.areas.add('南北海道');if(/北北海道/.test(p)||/北北海道/.test(t))school.areas.add('北北海道');}
  }

  // ---------- レーティング計算 ----------
  // raw：試合の配列（Supabase の matches の行）
  // ctx：{ initial, divisor, defaultK, publicMin, kForType(type), retentionRate, resolveTeamIdentity(name, pref) }
  function buildRatings(raw,ctx){
    const map=new Map(), matches=raw.map(m=>normalizeMatch(m,ctx.resolveTeamIdentity)).sort(compareMatches);
    const lastSummerIndex=new Map();
    matches.forEach((m,index)=>{
      const type=effectiveTournamentType(m),year=Number(String(m.date||'').slice(0,4));
      if(!isSummerType(type)||!Number.isInteger(year))return;
      if(m.team_a&&m.pref_a)lastSummerIndex.set(`${schoolKey(m.team_a,m.pref_a)}|${year}`,index);
      if(m.team_b&&m.pref_b)lastSummerIndex.set(`${schoolKey(m.team_b,m.pref_b)}|${year}`,index);
    });
    for(let matchIndex=0;matchIndex<matches.length;matchIndex++){
      const m=matches[matchIndex];
      if(!m.date||!m.team_a||!m.team_b||!m.pref_a||!m.pref_b||!Number.isFinite(m.score_a)||!Number.isFinite(m.score_b))continue;
      const a=getOrCreateSchool(map,m.team_a,m.pref_a,m.joint_a,ctx.initial),b=getOrCreateSchool(map,m.team_b,m.pref_b,m.joint_b,ctx.initial);
      addSchoolArea(a,m.pref_a,m.tournament);addSchoolArea(b,m.pref_b,m.tournament);
      const type=effectiveTournamentType(m),year=Number(String(m.date||'').slice(0,4));
      const autumnYear=isAutumnType(type)&&Number.isInteger(year)?year:null;
      const autumnFirstA=autumnYear!==null&&!a.autumnSeasonYears.has(autumnYear);
      const autumnFirstB=autumnYear!==null&&!b.autumnSeasonYears.has(autumnYear);
      if(autumnFirstA)a.autumnSeasonYears.add(autumnYear);
      if(autumnFirstB)b.autumnSeasonYears.add(autumnYear);

      const preRegressionFromA=a.rating,preRegressionFromB=b.rating;
      const preTransitionsA=applyMissingTransitionsBeforeMatch(a,m,ctx),preTransitionsB=applyMissingTransitionsBeforeMatch(b,m,ctx);
      const preRegressionToA=a.rating,preRegressionToB=b.rating;

      const beforeA=a.rating,beforeB=b.rating,eA=expectation(beforeA,beforeB,ctx.divisor); let rA=.5,rB=.5,cA='D',cB='D';
      if(m.score_a>m.score_b){rA=1;rB=0;cA='W';cB='L';a.wins++;b.losses++;}else if(m.score_a<m.score_b){rA=0;rB=1;cA='L';cB='W';a.losses++;b.wins++;}else{a.draws++;b.draws++;}
      const k=inferK(m,ctx),dA=k*(rA-eA),dB=k*(rB-(1-eA)); a.rating+=dA;b.rating+=dB;a.lastDelta=dA;b.lastDelta=dB;
      const matchAfterA=a.rating,matchAfterB=b.rating;

      const lastSummerA=isSummerType(type)&&Number.isInteger(year)&&lastSummerIndex.get(`${a.key}|${year}`)===matchIndex;
      const lastSummerB=isSummerType(type)&&Number.isInteger(year)&&lastSummerIndex.get(`${b.key}|${year}`)===matchIndex;
      const postRegressionFromA=a.rating,postRegressionFromB=b.rating;
      const postTransitionsA=lastSummerA?applySummerTransitionAfterMatch(a,year,ctx):0;
      const postTransitionsB=lastSummerB?applySummerTransitionAfterMatch(b,year,ctx):0;
      const postRegressionToA=a.rating,postRegressionToB=b.rating;

      const transitionCountA=preTransitionsA+postTransitionsA,transitionCountB=preTransitionsB+postTransitionsB;
      const gameNumberA=a.games.length+1,gameNumberB=b.games.length+1;
      if(preTransitionsA>0)a.history.push({date:m.date,rating:preRegressionToA,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:preTransitionsA,regressionFrom:preRegressionFromA,regressionTo:preRegressionToA,regressionTiming:'before_match',gameNumber:a.games.length,tournamentType:type});
      if(preTransitionsB>0)b.history.push({date:m.date,rating:preRegressionToB,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:preTransitionsB,regressionFrom:preRegressionFromB,regressionTo:preRegressionToB,regressionTiming:'before_match',gameNumber:b.games.length,tournamentType:type});
      a.history.push({date:m.date,rating:matchAfterA,delta:dA,opponent:b.name,matchId:m.id,eventType:'match',newTeamTransitions:0,matchAfter:matchAfterA,isAutumnFirstGame:autumnFirstA,tournamentType:type,gameNumber:gameNumberA});
      b.history.push({date:m.date,rating:matchAfterB,delta:dB,opponent:a.name,matchId:m.id,eventType:'match',newTeamTransitions:0,matchAfter:matchAfterB,isAutumnFirstGame:autumnFirstB,tournamentType:type,gameNumber:gameNumberB});
      if(postTransitionsA>0)a.history.push({date:m.date,rating:postRegressionToA,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:postTransitionsA,regressionFrom:postRegressionFromA,regressionTo:postRegressionToA,regressionTiming:'after_summer_final',gameNumber:gameNumberA,tournamentType:type});
      if(postTransitionsB>0)b.history.push({date:m.date,rating:postRegressionToB,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:postTransitionsB,regressionFrom:postRegressionFromB,regressionTo:postRegressionToB,regressionTiming:'after_summer_final',gameNumber:gameNumberB,tournamentType:type});
      a.games.push({match:m,result:cA,opponent:b.name,opponentPref:b.pref,opponentKey:b.key,scored:m.score_a,allowed:m.score_b,before:beforeA,matchAfter:matchAfterA,after:matchAfterA,delta:dA,newTeamTransitions:transitionCountA,preNewTeamTransitions:preTransitionsA,postNewTeamTransitions:postTransitionsA,regressionFrom:transitionCountA?(preTransitionsA?preRegressionFromA:postRegressionFromA):null,regressionTo:transitionCountA?(postTransitionsA?postRegressionToA:preRegressionToA):null,isAutumnFirstGame:autumnFirstA});
      b.games.push({match:m,result:cB,opponent:a.name,opponentPref:a.pref,opponentKey:a.key,scored:m.score_b,allowed:m.score_a,before:beforeB,matchAfter:matchAfterB,after:matchAfterB,delta:dB,newTeamTransitions:transitionCountB,preNewTeamTransitions:preTransitionsB,postNewTeamTransitions:postTransitionsB,regressionFrom:transitionCountB?(preTransitionsB?preRegressionFromB:postRegressionFromB):null,regressionTo:transitionCountB?(postTransitionsB?postRegressionToB:preRegressionToB):null,isAutumnFirstGame:autumnFirstB});
    }
    const schools=[...map.values()].sort((x,y)=>y.rating-x.rating||x.name.localeCompare(y.name,'ja'));
    schools.forEach((s,i)=>{s.allRank=i+1;s.form=s.games.slice(-5).map(g=>g.result).join('');s.firstGameDate=s.history[0]?.date||null;});
    const byPref=new Map();for(const school of schools){if(school.isJoint)continue;if(!byPref.has(school.pref))byPref.set(school.pref,[]);byPref.get(school.pref).push(school);}
    for(const group of byPref.values())group.sort((a,b)=>b.rating-a.rating||a.name.localeCompare(b.name,'ja')).forEach((school,i)=>school.prefRank=i+1);
    const publicSchools=schools.filter(s=>s.rating>=ctx.publicMin);
    publicSchools.forEach((s,i)=>s.publicRank=i+1);
    schools.forEach(s=>{s.rank=s.publicRank??null;});
    return {matches,map,schools,publicSchools};
  }

  // ---------- 学校別の詳細データ（data/schools/*.json） ----------
  // 学校ページを開いたとき、全試合（数MB）を読み込まずに、その学校の試合とレーティング推移だけを読むためのファイル。
  // build-static.mjs が作り、app.js が読む。ファイル名は学校キーから決まる短い文字列。
  const DETAIL_VERSION = 1;
  // 53ビットの文字列ハッシュ（cyrb53）。ブラウザでも Node.js でも同じ値になる
  function hashString(str,seed=0){
    let h1=0xdeadbeef^seed,h2=0x41c6ce57^seed;
    for(let i=0,ch;i<str.length;i++){ch=str.charCodeAt(i);h1=Math.imul(h1^ch,2654435761);h2=Math.imul(h2^ch,1597334677);}
    h1=Math.imul(h1^(h1>>>16),2246822507);h1^=Math.imul(h2^(h2>>>13),3266489909);
    h2=Math.imul(h2^(h2>>>16),2246822507);h2^=Math.imul(h1^(h1>>>13),3266489909);
    return 4294967296*(2097151&h2)+(h1>>>0);
  }
  function schoolDetailPath(key){return `data/schools/${hashString(String(key)).toString(36)}.json`;}
  // レーティングの値は丸めずに入れる（全試合から計算したときと同じ表示になるように）
  const num=v=>(v===null||v===undefined||!Number.isFinite(Number(v)))?null:Number(v);
  // 1試合1行の配列にする。並び：
  //   0日付 1大会名 2ラウンド 3大会区分 4K値 5出典URL 6結果(W/L/D) 7相手校 8相手の都道府県 9自校得点 10相手得点 11秋の初戦(1/0)
  //   （レーティング公開校のみ）12試合前 13試合後 14増減 15試合前の世代交代回数 16その前の値 17試合後の世代交代回数 18回帰後の値
  function packSchoolDetail(school,{builtAt,includeRatings,ctx}){
    const games=school.games.map(g=>{
      const m=g.match,row=[m.date,m.tournament||'',m.stage||'',effectiveTournamentType(m)||'',inferK(m,ctx),m.source_url||'',g.result,g.opponent,g.opponentPref,g.scored,g.allowed,g.isAutumnFirstGame?1:0];
      if(includeRatings){
        const pre=Number(g.preNewTeamTransitions)||0,post=Number(g.postNewTeamTransitions)||0;
        row.push(num(g.before),num(g.matchAfter),num(g.delta),pre,pre?num(g.regressionFrom):null,post,post?num(g.regressionTo):null);
      }
      return row;
    });
    return {v:DETAIL_VERSION,key:school.key,built_at:builtAt,ratings:includeRatings?1:0,games};
  }
  // packSchoolDetail の逆。buildRatings と同じ形の games / history を作る（中身が合わなければ null）
  function unpackSchoolDetail(json,{key,builtAt}={}){
    if(!json||json.v!==DETAIL_VERSION||!Array.isArray(json.games))return null;
    if(key!==undefined&&json.key!==key)return null;
    if(builtAt!==undefined&&Date.parse(json.built_at)!==Date.parse(builtAt))return null;
    const withRatings=json.ratings===1,games=[],history=[];
    for(const row of json.games){
      if(!Array.isArray(row)||row.length<12)return null;
      const [date,tournament,stage,type,k,sourceUrl,result,opponent,opponentPref,scored,allowed,autumnFirst]=row;
      const match={date,tournament,tournament_original:tournament,stage,tournament_type:type||null,k,source_url:sourceUrl||null};
      const game={match,result,opponent,opponentPref,opponentKey:schoolKey(opponent,opponentPref),scored,allowed,isAutumnFirstGame:autumnFirst===1};
      if(withRatings){
        const [before,matchAfter,delta,pre,preFrom,post,postTo]=row.slice(12);
        const gameNumber=games.length+1,transitions=(pre||0)+(post||0);
        if(pre>0)history.push({date,rating:before,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:pre,regressionFrom:preFrom,regressionTo:before,regressionTiming:'before_match',gameNumber:games.length,tournamentType:type||null});
        history.push({date,rating:matchAfter,delta,opponent,matchId:null,eventType:'match',newTeamTransitions:0,matchAfter,isAutumnFirstGame:autumnFirst===1,tournamentType:type||null,gameNumber});
        if(post>0)history.push({date,rating:postTo,delta:0,opponent:null,matchId:null,eventType:'regression',newTeamTransitions:post,regressionFrom:matchAfter,regressionTo:postTo,regressionTiming:'after_summer_final',gameNumber,tournamentType:type||null});
        Object.assign(game,{before,matchAfter,after:matchAfter,delta,newTeamTransitions:transitions,preNewTeamTransitions:pre||0,postNewTeamTransitions:post||0,regressionFrom:transitions?(pre?preFrom:matchAfter):null,regressionTo:transitions?(post?postTo:before):null});
      }
      games.push(game);
    }
    return {games,history,withRatings};
  }

  // ---------- 全試合データ（data/matches-compact.json） ----------
  // 順位推移・過去の日付のランキングなどで使う全試合のファイル。そのまま JSON にすると 25MB を超えるため、
  // 同じ文字列（日付・大会名・学校名・出典URLなど）を辞書にまとめ、列ごとの番号の配列で持つ（約5分の1になる）。
  // 行は compareMatches の順（＝計算する順）に並べて書くので、created_at と id は入れない。
  // unpackMatches は並び順を created_at の代わりに入れるため、読み込んだ側で並べ直しても同じ順になる。
  // 試合ID は修正提案を送るときだけ使うので、別ファイル（data/match-ids.json。同じ並び）に分ける。
  const MATCHES_FORMAT = 'matches-compact-1';
  const MATCH_IDS_FORMAT = 'match-ids-1';
  // 列名 → 使う辞書の名前（両チームの学校名・都道府県は同じ辞書を使う）
  const MATCH_DICT_COLUMNS = Object.freeze({date:'date',tournament:'tournament',tournament_type:'tournament_type',stage:'stage',team_a:'team',pref_a:'pref',team_b:'team',pref_b:'pref',source_url:'source_url'});
  const MATCH_NUMBER_COLUMNS = Object.freeze(['score_a','score_b','k']);
  // sortedMatches：compareMatches で並べた試合の配列（Supabase の matches の行）
  function packMatches(sortedMatches,builtAt){
    const dict={},index={},cols={};
    for(const name of new Set(Object.values(MATCH_DICT_COLUMNS))){dict[name]=[];index[name]=new Map();}
    for(const col of [...Object.keys(MATCH_DICT_COLUMNS),...MATCH_NUMBER_COLUMNS])cols[col]=[];
    // 空欄（null・空文字）は -1
    const ref=(name,value)=>{
      if(value===null||value===undefined||value==='')return -1;
      const s=String(value);let i=index[name].get(s);
      if(i===undefined){i=dict[name].length;dict[name].push(s);index[name].set(s,i);}
      return i;
    };
    const numberOrNull=v=>(v===null||v===undefined||v==='')?null:Number(v);
    for(const m of sortedMatches){
      for(const [col,name] of Object.entries(MATCH_DICT_COLUMNS))cols[col].push(ref(name,m[col]));
      for(const col of MATCH_NUMBER_COLUMNS)cols[col].push(numberOrNull(m[col]));
    }
    return {format:MATCHES_FORMAT,built_at:builtAt??null,match_count:sortedMatches.length,dict,cols};
  }
  // packMatches の逆。matches の行と同じ形の配列を返す（形式・時点・件数が合わなければ null）
  // id は null、created_at は並び順（0埋めの番号）、static_index は data/match-ids.json の位置
  function unpackMatches(json,{builtAt}={}){
    if(!json||json.format!==MATCHES_FORMAT||!json.dict||!json.cols)return null;
    if(builtAt!==undefined&&Date.parse(json.built_at)!==Date.parse(builtAt))return null;
    const n=Number(json.match_count);if(!Number.isInteger(n)||n<0)return null;
    const {dict,cols}=json;
    for(const name of new Set(Object.values(MATCH_DICT_COLUMNS)))if(!Array.isArray(dict[name]))return null;
    for(const col of [...Object.keys(MATCH_DICT_COLUMNS),...MATCH_NUMBER_COLUMNS])if(!Array.isArray(cols[col])||cols[col].length!==n)return null;
    const pick=(name,i)=>(Number.isInteger(i)&&i>=0)?(dict[name][i]??null):null;
    const width=String(Math.max(0,n-1)).length,rows=new Array(n);
    for(let i=0;i<n;i++){
      rows[i]={id:null,date:pick('date',cols.date[i]),tournament:pick('tournament',cols.tournament[i]),tournament_type:pick('tournament_type',cols.tournament_type[i]),stage:pick('stage',cols.stage[i]),
        team_a:pick('team',cols.team_a[i]),pref_a:pick('pref',cols.pref_a[i]),score_a:cols.score_a[i],team_b:pick('team',cols.team_b[i]),pref_b:pick('pref',cols.pref_b[i]),score_b:cols.score_b[i],
        k:cols.k[i],source_url:pick('source_url',cols.source_url[i]),created_at:String(i).padStart(width,'0'),static_index:i};
    }
    return rows;
  }

  // ---------- 学校の検索 ----------
  // 「智弁」で「智辯和歌山」、「早稲田実業」で「早稲田実」、「高松商業高校」で「高松商」が見つかるように、
  // 学校名の書き方をそろえてから比べる。検索でだけ使い、表示する名前・学校キー・計算には使わない
  const REGION_PREFS = Object.freeze({
    '東北':['青森','岩手','宮城','秋田','山形','福島'],
    '関東':['茨城','栃木','群馬','埼玉','千葉','東京','神奈川'],
    '甲信越':['山梨','長野','新潟'],
    '北陸':['富山','石川','福井'],
    '東海':['岐阜','静岡','愛知','三重'],
    '中部':['新潟','富山','石川','福井','山梨','長野','岐阜','静岡','愛知','三重'],
    '関西':['滋賀','京都','大阪','兵庫','奈良','和歌山','三重'],
    '近畿':['滋賀','京都','大阪','兵庫','奈良','和歌山'],
    '中国':['鳥取','島根','岡山','広島','山口'],
    '四国':['徳島','香川','愛媛','高知'],
    '九州':['福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄'],
    '九州・沖縄':['福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄'],
    '九州沖縄':['福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄'],
    '中国四国':['鳥取','島根','岡山','広島','山口','徳島','香川','愛媛','高知']
  });
  // 旧字体・異体字 → 新字体（1文字目を2文字目に読み替える）。ヶ・が・ノ・之 の書き分けもそろえる
  const SEARCH_CHARS = new Map(('辯弁 辨弁 應応 國国 學学 龍竜 澤沢 髙高 﨑崎 嵜崎 櫻桜 廣広 眞真 瀧滝 邊辺 邉辺 齋斎 齊斎 斉斎 嶋島 嶌島 條条 榮栄 藝芸 壽寿 惠恵 圓円 濱浜 濵浜 實実 樂楽 關関 會会 '
    +'聲声 靜静 德徳 敎教 彌弥 鷗鴎 舘館 曾曽 藏蔵 豐豊 繩縄 縣県 黑黒 冨富 埜野 礒磯 峯峰 嶽岳 萬万 臺台 鐵鉄 鹽塩 淨浄 寶宝 靈霊 覺覚 來来 團団 經経 攝摂 恆恒 穗穂 遙遥 槇槙 籠篭 薗園 檜桧 附付 '
    +'與与 兩両 獨独 發発 禮礼 稻稲 綠緑 總総 舊旧 蘆芦 處処 螢蛍 轉転 鄕郷 醫医 鎭鎮 顯顕 驛駅 麥麦 黃黄 溫温 滿満 濟済 廳庁 燈灯 ヶケ がケ ノの 之の 乃の').split(' ').map(pair=>[...pair]));
  // 大学名の略し方（「大学→大」「工業→工」などをそろえた後で比べる）
  const SEARCH_SHORT = Object.entries({'日本体育大':'日体大','大阪体育大':'大体大','大阪商大':'大商大','大阪教育大':'大教大','大阪電気通信大':'大阪電通大','京都外国語大':'京都外大','京都教育大':'京都教大','九州産大':'九産大','愛知工大':'愛工大','愛知産大':'愛産大','東京農大':'東農大','名古屋経大':'名経大','東日本国際大':'東日大','長崎総合科学大':'長崎総大','奈良女子大':'奈女大','日本工大':'日工大','東京都市大':'都市大','専修大':'専大','中央大':'中大','明治大':'明大','早稲田大':'早大','拓殖大':'拓大','駒沢大':'駒大','近畿大':'近大','関西大':'関大','西日本短大':'西短大','名古屋大':'名大','愛媛大':'愛大','関東学園大':'関学大','高崎経大':'高経大'});
  const searchFormCache = new Map();
  // 比べる形は3つ：①字体だけをそろえる ②学校名の略し方もそろえる ③さらに「付」を除く（「東海大付属相模」と「東海大相模」）
  function schoolSearchForms(value){
    const raw=String(value??'');
    let forms=searchFormCache.get(raw);
    if(!forms){
      const plain=[...normalizeSearchText(raw).replace(/\s/g,'')].map(c=>SEARCH_CHARS.get(c)||c).join('');
      let short=plain.replace(/(?:工業)?高等専門学校|工業高専/g,'高専').replace(/高等学校|高校/g,'')
        .replace(/日本大学/g,'日大').replace(/大学/g,'大').replace(/付属/g,'付')
        .replace(/実業/g,'実').replace(/([商工農])業/g,'$1').replace(/([商工])科大/g,'$1大').replace(/産業大/g,'産大').replace(/経済大/g,'経大')
        .replace(/(.)第(?=[一二三四五六七八九十])/g,'$1').replace(/([都道府県市区町村])立/g,'$1');
      for(const [long,abbr] of SEARCH_SHORT)short=short.split(long).join(abbr);
      forms=[plain,short,short.replace(/付/g,'')];
      if(searchFormCache.size>20000)searchFormCache.clear();
      searchFormCache.set(raw,forms);
    }
    return forms;
  }
  // 学校名と検索語の近さ：0＝一致、1＝先頭が一致、2＝含む、3＝一致しない
  function searchFormsTier(n,q){
    let best=3;
    for(let i=0;i<3;i++){
      // 「大学」だけの検索を「大」に縮めて、「大」の付く学校をすべて出さない
      if(!q[i]||(i&&q[i]==='大')||(i===2&&q[i].length<3))continue;
      const tier=n[i]===q[i]?0:n[i].startsWith(q[i])?1:n[i].includes(q[i])?2:3;
      if(tier<best)best=tier;
    }
    return best;
  }
  function schoolNameSearchTier(name,query){return searchFormsTier(schoolSearchForms(name),schoolSearchForms(query));}
  // 旧校名・別表記（学校名の辞書に登録した名前。「神戸村野工」→ 彩星工科 など）でも、いまの学校を探せるようにする。
  // 学校の一覧を読み込んだ側（app.js・site-search.js）が「学校キー → 名前の一覧」を登録する
  let searchAliases=new Map();
  function setSearchAliases(map){searchAliases=map;}
  // 辞書から登録用の一覧を作る。字体や略し方が違うだけで、学校名のままでも一致するものは除く
  function buildSearchAliases(masters,variants){
    const targets=new Map(),map=new Map();
    const add=(target,name)=>{
      const alias=String(name??'').trim();if(!target?.display_name||!alias)return;
      const key=schoolKey(target.display_name,target.prefecture),names=map.get(key)||[];
      if([target.display_name,...names].some(n=>schoolNameSearchTier(n,alias)===0))return;
      map.set(key,[...names,alias]);
    };
    for(const m of masters||[]){const target=schoolTargetFromMaster(m);targets.set(String(m.id),target);add(target,m.official_name);}
    for(const v of variants||[])add(targets.get(String(v.school_id??'')),v.name);
    return map;
  }
  // 学校の旧校名・別表記のうち、検索語にいちばん近いもの（[近さ, 名前]。無ければ [3, '']）
  const NO_ALIAS=[3,''];
  function nearestAlias(school,forms){
    const names=searchAliases.get(school.key);if(!names)return NO_ALIAS;
    return names.reduce((best,name)=>{const tier=searchFormsTier(schoolSearchForms(name),forms);return tier<best[0]?[tier,name]:best;},NO_ALIAS);
  }
  // 学校名と旧校名・別表記を合わせた近さ。旧校名・別表記は、同じ近さの学校名より後に並ぶよう 0.5 足す
  function nameOrAliasTier(school,forms){return Math.min(searchFormsTier(schoolSearchForms(school.name),forms),nearestAlias(school,forms)[0]+.5);}
  // 学校と名前（検索語の全体）の近さ。0＝学校名と一致、0.5＝旧校名・別表記と一致、1以上＝一致しない
  function schoolSearchTier(school,query){return nameOrAliasTier(school,schoolSearchForms(query));}
  // 検索語を、学校ごとに比べやすい形にしておく。空白で区切ると、すべてに当てはまる学校だけになる（「横浜 神奈川」など）
  function compileSchoolSearch(q){
    return normalizeSearchText(q).split(' ').filter(Boolean).map(term=>{
      // 地域名でも探せる（「東海」「東海地区」「九州地方」など）。「東海大相模」のように地域名で始まる学校名で、その地域の学校をすべて出さない
      const region=term.replace(/(?:地区|地方|地域|エリア)$/,'');
      const regionPrefs=new Set(region?Object.entries(REGION_PREFS).filter(([name])=>name.includes(region)).flatMap(([,prefs])=>prefs):[]);
      // 「神奈川県」「東京都」のように都道府県名に「県・都・府」を付けても探せる
      return {term,forms:schoolSearchForms(term),prefBase:/^(.{2,3})[都府県]$/.exec(term)?.[1]||'',regionPrefs};
    });
  }
  // 学校と検索語1つの近さ。3未満＝学校名か旧校名・別表記が当てはまった、3＝都道府県・地域だけが当てはまった、4＝当てはまらない
  // 都道府県・地域の名前で探したときは、旧校名・別表記を見ない（「京都」で、旧表記が「京都海洋」の学校を先に並べない）
  function searchTermTier(school,t,withAliases=true){
    const own=searchFormsTier(schoolSearchForms(school.name),t.forms),pref=String(school.pref??'');
    if(pref.includes(t.term)||pref===t.prefBase||t.regionPrefs.has(pref))return own;
    for(const area of school.areas||[])if(String(area).includes(t.term))return own;
    const tier=withAliases?nameOrAliasTier(school,t.forms):own;
    return tier<3?tier:4;
  }
  // school は { key, name, pref, areas }。学校名（旧校名・別表記を含む）・都道府県・地域のどれかに当てはまるか（検索語が空なら true）
  function schoolMatchesSearch(school,q){return compileSchoolSearch(q).every(t=>searchTermTier(school,t)<4);}
  // そのままでは見つからないとき、「横浜高」の「高」や「神奈川県立〇〇」の「神奈川県立」を外して探し直す。見つからなければ null
  // 旧校名・別表記は、学校名ではどの形でも見つからないときだけ見る（「池田高」を、「池田高校辻校」に当てずに「池田」で探す）
  function resolveSchoolQuery(list,q){
    const base=normalizeSearchText(q),noHigh=v=>v.replace(/(?:高等学校|高校|高)$/,''),noFounder=v=>v.replace(/^.{0,4}?[都道府県市区町村私]立/,'');
    const queries=[...new Set([base,noHigh(base),noFounder(base),noFounder(noHigh(base))])].filter(Boolean).map(query=>[query,compileSchoolSearch(query)]);
    for(const withAliases of [false,true])for(const [query,terms] of queries){
      if(list.some(s=>terms.every(t=>searchTermTier(s,t,withAliases)<4)))return query;
    }
    return null;
  }
  // 検索結果。学校名が一致 → 先頭が一致 → 含む → 都道府県・地域で一致の順（同じ段の中は、学校名 → 旧校名・別表記の順で、あとは list の並びのまま）
  // nameOnly：都道府県・地域だけで当てはまった学校を除く
  function searchSchools(list,q,nameOnly=false){
    const query=resolveSchoolQuery(list,q);if(!query)return [];
    const terms=compileSchoolSearch(query),hits=[];
    // 「高」や「〇〇立」を外して探すときも、外す前の検索語が旧校名・別表記と一致する学校は先頭に出す（「市立高津」→ 高津（神奈川））
    const full=query===normalizeSearchText(q)?null:schoolSearchForms(q);
    list.forEach((s,i)=>{
      let tier=3;
      for(const t of terms){const near=searchTermTier(s,t);if(near>3)return;if(near<tier)tier=near;}
      if(full&&nameOrAliasTier(s,full)<1)tier=-1;
      if(tier<3||!nameOnly)hits.push([tier,i,s]);
    });
    return hits.sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(x=>x[2]);
  }
  // 検索結果に添える名前（「彩星工科 別名：神戸村野工」）。学校名ではなく旧校名・別表記で見つかった学校のときだけ返す
  function matchedSearchAlias(school,q){
    const query=searchAliases.has(school.key)?resolveSchoolQuery([school],q):null;if(!query)return '';
    const byAlias=compileSchoolSearch(query).find(t=>searchTermTier(school,t,false)>3);
    return byAlias?nearestAlias(school,byAlias.forms)[1]:'';
  }

  const api = Object.freeze({
    TOURNAMENT_TYPES, DEFAULT_K_SETTINGS, AUTUMN_TYPES, SUMMER_TYPES,
    ratingConfig, kSettingsFromRows, kForType, retentionRateFrom,
    normalizeSearchText, normalizeJointName, canonicalPref, canonicalTournament, schoolKey,
    schoolNameLookupKey, schoolTargetFromMaster, buildSchoolNameMap, resolveTeamIdentity,
    isKoshienFinalStage, inferTournamentTypeLegacy, effectiveTournamentType, inferK, isAutumnType, isSummerType, expectation, WIN_DIVISORS, winProbability,
    normalizeMatch, compareMatches, buildRatings,
    hashString, schoolDetailPath, packSchoolDetail, unpackSchoolDetail,
    MATCHES_FORMAT, MATCH_IDS_FORMAT, packMatches, unpackMatches,
    REGION_PREFS, setSearchAliases, buildSearchAliases, schoolSearchTier, schoolMatchesSearch, resolveSchoolQuery, searchSchools, matchedSearchAlias
  });
  root.KokoyakyuRatingCore = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
