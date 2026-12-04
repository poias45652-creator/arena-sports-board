// Synthetic contract tests execute the shipped bridge and client together.
// They exercise protocol compatibility, not a real Chrome/TZ login.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {createTestLoginApp} from './client.js';

const BRIDGE=readFileSync(new URL('../tz-login-helper/auto-bridge.js',import.meta.url),'utf8');
const ORIGIN='https://xingzhun-tz-handoff-test.onrender.com';
const ATTEMPT='a'.repeat(64),SECRET='b'.repeat(64);
const IDS=['helper-status','test-account','status-line','error-message','tz-handoff-auto-start','pair-panel','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const unsigned=()=>({signedIn:false,testOnly:true,productionAccess:false});
const signed=()=>({signedIn:true,username:'fixture-tz',memberId:'tz:42',testOnly:true,productionAccess:false});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

class Surface{
  constructor(errors){this.listeners=new Map();this.errors=errors;this.textContent='';this.hidden=false;this.disabled=false;this.attributes={};}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  emit(type,event){for(const fn of [...(this.listeners.get(type)||[])]){try{Promise.resolve(fn(event)).catch(error=>this.errors.push(error));}catch(error){this.errors.push(error);}}}
  setAttribute(name,value){this.attributes[name]=value;}
}

function setup(t,{pathname='/',deferPair=false}={}){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1800000000000});
  const errors=[],posts=[],calls=[],runtimeCalls=[],runtimeListeners=[];
  const elements=Object.fromEntries(IDS.map(id=>[id,new Surface(errors)]));
  const document=new Surface(errors),window=new Surface(errors);
  document.getElementById=id=>elements[id];
  const location={origin:ORIGIN,pathname,protocol:'https:',replace(){throw Error('unexpected navigation');}};
  Object.assign(window,{location,crypto:webcrypto,setTimeout,clearTimeout});window.top=window;
  window.postMessage=(data,destination)=>{
    const copy=structuredClone(data);posts.push({data:copy,destination});
    assert.equal(destination,ORIGIN);
    queueMicrotask(()=>window.emit('message',{source:window,origin:ORIGIN,data:copy}));
  };
  for(const name of ['localStorage','sessionStorage'])Object.defineProperty(window,name,{get(){throw Error('persistent storage forbidden');}});
  const button=elements['tz-handoff-auto-start'];button.ownerDocument=document;
  button.closest=selector=>selector==='button#tz-handoff-auto-start'?button:null;
  const chrome={runtime:{id:'fixture-extension',getURL:path=>'chrome-extension://fixture-extension/'+path,
    onMessage:{addListener:fn=>runtimeListeners.push(fn)},
    async sendMessage(data){runtimeCalls.push(structuredClone(data));return data.type==='auto-start'?{started:true}:{cancelled:true};},
  }};
  vm.runInNewContext(BRIDGE,{window,document,location,chrome,Date},{filename:'auto-bridge.js'});
  let testSession=unsigned(),serverReady=false,releasePair;
  const fetcher=async(path,options={})=>{
    calls.push({path,...options});
    if(path==='/api/test-config')return Response.json({username:'fixture-tz',testOnly:true,expiresIn:180,officialUrl:'https://www.tz6868.com/login?id=login'});
    if(path==='/api/test-session')return Response.json(testSession);
    if(path==='/api/tz-handoff'&&options.method==='POST'){
      const pair=()=>Response.json({attemptId:ATTEMPT,pairSecret:SECRET,expiresAt:Date.now()+180000});
      if(deferPair)return new Promise(resolve=>{releasePair=()=>resolve(pair());});
      return pair();
    }
    if(path==='/api/tz-handoff'&&options.method==='DELETE')return Response.json({cancelled:true});
    if(path==='/api/tz-handoff')return Response.json({status:serverReady?'ready':'pending'});
    if(path==='/api/tz-handoff/complete'){testSession=signed();return Response.json({signedIn:true});}
    throw Error('unexpected route');
  };
  const app=createTestLoginApp({document,window,fetcher});
  t.after(()=>{app.destroy();t.mock.timers.reset();assert.deepEqual(errors,[]);});
  return {app,window,elements,posts,calls,runtimeCalls,
    releasePair(){assert.equal(typeof releasePair,'function');releasePair();},
    click(trusted=true){const event={isTrusted:trusted,target:button};document.emit('click',event);button.emit('click',event);},
    status(status){for(const fn of runtimeListeners)fn({type:'auto-status',attemptId:ATTEMPT,status},{id:chrome.runtime.id,url:chrome.runtime.getURL('monitor.html')});},
    setReady(){serverReady=true;},
  };
}

