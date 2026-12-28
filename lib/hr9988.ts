import type {SuperSnapshot} from './super007';
import {sportSourceAudit} from './sport-super-markets';
import {baseballSourceAudit} from './baseball-source-audit';

export type HrDisplayQuote = {
 id: number; primary: boolean; open: boolean;
 homeLine: string; awayLine: string; total: string;
 homePrice: string | number | null; awayPrice: string | number | null;
 over: string | number | null; under: string | number | null;
 drawPrice?: string | number | null;
};
export type HrDisplayMarket = {period:'full'|'firstHalf'; type:number; quotes:HrDisplayQuote[]};

// Both encodings occur in the same baseball response: CPBL/KBO use 0/1,
// while the captured NPB/MLB format uses 10/11. Never infer other periods.
export function hrWagerPeriod(group:unknown):HrDisplayMarket['period']|null {
 return group===0||group===10?'full':group===1||group===11?'firstHalf':null;
}

// SUPER's 2026-10-23 capture labels the same MLB fixture and seven markets as
// 「MLB 美國職棒-世界大賽」. Recognize senior postseason stages explicitly;
// never accept a substring that could include simulated or special markets.
export function hrMlbCompetition(name:string):boolean {
 return /^MLB美國職棒(?:[-－](?:世界大賽|季後賽|外卡賽|外卡系列賽|分區系列賽|聯盟冠軍賽))?$/i.test(name.normalize('NFKC').replace(/\s/g,''));
}

/** Use SUPER's current baseball menu, rather than its incomplete hot-events category.
 * Public frontend app.fc4fbe31.js defines 3 = not playing, 101 = baseball,
 * 888888 = hot; getCatMenuKeys chooses the category's first WagerTypeKey.
 */
export function hrBaseballRequest(value:unknown):{GameType:3;CatID:101;WagerTypeKey?:number|string}|null {
 const response=value as any;
 if(String(response?.code)!=='200'||!Array.isArray(response.data?.list))throw new Error('SUPER 賽事選單格式改變');
 const menus=response.data.list.filter((m:any)=>m?.GameType===3);
 if(menus.length>1)throw new Error('SUPER 回傳重複賽前選單');
 if(!menus.length)return null;
 if(!Array.isArray(menus[0].LeftMenu?.item))throw new Error('SUPER 賽事分類選單格式改變');
 const categories=menus[0].LeftMenu.item.filter((c:any)=>c?.catid===101);
 if(categories.length>1)throw new Error('SUPER 回傳重複棒球分類');
 if(!categories.length)return null;
 if(!Array.isArray(categories[0].Items))throw new Error('SUPER 棒球玩法選單格式改變');
 const wager=categories[0].Items[0]?.WagerTypeKey;
 if(wager!==undefined&&wager!==null&&!(typeof wager==='number'?Number.isSafeInteger(wager)&&wager>0:typeof wager==='string'&&/^[1-9]\d{0,8}$/.test(wager)))throw new Error('SUPER 棒球玩法代碼無效');
 return {GameType:3,CatID:101,...(wager?{WagerTypeKey:wager}:{})};
}

