import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createMobileBookmarkLoginApp} from './mobile-bookmark-client.js';
import {createMobileBookmarkRuntime as createBookmarkRuntime} from '../tz-login-bookmark/mobile-runtime.js';

const APP='https://xingzhun-tz-handoff-test.onrender.com',TZ='https://www.tz6868.com';
const ATTEMPT='a'.repeat(64),SECRET='b'.repeat(64),CLIENT='c'.repeat(32),TOKEN='eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c3ludGhldGlj';
const IDS=['bookmark-link','bookmark-hint','test-account','status-line','error-message','bookmark-start','pair-panel','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const unsigned=()=>({signedIn:false,testOnly:true,productionAccess:false});
const signed=()=>({signedIn:true,username:'fixture-tz',memberId:'tz:42',testOnly:true,productionAccess:false});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

class Element{
  constructor(errors=[]){this.errors=errors;this.listeners=new Map();this.textContent='';this.hidden=false;this.disabled=false;this.attributes={};this.children=[];this.innerHTML='';}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  emit(type,event={}){for(const fn of [...(this.listeners.get(type)||[])]){try{Promise.resolve(fn(event)).catch(error=>this.errors.push(error));}catch(error){this.errors.push(error);}}}
  setAttribute(name,value){this.attributes[name]=value;}
  getAttribute(name){return this.attributes[name]??null;}
  appendChild(child){this.children.push(child);child.parent=this;return child;}
  attachShadow(){this.shadow=new Element(this.errors);return this.shadow;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);}
}

function setup(t,{onRequest,initialSession=unsigned(),username='fixture-tz',popupBlocked=false,clockOffset=0,search='?mobile=1',performanceClock,monotonicNow,usePerformance=true}={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1800000000000+clockOffset});
  const errors=[],calls=[],ownerPosts=[],bookmarkPosts=[],openCalls=[],order=[],navigations=[];
  const el=Object.fromEntries(IDS.map(id=>[id,new Element(errors)]));
  const owner=new Element(errors),popup=new Element(errors);
  Object.assign(owner,{location:{origin:APP,pathname:'/bookmark',search},crypto:webcrypto});owner.top=owner;
  owner.setTimeout=function(...args){assert.equal(this,owner);return setTimeout(...args);};
  owner.clearTimeout=function(...args){assert.equal(this,owner);return clearTimeout(...args);};
  if(usePerformance)owner.performance={now(){assert.equal(this,owner.performance);return performanceClock?performanceClock():Date.now()-(1800000000000+clockOffset);}};
  popup.top=popup;popup.closed=false;popup.close=()=>{popup.closed=true;};popup.opener=owner;popup.crypto=webcrypto;
  popup.setTimeout=function(...args){assert.equal(this,popup);return setTimeout(...args);};
  popup.clearTimeout=function(...args){assert.equal(this,popup);return clearTimeout(...args);};
  popup.location={origin:TZ,href:'about:blank',assign:value=>navigations.push(value),replace:value=>{navigations.push(value);popup.emit('pagehide');}};
  const tzBody=new Element(errors);
  const tzDoc={body:tzBody,documentElement:tzBody,createElement:()=>new Element(errors),getElementById(id){return tzBody.children.find(child=>child.id===id)||null;}};
  owner.open=(...args)=>{order.push('open');openCalls.push(args);return popupBlocked?null:popup;};
  owner.focus=()=>{};
  popup.postMessage=(data,target)=>{ownerPosts.push({data:structuredClone(data),target});queueMicrotask(()=>popup.emit('message',{source:owner,origin:APP,data:structuredClone(data)}));};
  owner.postMessage=(data,target)=>{bookmarkPosts.push({data:structuredClone(data),target});queueMicrotask(()=>owner.emit('message',{source:popup,origin:TZ,data:structuredClone(data)}));};
  for(const surface of [owner,popup])for(const name of ['localStorage','sessionStorage'])Object.defineProperty(surface,name,{get(){throw Error('persistent storage forbidden');}});
  let session=initialSession,ready=false,captureResolve;
  const fetcher=async(path,options={})=>{
    order.push(path);calls.push({path,...options});
    if(onRequest){const result=onRequest(path,options,{setReady:value=>{ready=value;},setSession:value=>{session=value;},getSession:()=>session});if(result!==undefined)return result;}
    if(path==='/api/test-config')return Response.json({username,testOnly:true});
    if(path==='/api/test-session'){if(options.method==='DELETE')session=unsigned();return Response.json(session);}
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:Date.now()-clockOffset,expiresAt:Date.now()-clockOffset+180000});
    if(path==='/api/tz-handoff'&&options.method==='DELETE')return Response.json({cancelled:true});
    if(path==='/api/tz-handoff')return Response.json({status:ready?'ready':'pending'});
    if(path==='/api/tz-handoff/submit')return Response.json({status:'ready'});
    if(path==='/api/tz-handoff/complete'){session=signed();return Response.json({signedIn:true});}
    throw Error('unexpected route');
  };
  const app=createMobileBookmarkLoginApp({document:{getElementById:id=>el[id]},window:owner,bookmarkletUrl:'javascript:void(0)',fetcher,...(monotonicNow?{monotonicNow}:{})});
  function send(type,extra={},event={}){
    const challenge=ownerPosts.find(post=>post.data.type==='challenge')?.data;
    const data={channel:'xingzhun-tz-bookmark',version:1,source:'bookmark',type,clientNonce:CLIENT,...(type==='hello'?{}:{ownerNonce:challenge?.ownerNonce}),...extra};
    owner.emit('message',{source:popup,origin:TZ,data,...event});return data;
  }
  function arm(){send('hello');send('ready');send('armed',{attemptId:ATTEMPT});}
  let runtime;
  function clickActualBookmark(){
    runtime=createBookmarkRuntime({win:popup,doc:tzDoc,observe(context){popup.__xzOfficialLoginObserverV1={attemptId:context.attemptId};return new Promise(resolve=>{captureResolve=resolve;});},cancelObserve(){delete popup.__xzOfficialLoginObserverV1;}});
    return runtime;
  }
  t.after(()=>{app.destroy();runtime?.cancel();t.mock.timers.reset();assert.deepEqual(errors,[]);});
  return {app,el,owner,popup,calls,ownerPosts,bookmarkPosts,openCalls,order,navigations,send,arm,clickActualBookmark,
    capture(value={token:TOKEN}){assert.equal(typeof captureResolve,'function');captureResolve(value);return value;},
    setReady:value=>{ready=value;},setSession:value=>{session=value;},
  };
}

