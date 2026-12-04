const APP_ORIGIN='https://xingzhun-tz-handoff-test.onrender.com';
const TZ_ORIGIN='https://www.tz6868.com';
const TZ_LOGIN=TZ_ORIGIN+'/';
const ENDPOINT='/api/tz-handoff',MOBILE_START=ENDPOINT+'?mobile=1',RETURN_PATH='/bookmark?mobile=1';
const CHANNEL='xingzhun-tz-bookmark';
const HEX=/^[a-f0-9]{64}$/,NONCE=/^[a-f0-9]{32}$/;
const IDS=['bookmark-link','bookmark-hint','test-account','status-line','error-message','bookmark-start','pair-panel','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const validName=value=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);
const equal=(a,b)=>a.trim().toLowerCase()===b.trim().toLowerCase();
const validToken=value=>typeof value==='string'&&value.length<=3000&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
const safeMessage=(value,fallback)=>typeof value==='string'&&value.length>0&&value.length<=240?value:fallback;
const publicErrors={cancelled:'書籤已取消登入，請重新開始。',expired:'登入連線已逾時，請重新開始。',handshake_timeout:'書籤無法連回此頁，請回此頁重新開始。',account_mismatch:'TZ 登入帳號與本次測試帳號不符。',official_login_failed:'TZ 尚未完成登入，請重新開始。',observer_unavailable:'書籤無法準備登入，請回此頁重新開始。',invalid_response:'無法確認 TZ 登入回應，請重新開始。',page_closed:'TZ 頁面已離開本次登入，請重新開始。'};

export function createMobileBookmarkLoginApp({document,window,bookmarkletUrl,fetcher=window.fetch.bind(window),now=()=>Date.now(),monotonicNow=typeof window.performance?.now==='function'?window.performance.now.bind(window.performance):now,later=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window)}){
  const el=Object.fromEntries(IDS.map(id=>[id,document.getElementById(id)]));
  if(Object.values(el).some(value=>!value))throw Error('missing_ui');
  const validBookmark=typeof bookmarkletUrl==='string'&&bookmarkletUrl.startsWith('javascript:')&&bookmarkletUrl.length<=200000;
  const correctPage=()=>window===window.top&&window.location.origin===APP_ORIGIN&&window.location.pathname==='/bookmark'&&new URLSearchParams(window.location.search).get('mobile')==='1';
  let phase='loading',username='',error='',returnNotice='',current=null,generation=0,disposed=false,suspended=false,flow,interrupted=false;
  let pollTimer,expiryTimer,startTimer,handshakeTimer,windowTimer;
  const handlers=[];
  if(validBookmark)el['bookmark-link'].setAttribute('href',bookmarkletUrl);
  el['bookmark-link'].setAttribute('aria-disabled',validBookmark?'false':'true');
  el['bookmark-hint'].textContent=validBookmark?'請先把完整書籤內容貼到 Safari 書籤的「網址」欄；不要在此頁直接點擊。':'書籤暫時無法載入，請重新整理手機測試頁。';
  function render(){
    if(disposed)return;
    el['test-account'].textContent=username||'正在讀取…';
    el['bookmark-start'].disabled=suspended||!correctPage()||!validBookmark||!username||phase!=='idle';
    el['bookmark-start'].hidden=['starting','waiting','submitting','completing','cancelling','success','logging-out'].includes(phase);
    el['pair-panel'].hidden=!['starting','waiting','submitting','completing','cancelling'].includes(phase);
    el['cancel-button'].disabled=!['starting','waiting','submitting'].includes(phase);
    el['error-message'].textContent=error;el['error-message'].hidden=!error;
    el['success-panel'].hidden=!['success','logging-out'].includes(phase);
    el['logout-button'].disabled=phase!=='success';
    el['logout-button'].textContent=phase==='logging-out'?'正在登出測試…':'登出測試，重新測一次';
    const waiting=current?.stage==='armed'?'書籤已準備，請在 TZ 完成人機驗證與登入。':current?.stage==='verified'?'TZ 身分已核實，正在確認測試登入…':'請在剛開啟的 TZ 分頁，打開 Safari 書籤並點「星準登入」。';
    el['status-line'].textContent={loading:'正在讀取測試設定…',idle:'先把書籤存好，再按下方按鈕開啟 TZ。',starting:'正在建立本次登入連線…',waiting,submitting:'已收到本次登入結果，正在由測試站核實 TZ 身分…',completing:'正在確認測試登入…',cancelling:'正在取消本次登入…',success:error?'登出結果尚未確認，請再試一次。':returnNotice||'測試登入已確認；正式網站的會員與權限沒有變更。','logging-out':'正在確認測試帳號已登出…',error:'測試尚未完成，請重新整理手機測試頁。'}[phase];
  }
  function stop(){
    for(const timer of [pollTimer,expiryTimer,startTimer,handshakeTimer,windowTimer])clear(timer);
    pollTimer=expiryTimer=startTimer=handshakeTimer=windowTimer=undefined;flow?.abort();flow=null;
  }
  const nonce=()=>Array.from(window.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const live=(job,version=job.version)=>!disposed&&!suspended&&current===job&&generation===version;
  function post(job,type,extra={}){
    job.popup.postMessage({channel:CHANNEL,version:1,source:'owner',type,clientNonce:job.clientNonce,ownerNonce:job.ownerNonce,...extra},TZ_ORIGIN);
  }
  function closeBlank(job){if(job&&!job.navigated)try{job.popup.close();}catch{}}
  function stopBookmark(job){
    if(job?.clientNonce)try{post(job,'cancel',{attemptId:job.stage==='challenge'?null:job.attemptId||null});}catch{}
    closeBlank(job);if(job)job.pairSecret=undefined;
  }
  async function json(path,options={},signal,timeout=15000){
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)controller.abort();else signal?.addEventListener('abort',abort,{once:true});
    const timer=later(abort,timeout);let reader;
    try{
      const response=await fetcher(path,{credentials:'same-origin',...options,cache:'no-store',redirect:'error',signal:controller.signal});
      if(response.redirected)throw Error('redirect');
      if(response.status===204)return {response,data:null};
      if(Number(response.headers.get('content-length'))>8192||!response.body)throw Error('invalid_response');
      reader=response.body.getReader();let text='',size=0;const decoder=new TextDecoder();
      for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>8192)throw Error('invalid_response');text+=decoder.decode(chunk.value,{stream:true});}
      return {response,data:JSON.parse(text+decoder.decode())};
    }finally{
      clear(timer);signal?.removeEventListener('abort',abort);
      if(reader){try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}}
    }
  }
  async function revoke(id,keepalive=false){
    const {response}=await json(ENDPOINT,{method:'DELETE',headers:{'X-TZ-Login-Attempt':id},keepalive},undefined,10000);
    if(!response.ok&&![404,410].includes(response.status))throw Error('cancel_unconfirmed');
  }
  async function cancel(reason=''){
    if(!current||phase==='completing'||phase==='cancelling')return;
    const job=current,version=++generation,id=job.attemptId;
    current=null;stop();phase='cancelling';error='';render();stopBookmark(job);
    let failed=false;if(id)try{await revoke(id);}catch{failed=true;}
    if(disposed||suspended||version!==generation)return;
    phase=failed?'error':'idle';error=failed?'未能確認取消結果，請重新整理此頁後再試。':reason;render();
  }
  function probePopup(job){
    // Safari may drop the child's opener while this page still retains the
    // exact window it opened. Advertise only to that window; the existing
    // source/origin + two-nonce handshake still gates all login context.
    if(!job||!live(job)||!job.navigated||job.stage!=='hello'||job.expiresAt<=now())return;
    try{job.popup.postMessage({channel:CHANNEL,version:1,source:'owner',type:'probe',ownerNonce:job.ownerNonce},TZ_ORIGIN);}catch{}
  }
  function watchPopup(job){
    if(!live(job)||job.tokenAccepted)return;
    let closed=true;try{closed=job.popup.closed;}catch{}
    if(closed){void cancel('TZ 分頁已關閉或連線已中斷，請回此頁重新開始。');return;}
    probePopup(job);
    windowTimer=later(()=>watchPopup(job),1000);
  }
  function acceptSession(data){
    if(data?.signedIn!==true||data.testOnly!==true||data.productionAccess!==false||!validName(data.username)||!equal(data.username,username)||typeof data.memberId!=='string'||!/^tz:[0-9]{1,16}$/.test(data.memberId))throw Error('session_unconfirmed');
    el['success-username'].textContent=data.username;el['success-member-id'].textContent=data.memberId;
  }
  function returnVerifiedPopup(job){
    // TZ may already have navigated and destroyed the bookmark runtime. The
    // owner retains its own WindowProxy; cross-origin Location.replace is allowed.
    try{
      if(!job.popup.closed){job.popup.location.replace(APP_ORIGIN+RETURN_PATH);return;}
    }catch{}
    // If opener was cleared, postMessage can survive while parent navigation
    // is denied. The already-bound runtime may navigate its own tab, but only
    // after complete + GET session have confirmed the login above.
    try{post(job,'result',{attemptId:job.attemptId,status:'signed_in'});}catch{}
    returnNotice='測試登入已完成；若 TZ 沒有自動返回，請手動切回 Safari 原本的星準手機測試分頁。';render();
  }
  async function poll(job){
    if(!live(job)||!['waiting','submitting'].includes(phase))return;
    if(job.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
    try{
      const {response,data}=await json(ENDPOINT,{headers:{'X-TZ-Login-Attempt':job.attemptId}},flow?.signal);
      if(!live(job))return;
      if(job.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
      if(!response.ok||data?.status==='failed')throw Error(safeMessage(data?.error,'TZ 尚未完成這次登入，請重新開始。'));
      if(data?.status==='pending'){pollTimer=later(()=>void poll(job),2000);return;}
      if(data?.status!=='ready')throw Error('無法確認 TZ 登入狀態，請重新開始。');
      phase='completing';clear(expiryTimer);clear(handshakeTimer);clear(windowTimer);render();
      const result=await json(ENDPOINT+'/complete',{method:'POST',headers:{'X-TZ-Login-Attempt':job.attemptId}},flow?.signal,25000);
      if(!live(job))return;
      if(!result.response.ok||result.data?.signedIn!==true)throw Error(safeMessage(result.data?.error,'測試登入未完成，請重新開始。'));
      const verified=await json('/api/test-session',{},flow?.signal);
      if(!live(job))return;
      if(!verified.response.ok)throw Error('session_unconfirmed');
      acceptSession(verified.data);stop();job.pairSecret=undefined;current=null;phase='success';error='';render();
      // Return only after complete + GET session. Navigation failure cannot
      // revoke a verified session or trigger another window/attempt.
      returnVerifiedPopup(job);
    }catch(cause){
      if(!live(job))return;
      phase='waiting';
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)&&!['redirect','invalid_response','session_unconfirmed'].includes(cause.message)?cause.message:'登入核實未完成，請回此頁重新開始。';
      await cancel(text);
    }
  }
  async function submitToken(job,token){
    let body;
    try{
      if(!live(job)||job.expiresAt<=now()||!HEX.test(job.pairSecret||''))return;
      body=JSON.stringify({attemptId:job.attemptId,pairSecret:job.pairSecret,token});job.pairSecret=undefined;
      const submitted=await json(ENDPOINT+'/submit',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body},flow?.signal,25000);
      if(!live(job)||phase==='completing')return;
      if(!submitted.response.ok||submitted.data?.status!=='ready')throw Error('submission_failed');
      job.stage='verified';phase='waiting';render();
      try{post(job,'result',{attemptId:job.attemptId,status:'ready'});}catch{}
    }catch{
      if(!live(job)||phase==='completing')return;
      try{post(job,'result',{attemptId:job.attemptId,status:'failed'});}catch{}
      await cancel('TZ 身分核實未完成，請回此頁重新開始。');
    }finally{token=undefined;body=undefined;job.pairSecret=undefined;}
  }
  function schema(data){
    if(!data||typeof data!=='object'||Array.isArray(data)||data.channel!==CHANNEL||data.version!==1||data.source!=='bookmark'||typeof data.clientNonce!=='string'||!NONCE.test(data.clientNonce))return false;
    const fields={hello:[],ready:['ownerNonce'],armed:['ownerNonce','attemptId'],login:['ownerNonce','attemptId','token'],error:['ownerNonce','attemptId','code']};
    if(typeof data.type!=='string'||!Object.hasOwn(fields,data.type))return false;
    const extra=fields[data.type];
    return Object.keys(data).sort().join(',')===['channel','version','source','type','clientNonce',...extra].sort().join(',');
  }
  function receive(event){
    const job=current;
    if(disposed||suspended||!correctPage()||event.origin!==TZ_ORIGIN||!schema(event.data))return;
    const data=event.data;
    if(data.type==='hello'){
      // A stale/wrong TZ tab may ask for a connection, but never receives public
      // attempt context or credentials. Explicit rejection avoids a silent wait.
      const code=!job||!live(job)||!job.attemptId?'no_active_attempt':event.source!==job.popup?'wrong_tab':job.expiresAt<=now()?'expired':!['waiting','submitting'].includes(phase)||job.stage!=='hello'?'already_connected':'';
      if(code){
        try{event.source?.postMessage({channel:CHANNEL,version:1,source:'owner',type:'unavailable',clientNonce:data.clientNonce,ownerNonce:nonce(),code},TZ_ORIGIN);}catch{}
        return;
      }
      job.clientNonce=data.clientNonce;job.stage='challenge';
      // The human has the full pair lifetime to open TZ and click the bookmark.
      // Only the automatic handshake has a 45-second response deadline.
      handshakeTimer=later(()=>void cancel('書籤連線未回應，請從星準重新開啟 TZ。'),Math.min(45000,Math.max(0,job.expiresAt-now())));
      try{post(job,'challenge');}catch{void cancel('書籤無法連回此頁，請回此頁重新開始。');}
      return;
    }
    if(!job||!live(job)||!['waiting','submitting'].includes(phase)||!job.attemptId||event.source!==job.popup||job.expiresAt<=now())return;
    if(data.clientNonce!==job.clientNonce||data.ownerNonce!==job.ownerNonce)return;
    if(data.type==='ready'){
      if(job.stage!=='challenge')return;
      job.stage='awaiting-armed';
      try{post(job,'start',{publicContext:{attemptId:job.attemptId,username,expiresAt:job.expiresAt}});}catch{void cancel('書籤無法啟動，請回此頁重新開始。');}
      return;
    }
    if(data.type==='error'){
      if(job.tokenAccepted||!Object.hasOwn(publicErrors,data.code))return;
      if(data.attemptId!==job.attemptId&&!(data.attemptId===null&&job.stage==='challenge'))return;
      void cancel(publicErrors[data.code]);return;
    }
    if(data.attemptId!==job.attemptId)return;
    if(data.type==='armed'){
      if(job.stage!=='awaiting-armed')return;
      job.stage='armed';clear(handshakeTimer);handshakeTimer=undefined;render();return;
    }
    if(data.type!=='login'||job.stage!=='armed'||job.tokenAccepted)return;
    if(!validToken(data.token)){void cancel('書籤傳回的登入資料無效，請重新開始。');return;}
    job.tokenAccepted=true;job.stage='submitting';phase='submitting';clear(windowTimer);clear(handshakeTimer);render();
    // Retain no token on the job or message object; submit exactly once.
    let token=data.token;data.token=undefined;void submitToken(job,token);token=undefined;
  }
  async function start(){
    if(disposed||suspended||!correctPage()||!validBookmark||!username||phase!=='idle')return;
    let popup;
    try{popup=window.open('about:blank','_blank');}catch{}
    if(!popup||popup.closed){error='Safari 未開啟 TZ 分頁，請用 Safari 開啟測試頁並允許彈出式視窗後重試。';render();return;}
    const version=++generation,deadline=monotonicNow()+40000;
    stop();flow=new AbortController();
    const job={popup,version,navigated:false,attemptId:'',pairSecret:undefined,expiresAt:0,clientNonce:'',ownerNonce:'',stage:'creating',tokenAccepted:false};
    current=job;phase='starting';error='';returnNotice='';render();watchPopup(job);
    startTimer=later(()=>{if(live(job)&&phase==='starting')void cancel('建立登入連線逾時，請重新開始。');},40000);
    try{
      job.ownerNonce=nonce();
      const previous=await json('/api/test-session',{},flow.signal);
      if(!live(job))return;
      if(!previous.response.ok)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      if(previous.data?.signedIn===true){acceptSession(previous.data);stop();closeBlank(job);current=null;phase='success';render();return;}
      if(previous.data?.signedIn!==false||previous.data.testOnly!==true||previous.data.productionAccess!==false)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      const requestStarted=monotonicNow();
      const {response,data}=await json(MOBILE_START,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username})},flow.signal,Math.min(25000,Math.max(1,deadline-requestStarted)));
      const elapsed=monotonicNow()-requestStarted;
      const id=typeof data?.attemptId==='string'&&HEX.test(data.attemptId)?data.attemptId:'';
      if(!live(job)){if(id)void revoke(id,true).catch(()=>{});return;}
      if(!response.ok)throw Error(safeMessage(data?.error,'無法建立測試登入，請稍後再試。'));
      if(id)job.attemptId=id;
      if(!id||typeof data.pairSecret!=='string'||!HEX.test(data.pairSecret)||!Number.isSafeInteger(data.serverNow)||data.serverNow<=0||!Number.isSafeInteger(data.expiresAt))throw Error('登入連線資料無效，請重新開始。');
      // Server expiry remains authoritative. Convert only the bounded remaining
      // lifetime to this phone's clock; debit the entire POST round trip so a
      // delayed response cannot extend the server's original three-minute pair.
      const remaining=data.expiresAt-data.serverNow,receivedAt=now();
      if(remaining<=0||remaining>180000||!Number.isFinite(elapsed)||elapsed<0)throw Error('登入連線資料無效，請重新開始。');
      const lifetime=Math.floor(remaining-elapsed),localExpiry=receivedAt+lifetime;
      if(lifetime<=0)throw Error('登入連線已逾時，請重新開始。');
      if(!Number.isSafeInteger(receivedAt)||!Number.isSafeInteger(localExpiry)||localExpiry<=receivedAt||localExpiry>receivedAt+180000)throw Error('登入連線資料無效，請重新開始。');
      job.pairSecret=data.pairSecret;data.pairSecret=undefined;job.expiresAt=localExpiry;
      if(monotonicNow()>=deadline)throw Error('建立登入連線逾時，請重新開始。');
      clear(startTimer);startTimer=undefined;job.stage='hello';phase='waiting';render();
      expiryTimer=later(()=>void cancel('登入連線已逾時，請重新開始。'),job.expiresAt-now());
      pollTimer=later(()=>void poll(job),2000);
      // Keep the opener. No nonce, pair secret or token is placed in this URL.
      popup.location.href=TZ_LOGIN;job.navigated=true;
    }catch(cause){
      if(!live(job))return;
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)&&!['redirect','invalid_response','session_unconfirmed'].includes(cause.message)?cause.message:'無法建立書籤登入，請回此頁重新開始。';
      await cancel(text);
    }
  }
  async function logout(){
    if(disposed||suspended||phase!=='success')return;
    const version=++generation;stop();flow=new AbortController();phase='logging-out';error='';render();
    try{
      const ended=await json('/api/test-session',{method:'DELETE'},flow.signal);
      if(disposed||suspended||version!==generation)return;
      if(!ended.response.ok)throw Error('logout');
      const checked=await json('/api/test-session',{},flow.signal);
      if(disposed||suspended||version!==generation)return;
      if(!checked.response.ok||checked.data?.signedIn!==false||checked.data.testOnly!==true||checked.data.productionAccess!==false)throw Error('logout');
      stop();el['success-username'].textContent='';el['success-member-id'].textContent='';returnNotice='';phase='idle';render();
    }catch{
      if(disposed||suspended||version!==generation)return;
      stop();phase='success';error='未能確認已登出，請再按一次「登出測試」。';render();
    }
  }
  async function init(){
    if(disposed||suspended)return;
    const version=++generation;stop();flow=new AbortController();phase='loading';error='';returnNotice='';render();
    try{
      if(!correctPage()||!validBookmark)throw Error('configuration');
      const [config,session]=await Promise.all([json('/api/test-config',{},flow.signal),json('/api/test-session',{},flow.signal)]);
      if(disposed||suspended||version!==generation)return;
      if(!config.response.ok||config.data?.testOnly!==true||!validName(config.data.username)||!session.response.ok)throw Error('configuration');
      username=config.data.username.trim();
      if(session.data?.signedIn===true){acceptSession(session.data);phase='success';}
      else if(session.data?.signedIn===false&&session.data.testOnly===true&&session.data.productionAccess===false)phase='idle';
      else throw Error('configuration');
      stop();render();
    }catch{
      if(disposed||suspended||version!==generation)return;
      stop();phase='error';error='測試設定暫時無法讀取，請重新整理手機測試頁。';render();
    }
  }
  function interrupt(){
    if(disposed)return;
    const job=current;interrupted=!!job;++generation;current=null;stop();suspended=true;render();
    stopBookmark(job);if(job?.attemptId)void revoke(job.attemptId,true).catch(()=>{});
  }
  function listen(target,type,handler){target.addEventListener(type,handler);handlers.push(()=>target.removeEventListener(type,handler));}
  listen(el['bookmark-link'],'click',event=>{event.preventDefault();el['bookmark-hint'].textContent='請先在 Safari 儲存並編輯書籤，再到 TZ 頁面點「星準登入」書籤。';});
  listen(el['bookmark-start'],'click',()=>void start());
  listen(el['cancel-button'],'click',()=>void cancel());
  listen(el['logout-button'],'click',()=>void logout());
  listen(window,'message',receive);
  listen(window,'focus',()=>probePopup(current));
  listen(window,'pagehide',interrupt);
  listen(window,'pageshow',event=>{if(event.persisted&&!disposed){suspended=false;void init().then(()=>{if(interrupted&&phase==='idle'){error='先前登入連線已中斷，請重新開始。';render();}interrupted=false;});}});
  render();
  return {init,start,cancel,logout,destroy(){interrupt();disposed=true;handlers.splice(0).forEach(remove=>remove());}};
}

if(typeof document!=='undefined'&&typeof window!=='undefined'){
  import('/mobile-bookmarklet-data.js').then(({BOOKMARKLET_URL})=>{
    const app=createMobileBookmarkLoginApp({document,window,bookmarkletUrl:BOOKMARKLET_URL});void app.init();
  }).catch(()=>{
    document.getElementById('bookmark-hint').textContent='書籤載入失敗，請重新整理手機測試頁。';
    document.getElementById('status-line').textContent='測試尚未開始。';
  });
}
