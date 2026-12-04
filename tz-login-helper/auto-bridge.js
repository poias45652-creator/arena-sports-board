// Test-only, isolated-world bridge. No credentials persist beyond this document.
(() => {
  const origin = 'https://xingzhun-tz-handoff-test.onrender.com';
  const channel = 'xingzhun-tz-handoff';
  const loginPath = () => ['/', '/login'].includes(location.pathname);
  if (window !== window.top || location.origin !== origin || !loginPath()) return;
  let gestureUntil = 0, active, disposed = false;
  const post = (type, requestId, extra = {}) => {
    if (!disposed) window.postMessage({channel, version: 2, source: 'extension', type, requestId, ...extra}, origin);
  };
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value);
  const validAttempt = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  function schema(value) {
    if (!value || typeof value !== 'object' || value.channel !== channel || value.version !== 2 || value.source !== 'page' || !validId(value.requestId)) return false;
    const fields = ['channel', 'requestId', 'source', 'type', 'version'];
    if (value.type === 'start') fields.push('pair');
    else if (value.type === 'cancel') fields.push('attemptId');
    else if (value.type !== 'probe') return false;
    return Object.keys(value).sort().join(',') === fields.sort().join(',');
  }
  document.addEventListener('click', event => {
    if (disposed || active || !event.isTrusted || !loginPath()) return;
    const button = event.target?.closest?.('button#tz-handoff-auto-start');
    if (button && !button.disabled && button.ownerDocument === document) gestureUntil = Date.now() + 45000;
  }, true);
  window.addEventListener('message', async event => {
    if (disposed || window !== window.top || location.origin !== origin || !loginPath()
        || event.source !== window || event.origin !== origin || !schema(event.data)) return;
    const message = event.data;
    if (message.type === 'probe') return post('ready', message.requestId, {features: ['auto_pair'], extensionVersion: '0.2.0'});
    if (message.type === 'cancel') {
      if (!active || message.attemptId !== active.attemptId || message.requestId !== active.requestId) return;
      const job = active; active = undefined; job.cancelled = true;
      chrome.runtime.sendMessage({type: 'auto-cancel', attemptId: job.attemptId}).catch(() => {});
      return post('status', job.requestId, {attemptId: job.attemptId, status: 'cancelled'});
    }
    const authorized = gestureUntil > Date.now(); gestureUntil = 0;
    if (!authorized || active || !validAttempt(message.pair?.attemptId)) return post('error', message.requestId, {code: 'gesture_required'});
    const job = {attemptId: message.pair.attemptId, requestId: message.requestId, cancelled: false}; active = job;
    try {
      const result = await chrome.runtime.sendMessage({type: 'auto-start', pair: message.pair, requestId: message.requestId});
      if (disposed || job.cancelled) {
        chrome.runtime.sendMessage({type: 'auto-cancel', attemptId: job.attemptId}).catch(() => {});
        return;
      }
      if (active !== job || job.finished) return;
      if (!result?.started) { active = undefined; return post('error', job.requestId, {code: 'start_failed'}); }
      post('started', job.requestId, {attemptId: job.attemptId});
    } catch { if (!disposed && active === job) { active = undefined; post('error', job.requestId, {code: 'helper_unavailable'}); } }
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (disposed || sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('monitor.html')
        || message?.type !== 'auto-status' || !active || message.attemptId !== active.attemptId
        || !['waiting', 'submitting', 'ready', 'cancelled', 'expired', 'failed'].includes(message.status)) return;
    post('status', active.requestId, {attemptId: active.attemptId, status: message.status});
    if (['ready', 'cancelled', 'expired', 'failed'].includes(message.status)) { active.finished = true; active = undefined; }
  });
  window.addEventListener('pagehide', () => {
    disposed = true; gestureUntil = 0;
    if (active) {
      active.cancelled = true;
      chrome.runtime.sendMessage({type: 'auto-cancel', attemptId: active.attemptId}).catch(() => {});
      active = undefined;
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && window === window.top && location.origin === origin && loginPath()) {
      active = undefined; gestureUntil = 0; disposed = false;
    }
  });
})();
