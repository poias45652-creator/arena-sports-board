// Native Chromium production-controller regression. All page requests are
// fulfilled by fixtures or aborted. No deployed APP/TZ service is contacted.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const APP = 'https://arena-sports-board.onrender.com', TZ = 'https://www.tz6868.com';
const OWNER_PAGE = APP + '/login', RETURN_PAGE = APP + '/platforms', TZ_LOGIN = TZ + '/';
const USERNAME = 'fixture-tz', ATTEMPT = 'a'.repeat(64), SECRET = 'b'.repeat(64);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN = [encode({alg: 'HS256', typ: 'JWT'}), encode({sub: 'synthetic-only'}), 'c3ludGhldGlj'].join('.');
const root = fileURLToPath(new URL('../', import.meta.url));
const generated = await readFile(new URL('../app/login/tz-mobile-bookmark-data.ts', import.meta.url), 'utf8');
const BOOKMARKLET_URL = JSON.parse(generated.match(/export const PRODUCTION_MOBILE_BOOKMARKLET_URL = (.*);\n$/)?.[1] || 'null');
assert.ok(BOOKMARKLET_URL?.startsWith('javascript:'), 'Production bookmarklet artifact is missing');
const decoded = decodeURIComponent(BOOKMARKLET_URL.slice('javascript:'.length));
assert.ok(decoded.includes(APP) && !decoded.includes('xingzhun-tz-handoff-test.onrender.com'), 'Artifact is not production-isolated');

