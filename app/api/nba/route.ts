import {after} from 'next/server';
import {collectedMatch} from '@/server/live-match-collector.mjs';
import {basketballDetail,basketballStandings} from '@/lib/basketball-live-source';
import {parseWeights} from '@/lib/basketball-efficiency';
import {isDefaultNbaWeights} from '@/lib/nba-model-weights';
import {officialTeamProfile,officialPlayerProfile} from '@/lib/nba-official';
import {nbaDay,nbaSeason,nbaTeam,validNbaDay} from '@/lib/nba';
import {nbaPick} from '@/lib/nba-analysis';
import {getRawDb} from '@/db';
import {saveDailyForecast} from '@/lib/daily-win-rate';
import {nbaGameAnalysis,nbaSchedule,warmNbaBoard,nbaTeamProfile,nbaTeamSeasonProfile,nextNbaDay} from '@/lib/nba-source';
export const dynamic='force-dynamic';
export async function GET(request:Request){
 const p=new URL(request.url).searchParams,kind=p.get('kind')||'schedule',day=p.get('date')||nbaDay();
 const headers={'Cache-Control':'private, no-store'};
 if(!['schedule','detail','standings','analysis','next','team','team-season','team-official','player'].includes(kind)||!validNbaDay(day)||Math.abs(Date.parse(day)-Date.parse(nbaDay()))>370*86400000)return Response.json({error:'NBA 查詢參數錯誤'},{status:400,headers});
 try{
  if(kind==='standings'){
   const season=Number(p.get('season')||nbaSeason(day)),phase=Number(p.get('phase')||2);
   if(!Number.isInteger(season)||season<2001||season>nbaSeason(nbaDay())||![1,2,3].includes(phase))return Response.json({error:'排名查詢參數錯誤'},{status:400,headers});
   return Response.json(await basketballStandings('NBA',season,phase),{headers});
  }
  if(kind==='detail'){
   const id=p.get('game')||'';if(!/^\d{1,12}$/.test(id))return Response.json({error:'賽事編號錯誤'},{status:400,headers});
   const captured=collectedMatch('NBA',id,day,5000);
   if(captured)return Response.json(captured,{headers});
   const schedule=await nbaSchedule(day),game=schedule.games.find(g=>g.id===id);
   if(!game)return Response.json({error:'本日查無此賽事'},{status:404,headers});
   return Response.json(await basketballDetail(game,'NBA'),{headers});
  }
  if(kind==='player'){
   const id=p.get('player')||'';if(!/^\d{1,10}$/.test(id)||Number(id)<=0)return Response.json({error:'球員編號錯誤'},{status:400,headers});
   const player=await officialPlayerProfile(Number(id));return player?Response.json(player,{headers}):Response.json({error:'查無此球員'},{status:404,headers});
  }
  if(kind==='team-official'||kind==='team-season'){
   const id=p.get('team')||'';if(!nbaTeam(id))return Response.json({error:'球隊不存在'},{status:404,headers});
   if(kind==='team-official')return Response.json(await officialTeamProfile(id),{headers});
   const season=Number(p.get('season')),phase=Number(p.get('phase'));
   if(!Number.isInteger(season)||season<2001||season>nbaSeason(nbaDay())||![1,2,3].includes(phase))return Response.json({error:'球季查詢錯誤'},{status:400,headers});
   return Response.json(await nbaTeamSeasonProfile(id,season,phase),{headers});
  }
  if(kind==='team'){const id=p.get('team')||'';if(!nbaTeam(id))return Response.json({error:'球隊不存在'},{status:404,headers});return Response.json(await nbaTeamProfile(id),{headers});}
  if(kind==='next')return Response.json(await nextNbaDay(day),{headers});
  if(kind==='analysis'){
   const id=p.get('game')||'';if(!/^\d{1,12}$/.test(id))return Response.json({error:'賽事編號錯誤'},{status:400,headers});
   let weights;try{weights=parseWeights(p.get('weights'));}catch{return Response.json({error:'分析權重錯誤'},{status:400,headers});}
   const result=await nbaGameAnalysis(day,id,weights);if(!result)return Response.json({error:'本日查無此賽事'},{status:404,headers});
   const pick=result.analysis?nbaPick(result.game,result.analysis):null;
   // Browser-specific experiments must never overwrite the shared daily ledger.
   let dailySaved=false;if(pick&&isDefaultNbaWeights(weights))try{dailySaved=await saveDailyForecast(getRawDb(),'NBA',result.game,result.analysis!.probabilities!,result.analysis!.capturedAt,result.analysis!.model,result.analysis!.playerContext?.availabilityComparison);}catch{/* Recommendation still renders; ledger retries on the next pregame analysis. */}
   return Response.json({...result,dailySaved},{headers});
  }
  const board=await nbaSchedule(day);
  after(()=>warmNbaBoard(board));
  return Response.json(board,{headers});
 }catch(error){console.error('nba-analysis-source-error',JSON.stringify({kind,day,game:p.get('game'),message:error instanceof Error?error.message:'source unavailable'}));return Response.json({error:'NBA 資料暫時無法更新，請稍後重試。'},{status:502,headers});}
}
