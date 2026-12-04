import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createTestLoginApp} from './client.js';

const ATTEMPT='a'.repeat(64),PAIR_SECRET='b'.repeat(64);
const IDS=['installed','test-account','status-line','error-message','start-button','pair-panel','copy-button','official-link','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const unsigned=()=>({signedIn:false,testOnly:true,productionAccess:false});
const signed=()=>({signedIn:true,username:'fixture-tz',memberId:'tz:42',testOnly:true,productionAccess:false});

class Element{
  constructor(){this.textContent='';this.hidden=false;this.disabled=false;this.checked=false;this.attributes={};this.listeners=new Map();this.innerHTML='';}
  setAttribute(name,value){this.attributes[name]=value;}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  emit(type,event={}){for(const handler of this.listeners.get(type)||[])handler(event);}
}

function setup(t,{onRequest,initialSession=unsigned(),username='fixture-tz'}={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1800000000000});
  const elements=Object.fromEntries(IDS.map(id=>[id,new Element()]));
  const events=new Element(),calls=[],clipboard=[];
  let testSession=initialSession;
  const window={location:{origin:'https://test-login.onrender.com',protocol:'https:'},navigator:{clipboard:{writeText:async value=>{clipboard.push(value);}}},setTimeout,clearTimeout,
    addEventListener:events.addEventListener.bind(events),removeEventListener:events.removeEventListener.bind(events)};
  const fetcher=async(path,options={})=>{
    calls.push({path,...options});
    if(onRequest){const custom=onRequest(path,options,{getSession:()=>testSession,setSession:value=>{testSession=value;}});if(custom!==undefined)return custom;}
    if(path==='/api/test-config')return Response.json({username,testOnly:true,expiresIn:180,officialUrl:'https://www.tz6868.com/login?id=login'});
    if(path==='/api/test-session'){
      if(options.method==='DELETE')testSession=unsigned();
      return Response.json(testSession);
    }
    if(path==='/api/tz-handoff'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180000});
    if(path==='/api/tz-handoff'&&options.method==='DELETE')return Response.json({cancelled:true});
    if(path==='/api/tz-handoff')return Response.json({status:'pending'});
    if(path==='/api/tz-handoff/complete'){testSession=signed();return Response.json({signedIn:true});}
    throw Error('unexpected route');
  };
  const app=createTestLoginApp({document:{getElementById:id=>elements[id]},window,fetcher});
  const installed=()=>{elements.installed.checked=true;elements.installed.emit('change');};
  t.after(()=>{app.destroy();t.mock.timers.reset();});
  return {app,elements,window,calls,clipboard,installed,emit:events.emit.bind(events),setSession:value=>{testSession=value;}};
}

test('only server-configured account is displayed as text and pairing waits for installation confirmation',async t=>{
  const f=setup(t,{username:'<img src=x onerror=alert(1)>'});
  await f.app.init();
  assert.equal(f.elements['test-account'].textContent,'<img src=x onerror=alert(1)>');
  assert.equal(f.elements['test-account'].innerHTML,'');
  assert.equal(f.elements['start-button'].disabled,true);
  await f.app.start();assert.equal(f.calls.some(call=>call.method==='POST'),false);
  f.installed();assert.equal(f.elements['start-button'].disabled,false);
  await f.app.start();
  const post=f.calls.find(call=>call.method==='POST');
  assert.deepEqual(JSON.parse(post.body),{username:'<img src=x onerror=alert(1)>'});
  assert.equal(f.elements['pair-panel'].hidden,false);
  assert.ok(f.calls.every(call=>call.credentials==='same-origin'&&call.redirect==='error'));
});

test('pair secret remains out of DOM and is copied only by the explicit copy action',async t=>{
  const f=setup(t);await f.app.init();f.installed();await f.app.start();
  assert.deepEqual(f.clipboard,[]);
  assert.equal(IDS.some(id=>f.elements[id].textContent.includes(PAIR_SECRET)),false);
  await f.app.copyPairing();
  assert.deepEqual(JSON.parse(f.clipboard[0]),{origin:'https://test-login.onrender.com',attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180000,username:'fixture-tz'});
  assert.equal(f.elements['copy-button'].textContent,'配對資料已複製');
});

test('ready completes once and only a confirmed test session exposes success',async t=>{
  let releaseSession,completed=false;
  const f=setup(t,{onRequest(path,options,{setSession}){
    if(path==='/api/tz-handoff'&&!options.method)return Response.json({status:'ready'});
    if(path==='/api/tz-handoff/complete'){completed=true;setSession(signed());return Response.json({signedIn:true});}
    if(path==='/api/test-session'&&completed)return new Promise(resolve=>{releaseSession=resolve;});
  }});
  await f.app.init();f.installed();await f.app.start();t.mock.timers.tick(2000);await flush();
  assert.equal(f.elements['success-panel'].hidden,true);
  assert.equal(f.calls.filter(call=>call.path==='/api/tz-handoff/complete').length,1);
  releaseSession(Response.json(signed()));await flush();
  assert.equal(f.elements['success-panel'].hidden,false);
  assert.equal(f.elements['success-member-id'].textContent,'tz:42');
  t.mock.timers.tick(200000);await flush();
  assert.equal(f.calls.filter(call=>call.path==='/api/tz-handoff/complete').length,1);
  assert.equal(f.calls.some(call=>call.method==='DELETE'&&call.path==='/api/tz-handoff'),false);
});

