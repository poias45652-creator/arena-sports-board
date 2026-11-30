import {FOOTBALL_LEAGUES} from '@/lib/football';
import {onTrialDay,trialDay,type TrialFixture,type TrialProgress} from '@/lib/free-trial';
import {regionalTeams} from '@/lib/regional-basketball-names';
import {getInternationalLive} from '@/lib/international-feed';
import {GET as hkBoard} from '@/app/api/hong-kong/[...endpoint]/route';
import {getKblFeed} from '@/server/regional-basketball/kbl.mjs';
import {getNblFeed} from '@/server/regional-basketball/nbl.mjs';

type Row = TrialFixture & {state:string; homeScore:number|null; awayScore:number|null; venue?:string};
type Candidate = TrialFixture & {raw:any;progress:TrialProgress};
type Load = (day:string,league:string)=>Promise<{games:Candidate[];failed:boolean}>;
const score = (v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=0?v:null;
const statusOrder:Record<string,number>={live:0,scheduled:1,final:2};

async function core(day:string,league:string,load:Load):Promise<Row[]> {
 const pool=await load(day,league);
 if(pool.failed)throw Error('schedule');
 return pool.games.filter(g=>g.raw.timeConfirmed!==false&&!g.raw.awarded&&!g.progress.stale).map(g=>{
  const {key,id,sport,league,leagueName,start,home,away,progress:p}=g;
  const logo=(side:'home'|'away')=>sport==='football'&&/^\d+$/.test(g.raw[side]?.id)
   ?'https://a.espncdn.com/i/teamlogos/soccer/500/'+g.raw[side].id+'.png':g[side==='home'?'homeLogo':'awayLogo'];
  return {key,id,sport,league,leagueName,start,home,away,homeLogo:logo('home'),awayLogo:logo('away'),state:p.state,homeScore:p.home,awayScore:p.away,venue:typeof g.raw.venue==='string'?g.raw.venue:undefined};
 });
}

async function baseball(day:string,league:'KBO'|'CPBL'):Promise<Row[]> {
 const d=await getInternationalLive(league,day);
 if(d.stale||d.status==='unavailable'||!Array.isArray(d.games))throw Error('schedule');
 return d.games.filter((g:any)=>!g.sourceStale&&g.id).map((g:any)=>({
  key:league+':'+g.id,id:String(g.id),sport:'baseball',league,leagueName:league==='CPBL'?'中華職棒':'韓國職棒',
  start:g.startTime,home:g.home?.name,away:g.away?.name,state:g.status==='pregame'?'scheduled':g.status,
  homeScore:score(g.home?.score),awayScore:score(g.away?.score)
 }));
}

async function regional(day:string,league:'KBL'|'NBL'):Promise<Row[]> {
 const d=await (league==='KBL'?getKblFeed:getNblFeed)(day);
 if(!Array.isArray(d.games))throw Error('schedule');
 return d.games.filter((g:any)=>g.id&&/^\d{2}:\d{2}$/.test(g.time)).map((g:any)=>({
  key:league+':'+g.id,id:String(g.id),sport:'basketball',league,leagueName:league==='KBL'?'韓國職籃':'澳洲職籃',
  start:g.date+'T'+g.time+':00+08:00',home:regionalTeams[league][g.home]?.[0]||g.homeName,
  away:regionalTeams[league][g.away]?.[0]||g.awayName,state:g.status==='in_progress'?'live':g.status,
  homeScore:score(g.homeScore),awayScore:score(g.awayScore),venue:g.venue
 }));
}

async function hongKong(day:string):Promise<Row[]> {
 const res=await hkBoard(new Request('https://arena.internal/api/football?kind=board&date='+day),{params:Promise.resolve({endpoint:['football']})});
 if(!res.ok)throw Error('schedule');
 const d=await res.json();
 if(!Array.isArray(d.games))throw Error('schedule');
 return d.games.filter((g:any)=>g.id&&g.timeConfirmed&&!g.awarded).map((g:any)=>({
  key:'hkg.1:'+g.id,id:String(g.id),sport:'football',league:'hkg.1',leagueName:'香港超級聯賽',
  start:g.start,home:g.home?.name,away:g.away?.name,state:g.state,homeScore:score(g.homeScore),awayScore:score(g.awayScore),venue:g.venue
 }));
}

type Focus = {day:string;partial:boolean;games:Row[]};
let last:{day:string;until:number;task:Promise<Focus>}|undefined;
async function bounded<T>(task:Promise<T>):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([task,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),10000);})]);}
 finally{clearTimeout(timer);}
}
async function assemble(day:string,load:Load,mlbScore:(g:TrialFixture,day:string)=>Promise<TrialProgress>):Promise<Focus>{
 const leagues=['MLB','NPB','NBA','WNBA',...FOOTBALL_LEAGUES.map(l=>l.code)];
 const jobs=[...leagues.map(l=>core(day,l,load)),baseball(day,'KBO'),baseball(day,'CPBL'),regional(day,'KBL'),regional(day,'NBL'),hongKong(day)];
 const settled=await Promise.allSettled(jobs.map(bounded));
 const seen=new Set<string>(),counts=new Map<string,number>();
 const now=Date.now();
 const games=settled.flatMap(v=>v.status==='fulfilled'?v.value:[]).filter(g=>
  typeof g.id==='string'&&g.id&&typeof g.home==='string'&&g.home.trim()&&typeof g.away==='string'&&g.away.trim()&&g.home!==g.away&&
  Object.hasOwn(statusOrder,g.state)&&onTrialDay(g.start,day)&&
  (g.state==='scheduled'?Date.parse(g.start)>now:Date.parse(g.start)<=now)
 ).sort((a,b)=>statusOrder[a.state]-statusOrder[b.state]||(a.state==='final'?-1:1)*(Date.parse(a.start)-Date.parse(b.start))||a.key.localeCompare(b.key))
 .filter(g=>{const n=counts.get(g.sport)||0;if(n>=3||seen.has(g.key))return false;seen.add(g.key);counts.set(g.sport,n+1);return true;});
 const withScores=await Promise.all(games.map(async g=>{
  if(g.league!=='MLB'||g.state==='scheduled')return g;
  try{const p=await bounded(mlbScore(g,day));if(!Object.hasOwn(statusOrder,p.state))return null;return {...g,state:p.state,homeScore:p.home,awayScore:p.away};}catch{return g;}
 }));
 return {day,partial:settled.some(v=>v.status==='rejected'),games:withScores.filter((g):g is Row=>g!==null)};
}

export async function publicMatchFocus(load:Load,mlbScore:(g:TrialFixture,day:string)=>Promise<TrialProgress>){
 const day=trialDay();
 if(!last||last.day!==day||last.until<Date.now())last={day,until:Date.now()+60000,task:assemble(day,load,mlbScore)};
 const data=await last.task;
 return Response.json(data,{headers:{'Cache-Control':'no-store'}});
}
