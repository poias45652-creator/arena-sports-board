'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {loginLandingPage} from '@/lib/admin-navigation';
import {loginSource} from '@/lib/login-source';
import {normalizeMobileHandoffExpiry} from '@/lib/tz-mobile-handoff-clock';
import {useIsMobile} from '@/hooks/use-mobile';
import {Eye,EyeOff,Gamepad2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import TurnstileWidget from './turnstile-widget';
import TzBrowserLogin,{type BrowserLoginSession,type LoginResult} from './tz-browser-login';
import type {TzHandoffSession} from './tz-handoff';
import TzBookmark,{BookmarkSetup} from './tz-bookmark';
import TzMobileBookmark,{MobileBookmarkSetup} from './tz-mobile-bookmark';
import {PRODUCTION_TZ_BOOKMARK_ORIGIN} from './tz-bookmark-controller';
import './cover.css';
import {useLoginViewport} from './use-login-viewport';
import {Input} from '@/components/ui/input';
import {acceptsMobileBookmarkCheck,forgetMobileBookmarkSetup,isMobileLoginDevice,isStandaloneMobileLogin,mobileLoginHref,readMobileBookmarkSetup,rememberMobileBookmarkSetup,takeMobileLoginUsername} from './tz-mobile-entry';
import {MOBILE_BOOKMARK_CHECK_EVENT} from '@/tz-login-bookmark/mobile-version.js';
// Only close the unused window we reserved; never a TZ page or a user-navigated tab.
function closeUnusedMobilePopup(popup:Window|null){
 try{if(popup&&popup!==window&&!popup.closed&&popup.opener===window&&popup.location.href==='about:blank')popup.close();}catch{}
}
function memberDestination(){
 const football=new URLSearchParams(window.location.search).get('football');
 if(football && football.startsWith('/') && !football.startsWith('//')){
   const target=new URL(football,window.location.origin);
   if(target.origin===window.location.origin && ((target.pathname==='/' && target.searchParams.get('league')==='FOOTBALL' && target.searchParams.get('competition')==='hkg.1') || /^\/(teams|players)\/football\/hkg\.1\/[A-Z0-9]+$/.test(target.pathname)))return target.pathname+target.search;
 }
 const saved=new URLSearchParams(window.location.search).get('basketball')||'';
 const params=new URLSearchParams(saved);
 return ['NBL','KBL'].includes(params.get('league')||'')?'/?'+params.toString():'/?league=MLB&view=analysis';
}
export default function LoginScreen({mobileEntry=false}:{mobileEntry?:boolean}){
 const isMobile=useIsMobile();
 const [mobileDevice,setMobileDevice]=useState(false);
 const [forcedMobile,setForcedMobile]=useState(false);
 const [mobileBookmarkChecked,setMobileBookmarkChecked]=useState(false);
 const [mobileStandalone,setMobileStandalone]=useState(false);
 const [entryLink,setEntryLink]=useState(PRODUCTION_TZ_BOOKMARK_ORIGIN+'/login?mobile=1');
 const [entryCopyMessage,setEntryCopyMessage]=useState('');
 const [handoffMobile,setHandoffMobile]=useState(false);
 const [launchPopup,setLaunchPopup]=useState<Window|null>(null);
 const reservedPopup=useRef<Window|null>(null);
 const [showPassword,setShowPassword]=useState(false);
 const [tzBrowserLoginEnabled,setTzBrowserLoginEnabled]=useState(false);
 const [browserLogin,setBrowserLogin]=useState<BrowserLoginSession|null>(null);
 const [tzHandoffLoginEnabled,setTzHandoffLoginEnabled]=useState(false);
 const [handoffLogin,setHandoffLogin]=useState<TzHandoffSession|null>(null);
 const [bookmarkSupported,setBookmarkSupported]=useState(false);
 const mounted=useRef(true),loginGeneration=useRef(0),submitLock=useRef(false);
 const mainRef=useLoginViewport();const [required,setRequired]=useState<boolean|null>(null);const [siteKey,setSiteKey]=useState('');const [attempt,setAttempt]=useState(0);const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[phase,setPhase]=useState('驗證中…');
 const [siteCaptcha,setSiteCaptcha]=useState({scope:'',token:''}),[sourceCaptcha,setSourceCaptcha]=useState({scope:'',token:''});
 const scope=JSON.stringify([username,attempt]);
 const onSiteToken=useCallback((token:string)=>setSiteCaptcha({scope,token}),[scope]);
 const onSourceToken=useCallback((token:string)=>setSourceCaptcha({scope,token}),[scope]);
 const turnstileToken=siteCaptcha.scope===scope?siteCaptcha.token:'';
 const sourceCaptchaToken=sourceCaptcha.scope===scope?sourceCaptcha.token:'';
 const usesHandoffLogin=tzHandoffLoginEnabled&&!!username.trim()&&loginSource(username)==='tz';
 const usesBrowserLogin=!usesHandoffLogin&&tzBrowserLoginEnabled&&!!username.trim()&&loginSource(username)==='tz';
 const usesExternalLogin=usesHandoffLogin||usesBrowserLogin;
 const mobileFlow=mobileEntry||isMobile||mobileDevice||forcedMobile;
 const mobileHandoffSetup=mobileFlow&&tzHandoffLoginEnabled&&(!username.trim()||usesHandoffLogin);
 const mobilePreparationPending=mobileHandoffSetup&&(!mobileBookmarkChecked||mobileStandalone);
 const emptyMobileAccount=mobileHandoffSetup&&!username.trim();
 const needsSourceCaptcha=!!username.trim()&&loginSource(username)==='tz'&&!usesExternalLogin&&required!==null;
 useEffect(()=>{if(usesExternalLogin){setPassword('');setShowPassword(false);}},[usesExternalLogin]);
 const [sourceConfig,setSourceConfig]=useState<{siteKey:string;action:'login'}|null>(null),[sourceConfigError,setSourceConfigError]=useState(''),[sourceConfigAttempt,setSourceConfigAttempt]=useState(0);
 useEffect(()=>{
  setSourceConfig(null);setSourceConfigError('');
  if(!needsSourceCaptcha)return;
  const controller=new AbortController();let disposed=false;
  const timeout=window.setTimeout(()=>controller.abort(),15000);
  void fetch('/api/tz-login-config',{cache:'no-store',signal:controller.signal}).then(async response=>{
   const config=await response.json();
   if(!response.ok)throw new Error(typeof config.error==='string'?config.error:'TZ 驗證設定暫時無法載入，請稍後再試。');
   if(config.required!==true||config.provider!=='turnstile'||typeof config.siteKey!=='string'||!config.siteKey.trim()||config.action!=='login')throw new Error('TZ 驗證設定不完整，請稍後再試。');
   if(!disposed)setSourceConfig({siteKey:config.siteKey,action:config.action});
  }).catch(error=>{if(!disposed)setSourceConfigError(error?.name==='AbortError'?'TZ 驗證設定載入逾時，請重新載入。':error instanceof Error?error.message:'TZ 驗證設定暫時無法載入，請稍後再試。');}).finally(()=>window.clearTimeout(timeout));
  return()=>{disposed=true;window.clearTimeout(timeout);controller.abort();};
 },[needsSourceCaptcha,sourceConfigAttempt]);
 const captchaPending=required===null||(required&&!turnstileToken)||(needsSourceCaptcha&&(!sourceConfig||!!sourceConfigError||!sourceCaptchaToken));
 useEffect(()=>{
  const params=new URLSearchParams(window.location.search);
  setMobileDevice(isMobileLoginDevice(window));
  setForcedMobile(params.get('mobile')==='1');
  setEntryLink(PRODUCTION_TZ_BOOKMARK_ORIGIN+mobileLoginHref(params));
  if(mobileEntry){
   const saved=takeMobileLoginUsername(window);
   if(saved)setUsername(saved);
  }
 },[mobileEntry]);
 useEffect(()=>{
  if(!mobileFlow)return;
  const updateBrowserMode=()=>{
   const standalone=isStandaloneMobileLogin(window);setMobileStandalone(standalone);
   if(standalone){setMobileBookmarkChecked(false);setSiteCaptcha({scope:'',token:''});}
   else if(readMobileBookmarkSetup(window))setMobileBookmarkChecked(true);
  };
  const checkBookmark=(event:Event)=>{
   updateBrowserMode();
   const detail=(event as CustomEvent<unknown>).detail;
   if(acceptsMobileBookmarkCheck(window,detail)){setMobileBookmarkChecked(true);rememberMobileBookmarkSetup(window,detail);}
  };
  let displayMode:MediaQueryList|undefined;
  try{displayMode=window.matchMedia('(display-mode: standalone)');}catch{}
  updateBrowserMode();
  window.addEventListener(MOBILE_BOOKMARK_CHECK_EVENT,checkBookmark);
  window.addEventListener('focus',updateBrowserMode);window.addEventListener('pageshow',updateBrowserMode);
  displayMode?.addEventListener?.('change',updateBrowserMode);
  return()=>{
   window.removeEventListener(MOBILE_BOOKMARK_CHECK_EVENT,checkBookmark);
   window.removeEventListener('focus',updateBrowserMode);window.removeEventListener('pageshow',updateBrowserMode);
   displayMode?.removeEventListener?.('change',updateBrowserMode);
  };
 },[mobileFlow]);
 useEffect(()=>{mounted.current=true;setBookmarkSupported(window===window.top&&window.location.origin===PRODUCTION_TZ_BOOKMARK_ORIGIN);let disposed=false;const params=new URLSearchParams(window.location.search);const reason=params.get('reason');if(reason==='tz-expired')setError('授權已失效，請重新登入取得新授權。');fetch('/api/session').then(r=>r.json()).then(d=>{if(disposed)return;if(typeof d.turnstileRequired==='boolean')setRequired(d.turnstileRequired);if(typeof d.turnstileSiteKey==='string')setSiteKey(d.turnstileSiteKey);setTzHandoffLoginEnabled(d.tzHandoffLoginEnabled===true);setTzBrowserLoginEnabled(d.tzBrowserLoginEnabled===true);if(d.signedIn)setUsername(current=>current||d.username);}).catch(()=>{});return()=>{disposed=true;mounted.current=false;loginGeneration.current++;closeUnusedMobilePopup(reservedPopup.current);reservedPopup.current=null;};},[]);
 function clearReservedPopup(){closeUnusedMobilePopup(reservedPopup.current);reservedPopup.current=null;setLaunchPopup(null);}
 function resetLogin(message=''){clearReservedPopup();submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setError(message);setBusy(false);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}
 async function finishLogin(d:LoginResult){clearReservedPopup();setBrowserLogin(null);setHandoffLogin(null);setPhase('登入中…');const query=new URLSearchParams(window.location.search);
 const landing=loginLandingPage(query,d);
 if(landing){window.location.assign(landing);return;}
 if(d.accessMode==='view_only'){window.location.assign(memberDestination());return;}
 const connected=await fetch('/api/hr9988',{method:'POST',signal:AbortSignal.timeout(55000)});const connection=await connected.json();if(connected.status===401||connection.code==='tz_auth_expired')throw new Error(connection.error||'授權未生效，請重新驗證');window.location.assign(memberDestination());}
 async function finishBrowserLogin(d:LoginResult){try{await finishLogin(d);}catch(error){if(mounted.current)resetLogin(error instanceof Error?error.message:'登入連線失敗，請重新嘗試。');}}
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy||submitLock.current)return;
  if(usesHandoffLogin&&(mobileFlow||isMobileLoginDevice(window))){
   if(isStandaloneMobileLogin(window)){setMobileStandalone(true);setMobileBookmarkChecked(false);setSiteCaptcha({scope:'',token:''});setError('請先在 Safari 開啟正式星準，再確認書籤與開始登入。');return;}
   if(!mobileBookmarkChecked)return;
  }
  if(captchaPending||mobilePreparationPending||emptyMobileAccount||(usesHandoffLogin&&!bookmarkSupported))return;submitLock.current=true;
  const generation=++loginGeneration.current,account=username.trim();
  setBusy(true);setPhase(usesHandoffLogin?'正在準備 TZ 登入…':usesBrowserLogin?'正在開啟 TZ…':'驗證中…');setError('');
  const query=new URLSearchParams(window.location.search),portal=query.get('portal')==='1'||!query.has('basketball');
  const body=JSON.stringify(usesExternalLogin?{username:account,turnstileToken,portal}:{username:account,password,turnstileToken,...(needsSourceCaptcha?{sourceCaptchaToken}:{})});
  setPassword('');setShowPassword(false);
  let popup:Window|null=null;
  try{
   const mobileHandoff=usesHandoffLogin&&(mobileFlow||isMobileLoginDevice(window));
   if(mobileHandoff){
    // Reserve within the original click, before the server request consumes user activation.
    try{popup=window.open('about:blank','_blank');}catch{}
    if(!popup)throw new Error('Safari 未能開啟 TZ 分頁。請允許此網站的彈出式視窗，再按「前往 TZ 登入」。');
    reservedPopup.current=popup;
    try{popup.document.title='星準｜正在開啟 TZ';popup.document.body.textContent='正在連接星準，稍後會自動開啟 TZ 登入頁。';}catch{}
   }
   const requestStarted=mobileHandoff?performance.now():0;
   const r=await fetch(usesHandoffLogin?(mobileHandoff?'/api/tz-handoff?mobile=1':'/api/tz-handoff'):usesBrowserLogin?'/api/tz-browser-login':portal?'/api/session?portal=1':'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(usesBrowserLogin?40000:25000)});
   const d=await r.json();if(!r.ok)throw new Error(typeof d.error==='string'?d.error:'登入失敗');
   if(usesHandoffLogin){
    const attemptId=typeof d.attemptId==='string'&&/^[0-9a-f]{64}$/.test(d.attemptId)?d.attemptId:'';
    const cancelStarted=()=>attemptId?fetch('/api/tz-handoff',{method:'DELETE',headers:{'X-TZ-Login-Attempt':attemptId},cache:'no-store',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{}):Promise.resolve();
    if(!mounted.current||generation!==loginGeneration.current){closeUnusedMobilePopup(popup);await cancelStarted();return;}
    let expiresAt=d.expiresAt;
    if(mobileHandoff){try{expiresAt=normalizeMobileHandoffExpiry(d,performance.now()-requestStarted,Date.now());}catch(error){await cancelStarted();throw error;}}
    if(!attemptId||typeof d.pairSecret!=='string'||!/^[0-9a-f]{64}$/.test(d.pairSecret)||!Number.isSafeInteger(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+180000){await cancelStarted();throw new Error('TZ 登入配對未能建立，請重新嘗試。');}
    setLaunchPopup(popup);setHandoffMobile(mobileHandoff);setHandoffLogin({attemptId,pairSecret:d.pairSecret,username:account,expiresAt});setPhase('等待 TZ 登入…');return;
   }
   if(usesBrowserLogin){
    const attemptId=typeof d.attemptId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.attemptId)?d.attemptId:'';
    const cancelStarted=()=>attemptId?fetch('/api/tz-browser-login',{method:'DELETE',headers:{'X-TZ-Login-Attempt':attemptId},cache:'no-store',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{}):Promise.resolve();
    if(!mounted.current||generation!==loginGeneration.current){await cancelStarted();return;}
    const expiresAt=typeof d.expiresAt==='number'?d.expiresAt:typeof d.expiresAt==='string'?Date.parse(d.expiresAt):NaN;
    let viewUrl:URL|null=null;try{viewUrl=typeof d.viewUrl==='string'?new URL(d.viewUrl):null;}catch{}
    if(!attemptId||!viewUrl||viewUrl.protocol!=='https:'||viewUrl.username||viewUrl.password||!Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+185000){await cancelStarted();throw new Error('TZ 登入畫面未能開啟，請重新嘗試。');}
    setBrowserLogin({attemptId,username:account,viewUrl:viewUrl.href,expiresAt});setPhase('等待 TZ 驗證…');return;
   }
   if(mounted.current&&generation===loginGeneration.current)await finishLogin(d);
  }catch(e){closeUnusedMobilePopup(popup);if(mounted.current&&generation===loginGeneration.current)resetLogin(e instanceof Error&&!['TypeError','SyntaxError','AbortError','TimeoutError'].includes(e.name)?e.message:'登入連線未完成，請重新嘗試。');}
 }
 async function copyEntryLink(){
  try{
   if(!navigator.clipboard?.writeText)throw new Error('manual_copy');
   await navigator.clipboard.writeText(entryLink);
   setEntryCopyMessage('已複製手機登入連結。請切換到 Safari，貼上網址開啟。');
  }catch{setEntryCopyMessage('請長按下方連結，選「複製連結」，再貼到 Safari 開啟。');}
 }
 const mobileBrowserNotice=mobileHandoffSetup&&!mobileEntry&&<div aria-label="手機登入準備" className="space-y-3 text-sm leading-6 text-slate-300">
  <p>首次存好書籤後，按「前往 TZ 登入」就會自動開啟。請全程使用同一個 Safari。</p>
  <Button type="button" variant="outline" onClick={()=>void copyEntryLink()} className="min-h-11 w-full border-[#b89350]/60 bg-transparent text-[#f4d58f] hover:bg-white/10">複製正式登入連結</Button>
  <p role="status" aria-live="polite" className="text-[#f4d58f]">{entryCopyMessage}</p>
  {(mobileStandalone||entryCopyMessage)&&<a href={entryLink} className="block break-all underline underline-offset-4">{entryLink}</a>}
 </div>;
 const loginForm=<form onSubmit={submit} className="space-y-4" hidden={(mobileFlow||handoffMobile)&&!!handoffLogin}><label className="block">{mobileEntry?'本次登入帳號':'帳號'}<Input autoComplete="username" value={username} onChange={e=>{clearReservedPopup();loginGeneration.current++;submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setBusy(false);setError('');setUsername(e.target.value);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}} required maxLength={128} disabled={busy}/></label>{mobileFlow&&usesExternalLogin&&<p className="text-sm leading-6 text-slate-300">密碼與人機驗證都在 TZ 官方頁面完成。登入後接回你的星準會員權限。</p>}{!usesExternalLogin&&!mobileHandoffSetup&&<div>
  <label htmlFor="login-password" className="block">密碼</label>
  <div className="relative">
    <Input id="login-password" type={showPassword?'text':'password'} className="pr-12 [&::-ms-reveal]:hidden" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={e=>setPassword(e.target.value)} required maxLength={256} disabled={busy}/>
    <button type="button" aria-controls="login-password" aria-label={showPassword?'隱藏密碼':'顯示密碼'} disabled={busy} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center rounded-md text-[#e4c690] hover:text-white focus-visible:outline-offset-[-3px]">
      {showPassword?<EyeOff size={19} aria-hidden="true"/>:<Eye size={19} aria-hidden="true"/>}
    </button>
  </div>
</div>}{mobileHandoffSetup?(!mobileBookmarkChecked&&<MobileBookmarkSetup supported={bookmarkSupported} disabled={busy}/>):usesHandoffLogin&&<BookmarkSetup supported={bookmarkSupported} disabled={busy}/>}{mobileHandoffSetup&&<div role="status" aria-live="polite" className="space-y-2 rounded-lg border border-[#b89350]/40 p-4 text-base leading-7 text-slate-100">
 <p className="font-semibold text-[#f4d58f]">{mobileStandalone?'請先改用 Safari 開啟星準':mobileBookmarkChecked?'正式書籤已確認':'尚未確認正式書籤'}</p>
 <p className="text-sm leading-6 text-slate-300">{mobileStandalone?'目前是主畫面 App 模式，無法開始這次登入。請複製本頁的正式登入連結，到 Safari 開啟後再確認書籤。':mobileBookmarkChecked?'按「前往 TZ 登入」，在 TZ 點一次書籤並完成驗證，成功後自動返回星準。':'儲存後留在本頁，從 Safari 書籤清單點一次「星準正式登入（手機版）」。此處顯示「正式書籤已確認」後才能繼續。'}</p>
 {mobileBookmarkChecked&&!mobileStandalone&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{forgetMobileBookmarkSetup(window);setMobileBookmarkChecked(false);setSiteCaptcha({scope:'',token:''});setAttempt(n=>n+1);}} className="min-h-11 border-[#b89350]/50 bg-transparent text-slate-300 hover:bg-white/10">重新設定書籤</Button>}
 </div>}{usesBrowserLogin&&<p className="text-sm text-slate-300">下一步會開啟 TZ 登入畫面，請在該畫面輸入密碼並完成驗證。</p>}{required&&!mobilePreparationPending&&!emptyMobileAccount&&<TurnstileWidget siteKey={siteKey} onToken={onSiteToken} attempt={attempt} label="星準安全驗證"/>}{needsSourceCaptcha&&(sourceConfig?<TurnstileWidget siteKey={sourceConfig.siteKey} action={sourceConfig.action} onToken={onSourceToken} attempt={attempt} source="tz" label="TZ 帳號驗證"/>:<div><p role={sourceConfigError?'alert':'status'} className="text-sm text-amber-200">{sourceConfigError||'正在載入 TZ 帳號驗證…'}</p>{sourceConfigError&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);setSourceConfigAttempt(n=>n+1);}}>重新載入 TZ 驗證</Button>}</div>)} {required===null&&<p>正在讀取登入設定，若久未完成請重新整理。</p>}{error&&<p role="alert" className="text-amber-300">{error}</p>}<Button type="submit" className="w-full" disabled={busy||captchaPending||mobilePreparationPending||emptyMobileAccount||(usesHandoffLogin&&!bookmarkSupported)}>{busy?phase:mobileHandoffSetup?(mobileStandalone?'請先用 Safari 開啟':!mobileBookmarkChecked?'請先確認正式書籤':emptyMobileAccount?'請輸入 TZ 帳號':'前往 TZ 登入'):usesHandoffLogin?'下一步：連接 TZ 登入':usesBrowserLogin?'前往 TZ 驗證登入':'登入'}</Button></form>;
 if(mobileEntry)return <main className="xz-mobile-entry min-h-screen bg-[#07101b] px-5 pb-10 pt-8 text-slate-100">
  <div className="mx-auto w-full max-w-2xl">
   <header className="flex items-center justify-between gap-4 border-b border-white/10 pb-6">
    <a href="/login" className="space-y-1"><span className="block text-3xl font-black tracking-widest text-[#e7c478]">星準</span><span className="block text-sm tracking-widest text-slate-300">手機書籤登入</span></a>
    <span className="rounded-full border border-[#b89350]/50 px-3 py-2 text-sm font-semibold text-[#e7c478]">Safari 手機版</span>
   </header>
   <section className="space-y-5 py-8" aria-labelledby="mobile-entry-title">
    <p className="text-sm font-semibold tracking-widest text-[#e7c478]">手機免安裝入口</p>
    <h1 id="mobile-entry-title" className="text-4xl font-black leading-snug sm:text-5xl">{mobileBookmarkChecked?'書籤已就緒，':'首次存好書籤，'}<br/>{mobileBookmarkChecked?'直接前往登入。':'之後直接登入。'}</h1>
    <p className="text-base leading-8 text-slate-300">請先在 Safari 開啟這個正式星準頁面。<br/>若目前在 App 內瀏覽，請現在就點指南針圖示，或複製此頁連結到 Safari。不要到了 TZ 才切換瀏覽器，否則會失去原星準連線。</p>
    <Button type="button" variant="outline" onClick={()=>void copyEntryLink()} className="min-h-11 border-[#b89350]/60 bg-transparent px-4 text-base text-[#f4d58f] hover:bg-white/10">複製手機登入連結</Button>
    <p role="status" aria-live="polite" className="text-sm leading-6 text-[#f4d58f]">{entryCopyMessage}</p>
    <a href={entryLink} className="block break-all text-sm text-slate-300 underline underline-offset-4">{entryLink}</a>
   </section>
   <section className="space-y-6 rounded-3xl border border-[#b89350]/60 bg-[#101e2e] p-5 shadow-xl sm:p-8" aria-labelledby="mobile-login-title">
    <div className="space-y-2"><p className="text-sm font-semibold text-[#e7c478]">{mobileBookmarkChecked?'已記住書籤設定':'首次確認正式書籤'}</p><h2 id="mobile-login-title" className="text-2xl font-bold">連接 TZ 登入</h2></div>
    {loginForm}
    {handoffLogin&&<TzMobileBookmark inline key={handoffLogin.attemptId} session={handoffLogin} preopenedPopup={launchPopup} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
   </section>
   <p className="mt-6 text-center text-sm leading-6 text-slate-400">網站不保存密碼。完成登入後會返回星準。</p>
   {browserLogin&&<TzBrowserLogin key={browserLogin.attemptId} session={browserLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
  </div>
 </main>;
 return <main ref={mainRef} data-mobile-handoff={mobileHandoffSetup||(handoffMobile&&!!handoffLogin)?'true':undefined} className="yj-login xz-theme min-h-screen flex items-center justify-center p-5 text-slate-100"><picture className="yj-login-background" aria-hidden="true"><source media="(min-width:1024px) and (hover:hover) and (pointer:fine) and (prefers-reduced-motion:reduce)" srcSet="/brand/xingzhun-desktop-background-v1.webp"/><source media="(min-width:1024px) and (hover:hover) and (pointer:fine)" srcSet="/brand/xingzhun-desktop-background-v1.gif"/><source media="(prefers-reduced-motion: reduce)" srcSet="/brand/xingzhun-background-still-v1.webp"/><img src="/brand/xingzhun-background-v1.gif" width={540} height={960} alt="" decoding="async" fetchPriority="high"/></picture><div className="yj-login-shade" aria-hidden="true"/><section className="panel relative z-10 w-full max-w-md p-8 space-y-6"><div className="xz-login-brand"><img src="/brand/xingzhun-icon-192-v1.png" width={80} height={80} alt=""/><h1 className="xz-login-title">星準</h1></div>{!handoffLogin&&mobileBrowserNotice}{loginForm}{handoffLogin&&handoffMobile&&<TzMobileBookmark inline key={handoffLogin.attemptId} session={handoffLogin} preopenedPopup={launchPopup} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}<div className="xz-login-footer flex flex-wrap items-center gap-3"><p className="text-sm text-slate-400">網站不保存密碼。</p><div className="xz-login-actions grid w-full grid-cols-3 gap-2 sm:gap-3"><Button asChild variant="destructive" className="h-9 min-w-0 bg-red-600 px-2 sm:px-4 text-sm font-bold text-white hover:bg-red-700"><a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer" aria-label="聯繫作者，開啟 LINE（另開視窗）">聯繫作者</a></Button><Button asChild className="h-9 min-w-0 bg-[#ffd538] px-2 sm:px-4 text-sm font-bold text-slate-950 hover:bg-[#ffe06d]"><a href="/free-trial">免費推薦</a></Button><Button asChild className="xz-login-game h-9 min-w-0 px-2 text-sm font-bold"><a href="/game-life" aria-label="遊戲人生，進入星準體育人生模擬器"><Gamepad2 className="xz-login-game-icon" aria-hidden="true"/><span>遊戲人生</span></a></Button></div></div></section>{handoffLogin&&!handoffMobile&&<TzBookmark key={handoffLogin.attemptId} session={handoffLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
{browserLogin&&<TzBrowserLogin key={browserLogin.attemptId} session={browserLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}</main>;
}
