type LoginSettings = {
  signedIn?: boolean;
  username?: string;
  turnstileRequired: boolean;
  turnstileSiteKey: string;
  tzHandoffLoginEnabled?: boolean;
  tzBrowserLoginEnabled?: boolean;
};

type LoginCallbacks = {
  onSettings: (settings: LoginSettings) => void;
  onUnavailable: () => void;
  canResumePortal: () => boolean;
  openPortal: () => void;
};

export function watchLoginConnection(win: Window, callbacks: LoginCallbacks) {
  let stopped = false;
  let configured = false;
  let retryTimer: number | undefined;
  let triedAutomaticRetry = false;
  let redirected = false;
  const requests = new Map<'settings'|'portal', AbortController>();

  async function request(kind: 'settings'|'portal') {
    if (stopped || requests.has(kind) || (kind === 'settings' ? configured : redirected || !callbacks.canResumePortal())) return;
    const controller = new AbortController();
    requests.set(kind, controller);
    const deadline = win.setTimeout(() => controller.abort(), 12000);
    try {
      const init: RequestInit = {cache:'no-store', credentials:'same-origin', signal:controller.signal};
      if (kind === 'portal') {
        // Check the protected selector itself, including table-only accounts. A sign-in redirect is not success.
        const response = await fetch('/platforms', {...init, method:'HEAD', redirect:'manual'});
        if (!stopped && !controller.signal.aborted && !response.redirected && response.status === 200 &&
            response.headers.get('content-type')?.split(';')[0].trim() === 'text/html' &&
            win.document?.visibilityState !== 'hidden' && callbacks.canResumePortal()) {
          redirected = true;
          callbacks.openPortal();
        }
        return;
      }
      const response = await fetch('/api/session', init);
      if (!response.ok) throw new Error('login settings unavailable');
      const settings = await response.json();
      if (typeof settings?.turnstileRequired !== 'boolean' ||
          (settings.turnstileRequired && !settings.turnstileSiteKey?.trim?.())) throw new Error('incomplete login settings');
      if (stopped || controller.signal.aborted) return;
      configured = true;
      callbacks.onSettings(settings);
    } catch {
      if (!stopped && kind === 'settings') {
        callbacks.onUnavailable();
        if (!triedAutomaticRetry) {
          triedAutomaticRetry = true;
          retryTimer = win.setTimeout(reload, 2000);
        }
      }
    } finally {
      win.clearTimeout(deadline);
      requests.delete(kind);
    }
  }

  function reload() {
    if (retryTimer !== undefined) win.clearTimeout(retryTimer);
    retryTimer = undefined;
    void request('settings');
  }
  const doc = win.document;
  let wasHidden = doc?.visibilityState === 'hidden';
  function visible() {
    if (doc?.visibilityState === 'hidden') { wasHidden = true; return; }
    reload();
    if (wasHidden) {
      wasHidden = false;
      void request('portal');
    }
  }
  function restored(event: PageTransitionEvent) {
    if (doc?.visibilityState === 'hidden') return;
    reload();
    if (event.persisted) void request('portal');
  }
  doc?.addEventListener('visibilitychange', visible);
  win.addEventListener('pageshow', restored);
  win.addEventListener('online', reload);
  reload();
  return {
    reload,
    dispose() {
      stopped = true;
      if (retryTimer !== undefined) win.clearTimeout(retryTimer);
      for (const controller of requests.values()) controller.abort();
      doc?.removeEventListener('visibilitychange', visible);
      win.removeEventListener('pageshow', restored);
      win.removeEventListener('online', reload);
    },
  };
}
