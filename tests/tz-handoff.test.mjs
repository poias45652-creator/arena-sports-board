process.env.APP_ORIGIN='https://site.test';
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import ts from 'typescript';
const modules=new Map();
function moduleUrl(file){
 file=resolve(file);if(modules.has(file))return modules.get(file);
 let code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code=code.replace(/(['"])(\.\.?\/[^'"]+)\1/g,(_all,_quote,path)=>JSON.stringify(moduleUrl(resolve(dirname(file),path+'.ts'))));
 const url='data:text/javascript;base64,'+Buffer.from(code).toString('base64');modules.set(file,url);return url;
}
const {handleTzHandoff,tzHandoffConfig}=await import(moduleUrl('lib/tz-handoff.ts'));
const {readSession}=await import(moduleUrl('lib/arena-session.ts'));
const {issueTableOnlySession}=await import(moduleUrl('lib/platform-access.ts'));
const secret=Buffer.alloc(32,17).toString('base64');
const config=tzHandoffConfig({TZ_HANDOFF_LOGIN_ENABLED:'true',APP_ORIGIN:'https://site.test'});
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=(overrides={})=>b64({alg:'HS256',typ:'JWT'})+'.'+b64({raw_user_id:123,username:'member1',exp:Math.floor(Date.now()/1000)+7200,...overrides})+'.c3ludGhldGljLXNpZ25hdHVyZQ';
function database(approved=true){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 for(const f of ['0002_empty_spot','0003_steady_professor_monster','0004_magical_dagger','0005_smiling_wolverine','0006_wide_nightcrawler','0013_account_login_activity','0014_account_notes_preapprovals'])sql.exec(readFileSync('drizzle/'+f+'.sql','utf8'));
 if(approved)sql.prepare('INSERT INTO account_access VALUES (?,?,?,?)').run('tz:123',1,null,Date.now());
 return {sql,prepare(q){const s=sql.prepare(q);let a=[];return {bind(...v){a=v;return this},async first(){return s.get(...a)||null},async run(){return s.run(...a)}}},async batch(ss){sql.exec('BEGIN');try{const values=[];for(const s of ss)values.push(await s.run());sql.exec('COMMIT');return values;}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
function request(method='POST',action='',{origin='https://site.test',cookie='',attemptId='',body,headers:extra={}}={}){
 const headers={'Content-Type':'application/json',...extra};if(origin!==null)headers.Origin=origin;
 if(cookie)headers.Cookie=cookie;if(attemptId)headers['X-TZ-Login-Attempt']=attemptId;
 return new Request('https://site.test/api/tz-handoff'+action,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});
}
function fixture({approved=true,profileAccount='member1',profileStatus=200,settings={enabled:false},profileFetcher}={}){
 const d=database(approved),calls=[];
 const fetcher=async(url,options)=>{
  calls.push({url,options});
  if(url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')return Response.json({success:true,hostname:'site.test',action:'login'});
  assert.equal(url,'https://www.tz6868.com/api/v1/user');assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.headers.Cookie,undefined);
  if(profileFetcher)return profileFetcher(url,options);
  return Response.json({code:profileStatus,data:profileStatus===200?{user_id:'different-profile-id',user_primary_account:profileAccount}:{}},{status:profileStatus});
 };
 const run=req=>handleTzHandoff(req,d,secret,settings,config,fetcher);
 const start=async(body={username:'member1',turnstileToken:'synthetic-site-challenge'})=>{
  const r=await run(request('POST','',{body}));assert.equal(r.status,200);const result=await r.json();
  return {...result,cookie:r.headers.get('set-cookie').split(';')[0],cookieHeader:r.headers.get('set-cookie')};
 };
 const submit=(a,t=token(),options={})=>run(request('POST','/submit',{origin:'https://www.tz6868.com',body:{attemptId:a.attemptId,pairSecret:a.pairSecret,token:t},...options}));
 const complete=a=>run(request('POST','/complete',{...a,body:{}}));
 return {d,calls,run,start,submit,complete};
}
const count=(f,table)=>f.d.sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
function existing(f,{id='123',name='member1',device='existing-connector-id'}={}){
 f.d.sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)').run('tz:'+id,id,name,device,'old-encrypted-placeholder',Date.now()+7200000,1);
}

test('handoff is off by default and origins are fixed to TZ plus configured HTTPS app',async()=>{
 assert.equal(tzHandoffConfig({}).enabled,false);
 assert.deepEqual(config.allowedOrigins,['https://www.tz6868.com','https://site.test']);
 assert.deepEqual(tzHandoffConfig({APP_ORIGIN:'https://evil.test/path'}).allowedOrigins,['https://www.tz6868.com']);
 const f=fixture();const r=await handleTzHandoff(request('POST','',{body:{username:'member1'}}),f.d,secret,{enabled:false},{...config,enabled:false},()=>{throw Error('no upstream');});
 assert.equal(r.status,503);assert.equal(count(f,'tz_binding_attempts'),0);
});
test('start keeps owner, pair capability and encrypted server state separate',async()=>{
 const f=fixture({settings:{enabled:true,secret:'synthetic-secret'}}),a=await f.start();
 assert.match(a.attemptId,/^[a-f0-9]{64}$/);assert.match(a.pairSecret,/^[a-f0-9]{64}$/);
 assert.match(a.cookieHeader,/HttpOnly; Secure; SameSite=Strict/);assert.ok(a.expiresAt>Date.now());
 assert.doesNotMatch(a.cookie,/member1|pairSecret/);assert.equal(a.cookie.includes(a.pairSecret),false);
 const row=f.d.sql.prepare('SELECT * FROM tz_binding_attempts WHERE member_id=?').get('tz-handoff:'+a.attemptId);
 assert.equal(row.allowed_at,a.expiresAt);assert.equal(row.operation_id.includes(a.pairSecret),false);assert.equal(row.operation_id.includes('member1'),false);
 assert.deepEqual(await (await f.run(request('GET','',a))).json(),{status:'pending'});
 assert.equal(count(f,'arena_sessions'),0);assert.equal(f.calls.length,1);
 assert.equal((await f.run(request('POST','',{body:{username:'member1',turnstileToken:'synthetic-site-challenge'}}))).status,429);
});
test('strict start routing excludes OFA/viewer, passwords and self-reported identity',async()=>{
 for(const body of [{username:'dvp0322'},{username:'aa3344'},{username:'member1',password:'not-read'},{username:'member1',token:'not-read'},{username:'member1',userId:123}]){
  const f=fixture();assert.equal((await f.run(request('POST','',{body}))).status,400);assert.equal(f.calls.length,0);
 }
 const f=fixture();assert.equal((await f.run(request('POST','',{origin:'https://attacker.test',body:{username:'member1'}}))).status,403);
});
test('submit authenticates official token but exposes no token or session until owner completes',async()=>{
 const f=fixture(),a=await f.start(),t=token();const r=await f.submit(a,t);
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'ready'});
 assert.equal(r.headers.get('Access-Control-Allow-Origin'),'https://www.tz6868.com');assert.equal(r.headers.get('Access-Control-Allow-Credentials'),null);assert.equal(r.headers.get('set-cookie'),null);
 assert.equal(f.calls[0].options.headers.Authorization,'Bearer '+t);
 assert.equal(count(f,'arena_sessions'),0);assert.equal(count(f,'tz_bindings'),0);
 const stored=f.d.sql.prepare('SELECT operation_id FROM tz_binding_attempts WHERE member_id=?').get('tz-handoff:'+a.attemptId).operation_id;assert.equal(stored.includes(t),false);
 assert.deepEqual(await (await f.run(request('GET','',a))).json(),{status:'ready'});
 assert.equal((await f.submit(a,t)).status,409);
 const before=f.d.sql.prepare('SELECT * FROM account_access').all();
 const finished=await f.complete(a);assert.equal(finished.status,200);
 assert.equal((await finished.json()).username,'member1');assert.match(finished.headers.get('set-cookie'),/__Host-xz_tz_handoff=;/);
 const session=await readSession(f.d,finished.headers.get('set-cookie').split(';')[0]);assert.equal(session.memberId,'tz:123');
 assert.deepEqual(f.d.sql.prepare('SELECT * FROM account_access').all(),before);
 const binding=f.d.sql.prepare('SELECT * FROM tz_bindings').get();assert.equal(binding.source_user_id,'123');assert.notEqual(binding.source_user_id,'different-profile-id');assert.match(binding.device_id,/^handoff_[a-f0-9]{32}$/);
 assert.equal((await f.complete(a)).status,410);assert.equal(count(f,'arena_sessions'),1);
});
test('complete preserves the existing member device record and grant',async()=>{
 const f=fixture();existing(f,{device:'original-device'});const a=await f.start();await f.submit(a);
 assert.equal((await f.complete(a)).status,200);
 assert.equal(f.d.sql.prepare('SELECT device_id FROM tz_bindings WHERE member_id=?').get('tz:123').device_id,'original-device');
});
test('pair secret cannot poll/complete and wrong owner, tab, origin or pair are rejected before upstream',async()=>{
 const f=fixture(),a=await f.start();
 assert.equal((await f.run(request('GET','',{attemptId:a.attemptId}))).status,410);
 assert.equal((await f.run(request('GET','',{...a,attemptId:'f'.repeat(64)}))).status,409);
 assert.equal((await f.run(request('POST','/complete',{...a,origin:'https://www.tz6868.com',body:{pairSecret:a.pairSecret}}))).status,403);
 assert.equal((await f.run(request('GET','',{...a,cookie:'__Host-xz_tz_handoff='+a.pairSecret}))).status,410);
 assert.equal((await f.submit({...a,pairSecret:'f'.repeat(64)})).status,410);
 assert.equal((await f.submit(a,token(),{origin:'https://attacker.test'})).status,403);
 assert.equal(f.calls.length,0);
});
test('submit schema forbids device and identity claims; missing Origin is allowed with pair capability',async()=>{
 const f=fixture(),a=await f.start();
 for(const extra of [{deviceId:'self-device'},{username:'attacker'},{userId:1},{isAdmin:true}])assert.equal((await f.run(request('POST','/submit',{origin:null,body:{attemptId:a.attemptId,pairSecret:a.pairSecret,token:token(),...extra}}))).status,400);
 assert.equal(f.calls.length,0);assert.equal((await f.submit(a,token(),{origin:null})).status,200);
});
test('preflight allows only approved browser origins, POST and Content-Type',async()=>{
 const f=fixture(),headers={'access-control-request-method':'POST','access-control-request-headers':'Content-Type'};
 const r=await f.run(request('OPTIONS','/submit',{origin:'https://www.tz6868.com',headers}));assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),'https://www.tz6868.com');
 for(const origin of ['null','https://evil.test','chrome-extension://unapproved',null])assert.equal((await f.run(request('OPTIONS','/submit',{origin,headers}))).status,403);
 assert.equal((await f.run(request('OPTIONS','/submit',{origin:'https://www.tz6868.com',headers:{...headers,'access-control-request-headers':'Authorization'}}))).status,403);
 assert.equal(f.calls.length,0);
});
test('wrong account, expired token and official rejection leave failed state without a session',async()=>{
 for(const [options,t] of [[{},token({username:'other'})],[{},token({exp:1})],[{profileAccount:'other'},token()],[{profileStatus:401},token()]]){
  const f=fixture(options),a=await f.start();assert.equal((await f.submit(a,t)).status,422);
  assert.equal((await (await f.run(request('GET','',a))).json()).status,'failed');
  assert.equal((await f.complete(a)).status,409);assert.equal(count(f,'arena_sessions'),0);assert.equal(count(f,'tz_bindings'),0);
 }
});
test('a different source ID or account cannot take over or remap an existing grant',async()=>{
 for(const data of [{id:'456',name:'member1'},{id:'123',name:'different-user'}]){
  const f=fixture();existing(f,data);const before=f.d.sql.prepare('SELECT * FROM tz_bindings').all(),a=await f.start();await f.submit(a);
  const r=await f.complete(a);assert.equal(r.status,409);assert.equal((await r.json()).code,'identity_conflict');
  assert.deepEqual(f.d.sql.prepare('SELECT * FROM tz_bindings').all(),before);assert.equal(count(f,'arena_sessions'),0);
 }
});
test('unapproved, disabled and expired grants still cannot obtain a session',async()=>{
 for(const mode of ['unapproved','disabled','expired']){
  const f=fixture({approved:mode!=='unapproved'});if(mode==='disabled')f.d.sql.prepare('UPDATE account_access SET enabled=0').run();if(mode==='expired')f.d.sql.prepare('UPDATE account_access SET expires_at=?').run(Date.now()-1);
  const a=await f.start();await f.submit(a);assert.equal((await f.complete(a)).status,403);assert.equal(count(f,'arena_sessions'),0);
 }
});
test('concurrent submit claims the pair only once',async()=>{
 const f=fixture(),a=await f.start();const results=await Promise.all([f.submit(a),f.submit(a)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(f.calls.length,1);
});
test('concurrent completion consumes the verified identity only once',async()=>{
 const f=fixture(),a=await f.start();await f.submit(a);
 const results=await Promise.all([f.complete(a),f.complete(a)]),statuses=results.map(r=>r.status).sort();
 assert.equal(statuses[0],200);assert.ok([409,410].includes(statuses[1]));assert.equal(count(f,'arena_sessions'),1);
});
test('oversize input and an expired ready row fail without sending or establishing credentials',async()=>{
 const f=fixture();assert.equal((await f.run(request('POST','',{body:{username:'member1',turnstileToken:'x'.repeat(5000)}}))).status,400);
 assert.equal(count(f,'tz_binding_attempts'),0);const a=await f.start();
 assert.equal((await f.submit(a,'x'.repeat(20001))).status,400);assert.equal(f.calls.length,0);
 await f.submit(a);f.d.sql.prepare('UPDATE tz_binding_attempts SET allowed_at=1 WHERE member_id=?').run('tz-handoff:'+a.attemptId);
 assert.equal((await f.complete(a)).status,410);assert.equal(count(f,'arena_sessions'),0);
});
test('cancel during official verification prevents a late result from reviving the attempt',async()=>{
 let release,entered;const barrier=new Promise(r=>{release=r}),started=new Promise(r=>{entered=r});
 const f=fixture({profileFetcher:async()=>{entered();await barrier;return Response.json({code:200,data:{user_primary_account:'member1'}});}}),a=await f.start();
 const pending=f.submit(a);await started;
 assert.equal((await f.run(request('DELETE','',a))).status,200);release();assert.equal((await pending).status,410);
 assert.equal((await f.run(request('GET','',a))).status,410);assert.equal(count(f,'arena_sessions'),0);
});
test('consumed result cannot be replayed after a later local transaction fails',async()=>{
 const f=fixture(),a=await f.start();await f.submit(a);f.d.batch=async()=>{throw Error('synthetic local database failure');};
 assert.equal((await f.complete(a)).status,503);assert.equal((await f.complete(a)).status,410);assert.equal(count(f,'arena_sessions'),0);
});
test('expired namespaced state cleanup never removes existing rate-limit records',async()=>{
 const f=fixture();f.d.sql.prepare('INSERT INTO tz_binding_attempts VALUES (?,?,?)').run('tz-handoff:expired',1,'unused');
 f.d.sql.prepare('INSERT INTO tz_binding_attempts VALUES (?,?,?)').run('super-entry:tz:123',1,'must-stay');
 await f.start();assert.equal(f.d.sql.prepare('SELECT * FROM tz_binding_attempts WHERE member_id=?').get('tz-handoff:expired'),undefined);
 assert.equal(f.d.sql.prepare('SELECT operation_id FROM tz_binding_attempts WHERE member_id=?').get('super-entry:tz:123').operation_id,'must-stay');
});
test('guarded table-only issuer atomically requires the same verified binding',async()=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.XZ_PLATFORM_BRIDGE_KEY;
 process.env.XZ_PLATFORM_BRIDGE_KEY='synthetic-bridge-key-'.repeat(3);globalThis.fetch=async()=>Response.json({allowed:true});
 try{
  const f=fixture();existing(f);
  f.d.sql.exec('CREATE TABLE xz_portal_sessions(token_hash TEXT PRIMARY KEY,member_id TEXT,expires_at INTEGER)');
  const guard={sourceUserId:'123',username:'member1',verifiedAt:1,encryptedToken:'old-encrypted-placeholder'};
  const ok=await issueTableOnlySession(f.d,'tz:123','member1',Date.now()+3600000,guard);
  assert.match(ok,/^__Host-xz_portal=[a-f0-9]{64};/);assert.equal(count(f,'xz_portal_sessions'),1);
  const before=f.d.sql.prepare('SELECT * FROM xz_portal_sessions').all();
  const original=f.d.prepare.bind(f.d);let changed=false;
  f.d.prepare=q=>{if(!changed&&q.startsWith('INSERT INTO xz_portal_sessions')){changed=true;f.d.sql.prepare('UPDATE tz_bindings SET source_user_id=?,username=?').run('456','other-member');}return original(q);};
  assert.equal(await issueTableOnlySession(f.d,'tz:123','member1',Date.now()+3600000,guard),null);
  assert.deepEqual(f.d.sql.prepare('SELECT * FROM xz_portal_sessions').all(),before);
 }finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.XZ_PLATFORM_BRIDGE_KEY;else process.env.XZ_PLATFORM_BRIDGE_KEY=oldKey;}
});
