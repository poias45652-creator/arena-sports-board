// The production controller and the actual generated bookmarklet run together
// in synthetic windows. No browser, TZ request or CAPTCHA is exercised here.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {build} from 'esbuild';
import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_CHECK_EVENT} from '../tz-login-bookmark/mobile-version.js';

const compiled=await build({entryPoints:['app/login/tz-mobile-bookmark-controller.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',logLevel:'silent'});
const {createTzMobileBookmarkController}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const artifact=readFileSync(new URL('../app/login/tz-mobile-bookmark-data.ts',import.meta.url),'utf8');
const bookmarklet=JSON.parse(artifact.match(/export const PRODUCTION_MOBILE_BOOKMARKLET_URL = (.*);\n$/)[1]);
const program=decodeURIComponent(bookmarklet.slice('javascript:'.length));
const APP='https://arena-sports-board.onrender.com',TZ='https://www.tz6868.com';
const ATTEMPT='a'.repeat(64),SECRET='b'.repeat(64),TOKEN='e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln';
const identity=()=>({signedIn:true,username:'fixture-tz',memberId:'tz:42',source:'tz',testOnly:false});
const flush=async()=>{for(let i=0;i<3;i++)await new Promise(resolve=>setImmediate(resolve));};

class Surface{
  constructor(errors){this.errors=errors;this.events=new Map();this.attrs=new Map();this.children=[];this.textContent='';this.disabled=false;}
  addEventListener(type,fn){if(!this.events.has(type))this.events.set(type,new Set());this.events.get(type).add(fn);}
  removeEventListener(type,fn){this.events.get(type)?.delete(fn);}
  emit(type,event={}){for(const fn of [...(this.events.get(type)||[])])try{Promise.resolve(fn(event)).catch(error=>this.errors.push(error));}catch(error){this.errors.push(error);}}
  appendChild(child){child.parent=this;this.children.push(child);return child;}
  attachShadow(){return this.shadow=new Surface(this.errors);}
  setAttribute(key,value){this.attrs.set(key,value);}
  getAttribute(key){return this.attrs.get(key)??null;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);}
  find(id){return this.id===id?this:this.children.map(child=>child.find(id)).find(Boolean);}
  set innerHTML(value){throw Error('HTML insertion forbidden');}
}

function fixture(t,{session={},ttl=180000,onRequest,onComplete,onState,popupBlocked=false,navigationThrows=false,replaceThrows=false,origin=APP,useWindowFetch=false,holdSignedIn=false,dropReturning=false,returnTaskMessages=false,dropLogin=0,dropReceived=0}={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1800000000000});
  const errors=[],calls=[],ownerPosts=[],bookmarkPosts=[],states=[],completed=[],cancelled=[],failures=[],navigations=[],replacements=[],opens=[],order=[],heldReturns=[];
  const owner=new Surface(errors),popup=new Surface(errors),body=new Surface(errors);
  Object.assign(owner,{location:{origin,protocol:'https:',pathname:'/login'},crypto:webcrypto,focus(){}});owner.top=owner;
  Object.assign(popup,{location:{origin:TZ,href:TZ+'/',
    assign(value){if(navigationThrows)throw Error('synthetic navigation failure');navigations.push(value);},
    replace(value){if(navigationThrows||replaceThrows)throw Error('synthetic navigation failure');replacements.push(value);}},crypto:webcrypto,closed:false,opener:owner,close(){this.closed=true;}});popup.top=popup;
  for(const win of [owner,popup]){
    win.setTimeout=function(fn,delay){if(this!==undefined&&this!==win)throw TypeError('Illegal invocation');return setTimeout(fn,delay);};
    win.clearTimeout=function(id){if(this!==undefined&&this!==win)throw TypeError('Illegal invocation');return clearTimeout(id);};
    for(const key of ['localStorage','sessionStorage'])Object.defineProperty(win,key,{get(){throw Error('persistent storage forbidden');}});
  }
  owner.open=(...args)=>{order.push('open');opens.push(args);return popupBlocked?null:popup;};
  popup.postMessage=function(data,target){
    assert.equal(this,popup);const copy=structuredClone(data);ownerPosts.push({data:copy,target});
    if(copy.status==='received'){order.push('post:received');if(dropReceived>0){dropReceived--;return;}}
    const deliver=()=>{if(copy.status==='signed_in')order.push('deliver:signed_in');popup.emit('message',{source:owner,origin:APP,data:structuredClone(copy)});};
    if(copy.status==='signed_in'&&holdSignedIn)heldReturns.push(deliver);
    else if(copy.status==='signed_in'&&returnTaskMessages)setImmediate(deliver);else queueMicrotask(deliver);
  };
  owner.postMessage=function(data,target){
    assert.equal(this,owner);const copy=structuredClone(data);bookmarkPosts.push({data:copy,target});
    if(copy.type==='login'&&dropLogin>0){dropLogin--;return;}
    const deliver=()=>{if(copy.type==='returning')order.push('deliver:returning');owner.emit('message',{source:popup,origin:TZ,data:structuredClone(copy)});};
    if(copy.type==='returning'&&dropReturning)return;
    if(copy.type==='returning'&&returnTaskMessages)setImmediate(deliver);else queueMicrotask(deliver);
  };
  const doc={body,documentElement:body,createElement:()=>new Surface(errors),getElementById:id=>body.find(id)};
  Object.defineProperty(doc,'cookie',{get(){throw Error('cookie read forbidden');}});
  let bodyReads=0,ready=false;
  class XHR{
    constructor(){this.events=new Map();this.responseType='';}
    open(){}
    send(value){this.request=value;}
    addEventListener(type,fn){this.events.set(type,fn);}
    removeEventListener(type,fn){if(this.events.get(type)===fn)this.events.delete(type);}
    finish(value){this.status=200;this.responseURL=TZ+'/api/v2/login';this.responseText=JSON.stringify(value);this.events.get('loadend')?.();}
  }
  const originalOpen=XHR.prototype.open;
  popup.fetch=()=>{throw Error('bookmark must not make HTTP requests');};
  const fetcher=async(path,options={})=>{
    calls.push({path,...options});order.push(path);
    if(onRequest){const response=onRequest(path,options,{setReady:value=>{ready=value;}});if(response!==undefined)return response;}
    if(path==='/api/tz-handoff'&&options.method==='DELETE')return Response.json({ok:true});
    if(path==='/api/tz-handoff')return Response.json({status:ready?'ready':'pending'});
    if(path==='/api/tz-handoff/submit')return Response.json({status:'ready'});
    if(path==='/api/tz-handoff/complete')return Response.json({signedIn:true,source:'tz',platforms:true});
    if(path==='/api/tz-handoff/session')return Response.json(identity());
    throw Error('unexpected request');
  };
  const pair={attemptId:ATTEMPT,pairSecret:SECRET,username:'fixture-tz',expiresAt:Date.now()+ttl,...session};
  owner.fetch=function(...args){if(this!==owner)throw TypeError('Illegal invocation');return fetcher(...args);};
  const controller=createTzMobileBookmarkController({session:pair,window:owner,...(useWindowFetch?{}:{fetcher}),
    onState:value=>{states.push(structuredClone(value));onState?.(value);},
    onComplete:async value=>{order.push('onComplete');completed.push(structuredClone(value));if(onComplete)await onComplete(value);},
    onCancel:()=>cancelled.push(true),onError:value=>failures.push(value)});
  const context=vm.createContext({window:popup,document:doc,location:popup.location,XMLHttpRequest:XHR,URL,Uint8Array,TextDecoder,Date,
    setTimeout:popup.setTimeout,clearTimeout:popup.clearTimeout});
  const inject=(data,event={})=>owner.emit('message',{source:popup,origin:TZ,data,...event});
  function clickBookmark(){assert.equal(vm.runInContext(program,context),undefined);}
  function login(username='fixture-tz'){
    const xhr=new XHR();xhr.open('POST',TZ+'/api/v2/login');
    xhr.send(new Proxy({},{get(){bodyReads++;throw Error('request body read');}}));
    xhr.finish({code:200,data:{username,token:TOKEN}});return xhr;
  }
  t.after(async()=>{controller.dispose();popup.emit('pagehide');await flush();t.mock.timers.reset();assert.deepEqual(errors,[]);});
  return {controller,pair,owner,popup,body,states,completed,cancelled,failures,calls,ownerPosts,bookmarkPosts,navigations,replacements,opens,order,inject,clickBookmark,login,
    releaseReturns(){heldReturns.splice(0).forEach(deliver=>deliver());},
    setReady:value=>{ready=value;},get bodyReads(){return bodyReads;},get originalObserverRestored(){return XHR.prototype.open===originalOpen;}};
}

