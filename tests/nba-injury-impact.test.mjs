import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {moduleUrl} from './profile-loader.mjs';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const source=await import(moduleUrl('lib/nba-injury-source.ts'));
const core=await import(moduleUrl('lib/basketball-player-strength.ts'));
const nba=await import(moduleUrl('lib/nba.ts'));
const model=JSON.parse(readFileSync('data/nba-player-model.json'));
const snapshot=JSON.parse(readFileSync('data/nba-player-strength.json'));
const fixture=JSON.parse(readFileSync('tests/fixtures/player-strength/nba-injuries-20261130.json'));
const identities=JSON.parse(readFileSync('data/nba-player-identities.json')).players;
const now=Date.parse(fixture.capturedAt)+1000,start=new Date(now+2*3600000).toISOString();
const feed={raw:fixture.data,checkedAt:fixture.capturedAt};
const parse=(team='9',f=feed,roster=fixture.rosters[team],ratings=snapshot.players)=>source.nbaInjuriesForTeam(f,team,2027,start,roster,ratings,now);
test('current injury list retains Curry and long-term Butler/Moody/Porzingis absences with original publication dates',()=>{
 const rows=parse();
 for(const id of [201939,202710,1630541,204001]){const p=rows.get(id);assert.equal(p.status,'out');assert.equal(p.availabilityCheckedAt,fixture.capturedAt);assert.ok(core.availabilityEvidenceFresh(p,now));}
 assert.ok(now-Date.parse(rows.get(202710).publishedAt)>72*3600000);
 assert.equal(rows.has(203110),false,'no injury-list entry does not confirm Green healthy');
});
test('fresh day-to-day evidence supersedes yesterday OUT; estimated return never means healthy',()=>{
 const p=parse('23').get(203897);assert.equal(p.status,'questionable');
 const old={id:p.id,name:p.name,status:'out',sourceUrl:'https://www.nba.com',publishedAt:new Date(now-86400000).toISOString()};
 assert.equal(source.mergeNbaAvailability(old,p).status,'questionable');
 const f=structuredClone(feed);f.raw.injuries[0].injuries[0].details.returnDate='2026-11-30';
 assert.equal(parse('9',f).get(201939).status,'questionable');
});
test('feed checks season, identity IDs, current team, names, birthdays, duplicates, and freshness',()=>{
 for(const patch of [f=>f.raw.timestamp=new Date(now+1).toISOString(),f=>f.raw.timestamp=new Date(now-31*60000).toISOString(),f=>f.raw.season.year=2026,f=>f.raw.status='error',f=>f.checkedAt=new Date(now-31*60000).toISOString(),f=>f.raw.injuries.push(f.raw.injuries[0]),f=>f.raw.injuries[0].injuries[0].athlete.team.id='23',f=>f.raw.injuries[0].injuries[0].athlete.displayName='Seth Curry',f=>f.raw.injuries[0].injuries[0].athlete.links[0].href='https://www.espn.com/nba/player/_/id/999/unknown',f=>f.raw.injuries[0].injuries.push(f.raw.injuries[0].injuries[0]),f=>f.raw.injuries[0].injuries[0].date=new Date(now+1).toISOString()]){const f=structuredClone(feed);patch(f);assert.throws(()=>parse('9',f));}
 const r=structuredClone(fixture.rosters['9']);r.find(p=>p.id===201939).birthDate='1988-03-15';assert.throws(()=>parse('9',feed,r));
});
test('completed return contradicts an old OUT; newer explicit availability can override a current list',()=>{
 const ratings={...snapshot.players,201939:{...snapshot.players['201939'],lastPlayed:(now-1000)/1000}};
 assert.equal(parse('9',feed,fixture.rosters['9'],ratings).get(201939).status,'unknown');
 const p=parse().get(201939),news={...p,status:'expected',availabilitySource:undefined,availabilityCheckedAt:undefined,publishedAt:new Date(now).toISOString()};
 assert.equal(source.mergeNbaAvailability(news,p).status,'expected');
 assert.equal(source.mergeNbaAvailability({...news,status:'unknown'},p).status,'out');
 assert.equal(source.mergeNbaAvailability({...news,status:'unknown'},undefined).status,'unknown');
});
test('current-list verification expires even when its old report is preserved',()=>{
 const p=parse().get(202710);assert.ok(core.availabilityEvidenceFresh(p,now));assert.equal(core.availabilityEvidenceFresh(p,now+31*60000),false);
 assert.equal(core.availabilityEvidenceFresh({...p,availabilitySource:undefined},now),false);
});
test('previously reviewed NBA/ESPN birthday discrepancies retain exact identity and three-game proof',()=>{
 const f=JSON.parse(readFileSync('tests/fixtures/player-strength/nba-reviewed-injuries-20261130.json'));
 const time=Date.parse(f.capturedAt)+1000,at=new Date(time+86400000).toISOString(),feed={raw:f.data,checkedAt:f.capturedAt};
 for(const [team,id] of [['11',1642277],['29',1641744]]){
  const run=registry=>source.nbaInjuriesForTeam(feed,team,2027,at,f.rosters[team],snapshot.players,time,registry);
  assert.ok(run(identities).has(id));
  for(const change of [r=>delete r.identityReview,r=>r.identityReview.sourceId='999',r=>r.identityReview.games=r.identityReview.games.slice(0,2),r=>r.identityReview.games[0].nba.playerId='999',r=>r.identityReview.nbaBirthDate='2000-01-01']){const registry=structuredClone(identities);change(registry[id]);assert.throws(()=>run(registry));}
 }
});
const base={status:'ready',capturedAt:new Date(now).toISOString(),homeForm:{games:20},awayForm:{games:20},expected:{home:110,away:110,total:220,margin:0},probabilities:{home:.5,away:.5},model:'nba-efficiency-monte-carlo-v2',weightsKey:'0.20000000,0.20000000,0.20000000,0.20000000,0.20000000'};
const game={id:'test-only-gsw-sac',home:nba.nbaTeam('9'),away:nba.nbaTeam('23'),phase:2,season:2027,state:'scheduled',timeConfirmed:true,neutral:false,start};
const replay={...snapshot,capturedAt:new Date(now-1000).toISOString()};
const engine=core.createPlayerStrengthEngine({league:'NBA',regulationMinutes:48,model,snapshot:replay});
const evidence=team=>fixture.rosters[team].map(p=>({...p,status:'expected',sourceUrl:'https://www.nba.com/team/',publishedAt:new Date(now-1000).toISOString()}));
test('Curry absence costs more than a low-minute reserve, and restoring each player matches the actual forecast exactly',()=>{
 const home=evidence('9'),away=evidence('23');
 const run=id=>engine.applyPlayerStrength(game,base,home.map(p=>p.id===id?{...p,status:'out'}:p),away,now);
 const healthy=run(-1),curry=run(201939);
 const reserve=home.filter(p=>replay.players[p.id]?.games>=8&&replay.players[p.id].minutes<12).sort((a,b)=>replay.players[a.id].minutes-replay.players[b.id].minutes)[0];assert.ok(reserve);
 const bench=run(reserve.id),impact=curry.playerContext.injuryImpacts.find(p=>p.id===201939);
 assert.ok(curry.probabilities.home<healthy.probabilities.home);
 assert.ok(healthy.probabilities.home-curry.probabilities.home>healthy.probabilities.home-bench.probabilities.home);
 assert.equal(impact.projectedMinutes,0);assert.ok(impact.missingMinutes>0);assert.equal(impact.role,'主力');
 assert.equal(impact.winProbabilityChange,curry.probabilities.home-healthy.probabilities.home);
 assert.ok(Math.abs(impact.marginChange+impact.missingMinutes*(impact.productionRate-impact.replacementRate)*model.coefficients[1])<1e-9);
 assert.equal(curry.playerContext.calibrated,false,'live injury adjustments are not historically validated');
});
test('all current main-player absences and both teams enter the same rotation, with no second injury penalty',()=>{
 const merge=team=>evidence(team).map(p=>source.mergeNbaAvailability(p.status==='expected'?{...p,status:'unknown',publishedAt:undefined}:p,parse(team).get(p.id)));
 const home=merge('9'),away=merge('23'),result=engine.applyPlayerStrength(game,base,home,away,now);
 assert.equal(result.status,'ready');assert.ok(result.playerContext.injuryImpacts.length>=7);
 for(const id of [201939,202710,1630541,204001])assert.equal(result.playerContext.home.find(p=>p.id===id).minutes,0);
 for(const side of ['home','away'])assert.ok(Math.abs(result.playerContext[side].reduce((s,p)=>s+p.minutes,0)-240)<1e-8);
 assert.equal(result.probabilities.home+result.probabilities.away,1);
 assert.ok(result.playerContext.availabilityComparison.reports>=7);
 assert.equal(result.playerContext.recommendationEligible,false);
 const h=result.playerContext.home.reduce((s,p)=>s+p.minutes*(p.rating?.rate??.3),0),a=result.playerContext.away.reduce((s,p)=>s+p.minutes*(p.rating?.rate??.3),0);
 assert.equal(result.playerContext.features[1],h-a);
});
test('sourced minutes restrictions also change the forecast and are distinguished from full absence',()=>{
 const home=evidence('9'),away=evidence('23'),healthy=engine.applyPlayerStrength(game,base,home,away,now);
 const limited=engine.applyPlayerStrength(game,base,home.map(p=>p.id===201939?{...p,minutesCap:10,minutesConfirmed:true}:p),away,now);
 const row=limited.playerContext.injuryImpacts.find(p=>p.id===201939);
 assert.equal(row.projectedMinutes,10);assert.ok(row.missingMinutes>0);assert.ok(limited.probabilities.home<healthy.probabilities.home);
 assert.equal(row.winProbabilityChange,limited.probabilities.home-healthy.probabilities.home);
});
test('one invalid optional player page cannot erase verified main-player injuries; mismatched team is still rejected',async t=>{
 t.mock.method(Date,'now',()=>now);
 const code=ts.transpileModule(readFileSync('lib/nba-player-strength-source.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 let badTeam=false;
 const deps={
  './wnba-fetch':{BasketballSourceUnavailable:class extends Error{}},
  './nba-official':{
   officialAnalysisTeam:async id=>({team:nba.nbaTeam(id),rosterSeason:'2026',englishNames:['Opponent'],sourceUrl:'https://www.nba.com/team/'+id,news:[],roster:fixture.rosters[id]}),
   officialAnalysisPlayer:async id=>{if(id===203110)throw Error('NBA 球員資料不符');const team=fixture.rosters['9'].some(p=>p.id===id)?'9':'23';return {team:{id:badTeam?'999':team},sourceUrl:'https://www.nba.com/player/'+id,news:[]};}},
  './nba-player-strength':{...engine,availabilityFromNews:core.availabilityFromNews},
  './nba-injury-source':{...source,currentNbaInjuryFeed:async()=>feed}
 };
 const m=new Function('require','exports',code+';return exports;')(key=>deps[key],{});
 const result=await m.enrichNbaPlayerStrength(game,base);
 assert.equal(result.playerContext.status,'applied');assert.equal(result.playerContext.injuryFeed.status,'verified');
 assert.equal(result.playerContext.home.find(p=>p.id===202710).minutes,0);assert.equal(result.playerContext.home.find(p=>p.id===203110).status,'unknown');
 badTeam=true;t.mock.method(console,'error',()=>{});const rejected=await m.enrichNbaPlayerStrength(game,base);assert.equal(rejected.playerContext.status,'unavailable');assert.deepEqual(rejected.expected,base.expected);
});
test('admin shows individual injury costs and low-sample limits, without another public recommendation',()=>{
 const code=ts.transpileModule(readFileSync('app/admin/basketball-player-details.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText;
 const Component=new Function('exports','React',code+';return exports.default;')({},React);
 const analysis=engine.applyPlayerStrength(game,base,evidence('9').map(p=>p.id===201939?{...p,status:'out'}:p),evidence('23'),now);
 const html=renderToStaticMarkup(React.createElement(Component,{game,analysis}));
 assert.ok(html.includes('主力與輪替傷停影響'));assert.ok(html.includes('Stephen Curry'));assert.ok(html.includes('個百分點'));assert.ok(html.includes('不可直接相加'));
});
