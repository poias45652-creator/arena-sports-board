import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {build} from 'esbuild';

// Bundle the real HTTP adapter and shared verifier with only synthetic fixtures.
// The injected official endpoint below never reaches the network.
const bundle=await build({entryPoints:['tz-handoff-test/server.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',loader:{'.sql':'text'},logLevel:'silent'});
const {readTestConfig,createTestApp,TEST_SESSION_COOKIE,TEST_OWNER_COOKIE}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const ORIGIN='https://handoff-review.test';
const baseEnv={APP_ORIGIN:ORIGIN,TZ_HANDOFF_TEST_USERNAME:'member1',TZ_HANDOFF_TEST_USER_ID:'123',TZ_BINDING_KEY:Buffer.alloc(32,19).toString('base64'),PORT:'10000'};
const token=(claims={})=>[Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),Buffer.from(JSON.stringify({raw_user_id:123,username:'member1',exp:Math.floor(Date.now()/1000)+7200,...claims})).toString('base64url'),'synthetic_signature'].join('.');
const cookieJar=response=>response.headers.getSetCookie().filter(value=>!value.includes('Max-Age=0')).map(value=>value.split(';')[0]).join('; ');

async function fixture(t,{profileStatus=200}={}){
 const calls=[];
 const app=createTestApp(readTestConfig(baseEnv),{assetRoot:new URL('../tz-handoff-test/',import.meta.url),fetcher:async(url,options)=>{
  calls.push({url,options});
  return Response.json(profileStatus===200?{code:200,data:{user_primary_account:'member1'}}:{code:401},{status:profileStatus});
 }});
 app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 t.after(async()=>{app.server.closeAllConnections();await app.close();});
 const address='http://127.0.0.1:'+app.server.address().port;
 const request=async(path,{method='GET',body,headers={},cookie,origin}={})=>{
  const data=body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body);
  return new Promise((resolve,reject)=>{
   const req=httpRequest(address+path,{method,headers:{Host:'handoff-review.test','X-Forwarded-Proto':'https',Connection:'close',...(origin?{Origin:origin}:{}),...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{}),...headers}},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);res.on('end',()=>{
     const outputHeaders=new Headers();for(let n=0;n<res.rawHeaders.length;n+=2)outputHeaders.append(res.rawHeaders[n],res.rawHeaders[n+1]);
     resolve(new Response([204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks),{status:res.statusCode,headers:outputHeaders}));
    });
   });req.on('error',reject);req.end(data);
  });
 };
 const start=async()=>{const response=await request('/api/tz-handoff',{method:'POST',origin:ORIGIN,body:{username:'member1'}});assert.equal(response.status,200);return {...await response.json(),cookie:cookieJar(response),response};};
 const submit=async(pair,value=token())=>request('/api/tz-handoff/submit',{method:'POST',body:{attemptId:pair.attemptId,pairSecret:pair.pairSecret,token:value}});
 const complete=async(pair,extra={})=>request('/api/tz-handoff/complete',{method:'POST',origin:ORIGIN,cookie:pair.cookie,headers:{'X-TZ-Login-Attempt':pair.attemptId},...extra});
 return {...app,calls,request,start,submit,complete};
}

test('staging rejects production configuration and seeds only the fixed original member',async t=>{
 for(const extra of [{DATABASE_URL:'postgres://synthetic'},{PLATFORM_ADMIN_USERNAME:'admin'},{APP_ORIGIN:'https://arena-sports-board.onrender.com'},{APP_ORIGIN:'http://handoff-review.test'},{TZ_HANDOFF_TEST_USERNAME:'vrvtest01'},{TZ_HANDOFF_TEST_USERNAME:'dvp038'},{TZ_HANDOFF_TEST_USERNAME:'aa3344'},{TZ_HANDOFF_TEST_USER_ID:'0123'},{TZ_HANDOFF_TEST_USER_ID:'9007199254740992'}])assert.throws(()=>readTestConfig({...baseEnv,...extra}));
 const f=await fixture(t);
 assert.deepEqual(f.db.sql.prepare('SELECT member_id,source_user_id,username FROM tz_bindings').all().map(row=>({...row})),[{member_id:'tz:123',source_user_id:'123',username:'member1'}]);
 assert.deepEqual(f.db.sql.prepare('SELECT member_id,enabled FROM account_access').all().map(row=>({...row})),[{member_id:'tz:123',enabled:1}]);
 assert.equal((await f.request('/api/admin/accounts')).status,404);
 assert.equal((await f.request('/api/session')).status,404);
});