test('bookmark setup is text-only, generic and click is prevented with Safari setup instructions',async t=>{
  const f=setup(t,{username:'<img src=x onerror=alert(1)>'});await f.app.init();
  assert.equal(f.el['test-account'].textContent,'<img src=x onerror=alert(1)>');assert.equal(f.el['test-account'].innerHTML,'');
  assert.equal(f.el['bookmark-link'].getAttribute('href'),'javascript:void(0)');
  let prevented=false;f.el['bookmark-link'].emit('click',{preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.match(f.el['bookmark-hint'].textContent,/Safari 儲存並編輯書籤/);
  assert.equal(f.calls.some(call=>call.method==='POST'),false);
});

test('popup is opened synchronously before requests and only public context crosses the strict handshake',async t=>{
  const f=setup(t);await f.app.init();const baseline=f.order.length,pending=f.app.start();
  assert.equal(f.order[baseline],'open');assert.deepEqual(f.openCalls,[['about:blank','_blank']]);
  await pending;assert.equal(f.popup.location.href,TZ+'/');
  const before=f.ownerPosts.length;
  f.send('hello',{}, {source:{}});f.send('hello',{}, {origin:'https://other.test'});
  for(const extra of [{channel:'other'},{version:2},{source:'owner'},{clientNonce:'bad'},{unexpected:true},{type:'__proto__'}])f.send('hello',extra);
  assert.equal(f.ownerPosts.length,before);
  f.send('hello');const challenge=f.ownerPosts.at(-1).data;
  assert.match(challenge.ownerNonce,/^[a-f0-9]{32}$/);
  f.send('ready',{ownerNonce:'d'.repeat(32)});assert.equal(f.ownerPosts.length,before+1);
  f.send('ready');assert.deepEqual(f.ownerPosts.at(-1).data.publicContext,{attemptId:ATTEMPT,username:'fixture-tz',expiresAt:Date.now()+180000});
  assert.ok(f.ownerPosts.every(post=>post.target===TZ));
  assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);
  assert.equal(IDS.some(id=>f.el[id].textContent.includes(SECRET)||f.el[id].textContent.includes(TOKEN)),false);
  assert.equal(f.popup.location.href.includes(challenge.ownerNonce),false);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);
});

