'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import type {LoginResult} from './tz-browser-login';

export type TzHandoffSession = {
  attemptId: string;
  pairSecret: string;
  username: string;
  expiresAt: number;
};

type Props = {
  session: TzHandoffSession;
  onComplete: (result: LoginResult) => Promise<void>;
  onCancel: () => void;
  onError: (message: string) => void;
};

const endpoint = '/api/tz-handoff';

export default function TzHandoff({session,onComplete,onCancel,onError}: Props) {
  const [phase,setPhase] = useState<'waiting'|'completing'|'cancelling'>('waiting');
  const [copied,setCopied] = useState(false);
  const [copyError,setCopyError] = useState('');
  const active = useRef(false);
  const currentAttempt = useRef(session.attemptId);
  currentAttempt.current = session.attemptId;
  const callbacks = useRef({onComplete,onCancel,onError});
  callbacks.current = {onComplete,onCancel,onError};
  const finish = useRef<((message?: string) => Promise<void>) | null>(null);
  const cleanupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settled = useRef(false);

  useEffect(() => {
    // React may immediately restart an effect in development. Only an actual
    // unmount should cancel this attempt; every request is scoped to its ID.
    if (cleanupTimer.current !== null) clearTimeout(cleanupTimer.current);
    cleanupTimer.current = null;
    settled.current = false;
    active.current = true;
    setCopied(false);
    setCopyError('');
    let disposed = false, completing = false, cancelledOnHide = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const headers = {'X-TZ-Login-Attempt': session.attemptId};
    const stop = () => {
      clearTimeout(pollTimer);
      clearTimeout(expiryTimer);
      controller.abort();
    };
    const cancelRequest = async (keepalive = false) => {
      const response = await fetch(endpoint, {
        method: 'DELETE', headers, cache: 'no-store', keepalive,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok && ![404,410].includes(response.status)) throw new Error('未能確認取消結果，請重新整理後再試。');
    };
    const cancel = async (message?: string) => {
      if (settled.current || completing) return;
      settled.current = true;
      stop();
      if (!disposed) setPhase('cancelling');
      try {
        await cancelRequest();
        if (!disposed) {
          if (message) callbacks.current.onError(message);
          else callbacks.current.onCancel();
        }
      } catch {
        if (!disposed) callbacks.current.onError(message
          ? `${message} 未能確認取消結果，請重新整理後再試。`
          : '未能確認取消結果，請重新整理後再試。');
      }
    };
    finish.current = cancel;
    const poll = async () => {
      if (disposed || settled.current || completing) return;
      try {
        const response = await fetch(endpoint, {
          headers, cache: 'no-store',
          signal: AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]),
        });
        const result = await response.json();
        if (disposed || settled.current) return;
        if (!response.ok || result.status === 'failed') {
          throw new Error(typeof result.error === 'string' ? result.error : 'TZ 登入未完成，請重新嘗試。');
        }
        if (result.status === 'pending') {
          pollTimer = setTimeout(poll,2_000);
          return;
        }
        if (result.status !== 'ready') throw new Error('無法確認 TZ 登入狀態，請重新嘗試。');
        // Only server-confirmed identity can complete this attempt. The page
        // never receives provider passwords or tokens from the helper.
        completing = true;
        clearTimeout(expiryTimer);
        setPhase('completing');
        const completed = await fetch(endpoint + '/complete', {
          method: 'POST', headers, cache: 'no-store',
          signal: AbortSignal.any([controller.signal,AbortSignal.timeout(25_000)]),
        });
        const login = await completed.json();
        if (disposed || settled.current) return;
        if (!completed.ok || login.signedIn !== true) {
          throw new Error(typeof login.error === 'string' ? login.error : '星準登入未完成，請重新嘗試。');
        }
        settled.current = true;
        await callbacks.current.onComplete(login as LoginResult);
      } catch (error) {
        if (disposed) return;
        completing = false;
        const message = error instanceof Error && !['TimeoutError','AbortError','TypeError','SyntaxError'].includes(error.name)
          ? error.message : '登入連線未完成，請重新嘗試。';
        if (settled.current) callbacks.current.onError(message);
        else await cancel(message);
      }
    };
    const remaining = session.expiresAt - Date.now();
    if (remaining <= 0) void cancel('配對已逾時，請重新開始登入。');
    else {
      expiryTimer = setTimeout(() => { void cancel('配對已逾時，請重新開始登入。'); },remaining);
      pollTimer = setTimeout(poll,2_000);
    }
    const onPageHide = () => {
      if (!settled.current) {
        cancelledOnHide = true;
        settled.current = true;
        stop();
        void cancelRequest(true).catch(() => {});
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && cancelledOnHide) callbacks.current.onError('登入配對已中斷，請重新開始。');
    };
    window.addEventListener('pagehide',onPageHide);
    window.addEventListener('pageshow',onPageShow);
    return () => {
      disposed = true;
      active.current = false;
      finish.current = null;
      stop();
      window.removeEventListener('pagehide',onPageHide);
      window.removeEventListener('pageshow',onPageShow);
      if (!settled.current) {
        cleanupTimer.current = setTimeout(() => { void cancelRequest(true).catch(() => {}); },0);
      }
    };
  },[session.attemptId,session.expiresAt]);

  const close = () => { if (phase === 'waiting') void finish.current?.(); };
  const copyPairing = async () => {
    if (phase !== 'waiting' || settled.current || session.expiresAt <= Date.now()) return;
    const attemptId = session.attemptId;
    setCopyError('');
    try {
      if (window.location.protocol !== 'https:' || !window.navigator.clipboard?.writeText) throw new Error('clipboard');
      // Only a deliberate click copies the short-lived pairing credential.
      // It is never put in a link, URL fragment, or persistent browser storage.
      await window.navigator.clipboard.writeText(JSON.stringify({origin:window.location.origin,
        attemptId,pairSecret:session.pairSecret,expiresAt:session.expiresAt,username:session.username}));
      if (active.current && !settled.current && currentAttempt.current === attemptId) setCopied(true);
    } catch {
      if (active.current && !settled.current && currentAttempt.current === attemptId)
        setCopyError('瀏覽器未允許複製，請在 Chrome 或 Safari 開啟本站後再試。');
    }
  };
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent showCloseButton={false}
      onEscapeKeyDown={event => { event.preventDefault(); close(); }}
      onInteractOutside={event => event.preventDefault()}
      className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-xl overflow-y-auto border-[#b89350]/50 bg-[#07121d] p-5 text-slate-100">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2">
          <DialogTitle className="text-lg text-[#f4d58f]">使用 TZ 登入星準</DialogTitle>
          <DialogDescription className="text-sm text-slate-200">請用「{session.username}」在 TZ 官方頁面登入，完成後由星準確認帳號。</DialogDescription>
        </div>
        <Button type="button" variant="outline" disabled={phase !== 'waiting'} onClick={close}
          className="shrink-0 border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10 hover:text-white">{phase === 'cancelling' ? '取消中…' : '取消'}</Button>
      </div>
      <p className="rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">提供電腦 Chrome 與 iPhone Safari 助手測試版；手機流程尚待真機驗收。</p>
      <ol className="space-y-4 text-sm leading-6">
        <li><span className="font-semibold text-[#f4d58f]">1. 安裝對應裝置的助手</span>
          <p className="text-slate-300">電腦：下載並解壓縮，在 Chrome「管理擴充功能」開啟「開發人員模式」，再選「載入未封裝項目」。</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button asChild variant="outline" className="border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10 hover:text-white"><a href="/tz-login-helper.zip" download>電腦 Chrome 助手</a></Button>
            <Button asChild variant="outline" className="border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10 hover:text-white"><a href="/tz-login-safari.user.js" target="_blank" rel="noopener noreferrer">iPhone Safari 助手</a></Button>
          </div>
          <p className="mt-2 text-slate-300">iPhone：先安裝 <a href="https://apps.apple.com/tw/app/userscripts/id1463298887" target="_blank" rel="noopener noreferrer" className="text-[#f4d58f] underline underline-offset-2">Userscripts</a>，再用 Safari 開啟上方星準助手，從 Userscripts 選單安裝，僅允許在 TZ 網站執行。</p>
        </li>
        <li><span className="font-semibold text-[#f4d58f]">2. 複製本次配對資料</span>
          <p className="text-slate-300">複製後前往 TZ，依裝置貼入助手。資料三分鐘內有效，請只交給自己的星準助手。</p>
          <Button type="button" onClick={copyPairing} disabled={phase !== 'waiting'} className="mt-2 bg-[#d7ad59] text-slate-950 hover:bg-[#edc77d]">{copied ? '已複製配對資料' : '複製配對資料'}</Button>
          {copyError && <p role="alert" className="mt-2 text-amber-200">{copyError}</p>}
        </li>
        <li><span className="font-semibold text-[#f4d58f]">3. 前往 TZ，貼上配對並登入</span>
          <p className="text-slate-300">保留此星準分頁。Chrome 在擴充功能助手貼上資料；iPhone 在 TZ 頁面的「星準交接」面板貼上資料。本人完成官方驗證與登入後，依助手提示連接，再回到此頁。</p>
          <Button asChild className="mt-2 bg-[#d7ad59] text-slate-950 hover:bg-[#edc77d]"><a href="https://www.tz6868.com/login?id=login" target="_blank" rel="noopener noreferrer">開啟 TZ 官方登入</a></Button>
        </li>
      </ol>
      <p role="status" aria-live="polite" className="text-sm text-[#f4d58f]">{
        phase === 'completing' ? '帳號已確認，正在登入星準…'
          : phase === 'cancelling' ? '正在取消本次配對…' : '等待 TZ 登入與助手連接…'
      }</p>
    </DialogContent>
  </Dialog>;
}
