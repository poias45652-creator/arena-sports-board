import assert from 'node:assert/strict';
import test from 'node:test';
import {watchLoginConnection} from '../lib/mobile-login-resume.ts';

const valid={signedIn:false,turnstileRequired:true,turnstileSiteKey:'public-site-key',tzHandoffLoginEnabled:true};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function mount(t,handler){
 const win=new EventTarget(),doc=new EventTarget(),timers=new Map();let timerId=0;
 win.document=doc;doc.visibilityState='visible';
 win.setTimeout=(run,ms)=>{const id=++timerId;timers.set(id,{run,ms});return id;};
 win.clearTimeout=id=>timers.delete(id);
 const requests=[],settings=[];let opens=0,failures=0,canResume=true;
 t.mock.method(globalThis,'fetch',async(path,options)=>{requests.push({path,...options});return handler(path,options,requests.length);});
 const connection=watchLoginConnection(win,{
  onSettings:value=>settings.push(value),onUnavailable:()=>{failures++;},
  canResumePortal:()=>canResume,openPortal:()=>{opens++;},
 });
 t.after(()=>connection.dispose());
 function visibility(state){doc.visibilityState=state;doc.dispatchEvent(new Event('visibilitychange'));}
 return {win,doc,requests,settings,connection,visibility,setEligible:v=>{canResume=v;},
  get opens(){return opens;},get failures(){return failures;},
  pageShow(persisted){win.dispatchEvent(Object.assign(new Event('pageshow'),{persisted}));},
  runTimer(ms){for(const [id,timer] of timers){if(timer.ms===ms){timers.delete(id);timer.run();return true;}}return false;}
 };
}

test('a transient configuration outage retries once and a foreground event can recover without reloading the page',async t=>{
 const h=mount(t,(_path,_options,n)=>n===1?Promise.reject(new Error('offline')):n===2?new Response('',{status:503}):Response.json(valid));
 await flush();assert.equal(h.failures,1);assert.deepEqual(h.settings,[]);
 assert.ok(h.runTimer(2000));await flush();assert.equal(h.failures,2);assert.equal(h.runTimer(2000),false);
 h.setEligible(false);h.visibility('hidden');h.visibility('visible');await flush();
 assert.deepEqual(h.settings,[valid]);assert.equal(h.requests.length,3);
 h.win.dispatchEvent(new Event('online'));h.connection.reload();await flush();assert.equal(h.requests.length,3);
});
test('manual retry and network restore share one request; incomplete security configuration never enables the form',async t=>{
 const next=deferred();
 const h=mount(t,(_path,_options,n)=>n===1?Response.json({turnstileRequired:true,turnstileSiteKey:''}):next.promise);
 await flush();assert.equal(h.failures,1);assert.deepEqual(h.settings,[]);
 h.connection.reload();h.win.dispatchEvent(new Event('online'));h.pageShow(false);assert.equal(h.requests.length,2);
 next.resolve(Response.json(valid));await flush();assert.deepEqual(h.settings,[valid]);assert.equal(h.runTimer(2000),false);
});
test('an untouched portal checks the protected selector on foreground, follows no sign-in redirects, and navigates only on its authorized HTML',async t=>{
 const answers=[new Response(null,{status:303}),new Response(null,{status:403}),new Response(null,{status:503}),Response.json({}),new Response(null,{headers:{'Content-Type':'text/html; charset=utf-8'}})];
 const h=mount(t,path=>path==='/api/session'?Response.json(valid):answers.shift());
 await flush();h.pageShow(false);h.win.dispatchEvent(new Event('focus'));await flush();assert.equal(h.requests.length,1);
 for(let i=0;i<5;i++){
  h.visibility('hidden');h.visibility('visible');h.pageShow(true);await flush();
  assert.equal(h.opens,i===4?1:0);
 }
 assert.equal(h.requests.length,6);
 for(const call of h.requests.slice(1)){
  assert.equal(call.path,'/platforms');assert.equal(call.method,'HEAD');assert.equal(call.redirect,'manual');
  assert.equal(call.credentials,'same-origin');assert.equal(call.cache,'no-store');
 }
 h.pageShow(true);await flush();assert.equal(h.opens,1);
});
test('typing, switching accounts, starting a login or hiding the page cannot be interrupted by a late portal probe',async t=>{
 const probes=[deferred(),deferred()];
 const h=mount(t,(path,_options,n)=>path==='/api/session'?Response.json(valid):probes[n-2].promise);
 await flush();h.setEligible(false);h.pageShow(true);await flush();assert.equal(h.requests.length,1);
 h.setEligible(true);h.pageShow(true);h.setEligible(false);
 const html=()=>new Response(null,{headers:{'Content-Type':'text/html'}});
 probes[0].resolve(html());await flush();assert.equal(h.opens,0);
 h.setEligible(true);h.pageShow(true);h.visibility('hidden');
 probes[1].resolve(html());await flush();assert.equal(h.opens,0);
});
test('cleanup cancels both requests and ignores late responses and window events',async t=>{
 const settings=deferred(),portal=deferred();
 const h=mount(t,path=>path==='/api/session'?settings.promise:portal.promise);
 h.pageShow(true);h.connection.dispose();assert.ok(h.requests.every(r=>r.signal.aborted));
 settings.resolve(Response.json(valid));portal.resolve(new Response(null,{headers:{'Content-Type':'text/html'}}));
 await flush();h.win.dispatchEvent(new Event('online'));h.pageShow(true);h.visibility('hidden');h.visibility('visible');
 assert.equal(h.requests.length,2);assert.deepEqual(h.settings,[]);assert.equal(h.opens,0);assert.equal(h.failures,0);assert.equal(h.runTimer(2000),false);
});
test('a timed-out configuration request can be retried',async t=>{
 const h=mount(t,(_path,{signal},n)=>n>1?Response.json(valid):new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('timeout')))));
 assert.ok(h.runTimer(12000));await flush();assert.equal(h.failures,1);
 h.connection.reload();await flush();assert.deepEqual(h.settings,[valid]);
});
