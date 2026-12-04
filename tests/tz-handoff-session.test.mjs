import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {moduleUrl} from './profile-loader.mjs';

process.env.APP_ORIGIN='https://site.test';
const {readTzHandoffSession}=await import(moduleUrl('lib/tz-handoff-session.ts'));
const {gateRequest}=await import(moduleUrl('server/request-gate.ts'));
const {hash,sessionCookie}=await import(moduleUrl('lib/arena-session.ts'));
const {portalCookie}=await import(moduleUrl('lib/platform-access.ts'));
const SPORTS_TOKEN='a'.repeat(64),PORTAL_TOKEN='b'.repeat(64);
const SPORTS_COOKIE=sessionCookie(SPORTS_TOKEN,60).split(';')[0];
const PORTAL_COOKIE=portalCookie(PORTAL_TOKEN,60).split(';')[0];

async function fixture(t,{sports=true,portal=false,enabled=1,grantExpires=null,bindingExpires=Date.now()+60000,sessionExpires=Date.now()+60000}={}){
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for(const f of ['0002_empty_spot','0003_steady_professor_monster','0005_smiling_wolverine','0006_wide_nightcrawler'])sql.exec(readFileSync('drizzle/'+f+'.sql','utf8'));
  sql.exec('CREATE TABLE xz_portal_sessions(token_hash TEXT PRIMARY KEY,member_id TEXT NOT NULL REFERENCES tz_bindings(member_id),expires_at INTEGER NOT NULL)');
  const statements=[];
  const db={prepare(query){
    statements.push(query);
    const statement=sql.prepare(query);let values=[];
    return {bind(...args){values=args;return this;},async first(){return statement.get(...values)||null;}};
  }};
  sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)')
    .run('tz:123','123','fixture-member','synthetic-device','synthetic-encrypted-placeholder',bindingExpires,Date.now());
  if(sports){
    sql.prepare('INSERT INTO account_access(member_id,enabled,expires_at,updated_at) VALUES(?,?,?,?)').run('tz:123',enabled,grantExpires,Date.now());
    sql.prepare('INSERT INTO arena_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)').run(await hash(SPORTS_TOKEN),'tz:123',sessionExpires);
  }
  if(portal)sql.prepare('INSERT INTO xz_portal_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)').run(await hash(PORTAL_TOKEN),'tz:123',sessionExpires);
  return {sql,db,statements,run:async(cookie=SPORTS_COOKIE,options={})=>{
    const req=request(cookie,options),blocked=await gateRequest(req,db);
    return blocked??readTzHandoffSession(req,()=>db,options.enabled??true);
  }};
}
function request(cookie='',{origin,site='same-origin',method='GET'}={}){
  const headers={cookie};if(origin!==undefined)headers.origin=origin;if(site!==null)headers['sec-fetch-site']=site;
  return new Request('https://site.test/api/tz-handoff/session',{method,headers});
}
function checkHeaders(response){
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('set-cookie'),null);
  assert.equal(response.headers.get('access-control-allow-origin'),null);
  assert.equal(response.headers.get('access-control-allow-credentials'),null);
}
function bridge(t,responder){
  const previous=process.env.XZ_PLATFORM_BRIDGE_KEY;
  process.env.XZ_PLATFORM_BRIDGE_KEY='synthetic-bridge-key-'.repeat(3);
  t.after(()=>{if(previous===undefined)delete process.env.XZ_PLATFORM_BRIDGE_KEY;else process.env.XZ_PLATFORM_BRIDGE_KEY=previous;});
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls++;
    assert.equal(url,'https://xingzhun-original-test.onrender.com/internal/member-access');
    assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),{username:'fixture-member',operation:'check'});
    return responder();
  });
  return ()=>calls;
}
const signedIn={signedIn:true,username:'fixture-member',memberId:'tz:123',source:'tz',testOnly:false};