// Categories and primary wager menu verified from the supplied SUPER captures.
// SUPER's public GameOnlyCatID/tw lists 冠軍聯賽 separately as CatID 31
// (2026-10-13). Europa can have its own category too: use the exact competition
// name and ID supplied by the authenticated pregame menu, never guess its ID.
export function hrSportsRequests(value:unknown):{GameType:3;CatID:number;WagerTypeKey?:number|string}[]{
 const response=value as any;
 if(String(response?.code)!=='200'||!Array.isArray(response.data?.list))throw new Error('SUPER 賽事選單格式改變');
 const menus=response.data.list.filter((m:any)=>m?.GameType===3);
 if(menus.length>1)throw new Error('SUPER 賽前選單格式改變');
 if(!menus.length)return [];
 if(!Array.isArray(menus[0].LeftMenu?.item))throw new Error('SUPER 賽前選單格式改變');
 const known=[101,102,1,31];
 const europa=menus[0].LeftMenu.item.filter((c:any)=>!known.includes(c?.catid)&&hrFootballCompetition(String(c?.catName||''))==='uefa.europa');
 if(europa.length>1)throw new Error('SUPER 回傳重複歐霸分類');
 if(europa.some((c:any)=>!Number.isSafeInteger(c.catid)||c.catid<=0||c.catid===888888))throw new Error('SUPER 歐霸分類代碼無效');
 return [...known,...europa.map((c:any)=>c.catid)].flatMap(CatID=>{
  const categories=menus[0].LeftMenu.item.filter((c:any)=>c?.catid===CatID);
  if(categories.length>1)throw new Error('SUPER 回傳重複分類');
  if(!categories.length)return [];
  const items=categories[0].Items;
  if(!Array.isArray(items))throw new Error('SUPER 玩法選單格式改變');
  const wager=items[0]?.WagerTypeKey;
  if(wager!==undefined&&wager!==null&&!(typeof wager==='number'?Number.isSafeInteger(wager)&&wager>0:typeof wager==='string'&&/^[1-9]\d{0,8}$/.test(wager)))throw new Error('SUPER 玩法代碼無效');
  return [{GameType:3 as const,CatID,...(wager?{WagerTypeKey:wager}:{})}];
 });
}
export function hrFootballCompetition(name:string):string|null{
 // Match the complete senior competition label. A substring such as 西甲 also
 // occurs in 巴西甲組聯賽; youth, women's, second divisions and cups stay separate.
 const key=name.normalize('NFKC').replace(/\s/g,'');
 const rules:[RegExp,string][]=[
  [/^(?:英超|英格蘭(?:足球)?超級聯賽|英格蘭超級足球聯賽)$/,'eng.1'],
  [/^(?:西甲|西班牙(?:足球)?甲(?:級|組)聯賽)$/,'esp.1'],
  [/^(?:意甲|義甲|(?:意大利|義大利)(?:足球)?甲(?:級|組)聯賽)$/,'ita.1'],
  [/^(?:德甲|德國(?:足球)?甲(?:級|組)聯賽)$/,'ger.1'],
  [/^(?:法甲|法國(?:足球)?甲(?:級|組)聯賽)$/,'fra.1'],
  [/^(?:歐冠|歐洲(?:足球)?冠軍聯賽|歐洲聯賽冠軍[盃杯])(?:[-－]?(?:資格賽|外圍賽|附加賽|聯賽階段|小組賽|淘汰賽))?$/,'uefa.champions'],
  [/^(?:歐霸|歐霸聯賽|歐霸[盃杯]|歐聯[盃杯]|歐羅巴(?:聯賽|[盃杯])?|歐足聯歐洲聯賽|歐(?:洲)?足總歐霸聯賽|歐洲歐霸聯賽|歐洲(?:足總)?(?:聯賽|聯盟[盃杯])|UEFAEuropaLeague)(?:[-－]?(?:資格賽|外圍賽|附加賽|聯賽階段|小組賽|淘汰賽))?$/i,'uefa.europa'],
  [/^(?:歐國聯|歐洲國家聯賽|歐洲足總國家聯賽)(?:[-－]?[ABCD](?:聯賽|組)?)?$/,'uefa.nations']
 ];
 return rules.find(([rule])=>rule.test(key))?.[1]??null;
}

/** Group public football metadata before bounding it so repeated leagues from
 * other sports cannot hide a dedicated cup at the end of the response. */