test('a blocked popup does not create a pair or pretend to start',async t=>{
  const f=setup(t,{popupBlocked:true});await f.app.init();await f.app.start();
  assert.equal(f.calls.some(call=>call.method==='POST'),false);
  assert.match(f.el['error-message'].textContent,/彈出式視窗/);assert.equal(f.el['bookmark-start'].disabled,false);
});

test('mobile owner reconnects its captured TZ window after opener is cleared and still requires verified session',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();
  f.popup.opener=null;f.clickActualBookmark();await flush();
  assert.equal(f.bookmarkPosts.length,0);
  assert.equal(f.popup.__xzOfficialLoginObserverV1,undefined);
  t.mock.timers.tick(1000);await flush();
  const probe=f.ownerPosts.find(post=>post.data.type==='probe');
  assert.ok(probe);assert.equal(probe.target,TZ);
  assert.deepEqual(Object.keys(probe.data).sort(),['channel','ownerNonce','source','type','version']);
  assert.match(probe.data.ownerNonce,/^[a-f0-9]{32}$/);
  assert.equal(f.ownerPosts.find(post=>post.data.type==='challenge').data.ownerNonce,probe.data.ownerNonce);
  assert.equal(f.popup.__xzOfficialLoginObserverV1.attemptId,ATTEMPT);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
  f.capture();await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.el['success-panel'].hidden,true);assert.deepEqual(f.navigations,[]);
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);
  assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.openCalls.length,1);
  assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);
  assert.equal(JSON.stringify(f.ownerPosts).includes(TOKEN),false);
});

test('returning focus can probe the pending captured popup but probes stop after connection and cancellation',async t=>{
  const f=setup(t);await f.app.init();
  f.owner.emit('focus');assert.equal(f.ownerPosts.length,0);
  await f.app.start();f.popup.opener=null;f.clickActualBookmark();
  f.owner.emit('focus');await flush();
  assert.equal(f.popup.__xzOfficialLoginObserverV1.attemptId,ATTEMPT);
  const count=f.ownerPosts.filter(post=>post.data.type==='probe').length;
  t.mock.timers.tick(5000);f.owner.emit('focus');await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
  await f.app.cancel();f.owner.emit('focus');t.mock.timers.tick(1000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
});

test('discovery cannot revive a closed or expired popup or redirect a connection to a different TZ window',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();
  t.mock.timers.tick(1000);await flush();
  const probe=f.ownerPosts.find(post=>post.data.type==='probe');
  assert.ok(probe);
  let rejected;
  const other={postMessage(data){rejected=data;}};
  f.send('hello',{}, {source:other});
  assert.equal(rejected.code,'wrong_tab');
  assert.equal(f.ownerPosts.some(post=>post.data.type==='start'),false);
  f.popup.closed=true;t.mock.timers.tick(1000);await flush();
  const count=f.ownerPosts.filter(post=>post.data.type==='probe').length;
  f.owner.emit('focus');t.mock.timers.tick(180000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
  assert.ok(f.calls.some(call=>call.method==='DELETE'));
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
});

test('matching login is consumed once and submit ready alone never grants a session',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.arm();
  const data=f.send('login',{attemptId:ATTEMPT,token:TOKEN});
  f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  const submitted=f.calls.filter(call=>call.path.endsWith('/submit'));assert.equal(submitted.length,1);
  assert.deepEqual(JSON.parse(submitted[0].body),{attemptId:ATTEMPT,pairSecret:SECRET,token:TOKEN});
  assert.equal(submitted[0].credentials,'omit');assert.equal(submitted[0].redirect,'error');assert.equal(data.token,undefined);
  t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,true);assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  assert.deepEqual(f.navigations,[]);
  assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);assert.equal(JSON.stringify(f.ownerPosts).includes(TOKEN),false);
});

