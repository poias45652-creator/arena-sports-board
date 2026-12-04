'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import type {LoginResult} from './tz-browser-login';
import type {TzHandoffSession} from './tz-handoff';
import {createTzBookmarkController,PRODUCTION_TZ_BOOKMARK_ORIGIN,type BookmarkState} from './tz-bookmark-controller';
import {PRODUCTION_BOOKMARKLET_URL} from './tz-bookmark-data';

export function BookmarkSetup({supported,disabled=false,onUseHelper}:{supported:boolean;disabled?:boolean;onUseHelper:()=>void}){
  const link=useRef<HTMLAnchorElement>(null);
  const [hint,setHint]=useState('請先顯示 Chrome 書籤列，再拖曳保存；不要在此頁直接點擊。');
  useEffect(()=>{link.current?.setAttribute('href',PRODUCTION_BOOKMARKLET_URL);},[]);
  return <div className="space-y-3 rounded-lg border border-[#b89350]/40 bg-[#07121d]/70 p-3 text-sm text-slate-300">
    <p className="font-semibold text-[#f4d58f]">電腦 Chrome：先保存正式版登入書籤</p>
    <a ref={link} draggable={!disabled} onDragStart={event=>{if(disabled)event.preventDefault();}}
      onClick={event=>{event.preventDefault();setHint('請把這個按鈕拖到 Chrome 書籤列，再到 TZ 頁面點書籤。');}}
      className="flex cursor-grab items-center justify-center rounded-md border border-dashed border-[#d7ad59] px-3 py-3 font-semibold text-[#f4d58f] active:cursor-grabbing">星準 TZ 登入 ↗</a>
    <p className="text-xs leading-5">{hint} Windows：Ctrl＋Shift＋B；Mac：⌘＋Shift＋B。測試站的舊書籤不適用，請保存此頁提供的版本。</p>
    {!supported&&<p role="status" className="text-amber-200">此書籤只適用於<a href={PRODUCTION_TZ_BOOKMARK_ORIGIN+'/login'} className="underline underline-offset-2">正式星準登入頁</a>，也可改用原有助手。</p>}
    <button type="button" disabled={disabled} onClick={onUseHelper} className="text-[#f4d58f] underline underline-offset-2 disabled:opacity-50">改用 Chrome／Safari 助手</button>
  </div>;
}

type Props={session:TzHandoffSession;onComplete:(result:LoginResult)=>Promise<void>;onCancel:()=>void;onError:(message:string)=>void;onUseHelper:()=>void};
export default function TzBookmark({session,onComplete,onCancel,onError,onUseHelper}:Props){
  const [state,setState]=useState<BookmarkState>({phase:'ready',message:'書籤存好後，按下方按鈕開啟 TZ。'});
  const callbacks=useRef({onComplete,onCancel,onError,onUseHelper});callbacks.current={onComplete,onCancel,onError,onUseHelper};
  const current=useRef<ReturnType<typeof createTzBookmarkController>|null>(null);
  const cleanupTimer=useRef<number|null>(null),useHelper=useRef(false);
  useEffect(()=>{
    if(cleanupTimer.current!==null)window.clearTimeout(cleanupTimer.current);cleanupTimer.current=null;
    let disposed=false;useHelper.current=false;
    const controller=createTzBookmarkController({session,window,
      onState:value=>{if(!disposed)setState(value);},
      onComplete:result=>callbacks.current.onComplete(result),
      onCancel:()=>{if(!disposed){if(useHelper.current)callbacks.current.onUseHelper();else callbacks.current.onCancel();}},
      onError:message=>{if(!disposed)callbacks.current.onError(message);},
    });
    current.current=controller;
    return()=>{
      disposed=true;current.current=null;
      // Invalidate immediately; only a real unmount revokes the shared pair.
      // React's development effect restart cancels this deferred DELETE.
      if(controller.dispose(false))cleanupTimer.current=window.setTimeout(()=>{
        void fetch('/api/tz-handoff',{method:'DELETE',headers:{'X-TZ-Login-Attempt':session.attemptId},cache:'no-store',redirect:'error',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{});
      },0);
    };
  },[session.attemptId,session.expiresAt]);
  const cancellable=['ready','waiting','submitting','error'].includes(state.phase);
  const close=()=>{if(cancellable)void current.current?.cancel();};
  const fallback=()=>{if(cancellable){useHelper.current=true;void current.current?.cancel();}};
  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent showCloseButton={false} onEscapeKeyDown={event=>{event.preventDefault();close();}}
      onInteractOutside={event=>event.preventDefault()}
      className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-xl overflow-y-auto border-[#b89350]/50 bg-[#07121d] p-5 text-slate-100">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2"><DialogTitle className="text-lg text-[#f4d58f]">用書籤連接 TZ 登入</DialogTitle>
          <DialogDescription className="text-sm text-slate-200">請以「{session.username}」在 TZ 官方頁面完成驗證與登入，星準會核對原會員身分與權限。</DialogDescription></div>
        <Button type="button" variant="outline" disabled={!cancellable} onClick={close} className="shrink-0 border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10">取消</Button>
      </div>
      <ol className="list-inside list-decimal space-y-3 text-sm leading-6 text-slate-300">
        <li>按下方按鈕開啟 TZ，保留這個星準分頁。</li>
        <li>到 TZ 後，先點書籤列的「星準 TZ 登入」。</li>
        <li>看到書籤已準備後，本人完成人機驗證與登入。</li>
      </ol>
      {state.phase==='ready'&&<Button type="button" onClick={()=>current.current?.start()} className="w-full bg-[#d7ad59] text-slate-950 hover:bg-[#edc77d]">開啟 TZ 並登入</Button>}
      <p role="status" aria-live="polite" className="rounded-lg border border-[#b89350]/30 p-3 text-sm leading-6 text-[#f4d58f]">{state.message}</p>
      <p className="text-xs leading-5 text-slate-400">本次連線三分鐘內有效。若 TZ 已直接進入首頁，請先自行登出 TZ，再重新開始。完成後會返回星準；若沒有自動切換，請回這個分頁確認。</p>
      <Button type="button" variant="outline" disabled={!cancellable} onClick={fallback} className="border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10">改用 Chrome／Safari 助手</Button>
    </DialogContent>
  </Dialog>;
}
