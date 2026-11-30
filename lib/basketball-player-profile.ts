import {nbaPlayerHistory} from './nba-player-history';
import {recordedWnbaIdentity,recordedWnbaEspnId,recordedWnbaPhoto} from './wnba-profile-identity';
import {officialBasketballSeason,playerSeasonResult,noRegularAppearance,basketballSeasonUrl} from './basketball-season-totals';
import {officialPlayerProfile,nbaPlayerById,nbaRosterPlayer} from './nba-official';
import {officialWnbaDirectory,wnbaTeamIdForSlug} from './wnba-official';
import {NBA_TEAMS,nbaTeam} from './nba';
import {WNBA_TEAMS,wnbaTeam} from './wnba';
import {playerSource} from './sport-player-fetch';
import {BASKETBALL_COLUMNS,BASKETBALL_GAME_COLUMNS,namedValues,verifiedBasketballIdentity,playerNameKey,playerPosition,playerCountry,type SportPlayerData,type PlayerRow} from './sport-player-profile';
const label=(league:string,year:number)=>league==='NBA'?`${year-1}–${String(year).slice(-2)}`:String(year);
const phaseName=(phase:string)=>phase==='1'?'熱身賽':phase==='3'?'季後賽':'例行賽';
const team=(league:string,id:string)=>league==='NBA'?nbaTeam(id):wnbaTeam(id);
export {verifiedBasketballIdentity} from './sport-player-profile';
export function basketballPlayerHistory(raw:any,league:string,phase:string):PlayerRow[]{
 if(raw.filters?.find((f:any)=>f.name==='league')?.value!==league.toLowerCase()||String(raw.filters?.find((f:any)=>f.name==='seasontype')?.value)!==phase)throw Error('球員成績聯盟或賽事不符');
 const category=raw.categories?.find((c:any)=>c.name==='averages');if(!category||!Array.isArray(category.statistics))throw Error('歷年成績尚未提供');
 return category.statistics.flatMap((row:any)=>{
  const year=Number(row.season?.year);
  if(!Number.isInteger(year)||year<1947)return [];
  const teamId=String(row.teamId??'');
  // ESPN omits teamId on multi-team totals and uses e.g. "2026 Totals".
  const totalSlug=String(row.teamSlug||'').trim().replace(/\s+/g,' ');
  const total=teamId==='0'||(!teamId&&[String(year),row.season.displayName].some(season=>season&&totalSlug===season+' Totals'));
  const teamName=total?'合計':team(league,teamId)?.name||'球隊未提供';
  const values=namedValues(category.names,row.stats);
  // A provider may publish a zero-filled placeholder before the player's first appearance.
  if(values.gamesPlayed!==undefined&&Number(values.gamesPlayed)===0)return [];
  return [{season:year,label:label(league,year),team:teamName,values}];
 }).sort((a:PlayerRow,b:PlayerRow)=>b.season!-a.season!);
}
export function basketballPlayerGames(raw:any,league:string,season:number,phase:string):PlayerRow[]{
 if(Number(raw.filters?.find((f:any)=>f.name==='season')?.value)!==season||!Array.isArray(raw.names)||!Array.isArray(raw.seasonTypes))throw Error('逐場紀錄年度不符');
 const seen=new Set<string>(),rows:PlayerRow[]=[];
 for(const group of raw.seasonTypes){const name=String(group.displayName||''),type=/Preseason/i.test(name)?'1':/Postseason/i.test(name)?'3':/Regular Season/i.test(name)&&!/Play In/i.test(name)?'2':'';if(type!==phase)continue;
 for(const c of group.categories||[])for(const r of c.events||[]){const e=raw.events?.[r.eventId];if(!e||seen.has(String(r.eventId))||!Number.isFinite(Date.parse(e.gameDate))||!['W','L'].includes(e.gameResult))continue;seen.add(String(r.eventId));const values=namedValues(raw.names,r.stats);values.rebounds=values.totalRebounds||'—';values.threePointFieldGoalPct=values.threePointPct||'—';rows.push({season,label:team(league,String(e.opponent?.id))?.name||e.opponent?.displayName||'—',date:e.gameDate,result:(e.gameResult==='W'?'勝':'負')+' '+String(e.score||''),competition:phaseName(phase),values});}}
 return rows.sort((a,b)=>Date.parse(b.date!)-Date.parse(a.date!));
}
export async function basketballPlayerProfile(id:string,league:'NBA'|'WNBA',requestedSeason?:number,phase='2',provider='official',rosterTeam=''):Promise<SportPlayerData>{
 let name='',birthDate='',photo='',number='',position='',height='',weight='',country='',school='',teamId='',sourceUrl='',officialStats:any=null,officialSeason=0,officialGames:any[]=[],espnId=provider==='espn'?id:'';
 let activeRosterSeason:number|undefined,officialSeasons:string[]=[];
 let identityLookupFailed=false;
 const warnings:string[]=[];
 const lower=league.toLowerCase(),espnRoot=`https://site.web.api.espn.com/apis/common/v3/sports/basketball/${lower}/athletes`;
 if(provider==='espn'){
  let p=(await playerSource(`${espnRoot}/${id}`).catch(()=>null))?.athlete;
  if(String(p?.id)!==id||!p.displayName||(p.uid&&p.uid!=='s:40~l:59~a:'+id)){
   const core=await playerSource(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/${lower}/athletes/${id}?lang=en&region=us`).catch(()=>null);
   if(core?.uid==='s:40~l:59~a:'+id && String(core.id)===id && core.displayName)p=core;
   else {
    const saved=recordedWnbaIdentity(id,'espn');
    if(!saved)throw Error('找不到這位球員');
    const profile=await basketballPlayerProfile(String(saved.id),'WNBA',requestedSeason,phase,'official');
    return {...profile,id};
   }
  }
  name=p.displayName;birthDate=String(p.dateOfBirth||'').slice(0,10);photo=p.headshot?.href||'';number=String(p.jersey||'');position=p.position?.displayName||'';height=p.displayHeight||'';weight=String(p.displayWeight||'').replace('lbs','磅');country=p.citizenship||p.birthPlace?.country||'';school=p.college?.name||'';teamId=String(p.team?.id||'');sourceUrl=`https://www.espn.com/${lower}/player/_/id/${id}`;
 }else if(league==='NBA'){
  const p=rosterTeam?await nbaPlayerById(Number(id)).catch(()=>null):await officialPlayerProfile(Number(id));
  if(p){
   ({name,birthDate,photo,number,position,height,country,school}=p);activeRosterSeason=p.rosterSeason;officialSeasons=p.officialSeasons;
   weight=p.weight?`${p.weight} 磅`:'';teamId=p.team?.id||'';sourceUrl=p.sourceUrl;officialStats=p.stats;
   officialSeason=/^\d{4}/.test(p.stats.season)?Number(p.stats.season.slice(0,4))+1:0;officialGames=p.games;
  }else{
   if(!rosterTeam)throw Error('找不到這位球員');
   const roster=await nbaRosterPlayer(rosterTeam,Number(id));
   ({name,birthDate,number,position,height,school,sourceUrl}=roster);
   photo=roster.photo||'';country=roster.country||'';weight=roster.weight?`${roster.weight} 磅`:'';
   activeRosterSeason=Number(roster.season)+1;teamId=roster.team.id;officialStats=roster.averages;officialSeason=roster.averages?.season||0;
   warnings.push('球員基本資料取自 NBA 官方球隊名單。');
  }
 }else{
  const directory=await officialWnbaDirectory().catch(()=>null);
  const entry=directory?.players.find(player=>player.id===Number(id));
  const saved=recordedWnbaIdentity(id,'official');
  const bio=entry??saved;
  if(!bio)throw Error('找不到這位球員');
  if(entry?.active)activeRosterSeason=directory?.season;
  name=bio.name; height=bio.height; weight=bio.weight?bio.weight+' 磅':'';
  country=bio.country; school=bio.school;
  photo=entry?.photo||recordedWnbaPhoto(bio.id,bio.name);
  sourceUrl=`https://www.wnba.com/player/${bio.id}/${bio.slug}`;
  espnId=recordedWnbaEspnId(id,name);
  number=entry?.number||'';position=entry?.position||'';teamId=entry?.active?wnbaTeamIdForSlug(entry.teamSlug):'';
  let p:any;
  try{
   const html=await playerSource(sourceUrl,true);
   const json=html.match(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/)?.[1];
   const raw=json&&JSON.parse(json).props?.pageProps?.player;
   if(Number(raw?.pid)===Number(id)&&Number(raw?.info?.PERSON_ID)===Number(id)&&playerNameKey(raw.info.DISPLAY_FIRST_LAST||'')===playerNameKey(name))p=raw;
  }catch{/* The directory and saved identity are independent of this detail page. */}
  if(!p){
   warnings.push('個人頁資料暫時無法取得，已顯示核對過的球員資料。');
   if(entry?.averages){officialStats=entry.averages;officialSeason=entry.averages.season;}
  }else{
   const i=p.info;
   officialSeasons=Array.isArray(i.SEASONS)?i.SEASONS:[];name=i.DISPLAY_FIRST_LAST;birthDate=String(i.BIRTHDATE||'').slice(0,10);number=String(i.JERSEY||'');position=i.POSITION||'';height=i.HEIGHT||height;weight=i.WEIGHT?`${i.WEIGHT} 磅`:'';country=i.COUNTRY||'';school=i.SCHOOL||'';
   const code=({LAS:'LA',LVA:'LV',NYL:'NY',WAS:'WSH',GSV:'GS'} as Record<string,string>)[p.teamAbbr]||p.teamAbbr;teamId=WNBA_TEAMS.find(t=>t.code===code)?.id||teamId;
   officialStats={points:p.stats?.PTS,rebounds:p.stats?.REB,assists:p.stats?.AST};officialSeason=Number(p.stats?.TimeFrame);officialGames=(Array.isArray(p.latestGames)?p.latestGames:[]).filter((g:any)=>Number(g.Player_ID)===Number(id)&&g.GAME_STATUS===3).map((g:any)=>({id:g.Game_ID,season:String(g.SEASON_ID??''),date:g.GAME_DATE,matchup:g.MATCHUP,result:g.WL,minutes:g.MIN,points:g.PTS,rebounds:g.REB,assists:g.AST,steals:g.STL,blocks:g.BLK,turnovers:g.TOV,fieldGoals:g.FG_PCT,threes:g.FG3_PCT,freeThrows:g.FT_PCT}));
  }
 }
 const sources=[{label:`${league} 球員資料`,url:sourceUrl}];let history:PlayerRow[]=[],games:PlayerRow[]=[];
 if(!espnId&&teamId)try{const roster=await playerSource(`https://site.api.espn.com/apis/site/v2/sports/basketball/${lower}/teams/${teamId}/roster`);if(String(roster.team?.id)!==teamId)throw Error();const matches=(roster.athletes||[]).filter((p:any)=>verifiedBasketballIdentity(p,{name,birthDate}));if(matches.length===1)espnId=String(matches[0].id);}catch{identityLookupFailed=true;}
 if(!espnId&&name&&birthDate)try{
  const params=new URLSearchParams({query:name,limit:'10'});
  const search=await playerSource('https://site.web.api.espn.com/apis/search/v2?'+params);
  const prefix=league==='NBA'?'s:40~l:46~a:':'s:40~l:59~a:';
  const candidates=search.results?.find((group:any)=>group.type==='player')?.contents||[];
  // ESPN search sometimes indexes a professional under a prior basketball league.
  // Treat that ID as a candidate only; the requested pro league, name and ISO birth date must match.
  const matches=[...new Set<string>(candidates.filter((p:any)=>/^s:40~l:\d+~a:\d+$/.test(String(p.uid))&&playerNameKey(String(p.displayName||''))===playerNameKey(name)).map((p:any)=>String(p.uid).split('~a:')[1]))];
  if(matches.length===1){
   const candidate=matches[0];
   if(/^\d+$/.test(candidate)){
    const athlete=await playerSource(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/${lower}/athletes/${candidate}?lang=en&region=us`);
    if(athlete.uid===prefix+candidate&&String(athlete.id)===candidate&&verifiedBasketballIdentity(athlete,{name,birthDate}))espnId=candidate;
   }
  }
 }catch{identityLookupFailed=true;}
 if(espnId)try{const raw=await playerSource(`${espnRoot}/${espnId}/stats?seasontype=${phase}`);history=basketballPlayerHistory(raw,league,phase);sources.push({label:'ESPN 歷年與逐場成績',url:`https://www.espn.com/${lower}/player/stats/_/id/${espnId}`});}catch{warnings.push('歷年成績暫時無法取得。');}
 else warnings.push(identityLookupFailed?'ESPN 球員身分資料暫時無法取得。':'歷年成績尚未完成球員身分核對。');
 const season=requestedSeason||activeRosterSeason||history[0]?.season||officialSeason||new Date().getUTCFullYear();
 const table=phase==='2'&&provider==='official'?await officialBasketballSeason(league,season):null;
 const {line,missing}=playerSeasonResult(table,Number(id));
 if(espnId)try{games=basketballPlayerGames(await playerSource(`${espnRoot}/${espnId}/gamelog?season=${season}&seasontype=${phase}`),league,season,phase);}catch{warnings.push('完整逐場紀錄暫時無法取得。');}
 if(!games.length&&officialGames.length){const prefix=phase==='3'?'4':phase==='1'?'1':'2';games=officialGames.filter(g=>g.season===prefix+String(league==='NBA'?season-1:season)&&['W','L'].includes(g.result)&&Number.isFinite(Date.parse(g.date+' 12:00:00 GMT'))).map(g=>({season,label:String(g.matchup).replace(/\b[A-Z]{2,3}\b/g,(code:string)=>{const aliases:Record<string,string>={GSW:'GS',NOP:'NO',NYK:'NY',SAS:'SA',UTA:'UTAH',WAS:'WSH',LAS:'LA',LVA:'LV',NYL:'NY'};return (league==='NBA'?NBA_TEAMS:WNBA_TEAMS).find(t=>t.code===(aliases[code]||code))?.name||code;}).replace(' vs. ',' 主場對 ').replace(' @ ',' 客場對 '),date:new Date(g.date+' 12:00:00 GMT').toISOString(),competition:phaseName(phase),result:g.result==='W'?'勝':'負',values:Object.fromEntries(['minutes','points','rebounds','assists','steals','blocks','turnovers'].map(k=>[k,g[k]===null||g[k]===undefined?'—':String(g[k])]))}));if(games.length)warnings.push('目前顯示官方近期逐場紀錄。');}
 const rows=history.filter(r=>r.season===season),selected=rows.find(r=>r.team==='合計')||(rows.length===1?rows[0]:undefined),summary={...selected?.values};
 if(officialStats&&officialSeason===season&&phase==='2')for(const [k,v] of [['avgPoints',officialStats.points],['avgRebounds',officialStats.rebounds],['avgAssists',officialStats.assists]])if(typeof v==='number'&&(!summary[k]||summary[k]==='—'))summary[k]=String(v);
 if(line){
  Object.assign(summary,line.values);
  const officialRow={season,label:label(league,season),team:'合計',values:{...line.values}};
  if(selected?.team==='合計'||(rows.length===1&&Number(selected?.values.gamesPlayed)===line.games))history=history.map(r=>r===selected?{...r,values:{...summary}}:r);
  else history=[officialRow,...history].sort((a,b)=>b.season!-a.season!);
 }
 if(table)sources.push({label:league+' 官方例行賽場均',url:basketballSeasonUrl(league,season).href});
 const hasAverage=['avgPoints','avgRebounds','avgAssists'].some(k=>summary[k]&&summary[k]!=='—');
 const statsNote=hasAverage?undefined:missing&&!games.length?noRegularAppearance:
  !espnId&&!identityLookupFailed?'ESPN 球員身分尚未核對，未取得此球季場均':
  warnings.some(w=>w.includes('暫時'))||identityLookupFailed?'所選球季的場均資料暫時無法取得':'所選球季與賽事尚無場均紀錄';
 const phasePrefix=phase==='3'?'4':phase==='1'?'1':'2';
 const seasonOptions=officialSeasons.filter(s=>typeof s==='string'&&s.length===5&&s.startsWith(phasePrefix)).map(s=>Number(s.slice(1))+(league==='NBA'?1:0));
 return {id,sport:'basketball',league,name,photo,number,position:playerPosition(position),team:teamId&&team(league,teamId)?{name:team(league,teamId)!.name,href:`/teams/${lower}/${teamId}`}:null,bio:[['出生日期',birthDate||'—'],['國籍',playerCountry(country)],['身高',height||'—'],['體重',weight||'—'],['學校',school||'—']],season,phase,seasons:[...new Set([season,...seasonOptions,...history.map(r=>r.season!),...officialGames.map(g=>Number(g.season.slice(1))+(league==='NBA'?1:0))])].filter(y=>Number.isInteger(y)&&y>=1947&&y<=new Date().getUTCFullYear()+1).sort((a,b)=>b-a),summary,statsNote,summaryLabel:`${label(league,season)} · ${phaseName(phase)}${line?' · 整季':selected?.team?' · '+selected.team:''}`,columns:BASKETBALL_COLUMNS,gameColumns:BASKETBALL_GAME_COLUMNS,history,games,supplementalHistory:league==='NBA'&&provider==='official'?nbaPlayerHistory(Number(id),name)?.seasons:undefined,warnings,sources,fetchedAt:new Date().toISOString()};
}
