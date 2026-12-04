'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {loginLandingPage} from '@/lib/admin-navigation';
import {loginSource} from '@/lib/login-source';
import {Eye,EyeOff,Gamepad2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import TurnstileWidget from './turnstile-widget';
import TzBrowserLogin,{type BrowserLoginSession,type LoginResult} from './tz-browser-login';
import TzHandoff,{type TzHandoffSession} from './tz-handoff';
import TzBookmark,{BookmarkSetup} from './tz-bookmark';
import {PRODUCTION_TZ_BOOKMARK_ORIGIN} from './tz-bookmark-controller';
import './cover.css';
import {useLoginViewport} from './use-login-viewport';
import {Input} from '@/components/ui/input';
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
export default function Login(){
 const [showPassword,setShowPassword]=useState(false);
 const [tzBrowserLoginEnabled,setTzBrowserLoginEnabled]=useState(false);
 const [browserLogin,setBrowserLogin]=useState<BrowserLoginSession|null>(null);
 const [tzHandoffLoginEnabled,setTzHandoffLoginEnabled]=useState(false);
 const [handoffLogin,setHandoffLogin]=useState<TzHandoffSession|null>(null);
 const [handoffMethod,setHandoffMethod]=useState<'bookmark'|'helper'>('bookmark');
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
 const usesBookmarkLogin=usesHandoffLogin&&handoffMethod==='bookmark';
 const usesBrowserLogin=!usesHandoffLogin&&tzBrowserLoginEnabled&&!!username.trim()&&loginSource(username)==='tz';
 const usesExternalLogin=usesHandoffLogin||usesBrowserLogin;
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
 useEffect(()=>{mounted.current=true;setBookmarkSupported(window===window.top&&window.location.origin===PRODUCTION_TZ_BOOKMARK_ORIGIN);let disposed=false;const params=new URLSearchParams(window.location.search);const reason=params.get('reason');if(reason==='tz-expired')setError('授權已失效，請重新登入取得新授權。');fetch('/api/session').then(r=>r.json()).then(d=>{if(disposed)return;if(typeof d.turnstileRequired==='boolean')setRequired(d.turnstileRequired);if(typeof d.turnstileSiteKey==='string')setSiteKey(d.turnstileSiteKey);setTzHandoffLoginEnabled(d.tzHandoffLoginEnabled===true);setTzBrowserLoginEnabled(d.tzBrowserLoginEnabled===true);if(d.signedIn)setUsername(current=>current||d.username);}).catch(()=>{});return()=>{disposed=true;mounted.current=false;loginGeneration.current++;};},[]);
 function resetLogin(message=''){submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setError(message);setBusy(false);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}
 async function finishLogin(d:LoginResult){setBrowserLogin(null);setHandoffLogin(null);setPhase('登入中…');const query=new URLSearchParams(window.location.search);
 const landing=loginLandingPage(query,d);
 if(landing){window.location.assign(landing);return;}
 if(d.accessMode==='view_only'){window.location.assign(memberDestination());return;}
 const connected=await fetch('/api/hr9988',{method:'POST',signal:AbortSignal.timeout(55000)});const connection=await connected.json();if(connected.status===401||connection.code==='tz_auth_expired')throw new Error(connection.error||'授權未生效，請重新驗證');window.location.assign(memberDestination());}
 async function finishBrowserLogin(d:LoginResult){try{await finishLogin(d);}catch(error){if(mounted.current)resetLogin(error instanceof Error?error.message:'登入連線失敗，請重新嘗試。');}}
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy||captchaPending||submitLock.current||(usesBookmarkLogin&&!bookmarkSupported))return;submitLock.current=true;
  const generation=++loginGeneration.current,account=username.trim();
  setBusy(true);setPhase(usesHandoffLogin?'正在準備 TZ 登入…':usesBrowserLogin?'正在開啟 TZ…':'驗證中…');setError('');
  const query=new URLSearchParams(window.location.search),portal=query.get('portal')==='1'||!query.has('basketball');
  const body=JSON.stringify(usesExternalLogin?{username:account,turnstileToken,portal}:{username:account,password,turnstileToken,...(needsSourceCaptcha?{sourceCaptchaToken}:{})});
  setPassword('');setShowPassword(false);
  try{
   const r=await fetch(usesHandoffLogin?'/api/tz-handoff':usesBrowserLogin?'/api/tz-browser-login':portal?'/api/session?portal=1':'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(usesBrowserLogin?40000:25000)});
   const d=await r.json();if(!r.ok)throw new Error(typeof d.error==='string'?d.error:'登入失敗');
   if(usesHandoffLogin){
    const attemptId=typeof d.attemptId==='string'&&/^[0-9a-f]{64}$/.test(d.attemptId)?d.attemptId:'';
    const cancelStarted=()=>attemptId?fetch('/api/tz-handoff',{method:'DELETE',headers:{'X-TZ-Login-Attempt':attemptId},cache:'no-store',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{}):Promise.resolve();
    if(!mounted.current||generation!==loginGeneration.current){await cancelStarted();return;}
    if(!attemptId||typeof d.pairSecret!=='string'||!/^[0-9a-f]{64}$/.test(d.pairSecret)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now()||d.expiresAt>Date.now()+180000){await cancelStarted();throw new Error('TZ 登入配對未能建立，請重新嘗試。');}
    setHandoffLogin({attemptId,pairSecret:d.pairSecret,username:account,expiresAt:d.expiresAt});setPhase('等待 TZ 登入…');return;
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
  }catch(e){if(mounted.current&&generation===loginGeneration.current)resetLogin(e instanceof Error&&!['TypeError','SyntaxError','AbortError','TimeoutError'].includes(e.name)?e.message:'登入連線未完成，請重新嘗試。');}
 }
 return <main ref={mainRef} className="yj-login xz-theme min-h-screen flex items-center justify-center p-5 text-slate-100"><picture className="yj-login-background" aria-hidden="true"><source media="(min-width:1024px) and (hover:hover) and (pointer:fine) and (prefers-reduced-motion:reduce)" srcSet="/brand/xingzhun-desktop-background-v1.webp"/><source media="(min-width:1024px) and (hover:hover) and (pointer:fine)" srcSet="/brand/xingzhun-desktop-background-v1.gif"/><source media="(prefers-reduced-motion: reduce)" srcSet="/brand/xingzhun-background-still-v1.webp"/><img src="/brand/xingzhun-background-v1.gif" width={540} height={960} alt="" decoding="async" fetchPriority="high"/></picture><div className="yj-login-shade" aria-hidden="true"/><section className="panel relative z-10 w-full max-w-md p-8 space-y-6"><div className="xz-login-brand"><img src="/brand/xingzhun-icon-192-v1.png" width={80} height={80} alt=""/><h1 className="xz-login-title">星準</h1></div><form onSubmit={submit} className="space-y-4"><label className="block">帳號<Input autoComplete="username" value={username} onChange={e=>{loginGeneration.current++;submitLock.current=false;setBrowserLogin(null);setHandoffLogin(null);setBusy(false);setError('');setUsername(e.target.value);setSiteCaptcha({scope:'',token:''});setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);}} required maxLength={128} disabled={busy}/></label>{!usesExternalLogin&&<div>
  <label htmlFor="login-password" className="block">密碼</label>
  <div className="relative">
    <Input id="login-password" type={showPassword?'text':'password'} className="pr-12 [&::-ms-reveal]:hidden" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={e=>setPassword(e.target.value)} required maxLength={256} disabled={busy}/>
    <button type="button" aria-controls="login-password" aria-label={showPassword?'隱藏密碼':'顯示密碼'} disabled={busy} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center rounded-md text-[#e4c690] hover:text-white focus-visible:outline-offset-[-3px]">
      {showPassword?<EyeOff size={19} aria-hidden="true"/>:<Eye size={19} aria-hidden="true"/>}
    </button>
  </div>
</div>}{usesBookmarkLogin&&<BookmarkSetup supported={bookmarkSupported} disabled={busy} onUseHelper={()=>setHandoffMethod('helper')}/>}{usesHandoffLogin&&!usesBookmarkLogin&&<div className="space-y-2 text-sm text-slate-300"><button type="button" disabled={busy} onClick={()=>setHandoffMethod('bookmark')} className="text-[#f4d58f] underline underline-offset-2">改用免安裝書籤</button><p>首次使用請先安裝對應助手，再按下方登入。</p><div className="flex flex-wrap gap-x-4 gap-y-2"><a href="/tz-login-helper.zip" download className="text-[#f4d58f] underline underline-offset-2">電腦 Chrome 助手</a><a href="/tz-login-safari.user.js" target="_blank" rel="noopener noreferrer" className="text-[#f4d58f] underline underline-offset-2">iPhone Safari 助手</a></div><p>iPhone 請先安裝 <a href="https://apps.apple.com/tw/app/userscripts/id1463298887" target="_blank" rel="noopener noreferrer" className="text-[#f4d58f] underline underline-offset-2">Userscripts</a>，再用 Safari 安裝星準助手。手機流程尚待真機驗收。</p></div>}{usesBrowserLogin&&<p className="text-sm text-slate-300">下一步會開啟 TZ 登入畫面，請在該畫面輸入密碼並完成驗證。</p>}{required&&<TurnstileWidget siteKey={siteKey} onToken={onSiteToken} attempt={attempt} label="星準安全驗證"/>}{needsSourceCaptcha&&(sourceConfig?<TurnstileWidget siteKey={sourceConfig.siteKey} action={sourceConfig.action} onToken={onSourceToken} attempt={attempt} source="tz" label="TZ 帳號驗證"/>:<div><p role={sourceConfigError?'alert':'status'} className="text-sm text-amber-200">{sourceConfigError||'正在載入 TZ 帳號驗證…'}</p>{sourceConfigError&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{setSourceCaptcha({scope:'',token:''});setAttempt(n=>n+1);setSourceConfigAttempt(n=>n+1);}}>重新載入 TZ 驗證</Button>}</div>)} {required===null&&<p>正在讀取登入設定，若久未完成請重新整理。</p>}{error&&<p role="alert" className="text-amber-300">{error}</p>}<Button type="submit" className="w-full" disabled={busy||captchaPending||(usesBookmarkLogin&&!bookmarkSupported)}>{busy?phase:usesBookmarkLogin?'下一步：連接 TZ 登入':usesHandoffLogin?'使用 TZ 助手登入':usesBrowserLogin?'前往 TZ 驗證登入':'登入'}</Button></form><div className="xz-login-footer flex flex-wrap items-center gap-3"><p className="text-sm text-slate-400">網站不保存密碼。</p><div className="xz-login-actions grid w-full grid-cols-3 gap-2 sm:gap-3"><Button asChild variant="destructive" className="h-9 min-w-0 bg-red-600 px-2 sm:px-4 text-sm font-bold text-white hover:bg-red-700"><a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer" aria-label="聯繫作者，開啟 LINE（另開視窗）">聯繫作者</a></Button><Button asChild className="h-9 min-w-0 bg-[#ffd538] px-2 sm:px-4 text-sm font-bold text-slate-950 hover:bg-[#ffe06d]"><a href="/free-trial">免費推薦</a></Button><Button asChild className="xz-login-game h-9 min-w-0 px-2 text-sm font-bold"><a href="/game-life" aria-label="遊戲人生，進入星準體育人生模擬器"><Gamepad2 className="xz-login-game-icon" aria-hidden="true"/><span>遊戲人生</span></a></Button></div></div></section>{handoffLogin&&(handoffMethod==='bookmark'?<TzBookmark key={handoffLogin.attemptId} session={handoffLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin} onUseHelper={()=>{setHandoffMethod('helper');resetLogin();}}/>:<TzHandoff key={handoffLogin.attemptId} session={handoffLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>)}
{browserLogin&&<TzBrowserLogin key={browserLogin.attemptId} session={browserLogin} onComplete={finishBrowserLogin} onCancel={()=>resetLogin()} onError={resetLogin}/>}</main>;
}
