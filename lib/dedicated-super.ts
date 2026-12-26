import {parseHrGameDetail} from './hr9988';
import {regionalTzMarkets} from './regional-tz-markets';
import type {SuperSnapshot} from './super007';

let pending: Promise<SuperSnapshot|null>|undefined;
let cached: SuperSnapshot|null=null;
let nextCheck=0;
function fresh(at:string,now:number){
 const age=now-Date.parse(at);
 return Number.isFinite(age)&&age>=-5000&&age<120000;
}
function regionalRows(board:SuperSnapshot){
 return (board.sportGames??[]).filter(g=>g.league==='NBL'||g.league==='KBL');
}
function basketball(main:SuperSnapshot,extra:{fetchedAt:string}|undefined,now:number){
 if(!extra||!fresh(extra.fetchedAt,now))return regionalTzMarkets(main);
 let detail:SuperSnapshot;
 try{detail=parseHrGameDetail(extra,extra.fetchedAt);}
 catch{
  // A changed secondary category must not take football or the main board down.
  console.warn('S007_BASKETBALL_INVALID');
  return regionalTzMarkets(main);
 }
 // A newer closed primary also supersedes an older open quote. Keep each
 // view's own timestamp, and never apply it to the other sports.
 const [newer,older]=Date.parse(detail.fetchedAt)>=Date.parse(main.fetchedAt)?[detail,main]:[main,detail];
 const seen=new Set(regionalRows(newer).map(row=>row.id));
 const remaining=regionalRows(older).filter(row=>!seen.has(row.id));
 return [...regionalTzMarkets(newer),...regionalTzMarkets({...older,sportGames:remaining})];
}
export function parseDedicatedFeed(data:{fetchedAt:string;regionalBasketball?:{fetchedAt:string}},now=Date.now()):SuperSnapshot|null{
 if(!data||!fresh(data.fetchedAt,now))return null;
 const parsed=parseHrGameDetail(data,data.fetchedAt);
 const markets=basketball(parsed,data.regionalBasketball,now).filter(m=>Date.parse(m.startsAt)>now);
 if(!markets.length&&![...parsed.games,...(parsed.internationalGames||[]),...(parsed.sportGames||[])].some(g=>!g.live&&g.markets.some((m:any)=>m.quotes.some((q:any)=>q.primary))))return null;
 return {...parsed,source:'Super007',regionalTzMarkets:markets};
}
async function read():Promise<SuperSnapshot|null>{
 const key=process.env.XZ_S007_READ_KEY;
 if(!key||key.length<40)return null;
 for(let attempt=0;attempt<2;attempt++){
  if(attempt)await new Promise(resolve=>setTimeout(resolve,500));
  try{
   const r=await fetch('https://arena-browser-test.onrender.com/internal/s007/pregame',{
    method:'GET',headers:{Authorization:'Bearer '+key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)
   });
   if(!r.ok){
    await r.body?.cancel().catch(()=>{});
    if([408,502,503,504].includes(r.status))continue;
    return null;
   }
   const data=await r.json();
   try{return parseDedicatedFeed(data);}
   catch{console.warn('S007_MAIN_INVALID');return null;}
  }catch(error){
   if(!(error instanceof TypeError||error instanceof Error&&['AbortError','TimeoutError','SyntaxError'].includes(error.name)))return null;
  }
 }
 return null;
}
export async function dedicatedSnapshot(){
 const now=Date.now();
 if(now<nextCheck&&!cached)return null;
 if(now<nextCheck&&cached&&fresh(cached.fetchedAt,now)){
  return {...cached,regionalTzMarkets:cached.regionalTzMarkets?.filter(m=>fresh(m.checkedAt,now)&&Date.parse(m.startsAt)>now)};
 }
 if(!pending)pending=read().then(d=>{
  cached=d;
  nextCheck=Date.now()+(d?10000:2000);
  return d;
 }).finally(()=>{pending=undefined;});
 return pending;
}