export function hrFootballSourceCoverage(categories:any[]){
 type CoverageRow={category:number;name:string;competition:string|null;games:number;firstStart:string|null;lastStart:string|null;examples:{home:string;away:string;start:string}[]};
 const rows=new Map<string,CoverageRow>();
 const safe=(v:unknown,max:number)=>typeof v==='string'?v.slice(0,max):'';
 for(const c of categories){
  if(![1,31].includes(c?.CatID)&&hrFootballCompetition(safe(c?.CatName,100))!=='uefa.europa')continue;
  for(const l of Array.isArray(c.Items?.List)?c.Items.List:[]){
   const name=safe(l?.LeagueNameStr,100),key=c.CatID+':'+name;
   const row:CoverageRow=rows.get(key)??{category:c.CatID,name,competition:hrFootballCompetition(name),games:0,firstStart:null,lastStart:null,examples:[]};
   const teams=Array.isArray(l?.Team)?l.Team:[];row.games+=teams.length;
   for(const t of teams){
    const start=safe(t?.ScheduleTimeStr,40);
    if(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/.test(start)){
     if(!row.firstStart||start<row.firstStart)row.firstStart=start;
     if(!row.lastStart||start>row.lastStart)row.lastStart=start;
    }
    if(row.examples.length<2&&(c.CatID===31||/歐洲|歐霸|歐羅|冠軍|UEFA/i.test(name)))row.examples.push({home:safe(t?.HomeTeamStr,80),away:safe(t?.AwayTeamStr,80),start});
   }
   rows.set(key,row);
  }
 }
 const priority=(r:{category:number;name:string;competition:string|null})=>r.category===31?0:r.competition==='uefa.europa'?1:/歐洲|歐霸|歐羅|冠軍|UEFA/i.test(r.name)?2:3;
 return {leagueCount:rows.size,truncated:rows.size>80,leagues:[...rows.values()].sort((a,b)=>priority(a)-priority(b)).slice(0,80)};
}

