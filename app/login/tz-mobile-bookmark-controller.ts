import type {LoginResult} from './tz-browser-login';
import type {TzHandoffSession} from './tz-handoff';

export const PRODUCTION_TZ_BOOKMARK_ORIGIN='https://arena-sports-board.onrender.com';
const TZ_ORIGIN='https://www.tz6868.com',TZ_LOGIN=TZ_ORIGIN+'/';
const ENDPOINT='/api/tz-handoff',CHANNEL='xingzhun-tz-bookmark';
const HEX=/^[a-f0-9]{64}$/,NONCE=/^[a-f0-9]{32}$/;
const validName=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);
const validToken=(value:unknown):value is string=>typeof value==='string'&&value.length<=3000&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
const errorText=(value:unknown,fallback:string)=>typeof value==='string'&&value.length>0&&value.length<=240?value:fallback;
const publicErrors:Record<string,string>={cancelled:'書籤已取消登入，請重新開始。',expired:'登入連線已逾時，請重新開始。',handshake_timeout:'書籤無法連回此頁，請重新開始登入。',account_mismatch:'TZ 登入帳號與本次帳號不符。',official_login_failed:'TZ 尚未完成登入，請重新開始。',observer_unavailable:'書籤無法準備登入，請重新開始登入。',invalid_response:'無法確認 TZ 登入回應，請重新開始。',page_closed:'TZ 頁面已離開本次登入，請重新開始。'};
export type BookmarkPhase='ready'|'waiting'|'submitting'|'completing'|'cancelling'|'done'|'error';
export type BookmarkState={phase:BookmarkPhase;message:string};
type Options={
  session:TzHandoffSession;window:Window;fetcher?:typeof fetch;now?:()=>number;
  later?:(callback:()=>void,delay:number)=>number;clear?:(timer:number|undefined)=>void;
  onState:(state:BookmarkState)=>void;onComplete:(result:LoginResult)=>Promise<void>;
  onCancel:()=>void;onError:(message:string)=>void;
};
type Job={popup:Window;clientNonce:string;ownerNonce:string;stage:'hello'|'challenge'|'awaiting-armed'|'armed'|'submitting'|'verified';tokenAccepted:boolean};