test('sports confirmation reads the real session and grant without network calls, writes or credentials',async t=>{
  const f=await fixture(t);
  t.mock.method(globalThis,'fetch',()=>{throw Error('sports confirmation must not call upstream');});
  const before=f.sql.prepare('SELECT * FROM account_access').all();
  const response=await f.run();
  assert.equal(response.status,200);checkHeaders(response);
  assert.deepEqual(await response.json(),signedIn);
  assert.deepEqual(f.sql.prepare('SELECT * FROM account_access').all(),before);
  assert.ok(f.statements.every(sql=>sql.startsWith('SELECT ')));
  assert.ok(f.statements.every(sql=>!sql.includes('encrypted_token')));
});

test('portal-only confirmation passes the real request gate and checks baccarat access without granting sports',async t=>{
  const f=await fixture(t,{sports:false,portal:true}),calls=bridge(t,()=>Response.json({allowed:true}));
  const response=await f.run(PORTAL_COOKIE);
  assert.equal(response.status,200);checkHeaders(response);assert.deepEqual(await response.json(),signedIn);
  assert.equal(calls(),1);assert.equal(f.sql.prepare('SELECT count(*) AS n FROM account_access').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
  assert.ok(f.statements.every(sql=>sql.startsWith('SELECT ')));
});

test('portal confirmation exception leaves other methods, sibling paths and sports APIs protected',async t=>{
  const f=await fixture(t,{sports:false,portal:true});
  const paths=[
    ...['POST','PUT','PATCH','DELETE','OPTIONS','HEAD'].map(method=>['/api/tz-handoff/session',method]),
    ['/api/tz-handoff/session/extra','GET'],['/api/tz-handoff/session-other','GET'],['/api/hr9988','POST'],
  ];
  for(const [path,method] of paths){
    const blocked=await gateRequest(new Request('https://site.test'+path,{method,headers:{cookie:PORTAL_COOKIE,'sec-fetch-site':'same-origin'}}),f.db);
    assert.equal(blocked?.status,401,method+' '+path);
  }
});

test('passing the portal confirmation gate never bypasses feature, origin or session checks',async t=>{
  const f=await fixture(t,{sports:false,portal:true});
  t.mock.method(globalThis,'fetch',()=>{throw Error('rejected requests must not reach the access bridge');});
  for(const [cookie,options,status] of [
    [PORTAL_COOKIE,{enabled:false},503],
    [PORTAL_COOKIE,{origin:'https://evil.test'},403],
    [PORTAL_COOKIE,{site:'cross-site'},403],
    ['',{},401],
  ]){
    const response=await f.run(cookie,options);assert.equal(response.status,status);checkHeaders(response);
    assert.equal((await response.json()).signedIn,false);
  }
});

test('a disabled sports grant does not invalidate an independently allowed portal',async t=>{
  const f=await fixture(t,{enabled:0,portal:true});bridge(t,()=>Response.json({allowed:true}));
  const response=await f.run(SPORTS_COOKIE+'; '+PORTAL_COOKIE);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),signedIn);
});

test('absent, duplicate, expired and disabled sports sessions never confirm',async t=>{
  for(const mode of ['absent','duplicate','session-expired','binding-expired','grant-expired','disabled']){
    await t.test(mode,async t=>{
      const past=Date.now()-1;
      const f=await fixture(t,{sessionExpires:mode==='session-expired'?past:Date.now()+60000,bindingExpires:mode==='binding-expired'?past:Date.now()+60000,grantExpires:mode==='grant-expired'?past:null,enabled:mode==='disabled'?0:1});
      const cookie=mode==='absent'?'':mode==='duplicate'?SPORTS_COOKIE+'; '+SPORTS_COOKIE:SPORTS_COOKIE;
      const response=await f.run(cookie);assert.equal(response.status,401);checkHeaders(response);assert.deepEqual(await response.json(),{signedIn:false});
    });
  }
});

test('expired portal or binding never reaches the access bridge',async t=>{
  for(const field of ['sessionExpires','bindingExpires']){
    await t.test(field,async t=>{
      const f=await fixture(t,{sports:false,portal:true,[field]:Date.now()-1});
      t.mock.method(globalThis,'fetch',()=>{throw Error('expired identity must not reach bridge');});
      assert.equal((await f.run(PORTAL_COOKIE)).status,401);
    });
  }
});

