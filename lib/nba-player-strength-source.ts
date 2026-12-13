import {BasketballSourceUnavailable} from './wnba-fetch';
import {officialAnalysisTeam,playerEvidencePage} from './nba-official';
import {applyPlayerStrength,availabilityFromNews,playerRatings,type PlayerEvidence,type NbaPlayerContext} from './nba-player-strength';
import {currentNbaInjuryFeed,nbaInjuriesForTeam,mergeNbaAvailability,NBA_INJURY_URL} from './nba-injury-source';
import type {NbaGame} from './nba';
import type {EfficiencyAnalysis} from './basketball-efficiency';
// Bound simultaneous roster fan-out even when background and user requests overlap.
let activeRosters=0;
const waitingRosters:(()=>void)[]=[];
export async function prepareNbaPlayers(game:NbaGame){
 if(activeRosters>=2)await new Promise<void>(resolve=>waitingRosters.push(resolve));
 else activeRosters++;
 try{return await collectPlayers(game);}
 finally{const next=waitingRosters.shift();if(next)next();else activeRosters--;}
}
async function collectPlayers(game:NbaGame){
 const now=Date.now();
 try{
  const [profiles,injuryFeed]=await Promise.all([Promise.all([officialAnalysisTeam(game.home.id),officialAnalysisTeam(game.away.id)]),currentNbaInjuryFeed(game.season).catch(()=>null)]);
  let feedVerified=!!injuryFeed;
  const deadline=Date.now()+20000;
  const evidence=await Promise.all(profiles.map(async(t,side)=>{
   if(Number(t.rosterSeason)!==game.season-1)throw Error('NBA 現役名單球季不符');
   const opponent=profiles[1-side];const words=[...opponent.englishNames,opponent.sourceUrl.split('/').at(-1)!];
   let current=new Map<number,PlayerEvidence>();
   if(injuryFeed)try{current=nbaInjuriesForTeam(injuryFeed,t.team.id,game.season,game.start,t.roster,playerRatings,Date.now());}catch{feedVerified=false;}
   return Promise.all(t.roster.map(async p=>{
    // A bad optional profile supplies no news or statistics. The independently
    // verified current roster and ID-matched injury list remain usable.
    const player=await playerEvidencePage(p.id,deadline).catch(error=>{if(error instanceof BasketballSourceUnavailable||error instanceof Error&&error.message==='NBA 球員資料不符')return null;throw error;});
    if(!player)return mergeNbaAvailability(availabilityFromNews(p.id,p.name,t.sourceUrl,t.news,now,words),current.get(p.id));
    if(player.team?.id!==t.team.id)throw Error('NBA 球員轉隊資料尚未同步');
    return mergeNbaAvailability(availabilityFromNews(p.id,p.name,player.sourceUrl,[...player.news,...t.news],now,words),current.get(p.id));
   }));
  }));
  return {evidence,feedVerified,injuryFeed};
 }catch(error){return {error};}
}
export async function enrichNbaPlayerStrength(game:NbaGame,base:EfficiencyAnalysis,prepared?:Awaited<ReturnType<typeof prepareNbaPlayers>>){
 if(base.status!=='ready')return base;
 try{
  const data=prepared??await prepareNbaPlayers(game);
  if(!data.evidence)throw data.error;
  const {evidence,feedVerified,injuryFeed}=data;
  const enriched=applyPlayerStrength(game,base,evidence[0],evidence[1],Date.now());
  if(enriched.playerContext){
   enriched.playerContext.injuryFeed={status:feedVerified?'verified':'unavailable',checkedAt:feedVerified?injuryFeed!.checkedAt:undefined,reason:feedVerified?undefined:'current_injury_list_unverified'};
   if(feedVerified)enriched.playerContext.sources.push(NBA_INJURY_URL);
   else enriched.playerContext.recommendationEligible=false;
  }
  if(enriched.status==='waiting'&&['player_snapshot_missing_or_stale','outside_availability_window'].includes(enriched.playerContext?.reason||''))return {...base,playerContext:enriched.playerContext};
  return enriched;
 }catch(error){
  console.error('nba-player-context-unavailable',{message:error instanceof Error?error.message:'source failure'});
  const playerContext:NbaPlayerContext={status:'unavailable',reason:'official_roster_or_availability_unavailable',calibrated:false,preseason:game.phase===1,minutesConfirmed:false,recommendationEligible:false,sourceFetchedAt:new Date().toISOString(),statsCapturedAt:'',home:[],away:[],sources:[]};
  // Player evidence is supplemental to the independently validated team boxes.
  // Discard inconsistent evidence and disable picks; retain the team projection.
  return {...base,playerContext};
 }
}

