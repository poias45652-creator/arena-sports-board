'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import type {LoginResult} from './tz-browser-login';
import type {TzHandoffSession} from './tz-handoff';
import {createTzMobileBookmarkController,PRODUCTION_TZ_BOOKMARK_ORIGIN,type BookmarkState} from './tz-mobile-bookmark-controller';
import {PRODUCTION_MOBILE_BOOKMARKLET_URL} from './tz-mobile-bookmark-data';
import {copyMobileBookmark,mobileBookmarkCopyUrl} from './tz-mobile-bookmark-copy';
import MobileBookmarkGuide from './tz-mobile-bookmark-guide';

const COPY_URL=mobileBookmarkCopyUrl(PRODUCTION_MOBILE_BOOKMARKLET_URL);

export function MobileBookmarkSetup({supported,disabled=false,platform='apple'}:{supported:boolean;disabled?:boolean;platform?:'apple'|'android'}){
  const [copying,setCopying]=useState(false),[message,setMessage]=useState(''),[manualOpen,setManualOpen]=useState(false);
  const [guideOpen,setGuideOpen]=useState(false);
  const copyLock=useRef(false),mounted=useRef(false),code=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  function selectCode(){
    const field=code.current;
    if(field){field.focus();field.select();field.setSelectionRange(0,field.value.length);}
  }
  useEffect(()=>{if(manualOpen)selectCode();},[manualOpen]);
  async function copy(){
    if(disabled||!supported||!COPY_URL||copyLock.current)return;
    copyLock.current=true;setCopying(true);setMessage('正在複製…');
    const result=await copyMobileBookmark(COPY_URL,navigator.clipboard);
    copyLock.current=false;
    if(!mounted.current)return;
    setCopying(false);
    if(result==='copied'){setManualOpen(false);setMessage('已複製，接著完成下方 3 步。');}
    else{
      setManualOpen(true);selectCode();
      setMessage('請長按下方程式碼，選「全選」→「複製」，再貼到書籤的「網址」欄。');
    }
  }
  return <section aria-label="手機登入書籤設定" className="space-y-4 text-sm leading-6 text-slate-300">
    <p>只需設定一次，之後可直接登入。</p>
    <Button type="button" onClick={()=>void copy()} disabled={disabled||!supported||!COPY_URL||copying}
      className="min-h-12 w-full bg-[#d7ad59] px-3 text-base font-semibold text-slate-950 hover:bg-[#edc77d]">
      {copying?'正在複製…':'複製書籤程式碼'}
    </Button>
    <p role="status" aria-live="polite" className="text-sm leading-6 text-slate-200 empty:hidden">{message}</p>
    <ol className="list-outside list-decimal space-y-4 pl-5 marker:text-slate-500">
      <li><strong className="font-semibold text-white">加入書籤</strong><br/>{platform==='apple'?'Safari 分享選單 →「加入書籤」。':'Chrome 右上角「⋮」→ 點星號加入書籤。'} 名稱填「星準正式登入（手機版）」。</li>
      <li><strong className="font-semibold text-white">貼上程式碼</strong><br/>{platform==='apple'?'書籤清單 →「編輯」→ 選剛存的書籤。':'Chrome「⋮」→「書籤」→ 點剛存書籤旁的「⋮」→「編輯」。'} 清空「網址」，貼上程式碼並儲存。</li>
      <li><strong className="font-semibold text-white">點書籤確認</strong><br/>{platform==='apple'?'停在本頁，從 Safari 書籤清單點一次「星準正式登入（手機版）」。':'停在本頁，在 Chrome 網址列輸入書籤名稱。如果有出現書籤建議，點選該項，不要按搜尋。'} 看到「正式書籤已確認」就能繼續。</li>
    </ol>
    {platform==='apple'&&<Button type="button" variant="ghost" onClick={()=>setGuideOpen(true)} className="min-h-11 w-full bg-transparent text-sm text-slate-300 underline underline-offset-4 hover:bg-white/5 hover:text-white">圖片解說</Button>}
    {manualOpen&&<div className="space-y-2">
      <label className="block space-y-2 text-xs leading-5">手動複製（完整保留 javascript: 開頭）
        <textarea ref={code} value={COPY_URL} readOnly spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-label="完整手機書籤程式碼" rows={4}
          className="block w-full resize-y rounded-md border border-[#b89350]/50 bg-[#050e17] p-3 font-mono text-xs text-slate-100 focus:outline-2 focus:outline-[#f4d58f]"/>
      </label>
    </div>}
    {!supported&&<p role="status" className="text-xs leading-5 text-amber-200">請先開啟<a href={PRODUCTION_TZ_BOOKMARK_ORIGIN+'/login?mobile=1'} className="underline underline-offset-2">正式星準登入頁</a>，再複製書籤。</p>}
    <MobileBookmarkGuide open={guideOpen} onOpenChange={setGuideOpen}/>
  </section>;
}

