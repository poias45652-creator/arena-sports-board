// Native browser regression of the real shared login screen. Every request is
// fulfilled by an offline fixture or aborted; no deployed service is contacted.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const APP='https://arena-sports-board.onrender.com',TZ='https://www.tz6868.com';
const ACCOUNT='fixture-tz',ATTEMPT='a'.repeat(64),PAIR='b'.repeat(64);
const SETUP_KEY='xingzhun-mobile-bookmark-version';
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN=[encode({alg:'HS256',typ:'JWT'}),encode({sub:'offline-fixture'}),'c3ludGhldGlj'].join('.');
const artifact=await readFile(new URL('../app/login/tz-mobile-bookmark-data.ts',import.meta.url),'utf8');
const savedBookmark=JSON.parse(artifact.match(/export const PRODUCTION_MOBILE_BOOKMARKLET_URL = (.*);\n$/)?.[1]||'null');
assert.ok(savedBookmark?.startsWith('javascript:'),'Production mobile bookmark must exist');
const bookmarkCode=decodeURIComponent(savedBookmark.slice('javascript:'.length));
assert.ok(bookmarkCode.includes(APP)&&!bookmarkCode.includes('xingzhun-tz-handoff-test.onrender.com'),'Only the production mobile bookmark is tested');

const bundle=await build({
  stdin:{contents:`import React,{StrictMode} from 'react';import {createRoot} from 'react-dom/client';import LoginScreen from './app/login/login-screen';createRoot(document.getElementById('root')).render(<StrictMode><LoginScreen mobileEntry={location.pathname==='/login/mobile'}/></StrictMode>);`,resolveDir:ROOT,sourcefile:'mobile-auto-login-browser-fixture.tsx',loader:'tsx'},
  absWorkingDir:ROOT,bundle:true,platform:'browser',format:'esm',target:'chrome106',write:false,jsx:'automatic',loader:{'.css':'empty'},
  // Development React deliberately exercises StrictMode effect cleanup/restart.
  define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},logLevel:'silent',
});
const script=bundle.outputFiles[0].text;
// This harness exercises behavior, not the visual theme. Keep skipped CSS and
// decorative fixed-size images from widening the mobile layout viewport.
const html='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline mobile login regression</title><style>*{box-sizing:border-box}html,body{margin:0;width:100%;overflow-wrap:anywhere}img{max-width:100%;height:auto}.yj-login-background{display:none}button,input{max-width:100%}</style><div id="root"></div><script type="module" src="/fixture.js"></script></html>';
const tzHtml='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline TZ fixture</title><h1>TZ synthetic login page</h1></html>';
const blankAsset='<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const safari='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const chrome='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
async function bounded(promise,message){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),10000);})]);}finally{clearTimeout(timer);}}
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-domain-reliability']});