async function arm(f){f.controller.start();f.clickBookmark();await flush();assert.equal(f.bookmarkPosts.at(-1)?.data.type,'armed');}

function reservePopup(f){
  f.popup.location.href='about:blank';f.popup.location.origin=APP;
  const replace=f.popup.location.replace;
  f.popup.location.replace=function(value){
    replace.call(this,value);this.href=value;this.origin=new URL(value).origin;
  };
  return f.popup;
}

function runPreparationBookmark({origin=APP,pathname='/login/mobile',search='',subframe=false}={}){
  const events=[],observer=Object.freeze({attemptId:'existing-attempt'});
  const forbidden=name=>()=>{throw Error('preparation must not access '+name);};
  const win={location:{origin,pathname,search},
    CustomEvent:class {constructor(type,options){this.type=type;this.detail=options.detail;}},
    dispatchEvent:event=>{events.push({type:event.type,detail:structuredClone(event.detail)});return true;},
    setTimeout:forbidden('timers'),clearTimeout:forbidden('timers'),
    __xzOfficialLoginObserverV1:observer,
  };
  win.top=subframe?{}:win;
  for(const key of ['localStorage','sessionStorage','fetch','opener','XMLHttpRequest'])Object.defineProperty(win,key,{get:forbidden(key)});
  const doc=new Proxy({},{get:forbidden('DOM or cookies')});
  const context=vm.createContext({window:win,document:doc,URLSearchParams});
  assert.equal(vm.runInContext(program,context),undefined);
  assert.equal(win.__xzOfficialLoginObserverV1,observer);
  return events;
}

test('the actual saved bookmark on a production login page dispatches only its current version',()=>{
  for(const [pathname,search] of [['/login',''],['/login','?portal=1'],['/login','?mobile=0'],['/login','?mobile=1'],['/login/mobile',''],['/login/mobile','?portal=1']]){
    assert.deepEqual(runPreparationBookmark({pathname,search}),[{type:MOBILE_BOOKMARK_CHECK_EVENT,detail:{version:MOBILE_BOOKMARK_VERSION}}]);
  }
});

test('the actual preparation bookmark ignores foreign origins, non-login routes and child frames',()=>{
  for(const options of [
    {origin:'https://xingzhun-tz-handoff-test.onrender.com'},
    {origin:'https://evil.test'},
    {pathname:'/login-other'},
    {pathname:'/login/mobile/extra'},{pathname:'/platforms'},
    {subframe:true},{origin:TZ,subframe:true},
  ])assert.deepEqual(runPreparationBookmark(options),[]);
});

test('running the updated saved bookmark again on TZ preserves the existing pairing and observer',async t=>{
  const f=fixture(t);await arm(f);
  const host=f.body.find('xz-tz-bookmark-v1'),observer=f.popup.__xzOfficialLoginObserverV1;
  const before={owner:f.ownerPosts.length,bookmark:f.bookmarkPosts.length,calls:f.calls.length};
  f.clickBookmark();await flush();
  assert.equal(f.body.find('xz-tz-bookmark-v1'),host);
  assert.equal(f.popup.__xzOfficialLoginObserverV1,observer);
  assert.deepEqual({owner:f.ownerPosts.length,bookmark:f.bookmarkPosts.length,calls:f.calls.length},before);
  f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.completed.length,1);
});

