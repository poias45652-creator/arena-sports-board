import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleUrl} from './profile-loader.mjs';
import {marketFor} from '../public/regional-basketball/analysis-ui.js';
import {marketCards} from '../public/regional-basketball/market-cards.js';
const {parseDedicatedFeed,dedicatedSnapshot}=await import(moduleUrl('lib/dedicated-super.ts'));
const now=Date.parse('2026-12-26T15:50:00Z');
const board=(age,...rows)=>({fetchedAt:new Date(now-age).toISOString(),code:200,data:[{CatID:102,CatName:'籃球',Items:{List:rows}}]});
// The test prices below are synthetic. All times are Taipei local.
function fixture(name,id,h,a,time){
 const wager=(type,q)=>({WagerTypeID:type,WagerGrpID:10,Odds:[{Status:1,GameID:type,...q}]});
 return {LeagueNameStr:name,Team:[{EvtID:id,HomeTeamStr:h+'(主)',AwayTeamStr:a,Live:false,EvtStatus:1,
  ScheduleTimeStr:'2026/12/27 '+time+':00',Wager:[
  wager(103,{HomeHdp:'3.5',HomeHdpOdds:.92,AwayHdpOdds:.96}),
  wager(104,{OULine:'177.5',OverOdds:.91,UnderOdds:.97}),
  wager(111,{HomeOdds:.67,AwayOdds:1.21})]}]};
}
const nba=fixture('NBA美國職籃',1,'華盛頓巫師','波特蘭拓荒者','02:00');
const nbl=fixture('澳洲國家籃球聯賽',2,'布里斯本子彈','凱恩斯大班','14:00');
const kbl=fixture('韓國籃球聯賽',3,'首爾SK騎士','蔚山現代太陽神','13:00');
const feed=(regionalBasketball,...hot)=>({...board(20000,nba,...hot),regionalBasketball});
test('dedicated category reaches both boards without changing NBA or the quote clock',t=>{
 t.mock.method(Date,'now',()=>now);
 const raw=feed(board(40000,nbl,kbl));
 const result=parseDedicatedFeed(raw);
 assert.equal(result.fetchedAt,raw.fetchedAt);
 assert.deepEqual(result.sportGames.map(r=>r.league),['NBA']);
 assert.equal(result.regionalTzMarkets.length,2);
 for(const [league,home,away,time] of [['NBL','BRI','CNS','14:00'],['KBL','SK','MOB','13:00']]){
  const s={league,info:{teams:[]},tzMarkets:result.regionalTzMarkets};
  const game={home,away,date:'2026-12-27',time,status:'scheduled'};
  const market=marketFor(s,game);
  assert.equal(market.checkedAt,raw.regionalBasketball.fetchedAt);
  assert.deepEqual(market.quotes.map(q=>q.kind),['spread','total','moneyline']);
  assert.equal(marketFor(s,{...game,home:away,away:home}),null);
  assert.equal(marketFor(s,{...game,time:'15:10'}),null);
  const html=marketCards(s,game,{ready:true,margin:4,spreadSigma:10,total:175,totalSigma:13,homeProb:.61,awayProb:.39},market,market.quotes);
  assert.equal(html.match(/class="sport-market-option"/g).length,6);
  assert.match(html,/主讓 -3.5 @0.920/);
  assert.match(html,/客受讓 \+3.5 @0.960/);
  assert.doesNotMatch(html,/NaN|undefined|無法分析/);
 }
});
test('hot-only and duplicate data: keep one fresh view, never reopen a closed primary',()=>{
 assert.equal(parseDedicatedFeed(feed(undefined,kbl),now).regionalTzMarkets.length,1);
 const d=parseDedicatedFeed(feed(board(1000,nbl),nbl),now);
 assert.equal(d.regionalTzMarkets.length,1);
 assert.equal(d.regionalTzMarkets[0].checkedAt,new Date(now-1000).toISOString());
 const closed=structuredClone(nbl);closed.Team[0].EvtStatus=0;
 assert.deepEqual(parseDedicatedFeed(feed(board(1000,closed),nbl),now).regionalTzMarkets,[]);
 assert.deepEqual(parseDedicatedFeed(feed(board(40000,nbl),closed),now).regionalTzMarkets,[]);
});
test('stale, future or malformed secondary data cannot interrupt NBA',()=>{
 for(const extra of [board(120000,kbl),board(-6000,nbl),board(1000,kbl,kbl),board(1000,{LeagueNameStr:'KBL',Team:[{}]})]){
  const result=parseDedicatedFeed(feed(extra),now);
  assert.equal(result.sportGames[0].league,'NBA');
  assert.deepEqual(result.regionalTzMarkets,[]);
 }
 assert.equal(parseDedicatedFeed({...board(121000,nba),regionalBasketball:board(1,kbl)},now),null);
});
test('coalesce concurrent reads, retry one transient failure and stop on access denial',async t=>{
 const key=process.env.XZ_S007_READ_KEY;
 process.env.XZ_S007_READ_KEY='synthetic-test-only-'.repeat(3);
 t.after(()=>{if(key===undefined)delete process.env.XZ_S007_READ_KEY;else process.env.XZ_S007_READ_KEY=key;});
 let clock=now,calls=0;
 t.mock.method(Date,'now',()=>clock);
 t.mock.method(globalThis,'fetch',async()=>{
  calls++;
  if(calls===1)return new Response(null,{status:503});
  if(calls===2)return Response.json(feed(board(119000,kbl)));
  return new Response(null,{status:403});
 });
 const [a,b]=await Promise.all([dedicatedSnapshot(),dedicatedSnapshot()]);
 assert.equal(calls,2);assert.equal(a,b);
 assert.equal(a.regionalTzMarkets.length,1);
 clock+=2000;
 assert.deepEqual((await dedicatedSnapshot()).regionalTzMarkets,[]);
 clock+=12000;
 assert.equal(await dedicatedSnapshot(),null);
 assert.equal(calls,3);
});
test('Dec 27 pregame category: the five observed matches pair to the official schedule',t=>{
 t.mock.method(Date,'now',()=>now);
 const rows=[
  ['NBL','伊拉瓦拉籃球','新西蘭破壞者','12:00','ILL','NZL'],
  ['KBL','首爾SK騎士','蔚山現代太陽神','13:00','SK','MOB'],
  ['KBL','韓國石油公社','首爾三星迅雷','13:00','KOG','SAM'],
  ['NBL','布里斯班子彈','凱恩斯大班','14:00','BRI','CNS'],
  ['KBL','昌原LG獵隼','高陽索諾天空槍手','15:30','LG','SON']
 ];
 const leagues=rows.map(([code,h,a,time],i)=>{
  const r=fixture(code==='KBL'?'韓國籃球聯賽':'澳洲國家籃球聯賽',20+i,h,a,time);
  for(const w of r.Team[0].Wager)w.WagerGrpID=0;
  return r;
 });
 leagues.push(fixture('韓國女子籃球聯賽',50,'韓國石油公社','首爾三星迅雷','13:00'));
 const {regionalTzMarkets:tzMarkets}=parseDedicatedFeed(feed(board(4000,...leagues)));
 assert.equal(tzMarkets.length,5);
 for(const [league,,,time,home,away] of rows){
  const market=marketFor({league,tzMarkets},{date:'2026-12-27',status:'scheduled',time,home,away});
  assert.equal(market?.quotes.length,3,league+' '+home+' '+away);
 }
});
test('member API separates 401/503 from an authenticated response carrying both leagues',async()=>{
 const ts=(await import('typescript')).default;
 const {readFileSync}=await import('node:fs');
 const code=ts.transpileModule(readFileSync('app/api/member-odds/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 let signedIn=false,snapshot=null,reads=0;
 const modules={
  '@/lib/member-identity':{memberIdentity:async()=>signedIn},
  '@/lib/dedicated-super':{dedicatedSnapshot:async()=>{reads++;return snapshot;}}
 };
 const route={};
 new Function('require','exports',code)(key=>modules[key],route);
 const get=()=>route.GET(new Request('https://test.invalid/api/member-odds'));
 assert.equal((await get()).status,401);
 assert.equal(reads,0);
 signedIn=true;
 const failure=await get();
 assert.equal(failure.status,503);
 assert.equal((await failure.json()).code,'source_unavailable');
 snapshot=parseDedicatedFeed(feed(board(4000,nbl,kbl)),now);
 const ok=await get();
 assert.equal(ok.status,200);
 assert.match(ok.headers.get('cache-control'),/private, no-store/);
 const body=await ok.json();
 assert.deepEqual(body.regionalTzMarkets.map(m=>m.league),['NBL','KBL']);
 assert.ok(!Object.hasOwn(body,'regionalBasketball'));
});
