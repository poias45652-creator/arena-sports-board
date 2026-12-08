'use strict';
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const origin='https://arena-sports-board.onrender.com';
const entry=origin+'/login?portal=1';
const {createReturnChecks,background,resume,makeReachable}=require('./return-checks.cjs');
const recovery=createReturnChecks(origin);
async function until(fn,what,seconds=35){
  const deadline=Date.now()+seconds*1000;
  do {const value=await fn(); if(value)return value; await sleep(300);} while(Date.now()<deadline);
  throw Error('Timed out: '+what);
}
async function main(){
  const pages=await until(async()=>{
    const result=await fetch('http://127.0.0.1:9222/json/list'); const targets=await result.json();
    return targets.find(p=>p.type==='page' && p.url==='about:blank')??targets.find(p=>p.type==='page');
  },'native Chrome tab');
  const socket=new WebSocket(pages.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  const pending=new Map();
  let next=0;
  function cdp(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++next;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Chrome timeout: '+method));},15000);
      pending.set(id,msg=>{clearTimeout(timer);if(msg.error)reject(Error(msg.error.message));else resolve(msg.result);});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  socket.addEventListener('message',event=>{
    const msg=JSON.parse(event.data);
    if(msg.id && pending.has(msg.id)){
      const fulfill=pending.get(msg.id);pending.delete(msg.id);fulfill(msg);return;
    }
    if(msg.method==='Fetch.requestPaused'){
      const {request,requestId}=msg.params, url=new URL(request.url);
      const action=recovery.requestAction(request,requestId);
      if(action){void cdp(...action).catch(err=>console.error(err.message));return;}
      const allow=url.origin===origin && ['GET','HEAD'].includes(request.method);
      void cdp(allow?'Fetch.continueRequest':'Fetch.failRequest',allow?{requestId}:{requestId,errorReason:'BlockedByClient'})
        .catch(err=>console.error(err.message));
    }
  });
  async function evaluate(expression){
    const value=await cdp('Runtime.evaluate',{expression,returnByValue:true});
    if(value.exceptionDetails)throw Error(value.exceptionDetails.text);
    return value.result.value;
  }
  const state=`(()=>{
    const visible=Array.from(document.querySelectorAll('button')).filter(x=>x.getBoundingClientRect().width && x.getBoundingClientRect().height);
    const apple=visible.find(b=>b.innerText.includes('蘋果 iPhone'));
    const android=visible.find(b=>b.innerText.includes('安卓 Android'));
    const body=document.body?.innerText??'';
    return {android:android?.getAttribute('aria-pressed'),apple:apple?.getAttribute('aria-pressed'),
      chromeGuide:/Chrome/.test(body),safariGuide:/Safari/.test(body),width:innerWidth,path:location.pathname};
  })()`;
  async function waitMode(mode){
    return until(async()=>{const s=await evaluate(state);return (mode==='android'?
      s.android==='true'&&s.apple==='false'&&s.chromeGuide:s.android==='false'&&s.apple==='true'&&s.safariGuide)?s:false;
    },mode+' button selected and guide present');
  }
  async function tap(name){
    const point=await evaluate(`(()=>{const b=Array.from(document.querySelectorAll('button')).find(el=>el.getBoundingClientRect().width&&el.innerText.includes(${JSON.stringify(name)}));
      if(!b)return; b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    assert.ok(point,'visible '+name);
    await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  const summary=[];
  const pass=message=>{summary.push(message);console.log('PASS '+message);};
  try{
    const version=await cdp('Browser.getVersion');
    assert.match(version.userAgent,/Android /);assert.match(version.product,/Chrome\//);
    pass(version.product+' — '+version.userAgent);
    await cdp('Page.enable');await cdp('Runtime.enable');
    await cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
    await cdp('Page.navigate',{url:entry});
    let stateNow=await waitMode('android');
    assert.ok(stateNow.width<768,'portrait width < 768');pass('Portrait '+stateNow.width+' CSS pixels recognized Android');
    await tap('蘋果 iPhone'); await waitMode('apple');
    await tap('安卓 Android'); await waitMode('android');pass('Native touch switches iPhone → Android. Chrome guide selected.');
    execFileSync('adb',['shell','settings','put','system','user_rotation','1']);
    execFileSync('adb',['shell','wm','user-rotation','lock','1']);
    const wide=await until(async()=>{const n=await evaluate('innerWidth');return n>=768?n:0;},'landscape >=768 CSS pixels');
    await cdp('Page.navigate',{url:entry+'&layout=landscape'});
    await until(async()=>await evaluate("location.search.includes('layout=landscape')"),'landscape navigation');
    await waitMode('android');pass('Landscape '+wide+' CSS pixels still opens Android guide');
    await cdp('Page.navigate',{url:origin+'/platforms'});
    const back=await until(async()=>{const loc=await evaluate('location.href');return loc?.startsWith(origin+'/login')?new URL(loc).pathname:false;},'unsigned platform selection returns to login');
    pass('Unsigned /platforms returns to '+back+'; protected session was not forged.');
    await recovery.run({cdp,evaluate,until,pass,deviceBackground:background,deviceResume:resume,makeReachable});
    console.log('Scope: native Chrome on Android emulator; no external account, verification or provider session submitted.');
  }catch(error){
    const s=await evaluate(state).catch(()=>null);
    if(s)console.error('Latest public UI state',JSON.stringify({path:s.path,width:s.width,android:s.android,apple:s.apple}));
    throw error;
  }finally{
    if(process.env.GITHUB_STEP_SUMMARY){
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Android Chrome public entry\n\n'+summary.map(s=>'- '+s).join('\n')+'\n');
    }
    socket.close();
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