test('production controller waits for the deliberate start and opens TZ synchronously before requests',async t=>{
  const f=fixture(t);assert.equal(f.opens.length,0);assert.equal(f.calls.length,0);
  f.controller.start();f.controller.start();assert.equal(f.order[0],'open');assert.equal(f.opens.length,1);
  assert.equal(f.opens[0][0],TZ+'/');
  assert.ok(f.states.some(state=>state.message.includes('星準正式登入（手機版）')));
  assert.equal(f.states.some(state=>state.message.includes('星準登入（手機版）')),false);
  f.clickBookmark();await flush();
  assert.deepEqual(f.ownerPosts.filter(post=>post.data.type!=='probe').map(post=>post.data.type),['challenge','start']);
  const start=f.ownerPosts.at(-1).data;assert.match(start.ownerNonce,/^[a-f0-9]{32}$/);assert.match(start.clientNonce,/^[a-f0-9]{32}$/);
  assert.deepEqual(start.publicContext,{attemptId:ATTEMPT,username:'fixture-tz',expiresAt:f.pair.expiresAt});
  assert.ok(f.ownerPosts.every(post=>post.target===TZ));assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);
  assert.equal(f.opens[0][0].includes(SECRET),false);assert.equal(JSON.stringify(f.states).includes(SECRET),false);
});

test('actual production bookmarklet submits one normal login and returns only after complete plus real session confirmation',async t=>{
  let releaseSession,completing=false;
  const f=fixture(t,{useWindowFetch:true,onRequest(path){
    if(path.endsWith('/complete'))completing=true;
    if(path.endsWith('/session')&&completing)return new Promise(resolve=>{releaseSession=resolve;});
  }});
  await arm(f);f.login();await flush();
  const submits=f.calls.filter(call=>call.path.endsWith('/submit'));assert.equal(submits.length,1);
  assert.deepEqual(JSON.parse(submits[0].body),{attemptId:ATTEMPT,pairSecret:SECRET,token:TOKEN});
  assert.equal(submits[0].credentials,'omit');assert.equal(f.bodyReads,0);assert.equal(f.originalObserverRestored,true);
  assert.equal(f.completed.length,0);assert.deepEqual(f.navigations,[]);
  f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);assert.equal(f.calls.at(-1).path,'/api/tz-handoff/session');
  assert.equal(f.completed.length,0);assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  releaseSession(Response.json(identity()));await flush();
  assert.equal(f.completed.length,1);assert.deepEqual(f.navigations,[APP+'/platforms']);assert.equal(f.states.at(-1).phase,'done');
  assert.deepEqual(f.replacements,[]);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
  assert.ok(f.bookmarkPosts.every(post=>post.target===APP));assert.equal(JSON.stringify(f.ownerPosts).includes(SECRET),false);
  t.mock.timers.tick(200000);await flush();assert.equal(f.completed.length,1);assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
});

test('a blocked popup keeps the deliberate start available without submitting or silently opening another destination',async t=>{
  const f=fixture(t,{popupBlocked:true});f.controller.start();
  assert.equal(f.opens.length,1);assert.equal(f.opens[0][0],TZ+'/');
  assert.equal(f.calls.length,0);assert.equal(f.ownerPosts.length,0);assert.equal(f.completed.length,0);
  assert.equal(f.states.at(-1).phase,'ready');assert.match(f.states.at(-1).message,/彈出式視窗/);
});

test('a reserved blank popup is adopted without opening another window and completes the real bookmark protocol',async t=>{
  const f=fixture(t),reserved=reservePopup(f);
  f.controller.start(reserved);f.controller.start(reserved);
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[TZ+'/']);
  assert.equal(f.states.at(-1).phase,'waiting');assert.equal(f.calls.length,0);
  f.clickBookmark();await flush();assert.equal(f.bookmarkPosts.at(-1)?.data.type,'armed');
  f.login();await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.completed.length,1);assert.deepEqual(f.navigations,[APP+'/platforms']);
  assert.equal(f.opens.length,0);assert.equal(JSON.stringify(f.replacements).includes(SECRET),false);
});

test('the reserved popup is bound before navigation can immediately send its first handshake',async t=>{
  const f=fixture(t),reserved=reservePopup(f);
  reserved.location.replace=value=>{
    assert.equal(value,TZ+'/');assert.equal(f.states.at(-1).phase,'waiting');
    f.inject({channel:'xingzhun-tz-bookmark',version:1,source:'bookmark',type:'hello',clientNonce:'c'.repeat(32)});
    assert.equal(f.ownerPosts.at(-1).data.type,'challenge');
    assert.equal(f.ownerPosts.at(-1).target,TZ);
    f.replacements.push(value);
  };
  f.controller.start(reserved);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[TZ+'/']);
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='challenge').length,1);
  assert.equal(f.calls.length,0);
});

for(const [name,change] of [
  ['null',()=>null],
  ['the owner itself',f=>f.owner],
  ['a closed popup',f=>{f.popup.closed=true;return f.popup;}],
  ['a missing opener',f=>{f.popup.opener=null;return f.popup;}],
  ['another opener',f=>{f.popup.opener={};return f.popup;}],
  ['an existing TZ page',f=>{f.popup.location.href=TZ+'/';return f.popup;}],
  ['another owner page',f=>{f.popup.location.href=APP+'/login';return f.popup;}],
  ['a modified blank URL',f=>{f.popup.location.href='about:blank#other';return f.popup;}],
  ['an unreadable location',f=>{Object.defineProperty(f.popup,'location',{get(){throw Error('cross-origin location');}});return f.popup;}],
])test('reserved popup rejects '+name+' without navigation, messages or a replacement window',async t=>{
  const f=fixture(t);reservePopup(f);const candidate=change(f);
  f.controller.start(candidate);await flush();t.mock.timers.tick(2000);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[]);assert.deepEqual(f.navigations,[]);
  assert.equal(f.ownerPosts.length,0);assert.equal(f.calls.length,0);assert.equal(f.completed.length,0);
  assert.equal(f.states.at(-1).phase,'ready');assert.match(f.states.at(-1).message,/預備的 TZ 分頁/);
});