test('wrong attempt, nonce, source and an oversized token cannot be submitted',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.arm();
  for(const extra of [{attemptId:'d'.repeat(64)},{ownerNonce:'d'.repeat(32)},{clientNonce:'d'.repeat(32)},{unexpected:true}])f.send('login',{attemptId:ATTEMPT,token:TOKEN,...extra});
  f.send('login',{attemptId:ATTEMPT,token:TOKEN},{source:{}});
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
  f.send('login',{attemptId:ATTEMPT,token:'a'.repeat(3001)+'.b.c'});await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);assert.ok(f.calls.some(call=>call.method==='DELETE'));
});

test('only GET session confirmation returns the popup once even when poll completes before submit returns',async t=>{
  let releaseSubmit,releaseSession,completing=false;
  const f=setup(t,{onRequest(path,options,{setSession}){
    if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});
    if(path.endsWith('/complete')){completing=true;setSession(signed());return Response.json({signedIn:true});}
    if(path==='/api/test-session'&&completing)return new Promise(resolve=>{releaseSession=resolve;});
  }});
  await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);assert.equal(f.el['success-panel'].hidden,true);
  assert.deepEqual(f.navigations,[]);
  releaseSession(Response.json(signed()));await flush();
  assert.equal(f.el['success-panel'].hidden,false);assert.equal(f.el['success-member-id'].textContent,'tz:42');
  assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  releaseSubmit(Response.json({status:'ready'}));await flush();t.mock.timers.tick(200000);await flush();
  assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
});

test('cancel during submit invalidates late ready, login and poll responses',async t=>{
  let releaseSubmit,releasePoll;
  const f=setup(t,{onRequest(path,options){
    if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});
    if(path==='/api/tz-handoff'&&!options.method)return new Promise(resolve=>{releasePoll=resolve;});
  }});
  await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});
  t.mock.timers.tick(2000);await flush();await f.app.cancel();
  releaseSubmit(Response.json({status:'ready'}));releasePoll(Response.json({status:'ready'}));
  f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  assert.equal(f.el['success-panel'].hidden,true);assert.equal(f.el['bookmark-start'].disabled,false);
  assert.deepEqual(f.navigations,[]);
});

test('popup closure before a token cancels; closure and page_closed after a token do not retract verification',async t=>{
  let releaseSubmit;
  const f=setup(t,{onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});}});
  await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  f.popup.closed=true;f.send('error',{attemptId:ATTEMPT,code:'page_closed'});t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  releaseSubmit(Response.json({status:'ready'}));await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);
  assert.deepEqual(f.navigations,[]);assert.match(f.el['status-line'].textContent,/測試登入已完成/);
});

test('popup closure still cancels, but a human may click the bookmark after the old 45-second cutoff',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.popup.closed=true;t.mock.timers.tick(1000);await flush();
  assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.match(f.el['error-message'].textContent,/請回此頁重新開始/);
  f.popup.closed=false;await f.app.start();const cancelled=f.calls.filter(call=>call.method==='DELETE').length;
  t.mock.timers.tick(90000);await flush();
  assert.equal(f.calls.filter(call=>call.method==='DELETE').length,cancelled);
  f.clickActualBookmark();await flush();assert.match(f.el['status-line'].textContent,/書籤已準備/);
  f.capture();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
});

test('the automatic handshake timeout starts at hello without extending the three-minute pair lifetime',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();t.mock.timers.tick(60000);await flush();
  f.send('hello');t.mock.timers.tick(44999);await flush();assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  t.mock.timers.tick(1);await flush();assert.match(f.el['error-message'].textContent,/書籤連線未回應/);
  await f.app.start();t.mock.timers.tick(170000);await flush();f.send('hello');
  t.mock.timers.tick(10000);await flush();assert.match(f.el['error-message'].textContent,/逾時/);
  assert.equal(f.el['bookmark-start'].disabled,false);
});

test('stale and unrelated tabs receive only a bounded rejection and cannot bind an active attempt',async t=>{
  const f=setup(t);await f.app.init();
  f.send('hello');assert.equal(f.ownerPosts.at(-1).data.code,'no_active_attempt');
  assert.deepEqual(Object.keys(f.ownerPosts.at(-1).data).sort(),['channel','clientNonce','code','ownerNonce','source','type','version']);
  await f.app.start();const foreign=[];f.send('hello',{}, {source:{postMessage(data,target){foreign.push({data,target});}}});
  assert.equal(foreign[0].data.code,'wrong_tab');assert.equal(foreign[0].target,TZ);
  assert.equal(JSON.stringify(foreign).includes(ATTEMPT),false);assert.equal(JSON.stringify(foreign).includes(SECRET),false);
  f.arm();assert.match(f.el['status-line'].textContent,/書籤已準備/);
  f.send('hello');assert.equal(f.ownerPosts.at(-1).data.code,'already_connected');
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.method==='DELETE'),false);
});

