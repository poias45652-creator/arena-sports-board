import identities from '../data/nba-player-identities.json';
import {nbaPage} from './wnba-fetch';
import type {PlayerEvidence,PlayerRating} from './basketball-player-strength';

export const NBA_INJURY_URL='https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries';
const MAX_AGE=30*60000;
const nameKey=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g,'').replace(/[^a-z0-9]/g,'');
type Identity={name:string;nbaName?:string;sourceId:string;birthDate?:string;method?:string;identityReview?:{nbaId:string;sourceId:string;name:string;nbaBirthDate:string;games:{nba:{gameId:string;playerId:string;completed:boolean};espn:{playerId:string;completed:boolean}}[]}};
type RosterPlayer={id:number;name:string;birthDate:string};
export type InjuryFeed={raw:any;checkedAt:string};
let cache:InjuryFeed|undefined,pending:Promise<InjuryFeed>|undefined;
export function validateNbaInjuryFeed(raw:any,season:number,now:number){
 const at=Date.parse(raw?.timestamp);
 if(raw?.status!=='success'||raw?.season?.year!==season||!Array.isArray(raw?.injuries)||!Number.isFinite(at)||at>now||now-at>MAX_AGE)throw Error('NBA 傷兵名單過期或球季不符');
 const ids=raw.injuries.map((t:any)=>String(t.id));
 if(new Set(ids).size!==ids.length||raw.injuries.some((t:any)=>!/^\d+$/.test(String(t.id))||!Array.isArray(t.injuries)))throw Error('NBA 傷兵球隊資料不符');
 return raw;
}
export async function currentNbaInjuryFeed(season:number):Promise<InjuryFeed>{
 if(cache&&Date.now()-Date.parse(cache.checkedAt)<5*60000){validateNbaInjuryFeed(cache.raw,season,Date.now());return cache;}
 if(!pending)pending=(async()=>{const raw=JSON.parse(await nbaPage(NBA_INJURY_URL,7000));validateNbaInjuryFeed(raw,season,Date.now());return cache={raw,checkedAt:new Date().toISOString()};})().finally(()=>{pending=undefined;});
 const feed=await pending;validateNbaInjuryFeed(feed.raw,season,Date.now());return feed;
}
// Links carry the source ID; names alone never join an injury to a player.
function athleteId(athlete:any){
 const ids=new Set<string>();
 for(const link of athlete?.links||[]){
  try{const u=new URL(link.href),m=u.pathname.match(/^\/nba\/player\/(?:stats\/)?_\/id\/(\d+)(?:\/|$)/);if(u.hostname==='www.espn.com'&&m)ids.add(m[1]);}catch{/* Ignore unrelated links. */}
 }
 if(ids.size!==1)throw Error('NBA 傷兵身分連結不符');
 return [...ids][0];
}
export function nbaInjuriesForTeam(feed:InjuryFeed,teamId:string,season:number,start:string,roster:RosterPlayer[],ratings:Record<string,PlayerRating>,now=Date.now(),registry:Record<string,Identity>=identities.players){
 validateNbaInjuryFeed(feed.raw,season,now);
 const checked=Date.parse(feed.checkedAt);if(!Number.isFinite(checked)||checked>now||now-checked>MAX_AGE)throw Error('NBA 傷兵核對已過期');
 const team=feed.raw.injuries.find((t:any)=>String(t.id)===teamId);
 const result=new Map<number,PlayerEvidence>();
 const gameDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(start));
 for(const row of team?.injuries||[]){
  if(String(row.athlete?.team?.id)!==teamId)throw Error('NBA 傷兵所屬球隊不符');
  const sourceId=athleteId(row.athlete);
  const matches=roster.filter(p=>registry[String(p.id)]?.sourceId===sourceId);
  if(matches.length!==1)throw Error('NBA 傷兵未通過現役名單身分核對');
  const p=matches[0],identity=registry[String(p.id)];
  const review=identity.identityReview;
  const reviewed=identity.method==='name_team_reviewed_game_logs'&&review?.nbaId===String(p.id)&&review.sourceId===sourceId&&nameKey(review.name)===nameKey(identity.name)&&review.games.length>=3&&new Set(review.games.map(g=>g.nba.gameId)).size>=3&&review.games.every(g=>g.nba.playerId===String(p.id)&&g.espn.playerId===sourceId&&g.nba.completed&&g.espn.completed);
  const birthDate=identity.birthDate||(reviewed?review!.nbaBirthDate:undefined);
  if(!birthDate||nameKey(p.name)!==nameKey(identity.nbaName||identity.name)||nameKey(row.athlete.displayName||'')!==nameKey(identity.name)||p.birthDate!==birthDate||result.has(p.id))throw Error('NBA 傷兵姓名或生日不符');
  const reported=Date.parse(row.date);if(!Number.isFinite(reported)||reported>now)throw Error('NBA 傷兵發布時間不符');
  const status=String(row.status).toLowerCase();
  let state:PlayerEvidence['status']=status==='out'?'out':status==='doubtful'?'doubtful':status==='questionable'||status==='day-to-day'?'questionable':status==='probable'?'probable':'unknown';
  // An estimated return is not clearance. Across that date, do not transplant
  // an old game's OUT into a future fixture as a confirmed absence.
  const returnDate=/^\d{4}-\d{2}-\d{2}$/.test(row.details?.returnDate||'')?row.details.returnDate:undefined;
  if(state==='out'&&returnDate&&gameDay>=returnDate)state='questionable';
  if(['questionable','doubtful','probable'].includes(state)&&now-reported>72*3600000)state='unknown';
  // A completed appearance after the injury report contradicts that old report.
  if(ratings[String(p.id)]?.lastPlayed*1000>reported)state='unknown';
  result.set(p.id,{id:p.id,name:p.name,status:state,sourceUrl:NBA_INJURY_URL,publishedAt:new Date(reported).toISOString(),availabilityCheckedAt:feed.checkedAt,availabilitySource:'current-injury-list',expectedReturnDate:returnDate});
 }
 return result;
}
export function mergeNbaAvailability(news:PlayerEvidence,current:PlayerEvidence|undefined){
 if(!current)return news;
 // Newer explicit news can clear an injury. A roster's generic "Active"
 // registration status and absence from the injury list cannot do so.
 const useNews=news.status!=='unknown'&&Date.parse(news.publishedAt||'')>Date.parse(current.publishedAt||'');
 return useNews?news:{...news,...current,minutesCap:news.minutesCap,minutesConfirmed:news.minutesConfirmed};
}