test('failed reserved-popup navigation cancels the attempt and never opens a second window',async t=>{
  const f=fixture(t,{replaceThrows:true}),reserved=reservePopup(f);
  f.controller.start(reserved);await flush();
  assert.equal(f.opens.length,0);assert.equal(reserved.closed,true);
  assert.equal(f.calls.filter(call=>call.method==='DELETE').length,1);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);
  assert.equal(f.completed.length,0);assert.match(f.failures.at(-1),/無法準備書籤登入/);
  const count=f.calls.length;t.mock.timers.tick(200000);await flush();assert.equal(f.calls.length,count);
});

test('disposal before adopting a reserved popup leaves it untouched and cannot schedule a later navigation',async t=>{
  const f=fixture(t),reserved=reservePopup(f);
  f.controller.dispose(false);f.controller.start(reserved);t.mock.timers.tick(200000);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[]);assert.equal(f.ownerPosts.length,0);
  assert.equal(f.calls.length,0);assert.equal(reserved.closed,false);
});

test('synchronous disposal from the starting state prevents reserved-popup navigation and new timers',async t=>{
  let f;f=fixture(t,{onState:state=>{if(state.phase==='waiting')f.controller.dispose(false);}});
  const reserved=reservePopup(f);f.controller.start(reserved);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[]);assert.equal(f.ownerPosts.length,0);
  assert.equal(f.owner.events.get('message')?.size||0,0);
  t.mock.timers.tick(200000);await flush();assert.equal(f.calls.length,0);
});

test('a reserved popup closing during start cancels before navigation',async t=>{
  let f;f=fixture(t,{onState:state=>{if(state.phase==='waiting')f.popup.closed=true;}});
  const reserved=reservePopup(f);f.controller.start(reserved);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[]);assert.equal(f.ownerPosts.length,0);
  assert.equal(f.calls.filter(call=>call.method==='DELETE').length,1);assert.match(f.failures.at(-1),/分頁已關閉/);
});

test('expiry before adoption revokes the attempt without navigating the reserved popup',async t=>{
  const f=fixture(t,{ttl:1000}),reserved=reservePopup(f);
  t.mock.timers.tick(1000);await flush();f.controller.start(reserved);await flush();
  assert.equal(f.opens.length,0);assert.deepEqual(f.replacements,[]);assert.equal(f.ownerPosts.length,0);
  assert.equal(f.calls.filter(call=>call.method==='DELETE').length,1);assert.equal(f.completed.length,0);
});

test('a non-production owner origin cannot open TZ, post a secret or make API requests',async t=>{
  const f=fixture(t,{origin:'https://xingzhun-tz-handoff-test.onrender.com'});f.controller.start();
  await flush();assert.equal(f.opens.length,0);assert.equal(f.calls.length,0);assert.equal(f.ownerPosts.length,0);
  assert.equal(f.states.at(-1).phase,'error');assert.equal(f.completed.length,0);
});

test('table-only completion uses the same real TZ session contract without requiring sports access',async t=>{
  const f=fixture(t,{onRequest(path){if(path.endsWith('/complete'))return Response.json({signedIn:true,source:'tz',platforms:true,accessMode:'table-only'});}});
  await arm(f);f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,1);assert.equal(f.completed[0].accessMode,'table-only');assert.deepEqual(f.replacements,[]);assert.deepEqual(f.navigations,[APP+'/platforms']);
});

test('waiting longer than 45 seconds before clicking the bookmark retains the valid three-minute pairing',async t=>{
  const f=fixture(t);f.controller.start();t.mock.timers.tick(60000);await flush();
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);assert.equal(f.failures.length,0);assert.equal(f.states.at(-1).phase,'waiting');
  f.clickBookmark();await flush();assert.equal(f.bookmarkPosts.at(-1)?.data.type,'armed');
  f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,1);assert.deepEqual(f.replacements,[]);assert.deepEqual(f.navigations,[APP+'/platforms']);
});

test('a valid hello starts the 45-second handshake deadline and late replies cannot revive it',async t=>{
  const f=fixture(t);f.controller.start();t.mock.timers.tick(60000);await flush();
  const hello={channel:'xingzhun-tz-bookmark',version:1,source:'bookmark',type:'hello',clientNonce:'c'.repeat(32)};
  f.inject(hello);const challenge=f.ownerPosts.at(-1).data;assert.equal(challenge.type,'challenge');
  t.mock.timers.tick(44999);await flush();assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  t.mock.timers.tick(1);await flush();assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.match(f.failures.at(-1),/連接逾時/);
  f.inject({...hello,type:'ready',ownerNonce:challenge.ownerNonce});
  f.inject({...hello,type:'armed',ownerNonce:challenge.ownerNonce,attemptId:ATTEMPT});
  f.inject({...hello,type:'login',ownerNonce:challenge.ownerNonce,attemptId:ATTEMPT,token:TOKEN});await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);assert.equal(f.completed.length,0);
});

test('signed_in asks the bookmark to return itself before any owner replacement is needed',async t=>{
  const f=fixture(t,{replaceThrows:true});await arm(f);f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,1);assert.deepEqual(f.replacements,[]);assert.deepEqual(f.navigations,[APP+'/platforms']);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
});

test('a silent no-op owner replacement cannot suppress the confirmed return notification',async t=>{
  const f=fixture(t);let replacements=0;f.popup.location.replace=()=>{replacements++;};
  await arm(f);f.login();await flush();
  assert.equal(f.completed.length,1);assert.deepEqual(f.navigations,[APP+'/platforms']);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
  assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='returning').length,1);assert.equal(replacements,0);
});

