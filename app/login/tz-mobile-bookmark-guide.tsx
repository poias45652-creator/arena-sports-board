'use client';

import {useEffect,useRef,useState} from 'react';
import {Bookmark,Check,ChevronLeft,ChevronRight,Copy,MoreHorizontal,Share} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';

const steps=[
  {title:'複製正式書籤程式碼',where:'先用 Safari 開啟正式星準',description:'先確認網址為 arena-sports-board.onrender.com，再點「複製書籤程式碼」。',note:'舊測試書籤不會自動更新。現在就切到 Safari，不要到了 TZ 才切換瀏覽器。'},
  {title:'加入 Safari 書籤',where:'Safari 選單',description:'打開「分享」，選「加入書籤」，名稱填「星準正式登入（手機版）」。',note:'分享按鈕若沒顯示，先點 Safari 的「⋯」選單。'},
  {title:'點「編輯」，再選書籤',where:'Safari 書籤清單',description:'打開書籤清單，點「編輯」，再點「星準正式登入（手機版）」。',note:'不用長按。先點「編輯」，才能修改書籤網址。'},
  {title:'整段換掉「網址」',where:'編輯書籤',description:'保留書籤名稱。把網址全部刪掉，貼上剛複製的程式碼，再儲存。',note:'網址最前面要是 javascript:，不是 https://。'},
  {title:'回星準，確認正式書籤',where:'回到正式星準手機登入頁',description:'先關閉教學，留在這個星準頁面，從 Safari 書籤清單點一次「星準正式登入（手機版）」。看到「正式書籤已確認」後，完成星準安全驗證，按「正式書籤已確認，準備登入」，再按「開啟 TZ 並登入」。',note:'這一步只確認書籤版本，尚未登入。請保留原 Safari 分頁，不要在開啟 TZ 後才切換瀏覽器。'},
  {title:'先點書籤，再登入',where:'在新開的 TZ 分頁',description:'先開 Safari 書籤，點「星準正式登入（手機版）」。等「星準｜已就緒」再驗證及登入。',note:'每次登入都要點書籤。只有看到「已就緒」才繼續。'},
];

function Pointer({label}:{label:string}){
  return <div className="flex items-center justify-end gap-1.5 text-sm font-bold text-[#a34124]"><span aria-hidden="true">↑</span>{label}</div>;
}

