import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {build} from 'esbuild';

const result=await build({entryPoints:['tz-handoff-test/server.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',loader:{'.sql':'text'},logLevel:'silent'});
const {createTestApp,readTestConfig,TEST_SESSION_COOKIE,TEST_OWNER_COOKIE}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const origin='https://handoff-adapter.test';
const env={APP_ORIGIN:origin,TZ_HANDOFF_TEST_USERNAME:'member1',TZ_HANDOFF_TEST_USER_ID:'123',TZ_BINDING_KEY:Buffer.alloc(32,23).toString('base64')};
const token=[Buffer.from('{"alg":"HS256"}').toString('base64url'),Buffer.from(JSON.stringify({raw_user_id:123,username:'member1',exp:Math.floor(Date.now()/1000)+7200})).toString('base64url'),'synthetic_signature'].join('.');
const jar=response=>response.cookies.filter(value=>!value.includes('Max-Age=0')).map(value=>value.split(';')[0]).join('; ');

async function fixture(t){
 const app=createTestApp(readTestConfig(env),{assetRoot:new URL('./',import.meta.url),fetcher:async()=>Response.json({code:200,data:{user_primary_account:'member1'}})});
 app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
 t.after(async()=>{app.server.closeAllConnections();await app.close();});
 const request=(path,{method='GET',body,chunked=false,cookie,headers={}}={})=>new Promise((resolve,reject)=>{
  const data=body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body);
  const req=httpRequest({hostname:'127.0.0.1',port:app.server.address().port,path,method,headers:{Host:'handoff-adapter.test','X-Forwarded-Proto':'https',Connection:'close',Origin:origin,...(cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{'Content-Type':'application/json',...(chunked?{'Transfer-Encoding':'chunked'}:{'Content-Length':Buffer.byteLength(data)})}),...headers}},res=>{
   const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,cookies:res.headers['set-cookie']||[],text:Buffer.concat(chunks).toString('utf8')}));
  });req.on('error',reject);
  if(chunked&&data!==undefined){for(let start=0;start<data.length;start+=2048)req.write(data.slice(start,start+2048));req.end();}else req.end(data);
 });
 return {...app,request};
}

test('chunked oversized input receives 413 without destroying the response or creating state',async t=>{
 const f=await fixture(t);
 const result=await f.request('/api/tz-handoff',{method:'POST',body:'x'.repeat(20*1024),chunked:true});
 assert.equal(result.status,413);assert.equal(result.headers.connection,'close');
 assert.equal(f.db.sql.prepare('SELECT count(*) AS n FROM tz_binding_attempts').get().n,0);
 assert.equal((await f.request('/health')).status,200);
});

test('test logout revokes only the presented test session and independently clears both cookies',async t=>{
 const f=await fixture(t);
 const started=await f.request('/api/tz-handoff',{method:'POST',body:{username:'member1'}}),pair=JSON.parse(started.text);
 assert.equal(started.status,200);
 assert.equal((await f.request('/api/tz-handoff/submit',{method:'POST',body:{attemptId:pair.attemptId,pairSecret:pair.pairSecret,token}})).status,200);
 const completed=await f.request('/api/tz-handoff/complete',{method:'POST',cookie:jar(started),headers:{'X-TZ-Login-Attempt':pair.attemptId}});
 assert.equal(completed.status,200);const cookie=jar(completed);
 assert.equal(JSON.parse((await f.request('/api/test-session',{cookie})).text).signedIn,true);
 f.db.sql.prepare('INSERT INTO arena_sessions(token_hash,member_id,expires_at) VALUES(?,?,?)').run('unrelated-session','tz:123',Date.now()+60000);
 assert.equal((await f.request('/api/test-session',{method:'DELETE',cookie,headers:{Origin:'https://evil.test'}})).status,403);
 assert.equal(JSON.parse((await f.request('/api/test-session',{cookie})).text).signedIn,true);
 const loggedOut=await f.request('/api/test-session',{method:'DELETE',cookie});
 assert.equal(loggedOut.status,200);assert.equal(JSON.parse(loggedOut.text).signedIn,false);
 assert.equal(loggedOut.cookies.length,2);
 for(const name of [TEST_OWNER_COOKIE,TEST_SESSION_COOKIE])assert.ok(loggedOut.cookies.some(value=>value.startsWith(name+'=;')&&value.includes('Max-Age=0')&&value.includes('Secure')&&value.includes('HttpOnly')));
 assert.equal(JSON.parse((await f.request('/api/test-session',{cookie})).text).signedIn,false);
 assert.deepEqual(f.db.sql.prepare('SELECT token_hash FROM arena_sessions').all().map(row=>row.token_hash),['unrelated-session']);
});