test('a dropped first login message is retried to the same bound owner and submitted once',async t=>{
  const f=fixture(t,{dropLogin:1});await arm(f);f.login();await flush();
  assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,1);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
  t.mock.timers.tick(1999);await flush();assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
  t.mock.timers.tick(1);await flush();
  const logins=f.bookmarkPosts.filter(post=>post.data.type==='login');assert.equal(logins.length,2);
  assert.deepEqual(logins[0],logins[1]);assert.equal(logins[1].target,APP);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);assert.equal(f.completed.length,1);
  assert.ok(f.order.indexOf('post:received')<f.order.indexOf('/api/tz-handoff/submit'));
  t.mock.timers.tick(10000);await flush();assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,2);
});

test('a dropped receipt permits a duplicate transport message but never a duplicate submit',async t=>{
  let releaseSubmit;
  const f=fixture(t,{dropReceived:1,onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});}});
  await arm(f);f.login();await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='received').length,1);assert.equal(f.completed.length,0);
  t.mock.timers.tick(2000);await flush();
  assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,2);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='received').length,2);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);assert.equal(f.states.at(-1).phase,'submitting');
  t.mock.timers.tick(4000);await flush();assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,2);
  releaseSubmit(Response.json({status:'ready'}));await flush();assert.equal(f.completed.length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
});

test('bound duplicate credentials are scrubbed and acknowledged without changing phase or resubmitting',async t=>{
  let releaseSubmit;
  const f=fixture(t,{onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});}});
  await arm(f);f.login();await flush();const first=f.bookmarkPosts.find(post=>post.data.type==='login').data;
  const states=f.states.length,duplicate=structuredClone(first);f.inject(duplicate);assert.equal(duplicate.token,undefined);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='received').length,2);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);assert.equal(f.states.length,states);
  const malformed={...first,token:'not-a-jwt'};f.inject(malformed);assert.equal(malformed.token,undefined);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='received').length,2);
  for(const changes of [{attemptId:'e'.repeat(64)},{ownerNonce:'e'.repeat(32)},{clientNonce:'e'.repeat(32)},{extra:true}])f.inject({...first,...changes});
  f.inject(structuredClone(first),{origin:APP});f.inject(structuredClone(first),{source:{}});
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='received').length,2);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);assert.equal(f.failures.length,0);
  releaseSubmit(Response.json({status:'ready'}));await flush();assert.equal(f.completed.length,1);
});

test('received acknowledges transport only and cannot confirm or navigate a login',async t=>{
  let releaseSubmit;
  const f=fixture(t,{onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});}});
  await arm(f);f.login();await flush();
  const receipt=f.ownerPosts.find(post=>post.data.status==='received').data;
  assert.deepEqual(Object.keys(receipt).sort(),['attemptId','channel','clientNonce','ownerNonce','source','status','type','version']);
  assert.equal(f.states.at(-1).phase,'submitting');assert.equal(f.completed.length,0);assert.deepEqual(f.navigations,[]);
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')||call.path.endsWith('/session')),false);
  assert.match(f.body.find('xz-tz-bookmark-v1').shadow.find('status').textContent,/已收到登入結果，正在核實/);
  releaseSubmit(Response.json({status:'failed'},{status:422}));await flush();
  assert.equal(f.completed.length,0);assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
});

test('foreign or malformed received messages cannot stop retries and a valid receipt never grants authentication',async t=>{
  const f=fixture(t,{dropLogin:Infinity});await arm(f);f.login();await flush();
  const first=f.bookmarkPosts.find(post=>post.data.type==='login').data;
  const receipt={channel:first.channel,version:1,source:'owner',type:'result',clientNonce:first.clientNonce,ownerNonce:first.ownerNonce,attemptId:first.attemptId,status:'received'};
  const send=(data,overrides={})=>f.popup.emit('message',{source:f.owner,origin:APP,data,...overrides});
  for(const changes of [{version:2},{source:'bookmark'},{status:'unknown'},{attemptId:'e'.repeat(64)},
    {clientNonce:'e'.repeat(32)},{ownerNonce:'e'.repeat(32)},{extra:true},{token:TOKEN}])send({...receipt,...changes});
  send(receipt,{source:{}});send(receipt,{origin:'https://evil.test'});
  t.mock.timers.tick(2000);await flush();assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,2);
  send(receipt);t.mock.timers.tick(6000);await flush();
  assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,2);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);
  assert.equal(f.completed.length,0);assert.deepEqual(f.navigations,[]);
});

test('unacknowledged credentials stop retrying at the original attempt deadline',async t=>{
  const f=fixture(t,{ttl:5000,dropLogin:Infinity});await arm(f);f.login();await flush();
  t.mock.timers.tick(2000);await flush();t.mock.timers.tick(2000);await flush();
  assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,3);
  t.mock.timers.tick(1000);await flush();const count=f.bookmarkPosts.filter(post=>post.data.type==='login').length;
  t.mock.timers.tick(10000);await flush();assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,count);
  assert.equal(f.completed.length,0);assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
  assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.equal(f.originalObserverRestored,true);
});

test('pagehide clears an unacknowledged login and cannot retransmit it into a later document',async t=>{
  const f=fixture(t,{dropLogin:Infinity});await arm(f);f.login();await flush();
  f.popup.emit('pagehide');const count=f.bookmarkPosts.filter(post=>post.data.type==='login').length;
  t.mock.timers.tick(10000);await flush();assert.equal(f.bookmarkPosts.filter(post=>post.data.type==='login').length,count);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);assert.equal(f.completed.length,0);
});

test('submit ready immediately completes and confirms the session while all polling timers remain paused',async t=>{
  const f=fixture(t);await arm(f);f.login();await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/session')).length,1);
  assert.equal(f.calls.some(call=>call.path==='/api/tz-handoff'),false);
  assert.equal(f.completed.length,1);assert.deepEqual(f.navigations,[APP+'/platforms']);
});