async function fixture({desktop=false,standalone=false,blocked=false,holdPair=false,failPair=false,invalidPair=false}={}){
  const context=await browser.newContext({serviceWorkers:'block',viewport:desktop?{width:1365,height:900}:{width:393,height:852},userAgent:desktop?chrome:safari,isMobile:!desktop,hasTouch:!desktop});
  context.setDefaultTimeout(10000);
  const state={pairPosts:0,pairQueries:[],polls:0,cancels:0,tzPages:0,submits:0,completes:0,signedIn:false,ready:false,errors:[],unexpected:[],routeErrors:[],pairSeen:deferred(),pairGate:deferred(),closing:false};
  context.on('page',page=>page.on('pageerror',error=>state.errors.push(error.message)));
  await context.addInitScript(({app,blocked,standalone})=>{
    if(location.origin!==app)return;
    Object.defineProperty(navigator,'standalone',{configurable:true,value:standalone});
    const events=[];
    const state={events,inSubmit:false};window.__mobileAutoFixture=state;
    // Record the native user event stack without changing user activation.
    document.addEventListener('submit',()=>{state.inSubmit=true;},true);
    window.addEventListener('submit',()=>{state.inSubmit=false;});
    const nativeOpen=window.open.bind(window),nativeFetch=window.fetch.bind(window);
    window.open=(...args)=>{
      events.push({kind:'open',url:String(args[0]),target:args[1],active:navigator.userActivation.isActive,inSubmit:state.inSubmit});
      return blocked?null:nativeOpen(...args);
    };
    window.fetch=(...args)=>{
      const input=args[0],init=args[1];
      const url=new URL(typeof input==='string'?input:input.url,location.href);
      if(url.origin===app&&url.pathname==='/api/tz-handoff'&&(init?.method||'GET')==='POST')events.push({kind:'pair'});
      return nativeFetch(...args);
    };
  },{app:APP,blocked,standalone});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method();
    const json=(value,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(value)});
    try{
      if(url.origin===APP){
        if(method==='GET'&&['/login','/login/mobile'].includes(url.pathname))return await route.fulfill({contentType:'text/html',body:html});
        if(method==='GET'&&url.pathname==='/fixture.js')return await route.fulfill({contentType:'text/javascript',body:script});
        if(method==='GET'&&(url.pathname.startsWith('/brand/')||url.pathname==='/favicon.ico'))return await route.fulfill({contentType:'image/svg+xml',body:blankAsset});
        if(method==='GET'&&url.pathname==='/api/session')return await json({signedIn:false,tzHandoffLoginEnabled:true,tzBrowserLoginEnabled:false,turnstileRequired:false});
        if(url.pathname==='/api/tz-handoff'){
          if(method==='POST'){
            const data=request.postDataJSON();assert.deepEqual(Object.keys(data).sort(),['portal','turnstileToken','username']);assert.equal(data.username,ACCOUNT);assert.equal(data.turnstileToken,'');
            state.pairPosts++;state.pairQueries.push(url.search);state.pairSeen.resolve();if(holdPair)await state.pairGate.promise;
            if(failPair)return await json({error:'離線測試：配對建立失敗'},403);
            return await json({attemptId:ATTEMPT,pairSecret:invalidPair?'invalid':PAIR,serverNow:Date.now(),expiresAt:Date.now()+180000});
          }
          assert.equal(request.headers()['x-tz-login-attempt'],ATTEMPT,'Subsequent requests use only their synthetic pairing');
          if(method==='GET'){state.polls++;return await json({status:state.ready?'ready':'pending'});}
          if(method==='DELETE'){state.cancels++;return await json({cancelled:true});}
        }
        if(method==='POST'&&url.pathname==='/api/tz-handoff/submit'){
          assert.deepEqual(request.postDataJSON(),{attemptId:ATTEMPT,pairSecret:PAIR,token:TOKEN});state.submits++;state.ready=true;return await json({status:'ready'});
        }
        if(method==='POST'&&url.pathname==='/api/tz-handoff/complete'){
          assert.ok(state.ready,'Synthetic login must be verified before completion');state.completes++;state.signedIn=true;return await json({signedIn:true,source:'tz',platforms:true,isAdmin:false,accessMode:'view_only'});
        }
        if(method==='GET'&&url.pathname==='/api/tz-handoff/session')return await json(state.signedIn?{signedIn:true,testOnly:false,source:'tz',username:ACCOUNT,memberId:'tz:42'}:{signedIn:false,testOnly:false});
        if(method==='GET'&&url.pathname==='/platforms')return await route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><h1>Offline verified platforms</h1>'});
      }
      if(url.origin===TZ){
        if(method==='GET'&&url.pathname==='/'){state.tzPages++;return await route.fulfill({contentType:'text/html',body:tzHtml});}
        if(method==='GET'&&url.pathname==='/favicon.ico')return await route.fulfill({status:204,body:''});
        if(method==='POST'&&url.pathname==='/api/v2/login'){
          assert.equal(request.postData(),'{}','Only synthetic credentials are permitted');return await json({code:200,data:{username:ACCOUNT,user_id:42,token:TOKEN}});
        }
      }
      state.unexpected.push(method+' '+url.origin+url.pathname);await route.abort('blockedbyclient');
    }catch(error){if(!state.closing){state.routeErrors.push(error.message);await route.abort('failed').catch(()=>{});}}
  });
  const owner=await context.newPage();
  async function open(path='/login'){
    await owner.goto(APP+path);
    await owner.waitForFunction(()=>!document.body.textContent.includes('正在讀取登入設定'));
    if(desktop)await owner.locator('input[autocomplete="username"]').fill(ACCOUNT);
    else await owner.locator('main[data-login-step]').waitFor();
    return owner;
  }
  async function fillReadyAccount(){
    await owner.locator('main[data-login-step="3"]').waitFor();
    await owner.locator('input[autocomplete="username"]').fill(ACCOUNT);
    await owner.waitForFunction(()=>!document.querySelector('form button[type="submit"]').disabled);
  }
  async function checkBookmark(){await owner.evaluate(bookmarkCode);await fillReadyAccount();}
  async function clean(){
    state.closing=true;state.pairGate.resolve();
    await context.close();
    assert.deepEqual(state.routeErrors,[],'Offline routes must fulfill without errors');
    assert.deepEqual(state.unexpected,[],'Unexpected requests must never reach the network');
    assert.deepEqual(state.errors,[],'Real React UI must have no uncaught browser exceptions');
  }
  return {context,owner,state,open,checkBookmark,fillReadyAccount,clean};
}

