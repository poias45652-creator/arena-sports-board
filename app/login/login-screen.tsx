'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {loginLandingPage} from '@/lib/admin-navigation';
import {watchLoginConnection} from '@/lib/mobile-login-resume';
import {loginSource} from '@/lib/login-source';
import {normalizeMobileHandoffExpiry,serverLoginWindow} from '@/lib/tz-mobile-handoff-clock';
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
import {acceptsMobileBookmarkCheck,forgetMobileBookmarkSetup,isAppleMobileDevice,isMobileLoginDevice,isStandaloneMobileLogin,mobileLoginHref,mobileSafariLoginHref,openMobileTzPopup,readMobileBookmarkSetup,rememberMobileBookmarkSetup,takeMobileLoginUsername} from './tz-mobile-entry';
import {MOBILE_BOOKMARK_CHECK_EVENT} from '@/tz-login-bookmark/mobile-version.js';
const incompleteLoginData = '星準收到的登入資料不完整（XZ-L01）。';
const invalidLoginTime = '星準判定這次登入的有效時間異常（XZ-L02）。';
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
 const [mobileOtherAccount,setMobileOtherAccount]=useState(false);
 const [entryLink,setEntryLink]=useState(PRODUCTION_TZ_BOOKMARK_ORIGIN+'/login?mobile=1');
 const [safariEntryLink,setSafariEntryLink]=useState(mobileSafariLoginHref(new URLSearchParams()));
 const [appleMobile,setAppleMobile]=useState(false);
 const [mobileGuide,setMobileGuide]=useState<'apple'|'android'|null>(null);
 const [safariJumpRequested,setSafariJumpRequested]=useState(false);
 const [handoffMobile,setHandoffMobile]=useState(false);
 const [launchPopup,setLaunchPopup]=useState<Window|null>(null);
 const [showPassword,setShowPassword]=useState(false);
 const [tzBrowserLoginEnabled,setTzBrowserLoginEnabled]=useState(false);
 const [browserLogin,setBrowserLogin]=useState<BrowserLoginSession|null>(null);
 const [tzHandoffLoginEnabled,setTzHandoffLoginEnabled]=useState(false);
 const [handoffLogin,setHandoffLogin]=useState<TzHandoffSession|null>(null);
 const [bookmarkSupported,setBookmarkSupported]=useState(false);
 const mounted=useRef(true),loginGeneration=useRef(0),submitLock=useRef(false);
 const editedLogin=useRef(false),reloadSettings=useRef<(()=>void)|null>(null);
 const [settingsUnavailable,setSettingsUnavailable]=useState(false);
 const mainRef=useLoginViewport();const [required,setRequired]=useState<boolean|null>(null);const [siteKey,setSiteKey]=useState('');const [attempt,setAttempt]=useState(0);const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[phase,setPhase]=useState('驗證中…');
 const [siteCaptcha,setSiteCaptcha]=useState({scope:'',token:''}),[sourceCaptcha,setSourceCaptcha]=useState({scope:'',token:''});
 const scope=JSON.stringify([username,attempt]);
 const pairingFailed=error===incompleteLoginData || error===invalidLoginTime || error==='TZ 登入配對未能建立，請重新嘗試。';
 const recoveryAccount=pairingFailed?username.trim():'';
 const [confirmedMemberScope,setConfirmedMemberScope]=useState('');
 useEffect(()=>{
  if(!recoveryAccount)return;
  const controller=new AbortController();
  async function checkExistingMember(){
   try{
    const result=await fetch('/platforms',{
     method:'HEAD',credentials:'same-origin',cache:'no-store',redirect:'manual',signal:controller.signal,
     headers:{'X-XZ-Current-Member':encodeURIComponent(recoveryAccount)},
    });
    if(!controller.signal.aborted && !result.redirected && result.status===200 && result.headers.get('X-XZ-Current-Member-Matches')==='1'){
     setConfirmedMemberScope(scope);
    }
   }catch{
    // The existing member shortcut is optional. Support stays available.
   }
  }
  void checkExistingMember();
  return ()=>controller.abort();
 },[recoveryAccount,scope]);
 const onSiteToken=useCallback((token:string)=>setSiteCaptcha({scope,token}),[scope]);
 const onSourceToken=useCallback((token:string)=>setSourceCaptcha({scope,token}),[scope]);
 const turnstileToken=siteCaptcha.scope===scope?siteCaptcha.token:'';
 const sourceCaptchaToken=sourceCaptcha.scope===scope?sourceCaptcha.token:'';
 const usesHandoffLogin=tzHandoffLoginEnabled&&!!username.trim()&&loginSource(username)==='tz';
 const usesBrowserLogin=!usesHandoffLogin&&tzBrowserLoginEnabled&&!!username.trim()&&loginSource(username)==='tz';
 const usesExternalLogin=usesHandoffLogin||usesBrowserLogin;
 const mobileFlow=mobileEntry||isMobile||mobileDevice||forcedMobile;
 const showMobileLegacy=mobileOtherAccount&&(!username.trim()||loginSource(username)!=='tz');
 const mobileHandoffSetup=mobileFlow&&tzHandoffLoginEnabled&&!showMobileLegacy&&(!username.trim()||usesHandoffLogin);
 const currentMobileStep=handoffLogin&&handoffMobile?3:mobileStandalone?1:mobileBookmarkChecked?3:2;
 const mobileWizard=mobileHandoffSetup||!!(handoffLogin&&handoffMobile);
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
  setSafariEntryLink(mobileSafariLoginHref(params));
  setAppleMobile(isAppleMobileDevice(window));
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
 useEffect(()=>{
  mounted.current=true;
  setBookmarkSupported(window===window.top&&window.location.origin===PRODUCTION_TZ_BOOKMARK_ORIGIN);
  const params=new URLSearchParams(window.location.search);
  if(params.get('reason')==='tz-expired')setError('授權已失效，請重新登入取得新授權。');
  const mobilePortal=params.get('portal')==='1' && (mobileEntry || params.get('mobile')==='1' || isMobileLoginDevice(window));
  const connection=watchLoginConnection(window,{
   onSettings:d=>{
    setSettingsUnavailable(false);setRequired(d.turnstileRequired);setSiteKey(d.turnstileSiteKey||'');
    setTzHandoffLoginEnabled(d.tzHandoffLoginEnabled===true);setTzBrowserLoginEnabled(d.tzBrowserLoginEnabled===true);
    if(d.signedIn && d.username && !editedLogin.current)setUsername(current=>current||d.username!);
   },
   onUnavailable:()=>setSettingsUnavailable(true),
   canResumePortal:()=>mobilePortal && !editedLogin.current && !submitLock.current && !window.document?.activeElement?.matches('input,textarea,select'),
   openPortal:()=>window.location.replace('/platforms'),
  });
  reloadSettings.current=connection.reload;
  return()=>{reloadSettings.current=null;connection.dispose();mounted.current=false;loginGeneration.current++;};
 },[mobileEntry]);
 function clearLaunchPopup(){setLaunchPopup(null);}
 function resetLogin(message=''){clearLaunchPopup();submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setError(message);setBusy(false);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}
 async function finishLogin(d:LoginResult){clearLaunchPopup();setBrowserLogin(null);setHandoffLogin(null);setPhase('登入中…');const query=new URLSearchParams(window.location.search);
 const landing=loginLandingPage(query,d);
 if(landing){window.location.assign(landing);return;}
 if(d.accessMode==='view_only'){window.location.assign(memberDestination());return;}
 const connected=await fetch('/api/hr9988',{method:'POST',signal:AbortSignal.timeout(55000)});const connection=await connected.json();if(connected.status===401||connection.code==='tz_auth_expired')throw new Error(connection.error||'授權未生效，請重新驗證');window.location.assign(memberDestination());}
 async function finishBrowserLogin(d:LoginResult){try{await finishLogin(d);}catch(error){if(mounted.current)resetLogin(error instanceof Error?error.message:'登入連線失敗，請重新嘗試。');}}
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy||submitLock.current)return;editedLogin.current=true;
  if(usesHandoffLogin&&(mobileFlow||isMobileLoginDevice(window))){
   if(isStandaloneMobileLogin(window)){setMobileStandalone(true);setMobileBookmarkChecked(false);setSiteCaptcha({scope:'',token:''});setError('請先在手機瀏覽器開啟正式星準，再確認書籤與開始登入。');return;}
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
    // Start the real navigation while Safari still has the user's click.
    popup=openMobileTzPopup(window);
    if(!popup)throw new Error('瀏覽器未能開啟 TZ 分頁。請允許星準開啟彈出式視窗，再按「前往 TZ 登入」。');
   }
   const requestStarted=usesHandoffLogin?performance.now():0;
   const r=await fetch(usesHandoffLogin?(mobileHandoff?'/api/tz-handoff?mobile=1':'/api/tz-handoff'):usesBrowserLogin?'/api/tz-browser-login':portal?'/api/session?portal=1':'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(usesBrowserLogin?40000:25000)});
   const d=await r.json();if(!r.ok)throw new Error(typeof d.error==='string'?d.error:'登入失敗');
   if(usesHandoffLogin){
    const attemptId=typeof d.attemptId==='string'&&/^[0-9a-f]{64}$/.test(d.attemptId)?d.attemptId:'';
    const cancelStarted=()=>attemptId?fetch('/api/tz-handoff',{method:'DELETE',headers:{'X-TZ-Login-Attempt':attemptId},cache:'no-store',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{}):Promise.resolve();
    if(!mounted.current||generation!==loginGeneration.current){await cancelStarted();return;}
    let expiresAt=d.expiresAt;
    const elapsed=performance.now()-requestStarted;
    if(mobileHandoff){try{expiresAt=normalizeMobileHandoffExpiry(d,elapsed);}catch(error){await cancelStarted();throw error;}}
    const incomplete=!attemptId||typeof d.pairSecret!=='string'||!/^[0-9a-f]{64}$/.test(d.pairSecret)||!Number.isSafeInteger(expiresAt);
    if(incomplete){await cancelStarted();throw new Error(incompleteLoginData);}
    if(!mobileHandoff){
     const clock=serverLoginWindow(d,elapsed);
     if(clock.state!=='active'){await cancelStarted();throw new Error(clock.state==='invalid'?incompleteLoginData:invalidLoginTime);}
    }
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
  }catch(e){if(mounted.current&&generation===loginGeneration.current){
    const message=e instanceof Error&&!['TypeError','SyntaxError','AbortError','TimeoutError'].includes(e.name)?e.message:'登入連線未完成，請重新嘗試。';
    resetLogin(popup?message+' 若 TZ 分頁已開啟，請先關閉該分頁，再從星準重試。':message);
   }}
 }
 const devicePlatform=appleMobile?'apple':'android';
 const guidePlatform=mobileGuide??devicePlatform;
 const showMobileGuide=mobileHandoffSetup&&!busy&&!handoffLogin&&currentMobileStep<3;
 const mobileBrowserJump=showMobileGuide&&<div className="xz-mobile-platform-choice">
  <p id="mobile-platform-label">選擇你的手機</p>
  <div className="xz-mobile-platform-buttons" role="group" aria-labelledby="mobile-platform-label">
   <button type="button" aria-pressed={guidePlatform==='apple'} onClick={()=>{setMobileGuide('apple');setSafariJumpRequested(false);}}>蘋果 iPhone</button>
   <button type="button" aria-pressed={guidePlatform==='android'} onClick={()=>{setMobileGuide('android');setSafariJumpRequested(false);}}>安卓 Android</button>
  </div>
  <p id="mobile-browser-jump-help" role="status" aria-live="polite">{guidePlatform==='apple'
   ?(safariJumpRequested?'若沒有跳轉，請從目前 App 的選單選「在 Safari 開啟」。':'請用 Safari App 開啟星準。如果是從 LINE 或其他 App 點進來，先切到 Safari。')
   :'請用 Chrome App 開啟星準。如果是從 LINE 或其他 App 點進來，請用選單改在 Chrome 開啟。'}</p>
  {guidePlatform===devicePlatform&&<Button asChild variant="outline" className="min-h-11 w-full">
   <a href={appleMobile?safariEntryLink:entryLink} onClick={appleMobile?()=>setSafariJumpRequested(true):undefined} aria-describedby="mobile-browser-jump-help">{appleMobile?'用 Safari 開啟星準':'開啟手機登入頁'}</a>
  </Button>}
 </div>;
 const pairingHelp=pairingFailed&&<div className="space-y-2 text-sm">
  {recoveryAccount && confirmedMemberScope===scope && <div>
   <p>這個瀏覽器仍登入同一個星準會員。</p>
   <Button asChild className="w-full"><a href="/platforms">繼續進入星準</a></Button>
  </div>}
  <p>如需協助，請將上方訊息提供給<a className="underline" href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer">星準客服</a>。</p>
 </div>;
 const loginForm=<form onChangeCapture={()=>{editedLogin.current=true;}} onSubmit={submit} className="space-y-4" hidden={((mobileFlow||handoffMobile)&&!!handoffLogin)||(mobileHandoffSetup&&currentMobileStep!==3)}><label className="block">{mobileHandoffSetup?'TZ 帳號':'帳號'}<Input autoComplete="username" placeholder={mobileHandoffSetup?'輸入你的 TZ 帳號':undefined} value={username} onChange={e=>{clearLaunchPopup();loginGeneration.current++;submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setBusy(false);setError('');setUsername(e.target.value);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}} required maxLength={128} disabled={busy}/></label>{mobileFlow&&usesExternalLogin&&<p className="text-sm leading-6 text-slate-300">密碼與驗證會在 TZ 完成，登入後自動回到星準。</p>}{!usesExternalLogin&&!mobileHandoffSetup&&<div>
  <label htmlFor="login-password" className="block">密碼</label>
  <div className="relative">
    <Input id="login-password" type={showPassword?'text':'password'} className="pr-12 [&::-ms-reveal]:hidden" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={e=>setPassword(e.target.value)} required maxLength={256} disabled={busy}/>
    <button type="button" aria-controls="login-password" aria-label={showPassword?'隱藏密碼':'顯示密碼'} disabled={busy} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center rounded-md text-[#e4c690] hover:text-white focus-visible:outline-offset-[-3px]">
      {showPassword?<EyeOff size={19} aria-hidden="true"/>:<Eye size={19} aria-hidden="true"/>}
    </button>
  </div>
</div>}{!mobileFlow&&usesHandoffLogin&&<BookmarkSetup supported={bookmarkSupported} disabled={busy}/>}{usesBrowserLogin&&<p className="text-sm text-slate-300">下一步會開啟 TZ 登入畫面，請在該畫面輸入密碼並完成驗證。</p>}{required&&!mobilePreparationPending&&!emptyMobileAccount&&<TurnstileWidget siteKey={siteKey} onToken={onSiteToken} attempt={attempt} label="星準安全驗證"/>}{needsSourceCaptcha&&(sourceConfig?<TurnstileWidget siteKey={sourceConfig.siteKey} action={sourceConfig.action} onToken={onSourceToken} attempt={attempt} source="tz" label="TZ 帳號驗證"/>:<div><p role={sourceConfigError?'alert':'status'} className="text-sm text-amber-200">{sourceConfigError||'正在載入 TZ 帳號驗證…'}</p>{sourceConfigError&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);setSourceConfigAttempt(n=>n+1);}}>重新載入 TZ 驗證</Button>}</div>)} {required===null&&(settingsUnavailable?<div><p role="alert">暫時無法讀取登入設定，請確認網路後重試。</p><Button type="button" variant="outline" onClick={()=>reloadSettings.current?.()}>重新讀取登入設定</Button></div>:<p role="status">正在讀取登入設定…</p>)}{error&&<p role="alert" className="text-amber-300">{error}</p>}{pairingHelp}<Button type="submit" className="w-full" disabled={busy||captchaPending||mobilePreparationPending||emptyMobileAccount||(usesHandoffLogin&&!bookmarkSupported)}>{busy?phase:mobileHandoffSetup?(mobileStandalone?'請先用瀏覽器開啟':!mobileBookmarkChecked?'請先確認正式書籤':emptyMobileAccount?'請輸入 TZ 帳號':'前往 TZ 登入'):usesHandoffLogin?'下一步：連接 TZ 登入':usesBrowserLogin?'前往 TZ 驗證登入':'登入'}</Button></form>;
 if(mobileFlow)return <main className="xz-mobile-login" data-mobile-handoff={mobileWizard?'true':undefined} data-login-step={mobileWizard?currentMobileStep:undefined}>
  <div className="xz-mobile-login-shell">
   <header className="xz-mobile-login-header">
    <img src="/brand/xingzhun-icon-192-v1.png" width={40} height={40} alt=""/>
    <div><p className="xz-mobile-wordmark">星準</p><h1>手機登入</h1></div>
   </header>
   {mobileBrowserJump}
   {mobileWizard&&<ol className="xz-mobile-login-steps" aria-label="登入步驟">
    {[(showMobileGuide?guidePlatform:devicePlatform)==='apple'?'開啟 Safari':'開啟 Chrome','設定書籤','登入'].map((label,index)=><li key={label} aria-current={currentMobileStep===index+1?'step':undefined}><span aria-hidden="true">{index+1}</span>{label}</li>)}
   </ol>}
   <section className="xz-mobile-login-content" aria-label="手機登入教學">
    {mobileHandoffSetup&&!handoffLogin&&currentMobileStep===1&&<div className="space-y-5">
     <div className="space-y-2"><h2>{guidePlatform==='apple'?'先用 Safari 開啟':'先用 Chrome 開啟'}</h2><p className="xz-mobile-description">請先離開主畫面 App，在瀏覽器完成登入。</p></div>
     {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
    </div>}
    {mobileHandoffSetup&&!handoffLogin&&currentMobileStep===2&&<div className="space-y-5">
     <h2>設定登入書籤</h2>
     <MobileBookmarkSetup supported={bookmarkSupported} disabled={busy} platform={guidePlatform}/>
    </div>}
    {mobileHandoffSetup&&!handoffLogin&&currentMobileStep===3&&<div className="xz-mobile-login-ready">
     <h2>登入星準</h2><p role="status">正式書籤已確認</p>
    </div>}
    {!mobileWizard&&<h2 className="mb-5">登入星準</h2>}
    {loginForm}
    {handoffLogin&&handoffMobile&&<TzMobileBookmark inline key={handoffLogin.attemptId} session={handoffLogin} preopenedPopup={launchPopup} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
    {mobileHandoffSetup&&!busy&&!handoffLogin&&currentMobileStep===3&&<button type="button" className="xz-mobile-text-action" onClick={()=>{forgetMobileBookmarkSetup(window);setMobileBookmarkChecked(false);setSiteCaptcha({scope:'',token:''});setAttempt(n=>n+1);}}>重新設定書籤</button>}
   </section>
   <footer className="xz-mobile-login-footer">
    <p>網站不保存密碼</p>
    <nav aria-label="登入協助">
     {!busy&&!handoffLogin&&<button type="button" className="xz-mobile-other-account" onClick={()=>{editedLogin.current=true;resetLogin();setMobileOtherAccount(mobileWizard);setUsername('');setPassword('');}}>{mobileWizard?'其他帳號登入':'使用 TZ 帳號登入'}</button>}
     <a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer">聯繫客服</a>
    </nav>
    <nav aria-label="其他功能"><a href="/free-trial">免費推薦</a><a href="/game-life">遊戲人生</a></nav>
   </footer>
   {browserLogin&&<TzBrowserLogin key={browserLogin.attemptId} session={browserLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
  </div>
 </main>;
 return <main ref={mainRef} data-mobile-handoff={mobileHandoffSetup||(handoffMobile&&!!handoffLogin)?'true':undefined} className="yj-login xz-theme min-h-screen flex items-center justify-center p-5 text-slate-100"><picture className="yj-login-background" aria-hidden="true"><source media="(min-width:1024px) and (hover:hover) and (pointer:fine) and (prefers-reduced-motion:reduce)" srcSet="/brand/xingzhun-desktop-background-v1.webp"/><source media="(min-width:1024px) and (hover:hover) and (pointer:fine)" srcSet="/brand/xingzhun-desktop-background-v1.gif"/><source media="(prefers-reduced-motion: reduce)" srcSet="/brand/xingzhun-background-still-v1.webp"/><img src="/brand/xingzhun-background-v1.gif" width={540} height={960} alt="" decoding="async" fetchPriority="high"/></picture><div className="yj-login-shade" aria-hidden="true"/><section className="panel relative z-10 w-full max-w-md p-8 space-y-6"><div className="xz-login-brand"><img src="/brand/xingzhun-icon-192-v1.png" width={80} height={80} alt=""/><h1 className="xz-login-title">星準</h1></div>{loginForm}{handoffLogin&&handoffMobile&&<TzMobileBookmark inline key={handoffLogin.attemptId} session={handoffLogin} preopenedPopup={launchPopup} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}<div className="xz-login-footer flex flex-wrap items-center gap-3"><p className="text-sm text-slate-400">網站不保存密碼。</p><div className="xz-login-actions grid w-full grid-cols-3 gap-2 sm:gap-3"><Button asChild variant="destructive" className="h-9 min-w-0 bg-red-600 px-2 sm:px-4 text-sm font-bold text-white hover:bg-red-700"><a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer" aria-label="聯繫作者，開啟 LINE（另開視窗）">聯繫作者</a></Button><Button asChild className="h-9 min-w-0 bg-[#ffd538] px-2 sm:px-4 text-sm font-bold text-slate-950 hover:bg-[#ffe06d]"><a href="/free-trial">免費推薦</a></Button><Button asChild className="xz-login-game h-9 min-w-0 px-2 text-sm font-bold"><a href="/game-life" aria-label="遊戲人生，進入星準體育人生模擬器"><Gamepad2 className="xz-login-game-icon" aria-hidden="true"/><span>遊戲人生</span></a></Button></div></div></section>{handoffLogin&&!handoffMobile&&<TzBookmark key={handoffLogin.attemptId} session={handoffLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}
{browserLogin&&<TzBrowserLogin key={browserLogin.attemptId} session={browserLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}</main>;
}