for(const first of ['submit','poll'])test(`concurrent ${first}-ready and the other in-flight result consume the owner attempt once`,async t=>{
  let releasePoll,releaseSubmit,releaseComplete;
  const f=fixture(t,{onRequest(path,options){
    if(path==='/api/tz-handoff'&&!options.method)return new Promise(resolve=>{releasePoll=resolve;});
    if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});
    if(path.endsWith('/complete'))return new Promise(resolve=>{releaseComplete=resolve;});
  }});
  await arm(f);t.mock.timers.tick(2000);await flush();f.login();await flush();
  if(first==='submit')releaseSubmit(Response.json({status:'ready'}));else releasePoll(Response.json({status:'ready'}));
  await flush();assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  if(first==='submit')releasePoll(Response.json({status:'ready'}));else releaseSubmit(Response.json({status:'ready'}));
  await flush();assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  releaseComplete(Response.json({signedIn:true,source:'tz',platforms:true}));await flush();
  assert.equal(f.completed.length,1);assert.equal(f.calls.filter(call=>call.path.endsWith('/session')).length,1);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
});

test('an old poll failure cannot cancel completion already started by a verified submit',async t=>{
  let releasePoll,releaseComplete;
  const f=fixture(t,{onRequest(path,options){
    if(path==='/api/tz-handoff'&&!options.method)return new Promise(resolve=>{releasePoll=resolve;});
    if(path.endsWith('/complete'))return new Promise(resolve=>{releaseComplete=resolve;});
  }});
  await arm(f);t.mock.timers.tick(2000);await flush();f.login();await flush();
  releasePoll(Response.json({error:'late poll error'},{status:500}));await flush();
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  releaseComplete(Response.json({signedIn:true,source:'tz',platforms:true}));await flush();assert.equal(f.completed.length,1);
});

test('return ACK is only accepted from the captured TZ peer with the exact authenticated attempt fields',async t=>{
  const f=fixture(t,{holdSignedIn:true});await arm(f);f.login();await flush();
  const result=f.ownerPosts.find(post=>post.data.status==='signed_in').data;
  const ack={channel:result.channel,version:1,source:'bookmark',type:'returning',clientNonce:result.clientNonce,ownerNonce:result.ownerNonce,attemptId:ATTEMPT};
  for(const change of [{channel:'other'},{version:2},{source:'owner'},{type:'ready'},{clientNonce:'e'.repeat(32)},
    {ownerNonce:'e'.repeat(32)},{attemptId:'e'.repeat(64)},{extra:true},{token:TOKEN},{url:'https://evil.test'}])f.inject({...ack,...change});
  f.inject(ack,{source:{}});f.inject(ack,{origin:APP});f.inject(ack,{origin:'https://evil.test'});
  f.inject(null);f.inject([]);await flush();assert.equal(f.completed.length,0);assert.deepEqual(f.replacements,[]);
  t.mock.timers.tick(999);await flush();assert.equal(f.completed.length,0);
  f.inject(ack);await flush();assert.equal(f.completed.length,1);assert.deepEqual(f.replacements,[]);
  f.inject(ack);t.mock.timers.tick(5000);await flush();assert.equal(f.completed.length,1);
});

test('an early return ACK cannot establish a session or skip either server confirmation',async t=>{
  let releaseSession;
  const f=fixture(t,{onRequest(path){if(path.endsWith('/session'))return new Promise(resolve=>{releaseSession=resolve;});}});
  await arm(f);const armed=f.bookmarkPosts.find(post=>post.data.type==='armed').data;
  f.inject({...armed,type:'returning'});await flush();assert.equal(f.calls.length,0);assert.equal(f.completed.length,0);
  f.login();await flush();f.inject({...armed,type:'returning'});await flush();
  assert.equal(f.completed.length,0);assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  releaseSession(Response.json(identity()));await flush();assert.equal(f.completed.length,1);
});

test('a legacy self-return without ACK waits at most one second and never reloads the arrived platform page',async t=>{
  const f=fixture(t,{dropReturning:true});
  f.popup.location.assign=value=>{f.navigations.push(value);f.popup.location.origin=APP;f.popup.location.pathname='/platforms';};
  await arm(f);f.login();await flush();assert.equal(f.completed.length,0);assert.deepEqual(f.navigations,[APP+'/platforms']);
  t.mock.timers.tick(999);await flush();assert.equal(f.completed.length,0);
  t.mock.timers.tick(1);await flush();assert.equal(f.completed.length,1);assert.deepEqual(f.replacements,[]);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
});

test('missing ACK uses one bounded owner return fallback and accepts no late second completion',async t=>{
  const f=fixture(t,{holdSignedIn:true});await arm(f);f.login();await flush();
  assert.equal(f.completed.length,0);assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
  t.mock.timers.tick(1000);await flush();assert.equal(f.completed.length,1);assert.deepEqual(f.replacements,[APP+'/platforms']);
  const calls=f.calls.length;f.releaseReturns();t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,1);assert.equal(f.calls.length,calls);assert.equal(f.opens.length,1);
});

test('delayed return tasks are delivered before a completion callback can dispose the owner',async t=>{
  let f;
  f=fixture(t,{returnTaskMessages:true,onComplete:async()=>{f.controller.dispose();f.owner.emit('pagehide');}});
  await arm(f);f.login();await flush();
  assert.equal(f.completed.length,1);assert.ok(f.order.indexOf('deliver:signed_in')<f.order.indexOf('deliver:returning'));
  assert.ok(f.order.indexOf('deliver:returning')<f.order.indexOf('onComplete'));
  assert.deepEqual(f.navigations,[APP+'/platforms']);assert.deepEqual(f.replacements,[]);
  assert.equal(f.owner.events.get('message')?.size||0,0);assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
});

test('disposing during the confirmed return wait removes its listener and timer without revoking the session',async t=>{
  const f=fixture(t,{holdSignedIn:true});await arm(f);f.login();await flush();
  assert.equal(f.states.at(-1).phase,'done');assert.equal(f.completed.length,0);
  const calls=f.calls.length;f.controller.dispose();assert.equal(f.owner.events.get('message')?.size||0,0);
  f.releaseReturns();t.mock.timers.tick(10000);await flush();f.controller.start();await flush();
  assert.equal(f.completed.length,0);assert.deepEqual(f.replacements,[]);assert.equal(f.calls.length,calls);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);assert.equal(f.opens.length,1);
});

