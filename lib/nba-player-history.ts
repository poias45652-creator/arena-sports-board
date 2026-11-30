import archive from '../data/nba-player-history.json';

export type NbaHistorySeason = {
 league:string; phase:string; season:string; team:string; games:number;
 points:number; rebounds:number; assists:number; minutes:number|null;
 verifiedAt:string; sources:{url:string;sha256:string}[];
};
export type NbaPlayerHistory = {
 nbaId:string; sourceId:string; name:string; usage:string;
 identityVerifiedAt:string; lastCheckedAt:string; seasons:NbaHistorySeason[];
};
export type NbaHistoryStats = {
 league:string; season:string; school:string; games:number;
 points:number; rebounds:number; assists:number; sourceUrl:string;
};
const normalize=(name:string)=>name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');

// Display-only archive: never imported by the calibrated strength model.
export function nbaPlayerHistory(id:number,name:string):NbaPlayerHistory|null{
 const record=(archive.players as Record<string,NbaPlayerHistory>)[String(id)];
 if(!record||record.usage!=='display_only'||record.nbaId!==String(id)||normalize(record.name)!==normalize(name)||!record.seasons.length)return null;
 return record;
}
export function nbaHistoricalStats(id:number,name:string):NbaHistoryStats|undefined{
 const row=nbaPlayerHistory(id,name)?.seasons[0];
 if(!row)return undefined;
 return {league:`${row.league} · ${row.phase}`,season:row.season,school:row.team,games:row.games,
  points:row.points,rebounds:row.rebounds,assists:row.assists,sourceUrl:row.sources[0].url};
}
