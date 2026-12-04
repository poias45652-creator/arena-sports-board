const ENDPOINT='/api/tz-handoff';
const CHANNEL='xingzhun-tz-handoff';
const EXTENSION_VERSION='0.2.0';
const HEX=/^[a-f0-9]{64}$/;
const names=['helper-status','test-account','status-line','error-message','tz-handoff-auto-start','pair-panel','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const validName=value=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);
const equal=(a,b)=>a.trim().toLowerCase()===b.trim().toLowerCase();
const message=(value,fallback)=>typeof value==='string'&&value.length>0&&value.length<=240?value:fallback;

export function createTestLoginApp({document,window,fetcher=window.fetch.bind(window),now=()=>Date.now(),later=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window)}){
  const el=Object.fromEntries(names.map(name=>[name,document.getElementById(name)]));
  if(Object.values(el).some(value=>!value))throw Error('missing_ui');
  let phase='loading',username='',attempt=null,error='',disposed=false,suspended=false,generation=0;
  let helperState='checking',helperProgress='opening',probeId='',pollTimer,expiryTimer,startTimer,bridgeTimer,probeTimer,flow,interrupted=false;
  const handlers=[];
  const loginPath=()=>['/','/login'].includes(window.location.pathname);
  const render=()=>{
    if(disposed)return;
    el['test-account'].textContent=username||'正在讀取…';
    el['tz-handoff-auto-start'].disabled=suspended||!loginPath()||!username||helperState!=='ready'||phase!=='idle';
    el['tz-handoff-auto-start'].hidden=['waiting','completing','cancelling','success','logging-out'].includes(phase);
    el['helper-status'].textContent={checking:'正在偵測 Chrome 測試助手…',ready:'已偵測到測試助手 0.2.0',missing:'尚未偵測到助手，請安裝後重新整理。',old:'請移除舊測試助手，載入 0.2.0 後重新整理。',unavailable:'此頁只顯示測試結果，重新測試請回登入頁。'}[helperState];
    el['helper-status'].setAttribute('data-ready',helperState==='ready'?'true':'false');
    el['pair-panel'].hidden=!['waiting','completing','cancelling'].includes(phase);
    el['cancel-button'].disabled=phase!=='waiting';
    el['error-message'].textContent=error;el['error-message'].hidden=!error;
    el['success-panel'].hidden=!['success','logging-out'].includes(phase);
    el['logout-button'].disabled=phase!=='success';
    el['logout-button'].textContent=phase==='logging-out'?'正在登出測試…':'登出測試，重新測一次';
    const waiting={opening:'正在請助手開啟 TZ 官方登入頁…',waiting:'請在 TZ 完成本人驗證與登入；助手會帶你回到此頁。',submitting:'助手正在交接登入結果，請保留此分頁。',ready:'正在等待測試站核實 TZ 身分…'}[helperProgress];
    el['status-line'].textContent={
      loading:'正在讀取測試設定…',idle:helperState==='ready'?'按下方按鈕，助手會自動開啟 TZ。':'請完成左側安裝步驟並重新整理。',
      starting:'正在建立本次登入連線…',waiting,
      completing:'TZ 身分已核實，正在確認測試登入…',cancelling:'正在取消本次登入…',
      success:error?'登出結果尚未確認，請再試一次。':'測試登入已確認；正式網站的會員與權限沒有變更。',error:'測試尚未完成。',
      'logging-out':'正在確認測試帳號已登出…',
    }[phase];
  };
  const stop=()=>{
    for(const timer of [pollTimer,expiryTimer,startTimer,bridgeTimer])clear(timer);
    pollTimer=expiryTimer=startTimer=bridgeTimer=undefined;flow?.abort();flow=null;
  };
  const resetProbe=()=>{clear(probeTimer);probeTimer=undefined;probeId='';helperState='checking';};
  const requestId=()=>Array.from(window.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const post=(type,id,extra={})=>window.postMessage({channel:CHANNEL,version:2,source:'page',type,requestId:id,...extra},window.location.origin);
  function probe(){
    resetProbe();
    if(!loginPath()){helperState='unavailable';render();return;}
    try{
      probeId=requestId();
      probeTimer=later(()=>{if(disposed||suspended||!probeId)return;probeId='';helperState='missing';render();},3000);
      post('probe',probeId);
    }catch{clear(probeTimer);probeId='';helperState='missing';}
    render();
  }
  async function json(path,options={},signal,timeout=15000){
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)controller.abort();else signal?.addEventListener('abort',abort,{once:true});
    const timer=later(abort,timeout);
    let reader;
    try{
      const response=await fetcher(path,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(response.redirected)throw Error('redirect');
      if(response.status===204)return {response,data:null};
      if(Number(response.headers.get('content-length'))>8192)throw Error('oversize');
      if(!response.body)throw Error('empty');
      reader=response.body.getReader();let text='',size=0;const decoder=new TextDecoder();
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192)throw Error('oversize');text+=decoder.decode(value,{stream:true});}
      const data=JSON.parse(text+decoder.decode());
      return {response,data};
    }finally{
      clear(timer);signal?.removeEventListener('abort',abort);
      if(reader){try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}}
    }
  }
  async function revoke(id,keepalive=false){
    const {response}=await json(ENDPOINT,{method:'DELETE',headers:{'X-TZ-Login-Attempt':id},keepalive},undefined,10000);
    if(!response.ok&&![404,410].includes(response.status))throw Error('cancel_unconfirmed');
  }
  function stopHelper(current){
    if(current)try{post('cancel',current.requestId,{attemptId:current.attemptId});}catch{}
  }
  async function cancel(reason=''){
    if(!attempt||phase==='completing'||phase==='cancelling')return;
    const current=attempt,version=++generation;
    stop();attempt=null;phase='cancelling';error='';render();stopHelper(current);
    let failed=false;try{await revoke(current.attemptId);}catch{failed=true;}
    if(disposed||suspended||version!==generation)return;
    phase=failed?'error':'idle';error=failed?'未能確認取消結果，請重新整理此頁後再試。':reason;render();
  }
  function acceptSession(data){
    if(data?.signedIn!==true||data.testOnly!==true||data.productionAccess!==false||!validName(data.username)||!equal(data.username,username)
      ||typeof data.memberId!=='string'||!/^tz:[0-9]{1,16}$/.test(data.memberId))throw Error('session_unconfirmed');
    el['success-username'].textContent=data.username;
    el['success-member-id'].textContent=data.memberId;
  }
  async function poll(version){
    if(disposed||suspended||version!==generation||!attempt||phase!=='waiting')return;
    const current=attempt;
    if(current.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
    try{
      const {response,data}=await json(ENDPOINT,{headers:{'X-TZ-Login-Attempt':current.attemptId}},flow?.signal);
      if(disposed||suspended||version!==generation||attempt!==current)return;
      if(current.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
      if(!response.ok||data?.status==='failed')throw Error(message(data?.error,'TZ 尚未完成這次登入，請重新開始。'));
      if(data?.status==='pending'){pollTimer=later(()=>void poll(version),2000);return;}
      if(data?.status!=='ready')throw Error('無法確認 TZ 登入狀態，請重新開始。');
      phase='completing';clear(expiryTimer);clear(bridgeTimer);render();
      const completed=await json(ENDPOINT+'/complete',{method:'POST',headers:{'X-TZ-Login-Attempt':current.attemptId}},flow?.signal,25000);
      if(disposed||suspended||version!==generation||attempt!==current)return;
      if(!completed.response.ok||completed.data?.signedIn!==true)throw Error(message(completed.data?.error,'測試登入未完成，請重新開始。'));
      const verified=await json('/api/test-session',{},flow?.signal);
      if(disposed||suspended||version!==generation||attempt!==current)return;
      if(!verified.response.ok)throw Error('無法確認測試登入，請重新整理此頁。');
      acceptSession(verified.data);
      stop();attempt=null;phase='success';error='';render();
    }catch(cause){
      if(disposed||suspended||version!==generation)return;
      phase='waiting';
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)
        &&!['redirect','oversize','empty','session_unconfirmed'].includes(cause.message)?cause.message:'登入連線未完成，請重新開始。';
      await cancel(text);
    }
  }
  async function start(){
    if(disposed||suspended||!loginPath()||!username||helperState!=='ready'||phase!=='idle')return;
    const version=++generation,deadline=now()+40000;
    stop();flow=new AbortController();phase='starting';error='';helperProgress='opening';render();
    startTimer=later(()=>{
      if(disposed||suspended||version!==generation||phase!=='starting')return;
      ++generation;stop();phase='idle';error='建立登入連線逾時，請再按一次登入。';render();
    },40000);
    try{
      // Only a fresh server session may authorize this page. Bridge messages never do.
      const previous=await json('/api/test-session',{},flow.signal);
      if(disposed||suspended||version!==generation)return;
      if(!previous.response.ok)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      if(previous.data?.signedIn===true){acceptSession(previous.data);stop();phase='success';render();return;}
      if(previous.data?.signedIn!==false||previous.data.testOnly!==true||previous.data.productionAccess!==false)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      const {response,data}=await json(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username})},flow.signal,Math.min(25000,Math.max(1,deadline-now())));
      const id=typeof data?.attemptId==='string'&&HEX.test(data.attemptId)?data.attemptId:'';
      if(disposed||suspended||version!==generation){if(id)void revoke(id,true).catch(()=>{});return;}
      if(!response.ok)throw Error(message(data?.error,'無法建立測試登入，請稍後再試。'));
      if(!id||typeof data.pairSecret!=='string'||!HEX.test(data.pairSecret)||!Number.isSafeInteger(data.expiresAt)
        ||data.expiresAt<=now()||data.expiresAt>now()+180000){if(id)await revoke(id).catch(()=>{});throw Error('登入連線資料無效，請重新開始。');}
      if(now()>=deadline){await revoke(id).catch(()=>{});throw Error('建立登入連線逾時，請再按一次登入。');}
      const idForHelper=requestId();
      attempt={attemptId:id,expiresAt:data.expiresAt,username,requestId:idForHelper};
      phase='waiting';clear(startTimer);startTimer=undefined;render();
      expiryTimer=later(()=>void cancel('登入連線已逾時，請重新開始。'),attempt.expiresAt-now());
      bridgeTimer=later(()=>void cancel('助手尚未開啟 TZ，請重新整理後再試。'),8000);
      pollTimer=later(()=>void poll(version),2000);
      // Pair secret is sent only to the local bridge and never kept in DOM, URLs or storage.
      post('start',idForHelper,{pair:{origin:window.location.origin,attemptId:id,pairSecret:data.pairSecret,expiresAt:data.expiresAt,username}});
    }catch(cause){
      if(disposed||suspended||version!==generation)return;
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)
        &&!['redirect','oversize','empty','session_unconfirmed'].includes(cause.message)?cause.message:'無法連線測試服務，請稍後再試。';
      if(attempt){await cancel(text);return;}
      stop();phase='idle';error=text;render();
    }
  }
  function receive(event){
    if(disposed||suspended||event.source!==window||event.origin!==window.location.origin)return;
    const data=event.data;
    if(!data||typeof data!=='object'||Array.isArray(data)||data.channel!==CHANNEL||data.version!==2||data.source!=='extension'||typeof data.requestId!=='string')return;
    if(data.type==='ready'){
      if(!probeId||data.requestId!==probeId)return;
      clear(probeTimer);probeId='';
      helperState=data.extensionVersion===EXTENSION_VERSION&&Array.isArray(data.features)&&data.features.includes('auto_pair')?'ready':'old';
      render();return;
    }
    if(!attempt||phase!=='waiting'||data.requestId!==attempt.requestId)return;
    if(data.type==='error'){
      const errors={gesture_required:'登入啟動已逾時，請再按一次登入。',start_failed:'助手未能開啟 TZ，請重新開始。',helper_unavailable:'助手目前無法使用，請重新整理後再試。'};
      if(!Object.hasOwn(errors,data.code))return;
      void cancel(errors[data.code]);return;
    }
    if(data.attemptId!==attempt.attemptId)return;
    if(data.type==='started'){clear(bridgeTimer);bridgeTimer=undefined;helperProgress='waiting';render();return;}
    if(data.type!=='status'||!['waiting','submitting','ready','cancelled','expired','failed'].includes(data.status))return;
    clear(bridgeTimer);bridgeTimer=undefined;
    if(['cancelled','expired','failed'].includes(data.status)){
      void cancel({cancelled:'助手已取消登入，請重新開始。',expired:'登入連線已逾時，請重新開始。',failed:'助手未完成這次登入，請重新開始。'}[data.status]);return;
    }
    helperProgress=data.status;render();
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
      stop();el['success-username'].textContent='';el['success-member-id'].textContent='';
      attempt=null;phase='idle';error='';render();
      if(!loginPath())window.location.replace('/login');
    }catch{
      if(disposed||suspended||version!==generation)return;
      stop();phase='success';error='未能確認已登出，請再按一次「登出測試」。';render();
    }
  }
  async function init(){
    if(disposed||suspended)return;
    const version=++generation;stop();flow=new AbortController();phase='loading';error='';probe();render();
    try{
      const [config,session]=await Promise.all([json('/api/test-config',{},flow.signal),json('/api/test-session',{},flow.signal)]);
      if(disposed||suspended||version!==generation)return;
      if(!config.response.ok||config.data?.testOnly!==true||!validName(config.data.username))throw Error('config');
      username=config.data.username.trim();
      if(!session.response.ok)throw Error('session');
      if(session.data?.signedIn===true){acceptSession(session.data);phase='success';}
      else if(session.data?.signedIn===false&&session.data.testOnly===true&&session.data.productionAccess===false){phase='idle';if(!loginPath())window.location.replace('/login');}
      else throw Error('session');
      stop();render();
    }catch{
      if(disposed||suspended||version!==generation)return;
      stop();phase='error';error='測試設定暫時無法讀取，請重新整理此頁。';render();
    }
  }
  function interrupt(){
    if(disposed)return;
    const current=attempt;interrupted=!!current||phase==='starting';++generation;stop();resetProbe();attempt=null;suspended=true;render();
    stopHelper(current);if(current)void revoke(current.attemptId,true).catch(()=>{});
  }
  function listen(target,type,handler){target.addEventListener(type,handler);handlers.push(()=>target.removeEventListener(type,handler));}
  listen(el['tz-handoff-auto-start'],'click',()=>void start());
  listen(el['cancel-button'],'click',()=>void cancel());
  listen(el['logout-button'],'click',()=>void logout());
  listen(window,'message',receive);
  listen(window,'pagehide',interrupt);
  listen(window,'pageshow',event=>{if(event.persisted&&!disposed){suspended=false;void init().then(()=>{if(interrupted&&phase==='idle'){error='先前登入連線已中斷，請重新開始。';render();}interrupted=false;});}});
  render();
  return {init,start,cancel,logout,destroy(){interrupt();disposed=true;handlers.splice(0).forEach(remove=>remove());}};
}

if(typeof document!=='undefined'&&typeof window!=='undefined'){
  const app=createTestLoginApp({document,window});
  void app.init();
}