test('only allowlisted static pages load with self-hosted scripts and strict CSP',async t=>{
 const f=await fixture(t);
 for(const path of ['/','/login','/success','/bookmark']){
  const response=await f.request(path);assert.equal(response.status,200);assert.match(response.headers['content-type'],/text\/html/);
  assert.match(response.headers['content-security-policy'],/script-src 'self'/);assert.match(response.headers['content-security-policy'],/frame-ancestors 'none'/);
 }
 assert.equal((await f.request('/client.js')).status,200);assert.equal((await f.request('/styles.css')).status,200);
 assert.equal((await f.request('/bookmark.css')).status,200);
 for(const path of ['/bookmark-client.js','/bookmarklet-data.js']){
  const response=await f.request(path);assert.equal(response.status,200);assert.match(response.headers['content-type'],/text\/javascript/);
  assert.match(response.headers['content-security-policy'],/script-src 'self'/);
  assert.doesNotMatch(response.headers['content-security-policy'],/unsafe-inline|unsafe-eval/);
 }
 for(const path of ['/server.ts','/README.md','/api/admin/accounts','/../server.ts'])assert.equal((await f.request(path)).status,404);
});

test('legacy mobile entry forwards only to the original production mobile login while desktop stays unchanged',async t=>{
 const f=await fixture(t);
 const desktop=await f.request('/bookmark'),mobile=await f.request('/bookmark?mobile=1');
 assert.equal(mobile.status,303);
 assert.equal(mobile.headers.location,'https://arena-sports-board.onrender.com/login?mobile=1');
 assert.equal(mobile.headers['cache-control'],'no-store');
 assert.equal(mobile.headers['referrer-policy'],'no-referrer');
 assert.deepEqual(mobile.cookies,[]);
 assert.equal(desktop.status,200);
 assert.match(desktop.text,/src="\/bookmark-client.js"/);
 assert.doesNotMatch(desktop.text,/mobile-bookmark-client/);
 assert.match(mobile.text,/正式手機登入頁/);
 assert.doesNotMatch(mobile.text,/mobile-bookmark-client|測試登入完成/);
 for(const method of ['POST','HEAD']){
  const response=await f.request('/bookmark?mobile=1',{method});
  assert.equal(response.status,404);assert.equal(response.headers.location,undefined);
 }
 for(const path of ['/mobile-bookmark-client.js','/mobile-bookmark-setup.js','/mobile-bookmark.css','/mobile-bookmarklet-data.js']){
  const response=await f.request(path);assert.equal(response.status,200);assert.equal(response.headers['cache-control'],'no-store');
 }
 for(const path of ['/bookmark?mobile=0','/bookmark?mobile=1&x=1','/bookmark?mobile=1&mobile=1','/api/test-config?mobile=1','/api/tz-handoff?mobile=1&x=1'])assert.equal((await f.request(path)).status,400);
});

