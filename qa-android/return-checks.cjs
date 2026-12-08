'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const {execFileSync} = require('node:child_process');

function createReturnChecks(origin) {
  let injecting = false;
  let settingsCalls = 0;
  let fixtureOrigin = '';

  function requestAction(request, requestId) {
    const url = new URL(request.url);
    if (injecting && url.origin === origin && request.method === 'GET' && url.pathname === '/api/session') {
      settingsCalls++;
      if (settingsCalls === 1) {
        return ['Fetch.fulfillRequest', {requestId, responseCode:503,
          responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Cache-Control',value:'no-store'}],
          body:Buffer.from('{"error":"temporary QA network failure"}').toString('base64')}];
      }
    }
    if (fixtureOrigin) {
      return url.origin === fixtureOrigin && ['GET','HEAD'].includes(request.method)
        ? ['Fetch.continueRequest',{requestId}] : ['Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}];
    }
    return null;
  }

  async function run({cdp, evaluate, until, pass, deviceBackground, deviceResume, makeReachable}) {
    await cdp('Page.navigate',{url:'about:blank'});
    await until(()=>evaluate("location.href==='about:blank'"),'blank tab before network fault');
    injecting = true;
    let pageEpoch;
    try {
      await cdp('Page.navigate',{url:origin+'/login?portal=1&qa=network-recovery'});
      await until(async()=>{
        if(settingsCalls!==1)return false;
        if(!await evaluate("location.search.includes('qa=network-recovery')"))return false;
        pageEpoch=await evaluate('performance.timeOrigin');
        return true;
      },'initial public settings request received the QA 503');
      await until(async()=>settingsCalls>=2 && await evaluate("!!document.querySelector('[data-mobile-handoff=true]') && document.body.innerText.includes('設定登入書籤')"),
        'public settings recovered automatically after one 503',45);
      assert.equal(await evaluate('performance.timeOrigin'),pageEpoch,'settings recovered without a document reload');
      pass('Public first-party Android login recovered from a local 503 on the next genuine public settings GET without refreshing the page.');
    } finally {
      injecting=false;
    }

    // This server is loopback-only and receives no production cookie. Only public HTML/immutable resources are read upstream.
    let authorized = false, probes = 0, landings = 0, badLanding = false;
    const fixture = http.createServer(async(req,res)=>{
      try {
        const path=new URL(req.url,'http://localhost').pathname;
        res.setHeader('Cache-Control','private, no-store');
        if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405);res.end();return;}
        if(path==='/platforms'){
          if(req.method==='HEAD')probes++;
          else {landings++;if(!authorized)badLanding=true;}
          if(!authorized){res.writeHead(303,{Location:'/login?portal=1'});res.end();return;}
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
          res.end('<!doctype html><title>QA ONLY</title><h1>Isolated authorized selector</h1>');return;
        }
        if(path==='/api/session'){
          res.writeHead(200,{'Content-Type':'application/json'});
          res.end(JSON.stringify({signedIn:false,turnstileRequired:false,turnstileSiteKey:'',tzHandoffLoginEnabled:true,tzBrowserLoginEnabled:false}));
          return;
        }
        if(path==='/favicon.ico' || path.startsWith('/brand/')){res.writeHead(204);res.end();return;}
        const isAsset=/^\/_next\/static\/[a-zA-Z0-9_][a-zA-Z0-9_.%/()-]*$/.test(path) && !path.includes('..');
        if(path!=='/login'&&!isAsset){res.writeHead(404);res.end();return;}
        const publicUrl=path==='/login'?new URL('/login?portal=1',origin):new URL(path,origin);
        const upstream=await fetch(publicUrl,{method:req.method,redirect:'error',signal:AbortSignal.timeout(20000)});
        res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('Content-Type')||'application/octet-stream'});
        res.end(req.method==='HEAD'?undefined:Buffer.from(await upstream.arrayBuffer()));
      } catch (error) {
        console.error('Isolated QA service could not load a public resource:',error.message);
        if(!res.headersSent)res.writeHead(502);
        res.end();
      }
    });
    let stopForward;
    try {
      await new Promise((resolve,reject)=>{fixture.once('error',reject);fixture.listen(0,'127.0.0.1',resolve);});
      const port=fixture.address().port;
      stopForward=makeReachable(port);
      fixtureOrigin='http://127.0.0.1:'+port;
      await cdp('Page.navigate',{url:fixtureOrigin+'/login?portal=1'});
      await until(()=>evaluate("location.origin==="+JSON.stringify(fixtureOrigin)+" && !!document.querySelector('[data-mobile-handoff=true]')"),
        'production login UI running on the isolated local fixture',45);
      const originalDocument=await evaluate('performance.timeOrigin');

      async function switchAway() {
        deviceBackground();
        await until(()=>evaluate("document.visibilityState==='hidden'"),'original Android Chrome tab entered the background',12);
      }
      async function returnToChrome() {
        deviceResume();
        await until(()=>evaluate("document.visibilityState==='visible'"),'original Android Chrome tab returned to the foreground',15);
      }

      await switchAway();
      await returnToChrome();
      await until(()=>probes>0,'anonymous first-party selector HEAD');
      assert.equal(await evaluate('location.pathname'),'/login');
      assert.equal(await evaluate('performance.timeOrigin'),originalDocument);
      assert.equal(landings,0);
      pass('On the isolated copy of the production UI, Android Chrome resumed, checked an unauthorized 303 and stayed on login.');

      const anonymousProbes=probes;
      await switchAway();
      authorized=true;
      await returnToChrome();
      await until(async()=>probes>anonymousProbes && landings===1 && await evaluate("document.querySelector('h1')?.innerText==='Isolated authorized selector'"),
        'simulated authorized local HEAD led to the visible selector');
      assert.equal(await evaluate('location.origin'),fixtureOrigin);
      assert.equal(await evaluate('location.pathname'),'/platforms');
      assert.equal(badLanding,false,'an anonymous selector must not be opened by the resume logic');
      pass('On Android foreground return, an isolated simulated authorized session opened /platforms once. No production user or TZ login was used.');
    } finally {
      fixtureOrigin='';
      if(stopForward)stopForward();
      fixture.closeAllConnections();
      await new Promise(resolve=>fixture.close(resolve));
    }
  }
  return {requestAction,run};
}
function background(){ execFileSync('adb',['shell','input','keyevent','KEYCODE_HOME']); }
function resume(){ execFileSync('adb',['shell','am','start','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n','com.android.chrome/com.google.android.apps.chrome.Main']); }
function makeReachable(port) {
  execFileSync('adb',['reverse','tcp:'+port,'tcp:'+port]);
  return ()=>execFileSync('adb',['reverse','--remove','tcp:'+port]);
}
module.exports={createReturnChecks,background,resume,makeReachable};