async function success(path){
  const f=await fixture({holdPair:true});
  try{
    await f.open(path);await f.checkBookmark();
    let popup;
    try{[popup]=await Promise.all([f.owner.waitForEvent('popup'),f.owner.locator('form button[type="submit"]').click({timeout:5000})]);}
    catch(error){console.error('Offline startup diagnostic',await f.owner.evaluate(()=>({events:window.__mobileAutoFixture.events,form:document.querySelector('form')?.textContent,invalid:[...document.querySelectorAll('form :invalid')].map(element=>element.tagName+':'+element.getAttribute('autocomplete'))})));throw error;}
    await bounded(f.state.pairSeen.promise,'Pair request missing');
    assert.equal(popup.url(),'about:blank','A real blank window is reserved before asynchronous pairing');
    assert.equal(f.state.tzPages,0,'Do not start TZ before pairing succeeds');
    const events=await f.owner.evaluate(()=>window.__mobileAutoFixture.events);
    assert.deepEqual(events.map(event=>event.kind),['open','pair']);
    assert.equal(events[0].url,'about:blank');assert.equal(events[0].target,'_blank');assert.equal(events[0].active,true);assert.equal(events[0].inSubmit,true,'Popup must be opened in the original submit event');
    f.state.pairGate.resolve();await popup.waitForURL(TZ+'/');
    assert.equal(f.state.pairPosts,1);assert.deepEqual(f.state.pairQueries,['?mobile=1']);
    assert.equal(f.context.pages().length,2,'Auto-start must reuse the original popup during StrictMode restart');
    assert.equal((await f.owner.evaluate(()=>window.__mobileAutoFixture.events.filter(event=>event.kind==='open').length)),1);
    // Run the exact shipped bookmark in the synthetic TZ page. This validates
    // that automatic launch retained the real opener and authentication flow.
    await popup.evaluate(bookmarkCode);
    await f.owner.waitForFunction(()=>document.body.textContent.includes('書籤已就緒'));
    await popup.evaluate(()=>void fetch('/api/v2/login',{method:'POST',body:'{}'}));
    await Promise.all([popup.waitForURL(APP+'/platforms'),f.owner.waitForURL(APP+'/platforms')]);
    assert.equal(f.state.submits,1);assert.equal(f.state.completes,1,'Only one verified session may be completed');
  }finally{await f.clean();}
}

