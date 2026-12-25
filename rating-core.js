/*
  高校野球レーティング - レーティング計算の共通部品

  サイト本体（app.js）と、GitHub Actions のページ生成（build-static.mjs）の両方がこのファイルの計算を使います。
  学校の検索（表記の違いを同じとみなす比べ方）もここにあり、app.js と学校ページなどの検索欄（site-search.js）が使います。
  計算方法（Glicko の式と数字・新チーム移行・都道府県と地区の水準・学校名の読み替えなど）を変えるときは、このファイルを直してください。
  app.js と build-static.mjs の両方に同じ変更が反映されます。計算の結果が変わる直し方をしたら、RATING_VERSION を1つ上げてください。

  使い方
  - ブラウザ：index.html で app.js より前に読み込み、window.KokoyakyuRatingCore から使う
  - Node.js ：import './rating-core.js' の後、globalThis.KokoyakyuRatingCore から使う
*/
(function (root) {
  'use strict';

  // 計算方法の版。計算の結果が変わる直し方をしたら1つ上げる。
  // 公開用に保存した集計（rating_cache_meta.cache_version）の版がこれより古いあいだは、build-static.mjs が自分で計算した値を公開する
  const RATING_VERSION = 3;

  // 大会区分（大会タグ）
  const TOURNAMENT_TYPES = Object.freeze({
    autumn_qualifier: {label:'秋季大会予選'},
    autumn_regional: {label:'秋季大会地区大会'},
    meiji_jingu: {label:'明治神宮大会'},
    spring_koshien_early: {label:'春の甲子園 1回戦〜準々決勝'},
    spring_koshien_final: {label:'春の甲子園 準決勝・決勝'},
    spring_qualifier: {label:'春季大会予選'},
    spring_regional: {label:'春季大会地区大会'},
    summer_qualifier: {label:'夏の甲子園予選'},
    summer_main_early: {label:'夏の甲子園本戦 1回戦〜準々決勝'},
    summer_main_final: {label:'夏の甲子園本戦 準決勝・決勝'},
    kokuspo: {label:'国民スポーツ大会'}
  });
  const AUTUMN_TYPES = ['autumn_qualifier','autumn_regional','meiji_jingu'];
  const SUMMER_TYPES = ['summer_qualifier','summer_main_early','summer_main_final'];
  const SPRING_SUMMER_TYPES = ['spring_koshien_early','spring_koshien_final','spring_qualifier','spring_regional','summer_qualifier','summer_main_early','summer_main_final'];

  // センバツの地区区分。レーティングの「地区の水準」と、地区別上位校のページで使う
  const SENBATSU_REGIONS = Object.freeze([
    ['北海道', ['北海道']],
    ['東北', ['青森','岩手','宮城','秋田','山形','福島']],
    ['関東', ['茨城','栃木','群馬','埼玉','千葉','神奈川','山梨']],
    ['東京', ['東京']],
    ['北信越', ['新潟','富山','石川','福井','長野']],
    ['東海', ['岐阜','静岡','愛知','三重']],
    ['近畿', ['滋賀','京都','大阪','兵庫','奈良','和歌山']],
    ['中国', ['鳥取','島根','岡山','広島','山口']],
    ['四国', ['徳島','香川','愛媛','高知']],
    ['九州', ['福岡','佐賀','長崎','熊本','大分','宮崎','鹿児島','沖縄']]
  ]);
  const REGION_OF_PREF = new Map(SENBATSU_REGIONS.flatMap(([region,prefs])=>prefs.map(pref=>[pref,region])));
  function senbatsuRegion(pref){return REGION_OF_PREF.get(pref)??pref;}

  // ---------- 設定 ----------
  // レーティング計算の数字。変えたら、index.html の「計算方法」と README の説明も直す
  // 2021年7月〜2024年6月の試合の予想がよく当たるように決め、2024年7月以降の試合で確かめた（測り直すときは sh tools/backtest.sh）
  const RATING_NUMBERS = Object.freeze({
    initial: 1500,       // 全国の平均。毎年ここに合わせ直す
    initialRd: 350,      // はじめて記録に出てきた学校の RD（Glicko の標準の値）。RD はこれより大きくしない
    newTeamRd: 80,       // 新チームに代わるたびに広げる RD
    jointInitial: 1000,  // 合同チームのはじめのレーティング
    prefRd: 30,          // 都道府県の水準の、はじめの RD
    prefYearlyRd: 10,    // 都道府県の水準の RD を、1年ごとに広げる量
    regionRd: 60,        // 地区の水準の、はじめの RD
    regionYearlyRd: 20,  // 地区の水準の RD を、1年ごとに広げる量
    levelTop: 8,         // 都道府県どうしの水準を比べるときに見る、上位の学校の数
    levelPull: 0.1       // 上位校の平均を、1年ごとに全国の平均へ近づける割合
  });
  // 上の数字と、レーティングを公開する下限（config.js の publicRatingMin。無ければ 1500）
  function ratingConfig(appConfig){return {...RATING_NUMBERS,publicMin:Number(appConfig?.publicRatingMin??1500)};}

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

  // ---------- 大会区分 ----------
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
  function isAutumnType(type){return AUTUMN_TYPES.includes(type);}
  function isSummerType(type){return SUMMER_TYPES.includes(type);}

  // ---------- Glicko の式 ----------
  // 学校ごとに、レーティングと RD（レーティングの不確かさ。標準偏差）を持ち、1試合ごとに両方を直す
  // ・RD が大きい学校（試合が少ない学校、新チームになったばかりの学校）ほど、1試合で大きく動く。年間の試合数が少なくても、多い学校と同じように実力の位置へ近づける
  // ・相手の RD が大きいほど、相手の強さがはっきりしないので、動く量は小さい
  // 式の中では、RD の2乗（variance）で計算する
  const GLICKO_Q = Math.LN10/400;
  function glickoG(variance){return 1/Math.sqrt(1+3*GLICKO_Q*GLICKO_Q*variance/(Math.PI*Math.PI));}
  // レーティングの差（自校 − 相手）と RD の2乗から、勝つ見込み（0〜1）を出す
  function glickoExpect(diff,variance){return 1/(1+Math.exp(-GLICKO_Q*glickoG(variance)*diff));}
  // 1試合の結果（score：勝ち1・引き分け0.5・負け0）による、レーティングの変化（delta）と、試合後の RD の2乗（variance）
  function glickoUpdate(diff,variance,opponentVariance,score){
    const g=glickoG(opponentVariance),e=glickoExpect(diff,opponentVariance),next=1/(1/variance+GLICKO_Q*GLICKO_Q*g*g*e*(1-e));
    return {delta:GLICKO_Q*g*(score-e)*next,variance:next};
  }

  // ---------- 学校の力と、都道府県・地区の水準 ----------
  // レーティング ＝ 1500 ＋ 学校の力 ＋ 都道府県の水準 ＋ 地区の水準。3つとも、値（value）と RD の2乗（variance）を持つ
  // 県内の試合だけを見ていても、県ごとのレベルの差は分からない。そこで、県をまたぐ試合の結果は都道府県の水準にも（地区もまたぐ試合なら地区の水準にも）分けて反映し、
  // その都道府県・地区の全校のレーティングを一緒に動かす。全国大会に出ていない学校も、同じ県の代表校の結果に合わせて動く
  function ratingPart(value,rd){return {value,variance:rd*rd};}
  // 2校の対戦で比べる部分の数：同じ都道府県なら1（学校の力だけ）、同じ地区なら2（都道府県の水準まで）、違う地区なら3（地区の水準まで）
  // 同じ都道府県の水準は、両校に同じだけ入っていて打ち消し合うので、県内の試合では動かさない
  function tiersInPlay(prefA,prefB){return prefA===prefB?1:senbatsuRegion(prefA)===senbatsuRegion(prefB)?2:3;}
  function schoolParts(school,tiers=3){return [school.power,...school.level.parts].slice(0,tiers);}
  function totalVariance(parts){return parts.reduce((sum,p)=>sum+p.variance,0);}
  function currentRating(school,ctx){return schoolParts(school).reduce((sum,p)=>sum+p.value,ctx.initial);}
  // 1試合で動く量を、RD の2乗に比例して各部分に分ける（はっきりしていない部分ほど大きく動く）
  function applyUpdate(parts,{delta,variance}){
    const total=totalVariance(parts),shrink=(total-variance)/(total*total);
    for(const p of parts){p.value+=delta*p.variance/total;p.variance-=p.variance*p.variance*shrink;}
  }
  // 都道府県ごとの水準。parts は [都道府県の水準, 地区の水準]（同じ地区の都道府県は、地区の水準を共有する）
  // dates・values は「1500 ＋ 2つの水準」の移り変わり（日付の古い順。その日の終わりの値）。過去の日付のレーティングを出すのに使う
  function createLevels(ctx){
    const regions=new Map(),levels=new Map();
    const get=pref=>{
      if(!levels.has(pref)){
        const region=senbatsuRegion(pref);
        if(!regions.has(region))regions.set(region,ratingPart(0,ctx.regionRd));
        levels.set(pref,{pref,region,parts:[ratingPart(0,ctx.prefRd),regions.get(region)],dates:[''],values:[ctx.initial]});
      }
      return levels.get(pref);
    };
    for(const pref of REGION_OF_PREF.keys())get(pref);
    return {get,all:()=>[...levels.values()],regionParts:()=>[...regions.values()]};
  }
  function noteLevels(list,date,ctx){
    for(const level of list){
      const value=ctx.initial+totalValue(level.parts),last=level.dates.length-1;
      if(level.dates[last]===date)level.values[last]=value;else{level.dates.push(date);level.values.push(value);}
    }
  }
  function totalValue(parts){return parts.reduce((sum,p)=>sum+p.value,0);}
  // 毎年、その年の最初の秋の試合の前に1回だけ行う。見るのは、前の秋からの1年に公式戦を戦った学校（合同チームを除く）
  function startSeason(schools,levels,year,date,ctx){
    const active=schools.filter(s=>!s.isJoint&&s.lastSeason!==null&&s.lastSeason>=year-1),average=list=>list.reduce((a,b)=>a+b,0)/list.length;
    if(active.length){
      // 1) 都道府県ごとの上位8校の平均を、全国の平均へ1割だけ近づける。県をまたぐ試合は少ないので、水準の見積もりが外れたまま残らないようにする
      const byPref=new Map();for(const s of active){if(!byPref.has(s.level))byPref.set(s.level,[]);byPref.get(s.level).push(currentRating(s,ctx));}
      const tops=[...byPref].map(([level,list])=>[level,average(list.sort((a,b)=>b-a).slice(0,ctx.levelTop))]),mean=average(tops.map(([,top])=>top));
      for(const [level,top] of tops)level.parts[0].value-=ctx.levelPull*(top-mean);
      // 2) 見ている学校の平均が 1500 になるように、全体を同じだけずらす
      const shift=average(active.map(s=>currentRating(s,ctx)))-ctx.initial;
      for(const level of levels.all())level.parts[0].value-=shift;
    }
    // 3) この1年で水準が変わった分として、水準の RD を広げる
    for(const level of levels.all())level.parts[0].variance+=ctx.prefYearlyRd**2;
    for(const part of levels.regionParts())part.variance+=ctx.regionYearlyRd**2;
    noteLevels(levels.all(),date,ctx);
  }
  // 2校が次に対戦するときの見通し。a・b は { rating, rds, pref }（rds は [学校の力, 都道府県の水準, 地区の水準] の RD）
  // chance：a が勝つ確率。change(score)：a から見た結果（勝ち1・引き分け0.5・負け0）ごとの、レーティングの変化 [a, b]
  function matchOutlook(a,b){
    const tiers=tiersInPlay(a.pref,b.pref),variance=s=>s.rds.slice(0,tiers).reduce((sum,rd)=>sum+rd*rd,0),va=variance(a),vb=variance(b),diff=a.rating-b.rating;
    return {chance:glickoExpect(diff,va+vb),change:score=>[glickoUpdate(diff,va,vb,score).delta,glickoUpdate(-diff,vb,va,1-score).delta]};
  }

  // ---------- 新チームへの移行 ----------
  // 3年生が引退して新チームになると、前のチームの成績がどこまで当てはまるか分からなくなる。レーティングはそのまま引き継ぎ、RD を広げて、次の試合から大きく動くようにする
  function transitionTargetYearBeforeMatch(match){
    const type=effectiveTournamentType(match);
    const year=Number(String(match?.date||'').slice(0,4));
    if(!Number.isInteger(year)||year<1900||year>2100||!type)return null;
    if(AUTUMN_TYPES.includes(type))return year;
    if(SPRING_SUMMER_TYPES.includes(type))return year-1;
    return null;
  }
  function varianceAfterTransitions(variance,count,ctx){return Math.min(ctx.initialRd**2,variance+Math.max(0,count)*ctx.newTeamRd**2);}
  function applyMissingTransitionsBeforeMatch(school,match,ctx){
    if(!school)return 0;
    const targetYear=transitionTargetYearBeforeMatch(match);
    if(targetYear===null)return 0;
    if(school.lastTransitionYear===null){school.lastTransitionYear=targetYear;return 0;}
    if(targetYear<=school.lastTransitionYear)return 0;
    const transitions=targetYear-school.lastTransitionYear;
    school.power.variance=varianceAfterTransitions(school.power.variance,transitions,ctx);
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
    school.power.variance=varianceAfterTransitions(school.power.variance,transitions,ctx);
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
  function getOrCreateSchool(map,levels,jointKeys,name,pref,ctx){
    const key=schoolKey(name,pref);
    if(!map.has(key)){
      const home=canonicalPref(pref),isJoint=jointKeys.has(key);
      // 学校の力は、ふつうの学校は 0、合同チームは 1000 − 1500 から始める（はじめのレーティングは、これに都道府県・地区の水準を足したもの）
      map.set(key,{key,name:normalizeJointName(name).name,pref:home,level:levels.get(home),power:ratingPart(isJoint?ctx.jointInitial-ctx.initial:0,ctx.initialRd),rating:null,lastDelta:0,wins:0,losses:0,draws:0,history:[],games:[],isJoint,areas:new Set([String(pref||'').trim()]),lastTransitionYear:null,lastSeason:null,autumnSeasonYears:new Set()});
    }
    return map.get(key);
  }
  function addSchoolArea(school,pref,tournament){
    if(!school)return;const p=String(pref||'').trim(),t=String(tournament||'').replace(/\s+/g,'');
    if(p)school.areas.add(p);
    if(/東京/.test(p)||/東京/.test(t)){school.areas.add('東京');if(/西東京/.test(p)||/西東京/.test(t))school.areas.add('西東京');if(/東東京/.test(p)||/東東京/.test(t))school.areas.add('東東京');}
    if(/北海道/.test(p)||/北海道/.test(t)){school.areas.add('北海道');if(/南北海道/.test(p)||/南北海道/.test(t))school.areas.add('南北海道');if(/北北海道/.test(p)||/北北海道/.test(t))school.areas.add('北北海道');}
  }

  // ---------- レーティング計算 ----------
  // raw：試合の配列（Supabase の matches の行）
  // ctx：ratingConfig の戻り値に、学校名を統一名へ読み替える resolveTeamIdentity(name, pref) を足したもの
  // 全試合を日付の古い順に1試合ずつ反映する。戻り値の schools は、レーティングの高い順
  function buildRatings(raw,ctx){
    const map=new Map(),levels=createLevels(ctx),matches=raw.map(m=>normalizeMatch(m,ctx.resolveTeamIdentity)).sort(compareMatches);
    const lastSummerIndex=new Map(),jointKeys=new Set();
    matches.forEach((m,index)=>{
      // 合同チームかどうかは、はじめのレーティングに関わるので、先に全試合から調べておく（同じ合同チームでも、校名の表記によっては合同と判定できない試合がある）
      if(m.joint_a)jointKeys.add(schoolKey(m.team_a,m.pref_a));
      if(m.joint_b)jointKeys.add(schoolKey(m.team_b,m.pref_b));
      const type=effectiveTournamentType(m),year=Number(String(m.date||'').slice(0,4));
      if(!isSummerType(type)||!Number.isInteger(year))return;
      if(m.team_a&&m.pref_a)lastSummerIndex.set(`${schoolKey(m.team_a,m.pref_a)}|${year}`,index);
      if(m.team_b&&m.pref_b)lastSummerIndex.set(`${schoolKey(m.team_b,m.pref_b)}|${year}`,index);
    });
    let season=null; // いまの新チームの年（最後に秋の試合が始まった年）
    for(let matchIndex=0;matchIndex<matches.length;matchIndex++){
      const m=matches[matchIndex];
      if(!m.date||!m.team_a||!m.team_b||!m.pref_a||!m.pref_b||!Number.isFinite(m.score_a)||!Number.isFinite(m.score_b))continue;
      const type=effectiveTournamentType(m),year=Number(String(m.date||'').slice(0,4));
      const autumnYear=isAutumnType(type)&&Number.isInteger(year)?year:null;
      if(autumnYear!==null&&(season===null||autumnYear>season)){startSeason([...map.values()],levels,autumnYear,m.date,ctx);season=autumnYear;}
      const a=getOrCreateSchool(map,levels,jointKeys,m.team_a,m.pref_a,ctx),b=getOrCreateSchool(map,levels,jointKeys,m.team_b,m.pref_b,ctx);
      const targetYear=transitionTargetYearBeforeMatch(m),sides=[[a,b,m.score_a,m.score_b],[b,a,m.score_b,m.score_a]].map(([school,opponent,scored,allowed])=>{
        addSchoolArea(school,school===a?m.pref_a:m.pref_b,m.tournament);
        const isAutumnFirstGame=autumnYear!==null&&!school.autumnSeasonYears.has(autumnYear);
        if(isAutumnFirstGame)school.autumnSeasonYears.add(autumnYear);
        const preNewTeamTransitions=applyMissingTransitionsBeforeMatch(school,m,ctx);
        if(targetYear!==null)school.lastSeason=targetYear;
        return {school,opponent,scored,allowed,isAutumnFirstGame,preNewTeamTransitions,before:currentRating(school,ctx)};
      });
      // 両校の試合前の値から変化を求めてから、まとめて反映する
      const tiers=tiersInPlay(a.pref,b.pref),variances=sides.map(x=>totalVariance(schoolParts(x.school,tiers)));
      sides.forEach((x,i)=>{
        const diff=x.before-sides[1-i].before;
        x.score=x.scored>x.allowed?1:x.scored<x.allowed?0:.5;
        x.chance=glickoExpect(diff,variances[0]+variances[1]);
        x.update=glickoUpdate(diff,variances[i],variances[1-i],x.score);
      });
      for(const {school,update} of sides){applyUpdate(schoolParts(school,tiers),update);school.lastDelta=update.delta;}
      if(tiers>1)noteLevels(tiers===2?[a.level,b.level]:levels.all().filter(l=>l.region===a.level.region||l.region===b.level.region),m.date,ctx);
      sides.forEach((x,i)=>{
        const {school,opponent,update}=x,after=currentRating(school,ctx),result=x.score===1?'W':x.score===0?'L':'D';
        if(result==='W')school.wins++;else if(result==='L')school.losses++;else school.draws++;
        const lastSummer=isSummerType(type)&&Number.isInteger(year)&&lastSummerIndex.get(`${school.key}|${year}`)===matchIndex;
        const postNewTeamTransitions=lastSummer?applySummerTransitionAfterMatch(school,year,ctx):0;
        // power は、試合後の「学校の力」。過去の日付のレーティング（ratingAtDate）で、その日の水準と足し合わせる
        school.history.push({date:m.date,rating:after,delta:update.delta,power:school.power.value,opponent:opponent.name,isAutumnFirstGame:x.isAutumnFirstGame,gameNumber:school.games.length+1});
        school.games.push({match:m,result,opponent:opponent.name,opponentPref:opponent.pref,opponentKey:opponent.key,scored:x.scored,allowed:x.allowed,before:x.before,after,delta:update.delta,opponentBefore:sides[1-i].before,chance:x.chance,preNewTeamTransitions:x.preNewTeamTransitions,postNewTeamTransitions,isAutumnFirstGame:x.isAutumnFirstGame});
      });
    }
    for(const s of map.values()){
      s.rating=currentRating(s,ctx);
      // 最後の試合のあとに代わった新チームの分も、RD を広げておく（しばらく試合をしていない学校ほど、いまの強さは分からない）
      const missed=season===null||s.lastTransitionYear===null?0:season-s.lastTransitionYear;
      s.rds=[varianceAfterTransitions(s.power.variance,missed,ctx),...s.level.parts.map(p=>p.variance)].map(Math.sqrt);
      s.rd=totalRd(s.rds);
    }
    const schools=[...map.values()].sort((x,y)=>y.rating-x.rating||x.name.localeCompare(y.name,'ja'));
    schools.forEach((s,i)=>{s.allRank=i+1;s.form=s.games.slice(-5).map(g=>g.result).join('');s.firstGameDate=s.history[0]?.date||null;});
    const byPref=new Map();for(const school of schools){if(school.isJoint)continue;if(!byPref.has(school.pref))byPref.set(school.pref,[]);byPref.get(school.pref).push(school);}
    for(const group of byPref.values())group.sort((a,b)=>b.rating-a.rating||a.name.localeCompare(b.name,'ja')).forEach((school,i)=>school.prefRank=i+1);
    const publicSchools=schools.filter(s=>s.rating>=ctx.publicMin);
    publicSchools.forEach((s,i)=>s.publicRank=i+1);
    schools.forEach(s=>{s.rank=s.publicRank??null;});
    // levelRds：都道府県ごとの [都道府県の水準, 地区の水準] の RD
    return {matches,map,schools,publicSchools,levelRds:Object.fromEntries(levels.all().map(l=>[l.pref,l.parts.map(p=>Math.sqrt(p.variance))]))};
  }
  // 学校の力と水準の RD を合わせた、レーティング全体の RD
  function totalRd(rds){return Math.sqrt(rds.reduce((sum,rd)=>sum+rd*rd,0));}
  // その日の試合まで反映したレーティング（まだ試合をしていなければ null）。ほかの学校の試合で都道府県・地区の水準が動いた分も入る
  function ratingAtDate(school,date){
    const upTo=(list,dateOf)=>{let lo=0,hi=list.length-1,at=-1;while(lo<=hi){const mid=(lo+hi)>>1;if(String(dateOf(list[mid]))<=date){at=mid;lo=mid+1;}else hi=mid-1;}return at;};
    const i=upTo(school?.history||[],h=>h.date);
    return i<0?null:school.history[i].power+school.level.values[upTo(school.level.dates,d=>d)];
  }
  // today（「2026-12-25」の形）までの1年間に、公式戦を戦ったか
  function playedInPastYear(school,today){
    const from=`${Number(today.slice(0,4))-1}${today.slice(4)}`;
    return (school?.games||[]).some(g=>{const date=String(g?.match?.date||'');return date>=from&&date<=today;});
  }
  // 公開用に保存する内容。管理画面の再計算（app.js）と、ページの生成（build-static.mjs）の両方が使う
  // ratingRows は学校ごとの行（rating_current の列）、ratingMeta は集計の情報（rating_cache_meta の列）
  function ratingRows(schools,today){
    return schools.map(s=>({
      school_key:s.key,school_name:s.name,prefecture:s.pref,rating:s.rating,last_delta:s.lastDelta,wins:s.wins,losses:s.losses,draws:s.draws,form:s.form,is_joint:s.isJoint,
      all_rank:s.allRank,public_rank:s.publicRank??null,pref_rank:s.prefRank??null,first_game_date:s.firstGameDate,last_game_date:s.games.at(-1)?.match.date??null,active_last_year:playedInPastYear(s,today)
    }));
  }
  function ratingMeta(matches,schools,today,builtAt){
    const single=schools.filter(s=>!s.isJoint),dates=matches.map(m=>m.date).filter(Boolean).sort();
    return {match_count:matches.length,school_count:single.length,active_school_count:single.filter(s=>playedInPastYear(s,today)).length,first_match_date:dates[0]??null,latest_match_date:dates.at(-1)??null,built_at:builtAt,cache_version:RATING_VERSION,is_dirty:false};
  }

  // ---------- 学校別の詳細データ（data/schools/*.json） ----------
  // 学校ページを開いたとき、全試合（数MB）を読み込まずに、その学校の試合とレーティング推移だけを読むためのファイル。
  // build-static.mjs が作り、app.js が読む。ファイル名は学校キーから決まる短い文字列。
  const DETAIL_VERSION = 2;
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
  //   0日付 1大会名 2ラウンド 3大会区分 4出典URL 5結果(W/L/D) 6相手校 7相手の都道府県 8自校得点 9相手得点 10秋の初戦(1/0)
  //   （レーティング公開校のみ）11試合前 12試合後 13増減
  // rating は、いまのレーティング（公開校のみ）。最後の試合のあとに水準が動くと、最後の行の試合後とは少し違う値になる
  function packSchoolDetail(school,{builtAt,includeRatings}){
    const games=school.games.map(g=>{
      const m=g.match,row=[m.date,m.tournament||'',m.stage||'',effectiveTournamentType(m)||'',m.source_url||'',g.result,g.opponent,g.opponentPref,g.scored,g.allowed,g.isAutumnFirstGame?1:0];
      if(includeRatings)row.push(num(g.before),num(g.after),num(g.delta));
      return row;
    });
    return {v:DETAIL_VERSION,key:school.key,built_at:builtAt,rating:includeRatings?num(school.rating):null,games};
  }
  // packSchoolDetail の逆。buildRatings と同じ形の games / history を作る（中身が合わなければ null）
  function unpackSchoolDetail(json,{key,builtAt}={}){
    if(!json||json.v!==DETAIL_VERSION||!Array.isArray(json.games))return null;
    if(key!==undefined&&json.key!==key)return null;
    if(builtAt!==undefined&&Date.parse(json.built_at)!==Date.parse(builtAt))return null;
    const rating=num(json.rating),games=[],history=[];
    for(const row of json.games){
      if(!Array.isArray(row)||row.length<11)return null;
      const [date,tournament,stage,type,sourceUrl,result,opponent,opponentPref,scored,allowed,autumnFirst,before,after,delta]=row,isAutumnFirstGame=autumnFirst===1;
      const match={date,tournament,tournament_original:tournament,stage,tournament_type:type||null,source_url:sourceUrl||null};
      const game={match,result,opponent,opponentPref,opponentKey:schoolKey(opponent,opponentPref),scored,allowed,isAutumnFirstGame};
      if(rating!==null){Object.assign(game,{before,after,delta});history.push({date,rating:after,delta,opponent,isAutumnFirstGame,gameNumber:games.length+1});}
      games.push(game);
    }
    return {rating,games,history};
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
    RATING_VERSION, RATING_NUMBERS, TOURNAMENT_TYPES, AUTUMN_TYPES, SUMMER_TYPES, SENBATSU_REGIONS, senbatsuRegion,
    ratingConfig,
    normalizeSearchText, normalizeJointName, canonicalPref, canonicalTournament, schoolKey,
    schoolNameLookupKey, schoolTargetFromMaster, buildSchoolNameMap, resolveTeamIdentity,
    isKoshienFinalStage, inferTournamentTypeLegacy, effectiveTournamentType, isAutumnType, isSummerType,
    normalizeMatch, compareMatches, buildRatings, totalRd, ratingAtDate, playedInPastYear, ratingRows, ratingMeta, matchOutlook,
    hashString, schoolDetailPath, packSchoolDetail, unpackSchoolDetail,
    MATCHES_FORMAT, MATCH_IDS_FORMAT, packMatches, unpackMatches,
    REGION_PREFS, setSearchAliases, buildSearchAliases, schoolSearchTier, schoolMatchesSearch, resolveSchoolQuery, searchSchools, matchedSearchAlias
  });
  root.KokoyakyuRatingCore = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
