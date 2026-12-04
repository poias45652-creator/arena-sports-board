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
 code=code.replace(/(['"])(\.\.?\/[^'"]+)\1/g,(all,quote,path)=>JSON.stringify(moduleUrl(resolve(dirname(file),path+'.ts'))));
 const url='data:text/javascript;base64,'+Buffer.from(code).toString('base64');modules.set(file,url);return url;
}
const {handleTzBrowserLogin,tzBrowserConfig}=await import(moduleUrl('lib/tz-browser-login.ts'));
const {readSession}=await import(moduleUrl('lib/arena-session.ts'));
function db(approved=true){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 for(const f of ['0002_empty_spot','0003_steady_professor_monster','0004_magical_dagger','0005_smiling_wolverine','0006_wide_nightcrawler','0013_account_login_activity','0014_account_notes_preapprovals'])sql.exec(readFileSync('drizzle/'+f+'.sql','utf8'));
 if(approved)sql.prepare('INSERT INTO account_access VALUES (?,?,?,?)').run('tz:123',1,null,Date.now());
 return {sql,prepare(q){const s=sql.prepare(q);let a=[];return {bind(...v){a=v;return this},async first(){return s.get(...a)||null},async run(){return s.run(...a)}}},async batch(ss){sql.exec('BEGIN');try{const values=[];for(const s of ss)values.push(await s.run());sql.exec('COMMIT');return values;}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
const secret=Buffer.alloc(32,7).toString('base64');
const config={baseUrl:'https://relay.onrender.com',key:'k'.repeat(64),enabled:true};
const settings={enabled:true,secret:'synthetic-site-secret'};
const token=()=> 'a.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+7200})).toString('base64url')+'.b';
function req(method='POST',{cookie='',attemptId='',origin='https://site.test',complete=false,body={username:'test-user',turnstileToken:'synthetic-site-challenge'}}={}){
 return new Request('https://site.test/api/tz-browser-login'+(complete?'/complete':''),{method,headers:{origin,cookie,'X-TZ-Login-Attempt':attemptId,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
}
function fixture({approved=true,identity={}}={}){
 const d=db(approved),calls=[];let exchange='',consumed=false;
 const fetcher=async(url,options={})=>{
  calls.push({url,method:options.method});
  if(url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')return Response.json({success:true,hostname:'site.test',action:'login'});
  assert.equal(options.headers.Authorization,'Bearer '+config.key);assert.equal(options.redirect,'error');
  if(url===config.baseUrl+'/sessions'){
   const body=JSON.parse(options.body);exchange=body.exchangeSecret;assert.match(exchange,/^[a-f0-9]{64}$/);assert.equal(body.username,'test-user');
   return Response.json({id:'a'.repeat(48),viewToken:'b'.repeat(64),expiresAt:Date.now()+180000});
  }
  assert.equal(options.headers['X-Exchange-Secret'],exchange);
  if(options.method==='GET')return Response.json({status:consumed?'failed':'ready',token:'must-never-leak',exchangeSecret:exchange});
  if(url.endsWith('/consume')){
   if(consumed)return new Response(null,{status:410});consumed=true;
   return Response.json({username:'test-user',userId:123,token:token(),deviceId:'source-device',...identity});
  }
  if(options.method==='DELETE')return Response.json({cancelled:true});
  throw Error('unexpected relay request');
 };
 const handle=r=>handleTzBrowserLogin(r,d,secret,settings,config,fetcher);
 async function start(){const response=await handle(req());assert.equal(response.status,200);const body=await response.json();return {...body,cookie:response.headers.get('set-cookie').split(';')[0]};}
 return {d,calls,handle,start};
}

test('browser flow is disabled unless explicitly configured with a fixed HTTPS relay',()=>{
 for(const url of ['http://relay.onrender.com','https://relay.onrender.com/path','https://u:p@relay.onrender.com','https://relay.onrender.com/?x=1','https://elsewhere.test'])assert.equal(tzBrowserConfig({TZ_BROWSER_LOGIN_ENABLED:'true',TZ_BROWSER_BASE_URL:url,TZ_BROWSER_KEY:config.key}).enabled,false);
 assert.equal(tzBrowserConfig({TZ_BROWSER_LOGIN_ENABLED:'false',TZ_BROWSER_BASE_URL:config.baseUrl,TZ_BROWSER_KEY:config.key}).enabled,false);
 assert.equal(tzBrowserConfig({TZ_BROWSER_LOGIN_ENABLED:'true',TZ_BROWSER_BASE_URL:config.baseUrl,TZ_BROWSER_KEY:config.key}).enabled,true);
});
test('start separates view access from a sealed HttpOnly identity exchange; status never exposes credentials',async()=>{
 const f=fixture(),a=await f.start();
 assert.equal(a.viewUrl,config.baseUrl+'/s/'+'a'.repeat(48)+'#'+'b'.repeat(64));
 assert.doesNotMatch(a.cookie,/test-user|exchangeSecret/);
 const status=await f.handle(req('GET',a));assert.deepEqual(await status.json(),{status:'ready'});
 assert.equal((await f.handle(req())).status,429);
 assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
});
test('complete uses only the official server response and preserves existing grants',async()=>{
 const f=fixture(),a=await f.start();
 const before=f.d.sql.prepare('SELECT * FROM account_access').all();
 const result=await f.handle(req('POST',{...a,complete:true,body:{username:'attacker',userId:'admin',token:'forged',isAdmin:true}}));
 assert.equal(result.status,200);assert.equal((await result.json()).username,'test-user');
 const cookies=result.headers.get('set-cookie');assert.match(cookies,/__Host-xz_tzlogin=; Path=\/; Max-Age=0/);
 const session=await readSession(f.d,cookies.split(';')[0]);assert.equal(session.memberId,'tz:123');
 assert.deepEqual(f.d.sql.prepare('SELECT * FROM account_access').all(),before);
 assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM tz_bindings').get().n,1);
 const replay=await f.handle(req('POST',{...a,complete:true}));assert.equal(replay.status,409);
 assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,1);
});
test('wrong tab, missing/tampered cookie and cross-origin completion never contact the relay',async()=>{
 const f=fixture(),a=await f.start(),count=f.calls.length;
 assert.equal((await f.handle(req('POST',{...a,complete:true,attemptId:crypto.randomUUID()}))).status,409);
 assert.equal((await f.handle(req('POST',{...a,complete:true,origin:'https://attacker.test'}))).status,403);
 assert.equal((await f.handle(req('POST',{...a,complete:true,cookie:'__Host-xz_tzlogin=forged'}))).status,410);
 assert.equal(f.calls.length,count);
});
test('OFA/viewer accounts cannot claim TZ identity and no client secret is accepted at start',async()=>{
 for(const body of [{username:'dvp0322'},{username:'dvp060'},{username:'aa3344'},{username:'test-user',token:'forged'},{username:'test-user',password:'not-accepted'}]){
  const f=fixture();assert.equal((await f.handle(req('POST',{body}))).status,400);assert.equal(f.calls.length,0);
 }
});
test('unapproved, disabled and expired accounts receive no session after real source verification',async()=>{
 for(const mode of ['unapproved','disabled','expired']){
  const f=fixture({approved:mode!=='unapproved'}),a=await f.start();
  if(mode==='disabled')f.d.sql.prepare('UPDATE account_access SET enabled=0').run();
  if(mode==='expired')f.d.sql.prepare('UPDATE account_access SET expires_at=?').run(Date.now()-1);
  const r=await f.handle(req('POST',{...a,complete:true}));assert.equal(r.status,403);
  assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
  assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM tz_bindings').get().n,1);
 }
});
test('mismatched source account, invalid token and missing device fail closed',async()=>{
 for(const identity of [{username:'different'},{username:'dvp0322'},{token:'fake'},{deviceId:''},{userId:null}]){
  const f=fixture({identity}),a=await f.start(),r=await f.handle(req('POST',{...a,complete:true}));
  assert.equal(r.status,503);assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
  assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM tz_bindings').get().n,0);
 }
});
test('cancel only ends the bound browser attempt and cannot change established sessions',async()=>{
 const f=fixture(),a=await f.start();
 const r=await f.handle(req('DELETE',a));assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal(f.calls.at(-1).method,'DELETE');
 assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM account_access').get().n,1);
});
test('failed local transaction after consume requires a new official login',async()=>{
 const f=fixture(),a=await f.start();f.d.batch=async()=>{throw Error('database unavailable')};
 const r=await f.handle(req('POST',{...a,complete:true}));assert.equal(r.status,503);
 assert.equal((await f.handle(req('POST',{...a,complete:true}))).status,409);
 assert.equal(f.d.sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n,0);
});
