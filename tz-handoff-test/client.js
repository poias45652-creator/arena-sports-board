const ENDPOINT='/api/tz-handoff';
const HEX=/^[a-f0-9]{64}$/;
const names=['installed','test-account','status-line','error-message','start-button','pair-panel','copy-button','official-link','cancel-button','success-panel','success-username','success-member-id','logout-button'];
const validName=value=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);
const equal=(a,b)=>a.trim().toLowerCase()===b.trim().toLowerCase();
const message=(value,fallback)=>typeof value==='string'&&value.length>0&&value.length<=240?value:fallback;

export function createTestLoginApp({document,window,fetcher=window.fetch.bind(window),now=()=>Date.now(),later=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window)}){
  const el=Object.fromEntries(names.map(name=>[name,document.getElementById(name)]));
  if(Object.values(el).some(value=>!value))throw Error('missing_ui');
  let phase='loading',username='',attempt=null,error='',copied=false,disposed=false,generation=0;
  let pollTimer,expiryTimer,flow,interrupted=false;
  const handlers=[];
  const busy=()=>['loading','starting','waiting','completing','cancelling','logging-out'].includes(phase);
  const render=()=>{
    if(disposed)return;
    el['test-account'].textContent=username||'正在讀取…';
    el['start-button'].disabled=!username||!el.installed.checked||phase!=='idle';
    el['start-button'].hidden=['waiting','completing','cancelling','success','logging-out'].includes(phase);
    el.installed.disabled=busy()&&phase!=='loading'||phase==='success';
    el['pair-panel'].hidden=!['waiting','completing','cancelling'].includes(phase);
    el['copy-button'].disabled=phase!=='waiting';
    el['copy-button'].textContent=copied?'配對資料已複製':'複製配對資料';
    el['cancel-button'].disabled=phase!=='waiting';
    el['official-link'].setAttribute('aria-disabled',phase!=='waiting'?'true':'false');
    el['error-message'].textContent=error;
    el['error-message'].hidden=!error;
    el['success-panel'].hidden=!['success','logging-out'].includes(phase);
    el['logout-button'].disabled=phase!=='success';
    el['logout-button'].textContent=phase==='logging-out'?'正在登出測試…':'登出測試，重新測一次';
    el['status-line'].textContent={
      loading:'正在讀取測試設定…',idle:el.installed.checked?'助手已安裝，可以開始配對。':'請先安裝測試助手，完成後勾選確認。',
      starting:'正在建立本次配對…',waiting:'等待你在 TZ 完成驗證與登入，請保留此分頁。',
      completing:'TZ 身分已核實，正在確認測試登入…',cancelling:'正在取消本次配對…',
      success:error?'登出結果尚未確認，請再試一次。':'測試登入已確認；正式網站的會員與權限沒有變更。',error:'測試尚未完成。',
      'logging-out':'正在確認測試帳號已登出…',
    }[phase];
  };
  const stop=()=>{clear(pollTimer);clear(expiryTimer);pollTimer=expiryTimer=undefined;flow?.abort();flow=null;};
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
  async function cancel(reason=''){
    if(!attempt||phase==='completing'||phase==='cancelling')return;
    const id=attempt.attemptId,version=++generation;
    stop();attempt=null;phase='cancelling';error='';render();
    let failed=false;try{await revoke(id);}catch{failed=true;}
    if(disposed||version!==generation)return;
    phase='idle';copied=false;error=failed?'未能確認取消結果，請重新整理此頁後再試。':reason;render();
  }
  function acceptSession(data){
    if(data?.signedIn!==true||data.testOnly!==true||data.productionAccess!==false||!validName(data.username)||!equal(data.username,username)
      ||typeof data.memberId!=='string'||!/^tz:[0-9]{1,16}$/.test(data.memberId))throw Error('session_unconfirmed');
    el['success-username'].textContent=data.username;
    el['success-member-id'].textContent=data.memberId;
  }
  async function poll(version){
    if(disposed||version!==generation||!attempt||phase!=='waiting')return;
    const current=attempt;
    try{
      const {response,data}=await json(ENDPOINT,{headers:{'X-TZ-Login-Attempt':current.attemptId}},flow?.signal);
      if(disposed||version!==generation||attempt!==current)return;
      if(!response.ok||data?.status==='failed')throw Error(message(data?.error,'TZ 尚未完成這次登入，請重新開始。'));
      if(data?.status==='pending'){pollTimer=later(()=>void poll(version),2000);return;}
      if(data?.status!=='ready')throw Error('無法確認 TZ 登入狀態，請重新開始。');
      phase='completing';clear(expiryTimer);render();
      const completed=await json(ENDPOINT+'/complete',{method:'POST',headers:{'X-TZ-Login-Attempt':current.attemptId}},flow?.signal,25000);
      if(disposed||version!==generation||attempt!==current)return;
      if(!completed.response.ok||completed.data?.signedIn!==true)throw Error(message(completed.data?.error,'測試登入未完成，請重新開始。'));
      const verified=await json('/api/test-session',{},flow?.signal);
      if(disposed||version!==generation||attempt!==current)return;
      if(!verified.response.ok)throw Error('無法確認測試登入，請重新整理此頁。');
      acceptSession(verified.data);
      stop();attempt=null;phase='success';error='';render();
    }catch(cause){
      if(disposed||version!==generation)return;
      phase='waiting';
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)
        &&!['redirect','oversize','empty','session_unconfirmed'].includes(cause.message)?cause.message:'登入連線未完成，請重新開始。';
      await cancel(text);
    }
  }
  async function start(){
    if(disposed||!username||!el.installed.checked||phase!=='idle')return;
    const version=++generation;stop();flow=new AbortController();phase='starting';error='';copied=false;render();
    try{
      // A different tab may have completed a test since this page initialized.
      // Require a fresh signed-out result; never silently log out an active test.
      const previous=await json('/api/test-session',{},flow.signal);
      if(disposed||version!==generation)return;
      if(!previous.response.ok)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      if(previous.data?.signedIn===true){acceptSession(previous.data);stop();phase='success';render();return;}
      if(previous.data?.signedIn!==false||previous.data.testOnly!==true||previous.data.productionAccess!==false)throw Error('無法確認測試登入狀態，請重新整理此頁。');
      const {response,data}=await json(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username})},flow.signal,25000);
      const id=typeof data?.attemptId==='string'&&HEX.test(data.attemptId)?data.attemptId:'';
      if(disposed||version!==generation){if(id)void revoke(id,true).catch(()=>{});return;}
      if(!response.ok)throw Error(message(data?.error,'無法建立測試配對，請稍後再試。'));
      if(!id||typeof data.pairSecret!=='string'||!HEX.test(data.pairSecret)||!Number.isSafeInteger(data.expiresAt)
        ||data.expiresAt<=now()||data.expiresAt>now()+180000){if(id)await revoke(id).catch(()=>{});throw Error('配對資料無效，請重新開始。');}
      attempt={attemptId:id,pairSecret:data.pairSecret,expiresAt:data.expiresAt,username};
      phase='waiting';render();
      expiryTimer=later(()=>void cancel('配對已逾時，請重新開始登入。'),attempt.expiresAt-now());
      pollTimer=later(()=>void poll(version),2000);
    }catch(cause){
      if(disposed||version!==generation)return;
      stop();attempt=null;phase='idle';
      error=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)
        &&!['redirect','oversize','empty','session_unconfirmed'].includes(cause.message)?cause.message:'無法連線測試服務，請稍後再試。';render();
    }
  }
  async function copyPairing(){
    if(disposed||phase!=='waiting'||!attempt||attempt.expiresAt<=now())return;
    const current=attempt,version=generation;
    try{
      if(window.location.protocol!=='https:'||!window.navigator.clipboard?.writeText)throw Error('clipboard');
      await window.navigator.clipboard.writeText(JSON.stringify({origin:window.location.origin,...current}));
      if(disposed||version!==generation||attempt!==current)return;
      copied=true;error='';render();
    }catch{
      if(disposed||version!==generation||attempt!==current)return;
      error='無法複製，請允許此網站使用剪貼簿後再試。';render();
    }
  }
  async function logout(){
    if(disposed||phase!=='success')return;
    const version=++generation;stop();flow=new AbortController();phase='logging-out';error='';render();
    try{
      const ended=await json('/api/test-session',{method:'DELETE'},flow.signal);
      if(disposed||version!==generation)return;
      if(!ended.response.ok)throw Error('logout');
      const checked=await json('/api/test-session',{},flow.signal);
      if(disposed||version!==generation)return;
      if(!checked.response.ok||checked.data?.signedIn!==false||checked.data.testOnly!==true||checked.data.productionAccess!==false)throw Error('logout');
      stop();el['success-username'].textContent='';el['success-member-id'].textContent='';
      attempt=null;copied=false;phase='idle';error='';render();
    }catch{
      if(disposed||version!==generation)return;
      stop();phase='success';error='未能確認已登出，請再按一次「登出測試」。';render();
    }
  }
  async function init(){
    const version=++generation;stop();flow=new AbortController();phase='loading';error='';render();
    try{
      const [config,session]=await Promise.all([json('/api/test-config',{},flow.signal),json('/api/test-session',{},flow.signal)]);
      if(disposed||version!==generation)return;
      if(!config.response.ok||config.data?.testOnly!==true||!validName(config.data.username))throw Error('config');
      username=config.data.username.trim();
      if(!session.response.ok)throw Error('session');
      if(session.data?.signedIn===true){acceptSession(session.data);phase='success';}
      else if(session.data?.signedIn===false&&session.data.testOnly===true&&session.data.productionAccess===false)phase='idle';
      else throw Error('session');
      stop();render();
    }catch{
      if(disposed||version!==generation)return;
      stop();phase='error';error='測試設定暫時無法讀取，請重新整理此頁。';render();
    }
  }
  function interrupt(){
    if(disposed)return;
    const current=attempt;interrupted=!!current||phase==='starting';++generation;stop();attempt=null;
    if(current)void revoke(current.attemptId,true).catch(()=>{});
  }
  function listen(target,type,handler){target.addEventListener(type,handler);handlers.push(()=>target.removeEventListener(type,handler));}
  listen(el.installed,'change',render);
  listen(el['start-button'],'click',()=>void start());
  listen(el['copy-button'],'click',()=>void copyPairing());
  listen(el['cancel-button'],'click',()=>void cancel());
  listen(el['logout-button'],'click',()=>void logout());
  listen(el['official-link'],'click',event=>{if(phase!=='waiting')event.preventDefault();});
  listen(window,'pagehide',interrupt);
  listen(window,'pageshow',event=>{if(event.persisted&&!disposed){void init().then(()=>{if(interrupted&&phase==='idle'){error='先前配對已中斷，請重新開始。';render();}interrupted=false;});}});
  render();
  return {init,start,cancel,copyPairing,logout,destroy(){interrupt();disposed=true;handlers.splice(0).forEach(remove=>remove());}};
}

if(typeof document!=='undefined'&&typeof window!=='undefined'){
  const app=createTestLoginApp({document,window});
  void app.init();
}