function TutorialPicture({step}:{step:number}){
  const row='flex min-h-11 items-center gap-2 rounded-lg bg-white px-3 text-sm font-semibold text-[#25384b]';
  const highlight='ring-2 ring-[#cf6941] ring-offset-2 ring-offset-[#edf2f7]';
  return <div role="img" aria-label={`第 ${step+1} 步操作示意：${steps[step].title}`} className="overflow-hidden rounded-xl border border-slate-300 bg-[#edf2f7] text-[#23384a]">
    <div className="flex items-center justify-between border-b border-[#d5dfe8] bg-white px-3 py-2.5 text-xs font-semibold"><span>{step===0||step===4?'星準':'Safari'} · 操作示意</span><span className="h-1.5 w-8 rounded-full bg-[#bfccd7]"/></div>
    <div className="space-y-3 p-3">
      {step===0&&<>
        <div className="space-y-4 rounded-lg bg-[#081723] p-4 text-white">
          <p className="text-xl font-bold text-[#f4d58f]">星準</p>
          <p className="text-sm text-slate-300">手機免安裝登入</p>
          <div className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#e8c477] px-2 text-[15px] font-bold text-[#201a0b] ring-2 ring-[#f0a577] ring-offset-2 ring-offset-[#081723]"><Copy size={18} aria-hidden="true"/>複製書籤程式碼</div>
          <p className="flex items-center gap-1.5 text-sm text-[#a4dfc3]"><Check size={17} aria-hidden="true"/>已複製正式版書籤</p>
        </div>
        <Pointer label="點這個金色按鈕"/>
      </>}
      {step===1&&<>
        <div className="flex items-center justify-around rounded-lg bg-white px-3 py-3"><MoreHorizontal size={22} aria-hidden="true"/><div className="flex items-center gap-2 rounded-md bg-[#fff0dc] px-3 py-2 ring-2 ring-[#cf6941]"><Share size={20} aria-hidden="true"/><span className="text-sm font-bold">分享</span></div><Bookmark size={20} aria-hidden="true"/></div>
        <p className="text-center text-sm text-[#64778a]" aria-hidden="true">↓</p>
        <div className={row+' '+highlight}><Bookmark size={18} aria-hidden="true"/>加入書籤<ChevronRight size={18} className="ml-auto" aria-hidden="true"/></div>
        <div className="rounded-lg bg-white p-3"><p className="mb-1 text-xs text-[#64778a]">書籤名稱</p><p className="text-[15px] font-semibold">星準正式登入（手機版）</p></div>
      </>}
      {step===2&&<>
        <div className="flex items-center justify-between px-1"><p className="text-base font-bold">書籤</p><Bookmark size={20} aria-hidden="true"/></div>
        <div className="space-y-2 rounded-xl bg-white p-2">
          <div className="flex min-h-11 items-center gap-2 px-2 text-sm text-[#708296]"><span className="h-4 w-4 rounded bg-[#dce5ed]"/>其他書籤</div>
          <div className="flex min-h-12 items-center gap-2 rounded-lg border-2 border-[#cf6941] bg-[#fff5e7] px-2 text-[15px] font-bold"><Bookmark size={18} className="shrink-0 text-[#8e6126]" aria-hidden="true"/><span>星準正式登入（手機版）</span><ChevronRight size={16} className="ml-auto shrink-0" aria-hidden="true"/></div>
          <p className="px-2 text-right text-xs font-bold text-[#a34124]">② 再點這個書籤</p>
        </div>
        <div className="flex items-center justify-end gap-3"><span className="text-sm font-bold text-[#a34124]">① 先點</span><span className="rounded-lg bg-white px-4 py-2 text-[15px] font-bold text-[#165faa] ring-2 ring-[#cf6941]">編輯</span></div>
      </>}
      {step===3&&<>
        <div className="flex items-center justify-between gap-2"><p className="text-base font-bold">編輯書籤</p><span className="rounded-md bg-white px-2 py-1.5 text-sm font-bold text-[#165faa]">儲存／完成</span></div>
        <div className="space-y-3 rounded-xl bg-white p-3">
          <div><p className="text-xs text-[#64778a]">名稱</p><p className="mt-1 text-[15px] font-semibold">星準正式登入（手機版）</p></div>
          <div className="rounded-lg border-2 border-[#cf6941] bg-[#fff5e7] p-2.5"><p className="mb-2 text-xs font-bold text-[#8e451f]">網址 · 全部換成剛複製的內容</p><p className="break-all font-mono text-sm font-bold text-[#1c4169]">javascript:void%20…</p></div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-1 rounded-lg bg-[#34495d] px-2 py-2 text-xs font-semibold text-white"><span className="px-2 py-1">全選</span><span aria-hidden="true">→</span><span className="px-2 py-1">刪除</span><span aria-hidden="true">→</span><span className="rounded bg-[#f0cd85] px-3 py-1 text-[#28200e]">貼上</span></div>
      </>}
      {step===4&&<>
        <div className="space-y-3 rounded-lg bg-[#081723] p-4 text-white"><p className="text-xl font-bold text-[#f4d58f]">星準</p><p className="text-sm text-slate-300">正式手機登入頁 · 先點新書籤</p><div className="rounded-lg border border-[#bd9b5c] px-3 py-3 text-sm text-slate-400">你的 TZ 帳號</div><p className="flex items-start gap-2 text-sm text-[#a4dfc3]"><Check size={18} className="shrink-0" aria-hidden="true"/>正式書籤已確認</p><div className="rounded-lg border border-[#bd9b5c] px-2 py-3 text-center text-sm text-[#e8c477]">正式書籤已確認，準備登入</div></div>
        <p className="text-center text-sm text-[#64778a]" aria-hidden="true">↓</p>
        <div className="rounded-lg bg-[#e8c477] px-3 py-3 text-center text-[15px] font-bold text-[#201a0b] ring-2 ring-[#cf6941] ring-offset-2 ring-offset-[#edf2f7]">開啟 TZ 並登入 →</div>
      </>}
      {step===5&&<>
        <div className={row+' '+highlight}><Bookmark size={18} aria-hidden="true"/><span>星準正式登入（手機版）</span><span className="ml-auto text-xs text-[#a34124]">先點</span></div>
        <p className="text-center text-sm text-[#64778a]" aria-hidden="true">↓</p>
        <div className="space-y-3 rounded-xl border border-[#c4d0dc] bg-white p-3"><div className="flex justify-end"><div className="rounded-lg bg-[#e8c477] px-3 py-2 text-sm font-bold text-[#201a0b]">星準｜已就緒</div></div><p className="text-lg font-bold text-[#315a80]">TZ 登入頁</p><div className="flex items-center gap-2 rounded-md border border-[#bccbd9] px-3 py-3 text-sm"><span className="h-5 w-5 rounded border-2 border-[#618eab]"/>人機驗證</div><div className="rounded-lg bg-[#456f97] px-3 py-2 text-center text-sm font-bold text-white">登入</div></div>
      </>}
    </div>
  </div>;
}

export default function MobileBookmarkGuide({open,onOpenChange}:{open:boolean;onOpenChange:(open:boolean)=>void}){
  const [step,setStep]=useState(0);
  const scroller=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(open)setStep(0);},[open]);
  useEffect(()=>{if(scroller.current)scroller.current.scrollTop=0;},[open,step]);
  const current=steps[step];
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent showCloseButton={false} className="flex max-h-[92dvh] w-[calc(100%-1rem)] max-w-md flex-col gap-0 overflow-hidden border-[#b89350]/50 bg-[#07121d] p-0 text-slate-100">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#b89350]/25 px-4 py-4">
        <div><DialogTitle className="text-lg leading-6 text-[#f4d58f]">手機登入圖片解說</DialogTitle><DialogDescription className="mt-1 text-xs leading-5 text-slate-400">操作示意，選單位置可能依 Safari 版本不同。</DialogDescription></div>
        <Button type="button" variant="outline" onClick={()=>onOpenChange(false)} className="min-h-11 shrink-0 border-[#b89350]/50 bg-transparent px-3 text-slate-100 hover:bg-white/10">關閉</Button>
      </div>
      <div ref={scroller} className="min-h-0 space-y-3 overflow-y-auto px-4 py-4">
        <div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold tracking-wide text-[#d3b773]">{current.where}</p><p className="shrink-0 text-xs text-slate-400">{step+1} / {steps.length}</p></div>
        <h3 className="text-xl font-bold leading-7 text-white" aria-live="polite">{step+1}. {current.title}</h3>
        <TutorialPicture step={step}/>
        <p className="text-base leading-7 text-slate-100">{current.description}</p>
        <p className="rounded-lg border border-[#b89350]/30 bg-[#d7ad59]/10 px-3 py-2.5 text-sm leading-6 text-[#f4d58f]">{current.note}</p>
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-3 border-t border-[#b89350]/25 px-4 py-3">
        <Button type="button" variant="outline" disabled={step===0} onClick={()=>setStep(value=>value-1)} className="min-h-11 border-[#b89350]/50 bg-transparent text-slate-100 hover:bg-white/10"><ChevronLeft size={18} aria-hidden="true"/>上一步</Button>
        <Button type="button" onClick={()=>step===steps.length-1?onOpenChange(false):setStep(value=>value+1)} className="min-h-11 bg-[#d7ad59] font-semibold text-slate-950 hover:bg-[#edc77d]">{step===steps.length-1?'我知道了':'下一步'}{step<steps.length-1&&<ChevronRight size={18} aria-hidden="true"/>}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
