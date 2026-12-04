'use client';
import {useEffect,useRef,useState} from 'react';
import {TURNSTILE_SITE_KEY} from '@/lib/turnstile';
import {loadTurnstile,type TurnstileApi} from '@/lib/turnstile-browser';
export default function TurnstileWidget({onToken,attempt,siteKey=TURNSTILE_SITE_KEY,action='login',label='安全驗證',source='site'}:{onToken:(token:string)=>void;attempt:number;siteKey?:string;action?:string;label?:string;source?:'site'|'tz'}){
 const [error,setError]=useState('');const container=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  setError('');let disposed=false,id:string|undefined,api:TurnstileApi|undefined;
  const fail=(message:string)=>{if(!disposed){onToken('');setError(message);}};
  onToken('');
  if(!siteKey){fail(`${label}尚未設定，請聯繫管理員。`);return;}
  void loadTurnstile().then(loaded=>{
   if(disposed||!container.current)return;api=loaded;
   id=api.render(container.current,{sitekey:siteKey,action,theme:'dark',size:'flexible',
    callback:(token:string)=>{if(!disposed){setError('');onToken(token);}},
    'expired-callback':()=>{if(!disposed)onToken('');},
    'error-callback':(code:string)=>{fail(source==='tz'&&String(code)==='110200'?'TZ 尚未允許此網站使用驗證，請聯繫管理員。':`${label}失敗（代碼：${String(code).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,32)||'未知'}），請提供此代碼給管理員。`);return true;}
   });
  }).catch(()=>fail(`${label}程式未能載入，請重新整理後再試。`));
  return()=>{disposed=true;try{if(id!==undefined)api?.remove(id);}catch{}};
 },[onToken,attempt,siteKey,action,label,source]);
 return <div><p className="mb-2 text-sm text-slate-300">{label}</p><div ref={container}/>{error&&<p role="alert" className="text-amber-300">{error}</p>}<p className="text-sm text-slate-400">請完成{label}。若驗證未載入，請重新整理頁面。</p></div>;
}