const results=[];
try{
  for(const path of ['/login?mobile=1','/login/mobile']){
    const f=await fixture();
    try{
      await f.open(path);await f.owner.locator('main.xz-mobile-login[data-login-step="2"]').waitFor();
      assert.equal(await f.owner.locator('.yj-login,.yj-login-background').count(),0,'Mobile entry uses its own simple presentation');
      assert.equal(await f.owner.locator('input[autocomplete="username"]').isVisible(),false,'Account entry waits until bookmark setup is confirmed');
      assert.equal(await f.owner.locator('form button[type="submit"]').isVisible(),false);
      assert.equal(await f.owner.getByRole('button',{name:'複製書籤程式碼',exact:true}).count(),1);
      assert.equal(await f.owner.getByRole('button',{name:'圖片解說',exact:true}).count(),1);
      assert.equal(await f.owner.locator('a[href^="x-safari-https:"]').count(),1);
      await f.checkBookmark();
      assert.equal(await f.owner.locator('input[autocomplete="username"]').isVisible(),true);
      assert.equal(await f.owner.locator('form button[type="submit"]').isVisible(),true);
      assert.equal(await f.owner.getByRole('button',{name:'複製書籤程式碼',exact:true}).count(),0);
      assert.equal(await f.owner.getByRole('button',{name:'圖片解說',exact:true}).count(),0);
      assert.equal(await f.owner.locator('a[href^="x-safari-https:"]').count(),0,'A ready user sees no competing browser-switch action');
      assert.equal(await f.owner.locator('form button[type="submit"]:visible').count(),1);
      assert.equal(f.state.pairPosts,0,'Presentation and bookmark preparation never log in by themselves');
    }finally{await f.clean();}
    results.push(`${path}: setup only → account and one login action after bookmark confirmation`);
  }
  {
    const f=await fixture({standalone:true});
    try{
      await f.open();await f.owner.locator('main[data-login-step="1"]').waitFor();
      assert.equal(await f.owner.locator('a[href^="x-safari-https:"]').count(),1);
      assert.equal(await f.owner.locator('input[autocomplete="username"]').isVisible(),false);
      assert.equal(await f.owner.locator('form button[type="submit"]').isVisible(),false);
      assert.equal(await f.owner.getByRole('button',{name:'複製書籤程式碼',exact:true}).count(),0);
      await f.owner.evaluate(bookmarkCode);
      assert.equal(await f.owner.locator('main').getAttribute('data-login-step'),'1','Bookmark events cannot bypass the home-screen browser restriction');
      assert.equal(f.state.pairPosts,0);
    }finally{await f.clean();}
    results.push('home-screen app: Safari action only, no premature setup or account entry');
  }
  {
    const f=await fixture();
    try{
      await f.open();await f.owner.getByRole('button',{name:'其他帳號登入',exact:true}).click();
      const account=f.owner.locator('input[autocomplete="username"]');
      assert.equal(await account.isVisible(),true);
      await account.fill('dvp060');
      assert.equal(await f.owner.locator('input[autocomplete="current-password"]').isVisible(),true);
      assert.equal(await f.owner.getByRole('button',{name:'複製書籤程式碼',exact:true}).count(),0);
      await account.fill(ACCOUNT);await f.owner.locator('main[data-login-step="2"]').waitFor();
      assert.equal(await account.isVisible(),false,'Entering a TZ account restores the real bookmark setup gate');
      assert.equal(await f.owner.getByRole('button',{name:'複製書籤程式碼',exact:true}).count(),1);
      assert.equal(f.state.pairPosts,0);
    }finally{await f.clean();}
    results.push('other mobile accounts retain password entry; TZ accounts return to the bookmark gate');
  }
  await success('/login?mobile=1');results.push('mobile shared login: synchronous reservation → one automatic TZ launch → verified automatic return');
  await success('/login/mobile');results.push('dedicated mobile entry: same one-click automatic launch under React StrictMode');
  {
    const f=await fixture({blocked:true});
    try{await f.open();await f.checkBookmark();await f.owner.locator('form button[type="submit"]').click();await f.owner.locator('[role="alert"]').waitFor();
      assert.equal(f.state.pairPosts,0,'Blocked popup must not create an unusable pairing');assert.equal(f.context.pages().length,1);assert.equal(f.state.tzPages,0);
      assert.deepEqual(await f.owner.evaluate(()=>window.__mobileAutoFixture.events.map(event=>event.kind)),['open']);
    }finally{await f.clean();}
    results.push('blocked popup: actionable error and zero pairing requests');
  }
  for(const invalidPair of [false,true]){
    const f=await fixture({holdPair:true,failPair:!invalidPair,invalidPair});
    try{await f.open();await f.checkBookmark();const pending=f.owner.waitForEvent('popup');await f.owner.locator('form button[type="submit"]').click();const popup=await pending;
      await bounded(f.state.pairSeen.promise,'Pair request missing');const closed=popup.waitForEvent('close');f.state.pairGate.resolve();await closed;await f.owner.locator('[role="alert"]').waitFor();
      assert.equal(f.state.tzPages,0);assert.equal(f.state.pairPosts,1);if(invalidPair)assert.equal(f.state.cancels,1,'Malformed successful pairing is revoked');
    }finally{await f.clean();}
    results.push(invalidPair?'invalid pairing response: close reserved window and revoke attempt':'pairing API failure: close reserved window and show failure');
  }
  {
    const f=await fixture({holdPair:true});
    try{
      await f.open();await f.checkBookmark();
      const [reserved]=await Promise.all([f.owner.waitForEvent('popup'),f.owner.locator('form button[type="submit"]').click()]);
      await bounded(f.state.pairSeen.promise,'Pair request missing');await reserved.close();f.state.pairGate.resolve();
      const fallback=f.owner.getByRole('button',{name:'開啟 TZ 並登入',exact:true});await fallback.waitFor();
      assert.equal(f.context.pages().length,1,'A user-closed reservation must not silently open another tab');
      assert.equal(f.state.tzPages,0);assert.equal(f.state.pairPosts,1);
      assert.equal(await f.owner.evaluate(()=>window.__mobileAutoFixture.events.filter(event=>event.kind==='open').length),1);
      const [popup]=await Promise.all([f.owner.waitForEvent('popup'),fallback.click()]);await popup.waitForURL(TZ+'/');
      assert.equal(f.context.pages().length,2);assert.equal(f.state.pairPosts,1,'Manual fallback reuses the valid pairing');
      const opens=await f.owner.evaluate(()=>window.__mobileAutoFixture.events.filter(event=>event.kind==='open'));
      assert.equal(opens.length,2);assert.equal(opens[1].url,TZ+'/');assert.equal(opens[1].active,true);
    }finally{await f.clean();}
    results.push('user closes reserved tab: no silent reopen; explicit manual fallback remains usable');
  }
  {
    const f=await fixture();
    try{await f.open();assert.equal(await f.owner.locator('form button[type="submit"]').isDisabled(),true);await f.checkBookmark();
      const stored=await f.owner.evaluate(key=>localStorage.getItem(key),SETUP_KEY);assert.ok(stored&&/^\d{4}-\d{2}-\d{2}\.\d+$/.test(stored),'Only bookmark version is stored');
      await f.owner.reload();await f.fillReadyAccount();
      assert.equal(f.state.pairPosts,0,'Remembered preparation is never authentication');
      await f.owner.getByRole('button',{name:'重新設定書籤',exact:true}).click();
      assert.equal(await f.owner.locator('form button[type="submit"]').isDisabled(),true);assert.equal(await f.owner.evaluate(key=>localStorage.getItem(key),SETUP_KEY),null);
      await f.owner.reload();await f.owner.locator('main[data-login-step="2"]').waitFor();
      assert.equal(await f.owner.locator('input[autocomplete="username"]').isVisible(),false);
      assert.equal(await f.owner.locator('form button[type="submit"]').isDisabled(),true);assert.equal(f.state.pairPosts,0);
    }finally{await f.clean();}
    results.push('bookmark version survives reload; reset clears it and requires setup again');
  }
  {
    const f=await fixture({desktop:true});
    try{await f.open();await f.owner.waitForFunction(()=>!document.querySelector('form button[type="submit"]').disabled);
      assert.equal(await f.owner.getByRole('button',{name:'重新設定書籤',exact:true}).count(),0);await f.owner.locator('form button[type="submit"]').click();
      await f.owner.getByRole('button',{name:'開啟 TZ 並登入',exact:true}).waitFor();assert.equal(f.context.pages().length,1);assert.equal(f.state.pairPosts,1);assert.deepEqual(f.state.pairQueries,['']);
      assert.deepEqual(await f.owner.evaluate(()=>window.__mobileAutoFixture.events.map(event=>event.kind)),['pair']);
    }finally{await f.clean();}
    results.push('desktop retains its existing pairing and manual open step');
  }
  for(const result of results)console.log('PASS '+result);
  console.log(`Passed ${results.length} real-browser regression scenarios; all network traffic stayed inside offline fixtures.`);
}finally{await browser.close();}