const fixtureHeaders = {'Content-Security-Policy': "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'", 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff'};
const tzHTML = '<!doctype html><meta charset="utf-8"><title>Offline TZ fixture</title><h1>Synthetic login fixture</h1>';
const ownerHTML = '<!doctype html><meta charset="utf-8"><title>Offline production controller fixture</title><button id="start">開始</button><button id="cancel">取消</button><p id="status"></p><p id="error"></p><div id="success-panel" hidden>session verified</div><script type="module" src="/fixture-owner.js"></script>';
const returnHTML = '<!doctype html><meta charset="utf-8"><title>Offline platforms fixture</title><p id="returned">已返回</p><p id="session-status"></p><script type="module" src="/fixture-return.js"></script>';
const signed = {signedIn: true, testOnly: false, source: 'tz', username: USERNAME, memberId: 'tz:42'};
const completed = {signedIn: true, source: 'tz', platforms: true, isAdmin: false, accessMode: 'view_only'};
const unsigned = {signedIn: false, testOnly: false};

async function compile(contents) {
  const result = await build({stdin: {contents, resolveDir: root, sourcefile: 'production-browser-fixture.tsx', loader: 'tsx'},
    absWorkingDir: root, bundle: true, platform: 'browser', format: 'esm', target: 'chrome106', write: false,
    jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'}, logLevel: 'silent'});
  return result.outputFiles[0].text;
}
const ownerSource = await compile(`
import {createTzMobileBookmarkController} from './app/login/tz-mobile-bookmark-controller';
const params=new URLSearchParams(location.search);
const state={phase:'',completeCalls:0,errorCalls:0,inClick:false,synchronousPopup:false,fetchCount:0,completion:null,ignoredReplaces:0,pollSkipped:0};
window.__productionRegression=state;
const nativeOpen=window.open.bind(window),nativeFetch=window.fetch.bind(window);
window.open=(...args)=>{state.synchronousPopup=state.inClick&&navigator.userActivation.isActive&&state.fetchCount===0;const popup=nativeOpen(...args);window.__fixtureNativePopup=popup;return popup;};
window.fetch=(...args)=>{state.fetchCount++;return nativeFetch(...args);};
window.__fixtureOpenOther=()=>nativeOpen('${TZ}/?unrelated=1','_blank');
window.__fixtureOpenPeer=()=>nativeOpen('${APP}/fixture-peer','_blank');
const session={attemptId:${JSON.stringify(ATTEMPT)},pairSecret:${JSON.stringify(SECRET)},username:${JSON.stringify(USERNAME)},expiresAt:Date.now()+180000};
// Only the ignored-replace case uses this one-to-one Window adapter. It
// preserves real native postMessage delivery and remaps exactly the captured
// popup's source, without changing browser policy or another window's identity.
let controllerWindow=window;
if(params.get('ignoreReplace')==='1'){
 let nativePopup,proxyPopup;const listeners=new Map();
 controllerWindow={location:window.location,crypto:window.crypto,fetch:window.fetch.bind(window),setTimeout:window.setTimeout.bind(window),clearTimeout:window.clearTimeout.bind(window),
  open(...args){nativePopup=window.open(...args);if(!nativePopup)return null;
   proxyPopup={get closed(){return nativePopup.closed;},location:{replace(){state.ignoredReplaces++;}},postMessage:nativePopup.postMessage.bind(nativePopup),close:nativePopup.close.bind(nativePopup)};return proxyPopup;},
  addEventListener(type,listener,options){const wrapped=type==='message'?event=>listener({data:event.data,origin:event.origin,source:event.source===nativePopup?proxyPopup:event.source}):listener;listeners.set(listener,wrapped);window.addEventListener(type,wrapped,options);},
  removeEventListener(type,listener,options){window.removeEventListener(type,listeners.get(listener)||listener,options);listeners.delete(listener);}
 };controllerWindow.top=controllerWindow;
}
const later=(callback,delay)=>{if(params.get('pausePoll')==='1'&&delay===2000){state.pollSkipped++;return -777;}return window.setTimeout(callback,delay);};
const controller=createTzMobileBookmarkController({session,window:controllerWindow,later,
 onState:value=>{state.phase=value.phase;document.getElementById('status').textContent=value.message;},
 onComplete:async result=>{state.completeCalls++;state.completion={source:result.source,platforms:result.platforms,isAdmin:result.isAdmin,accessMode:result.accessMode};
   document.getElementById('success-panel').hidden=false;
   if(params.get('navigateOwner')==='1'){
    sessionStorage.setItem('__fixtureCompletion',JSON.stringify({...state,receiptCount:window.__productionBookmarkTypes.filter(type=>type==='returning').length}));
    location.assign('${APP}/platforms?owner=1');
   }
   if(params.get('failCallback')==='1')throw Error('Synthetic completion navigation failure');},
 onCancel:()=>{state.cancelled=true;},onError:message=>{state.errorCalls++;document.getElementById('error').textContent=message;}
});
document.getElementById('start').addEventListener('click',()=>{state.inClick=true;try{controller.start();}finally{state.inClick=false;}});
document.getElementById('cancel').addEventListener('click',()=>void controller.cancel());
`);
const reactSource = '';
const returnSource = `const response=await fetch('/api/tz-handoff/session',{cache:'no-store'});const value=await response.json();document.getElementById('session-status').textContent=value.signedIn&&value.source==='tz'?'verified':'unsigned';`;
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; }
async function bounded(promise, label, timeout = 10000) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(label)), timeout); })]); }
  finally { clearTimeout(timer); }
}
function safeError(error) {
  const name = /^[A-Za-z]{1,40}$/.test(error?.name || '') ? error.name : 'Error';
  return name + (String(error?.message).includes('Illegal invocation') ? ' (Illegal invocation)' : '');
}
const browser = await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}),
  headless: true, args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability']});

