import {parseHrGameDetail} from './hr9988';
import type {SuperSnapshot} from './super007';

let pending: Promise<SuperSnapshot|null>|undefined;
let cached: SuperSnapshot|null=null;
let nextCheck=0;
async function read(){
 const key=process.env.XZ_S007_READ_KEY;
 if(!key||key.length<40)return null;
 try{
  const r=await fetch('https://arena-browser-test.onrender.com/internal/s007/pregame',{
   method:'GET',headers:{Authorization:'Bearer '+key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)
  });
  if(!r.ok)return null;
  const data=await r.json();
  const age=Date.now()-Date.parse(data?.fetchedAt);
  if(!Number.isFinite(age)||age< -5000||age>=120000)return null;
  const parsed=parseHrGameDetail(data,data.fetchedAt);
  if(![...parsed.games,...(parsed.internationalGames||[]),...(parsed.sportGames||[])].some(g=>!g.live&&g.markets.some((m:any)=>m.quotes.some((q:any)=>q.primary))))return null;
  return {...parsed,source:'Super007'};
 }catch{return null;}
}
export async function dedicatedSnapshot(){
 if(Date.now()<nextCheck)return cached&&Date.now()-Date.parse(cached.fetchedAt)<120000?cached:null;
 if(!pending)pending=read().then(d=>{
  cached=d;
  nextCheck=Date.now()+(d?10000:15000);
  return d;
 }).finally(()=>{pending=undefined;});
 return pending;
}
