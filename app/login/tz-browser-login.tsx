'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';

export type BrowserLoginSession = {
  attemptId: string;
  username: string;
  viewUrl: string;
  expiresAt: number;
};
export type LoginResult = {
  signedIn: true;
  source?: string;
  isAdmin?: boolean;
  platforms?: boolean;
  accessMode?: string;
};

type Props = {
  session: BrowserLoginSession;
  onComplete: (result: LoginResult) => Promise<void>;
  onCancel: () => void;
  onError: (message: string) => void;
};

const endpoint = '/api/tz-browser-login';

export default function TzBrowserLogin({session,onComplete,onCancel,onError}: Props) {
  const [phase,setPhase] = useState<'waiting'|'completing'|'cancelling'>('waiting');
  const [loaded,setLoaded] = useState(false);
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
      if (!response.ok && response.status !== 410) throw new Error('未能確認取消結果，請重新整理後再試。');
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
        // Only the server's status can trigger completion. No iframe messages,
        // page text or client-supplied provider credentials are trusted.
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
    if (remaining <= 0) void cancel('TZ 驗證已逾時，請重新開始。');
    else {
      expiryTimer = setTimeout(() => { void cancel('TZ 驗證已逾時，請重新開始。'); },remaining);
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
      if (event.persisted && cancelledOnHide) callbacks.current.onError('驗證已中斷，請重新開始。');
    };
    window.addEventListener('pagehide',onPageHide);
    window.addEventListener('pageshow',onPageShow);
    return () => {
      disposed = true;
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
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent showCloseButton={false}
      onEscapeKeyDown={event => { event.preventDefault(); close(); }}
      onInteractOutside={event => event.preventDefault()}
      className="flex h-[min(90dvh,52rem)] w-[calc(100%-1rem)] max-w-[calc(100%-1rem)] flex-col gap-3 overflow-hidden border-[#b89350]/50 bg-[#07121d] p-3 text-slate-100 sm:max-w-4xl sm:p-5">
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <DialogTitle className="text-lg text-[#f4d58f]">TZ 驗證登入</DialogTitle>
          <DialogDescription className="text-sm text-slate-200">請在下方 TZ 畫面完成驗證，並以「{session.username}」登入。</DialogDescription>
        </div>
        <Button type="button" variant="outline" disabled={phase !== 'waiting'} onClick={close}
          className="shrink-0 border-[#b89350]/60 bg-transparent text-slate-100 hover:bg-white/10 hover:text-white">{phase === 'cancelling' ? '取消中…' : '取消'}</Button>
      </div>
      <p role="status" aria-live="polite" className="shrink-0 text-sm text-[#f4d58f]">{
        phase === 'completing' ? '驗證完成，正在登入星準…'
          : phase === 'cancelling' ? '正在取消這次驗證…'
            : loaded ? '登入成功後會自動返回星準。' : '正在載入 TZ 登入畫面…'
      }</p>
      <iframe src={session.viewUrl} title="TZ 官方登入畫面" onLoad={() => setLoaded(true)}
        onError={() => { void finish.current?.('TZ 登入畫面無法載入，請重新嘗試。'); }}
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin"
        className={`min-h-0 w-full flex-1 rounded-lg border border-white/10 bg-black${phase !== 'waiting' ? ' pointer-events-none' : ''}`} />
    </DialogContent>
  </Dialog>;
}