test('actual bookmark stops immediately when the captured owner has no active attempt',async t=>{
  const f=setup(t);await f.app.init();f.clickActualBookmark();await flush();
  assert.equal(f.ownerPosts.at(-1).data.type,'unavailable');assert.equal(f.ownerPosts.at(-1).data.code,'no_active_attempt');
  assert.equal(f.popup.listeners.get('message').size,0);
  assert.equal(f.calls.some(call=>call.method==='POST'),false);assert.deepEqual(f.navigations,[]);
  assert.equal(f.bookmarkPosts.some(post=>post.data.type==='armed'),false);
});

test('expiry after token acceptance revokes the owner attempt and discards a late submit result',async t=>{
  let release;
  const f=setup(t,{onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:Date.now(),expiresAt:Date.now()+1000});
    if(path.endsWith('/submit'))return new Promise(resolve=>{release=resolve;});
  }});
  await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  t.mock.timers.tick(1000);await flush();release(Response.json({status:'ready'}));await flush();
  assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.match(f.el['error-message'].textContent,/逾時/);
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
});

test('late pair creation after pagehide is revoked without navigating the popup',async t=>{
  let release;
  const f=setup(t,{onRequest(path,options){if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST')return new Promise(resolve=>{release=resolve;});}});
  await f.app.init();const pending=f.app.start();await flush();f.owner.emit('pagehide');
  release(Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:Date.now(),expiresAt:Date.now()+180000}));await pending;await flush();
  assert.equal(f.popup.location.href,'about:blank');assert.equal(f.popup.closed,true);
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.keepalive));assert.deepEqual(f.ownerPosts,[]);
});

test('challenge-stage cancellation sends null and BFCache requires a new attempt with fresh nonces',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.send('hello');const old=f.ownerPosts[0].data.ownerNonce;
  await f.app.cancel();assert.equal(f.ownerPosts.at(-1).data.attemptId,null);
  await f.app.start();f.arm();f.owner.emit('pagehide');await flush();f.owner.emit('pageshow',{persisted:true});await flush();
  assert.match(f.el['error-message'].textContent,/先前登入連線已中斷/);
  await f.app.start();f.send('hello');assert.notEqual(f.ownerPosts.at(-1).data.ownerNonce,old);
  f.send('login',{attemptId:ATTEMPT,ownerNonce:old,token:TOKEN});await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
});

test('a fresh existing session closes the blank tab and logout must be confirmed before retry',async t=>{
  let allowLogout=false;
  const f=setup(t,{onRequest(path,options,{setSession}){
    if(path==='/api/test-session'&&options.method==='DELETE'){if(allowLogout)setSession(unsigned());return Response.json(unsigned());}
  }});
  await f.app.init();f.setSession(signed());await f.app.start();
  assert.equal(f.popup.closed,true);assert.equal(f.el['success-panel'].hidden,false);assert.equal(f.calls.some(call=>call.path==='/api/tz-handoff'),false);
  await f.app.logout();assert.equal(f.el['success-panel'].hidden,false);assert.match(f.el['error-message'].textContent,/未能確認已登出/);
  allowLogout=true;await f.app.logout();assert.equal(f.el['success-panel'].hidden,true);assert.equal(f.el['bookmark-start'].disabled,false);
});

test('actual bookmark runtime and owner client agree on handshake, public context and terminal navigation',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.clickActualBookmark();await flush();
  assert.match(f.el['status-line'].textContent,/書籤已準備/);
  const start=f.ownerPosts.find(post=>post.data.type==='start').data;
  assert.deepEqual(Object.keys(start.publicContext).sort(),['attemptId','expiresAt','username']);
  assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);
  const captured=f.capture();await flush();assert.equal(captured.token,undefined);
  assert.deepEqual(f.navigations,[]);assert.equal(f.el['success-panel'].hidden,true);
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);
  assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.ok(f.bookmarkPosts.every(post=>post.target===APP));
});