test('mobile forwarding never promotes or forwards a signed-in test session',async t=>{
 const f=await fixture(t);
 const started=await f.request('/api/tz-handoff',{method:'POST',body:{username:'member1'}}),pair=JSON.parse(started.text);
 assert.equal((await f.request('/api/tz-handoff/submit',{method:'POST',body:{attemptId:pair.attemptId,pairSecret:pair.pairSecret,token}})).status,200);
 const completed=await f.request('/api/tz-handoff/complete',{method:'POST',cookie:jar(started),headers:{'X-TZ-Login-Attempt':pair.attemptId}});
 assert.equal(completed.status,200);
 const cookie=jar(completed),before=await f.request('/api/test-session',{cookie});
 assert.equal(JSON.parse(before.text).signedIn,true);
 const attemptsBefore=f.db.sql.prepare('SELECT * FROM tz_binding_attempts').all();
 const result=await f.request('/bookmark?mobile=1',{cookie:cookie+'; '+jar(started)});
 assert.equal(result.status,303);
 assert.equal(result.headers.location,'https://arena-sports-board.onrender.com/login?mobile=1');
 assert.deepEqual(result.cookies,[]);
 assert.doesNotMatch(result.headers.location+result.text,/member1|tz:123|attemptId|pairSecret|token|signedIn/);
 assert.equal((await f.request('/api/test-session',{cookie})).text,before.text);
 assert.deepEqual(f.db.sql.prepare('SELECT * FROM tz_binding_attempts').all(),attemptsBefore);
});

test('mobile forwarding leaves an active legacy owner attempt intact',async t=>{
 const f=await fixture(t);
 const active=await f.request('/api/tz-handoff?mobile=1',{method:'POST',body:{username:'member1'}});
 assert.equal(active.status,200);
 const before=f.db.sql.prepare('SELECT * FROM tz_binding_attempts').all();
 const result=await f.request('/bookmark?mobile=1',{cookie:jar(active)});
 assert.equal(result.status,303);assert.deepEqual(result.cookies,[]);
 assert.deepEqual(f.db.sql.prepare('SELECT * FROM tz_binding_attempts').all(),before);
 const state=await f.request('/api/tz-handoff',{cookie:jar(active),headers:{'X-TZ-Login-Attempt':JSON.parse(active.text).attemptId}});
 assert.equal(state.status,200);assert.equal(JSON.parse(state.text).status,'pending');
});

test('mobile start returns precise server time with the original stored expiry and owner cookie',async t=>{
 const f=await fixture(t),before=Date.now();
 const started=await f.request('/api/tz-handoff?mobile=1',{method:'POST',body:{username:'member1'}}),after=Date.now(),pair=JSON.parse(started.text);
 assert.equal(started.status,200);
 assert.ok(Number.isSafeInteger(pair.serverNow)&&pair.serverNow>=before&&pair.serverNow<=after);
 assert.ok(pair.expiresAt>pair.serverNow&&pair.expiresAt-pair.serverNow<=180000);
 assert.equal(f.db.sql.prepare("SELECT allowed_at FROM tz_binding_attempts WHERE member_id LIKE 'tz-handoff:%'").get().allowed_at,pair.expiresAt);
 assert.equal(started.cookies.length,1);
 assert.match(started.cookies[0],new RegExp('^'+TEST_OWNER_COOKIE+'='));
 for(const attribute of ['HttpOnly','Secure','SameSite=Strict','Path=/'])assert.ok(started.cookies[0].includes(attribute));
 assert.match(started.headers['cache-control'],/\bno-store\b/);
 const cancelled=await f.request('/api/tz-handoff',{method:'DELETE',cookie:jar(started),headers:{'X-TZ-Login-Attempt':pair.attemptId}});
 assert.equal(cancelled.status,200);
 const desktopFixture=await fixture(t);
 const desktop=await desktopFixture.request('/api/tz-handoff',{method:'POST',body:{username:'member1'}});
 assert.equal(desktop.status,200);assert.equal(Object.hasOwn(JSON.parse(desktop.text),'serverNow'),false);
});