async function fixture({holdSubmit = false, holdSession = false, failReturn = false, blockSignedIn = false, dropReturning = false, dropFirstLogin = false, dropFirstReceived = false, blockReceived = false} = {}) {
  const context = await browser.newContext({serviceWorkers: 'block'}); context.setDefaultTimeout(10000);
  const state = {errors: [], blocked: [], routeErrors: [], order: [], ready: false, signedIn: false,
    loginCount: 0, submitCount: 0, completeCount: 0, cancelCount: 0, returns: 0, returnFailures: 0, pollCount:0,
    submitSeen: deferred(), submitGate: deferred(), sessionSeen: deferred(), sessionGate: deferred(), owner: null, popup: null};
  context.on('page', page => page.on('pageerror', error => state.errors.push(safeError(error))));
  await context.addInitScript(({blockSignedIn,dropReturning,dropFirstLogin,dropFirstReceived,blockReceived,appOrigin,tzOrigin}) => {
    // Transport fault injection records counts only, never login token bodies.
    window.__fixtureLoginDeliveries=0;window.__fixtureLoginDropped=0;
    if(location.origin===appOrigin)window.addEventListener('message',event=>{
      if(event.origin===tzOrigin&&event.data?.channel==='xingzhun-tz-bookmark'&&event.data.type==='login'){
        window.__fixtureLoginDeliveries++;
        if(dropFirstLogin&&window.__fixtureLoginDeliveries===1){window.__fixtureLoginDropped++;event.stopImmediatePropagation();}
      }
    });
    window.__fixtureReceivedDeliveries=0;window.__fixtureReceivedDropped=0;window.__fixtureReceivedPassed=0;
    window.__fixtureAllowReceived=false;
    if(location.origin===tzOrigin)window.addEventListener('message',event=>{
      const value=event.data,envelope=window.__fixtureEnvelope;
      const valid=event.source===window.opener&&event.origin===appOrigin&&envelope&&value?.channel==='xingzhun-tz-bookmark'
        &&value.version===1&&value.source==='owner'&&value.type==='result'&&value.status==='received'
        &&value.clientNonce===envelope.clientNonce&&value.ownerNonce===envelope.ownerNonce&&value.attemptId===envelope.attemptId
        &&Object.keys(value).sort().join(',')==='attemptId,channel,clientNonce,ownerNonce,source,status,type,version';
      if(!valid)return;
      window.__fixtureReceivedDeliveries++;
      if((blockReceived&&!window.__fixtureAllowReceived)||(dropFirstReceived&&window.__fixtureReceivedDeliveries===1)){
        window.__fixtureReceivedDropped++;event.stopImmediatePropagation();
      }else window.__fixtureReceivedPassed++;
    });
    if(location.origin===tzOrigin&&blockSignedIn)window.addEventListener('message',event=>{
      if(event.origin===appOrigin&&event.data?.channel==='xingzhun-tz-bookmark'&&event.data.type==='result'&&event.data.status==='signed_in'){
        window.__fixtureSignedInBlocked=true;event.stopImmediatePropagation();
      }
    });
    // Simulate the older bookmark protocol: self-navigation still works, but
    // no returning acknowledgement reaches the controller.
    if(location.origin===appOrigin&&dropReturning)window.addEventListener('message',event=>{
      if(event.origin===tzOrigin&&event.data?.channel==='xingzhun-tz-bookmark'&&event.data.type==='returning')event.stopImmediatePropagation();
    });
    window.__productionBookmarkTypes=[];
    window.addEventListener('message',event=>{const value=event.data;
      if(location.origin===tzOrigin&&event.origin===appOrigin&&value?.channel==='xingzhun-tz-bookmark'&&value.type==='start')
        window.__fixtureEnvelope={channel:value.channel,version:value.version,source:'bookmark',type:'returning',clientNonce:value.clientNonce,ownerNonce:value.ownerNonce,attemptId:value.publicContext.attemptId};
    });
    window.addEventListener('message',event=>{const value=event.data;if(value?.channel==='xingzhun-tz-bookmark'&&
      ['probe','hello','challenge','ready','start','armed','login','result','returning','error','cancel'].includes(value.type)&&window.__productionBookmarkTypes.length<32)
      window.__productionBookmarkTypes.push(value.type);});
  },{blockSignedIn,dropReturning,dropFirstLogin,dropFirstReceived,blockReceived,appOrigin:APP,tzOrigin:TZ});
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const json = value => route.fulfill({status: 200, headers: url.origin === APP ? fixtureHeaders : {}, contentType: 'application/json', body: JSON.stringify(value)});
    try {
      if ([APP, TZ].includes(url.origin) && url.pathname === '/favicon.ico') return await route.fulfill({status: 204, body: ''});
      if (url.origin === TZ) {
        if (method === 'GET' && ['/','/home'].includes(url.pathname)) return await route.fulfill({contentType: 'text/html', body: tzHTML});
        if (method === 'POST' && url.pathname === '/api/v2/login') {
          assert.equal(request.postData(), '{}', 'Fixture never accepts real login credentials');
          state.loginCount++; state.order.push('tz:login'); return await json({code: 200, data: {username: USERNAME, user_id: 42, token: TOKEN}});
        }
      }
      if (url.origin === APP) {
        if (method === 'GET' && url.pathname === '/fixture-peer')return await route.fulfill({headers:fixtureHeaders,contentType:'text/html',body:'<!doctype html><title>Offline unrelated owner peer</title>'});
        if (method === 'GET' && url.pathname === '/login') return await route.fulfill({headers: fixtureHeaders, contentType: 'text/html', body: ownerHTML});
        if (method === 'GET' && url.pathname === '/platforms') {
          if (request.frame().page() === state.popup) {
            if (failReturn) { state.returnFailures++; state.order.push('popup:return-failed'); return await route.abort('failed'); }
            state.returns++; state.order.push('popup:return');
          }
          return await route.fulfill({headers: fixtureHeaders, contentType: 'text/html', body: returnHTML});
        }
        if (method === 'GET' && url.pathname === '/react-setup') return await route.fulfill({headers: fixtureHeaders, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="react-root"></div><script type="module" src="/fixture-react.js"></script>'});
        const js = {'/fixture-owner.js': ownerSource, '/fixture-return.js': returnSource, '/fixture-react.js': reactSource};
        if (method === 'GET' && Object.hasOwn(js,url.pathname)) return await route.fulfill({headers: fixtureHeaders, contentType: 'text/javascript', body: js[url.pathname]});
        if (url.pathname === '/api/tz-handoff') {
          assert.equal(request.headers()['x-tz-login-attempt'], ATTEMPT, 'Attempt header mismatch');
          if (method === 'GET') {state.pollCount++;return await json({status: state.ready ? 'ready' : 'pending'});}
          if (method === 'DELETE') { state.cancelCount++; state.order.push('attempt:cancel'); return await json({cancelled: true}); }
        }
        if (method === 'POST' && url.pathname === '/api/tz-handoff/submit') {
          const data = request.postDataJSON();
          assert.ok(Object.keys(data).sort().join(',')==='attemptId,pairSecret,token'&&data.attemptId===ATTEMPT&&data.pairSecret===SECRET&&data.token===TOKEN, 'Synthetic submission mismatch');
          state.submitCount++; state.order.push('attempt:submit'); state.submitSeen.resolve();
          if (holdSubmit) await state.submitGate.promise;
          state.ready=true; return await json({status:'ready'});
        }
        if (method === 'POST' && url.pathname === '/api/tz-handoff/complete') {
          assert.equal(request.headers()['x-tz-login-attempt'], ATTEMPT);
          assert.equal(state.ready,true,'Completion before synthetic identity verification');
          state.completeCount++; state.order.push('attempt:complete'); state.signedIn=true; return await json(completed);
        }
        if (method === 'GET' && url.pathname === '/api/tz-handoff/session') {
          if (state.signedIn) { state.sessionSeen.resolve(); if (holdSession) await state.sessionGate.promise; state.order.push('session:verified'); }
          else state.order.push('session:unsigned');
          return await json(state.signedIn ? signed : unsigned);
        }
      }
      state.blocked.push('non-fixture request'); await route.abort('blockedbyclient');
    } catch(error) { state.routeErrors.push(safeError(error)); await route.abort('failed').catch(()=>{}); }
  });
  return {context,state,async close(){state.submitGate.resolve();state.sessionGate.resolve();await context.close();}};
}
function healthy(f) {
  assert.deepEqual(f.state.errors,[],'Unexpected native browser exception');
  assert.deepEqual(f.state.routeErrors,[],'Fixture request assertion failed');
  assert.deepEqual(f.state.blocked,[],'Non-fixture network attempt');
}
async function startFlow(f,{failCallback=false,clearOpener=false,ignoreReplace=false,pausePoll=false,navigateOwner=false}={}) {
  const owner=await f.context.newPage();f.state.owner=owner;
  const query=new URLSearchParams();for(const [name,enabled] of Object.entries({failCallback,ignoreReplace,pausePoll,navigateOwner}))if(enabled)query.set(name,'1');
  await owner.goto(OWNER_PAGE+(query.size?'?'+query.toString():''));
  await owner.waitForFunction(()=>window.__productionRegression?.phase==='ready');
  const created=owner.waitForEvent('popup');await owner.locator('#start').click();
  const popup=await created;f.state.popup=popup;await popup.waitForURL(TZ_LOGIN);
  assert.equal(await owner.evaluate(()=>window.__productionRegression.synchronousPopup),true,'Popup did not open synchronously in the trusted click');
  if(clearOpener){await popup.evaluate(()=>{window.opener=null;});assert.equal(await popup.evaluate(()=>window.opener),null);}
  await popup.evaluate(url=>{location.href=url;},BOOKMARKLET_URL);
  await owner.waitForFunction(()=>document.getElementById('status').textContent.includes('書籤已就緒'));
  assert.deepEqual(await owner.evaluate(()=>window.__productionBookmarkTypes.slice(0,3)),['hello','ready','armed']);
  assert.deepEqual(await popup.evaluate(()=>window.__productionBookmarkTypes.filter(type=>type!=='probe').slice(0,2)),['challenge','start']);
  return {owner,popup};
}
async function syntheticLogin(popup,transport) {
  await popup.evaluate(async method=>{
    if(method==='fetch'){const response=await fetch('/api/v2/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});await response.arrayBuffer();return;}
    await new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/api/v2/login');xhr.responseType='json';
      xhr.onload=()=>xhr.status===200?resolve():reject(Error('Synthetic XHR failed'));xhr.onerror=()=>reject(Error('Synthetic XHR failed'));xhr.send('{}');});
  },transport);
}
async function assertCompleted(f,owner,popup,{navigatedOwner=false}={}) {
  if(navigatedOwner)await owner.waitForURL(RETURN_PAGE+'?owner=1');else await owner.locator('#success-panel').waitFor({state:'visible'});await popup.waitForURL(RETURN_PAGE);
  await popup.waitForFunction(()=>document.getElementById('session-status')?.textContent==='verified');
  assert.equal(f.state.submitCount,1);assert.equal(f.state.completeCount,1);assert.equal(f.state.returns,1);assert.equal(f.state.cancelCount,0);
  const summary=await owner.evaluate(navigated=>navigated?JSON.parse(sessionStorage.getItem('__fixtureCompletion')):window.__productionRegression,navigatedOwner);
  assert.equal(summary.completeCalls,1);assert.deepEqual(summary.completion,{source:completed.source,platforms:completed.platforms,isAdmin:completed.isAdmin,accessMode:completed.accessMode});
  const complete=f.state.order.indexOf('attempt:complete'),verified=f.state.order.indexOf('session:verified'),returned=f.state.order.indexOf('popup:return');
  assert.ok(complete>=0&&complete<verified&&verified<returned,'Returned before verified production session');
}

