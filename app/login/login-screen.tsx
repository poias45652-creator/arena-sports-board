'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {OFA_ADMIN_USERNAMES,VIEWER_USERNAME,loginSource} from '@/lib/login-source';
import {loginLandingPage} from '@/lib/admin-navigation';
import {watchLoginConnection} from '@/lib/mobile-login-resume';
import {useIsMobile} from '@/hooks/use-mobile';
import {Eye,EyeOff,Gamepad2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import TurnstileWidget from './turnstile-widget';
import './cover.css';
import {useLoginViewport} from './use-login-viewport';
import {Input} from '@/components/ui/input';
import {isMobileLoginDevice,takeMobileLoginUsername} from './tz-mobile-entry';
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
 const [showPassword,setShowPassword]=useState(false);
 const mounted=useRef(true),loginGeneration=useRef(0),submitLock=useRef(false);
 const editedLogin=useRef(false),reloadSettings=useRef<(()=>void)|null>(null);
 const [settingsUnavailable,setSettingsUnavailable]=useState(false);
 const mainRef=useLoginViewport();const [required,setRequired]=useState<boolean|null>(null);const [siteKey,setSiteKey]=useState('');const [attempt,setAttempt]=useState(0);const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[phase,setPhase]=useState('驗證中…');
 const [siteCaptcha,setSiteCaptcha]=useState({scope:'',token:''});
 const [pendingDevice,setPendingDevice]=useState<{checkCode:string;until:number}|null>(null);
 const [adminMode,setAdminMode]=useState<boolean|null>(null);
 const accountKey=username.trim().toLowerCase();
 const ofaAdmin=OFA_ADMIN_USERNAMES.includes(accountKey);
 const passwordMode=accountKey===VIEWER_USERNAME||(ofaAdmin&&(adminMode??(typeof window!=='undefined'&&new URLSearchParams(window.location.search).has('admin'))));
 const scope=JSON.stringify([username,attempt]);
 const onSiteToken=useCallback((token:string)=>setSiteCaptcha({scope,token}),[scope]);
 const turnstileToken=siteCaptcha.scope===scope?siteCaptcha.token:'';
 const mobileFlow=mobileEntry||isMobile||mobileDevice||forcedMobile;
 const captchaPending=required===null||(required&&!turnstileToken);
 useEffect(()=>{
  const params=new URLSearchParams(window.location.search);
  setMobileDevice(isMobileLoginDevice(window));
  setForcedMobile(params.get('mobile')==='1');
  if(mobileEntry){
   const saved=takeMobileLoginUsername(window);
   if(saved)setUsername(saved);
  }
 },[mobileEntry]);
 useEffect(()=>{
  mounted.current=true;
  const params=new URLSearchParams(window.location.search);
  if(params.get('reason')==='tz-expired')setError('授權已失效，請重新登入取得新授權。');
  const mobilePortal=params.get('portal')==='1' && (mobileEntry || params.get('mobile')==='1' || isMobileLoginDevice(window));
  const connection=watchLoginConnection(window,{
   onSettings:d=>{
    setSettingsUnavailable(false);setRequired(d.turnstileRequired);setSiteKey(d.turnstileSiteKey||'');
    if(d.signedIn && d.username && !editedLogin.current)setUsername(current=>current||d.username!);
   },
   onUnavailable:()=>setSettingsUnavailable(true),
   canResumePortal:()=>mobilePortal && !editedLogin.current && !submitLock.current && !window.document?.activeElement?.matches('input,textarea,select'),
   openPortal:()=>window.location.replace('/platforms'),
  });
  reloadSettings.current=connection.reload;
  return()=>{reloadSettings.current=null;connection.dispose();mounted.current=false;loginGeneration.current++;};
 },[mobileEntry]);
 function resetLogin(message=''){submitLock.current=false;setError(message);setBusy(false);setSiteCaptcha({scope:'',token:''});setAttempt(n=>n+1);}
 async function finishLogin(d:{source?:string;isAdmin?:boolean;platforms?:boolean;accessMode?:string}){setPhase('登入中…');const query=new URLSearchParams(window.location.search);
 if(d.source==='ofa'&&d.isAdmin&&passwordMode){window.location.assign(loginLandingPage(new URLSearchParams({admin:query.get('admin')||''}),d)!);return;}
 if(d.source==='sports'&&loginSource(username)==='ofa'){window.location.assign(memberDestination());return;}
 const landing=loginLandingPage(query,d);
 if(landing){window.location.assign(landing);return;}
 if(d.source==='sports'||d.accessMode==='view_only'){window.location.assign(memberDestination());return;}
 const connected=await fetch('/api/hr9988',{method:'POST',signal:AbortSignal.timeout(55000)});const connection=await connected.json();if(connected.status===401||connection.code==='tz_auth_expired')throw new Error(connection.error||'授權未生效，請重新驗證');window.location.assign(memberDestination());}
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy||submitLock.current)return;editedLogin.current=true;
  if(captchaPending)return;submitLock.current=true;
  const generation=++loginGeneration.current,account=username.trim();
  setBusy(true);setPhase('驗證中…');setError('');
  const query=new URLSearchParams(window.location.search),portal=query.get('portal')==='1'||!query.has('basketball');
  const body=JSON.stringify({username:account,turnstileToken,...(passwordMode?{password}:{deviceLogin:true})});
  setPassword('');setShowPassword(false);
  try{
   const r=await fetch(portal?'/api/session?portal=1':'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(25000)});
   const d=await r.json();if(!r.ok)throw new Error(typeof d.error==='string'?d.error:'登入失敗');
   if(mounted.current&&generation===loginGeneration.current){
    if(r.status===202&&d.pending){setPendingDevice(d);resetLogin();return;}
    if(!d.signedIn)throw new Error('登入尚未完成，請重試。');
    await finishLogin(d);
   }
  }catch(e){if(mounted.current&&generation===loginGeneration.current){
    const message=e instanceof Error&&!['TypeError','SyntaxError','AbortError','TimeoutError'].includes(e.name)?e.message:'登入連線未完成，請重新嘗試。';
    resetLogin(message);
   }}
 }
 const loginForm=<form onChangeCapture={()=>{editedLogin.current=true;}} onSubmit={submit} className="space-y-4"><label className="block">帳號<Input autoComplete="username" placeholder="輸入帳號" value={username} onChange={e=>{loginGeneration.current++;submitLock.current=false;setBusy(false);setError('');setPendingDevice(null);setPassword('');setShowPassword(false);setAdminMode(null);setUsername(e.target.value);setSiteCaptcha({scope:'',token:''});setAttempt(n=>n+1);}} required maxLength={128} disabled={busy}/></label>{ofaAdmin&&<button type="button" className="block w-full rounded-lg border border-amber-300/50 px-3 py-2 text-sm text-amber-200" disabled={busy} onClick={()=>{setAdminMode(!passwordMode);setPendingDevice(null);setPassword('');setShowPassword(false);resetLogin();}}>{passwordMode?'切換至體育會員免密登入':'切換至 OFA 管理員密碼登入'}</button>}{passwordMode&&<div>
  <label htmlFor="login-password" className="block">密碼</label>
  <div className="relative">
    <Input id="login-password" type={showPassword?'text':'password'} className="pr-12 [&::-ms-reveal]:hidden" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={e=>setPassword(e.target.value)} required maxLength={256} disabled={busy}/>
    <button type="button" aria-controls="login-password" aria-label={showPassword?'隱藏密碼':'顯示密碼'} disabled={busy} onClick={()=>setShowPassword(v=>!v)} className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center rounded-md text-[#e4c690] hover:text-white focus-visible:outline-offset-[-3px]">
      {showPassword?<EyeOff size={19} aria-hidden="true"/>:<Eye size={19} aria-hidden="true"/>}
    </button>
  </div>
</div>}{pendingDevice&&<div role="status" className="rounded-xl border border-amber-300/40 bg-amber-100/5 p-3 text-sm leading-6"><p>新裝置等待管理員核准</p><strong className="text-xl tracking-widest text-amber-200">{pendingDevice.checkCode}</strong><p>請向管理員提供帳號與上方核對碼。核准後，在這個瀏覽器再按一次登入。</p><p>申請有效至 {new Date(pendingDevice.until).toLocaleTimeString("zh-TW",{hour:"2-digit",minute:"2-digit"})}</p></div>}{required&&<TurnstileWidget siteKey={siteKey} onToken={onSiteToken} attempt={attempt} label="星準安全驗證"/>}{required===null&&(settingsUnavailable?<div><p role="alert">暫時無法讀取登入設定，請確認網路後重試。</p><Button type="button" variant="outline" onClick={()=>reloadSettings.current?.()}>重新讀取登入設定</Button></div>:<p role="status">正在讀取登入設定…</p>)}{error&&<p role="alert" className="text-amber-300">{error}</p>}<Button type="submit" className="w-full" disabled={busy||captchaPending}>{busy?phase:pendingDevice?'已核准，立即登入':ofaAdmin?(passwordMode?'登入後台':'登入體育站'):'登入'}</Button></form>;
 if(mobileFlow)return <main className="xz-mobile-login">
  <div className="xz-mobile-login-shell">
   <header className="xz-mobile-login-header">
    <img src="/brand/xingzhun-icon-192-v1.png" width={40} height={40} alt=""/>
    <div><p className="xz-mobile-wordmark">星準</p><h1>手機登入</h1></div>
   </header>
   <section className="xz-mobile-login-content" aria-label="會員登入">
    <h2 className="mb-5">登入星準</h2>
    {loginForm}
   </section>
   <footer className="xz-mobile-login-footer">
    <p>{passwordMode?'網站不保存密碼':'首次使用此瀏覽器需由管理員核准'}</p>
    <nav aria-label="登入協助">
     <a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer">聯繫客服</a>
    </nav>
    <nav aria-label="其他功能"><a href="/free-trial">免費推薦</a><a href="/game-life">遊戲人生</a></nav>
   </footer>
  </div>
 </main>;
 return <main ref={mainRef} className="yj-login xz-theme min-h-screen flex items-center justify-center p-5 text-slate-100"><picture className="yj-login-background" aria-hidden="true"><source media="(min-width:1024px) and (hover:hover) and (pointer:fine) and (prefers-reduced-motion:reduce)" srcSet="/brand/xingzhun-desktop-background-v1.webp"/><source media="(min-width:1024px) and (hover:hover) and (pointer:fine)" srcSet="/brand/xingzhun-desktop-background-v1.gif"/><source media="(prefers-reduced-motion: reduce)" srcSet="/brand/xingzhun-background-still-v1.webp"/><img src="/brand/xingzhun-background-v1.gif" width={540} height={960} alt="" decoding="async" fetchPriority="high"/></picture><div className="yj-login-shade" aria-hidden="true"/><section className="panel relative z-10 w-full max-w-md p-8 space-y-6"><div className="xz-login-brand"><img src="/brand/xingzhun-icon-192-v1.png" width={80} height={80} alt=""/><h1 className="xz-login-title">星準</h1></div>{loginForm}<div className="xz-login-footer flex flex-wrap items-center gap-3"><p className="text-sm text-slate-400">{passwordMode?'網站不保存密碼':'首次使用此瀏覽器需由管理員核准'}。</p><div className="xz-login-actions grid w-full grid-cols-3 gap-2 sm:gap-3"><Button asChild variant="destructive" className="h-9 min-w-0 bg-red-600 px-2 sm:px-4 text-sm font-bold text-white hover:bg-red-700"><a href="https://line.me/ti/p/ZuZetvA6NY" target="_blank" rel="noopener noreferrer" aria-label="聯繫作者，開啟 LINE（另開視窗）">聯繫作者</a></Button><Button asChild className="h-9 min-w-0 bg-[#ffd538] px-2 sm:px-4 text-sm font-bold text-slate-950 hover:bg-[#ffe06d]"><a href="/free-trial">免費推薦</a></Button><Button asChild className="xz-login-game h-9 min-w-0 px-2 text-sm font-bold"><a href="/game-life" aria-label="遊戲人生，進入星準體育人生模擬器"><Gamepad2 className="xz-login-game-icon" aria-hidden="true"/><span>遊戲人生</span></a></Button></div></div></section>
</main>;
}
