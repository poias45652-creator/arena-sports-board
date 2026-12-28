import {after} from 'next/server';
import {dedicatedSnapshot} from '@/lib/dedicated-super';
import {saveRegionalPrices} from '@/server/regional-basketball/market-archive.mjs';
let nextProbe=0;
function checkFeed(){
  const now=Date.now();
  if(now<nextProbe || !process.env.XZ_S007_READ_KEY)return;
  nextProbe=now+60000;
  after(async()=>{
    try{
      const snapshot=await dedicatedSnapshot();
      if(!snapshot){console.info('S007_RECEIVER unavailable');return;}
      const games=[...snapshot.games,...(snapshot.internationalGames??[]),...(snapshot.sportGames??[])];
      const open=games.filter(g=>!g.live&&g.markets.some((m:any)=>m.quotes.some((q:any)=>q.primary)));
      const regional=(snapshot.regionalTzMarkets??[]).filter(m=>m.current);
      // Log only public fixture IDs and coverage, never prices, credentials or member data.
      const fixtures=regional.slice(0,16).map(m=>[m.league,m.home,m.away,m.startsAt,m.checkedAt,m.quotes.map(q=>q.kind)]);
      console.info('S007_RECEIVER',JSON.stringify({fetchedAt:snapshot.fetchedAt,matched:games.length,open:open.length,
        football:open.filter(g=>g.league==='FOOTBALL').length,nba:open.filter(g=>g.league==='NBA').length,
        nbl:regional.filter(m=>m.league==='NBL').length,kbl:regional.filter(m=>m.league==='KBL').length,
        regionalStatus:snapshot.regionalStatus,fixtures}));
      nextProbe=Date.now()+300000;
      if(regional.length)await saveRegionalPrices(getRawDb(),regional)
        .catch(()=>console.warn('S007_ARCHIVE_UNAVAILABLE'));
    }catch{console.info('S007_RECEIVER failed');}
  });
}
import {matchCollectionStatus} from '@/server/live-match-collector.mjs';
import footballCupAdjustmentRuntime from '@/data/football/cup-adjustment-runtime.json';
import {scheduleRevision,scheduleCatalog} from '@/lib/project-schedules';
import {getRawDb} from '@/db';
import {baseballBackgroundStatus} from '@/server/baseball-background-state.mjs';
export const dynamic = 'force-dynamic';
export async function GET(request:Request) {
  try {
    await getRawDb().prepare('SELECT COUNT(*) AS count FROM account_access').first();
    try{checkFeed();}catch{/* Keep database readiness independent of odds. */}
    if(new URL(request.url).searchParams.get('check')==='live-matches'){
      const matches=matchCollectionStatus(),baseball=baseballBackgroundStatus();
      return Response.json({enabled:matches.enabled&&baseball.enabled,leagues:[...matches.leagues,...baseball.leagues.map((l:{league:string;status:string;succeededAt?:string|null;checkedAt?:string|null;nextCheckAt?:string|null})=>({league:l.league,status:l.status,lastSuccessAt:l.succeededAt??null,nextCheckAt:l.nextCheckAt??null}))]}, {headers:{'Cache-Control':'no-store'}});
    }
    if(new URL(request.url).searchParams.get('check')==='schedules'){
      const {tasks,synced}=await scheduleCatalog();
      return Response.json({ok:synced,revision:scheduleRevision,registered:tasks.length,enabled:tasks.filter(t=>t.enabled).length},{status:synced?200:503,headers:{'Cache-Control':'no-store'}});
    }
    return Response.json({ok:true,scheduleRevision,service:'星準',version:'v175-render.1',homepageRevision:'xingzhun-live-home-v1',aiAssistantRevision:'xingzhun-assistant-v13-match-scoreboard',adminAccountsRevision:'account-notes-direct-grants-v1',mlbMarketRevision:'mlb-postseason-source-v1',buttonFeedbackRevision:'xingzhun-site-buttons-v1',footballRevision:'football-custom-retention-v3',footballSelectionRevision:'football-selection-20261107-v1',footballModelRevision:footballCupAdjustmentRuntime.version,footballMarketRevision:'football-market-grid-v2',memberOddsRevision:'member-odds-recovery-v2',footballSourceRevision:'football-source-forest-v1',regionalBasketballRevision:'nbl-kbl-rosters-v1',nbaMarketRevision:'nba-source-names-v2',refresh:baseballBackgroundStatus()}, {headers:{'Cache-Control':'no-store'}});
  } catch {return Response.json({ok:false}, {status:503,headers:{'Cache-Control':'no-store'}});}
}