test('synchronous disposal from completing state prevents a new completion request',async t=>{
  let f;f=fixture(t,{onState:value=>{if(value.phase==='completing')f.controller.dispose();}});
  await arm(f);f.login();await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')||call.path.endsWith('/session')),false);
  assert.equal(f.completed.length,0);assert.equal(f.owner.events.get('message')?.size||0,0);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  const calls=f.calls.length;t.mock.timers.tick(200000);await flush();assert.equal(f.calls.length,calls);
});

test('synchronous disposal from confirmed done state cannot create a new return listener or send a result',async t=>{
  let f;f=fixture(t,{onState:value=>{if(value.phase==='done')f.controller.dispose();}});
  await arm(f);f.login();await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.calls.filter(call=>call.path.endsWith('/session')).length,1);
  assert.equal(f.owner.events.get('message')?.size||0,0);assert.equal(f.completed.length,0);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);
  const calls=f.calls.length;t.mock.timers.tick(200000);await flush();
  assert.equal(f.calls.length,calls);assert.equal(f.completed.length,0);assert.deepEqual(f.replacements,[]);
});

test('foreign source, wrong origin, nonces and malformed messages cannot advance or submit the attempt',async t=>{
  const f=fixture(t);f.controller.start();
  const hello={channel:'xingzhun-tz-bookmark',version:1,source:'bookmark',type:'hello',clientNonce:'c'.repeat(32)};
  f.inject(hello,{source:{}});f.inject(hello,{origin:'https://other.test'});
  for(const extra of [{version:2},{source:'owner'},{clientNonce:['c'.repeat(32)]},{unexpected:true},{type:'__proto__'}])f.inject({...hello,...extra});
  assert.equal(f.ownerPosts.some(post=>post.data.type==='challenge'),false);
  f.clickBookmark();await flush();
  const common=f.bookmarkPosts.find(post=>post.data.type==='armed').data;
  for(const extra of [{ownerNonce:'d'.repeat(32)},{clientNonce:'d'.repeat(32)},{attemptId:'d'.repeat(64)},{unexpected:true}])f.inject({...common,type:'login',token:TOKEN,...extra});
  f.inject({...common,type:'login',token:TOKEN},{source:{}});f.inject({...common,type:'login',token:TOKEN},{origin:APP});
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);
});

for(const [name,result,status] of [
  ['different account',{...identity(),username:'another-tz'},200],
  ['non-TZ source',{...identity(),source:'ofa'},200],
  ['malformed member ID',{...identity(),memberId:'tz:not-numeric'},200],
  ['out-of-range member ID',{...identity(),memberId:'tz:'+'9'.repeat(17)},200],
  ['test-only identity',{...identity(),testOnly:true},200],
  ['expired session',{signedIn:false},401],
  ['disabled access',{signedIn:false},403],
])test(name+' cannot produce signed_in or a successful callback',async t=>{
  const f=fixture(t,{onRequest(path){if(path.endsWith('/session'))return Response.json(result,{status});}});
  await arm(f);f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,0);assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);assert.deepEqual(f.navigations,[]);
  assert.ok(f.failures.length>0||f.states.some(state=>state.phase==='error'));
});

test('a rejected complete response cannot be replaced by a successful session response',async t=>{
  const f=fixture(t,{onRequest(path){if(path.endsWith('/complete'))return Response.json({signedIn:false,error:'fixture denied'},{status:403});}});
  await arm(f);f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,0);assert.equal(f.calls.some(call=>call.path.endsWith('/session')),false);assert.deepEqual(f.navigations,[]);
});

test('cancel during submission discards late ready and login messages without creating a session',async t=>{
  let release;
  const f=fixture(t,{onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{release=resolve;});}});
  await arm(f);f.login();await flush();const login=f.bookmarkPosts.find(post=>post.data.type==='login').data;
  await f.controller.cancel();release(Response.json({status:'ready'}));f.inject(structuredClone(login));f.setReady(true);
  t.mock.timers.tick(3000);await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/submit')).length,1);assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  assert.equal(f.completed.length,0);assert.ok(f.calls.some(call=>call.method==='DELETE'));assert.deepEqual(f.navigations,[]);
});

test('owner pagehide stops observation and refuses a late login from that popup',async t=>{
  const f=fixture(t);await arm(f);const armed=f.bookmarkPosts.find(post=>post.data.type==='armed').data;
  f.owner.emit('pagehide');await flush();f.login();f.inject({...armed,type:'login',token:TOKEN});await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')),false);assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.keepalive));
  assert.equal(f.completed.length,0);assert.equal(f.originalObserverRestored,true);
});

test('normal TZ navigation after token transfer leaves owner verification active',async t=>{
  let releaseSubmit;
  const f=fixture(t,{onRequest(path){if(path.endsWith('/submit'))return new Promise(resolve=>{releaseSubmit=resolve;});}});
  await arm(f);f.login();await flush();f.popup.emit('pagehide');f.popup.closed=true;await flush();
  assert.equal(f.bookmarkPosts.some(post=>post.data.type==='error'&&post.data.code==='page_closed'),false);
  releaseSubmit(Response.json({status:'ready'}));await flush();t.mock.timers.tick(1000);await flush();
  assert.equal(f.completed.length,1);assert.equal(f.calls.some(call=>call.method==='DELETE'),false);assert.deepEqual(f.navigations,[]);
});

test('expired pairing rejects late credentials and never completes',async t=>{
  const f=fixture(t,{ttl:1000});await arm(f);
  t.mock.timers.tick(1000);await flush();f.login();await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);assert.equal(f.completed.length,0);
  assert.ok(f.calls.some(call=>call.method==='DELETE'));
});

test('navigation callback failure preserves confirmed login and cannot trigger another completion',async t=>{
  const f=fixture(t,{navigationThrows:true,onComplete:async()=>{throw Error('synthetic navigation failure');}});
  await arm(f);f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,1);assert.equal(f.states.at(-1).phase,'done');
  t.mock.timers.tick(200000);await flush();assert.equal(f.completed.length,1);
  assert.equal(f.calls.some(call=>call.method==='DELETE'),false);assert.equal(f.failures.length,1);assert.match(f.failures[0],/登入已確認/);
  assert.deepEqual(f.navigations,[]);assert.deepEqual(f.replacements,[]);
});