test('owner returns the still-open TZ tab after normal navigation destroys the actual bookmark runtime',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.clickActualBookmark();await flush();f.capture();await flush();
  f.popup.emit('pagehide');await flush();
  assert.equal(f.popup.listeners.get('message').size,0);assert.equal(f.popup.closed,false);
  assert.equal(f.bookmarkPosts.some(post=>post.data.type==='error'&&post.data.code==='page_closed'),false);
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
});

test('mobile navigation denial lets the bound bookmark return itself only after verified session',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.clickActualBookmark();await flush();f.capture();await flush();
  let denied=0;f.popup.location.replace=()=>{denied++;throw new DOMException('blocked','SecurityError');};
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(denied,1);assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
  assert.match(f.el['status-line'].textContent,/測試登入已完成.*手動切回 Safari/);
  assert.equal(f.el['success-panel'].hidden,false);assert.equal(f.el['error-message'].hidden,true);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
});

test('navigation and message denial preserve confirmed login and allow normal logout',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  let denied=0;f.popup.location.replace=()=>{denied++;throw new DOMException('blocked','SecurityError');};
  f.popup.postMessage=()=>{throw Error('disconnected');};
  f.setReady(true);t.mock.timers.tick(2000);await flush();t.mock.timers.tick(200000);await flush();
  assert.equal(denied,1);assert.deepEqual(f.navigations,[]);assert.equal(f.openCalls.length,1);
  assert.equal(f.el['success-panel'].hidden,false);assert.equal(f.el['success-member-id'].textContent,'tz:42');
  assert.equal(f.el['error-message'].hidden,true);assert.match(f.el['status-line'].textContent,/手動切回 Safari 原本的星準手機測試分頁/);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  await f.app.logout();assert.equal(f.el['success-panel'].hidden,true);assert.equal(f.el['bookmark-start'].disabled,false);
});

test('an unconfirmed session cannot navigate or report signed_in after complete',async t=>{
  const f=setup(t,{onRequest(path){if(path.endsWith('/complete'))return Response.json({signedIn:true});}});
  await f.app.init();await f.app.start();f.arm();f.send('login',{attemptId:ATTEMPT,token:TOKEN});await flush();
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,true);assert.deepEqual(f.navigations,[]);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  assert.match(f.el['error-message'].textContent,/登入核實未完成/);
});

for(const clockOffset of [-86400000,-5000,5000,86400000])test(`mobile pairing converts a ${clockOffset}ms phone clock offset before arming the unchanged runtime`,async t=>{
  const f=setup(t,{clockOffset});await f.app.init();await f.app.start();
  assert.equal(f.popup.location.href,TZ+'/');assert.equal(f.el['error-message'].hidden,true);
  assert.equal(f.calls.filter(call=>call.path==='/api/tz-handoff?mobile=1'&&call.method==='POST').length,1);
  f.clickActualBookmark();await flush();
  const context=f.ownerPosts.find(post=>post.data.type==='start')?.data.publicContext;
  assert.equal(context.expiresAt,Date.now()+180000);
  assert.match(f.el['status-line'].textContent,/書籤已準備/);
  f.capture();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.el['success-panel'].hidden,false);assert.deepEqual(f.navigations,[APP+'/bookmark?mobile=1']);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
});

test('mobile expiry debits the entire POST duration before sending public context',async t=>{
  let monotonic=100;
  const f=setup(t,{performanceClock:()=>monotonic,onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST'){
      const serverNow=Date.now();monotonic+=250.75;t.mock.timers.tick(250);
      return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow,expiresAt:serverNow+180000});
    }
  }});
  await f.app.init();await f.app.start();f.arm();
  const context=f.ownerPosts.find(post=>post.data.type==='start').data.publicContext;
  assert.equal(context.expiresAt,Date.now()+179749);
  assert.equal(Number.isSafeInteger(context.expiresAt),true);
  t.mock.timers.tick(179749);await flush();
  assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.match(f.el['error-message'].textContent,/逾時/);
});

test('wall-clock adjustment during the request does not corrupt monotonic request timing',async t=>{
  let monotonic=100;
  const f=setup(t,{monotonicNow:()=>monotonic,onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST'){
      const serverNow=Date.now();monotonic+=250;t.mock.timers.setTime(Date.now()-60000);
      return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow,expiresAt:serverNow+180000});
    }
  }});
  await f.app.init();await f.app.start();f.clickActualBookmark();await flush();
  assert.equal(f.el['error-message'].hidden,true);assert.match(f.el['status-line'].textContent,/書籤已準備/);
  assert.equal(f.ownerPosts.find(post=>post.data.type==='start').data.publicContext.expiresAt,Date.now()+179750);
});

