// Run under the checked-out release with ROOT as cwd. All accounts and data live only in PGlite.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {tmpdir} from 'node:os';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
const root=process.cwd(), require=createRequire(resolve(root,'package.json'));
const ts=require('typescript');
const {PGlite}=await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const {moduleUrl}=await import(pathToFileURL(resolve(root,'tests/profile-loader.mjs')).href);
const {createDatabase,migrate}=await import(pathToFileURL(resolve(root,'server/database.mjs')).href);
const {finishVerifiedLogin}=await import(moduleUrl('lib/tz-login.ts'));
const {credentialKey,encryptToken}=await import(moduleUrl('lib/tz-credentials.ts'));
const pageModule=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
function routeModule(file){
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 return import(pageModule(code.replace(/from ['"]([^'"]+)['"]/g,(all,spec)=>{
  let dest;
  if(spec==='@/db')dest=pageModule('export const getRawDb=()=>globalThis.qaLocalDb;');
  else if(spec==='@/app/admin-access')dest=pageModule('export const isSiteAdmin=async()=>false;');
  else if(spec.startsWith('@/'))dest=moduleUrl(spec.slice(2)+'.ts');
  else if(spec==='./template')dest=moduleUrl('app/platforms/template.ts');
  else throw Error('Unmapped release dependency: '+spec);
  return 'from '+JSON.stringify(dest);
 })));
}
const {androidChrome}=await import(moduleUrl('lib/arena-session.ts'));
const {GET}=await routeModule('app/platforms/route.ts'),{POST}=await routeModule('app/platforms/arrival/route.ts');
const pg=new PGlite(),query=(sql,values=[])=>sql.includes('CREATE TABLE')?pg.exec(sql):pg.query(sql,values);
const pool={query,connect:async()=>({query,release(){}})};
const db=globalThis.qaLocalDb=createDatabase(pool);
const secret=Buffer.alloc(32,11).toString('base64'),key=await credentialKey(secret);
delete process.env.XZ_PLATFORM_BRIDGE_KEY; // No external access checks in this sports-only fixture.
delete process.env.RENDER_SERVICE_ID;
let origin,port,redirected=0,successPages=0,blockedLogin=0,acceptedPosts=0,errors=[];
const observed={pages:[],script:[],styles:[],posts:[],scriptExceptions:0,certificateDecisions:{allowed:0,cancelled:0}};
const saved=(list,entry)=>{if(list.length<12)list.push(entry);};
function clientFlags(request){
 const cookie=request.headers.get('cookie')||'';
 return {session:/(?:^|;\s*)__Host-arena_tz=/.test(cookie),marker:/(?:^|;\s*)__Host-xz_android_arrival=/.test(cookie),androidChrome:androidChrome(request)};
}
function reply(res,response,head=false){
 res.statusCode=response.status;
 for(const [k,v] of response.headers)if(k!=='set-cookie')res.setHeader(k,v);
 const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('set-cookie',cookies);
 return response.arrayBuffer().then(buf=>res.end(head?undefined:Buffer.from(buf)));
}
const selfCheck=process.argv.includes('--self-check');
const tlsDir=selfCheck?null:fs.mkdtempSync(resolve(tmpdir(),'xz-browser-https-'));
function makeServer(handler){
 if(selfCheck)return http.createServer(handler);
 const keyFile=resolve(tlsDir,'key.pem'),certFile=resolve(tlsDir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyFile,'-out',certFile,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'});
 return https.createServer({key:fs.readFileSync(keyFile),cert:fs.readFileSync(certFile)},handler);
}
const server=makeServer(async(req,res)=>{
 try{
  const request=new Request(new URL(req.url,origin),{method:req.method,headers:req.headers});
  const path=new URL(request.url).pathname;
  res.setHeader('cache-control','no-store');
  if(req.method==='GET' && (path==='/qa/allowed'||path==='/qa/denied')){
   const allowed=path.endsWith('allowed'),n=allowed?1:2,username='fixture'+n,candidate='local-candidate'+n,now=Date.now();
   const binding={member_id:candidate,username,source_user_id:String(n),device_id:'local-test',encrypted_token:await encryptToken('synthetic',candidate,key),expires_at:now+600000,verified_at:now};
   const issued=await finishVerifiedLogin(request,db,secret,{binding,candidate,source:'tz',username,preserveIdentity:true});
   if(!allowed){assert.equal(issued.status,403);assert.ok(!issued.headers.getSetCookie().some(s=>s.startsWith('__Host-xz_android_arrival=')));blockedLogin++;}
   else{assert.equal(issued.status,200);assert.ok(issued.headers.getSetCookie().some(s=>s.startsWith('__Host-xz_android_arrival=')));}
   const headers=new Headers(issued.headers);headers.set('location','/platforms');
   return await reply(res,new Response(null,{status:303,headers}));
  }
  if(path==='/platforms' && ['GET','HEAD'].includes(req.method)){
   const response=await GET(request),isDocument=!new URL(request.url).searchParams.has('check');
   if(req.method==='GET' && isDocument){
    if(response.status===200)successPages++;if(response.status===303)redirected++;
    saved(observed.pages,{http:response.status,proofInHtml:response.status===200 && /data-arrival-proof="[a-f0-9]{64}"/.test(await response.clone().text()),...clientFlags(request)});
   }
   return await reply(res,response,req.method==='HEAD');
  }
  if(path==='/platforms/arrival' && req.method==='POST'){
   const response=await POST(request);if(response.status===204)acceptedPosts++;
   saved(observed.posts,{http:response.status,originMatched:request.headers.get('origin')===origin,proofHeader:request.headers.has('x-xz-picker-arrival'),...clientFlags(request)});
   return await reply(res,response);
  }
  if(path==='/login'){res.setHeader('content-type','text/html');res.end('<h1>Fixture signed out</h1>');return;}
  if(path.startsWith('/member-platforms/') && /^[\w.-]+$/.test(path.slice('/member-platforms/'.length))){
   const asset=resolve(root,'public'+path);
   const exists=fs.existsSync(asset);if(path.endsWith('picker.js'))saved(observed.script,exists?200:404);
   if(path.endsWith('.css'))saved(observed.styles,exists?200:404);
   if(exists){res.setHeader('content-type',path.endsWith('.js')?'application/javascript':path.endsWith('.css')?'text/css':'image/png');res.end(fs.readFileSync(asset));return;}
  }
  res.writeHead(404);res.end();
 }catch(e){errors.push(e.message);if(!res.headersSent)res.writeHead(500);res.end();}
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=15000){
 const end=Date.now()+timeout;
 while(Date.now()<end){if(errors.length)throw Error(errors[0]);const value=await fn();if(value)return value;await delay(120);}
 throw Error('Timeout: '+label);
}
const total=async()=>Number((await db.prepare('SELECT COALESCE(sum(total),0) AS n FROM android_tz_platform_arrivals').first()).n);
let socket,forward,restoreCertChecks,readPage;
const pageState=`(()=>{
 const select=document.querySelector('#xz-platform'),form=document.querySelector('#launch'),status=document.querySelector('#connection-status');
 const asset='/member-platforms/picker.js';
 return {
   inPicker:location.pathname==='/platforms',visible:document.visibilityState==='visible',
   focused:document.hasFocus(),loading:document.readyState==='loading',prerendering:document.prerendering===true,
   frameObserved:window.__xzQaFrame===true,scriptDeclared:[...document.scripts].some(s=>new URL(s.src,location.href).pathname===asset),
   scriptFetched:performance.getEntriesByType('resource').some(e=>new URL(e.name,location.href).pathname===asset),
   pickerScriptRan:form?.getAttribute('target')==='_blank' && !!status?.textContent?.includes('裝置已連網'),
   enabledChoices:select?[...select.options].filter(o=>!o.disabled).length:0,sportsSelected:select?.value==='SPORTS',
   proofInDom:!!form?.dataset.arrivalProof
 };
})()`;
async function diagnostics(stage){
 const browserState=readPage?await readPage().catch(()=>({unavailable:true})):null;
 console.log('Isolated picker QA '+JSON.stringify({stage,browserState,...observed,acceptedPosts,total:await total()}));
}
try{
 await migrate(pool);await pg.exec('SET search_path TO yj_platform_v1,pg_catalog');
 await db.prepare('INSERT INTO account_access(member_id,enabled,updated_at) VALUES(?,1,?)').bind('tz:1',Date.now()).run();
 await new Promise(r=>server.listen(0,'127.0.0.1',r));port=server.address().port;origin=(selfCheck?'http':'https')+'://localhost:'+port;process.env.APP_ORIGIN=origin;
 if(selfCheck){
  const headers={'user-agent':'Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/135.0 Mobile Safari/537.36'};
  const denied=await fetch(origin+'/qa/denied',{headers,redirect:'manual'});assert.equal(denied.status,303);
  const anon=await fetch(origin+'/platforms',{headers,redirect:'manual'});assert.equal(anon.status,303);
  const issued=await fetch(origin+'/qa/allowed',{headers,redirect:'manual'});
  const cookie=issued.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  const picker=await fetch(origin+'/platforms',{headers:{...headers,cookie}}),html=await picker.text();
  assert.equal(picker.status,200);const proof=/data-arrival-proof="([a-f0-9]{64})"/.exec(html)?.[1];assert.ok(proof);
  for(let i=0;i<2;i++){const post=await fetch(origin+'/platforms/arrival',{method:'POST',headers:{...headers,cookie,origin,'x-xz-picker-arrival':proof}});assert.equal(post.status,204);}
 }else{
  execFileSync('adb',['reverse','tcp:'+port,'tcp:'+port]);forward=true;
  execFileSync('adb',['shell','input','keyevent','224']);
  execFileSync('adb',['shell','wm','dismiss-keyguard']);
  execFileSync('adb',['shell','am','start','-W','-n','com.android.chrome/com.google.android.apps.chrome.Main','-a','android.intent.action.VIEW','-d','about:blank'],{stdio:'ignore'});
  const page=await until(async()=>{
   const list=await(await fetch('http://127.0.0.1:9222/json/list')).json();
   return list.find(t=>t.type==='page'&&t.url==='about:blank')||list.find(t=>t.type==='page'&&t.url.startsWith('https://arena-sports-board.onrender.com/'));
  },'native Chrome foreground launch tab');
  socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j;});
  let sequence=0;const pending=new Map();
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,msg=>msg.error?reject(Error(msg.error.message)):resolve(msg.result));socket.send(JSON.stringify({id,method,params}));});
  socket.onmessage=e=>{
   const msg=JSON.parse(e.data);
   if(msg.method==='Security.certificateError'){
    const {eventId,requestURL,errorType}=msg.params;
    const isFixture=new URL(requestURL).origin===origin && errorType==='ERR_CERT_AUTHORITY_INVALID';
    observed.certificateDecisions[isFixture?'allowed':'cancelled']++;
    cdp('Security.handleCertificateError',{eventId,action:isFixture?'continue':'cancel'}).catch(error=>errors.push(error.message));
   }
   if(msg.method==='Runtime.exceptionThrown'){
    const source=msg.params.exceptionDetails?.url;
    if(source && source.startsWith(origin+'/'))observed.scriptExceptions++;
   }
   if(msg.id&&pending.has(msg.id)){const fn=pending.get(msg.id);pending.delete(msg.id);fn(msg);}
  };
  await cdp('Security.enable');await cdp('Security.setOverrideCertificateErrors',{override:true});
  restoreCertChecks=()=>cdp('Security.setOverrideCertificateErrors',{override:false});
  const evaluate=async expression=>(await cdp('Runtime.evaluate',{expression,returnByValue:true})).result.value;
  const browser=await cdp('Browser.getVersion');assert.match(browser.userAgent,/Android/);assert.match(browser.product,/Chrome\//);
  await cdp('Page.enable');await cdp('Runtime.enable');
  await cdp('Page.bringToFront');
  readPage=()=>evaluate(pageState);
  await until(()=>evaluate("document.visibilityState==='visible'"),'Android Chrome tab actually visible');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:'requestAnimationFrame(()=>{window.__xzQaFrame=true;});'});
  await cdp('Page.navigate',{url:origin+'/qa/denied'});
  await until(async()=>blockedLogin===1&&redirected===1&&await evaluate("location.pathname==='/login'"),'unauthorized local login stays signed out');
  assert.equal(await total(),0);
  await cdp('Page.navigate',{url:origin+'/qa/allowed'});
  await until(async()=>{const state=await readPage();return successPages===1&&state?.inPicker&&state.visible&&state.sportsSelected;},'authorized picker actually visible with SPORTS selected');
  await diagnostics('document shown');
  await until(async()=>acceptedPosts>=1&&await total()===1,'visible native Chrome render confirmed once');
  await cdp('Page.reload',{ignoreCache:true});
  await until(async()=>successPages>=2&&acceptedPosts>=2,'reload delivered a second receipt');
  await diagnostics('reload complete');
  console.log('PASS '+browser.product+' on Android rendered the release member picker and retried its receipt after reload.');
 }
 assert.deepEqual(errors,[]);assert.equal(blockedLogin,1);assert.equal(redirected,1);assert.equal(await total(),1);
 console.log('PASS denied synthetic identity returned to login (zero arrivals); approved synthetic TZ identity received a genuine local session; real GET /platforms, real POST /platforms/arrival and isolated database counted exactly once.');
}catch(error){
 await diagnostics('failure');
 throw error;
}finally{
 if(restoreCertChecks)await restoreCertChecks();if(socket)socket.close();if(forward)execFileSync('adb',['reverse','--remove','tcp:'+port]);server.closeAllConnections();
 if(server.listening)await new Promise(r=>server.close(r));await pg.close();if(tlsDir)fs.rmSync(tlsDir,{recursive:true,force:true});
}
