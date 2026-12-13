import {nbaPage} from './wnba-fetch';
import {enrichNbaPlayerStrength,prepareNbaPlayers} from './nba-player-strength-source';
import {efficiencyGameAnalysis} from './basketball-efficiency-source';
import {analyzeEfficiency,weightKey,DEFAULT_WEIGHTS,type Weights} from './basketball-efficiency';
import {nbaDay,nbaHistory,nbaSeason,nbaTeam,parseNbaEvents,reconcileNbaGames,shiftNbaDay,validNbaDay,nbaFixtureKey,type NbaGame,type NbaBoard} from './nba';
import {nbaEligible} from './nba-analysis';
const ROOT='https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const cache=new Map<string,{value:any;fetchedAt:string;expires:number}>(),pending=new Map<string,Promise<{value:any;fetchedAt:string;expires:number}>>();
let active=0;const queue:(()=>void)[]=[];
async function source(path:string,ttl=30000){
 const hit=cache.get(path);if(hit&&hit.expires>Date.now())return hit;
 if(pending.has(path))return pending.get(path)!;
 const task=(async()=>{
  if(active>=4)await new Promise<void>(resolve=>queue.push(resolve));else active++;
  try{
   const text=await nbaPage(`${ROOT}/${path}`,12000);
   const value=JSON.parse(text);if(!Array.isArray(value?.events))throw Error('NBA 來源格式錯誤');
   const entry={value,fetchedAt:new Date().toISOString(),expires:Date.now()+ttl};
   if(cache.size>=240)cache.delete(cache.keys().next().value!);cache.set(path,entry);return entry;
  }finally{const next=queue.shift();if(next)next();else active--;}
 })().finally(()=>pending.delete(path));pending.set(path,task);return task;
}
const scoreboard=(day:string)=>source(`scoreboard?dates=${day.replaceAll('-','')}&limit=100`,8000);
export async function nbaSchedule(day:string):Promise<NbaBoard>{
 const rows=await Promise.all([scoreboard(shiftNbaDay(day,-1)),scoreboard(day)]);
 const games=reconcileNbaGames(rows.flatMap(r=>parseNbaEvents(r.value))).filter(g=>nbaDay(g.start)===day).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 return {day,games,source:'ESPN',fetchedAt:rows.map(r=>r.fetchedAt).sort()[0]};
}
export async function nextNbaDay(day:string){
 // During the offseason the current-day calendar can still belong to the old
 // season. Probe next month too, then look up real event timestamps (Taiwan day).
 const rows=await Promise.all([scoreboard(day),scoreboard(shiftNbaDay(day,30))]);
 rows.forEach(r=>parseNbaEvents(r.value));
 const dates=[...new Set<string>(rows.flatMap(r=>(r.value.leagues.find((l:any)=>l.slug==='nba')?.calendar||[]).filter((d:any)=>typeof d==='string').map((d:string)=>d.slice(0,10))))].filter(d=>validNbaDay(d)&&d>=day&&d<=shiftNbaDay(day,60)).sort();
 const scan=dates.length?dates:Array.from({length:31},(_,i)=>shiftNbaDay(day,i));
 for(let i=0;i<scan.length;i+=4){
  const batch=await Promise.all(scan.slice(i,i+4).map(scoreboard));
  const next=batch.flatMap(r=>parseNbaEvents(r.value)).filter(g=>nbaDay(g.start)>day&&['scheduled','live','final'].includes(g.state)).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))[0];
  if(next)return {day:nbaDay(next.start)};
 }
 return {day:null};
}
async function teamSeason(team:string,season:number,phase:number){
 const row=await source(`teams/${team}/schedule?season=${season}&seasontype=${phase}&limit=200`,5*60000);
 const games=parseNbaEvents(row.value,team),requested=row.value.requestedSeason;
 if(requested&&(Number(requested.year)!==season||Number(requested.type)!==phase)||games.some(g=>g.season!==season||g.phase!==phase)||row.value.events.length>=200)throw Error('NBA 球季來源不符');
 if(games.some(g=>g.state==='final'&&(g.homeScore===null||g.awayScore===null||g.homeScore<=0||g.awayScore<=0||g.homeScore===g.awayScore)))throw Error('NBA 完賽比分不完整');
 return {...row,games};
}
async function history(teamIds:string[],season:number){
 // Fail closed when any required current/history feed fails. An older success
 // must not silently omit a team's most recent results and produce a new pick.
 const rows=await Promise.all(teamIds.flatMap(team=>[season,season-1].flatMap(year=>[2,3].map(phase=>teamSeason(team,year,phase)))));
 return {games:reconcileNbaGames(rows.flatMap(r=>r.games)),fetchedAt:rows.map(r=>r.fetchedAt).sort()[0]};
}
async function computeReport(game:NbaGame,weights:Weights){
 // The two independent feeds run in parallel; neither projection skips validation.
 const [team,players]=await Promise.all([
  history([game.home.id,game.away.id],nbaSeason(nbaDay())).then(async data=>({
   sourceFetchedAt:data.fetchedAt,base:await efficiencyGameAnalysis(game,data.games,'NBA',weights)
  })),
  prepareNbaPlayers(game)
 ]);
 const analysis=await enrichNbaPlayerStrength(game,team.base,players);
 const day=nbaDay(game.start),id=game.id;
 // Public fixture metadata only; no member identity, credentials or source session.
 console.info('nba-analysis-result',JSON.stringify({day,id,status:analysis.status,reason:analysis.playerContext?.reason??null,playerContext:analysis.playerContext?.status??null,statsCapturedAt:analysis.playerContext?.statsCapturedAt??null,sourceFetchedAt:team.sourceFetchedAt,capturedAt:analysis.capturedAt}));
 return {game,analysis,sourceFetchedAt:team.sourceFetchedAt};
}

