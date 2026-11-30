import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {moduleUrl} from './profile-loader.mjs';
const {nbaPlayerHistory,nbaHistoricalStats}=await import(moduleUrl('lib/nba-player-history.ts'));
const official=await import(moduleUrl('lib/nba-official.ts'));
const {playerPhoto,positionZh}=await import(moduleUrl('lib/nba-profile.ts'));
const {nbaTeamHref}=await import(moduleUrl('lib/nba.ts'));
const archive=JSON.parse(readFileSync('data/nba-player-history.json','utf8'));
const registry=JSON.parse(readFileSync('data/nba-player-identities.json','utf8'));
const baseline=JSON.parse(readFileSync('docs/nba-remaining-gaps-20261201.json','utf8')).remainingWithoutQualifyingHistory;
const raw=row=>({props:{pageProps:{player:{info:{PERSON_ID:Number(row.nbaId),DISPLAY_FIRST_LAST:row.name},stats:null,gameLogs:[]}}}});

function summary(){
 const file='app/nba-player-profile.tsx',ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='PlayerSummary');
 const code=ts.transpileModule(fn.getText(ast).replace('export function','function'),{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function('React','playerPhoto','positionZh','nbaTeamHref','value',code+';return PlayerSummary;')(React,playerPhoto,positionZh,nbaTeamHref,v=>v===null?'—':v);
}

test('all original 18 gaps have identity-matched, sourced formal competition history',()=>{
 assert.equal(baseline.length,18);
 for(const gap of baseline){
  const row=nbaPlayerHistory(Number(gap.nbaId),gap.name);
  assert.ok(row?.seasons.length,gap.name);assert.equal(row.sourceId,registry.players[gap.nbaId].sourceId);
  assert.equal(row.usage,'display_only');
  for(const s of row.seasons){
   assert.ok(s.games>0);assert.match(s.season,/^20\d\d-\d\d$/);
   assert.ok(s.sources.length);assert.ok(Date.parse(s.verifiedAt)<=Date.parse(archive.generatedAt));
   for(const ref of s.sources){assert.match(ref.sha256,/^[a-f0-9]{64}$/);assert.match(ref.url,/^https:\/\/(gleague\.nba\.com|www\.nba\.com|site\.web\.api\.espn\.com)\//);}
  }
 }
});

test('history refuses incorrect identity and distinguishes transfers and competition phases',()=>{
 assert.equal(nbaPlayerHistory(1643572,'Rafael Unknown'),null);
 assert.equal(nbaPlayerHistory(1,'Rafael Castro'),null);
 const castro=nbaPlayerHistory(1643572,'Rafael Castro').seasons.filter(s=>s.league.startsWith('NBA G League'));
 assert.ok(castro[0].games>0);assert.equal(castro[0].phase,'開季盃');
 assert.ok(nbaHistoricalStats(1643572,'Rafael Castro').league.includes('發展聯盟'));
 const simmons=nbaPlayerHistory(1627732,'Ben Simmons').seasons[0];
 assert.equal(simmons.league,'NBA');assert.match(simmons.season,/^20\d\d-\d\d$/);
});

test('history fills display fields without manufacturing any NBA stats or game logs',()=>{
 for(const row of Object.values(archive.players)){
  const parsed=official.parseOfficialPlayer(raw(row),Number(row.nbaId));
  assert.deepEqual(parsed.stats,{season:'',points:null,rebounds:null,assists:null});assert.deepEqual(parsed.games,[]);
  assert.ok(parsed.history?.seasons.length);
  const card=official.enrichNbaRoster([{id:Number(row.nbaId),name:row.name}],1610612737,null)[0];
  assert.equal(card.averages,undefined);assert.equal(card.supplementalStats.points,row.seasons[0].points);
  assert.equal(card.supplementalStats.season,row.seasons[0].season);
 }
});

test('rendered summaries show all 18 histories, league labels and retain genuine NBA zero',()=>{
 const Summary=summary(),render=data=>renderToStaticMarkup(React.createElement(Summary,{data}));
 for(const row of Object.values(archive.players)){
  const p=official.parseOfficialPlayer(raw(row),Number(row.nbaId)),html=render(p);
  assert.match(html,/已核對賽事成績/);assert.ok(html.includes(row.seasons[0].league));assert.ok(html.includes(row.seasons[0].season));
  assert.match(html,/不代表本季 NBA 表現/);assert.match(html,/核對日期/);
  const zero=render({...p,stats:{season:'2026-27',points:0,rebounds:0,assists:0}});
  assert.match(zero,/NBA · 2026-27/);assert.doesNotMatch(zero,/NBA 場均數據尚未公布/);
 }
});

test('historical competition rows cannot satisfy the NBA individual sample gate',async()=>{
 const {createPlayerStrengthEngine}=await import(moduleUrl('lib/basketball-player-strength.ts'));
 const now=Date.parse(archive.generatedAt),team={net:0,sos:0,strength:0,rest:1,games:20,lastPlayed:now/1000-86400,pointsFor:100,pointsAgainst:100};
 const engine=createPlayerStrengthEngine({league:'NBA',regulationMinutes:48,model:{enabled:true,regularSeasonValidated:true,coefficients:[1,1,1,1,1],sigma:10},snapshot:{capturedAt:archive.generatedAt,source:'test',players:{},teams:{h:team,a:team}}});
 const evidence=Object.values(archive.players).map(row=>({id:Number(row.nbaId),name:row.name,status:'expected',sourceUrl:row.seasons[0].sources[0].url,history:row}));
 assert.ok(engine.rotation(evidence,false).every(row=>row.rating===null));
 const result=engine.applyPlayerStrength({home:{id:'h',league:'NBA'},away:{id:'a',league:'NBA'},phase:2,start:new Date(now+3600000).toISOString()},
  {status:'ready',expected:{home:100,away:100,total:200,margin:0}},evidence,evidence,now);
 assert.equal(result.status,'waiting');assert.equal(result.playerContext.reason,'insufficient_individual_minutes_coverage');assert.equal(result.probabilities,undefined);
});

test('active sport-player API keeps the requested NBA season separate from supplementary history',async t=>{
 const {basketballPlayerProfile}=await import(moduleUrl('lib/basketball-player-profile.ts'));
 t.mock.method(globalThis,'fetch',async input=>{
  const url=new URL(input),match=url.pathname.match(/^\/player\/(\d+)$/),row=match&&archive.players[match[1]];
  if(url.hostname==='www.nba.com'&&row){const payload=raw(row);payload.props.pageProps.player.info.BIRTHDATE=registry.players[row.nbaId].birthDate;return new Response('<script id="__NEXT_DATA__">'+JSON.stringify(payload)+'</script>');}
  return new Response('',{status:503});
 });
 for(const id of ['1643539','1643572','1641844','1627732']){
  const result=await basketballPlayerProfile(id,'NBA',2027,'2');
  assert.equal(result.season,2027);assert.equal(result.phase,'2');assert.deepEqual(result.summary,{});
  assert.deepEqual(result.history,[]);assert.deepEqual(result.games,[]);
  assert.ok(result.supplementalHistory.length);assert.equal(result.supplementalHistory[0].league,archive.players[id].seasons[0].league);
 }
});

test('active profile history table renders competition, count and Taiwan verification date',()=>{
 const code=ts.transpileModule(readFileSync('app/nba-history-records.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const component=new Function('exports','React',code+';return exports.default;')({},React);
 for(const row of Object.values(archive.players)){
  const html=renderToStaticMarkup(React.createElement(component,{rows:row.seasons}));
  assert.match(html,/已核對賽事成績表格/);assert.ok(html.includes(row.seasons[0].league));
  assert.ok(html.includes(new Date(row.seasons[0].verifiedAt).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'})));
 }
});
