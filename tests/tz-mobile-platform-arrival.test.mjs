import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
import {createDatabase,migrate} from '../server/database.mjs';
import {moduleUrl} from './profile-loader.mjs';

const {androidChrome,markAndroidTzLogin,sessionCookie,hash}=await import(moduleUrl('lib/arena-session.ts'));
const {portalCookie}=await import(moduleUrl('lib/platform-access.ts'));
const {pickerArrivalProof,confirmPickerArrival}=await import(moduleUrl('lib/tz-platform-arrival.ts'));
const origin='https://site.test';
process.env.APP_ORIGIN=origin;
const ua='Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36';
const req=(method='GET',headers={})=>new Request(origin+'/platforms',{method,headers:{'user-agent':ua,origin,...headers}});
const cookieValue=cookie=>cookie.split(';')[0];
const session='a'.repeat(64),sportCookie=cookieValue(sessionCookie(session,600)),memberId='tz:fixture';
const identity={memberId,username:'fixture',sports:true,canCheckTable:true};
const receipt=(token=session,age=0,source='tz',request=req('POST'))=>{
 const response=markAndroidTzLogin(new Response(null),request,source,token,Date.now()-age);
 return response.headers.get('set-cookie')?.split(';')[0];
};

test('only an Android Chrome TZ login issues a temporary receipt tied to the same session',()=>{
 assert.equal(androidChrome(req('GET',{'sec-ch-ua':'"Chromium";v="135", "Google Chrome";v="135"'})),true);
 for(const other of [ua.replace('Android 14','Mac OS X'),ua.replace('Pixel 7','Pixel 7; wv'),ua+' SamsungBrowser/28',ua+' EdgA/135',ua+' OPR/88',ua+' Line/14']){
  assert.equal(receipt(session,0,'tz',req('POST',{'user-agent':other})),undefined);
 }
 assert.equal(androidChrome(req('GET',{'sec-ch-ua':'"Chromium";v="134", "Brave";v="134"'})),false);
 assert.equal(receipt(session,0,'ofa'),undefined);
 const value=receipt();
 const shown=(headers,user=identity)=>pickerArrivalProof(req('GET',headers),user);
 const cookie=sportCookie+'; '+value;
 assert.match(shown({cookie}),/^[a-f0-9]{64}$/);
 assert.equal(shown({cookie:sportCookie}),'');
 assert.equal(shown({cookie:sessionCookie('d'.repeat(64),600)+'; '+value}),'');
 assert.equal(shown({cookie:cookie+'; '+value}),'');
 assert.equal(shown({cookie:sportCookie+'; '+receipt(session,600001)}),'');
 assert.equal(shown({cookie,'sec-purpose':'prefetch;prerender'}),'');
 assert.equal(pickerArrivalProof(req('HEAD',{cookie}),identity),'');
 assert.equal(shown({cookie},{...identity,memberId:'ofa:fixture'}),'');
});

test('one rendered picker per authorised TZ session counts once across retries, races and session kinds',async()=>{
 const pg=new PGlite();
 const query=async(sql,values=[])=>sql.includes('CREATE TABLE')?pg.exec(sql):pg.query(sql,values);
 const pool={query,connect:async()=>({query,release(){}})};
 const oldFetch=globalThis.fetch,oldKey=process.env.XZ_PLATFORM_BRIDGE_KEY;
 process.env.XZ_PLATFORM_BRIDGE_KEY='x'.repeat(64);
 let allowed=true;
 globalThis.fetch=async()=>Response.json({allowed},{status:allowed?200:403});
 try{
  await migrate(pool);await migrate(pool);
  await pg.exec('SET search_path TO yj_platform_v1,pg_catalog');
  const db=createDatabase(pool),now=Date.now(),later=now+600000;
  await db.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)').bind(memberId,'1','fixture','test','fixture',later,now).run();
  await db.prepare('INSERT INTO account_access(member_id,enabled,updated_at) VALUES(?,1,?)').bind(memberId,now).run();
  const totals=async()=>Number((await db.prepare('SELECT COALESCE(sum(total),0) AS total FROM android_tz_platform_arrivals').first()).total);
  const callbacks=[];
  for(const sports of [true,false]){
   const token=sports?session:'b'.repeat(64);
   const cookie=cookieValue((sports?sessionCookie:portalCookie)(token,600))+'; '+receipt(token);
   await db.prepare(`INSERT INTO ${sports?'arena_sessions':'xz_portal_sessions'}(token_hash,member_id,expires_at) VALUES(?,?,?)`).bind(await hash(token),memberId,later).run();
   const proof=pickerArrivalProof(req('GET',{cookie}),{...identity,sports});
   const complete=(extra={})=>confirmPickerArrival(req('POST',{cookie,'x-xz-picker-arrival':proof,...extra}),db);
   assert.equal((await complete({origin:'https://wrong.test'})).status,403);
   assert.equal((await complete({'x-xz-picker-arrival':'bad'})).status,400);
   assert.equal((await complete({'x-xz-picker-arrival':'0'.repeat(64)})).status,403);
   assert.equal((await complete({cookie:''})).status,401);
   if(!sports){allowed=false;assert.equal((await complete()).status,403);allowed=true;}
   callbacks.push(complete);
   assert.equal(await totals(),0);
  }
  const responses=await Promise.all(callbacks.flatMap(call=>[call(),call()]));
  assert.ok(responses.every(r=>r.status===204 && !r.headers.has('set-cookie')));
  assert.equal(await totals(),2);
  assert.equal((await callbacks[0]()).status,204);
  assert.equal(await totals(),2);
 }finally{await pg.close();globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.XZ_PLATFORM_BRIDGE_KEY;else process.env.XZ_PLATFORM_BRIDGE_KEY=oldKey;}
});

test('the selection page confirms a visible, selectable render after prerender and ignores repeat visibility changes',async()=>{
 const document=new EventTarget(),window=new EventTarget(),selector={options:[{disabled:false}],addEventListener(){}};
 const form={dataset:{arrivalProof:'proof'}};
 const elements={'xz-platform':selector,launch:form,'connection-status':{},'star-chart':{getContext:()=>null}};
 document.getElementById=id=>elements[id];
 document.prerendering=true;document.visibilityState='hidden';
 const calls=[];
 vm.runInNewContext(readFileSync('public/member-platforms/picker.js','utf8'),{document,window,navigator:{onLine:true},requestAnimationFrame:f=>f(),fetch:(path,init)=>{calls.push({path,init});return Promise.resolve({status:204});}});
 assert.equal(calls.length,0);
 document.prerendering=false;document.dispatchEvent(new Event('prerenderingchange'));
 assert.equal(calls.length,0);
 document.visibilityState='visible';document.dispatchEvent(new Event('visibilitychange'));
 document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('online'));
 assert.equal(calls.length,1);
 assert.equal(calls[0].path,'/platforms/arrival');
 assert.equal(calls[0].init.method,'POST');
 assert.equal(calls[0].init.headers['X-XZ-Picker-Arrival'],'proof');
});
