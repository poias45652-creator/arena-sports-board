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

export function MobileBookmarkSetup({supported,disabled=false}:{supported:boolean;disabled?:boolean}){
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
    if(result==='copied'){setManualOpen(false);setMessage('已複製正式版書籤。請存成「星準正式登入（手機版）」，把書籤的「網址」全部換成剛複製的內容並儲存。儲存後留在本頁點一次新書籤。');}
    else{
      setManualOpen(true);selectCode();
      setMessage('請長按下方程式碼，選「全選」→「複製」，再貼到書籤的「網址」欄。');
    }
  }
  return <section aria-label="手機登入書籤設定" className="space-y-3 rounded-lg border border-[#b89350]/40 bg-[#07121d]/70 p-4 text-sm text-slate-300">
    <p className="font-semibold text-[#f4d58f]">手機免安裝：儲存正式登入書籤</p>
    <p className="break-all text-sm leading-6 text-[#f4d58f]">正式接回：arena-sports-board.onrender.com</p>
    <p className="text-xs leading-5">請先用 Safari 開啟這個正式星準頁面。舊測試書籤不會自動更新，請重新複製並儲存為新的正式書籤。</p>
    <Button type="button" onClick={()=>void copy()} disabled={disabled||!supported||!COPY_URL||copying}
      className="min-h-11 w-full bg-[#d7ad59] px-3 text-base font-semibold text-slate-950 hover:bg-[#edc77d]">
      {copying?'正在複製…':'複製書籤程式碼'}
    </Button>
    <Button type="button" variant="outline" onClick={()=>setGuideOpen(true)} className="min-h-11 w-full border-[#b89350]/60 bg-transparent text-base font-semibold text-[#f4d58f] hover:bg-white/10">圖片解說</Button>
    <p role="status" aria-live="polite" className="text-xs leading-5 text-[#f4d58f]">{message}</p>
    <ol className="list-outside list-decimal space-y-2 pl-5 text-xs leading-5">
      <li>點「複製書籤程式碼」。</li>
      <li>在 Safari 選單選「加入書籤」，名稱填「星準正式登入（手機版）」。</li>
      <li>開啟書籤清單 → 編輯該書籤，將「網址」全部刪掉，貼上程式碼並儲存。</li>
      <li>留在本頁，從書籤清單點一次「星準正式登入（手機版）」。看到「正式書籤已確認」後，即可按「前往 TZ 登入」。同一個 Safari 之後會記住設定。</li>
    </ol>
    {manualOpen&&<div className="space-y-2">
      <label className="block space-y-2 text-xs leading-5">完整書籤網址（開頭為 javascript:）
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
  const [state,setState]=useState<BookmarkState>({phase:'ready',message:'正式書籤已確認，請在這個 Safari 分頁按下方按鈕開啟 TZ。'});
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
    // Defer until the committed mount so StrictMode cannot navigate the reserved tab twice.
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
        <div className="space-y-2">{inline?<h3 className="text-lg font-semibold text-[#f4d58f]">手機書籤登入</h3>:<DialogTitle className="text-lg text-[#f4d58f]">手機書籤登入</DialogTitle>}
          {inline?<p className="text-sm leading-6 text-slate-200">請以「{session.username}」在 TZ 官方頁面完成驗證與登入，星準會核對原會員身分與權限。</p>:<DialogDescription className="text-sm leading-6 text-slate-200">請以「{session.username}」在 TZ 官方頁面完成驗證與登入，星準會核對原會員身分與權限。</DialogDescription>}</div>
        <Button type="button" variant="outline" disabled={!cancellable} onClick={close} className="min-h-11 shrink-0 border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10">取消</Button>
      </div>
      <ol className="list-outside list-decimal space-y-3 pl-5 text-sm leading-6 text-slate-300">
        <li>TZ 會自動開啟，請保留這個 Safari 的星準分頁。開啟後不要切換到其他瀏覽器。</li>
        <li>在剛開啟的 TZ 分頁，打開 Safari 書籤，點「星準正式登入（手機版）」。</li>
        <li>等右上方小按鈕顯示「星準｜已就緒」，再完成人機驗證與登入。</li>
      </ol>
      {state.phase==='ready'&&!launchPending&&<Button type="button" onClick={()=>current.current?.start()} className="min-h-11 w-full bg-[#d7ad59] text-base font-semibold text-slate-950 hover:bg-[#edc77d]">開啟 TZ 並登入</Button>}
      <p role="status" aria-live="polite" className="rounded-lg border border-[#b89350]/30 p-3 text-sm leading-6 text-[#f4d58f]">{launchPending?'正在自動開啟 TZ…':state.message}</p>
      <p className="text-xs leading-5 text-slate-400">本次連線三分鐘內有效。若 TZ 已登入，請先登出 TZ，再重新開始。完成後會返回星準；若沒有自動切換，請回這個分頁確認。</p>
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