type Props={inline?:boolean;preopenedPopup?:Window|null;session:TzHandoffSession;onComplete:(result:LoginResult)=>Promise<void>;onCancel:()=>void;onError:(message:string)=>void};
export default function TzMobileBookmark({session,onComplete,onCancel,onError,inline=false,preopenedPopup=null}:Props){
  const [state,setState]=useState<BookmarkState>({phase:'ready',message:'請按下方按鈕開啟 TZ。'});
  const [launchPending,setLaunchPending]=useState(!!preopenedPopup);
  const callbacks=useRef({onComplete,onCancel,onError});callbacks.current={onComplete,onCancel,onError};
  const current=useRef<ReturnType<typeof createTzMobileBookmarkController>|null>(null);
  const cleanupTimer=useRef<number|null>(null);
  useEffect(()=>{
    if(cleanupTimer.current!==null)window.clearTimeout(cleanupTimer.current);cleanupTimer.current=null;
    let disposed=false;
    const controller=createTzMobileBookmarkController({session,window,
      onState:value=>{if(!disposed)setState(value);},
      onComplete:result=>callbacks.current.onComplete(result),
      onCancel:()=>{if(!disposed)callbacks.current.onCancel();},
      onError:message=>{if(!disposed)callbacks.current.onError(message);},
    });
    current.current=controller;
    setLaunchPending(!!preopenedPopup);
    // Defer until the committed mount so StrictMode cannot attach to the TZ tab twice.
    const launchTimer=preopenedPopup?window.setTimeout(()=>{
      if(!disposed){controller.start(preopenedPopup);setLaunchPending(false);}
    },0):null;
    return()=>{
      if(launchTimer!==null)window.clearTimeout(launchTimer);
      disposed=true;current.current=null;
      // A StrictMode effect restart invalidates immediately without revoking
      // the shared attempt unless the component really unmounts.
      if(controller.dispose(false))cleanupTimer.current=window.setTimeout(()=>{
        void fetch('/api/tz-handoff',{method:'DELETE',headers:{'X-TZ-Login-Attempt':session.attemptId},cache:'no-store',redirect:'error',keepalive:true,signal:AbortSignal.timeout(10000)}).catch(()=>{});
      },0);
    };
  },[session.attemptId,session.expiresAt,preopenedPopup]);
  const cancellable=['ready','waiting','submitting','error'].includes(state.phase);
  const close=()=>{if(cancellable)void current.current?.cancel();};
  const content=<>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2">{inline?<h3 className="text-lg font-semibold text-white">完成 TZ 登入</h3>:<DialogTitle className="text-lg text-white">完成 TZ 登入</DialogTitle>}
          {inline?<p className="text-sm leading-6 text-slate-300">登入帳號：{session.username}</p>:<DialogDescription className="text-sm leading-6 text-slate-300">登入帳號：{session.username}</DialogDescription>}</div>
        <Button type="button" variant="ghost" disabled={!cancellable} onClick={close} className="min-h-11 shrink-0 bg-transparent text-slate-400 hover:bg-white/5 hover:text-white">取消</Button>
      </div>
      <ol className="list-outside list-decimal space-y-3 pl-5 text-sm leading-6 text-slate-300">
        <li>在 TZ 點「星準正式登入（手機版）」書籤。</li>
        <li>看到「星準｜已就緒」後，完成驗證並登入。</li>
      </ol>
      {state.phase==='ready'&&!launchPending&&<Button type="button" onClick={()=>current.current?.start()} className="min-h-11 w-full bg-[#d7ad59] text-base font-semibold text-slate-950 hover:bg-[#edc77d]">開啟 TZ 並登入</Button>}
      <p role="status" aria-live="polite" className="rounded-lg bg-white/5 p-3 text-sm leading-6 text-slate-200">{launchPending?'正在連接 TZ 分頁…':state.message}</p>
      <p className="text-sm leading-6 text-slate-300">成功後會自動返回星準。請保留這個分頁。</p>
      <details className="text-xs leading-5 text-slate-400"><summary className="min-h-11 cursor-pointer py-3">登入遇到問題？</summary><p>請在 3 分鐘內完成。若 TZ 已登入，請先登出再重試；若沒有自動返回，請回這個分頁查看結果。</p></details>
  </>;
  if(inline)return <section aria-label="手機書籤登入進度" className="space-y-5">{content}</section>;
  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent showCloseButton={false} onEscapeKeyDown={event=>{event.preventDefault();close();}}
      onInteractOutside={event=>event.preventDefault()}
      className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-xl overflow-y-auto border-[#b89350]/50 bg-[#07121d] p-5 text-slate-100">
      {content}
    </DialogContent>
  </Dialog>;
}