let lastBasketballShapeLoggedAt=0,lastSportPairingLoggedAt=0,lastBaseballShapeLoggedAt=0;
export function basketballLeague(name:string){
 if(/^NBA\b/i.test(name))return 'NBA';
 if(/^WNBA\b/i.test(name))return 'WNBA';
 if(/^(?:澳洲國家籃球聯賽|NBL(?:\s*澳洲(?:國家籃球聯賽|職籃))?)$/i.test(name))return 'NBL';
 if(/^(?:韓國籃球聯賽|KBL(?:\s*韓國(?:籃球聯賽|職籃))?)$/i.test(name))return 'KBL';
 return null;
}
/** Parse the observed GameDetail shape, without inventing a fetch timestamp. */
export function parseHrGameDetail(value: unknown, fetchedAt: string): SuperSnapshot {
 const response=value as any;
 if(String(response?.code)!=='200'||!Array.isArray(response.data)||!Number.isFinite(Date.parse(fetchedAt)))throw new Error('SUPER 資料回應格式無效');
 const games:any[]=[];const internationalGames:any[]=[];const sportGames:any[]=[];const sourceLeagues:{name:string;league:string|null;games:number}[]=[];
 const sportCopies=new Map<string,{categories:Set<number>;row:any}>();
 for(const category of response.data){
  if(!category?.Items||!Array.isArray(category.Items.List))throw new Error('SUPER 賽事分類格式改變');
  for(const league of category.Items.List){
   // Keep baseball and other sports in separate snapshots and matching contracts.
   const name=String(league?.LeagueNameStr||'').trim();
   const code=hrMlbCompetition(name)?'MLB':/^(CPBL\b|中華職棒|中華職業棒球)/i.test(name)?'CPBL':/^(NPB\b|日本職棒)/i.test(name)?'NPB':/^(KBO\b|韓國職棒)/i.test(name)?'KBO':null;
   if(code||/棒球|baseball/i.test(String(category.CatName||'')))sourceLeagues.push({name:name.slice(0,100),league:code,games:Array.isArray(league.Team)?league.Team.length:0});
   const europaCategory=Number.isSafeInteger(category.CatID)&&category.CatID>0&&![101,102,888888].includes(category.CatID)&&hrFootballCompetition(String(category.CatName||''))==='uefa.europa';
   const sport=category.CatID===102?basketballLeague(name):category.CatID===1||category.CatID===31||europaCategory?'FOOTBALL':null;
   const competition=sport==='FOOTBALL'?hrFootballCompetition(name):null;
   if(!code&&!sport)continue;
   if(!Array.isArray(league.Team))throw new Error('SUPER MLB 賽事格式改變');
   for(const team of league.Team){
    if(!Number.isInteger(team?.EvtID)||typeof team.HomeTeamStr!=='string'||typeof team.AwayTeamStr!=='string'||typeof team.ScheduleTimeStr!=='string'||!Array.isArray(team.Wager))throw new Error('SUPER MLB 資料欄位不完整');
    const open=team.EvtStatus===1;
    // Normalize both observed source encodings before selecting supported plays.
    // Keep closed primary rows for display, but never expose them to the model.
    const displayMarkets:HrDisplayMarket[]=team.Wager.flatMap((w:any)=>{
     const period=hrWagerPeriod(w?.WagerGrpID);
     if(!period||!(sport==='FOOTBALL'?[101,102,110]:period==='full'?[103,104,106,111]:[103,104,105,111]).includes(w.WagerTypeID))return [];
     if(!Array.isArray(w.Odds))throw new Error('SUPER 賠率格式改變');
     return [{period,type:w.WagerTypeID,quotes:w.Odds.map((q:any,index:number)=>({
      primary:index===0,id:q.GameID,open:open&&q.Status===1,
      homeLine:q.HomeHdp??'',awayLine:q.AwayHdp??'',total:q.OULine??'',
      homePrice:q.HomeHdpOdds??q.HomeOdds??null,awayPrice:q.AwayHdpOdds??q.AwayOdds??null,
      over:q.OverOdds??null,under:q.UnderOdds??null,...(sport==='FOOTBALL'?{drawPrice:q.DrewOdds??null}:{})
     }))}];
    });
    const row={...(sport?{league:sport,competition,leagueName:name}:code==='MLB'?{}:{league:code,leagueName:name}),id:team.EvtID,home:team.HomeTeamStr,away:team.AwayTeamStr,start:team.ScheduleTimeStr,live:team.Live!==false,
     displayMarkets,
     // Preserve the existing full-game-only recommendation contract.
     markets:displayMarkets.filter(m=>m.period==='full').map(m=>({type:m.type,quotes:m.quotes.filter(q=>q.open).map(({open,...q})=>q)}))};
    if(sport){
     const key=sport+':'+row.id,previous=sportCopies.get(key);
     // An identical event may be listed under both general football and its
     // dedicated Champions/Europa category. Never choose between conflicting quotes
     // or merge distinct event IDs, competitions, teams, or kickoff times.
     if(previous){
      if(sport==='FOOTBALL'&&['uefa.champions','uefa.europa'].includes(competition??'')&&!previous.categories.has(category.CatID)&&JSON.stringify(previous.row)===JSON.stringify(row)){
       previous.categories.add(category.CatID);continue;
      }
      throw new Error('SUPER 回傳重複運動賽事');
     }
     sportCopies.set(key,{categories:new Set([category.CatID]),row});
    }
    (sport?sportGames:code==='MLB'?games:internationalGames).push(row);
   }
  }
 }
 if(new Set(internationalGames.map(g=>g.league+':'+g.id)).size!==internationalGames.length)throw new Error('SUPER 回傳重複聯盟賽事');
 if(new Set(games.map(g=>g.id)).size!==games.length)throw new Error('SUPER 回傳重複賽事，暫停配對');
 if(new Set(sportGames.map(g=>g.league+':'+g.id)).size!==sportGames.length)throw new Error('SUPER 回傳重複運動賽事');
 // Rate-limited, allowlisted public fixture metadata only. Never log the
 // original response, authorization headers, member IDs or session URLs.
 const baseball=response.data.filter((c:any)=>c.CatID===101).flatMap((c:any)=>c.Items.List);
 if(baseball.length&&Date.now()-lastBaseballShapeLoggedAt>=60000){
  lastBaseballShapeLoggedAt=Date.now();
  console.info('super-baseball-shape',JSON.stringify({fetchedAt,parsedMlbGames:games.length,parsedMarkets:games.slice(0,24).map(g=>({id:g.id,markets:g.displayMarkets.map((m:HrDisplayMarket)=>({period:m.period,type:m.type,primaryOpen:m.quotes[0]?.open===true}))})),leagues:baseball.slice(0,20).map((l:any)=>({name:String(l.LeagueNameStr||'').slice(0,100),games:Array.isArray(l.Team)?l.Team.length:0})),examples:baseball.filter((l:any)=>/MLB|美國職|美職/i.test(String(l.LeagueNameStr||''))).flatMap((l:any)=>(Array.isArray(l.Team)?l.Team:[]).map((t:any)=>({league:String(l.LeagueNameStr).slice(0,100),id:t.EvtID,home:String(t.HomeTeamStr||'').slice(0,80),away:String(t.AwayTeamStr||'').slice(0,80),start:String(t.ScheduleTimeStr||'').slice(0,40),liveType:typeof t.Live,live:typeof t.Live==='boolean'?t.Live:String(t.Live).slice(0,12),status:t.EvtStatus,markets:(Array.isArray(t.Wager)?t.Wager:[]).slice(0,14).map((w:any)=>({group:w.WagerGrpID,type:w.WagerTypeID}))}))).slice(0,24)}));
 }
 const basketball=response.data.filter((c:any)=>c.CatID===102).flatMap((c:any)=>c.Items.List);
 if(basketball.length&&Date.now()-lastBasketballShapeLoggedAt>=60000){
  lastBasketballShapeLoggedAt=Date.now();
  console.info('super-basketball-shape',JSON.stringify({fetchedAt,parsedGames:sportGames.filter(g=>g.league==='NBA'||g.league==='WNBA').length,leagues:basketball.slice(0,8).map((l:any)=>({name:String(l.LeagueNameStr||'').slice(0,80),games:Array.isArray(l.Team)?l.Team.length:0})),examples:basketball.filter((l:any)=>/^W?NBA\b/i.test(String(l.LeagueNameStr||''))).flatMap((l:any)=>(l.Team||[]).map((t:any)=>({league:String(l.LeagueNameStr).slice(0,80),id:t.EvtID,home:String(t.HomeTeamStr).slice(0,80),away:String(t.AwayTeamStr).slice(0,80),start:String(t.ScheduleTimeStr).slice(0,40),liveType:typeof t.Live,live:typeof t.Live==='boolean'?t.Live:String(t.Live).slice(0,12),status:t.EvtStatus,markets:(t.Wager||[]).slice(0,8).map((w:any)=>({group:w.WagerGrpID,type:w.WagerTypeID}))}))).slice(0,8)}));
 }
 const snapshot={source:'hr9988',games,internationalGames,sportGames,sourceLeagues,fetchedAt} as SuperSnapshot;
 if((sportGames.length||games.length||internationalGames.length)&&Date.now()-lastSportPairingLoggedAt>=300000){
  lastSportPairingLoggedAt=Date.now();
  try{
   const audit=sportSourceAudit(snapshot);
   console.info('super-sport-pairing-audit',JSON.stringify(audit));
   if(audit.unrecognizedTeamNames.length)console.warn('super-sport-team-names-unmapped',JSON.stringify({revision:audit.revision,fetchedAt:audit.fetchedAt,count:audit.unrecognizedTeamNameCount,truncated:audit.unrecognizedTeamNamesTruncated,teams:audit.unrecognizedTeamNames}));
   const baseballAudit=baseballSourceAudit(snapshot);
   console.info('super-baseball-team-audit',JSON.stringify(baseballAudit));
   if(baseballAudit.unrecognizedTeamNames.length)console.warn('super-baseball-team-names-unmapped',JSON.stringify(baseballAudit));
  }catch{console.warn('super-sport-pairing-audit-unavailable');}
 }
 return snapshot;
}