test('a session with production access is never shown as test success',async t=>{
  const f=setup(t,{onRequest(path,options){
    if(path==='/api/tz-handoff'&&!options.method)return Response.json({status:'ready'});
    if(path==='/api/tz-handoff/complete')return Response.json({signedIn:true});
    if(path==='/api/test-session'&&f.calls.some(call=>call.path==='/api/tz-handoff/complete'))return Response.json({...signed(),productionAccess:true});
  }});
  await f.app.init();f.installed();await f.app.start();t.mock.timers.tick(2000);await flush();
  assert.equal(f.elements['success-panel'].hidden,true);
  assert.equal(f.elements['success-member-id'].textContent,'');
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
});

test('cancel waits for its DELETE and ignores an already pending ready response',async t=>{
  let releasePoll,releaseDelete;
  const f=setup(t,{onRequest(path,options){
    if(path==='/api/tz-handoff'&&!options.method)return new Promise(resolve=>{releasePoll=resolve;});
    if(path==='/api/tz-handoff'&&options.method==='DELETE')return new Promise(resolve=>{releaseDelete=resolve;});
  }});
  await f.app.init();f.installed();await f.app.start();t.mock.timers.tick(2000);await flush();
  const pending=f.app.cancel();await flush();
  assert.equal(f.elements['start-button'].disabled,true);
  releasePoll(Response.json({status:'ready'}));await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  releaseDelete(Response.json({cancelled:true}));await pending;
  assert.equal(f.elements['start-button'].disabled,false);
});

test('expired pairing is revoked and cannot be copied or completed',async t=>{
  const f=setup(t,{onRequest(path,options){if(path==='/api/tz-handoff'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+1000});}});
  await f.app.init();f.installed();await f.app.start();t.mock.timers.tick(1000);await flush();await f.app.copyPairing();
  assert.deepEqual(f.clipboard,[]);assert.match(f.elements['error-message'].textContent,/逾時/);
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
});

test('an overlong lifetime is cancelled instead of being exposed to the helper',async t=>{
  const f=setup(t,{onRequest(path,options){if(path==='/api/tz-handoff'&&options.method==='POST')return Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+240000});}});
  await f.app.init();f.installed();await f.app.start();
  assert.equal(f.elements['pair-panel'].hidden,true);
  assert.match(f.elements['error-message'].textContent,/配對資料無效/);
  assert.ok(f.calls.some(call=>call.method==='DELETE'));
});

test('double start creates one attempt, and a late creation after unload is revoked',async t=>{
  let release;
  const f=setup(t,{onRequest(path,options){if(path==='/api/tz-handoff'&&options.method==='POST')return new Promise(resolve=>{release=resolve;});}});
  await f.app.init();f.installed();const first=f.app.start(),second=f.app.start();await flush();
  assert.equal(f.calls.filter(call=>call.method==='POST').length,1);
  f.app.destroy();release(Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180000}));
  await Promise.all([first,second]);await flush();
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.keepalive===true));
});

test('cross-tab attempt conflicts stop polling and do not claim successful cancellation',async t=>{
  const f=setup(t,{onRequest(path,options){if(path==='/api/tz-handoff'&&options.method!=='POST')return Response.json({error:'另一分頁已變更登入流程。'},{status:409});}});
  await f.app.init();f.installed();await f.app.start();t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  assert.match(f.elements['error-message'].textContent,/未能確認取消/);
});

test('fresh signed-in status from another tab prevents pairing until explicit logout',async t=>{
  const f=setup(t);await f.app.init();f.installed();f.setSession(signed());await f.app.start();
  assert.equal(f.elements['success-panel'].hidden,false);
  assert.equal(f.calls.some(call=>call.method==='POST'||call.method==='DELETE'),false);
});

test('logout requires DELETE followed by confirmed signedOut before re-enabling a new test',async t=>{
  let allowSignedOut=false;
  const f=setup(t,{initialSession:signed(),onRequest(path,options,{setSession}){
    if(path==='/api/test-session'&&options.method==='DELETE'){
      if(allowSignedOut)setSession(unsigned());
      return Response.json({signedIn:false,testOnly:true,productionAccess:false});
    }
  }});
  await f.app.init();f.installed();
  await f.app.logout();
  assert.equal(f.elements['success-panel'].hidden,false);
  assert.equal(f.elements['start-button'].disabled,true);
  assert.match(f.elements['error-message'].textContent,/未能確認已登出/);
  allowSignedOut=true;await f.app.logout();
  assert.equal(f.elements['success-panel'].hidden,true);
  assert.equal(f.elements['success-member-id'].textContent,'');
  assert.equal(f.elements['start-button'].disabled,false);
  assert.deepEqual(f.calls.slice(-2).map(call=>[call.path,call.method||'GET']),[['/api/test-session','DELETE'],['/api/test-session','GET']]);
});

test('a failed session/configuration check cannot enable pairing',async t=>{
  const f=setup(t,{onRequest(path){if(path==='/api/test-session')return Response.json({error:'無法讀取'},{status:503});}});
  await f.app.init();f.installed();await f.app.start();
  assert.equal(f.elements['start-button'].disabled,true);
  assert.equal(f.calls.some(call=>call.method==='POST'),false);
});

test('HTML uses self-hosted assets and contains neither a password field nor an artificial CAPTCHA',()=>{
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  assert.match(html,/<script type="module" src="\/client\.js"><\/script>/);
  assert.match(html,/<link rel="stylesheet" href="\/styles\.css">/);
  assert.doesNotMatch(html,/<script[^>]*src="https?:|<script[^>]*>\s*[^<\s]|on(?:click|load|error)=|type="password"|turnstile|captcha/i);
  assert.match(html,/href="\/tz-login-helper-test\.zip" download/);
  assert.match(html,/target="_blank" rel="noopener noreferrer"/);
  assert.match(html,/不變更正式網站的會員與權限/);
});