const cases=[
  ['production fetch login waits for verified session before returning',async()=>{
    const f=await fixture({holdSession:true});
    try{const {owner,popup}=await startFlow(f);await syntheticLogin(popup,'fetch');await bounded(f.state.sessionSeen.promise,'Session confirmation was not requested');
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);assert.equal(popup.url(),TZ_LOGIN);assert.equal(f.state.returns,0);
      f.state.sessionGate.resolve();await assertCompleted(f,owner,popup);healthy(f);
    }finally{await f.close();}
  }],
  ['production XHR login returns saved popup after TZ document navigation',async()=>{
    const f=await fixture({holdSubmit:true});
    try{const {owner,popup}=await startFlow(f);await syntheticLogin(popup,'xhr');await bounded(f.state.submitSeen.promise,'XHR result never reached owner');
      await popup.goto(TZ+'/home');assert.equal(await popup.locator('#xz-tz-bookmark-v1').count(),0);
      f.state.submitGate.resolve();await assertCompleted(f,owner,popup);healthy(f);
    }finally{await f.close();}
  }],
  ['return and completion navigation failures preserve the confirmed session',async()=>{
    const f=await fixture({holdSubmit:true,failReturn:true});
    try{const {owner,popup}=await startFlow(f,{failCallback:true});await syntheticLogin(popup,'xhr');await bounded(f.state.submitSeen.promise,'XHR result never reached owner');
      await popup.goto(TZ+'/home');f.state.submitGate.resolve();await owner.waitForFunction(()=>window.__productionRegression.errorCalls===1);
      assert.equal(await owner.evaluate(()=>window.__productionRegression.phase),'done');assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),1);
      assert.equal(f.state.signedIn,true);assert.equal(f.state.cancelCount,0);assert.equal(f.state.submitCount,1);assert.equal(f.state.completeCount,1);
      const returnDeadline=Date.now()+10000;
      while(f.state.returnFailures===0){
        assert.ok(Date.now()<returnDeadline,'Fixed return was not attempted');
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      // A real unload after success must not revoke the confirmed login either.
      await owner.goto(APP+'/platforms');await owner.waitForFunction(()=>document.getElementById('session-status')?.textContent==='verified');
      assert.equal(f.state.cancelCount,0);healthy(f);
    }finally{await f.close();}
  }],
  ['production owner cancellation clears native observer and timers',async()=>{
    const f=await fixture();
    try{const {owner,popup}=await startFlow(f);await owner.locator('#cancel').click();
      await popup.waitForFunction(()=>document.getElementById('xz-tz-bookmark-v1')?.getAttribute('data-state')==='done');
      await owner.waitForFunction(()=>window.__productionRegression.cancelled===true);
      assert.equal(await popup.evaluate(()=>typeof window.__xzOfficialLoginObserverV1),'undefined');
      assert.equal(f.state.cancelCount,1);assert.equal(f.state.submitCount,0);assert.equal(f.state.completeCount,0);healthy(f);
    }finally{await f.close();}
  }],
  ['cleared opener reconnects only captured popup and returns itself after verified production session',async()=>{
    const f=await fixture({holdSession:true});
    try{const {owner,popup}=await startFlow(f,{clearOpener:true});
      assert.ok((await popup.evaluate(()=>window.__productionBookmarkTypes)).includes('probe'));
      await syntheticLogin(popup,'fetch');await bounded(f.state.sessionSeen.promise,'Session confirmation was not requested');
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);assert.equal(popup.url(),TZ_LOGIN);assert.equal(f.state.returns,0);
      f.state.sessionGate.resolve();await assertCompleted(f,owner,popup);healthy(f);
    }finally{await f.close();}
  }],
  ['cleared opener reconnects and cancellation still removes the observer',async()=>{
    const f=await fixture();
    try{const {owner,popup}=await startFlow(f,{clearOpener:true});await owner.locator('#cancel').click();
      await popup.waitForFunction(()=>document.getElementById('xz-tz-bookmark-v1')?.getAttribute('data-state')==='done');
      await owner.waitForFunction(()=>window.__productionRegression.cancelled===true);
      assert.equal(await popup.evaluate(()=>typeof window.__xzOfficialLoginObserverV1),'undefined');
      assert.equal(f.state.cancelCount,1);assert.equal(f.state.submitCount,0);assert.equal(f.state.completeCount,0);healthy(f);
    }finally{await f.close();}
  }],
  ['an independent TZ window cannot receive the active production attempt or install an observer',async()=>{
    const f=await fixture();
    try{
      const owner=await f.context.newPage();f.state.owner=owner;await owner.goto(OWNER_PAGE);
      await owner.waitForFunction(()=>window.__productionRegression?.phase==='ready');
      const created=owner.waitForEvent('popup');await owner.locator('#start').click();
      const popup=await created;f.state.popup=popup;await popup.waitForURL(TZ_LOGIN);
      const other=await f.context.newPage();await other.goto(TZ_LOGIN);
      await other.evaluate(url=>{location.href=url;},BOOKMARKLET_URL);
      await popup.waitForFunction(()=>window.__productionBookmarkTypes.includes('probe'));
      assert.deepEqual(await other.evaluate(()=>window.__productionBookmarkTypes),[]);
      assert.equal(await other.evaluate(()=>typeof window.__xzOfficialLoginObserverV1),'undefined');
      assert.equal(f.state.submitCount,0);assert.equal(f.state.completeCount,0);assert.equal(f.state.loginCount,0);healthy(f);
    }finally{await f.close();}
  }],
  ['a silently ignored owner replace cannot prevent bookmark self-return',async()=>{
    const f=await fixture();
    try{const {owner,popup}=await startFlow(f,{ignoreReplace:true});await syntheticLogin(popup,'fetch');
      await assertCompleted(f,owner,popup);assert.equal(await owner.evaluate(()=>window.__productionRegression.ignoredReplaces),0);
      assert.ok((await owner.evaluate(()=>window.__productionBookmarkTypes)).includes('returning'));healthy(f);
    }finally{await f.close();}
  }],
  ['receipt arrives before an immediate completion callback unloads the owner',async()=>{
    const f=await fixture();
    try{const {owner,popup}=await startFlow(f,{navigateOwner:true,clearOpener:true});await syntheticLogin(popup,'fetch');
      await assertCompleted(f,owner,popup,{navigatedOwner:true});
      const snapshot=await owner.evaluate(()=>JSON.parse(sessionStorage.getItem('__fixtureCompletion')));
      assert.equal(snapshot.receiptCount,1);assert.equal(snapshot.completeCalls,1);healthy(f);
    }finally{await f.close();}
  }],
  ['submit ready completes without advancing the owner polling timer',async()=>{
    const f=await fixture();
    try{const {owner,popup}=await startFlow(f,{pausePoll:true});await syntheticLogin(popup,'fetch');
      await assertCompleted(f,owner,popup);assert.equal(f.state.pollCount,0);
      assert.ok(await owner.evaluate(()=>window.__productionRegression.pollSkipped>0));healthy(f);
    }finally{await f.close();}
  }],
  ['wrong receipt source, nonce, attempt and extra fields cannot finish the callback early',async()=>{
    const f=await fixture({blockSignedIn:true});
    try{const {owner,popup}=await startFlow(f);const envelope=await popup.evaluate(()=>window.__fixtureEnvelope);
      const unrelated=owner.waitForEvent('popup');await owner.evaluate(()=>{window.__fixtureOpenOther();});const other=await unrelated;await other.waitForURL(TZ+'/?unrelated=1');
      // A receipt before complete + GET session must do nothing.
      await popup.evaluate(({envelope,origin})=>window.opener.postMessage(envelope,origin),{envelope,origin:APP});
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);assert.equal(f.state.returns,0);
      await syntheticLogin(popup,'fetch');await popup.waitForFunction(()=>window.__fixtureSignedInBlocked===true);
      await popup.evaluate(({envelope,origin})=>{
        for(const fields of [{ownerNonce:'f'.repeat(32)},{clientNonce:'e'.repeat(32)},{attemptId:'d'.repeat(64)},{url:'https://invalid.test'}])window.opener.postMessage({...envelope,...fields},origin);
      },{envelope,origin:APP});
      await other.evaluate(({envelope,origin})=>window.opener.postMessage(envelope,origin),{envelope,origin:APP});
      await owner.evaluate(envelope=>window.postMessage(envelope,location.origin),envelope);
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);assert.equal(f.state.returns,0);
      await assertCompleted(f,owner,popup);assert.equal(f.state.completeCount,1);healthy(f);
    }finally{await f.close();}
  }],
  ['legacy no-receipt return remains compatible and is not navigated twice',async()=>{
    const f=await fixture({dropReturning:true});
    try{const {owner,popup}=await startFlow(f);await syntheticLogin(popup,'fetch');
      await assertCompleted(f,owner,popup);assert.equal(f.state.returns,1);
      assert.equal((await owner.evaluate(()=>window.__productionBookmarkTypes)).includes('returning'),false);healthy(f);
    }finally{await f.close();}
  }],

  ['the first lost bookmark login is retried without repeating the official login or HTTP submission',async()=>{
    const f=await fixture({dropFirstLogin:true});
    try{const {owner,popup}=await startFlow(f);await syntheticLogin(popup,'fetch');
      await assertCompleted(f,owner,popup);
      assert.equal(await owner.evaluate(()=>window.__fixtureLoginDropped),1);
      assert.equal(await owner.evaluate(()=>window.__fixtureLoginDeliveries),2);
      assert.equal(f.state.loginCount,1);assert.equal(f.state.submitCount,1);assert.equal(f.state.completeCount,1);healthy(f);
    }finally{await f.close();}
  }],
  ['a lost received acknowledgement retries delivery while one HTTP verification remains in flight',async()=>{
    const f=await fixture({dropFirstReceived:true,holdSubmit:true});
    try{const {owner,popup}=await startFlow(f);await syntheticLogin(popup,'fetch');
      await bounded(f.state.submitSeen.promise,'The first normal login was not submitted');
      await owner.waitForFunction(()=>window.__fixtureLoginDeliveries>=2);
      await popup.waitForFunction(()=>window.__fixtureReceivedPassed>=1);
      assert.equal(f.state.submitCount,1);assert.equal(f.state.completeCount,0);assert.equal(f.state.signedIn,false);
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);
      assert.equal(await popup.evaluate(()=>window.__fixtureReceivedDropped),1);
      f.state.submitGate.resolve();await assertCompleted(f,owner,popup);
      assert.equal(f.state.loginCount,1);assert.equal(f.state.submitCount,1);healthy(f);
    }finally{await f.close();}
  }],
  ['malformed and foreign received acknowledgements neither stop retry nor verify a login',async()=>{
    const f=await fixture({blockReceived:true,holdSubmit:true});
    try{const {owner,popup}=await startFlow(f);const envelope=await popup.evaluate(()=>window.__fixtureEnvelope);
      const peerCreated=owner.waitForEvent('popup');await owner.evaluate(()=>{window.__fixtureOpenPeer();});const peer=await peerCreated;await peer.waitForURL(APP+'/fixture-peer');
      await syntheticLogin(popup,'fetch');await bounded(f.state.submitSeen.promise,'The first normal login was not submitted');
      await popup.waitForFunction(()=>window.__fixtureReceivedDropped===1);
      const receipt={...envelope,source:'owner',type:'result',status:'received'};
      await owner.evaluate(({receipt,origin})=>{
        for(const fields of [{ownerNonce:'f'.repeat(32)},{clientNonce:'e'.repeat(32)},{attemptId:'d'.repeat(64)},{unexpected:true}])
          window.__fixtureNativePopup.postMessage({...receipt,...fields},origin);
      },{receipt,origin:TZ});
      // Same owner origin but a genuinely different native source window.
      await peer.evaluate(({receipt,origin})=>window.opener.__fixtureNativePopup.postMessage(receipt,origin),{receipt,origin:TZ});
      // Correct envelope from the wrong origin is rejected as well.
      await popup.evaluate(receipt=>window.postMessage(receipt,location.origin),receipt);
      await owner.waitForFunction(()=>window.__fixtureLoginDeliveries>=2);
      assert.equal(f.state.submitCount,1);assert.equal(f.state.completeCount,0);assert.equal(f.state.signedIn,false);
      assert.equal(await owner.evaluate(()=>window.__productionRegression.completeCalls),0);
      assert.equal(await owner.evaluate(()=>window.__productionRegression.phase),'submitting');
      await popup.evaluate(()=>{window.__fixtureAllowReceived=true;});
      await popup.waitForFunction(()=>window.__fixtureReceivedPassed>=1);
      const receivedCount=await owner.evaluate(()=>window.__fixtureLoginDeliveries);
      await new Promise(resolve=>setTimeout(resolve,2200));
      assert.equal(await owner.evaluate(()=>window.__fixtureLoginDeliveries),receivedCount,'Delivery continued after a valid receipt');
      assert.equal(f.state.completeCount,0,'Receipt must not authenticate the user');
      f.state.submitGate.resolve();await assertCompleted(f,owner,popup);assert.equal(f.state.submitCount,1);healthy(f);
    }finally{await f.close();}
  }],

];
try{
  for(const [name,run] of cases){try{await run();console.log('PASS '+name);}catch(error){throw Error(name+': '+safeError(error),{cause:undefined});}}
  console.log(cases.length+'/'+cases.length+' production mobile native Chromium regressions passed; all requests intercepted.');
}finally{await browser.close();}