test('real staging HTTP flow issues only isolated cookies after exact official-token verification',async t=>{
 const f=await fixture(t),pair=await f.start(),value=token();
 const owner=pair.response.headers.getSetCookie().join(';');
 assert.match(owner,new RegExp('^'+TEST_OWNER_COOKIE+'='));assert.match(owner,/HttpOnly/);assert.match(owner,/Secure/);assert.match(owner,/SameSite=Strict/);assert.doesNotMatch(owner,/__Host-arena_tz|__Host-xz_tz_handoff/);
 assert.equal((await f.submit(pair,value)).status,200);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,'https://www.tz6868.com/api/v1/user');assert.equal(f.calls[0].options.headers.Authorization,'Bearer '+value);assert.equal(f.calls[0].options.credentials,'omit');assert.equal(f.calls[0].options.redirect,'error');
 const completed=await f.complete(pair);assert.equal(completed.status,200);
 const cookies=completed.headers.getSetCookie().join(';');assert.match(cookies,new RegExp(TEST_SESSION_COOKIE+'=[a-f0-9]{64}'));assert.doesNotMatch(cookies,/__Host-arena_tz|__Host-xz_tz_handoff/);
 const session=await f.request('/api/test-session',{cookie:cookieJar(completed)});
 assert.deepEqual(await session.json(),{signedIn:true,username:'member1',memberId:'tz:123',testOnly:true,productionAccess:false});
 assert.equal((await f.complete(pair)).status,410);
 assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,1);
 const issuedCookie=cookieJar(completed);
 assert.equal((await f.request('/api/test-session',{method:'DELETE',origin:'https://evil.test',cookie:issuedCookie})).status,403);
 assert.equal((await f.request('/api/test-session',{cookie:issuedCookie.replace(TEST_SESSION_COOKIE,'__Host-arena_tz')})).status,200);
 assert.equal((await (await f.request('/api/test-session',{cookie:issuedCookie.replace(TEST_SESSION_COOKIE,'__Host-arena_tz')})).json()).signedIn,false);
 const ended=await f.request('/api/test-session',{method:'DELETE',origin:ORIGIN,cookie:issuedCookie});assert.equal(ended.status,200);
 assert.match(ended.headers.getSetCookie().join(';'),new RegExp(TEST_SESSION_COOKIE+'=;'));
 assert.equal((await (await f.request('/api/test-session',{cookie:issuedCookie})).json()).signedIn,false);
});

test('public staging cannot start another account or provide identity or product grants',async t=>{
 const f=await fixture(t);
 for(const body of [{username:'other'},{username:'vrvtest01'},{username:'dvp038'},{username:'member1',userId:'456'},{username:'member1',portal:true},{username:'member1',source:'ofa'},{username:'member1',password:'synthetic'}]){
  assert.equal((await f.request('/api/tz-handoff',{method:'POST',origin:ORIGIN,body})).status,403);
 }
 assert.equal(f.calls.length,0);assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM tz_binding_attempts').get().n,0);
 assert.equal((await f.start()).attemptId.length,64);
});

test('officially accepted different raw user ID cannot replace the fixture or inherit its grant',async t=>{
 const f=await fixture(t),pair=await f.start();
 assert.equal((await f.submit(pair,token({raw_user_id:456}))).status,200);
 const result=await f.complete(pair);assert.equal(result.status,409);assert.equal((await result.json()).code,'identity_conflict');
 assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
 assert.deepEqual(f.db.sql.prepare('SELECT member_id,source_user_id,username FROM tz_bindings').all().map(row=>({...row})),[{member_id:'tz:123',source_user_id:'123',username:'member1'}]);
});

test('staging refuses untrusted edge, browser origins, missing owner and formal-site cookies',async t=>{
 const f=await fixture(t);
 for(const headers of [{Host:'evil.test'},{'X-Forwarded-Proto':'http'},{'X-Forwarded-Host':'evil.test'}])assert.equal((await f.request('/health',{headers})).status,421);
 assert.equal((await f.request('/api/tz-handoff',{method:'POST',origin:'https://evil.test',body:{username:'member1'}})).status,403);
 assert.equal((await f.request('/api/tz-handoff',{method:'POST',origin:ORIGIN,headers:{'Sec-Fetch-Site':'cross-site'},body:{username:'member1'}})).status,403);
 const pair=await f.start();
 assert.equal((await f.request('/api/tz-handoff/submit',{method:'POST',origin:'https://evil.test',body:{attemptId:pair.attemptId,pairSecret:pair.pairSecret,token:token()}})).status,403);
 assert.equal(f.calls.length,0);
 const preflight=await f.request('/api/tz-handoff/submit',{method:'OPTIONS',origin:'https://www.tz6868.com',headers:{'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'Content-Type'}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'https://www.tz6868.com');assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'),null);
 assert.equal((await f.submit(pair)).status,200);
 assert.equal((await f.complete(pair,{cookie:''})).status,410);
 assert.equal((await f.complete(pair,{cookie:pair.cookie.replace(TEST_OWNER_COOKIE,'__Host-xz_tz_handoff')})).status,410);
 assert.equal((await f.complete(pair,{origin:'https://evil.test'})).status,403);
 assert.equal((await f.complete(pair)).status,200);
});

test('rejected official credentials never establish a staging session',async t=>{
 const f=await fixture(t,{profileStatus:401}),pair=await f.start();
 assert.equal((await f.submit(pair)).status,422);assert.equal((await f.complete(pair)).status,409);
 assert.equal((await f.submit(pair)).status,409);assert.equal(f.calls.length,1);
 assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
});

test('staging bounds body, active state and global request history and cleans expired state',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request('/api/tz-handoff',{method:'POST',origin:ORIGIN,body:'x'.repeat(17000)})).status,413);
 const pair=await f.start();
 assert.equal((await f.request('/api/tz-handoff',{method:'POST',origin:ORIGIN,body:{username:'member1'}})).status,429);
 assert.equal(f.db.sql.prepare("SELECT count(*) AS n FROM tz_binding_attempts WHERE member_id LIKE 'tz-handoff:%'").get().n,1);
 f.db.sql.prepare('UPDATE tz_binding_attempts SET allowed_at=0').run();f.cleanup();
 assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM tz_binding_attempts').get().n,0);
 assert.equal((await f.complete(pair)).status,410);
 let limited=false;
 for(let n=0;n<125;n++){const result=await f.request('/api/test-config');if(result.status===429){limited=true;break;}assert.equal(result.status,200);}
 assert.equal(limited,true);assert.equal((await f.request('/health')).status,200);
});