type Report=Awaited<ReturnType<typeof computeReport>>;
const reports=new Map<string,{report:Report;until:number}>();
const running=new Map<string,Promise<Report>>();
function reportFor(game:NbaGame,weights:Weights){
 const key=nbaFixtureKey(game)+'|'+weightKey(weights);
 const hit=reports.get(key);
 if(hit&&Date.now()<hit.until)return Promise.resolve({...hit.report,game});
 const shared=running.get(key);
 if(shared)return shared;
 const task=computeReport(game,weights).then(report=>{
  const a=report.analysis,context=a.playerContext;
  const until=Math.min(Date.parse(game.start),Date.parse(report.sourceFetchedAt)+300000,
    Date.parse(a.capturedAt)+180000,context?.injuryFeed?.checkedAt?Date.parse(context.injuryFeed.checkedAt)+300000:Infinity);
  if(a.status==='ready'&&context?.status!=='unavailable'&&context?.injuryFeed?.status!=='unavailable'&&until>Date.now()){
   if(reports.size>=64)reports.delete(reports.keys().next().value!);
   reports.set(key,{report,until});
  }
  return report;
 }).finally(()=>running.delete(key));
 running.set(key,task);
 return task;
}
export async function nbaGameAnalysis(day:string,id:string,weights:Weights=DEFAULT_WEIGHTS){
 const schedule=await nbaSchedule(day),game=schedule.games.find(g=>g.id===id);if(!game)return null;
 if(!nbaEligible(game))return {game,analysis:analyzeEfficiency(game,[],[],'NBA',weights),sourceFetchedAt:schedule.fetchedAt};
 return reportFor(game,weights);
}

let nextWarm=0,warming=false;
export async function warmNbaBoard(board:NbaBoard){
 const today=nbaDay(),tomorrow=shiftNbaDay(today,1);
 if(warming||Date.now()<nextWarm||![today,tomorrow].includes(board.day))return;
 warming=true;
 nextWarm=Date.now()+150000;
 try{
  // One background game at a time, joining any foreground calculation.
  for(const day of new Set([board.day,tomorrow])){
   const games=day===board.day?board.games:(await nbaSchedule(day)).games;
   for(const game of games){
    if(!nbaEligible(game)||Date.now()>=nextWarm)continue;
    if(running.size>=2)break;
    await reportFor(game,DEFAULT_WEIGHTS).catch(()=>null);
   }
  }
 }catch{/* The normal request path retries missing feeds. */}
 finally{warming=false;}
}
export async function nbaTeamProfile(teamId:string){
 const team=nbaTeam(teamId);if(!team)throw Error('球隊不存在');
 const season=nbaSeason(nbaDay());
 const [data,preseason]=await Promise.all([history([teamId],season),teamSeason(teamId,season,1)]);
 const games=reconcileNbaGames([...data.games,...preseason.games]);
 return {team,results:nbaHistory(games,teamId),upcoming:games.filter(g=>g.state==='scheduled'&&Date.parse(g.start)>Date.now()).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)).slice(0,5),fetchedAt:[data.fetchedAt,preseason.fetchedAt].sort()[0]};
}
export type NbaTeamProfileData=Awaited<ReturnType<typeof nbaTeamProfile>>;

export async function nbaTeamSeasonProfile(teamId:string,season:number,phase:number){
 if(!nbaTeam(teamId))throw Error('球隊不存在');
 const row=await teamSeason(teamId,season,phase);
 return {team:nbaTeam(teamId)!,season,phase,games:reconcileNbaGames(row.games),fetchedAt:row.fetchedAt};
}