test('revoked baccarat access does not confirm and an unavailable bridge returns 503',async t=>{
  for(const mode of ['revoked','unavailable']){
    await t.test(mode,async t=>{
      const f=await fixture(t,{sports:false,portal:true}),calls=bridge(t,()=>mode==='revoked'?Response.json({allowed:false},{status:403}):new Response('',{status:503}));
      const response=await f.run(PORTAL_COOKIE);
      assert.equal(response.status,mode==='revoked'?401:503);checkHeaders(response);assert.equal((await response.json()).signedIn,false);assert.equal(calls(),1);
    });
  }
});

test('binding/source/username conflicts never report a TZ login',async t=>{
  for(const mode of ['source-id','duplicate-name','duplicate-id','ofa-source']){
    await t.test(mode,async t=>{
      const f=await fixture(t);
      if(mode==='source-id')f.sql.prepare('UPDATE tz_bindings SET source_user_id=?').run('456');
      if(mode==='ofa-source')f.sql.prepare('UPDATE tz_bindings SET username=?').run('dvp0322');
      if(mode.startsWith('duplicate'))f.sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)')
        .run('tz:456',mode==='duplicate-id'?'123':'456',mode==='duplicate-name'?'FIXTURE-MEMBER':'other-member','device','placeholder',Date.now()+60000,Date.now());
      const response=await f.run();assert.equal(response.status,409);checkHeaders(response);assert.equal((await response.json()).code,'identity_conflict');
    });
  }
});

test('a portal revoked or changed while the access bridge is pending never confirms',async t=>{
  for(const mode of ['logout','binding-expired','renamed','source-id']){
    await t.test(mode,async t=>{
      const f=await fixture(t,{sports:false,portal:true});
      bridge(t,()=>{
        if(mode==='logout')f.sql.exec('DELETE FROM xz_portal_sessions');
        if(mode==='binding-expired')f.sql.exec('UPDATE tz_bindings SET expires_at=1');
        if(mode==='renamed')f.sql.exec("UPDATE tz_bindings SET username='different-member'");
        if(mode==='source-id')f.sql.exec("UPDATE tz_bindings SET source_user_id='456'");
        return Response.json({allowed:true});
      });
      const response=await f.run(PORTAL_COOKIE);
      assert.equal(response.status,['logout','binding-expired'].includes(mode)?401:409);assert.equal((await response.json()).signedIn,false);
    });
  }
});

test('feature-off, method and cross-origin requests reject before opening the database',async()=>{
  const noDb=()=>{throw Error('database must not be read');};
  const disabled=await readTzHandoffSession(request(),noDb,false);
  assert.equal(disabled.status,503);checkHeaders(disabled);
  const wrongMethod=await readTzHandoffSession(request('',{method:'POST'}),noDb,true);assert.equal(wrongMethod.status,405);checkHeaders(wrongMethod);
  for(const options of [{origin:'https://evil.test'},{origin:'null'},{site:'cross-site'},{site:'same-site'},{site:'none'},{site:null},{origin:'https://site.test',site:'cross-site'}]){
    const response=await readTzHandoffSession(request('',options),noDb,true);assert.equal(response.status,403,JSON.stringify(options));checkHeaders(response);
  }
});

test('same-origin GET accepts browser metadata without Origin or an exact Origin without metadata',async t=>{
  const f=await fixture(t);
  for(const options of [{},{origin:'https://site.test'},{origin:'https://site.test',site:null}])assert.equal((await f.run(SPORTS_COOKIE,options)).status,200);
});

test('database failure is a private unavailable result rather than a success or cookie change',async()=>{
  const response=await readTzHandoffSession(request(),()=>{throw Error('synthetic unavailable');},true);
  assert.equal(response.status,503);checkHeaders(response);assert.equal((await response.json()).signedIn,false);
});
