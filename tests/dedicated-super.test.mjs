import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleUrl} from './profile-loader.mjs';
import {initialAnalysisDay,marketFor} from '../public/regional-basketball/analysis-ui.js';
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
 const captures=[];
 const modules={
  'next/server':{after:fn=>fn()},
  '@/db':{getRawDb:()=>({})},
  '@/server/regional-basketball/market-archive.mjs':{
    archivedPrices:async(_db,league,day)=>[league,day],
    saveRegionalPrices:async(_db,markets)=>captures.push(markets.length)
  },
  '@/lib/member-identity':{memberIdentity:async()=>signedIn},
  '@/lib/dedicated-super':{dedicatedSnapshot:async()=>{reads++;return snapshot;}}
 };
 const route={};
 new Function('require','exports',code)(key=>modules[key],route);
 const get=(query='')=>route.GET(new Request('https://test.invalid/api/member-odds'+query));
 const archive='?archive=NBL&date=2026-12-28';
 assert.equal((await get(archive)).status,401);
 assert.equal((await get()).status,401);
 assert.equal(reads,0);
 signedIn=true;
 assert.equal((await get('?archive=NBA&date=2026-12-28')).status,400);
 assert.deepEqual(await (await get(archive)).json(),['NBL','2026-12-28']);
 assert.equal(reads,0);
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
 assert.deepEqual(captures,[2]);
});

import {snapshot as seasonAsset} from '../server/regional-basketball/archive.mjs';
import {incomingPrices,archivedPrices} from '../server/regional-basketball/market-archive.mjs';

test('Dec 29 schedule uses live league identities, automatic dates and per-play archives',async t=>{
 const now=Date.parse('2026-12-28T19:40:00+08:00');
 const clock=t.mock.method(Date,'now',()=>now);
 const data=[
  ['NBL','澳洲國家籃球聯賽','悉尼國王','墨爾本聯隊','16:30','SYD','MEL'],
  ['KBL','韓國籃球聯賽','安陽正官庄赤紅火箭','昌原LG獵隼','18:00','JJK','LG']
 ];
 const rows=data.map(([,league,h,a,time],i)=>{
  const row=fixture(league,100+i,h,a,time);
  row.Team[0].ScheduleTimeStr='2026/12/29 '+time+':00';
  for(const wager of row.Team[0].Wager)wager.WagerGrpID=i===0?10:0;
  return row;
 });
 const raw=feed(board(10000,...rows,fixture('土耳其TKBL女子',103,'原州DB','水原KT','18:00'),
      fixture('澳洲女子國家籃球聯賽',104,'悉尼國王','墨爾本聯隊','16:30')));
 raw.fetchedAt=new Date(now-20000).toISOString();
 raw.regionalBasketball.fetchedAt=new Date(now-10000).toISOString();
 const {regionalStatus,regionalTzMarkets:live}=parseDedicatedFeed(raw,now);
 assert.deepEqual(regionalStatus,{checkedAt:raw.regionalBasketball.fetchedAt,NBL:1,KBL:1});
 assert.equal(live.length,2);
 assert.equal(incomingPrices(live,now).length,6);
 assert.deepEqual(incomingPrices([...live,...live],now),[]);
 assert.deepEqual(incomingPrices(live,now+120000),[]);
 for(const [league,,,,time,home,away] of data){
  clock.mock.mockImplementation(()=>now);
  const all=await seasonAsset('/data/'+league.toLowerCase()+'-team-games.json');
  const s={league,all,tzMarkets:live,view:'analysis',info:{teams:[]}};
  const g=all.find(x=>x.date==='2026-12-29'&&x.time===time&&x.home===home&&x.away===away);
  assert.ok(g);
  assert.equal(initialAnalysisDay(s,'2026-12-28'),g.date);
  assert.equal(initialAnalysisDay({...s,tzMarkets:[]},'2026-12-28'),g.date);
  assert.equal(initialAnalysisDay({...s,datePinned:true},'2026-12-28'),'2026-12-28');
  assert.equal(initialAnalysisDay({...s,view:'live'},'2026-12-28'),'2026-12-28');
  const m=marketFor(s,g);
  assert.deepEqual(m.quotes.map(q=>q.kind),['spread','total','moneyline']);
  assert.equal(marketFor(s,{...g,home:away,away:home}),null);
  const tip=Date.parse(m.startsAt);
  const fakeDb={prepare:()=>({bind:()=>({all:async()=>({results:incomingPrices([m],now)
   .map(r=>({...r,price:JSON.stringify({...r.quote,privateField:42})}))})})})};
  assert.deepEqual(await archivedPrices(fakeDb,league,g.date,tip-1),[]);
  const saved=await archivedPrices(fakeDb,league,g.date,tip+500);
  assert.equal(saved.length,1);
  assert.equal(saved[0].current,false);
  assert.ok(!JSON.stringify(saved).includes('privateField'));
  const state={...s,tzMarkets:[],priceArchive:saved};
  assert.equal(marketFor(state,g),null);
  clock.mock.mockImplementation(()=>tip+500);
  const past=marketFor(state,{...g,status:'in_progress'});
  assert.equal(past.quotes.length,3);
  const html=marketCards(state,g,{ready:false},past,past.quotes);
  assert.equal(html.match(/賽前存檔/g).length,3);
  assert.equal(html.match(/class="sport-market-option"/g).length,6);
  assert.deepEqual(await archivedPrices(fakeDb,league,g.date,tip+2*86400000),[]);
  assert.deepEqual(incomingPrices(saved,now),[]);
 }
});
test('a broken KBL view does not drop NBL, and a matching event number in another league is independent',()=>{
 const malformed=structuredClone(kbl);
 malformed.Team[0].Wager=null;
 for(const bad of [[kbl,kbl],[malformed]]){
  const result=parseDedicatedFeed(feed(board(1000,nbl,...bad)),now);
  assert.deepEqual(result.regionalTzMarkets.map(m=>m.league),['NBL']);
  assert.equal(result.regionalStatus.KBL,null);
  assert.equal(result.regionalStatus.NBL,1);
 }
 const overlapping=structuredClone(kbl);
 overlapping.Team[0].EvtID=nbl.Team[0].EvtID;
 const both=parseDedicatedFeed(feed(board(1000,nbl),overlapping),now);
 assert.deepEqual(both.regionalTzMarkets.map(m=>m.league),['NBL','KBL']);
});