test('real bridge and client agree on version, trusted click, asynchronous pair, started and cancellation',async t=>{
  const f=setup(t,{deferPair:true});await f.app.init();await flush();
  assert.equal(f.elements['tz-handoff-auto-start'].disabled,false);
  assert.match(f.elements['helper-status'].textContent,/0\.2\.0/);
  f.click();await flush();
  assert.equal(f.runtimeCalls.length,0);
  const postIndex=f.calls.findIndex(call=>call.path==='/api/tz-handoff'&&call.method==='POST');
  assert.equal(f.calls[postIndex-1].path,'/api/test-session');
  t.mock.timers.tick(1000);f.releasePair();await flush();
  const start=f.runtimeCalls.find(call=>call.type==='auto-start');
  assert.ok(start);assert.match(start.requestId,/^[a-f0-9]{32}$/);
  assert.deepEqual(Object.keys(start.pair).sort(),['attemptId','expiresAt','origin','pairSecret','username']);
  assert.equal(start.pair.origin,ORIGIN);assert.equal(start.pair.pairSecret,SECRET);
  assert.equal(IDS.some(id=>f.elements[id].textContent.includes(SECRET)),false);
  const started=f.posts.find(post=>post.data.source==='extension'&&post.data.type==='started');
  assert.equal(started.data.requestId,start.requestId);assert.equal(started.data.attemptId,ATTEMPT);
  assert.match(f.elements['status-line'].textContent,/請在 TZ/);
  await f.app.cancel();await flush();
  assert.ok(f.runtimeCalls.some(call=>call.type==='auto-cancel'&&call.attemptId===ATTEMPT));
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.equal(f.elements['tz-handoff-auto-start'].disabled,false);
  f.status('ready');t.mock.timers.tick(3000);await flush();
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
});

test('real bridge rejects a synthetic click, and the client revokes its unused server pair',async t=>{
  const f=setup(t,{pathname:'/login'});await f.app.init();await flush();f.click(false);await flush();
  assert.equal(f.runtimeCalls.some(call=>call.type==='auto-start'),false);
  assert.ok(f.posts.some(post=>post.data.type==='error'&&post.data.code==='gesture_required'));
  assert.ok(f.calls.some(call=>call.method==='DELETE'));
  assert.equal(f.elements['tz-handoff-auto-start'].disabled,false);
  assert.equal(f.elements['success-panel'].hidden,true);
});

test('a real bridge ready status leaves login pending until the server completes and confirms its session',async t=>{
  const f=setup(t);await f.app.init();await flush();f.click();await flush();
  f.status('ready');await flush();t.mock.timers.tick(2000);await flush();
  assert.equal(f.elements['success-panel'].hidden,true);
  assert.equal(f.calls.some(call=>call.path.endsWith('/complete')),false);
  f.setReady();t.mock.timers.tick(2000);await flush();
  assert.equal(f.calls.filter(call=>call.path.endsWith('/complete')).length,1);
  assert.equal(f.calls.at(-1).path,'/api/test-session');
  assert.equal(f.elements['success-panel'].hidden,false);
  assert.equal(f.elements['success-member-id'].textContent,'tz:42');
});

test('bridge and client both restore from BFCache with a new probe and a new deliberate click',async t=>{
  const f=setup(t);await f.app.init();await flush();f.click();await flush();
  f.window.emit('pagehide',{});await flush();
  assert.equal(f.elements['tz-handoff-auto-start'].disabled,true);
  assert.ok(f.runtimeCalls.some(call=>call.type==='auto-cancel'));
  assert.ok(f.calls.some(call=>call.method==='DELETE'&&call.keepalive));
  f.window.emit('pageshow',{persisted:true});await flush();
  const probes=f.posts.filter(post=>post.data.source==='page'&&post.data.type==='probe');
  assert.equal(probes.length,2);assert.notEqual(probes[0].data.requestId,probes[1].data.requestId);
  assert.equal(f.elements['tz-handoff-auto-start'].disabled,false);
  assert.equal(f.runtimeCalls.filter(call=>call.type==='auto-start').length,1);
  f.click();await flush();assert.equal(f.runtimeCalls.filter(call=>call.type==='auto-start').length,2);
});