test('mobile production artifact is parseable, fixed to production and protects copied underscores',()=>{
  assert.ok(bookmarklet.startsWith('javascript:'));assert.ok(bookmarklet.length<50000);
  assert.equal(bookmarklet.includes('_'),false);assert.equal(bookmarklet.includes('*'),false);
  assert.ok(program.includes(APP));assert.equal(program.includes('xingzhun-tz-handoff-test.onrender.com'),false);
  assert.ok(program.includes('/platforms'));assert.ok(program.includes('/login?mobile=1'));
  assert.ok(program.includes('星準｜已就緒'));assert.ok(program.includes('safe-area-inset-top'));
  assert.doesNotThrow(()=>new vm.Script(program));
});

test('cleared opener binds the captured production owner through probe and preserves complete fields',async t=>{
  let releaseSession;
  const completion={signedIn:true,source:'tz',platforms:true,isAdmin:false,accessMode:'view_only'};
  const f=fixture(t,{replaceThrows:true,onRequest(path){
    if(path.endsWith('/complete'))return Response.json(completion);
    if(path.endsWith('/session'))return new Promise(resolve=>{releaseSession=resolve;});
  }});
  f.popup.opener=null;f.controller.start();f.clickBookmark();await flush();t.mock.timers.tick(1000);await flush();
  const probe=f.ownerPosts.find(post=>post.data.type==='probe');assert.ok(probe);
  assert.deepEqual(Object.keys(probe.data).sort(),['channel','ownerNonce','source','type','version']);
  assert.equal(probe.target,TZ);assert.equal(JSON.stringify(probe).includes(SECRET),false);
  assert.equal(f.bookmarkPosts.at(-1)?.data.type,'armed');
  assert.equal(f.ownerPosts.find(post=>post.data.type==='challenge').data.ownerNonce,probe.data.ownerNonce);
  f.login();await flush();f.setReady(true);t.mock.timers.tick(2000);await flush();
  assert.equal(f.completed.length,0);assert.deepEqual(f.navigations,[]);
  assert.equal(f.ownerPosts.some(post=>post.data.status==='signed_in'),false);
  releaseSession(Response.json(identity()));await flush();
  assert.deepEqual(f.completed,[completion]);assert.deepEqual(f.navigations,[APP+'/platforms']);
  assert.equal(f.ownerPosts.filter(post=>post.data.status==='signed_in').length,1);
  assert.equal(f.opens.length,1);assert.equal(f.bodyReads,0);assert.equal(f.originalObserverRestored,true);
});

test('a TZ tab without an owner immediately offers a restart, waits only 45 seconds and never observes login',async t=>{
  const f=fixture(t);f.popup.opener=null;f.clickBookmark();await flush();
  const host=f.body.find('xz-tz-bookmark-v1'),panel=host.shadow.find('xz-tz-mobile-details');
  const back=host.shadow.find('back'),toggle=host.shadow.find('toggle'),status=host.shadow.find('status');
  assert.equal(panel.hidden,false);assert.equal(toggle.getAttribute('aria-expanded'),'true');
  assert.match(status.textContent,/不要在 TZ 才切換瀏覽器/);
  assert.match(back.textContent,/回星準重新開始/);
  assert.equal(f.popup.__xzOfficialLoginObserverV1,undefined);assert.equal(f.originalObserverRestored,true);
  f.login();await flush();assert.equal(f.bodyReads,0);assert.equal(f.calls.length,0);assert.equal(f.bookmarkPosts.length,0);
  t.mock.timers.tick(44999);await flush();assert.equal(host.getAttribute('data-state'),'active');
  t.mock.timers.tick(1);await flush();assert.equal(host.getAttribute('data-state'),'done');
  assert.equal(f.popup.events.get('message')?.size||0,0);assert.equal(f.originalObserverRestored,true);
  f.login();await flush();assert.equal(f.calls.length,0);assert.equal(f.bookmarkPosts.length,0);assert.equal(f.completed.length,0);
  back.emit('click',{isTrusted:false});assert.deepEqual(f.navigations,[]);
  back.emit('click',{isTrusted:true});assert.deepEqual(f.navigations,[APP+'/login?mobile=1']);
});

test('owner focus may retry its pending probe but cannot probe after connection, cancellation or disposal',async t=>{
  const f=fixture(t);f.controller.start();await flush();
  let count=f.ownerPosts.filter(post=>post.data.type==='probe').length;
  f.owner.emit('focus');await flush();assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count+1);
  f.popup.opener=null;f.clickBookmark();t.mock.timers.tick(1000);await flush();
  assert.equal(f.bookmarkPosts.at(-1)?.data.type,'armed');
  count=f.ownerPosts.filter(post=>post.data.type==='probe').length;
  f.owner.emit('focus');t.mock.timers.tick(1000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
  await f.controller.cancel();f.owner.emit('focus');t.mock.timers.tick(1000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
  f.controller.dispose();f.owner.emit('focus');t.mock.timers.tick(1000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
});

test('disposing before bookmark execution removes all owner probe retries',async t=>{
  const f=fixture(t);f.controller.start();await flush();
  const count=f.ownerPosts.filter(post=>post.data.type==='probe').length;
  f.controller.dispose(false);f.owner.emit('focus');t.mock.timers.tick(2000);await flush();
  assert.equal(f.ownerPosts.filter(post=>post.data.type==='probe').length,count);
  assert.equal(f.calls.some(call=>call.path.endsWith('/submit')||call.path.endsWith('/complete')),false);
});

test('committed production mobile bookmarklet matches the reviewed Safari-targeted builder',async()=>{
  const {productionMobileBookmarkletModule}=await import('../tz-login-bookmark/mobile-production-build.mjs');
  assert.equal(await productionMobileBookmarkletModule(),artifact);
});