export function createTzMobileBookmarkController(options:Options){
  const {window:win,session,onState,onComplete,onCancel,onError}=options;
  // Native browser timers require their Window receiver in some environments.
  const later=options.later??win.setTimeout.bind(win),clear=options.clear??win.clearTimeout.bind(win);
  const fetcher=options.fetcher??win.fetch.bind(win),now=options.now??Date.now;
  const supported=win===win.top&&win.location.origin===PRODUCTION_TZ_BOOKMARK_ORIGIN;
  const validSession=HEX.test(session.attemptId)&&HEX.test(session.pairSecret)&&validName(session.username)&&Number.isSafeInteger(session.expiresAt)&&session.expiresAt>now()&&session.expiresAt<=now()+180000;
  let phase:BookmarkPhase='ready',job:Job|null=null,pairSecret:string|undefined=session.pairSecret;
  let stopped=false,disposed=false,settled=false,cancelledOnHide=false,generation=0;
  let pollTimer:number|undefined,expiryTimer:number|undefined,handshakeTimer:number|undefined,windowTimer:number|undefined;
  let cancelReturnWait:(()=>void)|undefined;
  const controller=new AbortController(),headers={'X-TZ-Login-Attempt':session.attemptId};
  const live=(version=generation)=>!disposed&&!stopped&&!settled&&version===generation;
  function update(next:BookmarkPhase,message:string){phase=next;if(!disposed)onState({phase,message});}
  function stop(){
    for(const timer of [pollTimer,expiryTimer,handshakeTimer,windowTimer])clear(timer);
    pollTimer=expiryTimer=handshakeTimer=windowTimer=undefined;controller.abort();pairSecret=undefined;
  }
  function post(target:Job,type:string,extra:Record<string,unknown>={}){
    target.popup.postMessage({channel:CHANNEL,version:1,source:'owner',type,clientNonce:target.clientNonce,ownerNonce:target.ownerNonce,...extra},TZ_ORIGIN);
  }
  function stopBookmark(target:Job|null){
    if(target?.clientNonce)try{post(target,'cancel',{attemptId:target.stage==='challenge'?null:session.attemptId});}catch{}
  }
  async function json(path:string,init:RequestInit={},signal?:AbortSignal,timeout=15000):Promise<{response:Response;data:any}>{
    const requestController=new AbortController(),abort=()=>requestController.abort();
    if(signal?.aborted)requestController.abort();else signal?.addEventListener('abort',abort,{once:true});
    const timer=later(abort,timeout);let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    try{
      const response=await fetcher(path,{credentials:'same-origin',...init,cache:'no-store',redirect:'error',signal:requestController.signal});
      if(response.redirected)throw Error('invalid_response');
      if(response.status===204)return {response,data:null};
      if(Number(response.headers.get('content-length'))>8192||!response.body)throw Error('invalid_response');
      reader=response.body.getReader();let text='',size=0;const decoder=new TextDecoder();
      for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>8192)throw Error('invalid_response');text+=decoder.decode(part.value,{stream:true});}
      return {response,data:JSON.parse(text+decoder.decode())};
    }finally{
      clear(timer);signal?.removeEventListener('abort',abort);
      if(reader){try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}}
    }
  }
  async function revoke(keepalive=false){
    if(!supported||!HEX.test(session.attemptId))return;
    const {response}=await json(ENDPOINT,{method:'DELETE',headers,keepalive},undefined,10000);
    if(!response.ok&&![404,410].includes(response.status))throw Error('cancel_unconfirmed');
  }
  async function cancel(message=''){
    if(stopped||settled||phase==='completing')return;
    stopped=true;const version=++generation,target=job;job=null;stop();update('cancelling','正在取消本次登入…');stopBookmark(target);
    let failed=false;try{await revoke();}catch{failed=true;}
    if(disposed||version!==generation)return;
    if(failed){update('error','未能確認取消結果，請重新整理後再試。');onError('未能確認取消結果，請重新整理後再試。');}
    else if(message){update('error',message);onError(message);}
    else onCancel();
  }
  function probePopup(target:Job|null,version=generation){
    if(!target||!live(version)||job!==target||target.stage!=='hello'||session.expiresAt<=now())return;
    try{target.popup.postMessage({channel:CHANNEL,version:1,source:'owner',type:'probe',ownerNonce:target.ownerNonce},TZ_ORIGIN);}catch{}
  }
  function onFocus(){probePopup(job);}
  function watchPopup(target:Job,version:number){
    if(!live(version)||job!==target||target.tokenAccepted)return;
    let closed=true;try{closed=target.popup.closed;}catch{}
    if(closed){void cancel('TZ 分頁已關閉或連線已中斷，請重新開始登入。');return;}
    probePopup(target,version);
    windowTimer=later(()=>watchPopup(target,version),1000);
  }
  function verifiedIdentity(data:any){
    return data?.signedIn===true&&data.testOnly===false&&data.source==='tz'&&validName(data.username)
      &&data.username.trim().toLowerCase()===session.username.trim().toLowerCase()
      &&typeof data.memberId==='string'&&/^tz:\d{1,16}$/.test(data.memberId);
  }
  function notifyReturn(target:Job):Promise<boolean>{
    // This acknowledgement confirms message receipt only. Authentication was
    // already confirmed by complete + session, before this listener exists.
    return new Promise(resolve=>{
      let finished=false,timer:number|undefined;
      const finish=(received:boolean)=>{
        if(finished)return;finished=true;clear(timer);win.removeEventListener('message',receiveReturn);
        if(cancelReturnWait===cancelWait)cancelReturnWait=undefined;resolve(received);
      };
      const cancelWait=()=>finish(false);
      const receiveReturn=(event:MessageEvent)=>{
        if(disposed||event.source!==target.popup||event.origin!==TZ_ORIGIN)return;
        const value=event.data;
        if(!value||typeof value!=='object'||Array.isArray(value)
          ||Object.keys(value).sort().join(',')!=='attemptId,channel,clientNonce,ownerNonce,source,type,version'
          ||value.channel!==CHANNEL||value.version!==1||value.source!=='bookmark'||value.type!=='returning'
          ||value.clientNonce!==target.clientNonce||value.ownerNonce!==target.ownerNonce||value.attemptId!==session.attemptId)return;
        finish(true);
      };
      cancelReturnWait=cancelWait;win.addEventListener('message',receiveReturn);
      timer=later(()=>finish(false),1000);
      try{post(target,'result',{attemptId:session.attemptId,status:'signed_in'});}catch{finish(false);}
    });
  }
  function replaceUnreturnedPopup(target:Job){
    try{if(target.popup.closed)return;}catch{return;}
    // A legacy bookmark can return itself without sending the new ACK. Do not
    // reload its platform page merely because that acknowledgement is absent.
    try{if(target.popup.location.origin===PRODUCTION_TZ_BOOKMARK_ORIGIN&&target.popup.location.pathname==='/platforms')return;}catch{}
    try{target.popup.location.replace(PRODUCTION_TZ_BOOKMARK_ORIGIN+'/platforms');}catch{}
  }
  async function completeOnce(version:number){
    if(!live(version)||phase==='completing'||!['waiting','submitting'].includes(phase))return;
    if(session.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
    // Claim completion before awaiting anything. Poll and submit can both
    // discover ready, but the owner cookie must be consumed exactly once.
    clear(pollTimer);pollTimer=undefined;clear(expiryTimer);clear(handshakeTimer);clear(windowTimer);
    update('completing','正在確認星準登入…');
    if(!live(version))return;
    try{
      const completed=await json(ENDPOINT+'/complete',{method:'POST',headers},controller.signal,25000);
      if(!live(version))return;
      if(!completed.response.ok||completed.data?.signedIn!==true||completed.data.source!=='tz')throw Error(errorText(completed.data?.error,'星準登入未完成，請重新嘗試。'));
      // This endpoint recognizes both sports sessions and baccarat-only portals.
      const verified=await json(ENDPOINT+'/session',{},controller.signal);
      if(!live(version))return;
      if(!verified.response.ok||!verifiedIdentity(verified.data))throw Error('無法確認星準會員身分，請重新登入。');
      const target=job;job=null;settled=true;stop();update('done','登入已確認，正在返回星準…');
      if(disposed)return;
      if(target){
        // Always tell the foreground bookmark to navigate itself. A cross-origin
        // owner replace can silently do nothing in a mobile browser.
        const received=await notifyReturn(target);
        if(disposed)return;
        if(!received)replaceUnreturnedPopup(target);
      }
      if(disposed)return;
      // Preserve complete's platforms/isAdmin/accessMode fields and existing routing.
      try{await onComplete(completed.data as LoginResult);}catch{if(!disposed)onError('登入已確認，請開啟星準平台頁繼續。');}
    }catch(cause){
      if(!live(version))return;
      phase='waiting';
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)&&cause.message!=='invalid_response'?cause.message:'登入核實未完成，請重新開始登入。';
      await cancel(text);
    }
  }
  async function poll(version:number){
    if(!live(version)||!['waiting','submitting'].includes(phase))return;
    if(session.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
    try{
      const {response,data}=await json(ENDPOINT,{headers},controller.signal);
      if(!live(version)||phase==='completing')return;
      if(session.expiresAt<=now()){await cancel('登入連線已逾時，請重新開始。');return;}
      if(!response.ok||data?.status==='failed')throw Error(errorText(data?.error,'TZ 尚未完成這次登入，請重新開始。'));
      if(data?.status==='pending'){pollTimer=later(()=>void poll(version),2000);return;}
      if(data?.status!=='ready')throw Error('無法確認 TZ 登入狀態，請重新開始。');
      await completeOnce(version);
    }catch(cause){
      if(!live(version)||phase==='completing')return;
      const text=cause instanceof Error&&!['AbortError','TimeoutError','TypeError','SyntaxError'].includes(cause.name)&&cause.message!=='invalid_response'?cause.message:'登入核實未完成，請重新開始登入。';
      await cancel(text);
    }
  }
  async function submitToken(target:Job,token:string|undefined,version:number){
    let body:string|undefined;
    try{
      if(!live(version)||job!==target||session.expiresAt<=now()||!HEX.test(pairSecret||''))return;
      body=JSON.stringify({attemptId:session.attemptId,pairSecret,token});pairSecret=undefined;
      const result=await json(ENDPOINT+'/submit',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body},controller.signal,25000);
      if(!live(version)||phase==='completing')return;
      if(!result.response.ok||result.data?.status!=='ready')throw Error('submission_failed');
      target.stage='verified';update('waiting','TZ 身分已核實，正在確認星準登入…');
      try{post(target,'result',{attemptId:session.attemptId,status:'ready'});}catch{}
      // Do not wait for a background tab's next polling timer to run.
      await completeOnce(version);
    }catch{
      if(!live(version)||phase==='completing')return;
      try{post(target,'result',{attemptId:session.attemptId,status:'failed'});}catch{}
      await cancel('TZ 身分核實未完成，請重新開始登入。');
    }finally{token=undefined;body=undefined;pairSecret=undefined;}
  }
  function schema(data:any){
    if(!data||typeof data!=='object'||Array.isArray(data)||data.channel!==CHANNEL||data.version!==1||data.source!=='bookmark'||typeof data.clientNonce!=='string'||!NONCE.test(data.clientNonce))return false;
    const fields:Record<string,string[]>={hello:[],ready:['ownerNonce'],armed:['ownerNonce','attemptId'],login:['ownerNonce','attemptId','token'],error:['ownerNonce','attemptId','code']};
    return typeof data.type==='string'&&Object.hasOwn(fields,data.type)&&Object.keys(data).sort().join(',')===['channel','version','source','type','clientNonce',...fields[data.type]].sort().join(',');
  }
  function receive(event:MessageEvent){
    const target=job,version=generation;
    if(!target||!live(version)||!['waiting','submitting'].includes(phase)||event.source!==target.popup||event.origin!==TZ_ORIGIN||!schema(event.data)||session.expiresAt<=now())return;
    const data=event.data;
    if(data.type==='hello'){
      if(target.stage!=='hello')return;
      target.clientNonce=data.clientNonce;target.stage='challenge';
      // The user has the pair's full lifetime to find and click the bookmark.
      // Its handshake deadline starts only after the bookmark actually runs.
      handshakeTimer=later(()=>{if(live(version))void cancel('書籤連接逾時，請重新開始登入。');},45000);
      try{post(target,'challenge');}catch{void cancel('書籤無法連回此頁，請重新開始登入。');}return;
    }
    if(data.clientNonce!==target.clientNonce||data.ownerNonce!==target.ownerNonce)return;
    if(data.type==='ready'){
      if(target.stage!=='challenge')return;
      target.stage='awaiting-armed';
      try{post(target,'start',{publicContext:{attemptId:session.attemptId,username:session.username,expiresAt:session.expiresAt}});}catch{void cancel('書籤無法啟動，請重新開始登入。');}return;
    }
    if(data.type==='error'){
      if(target.tokenAccepted||!Object.hasOwn(publicErrors,data.code))return;
      if(data.attemptId!==session.attemptId&&!(data.attemptId===null&&target.stage==='challenge'))return;
      void cancel(publicErrors[data.code]);return;
    }
    if(data.attemptId!==session.attemptId)return;
    if(data.type==='armed'){
      if(target.stage!=='awaiting-armed')return;
      target.stage='armed';clear(handshakeTimer);handshakeTimer=undefined;update('waiting','書籤已就緒，請在 TZ 完成人機驗證與登入。');return;
    }
    if(data.type!=='login')return;
    if(target.tokenAccepted){
      // A foreground bookmark may retry while this background owner is busy.
      // Acknowledge only this already-bound attempt; never submit it twice or
      // confuse transport receipt with server verification.
      const valid=validToken(data.token);data.token=undefined;
      if(valid)try{post(target,'result',{attemptId:session.attemptId,status:'received'});}catch{}
      return;
    }
    if(target.stage!=='armed')return;
    if(!validToken(data.token)){void cancel('書籤傳回的登入資料無效，請重新開始。');return;}
    target.tokenAccepted=true;target.stage='submitting';clear(windowTimer);clear(handshakeTimer);
    let token:string|undefined=data.token;data.token=undefined;
    try{post(target,'result',{attemptId:session.attemptId,status:'received'});}catch{}
    update('submitting','正在由星準核實本次 TZ 登入…');
    void submitToken(target,token,version);token=undefined;
  }
  function start(preopenedPopup?:Window){
    if(!supported||!validSession||!live()||phase!=='ready')return;
    if(session.expiresAt<=now()){void cancel('登入連線已逾時，請重新開始。');return;}
    let popup:Window|null=null;
    if(preopenedPopup!==undefined){
      // Only adopt the blank window reserved by the owner's original click.
      // Never repurpose another tab or accept an already-navigated TZ window.
      try{
        if(preopenedPopup&&preopenedPopup!==win&&!preopenedPopup.closed&&preopenedPopup.opener===win&&preopenedPopup.location.href==='about:blank')popup=preopenedPopup;
      }catch{}
      if(!popup){update('ready','預備的 TZ 分頁已關閉或變更，請按下方按鈕重新開啟。');return;}
    }else{
      try{popup=win.open(TZ_LOGIN,'_blank');}catch{}
    }
    if(!popup){update('ready','Safari 未開啟 TZ，請用 Safari 開啟星準並允許彈出式視窗後再試。');return;}
    try{
      const ownerNonce=Array.from(win.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
      const target:Job={popup,ownerNonce,clientNonce:'',stage:'hello',tokenAccepted:false};job=target;const version=++generation;
      update('waiting','請在新開的 TZ 分頁點「星準正式登入（手機版）」書籤。');
      if(!live(version)||job!==target)return;
      pollTimer=later(()=>void poll(version),2000);watchPopup(target,version);
      // Bind the window and start listening before its first TZ page can run.
      if(preopenedPopup!==undefined&&live(version)&&job===target)popup.location.replace(TZ_LOGIN);
    }catch{try{popup.close();}catch{}void cancel('無法準備書籤登入，請重新開始登入。');}
  }
  function onPageHide(){
    if(stopped||settled)return;
    cancelledOnHide=true;stopped=true;++generation;const target=job;job=null;stop();stopBookmark(target);void revoke(true).catch(()=>{});
  }
  function onPageShow(event:PageTransitionEvent){if(event.persisted&&cancelledOnHide&&!disposed)onError('登入配對已中斷，請重新開始。');}
  win.addEventListener('focus',onFocus);win.addEventListener('message',receive);win.addEventListener('pagehide',onPageHide);win.addEventListener('pageshow',onPageShow);
  if(!supported){stopped=true;pairSecret=undefined;update('error','書籤只支援正式星準入口，請開啟正式星準登入頁。');}
  else if(!validSession){update('error','登入配對已失效，請重新開始。');void cancel('登入配對已失效，請重新開始。');}
  else{expiryTimer=later(()=>void cancel('登入連線已逾時，請重新開始。'),session.expiresAt-now());update('ready','正式書籤已確認，按下方按鈕開啟 TZ，並保留這個星準分頁。');}
  return {start,cancel,
    dispose(revokeAttempt=true){
      if(disposed)return;
      const shouldRevoke=!stopped&&!settled,target=job;disposed=true;stopped=true;++generation;job=null;stop();stopBookmark(target);
      cancelReturnWait?.();
      win.removeEventListener('focus',onFocus);win.removeEventListener('message',receive);win.removeEventListener('pagehide',onPageHide);win.removeEventListener('pageshow',onPageShow);
      if(shouldRevoke&&revokeAttempt)void revoke(true).catch(()=>{});
      return shouldRevoke;
    },
  };
}