for(const [label,patch] of [
  ['missing server clock',{serverNow:undefined}],
  ['string server clock',{serverNow:'1800000000000'}],
  ['fractional server clock',{serverNow:1800000000000.5}],
  ['invalid server clock',{serverNow:0}],
  ['string expiry',{expiresAt:'1800000180000'}],
  ['expired response',{expiresAt:1800000000000}],
  ['past expiry',{expiresAt:1799999999999}],
  ['overlong lifetime',{expiresAt:1800000180001}],
  ['invalid attempt',{attemptId:'invalid'}],
  ['invalid pair secret',{pairSecret:'invalid'}],
])test(`mobile start rejects ${label} without navigating or exposing pairing context`,async t=>{
  const f=setup(t,{onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:1800000000000,expiresAt:1800000180000,...patch});
  }});
  await f.app.init();await f.app.start();
  assert.equal(f.popup.location.href,'about:blank');assert.equal(f.popup.closed,true);assert.equal(f.el['bookmark-start'].disabled,false);
  assert.match(f.el['error-message'].textContent,/登入連線資料無效/);assert.deepEqual(f.ownerPosts,[]);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),patch.attemptId!=='invalid');
});

for(const elapsed of [1000,1500])test(`mobile start rejects a ${elapsed}ms request after its remaining lifetime is exhausted`,async t=>{
  let monotonic=0;
  const f=setup(t,{performanceClock:()=>monotonic,onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST'){
      monotonic+=elapsed;return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:Date.now(),expiresAt:Date.now()+1000});
    }
  }});
  await f.app.init();await f.app.start();
  assert.equal(f.popup.location.href,'about:blank');assert.equal(f.popup.closed,true);assert.deepEqual(f.ownerPosts,[]);
  assert.match(f.el['error-message'].textContent,/逾時/);assert.ok(f.calls.some(call=>call.method==='DELETE'));
});

for(const elapsed of [-1,Number.NaN,Number.POSITIVE_INFINITY])test(`mobile start rejects invalid monotonic elapsed ${String(elapsed)}`,async t=>{
  let monotonic=0;
  const f=setup(t,{performanceClock:()=>monotonic,onRequest(path,options){
    if(path==='/api/tz-handoff?mobile=1'&&options.method==='POST'){
      monotonic=elapsed;return Response.json({attemptId:ATTEMPT,pairSecret:SECRET,serverNow:Date.now(),expiresAt:Date.now()+180000});
    }
  }});
  await f.app.init();await f.app.start();
  assert.equal(f.popup.location.href,'about:blank');assert.equal(f.popup.closed,true);assert.deepEqual(f.ownerPosts,[]);
  assert.match(f.el['error-message'].textContent,/登入連線資料無效/);assert.ok(f.calls.some(call=>call.method==='DELETE'));
});

test('native-like Window timers and Performance.now retain their required receivers',async t=>{
  const f=setup(t);await f.app.init();await f.app.start();f.clickActualBookmark();await flush();
  assert.match(f.el['status-line'].textContent,/書籤已準備/);
  await f.app.cancel();assert.equal(f.el['bookmark-start'].disabled,false);
  assert.equal(f.popup.listeners.get('message').size,0);
});

test('injected wall clock remains a supported fallback without Performance.now',async t=>{
  const f=setup(t,{usePerformance:false,clockOffset:-5000});await f.app.init();await f.app.start();f.clickActualBookmark();await flush();
  assert.equal(f.popup.location.href,TZ+'/');assert.match(f.el['status-line'].textContent,/書籤已準備/);
});

for(const search of ['', '?mobile=0','?other=1'])test(`mobile client is disabled outside the explicit mobile entry: ${search||'no query'}`,async t=>{
  const f=setup(t,{search});await f.app.init();await f.app.start();
  assert.equal(f.el['bookmark-start'].disabled,true);assert.deepEqual(f.openCalls,[]);assert.equal(f.calls.some(call=>call.method==='POST'),false);
});
