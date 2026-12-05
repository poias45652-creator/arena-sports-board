import {MOBILE_BOOKMARK_VERSION} from './mobile-version.js';
const TZ_ORIGIN = 'https://www.tz6868.com';
const OWNER_ORIGIN = 'https://arena-sports-board.onrender.com';
const CHANNEL = 'xingzhun-tz-bookmark';

// A page-world controller. Its only credential transfer is the normal login
// response sent to the fixed, captured owner window via postMessage until that
// exact paired window acknowledges receipt. Nothing is persisted in storage.
export function createMobileBookmarkRuntime({win, doc, observe, cancelObserve, timers = {setTimeout: win.setTimeout.bind(win), clearTimeout: win.clearTimeout.bind(win)}, now = () => Date.now()}) {
  if (win !== win.top || win.location.origin !== TZ_ORIGIN) return null;
  const hostId = 'xz-tz-bookmark-v1';
  const previous = doc.getElementById(hostId);
  if (previous && previous.getAttribute('data-state') !== 'done') return null;
  previous?.remove();
  const host = doc.createElement('div'); host.id = hostId; host.setAttribute('data-state', 'active'); host.setAttribute('data-bookmark-version', MOBILE_BOOKMARK_VERSION);
  const shadow = host.attachShadow({mode: 'closed'});
  const style = doc.createElement('style');
  style.textContent = ':host{all:initial;position:fixed;top:calc(env(safe-area-inset-top,0px) + 8px);right:8px;z-index:2147483647;width:max-content;max-width:calc(100vw - 16px);font:15px system-ui;color:#fff}[hidden]{display:none!important}section{box-sizing:border-box;width:min(330px,calc(100vw - 16px));max-height:min(65vh,calc(100vh - env(safe-area-inset-top,0px) - 72px));overflow:auto;overscroll-behavior:contain;margin-top:8px;background:#081723;border:1px solid #d5b467;border-radius:12px;padding:16px;box-shadow:0 4px 24px #0008}h2{font-size:18px;color:#e7c478;margin:0 0 12px}p{line-height:1.6;overflow-wrap:anywhere;white-space:pre-wrap}button{box-sizing:border-box;width:100%;min-height:44px;margin-top:8px;padding:10px;border:0;border-radius:7px;background:#e7c478;color:#1e190d;font:600 15px system-ui;cursor:pointer}button:disabled{opacity:.5}button.trigger{display:block;width:auto;max-width:100%;margin:0 0 0 auto;padding:10px 12px;box-shadow:0 2px 12px #0006}button:focus-visible{outline:2px solid #fff;outline-offset:2px}.hint{font-size:12px;color:#c9d2da;margin:10px 0 0}';
  shadow.appendChild(style);
  const toggle = doc.createElement('button'); toggle.id = 'toggle'; toggle.type = 'button'; toggle.setAttribute('class', 'trigger');
  toggle.textContent = '星準｜連線中'; toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', 'xz-tz-mobile-details'); toggle.setAttribute('aria-live', 'polite'); shadow.appendChild(toggle);
  const panel = doc.createElement('section'); panel.id = 'xz-tz-mobile-details'; panel.hidden = true; shadow.appendChild(panel);
  const title = doc.createElement('h2'); title.textContent = '星準正式手機書籤登入'; panel.appendChild(title);
  const identity = doc.createElement('p'); identity.id = 'identity'; identity.textContent = '接回：' + OWNER_ORIGIN; panel.appendChild(identity);
  const status = doc.createElement('p'); status.id = 'status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.textContent = '正在連接原星準分頁。'; panel.appendChild(status);
  const cancel = doc.createElement('button'); cancel.id = 'cancel'; cancel.type = 'button'; cancel.textContent = '取消這次交接'; panel.appendChild(cancel);
  const back = doc.createElement('button'); back.id = 'back'; back.type = 'button'; back.textContent = '回到原星準分頁'; panel.appendChild(back);
  const collapse = doc.createElement('button'); collapse.id = 'collapse'; collapse.type = 'button'; collapse.textContent = '收合'; panel.appendChild(collapse);
  const hint = doc.createElement('p'); hint.id = 'collapse-hint'; hint.setAttribute('class', 'hint'); hint.textContent = '收合後仍會持續連線，不會取消本次登入。'; panel.appendChild(hint);
  (doc.body || doc.documentElement).appendChild(host);
  function setExpanded(expanded) { panel.hidden = !expanded; toggle.setAttribute('aria-expanded', String(expanded)); }
  toggle.addEventListener('click', event => { if (event.isTrusted) setExpanded(panel.hidden); });
  collapse.addEventListener('click', event => { if (event.isTrusted) setExpanded(false); });

  let ownerWindow, clientNonce, ownerNonce, pinnedOwnerNonce, context, phase = 'hello', timer, receiptTimer, captured, loginConfirmed = false;
  const noncePattern = /^[a-f0-9]{32}$/;
  function exact(value, keys) { return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(','); }
  function usablePeer(peer) { try { return !!peer && peer !== win && !peer.closed && typeof peer.postMessage === 'function'; } catch { return false; } }
  function post(type, extra = {}) {
    ownerWindow.postMessage({channel: CHANNEL, version: 1, source: 'bookmark', type, clientNonce, ...extra}, OWNER_ORIGIN);
  }
  function clearPendingLogin() {
    timers.clearTimeout(receiptTimer); receiptTimer = undefined;
    if (captured) captured.token = undefined;
    captured = undefined;
  }
  function sendCapturedLogin() {
    if (phase !== 'sent' || !captured?.token || !context) return;
    if (now() >= context.expiresAt) return finish('expired');
    try { post('login', {ownerNonce, attemptId: context.attemptId, token: captured.token}); }
    catch { finish('observer_unavailable'); return; }
    if (phase === 'sent' && captured?.token) receiptTimer = timers.setTimeout(sendCapturedLogin, Math.min(2000, context.expiresAt - now()));
  }
  function stopObservers() {
    timers.clearTimeout(timer); timer = undefined;
    clearPendingLogin();
    win.removeEventListener('message', onMessage); win.removeEventListener('pagehide', onPagehide);
    if (context) try { cancelObserve(context.attemptId); } catch {}
  }
  function finish(code, notify = true, success = false) {
    if (phase === 'done') return;
    const attemptId = context?.attemptId || null;
    phase = 'done'; stopObservers();
    if (notify && ownerNonce) try { post('error', {ownerNonce, attemptId, code}); } catch {}
    context = undefined; ownerNonce = undefined; clientNonce = undefined;
    host.setAttribute('data-state', 'done'); cancel.disabled = true;
    hint.textContent = success ? '已送交登入結果；收合只會隱藏這個訊息。' : '本次連線已結束；收合只會隱藏訊息，請回星準重新開始。';
    if (!usablePeer(ownerWindow)) back.textContent = '回星準重新開始';
    toggle.textContent = success ? '星準｜查看結果' : code === 'cancelled' ? '星準｜已取消' : code === 'expired' ? '星準｜已逾時' : '星準｜查看訊息';
    setExpanded(!success && code !== 'cancelled');
    status.textContent = success ? '已送交星準，請回原分頁查看登入結果。'
      : code === 'cancelled' ? '已取消這次交接。請回星準重新開始。'
      : code === 'expired' ? '配對已過期，請回星準重新開始。'
      : code === 'account_mismatch' ? '登入帳號與這次配對不符。請回星準重新開始。'
      : code === 'no_active_attempt' ? '原星準目前沒有等待中的登入。若原頁已顯示登入完成，無須重登；否則請回星準重新開始。'
      : code === 'wrong_tab' ? '這不是本次登入開啟的 TZ 分頁。請改用星準這次新開的 TZ 分頁，再點書籤。'
      : code === 'already_connected' ? '這次登入已建立連線，無法再次配對。請回原星準查看進度，或取消後重新開始。'
      : code === 'no_owner' ? '無法連回原星準分頁。若剛從 App 內的 TZ 按指南針切換瀏覽器，請在 Safari 開啟正式星準手機登入頁，重新開始；不要在 TZ 才切換瀏覽器。'
      : code === 'handshake_timeout' ? '原星準分頁未回應完整配對資料。請先在 Safari 開啟正式星準並重新開始，保留星準分頁，再使用它新開的 TZ 分頁。'
      : '書籤交接未完成，請回星準手機登入頁重新開始。';
  }
  function schedule(ms, code) { timers.clearTimeout(timer); timer = timers.setTimeout(() => finish(code), Math.max(0, ms)); }
  function onPagehide() {
    // A successful token already posted to the owner is not retractable.
    // Do not cancel the owner's verification merely because TZ navigates.
    const sent = phase === 'sent'; finish('page_closed', !sent); host.remove();
  }
  async function arm(value) {
    if (!exact(value, ['attemptId', 'username', 'expiresAt']) || typeof value.attemptId !== 'string' || !/^[a-f0-9]{64}$/.test(value.attemptId)
      || typeof value.username !== 'string' || !value.username.trim() || value.username.length > 128 || /[\x00-\x1f\x7f]/.test(value.username)
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now() || value.expiresAt > now() + 180000) return finish('invalid_response');
    context = {attemptId: value.attemptId, username: value.username.trim(), expiresAt: value.expiresAt}; phase = 'waiting';
    schedule(context.expiresAt - now(), 'expired');
    identity.textContent = '本人帳號：' + context.username + '\n接回：' + OWNER_ORIGIN;
    try {
      const pending = observe(context);
      // observeOfficialLogin installs its wrapper synchronously before returning.
      if (win.__xzOfficialLoginObserverV1?.attemptId !== context.attemptId) {
        Promise.resolve(pending).catch(() => {}); return finish('observer_unavailable');
      }
      status.textContent = '已就緒。請親自在 TZ 完成人機驗證並登入。';
      toggle.textContent = '星準｜已就緒'; setExpanded(false);
      post('armed', {ownerNonce, attemptId: context.attemptId});
      captured = await pending;
      if (phase !== 'waiting') { if (captured) captured.token = undefined; captured = undefined; return; }
      if (now() >= context.expiresAt) return finish('expired');
      if (!captured?.token) {
        const errors = ['account_mismatch', 'official_login_failed', 'observer_unavailable', 'invalid_response', 'expired', 'page_closed', 'cancelled'];
        return finish(errors.includes(captured?.error) ? captured.error : 'invalid_response');
      }
      if (typeof captured.token !== 'string' || captured.token.length > 3000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(captured.token)) return finish('invalid_response');
      phase = 'sent'; cancel.disabled = true; toggle.textContent = '星準｜核實中';
      status.textContent = '正在送交原星準分頁，等待收到確認。';
      sendCapturedLogin();
    } catch { finish('observer_unavailable'); }
  }
  function onMessage(event) {
    // Some mobile navigations clear the child's opener while the original
    // owner still retains its captured WindowProxy. A probe shares no attempt
    // context; the owner's receive handler must still verify this exact popup
    // before sharing any attempt context. Bind once, then require
    // the same source and probe nonce through the existing handshake.
    if (phase === 'hello' && !ownerWindow && event.origin === OWNER_ORIGIN) {
      const value = event.data;
      if (exact(value, ['channel', 'version', 'source', 'type', 'ownerNonce'])
        && value.channel === CHANNEL && value.version === 1 && value.source === 'owner' && value.type === 'probe'
        && typeof value.ownerNonce === 'string' && noncePattern.test(value.ownerNonce) && usablePeer(event.source)) {
        ownerWindow = event.source; pinnedOwnerNonce = value.ownerNonce;
        back.textContent = '回到原星準分頁'; toggle.textContent = '星準｜連線中'; status.textContent = '已找到原星準分頁，正在確認本次連線。';
        try { post('hello'); } catch { finish('handshake_timeout', false); }
      }
      return;
    }
    if (phase === 'done' || event.source !== ownerWindow || event.origin !== OWNER_ORIGIN) return;
    const value = event.data, base = ['channel', 'version', 'source', 'type', 'clientNonce', 'ownerNonce'];
    if (!value || value.channel !== CHANNEL || value.version !== 1 || value.source !== 'owner'
      || value.clientNonce !== clientNonce || typeof value.ownerNonce !== 'string' || !noncePattern.test(value.ownerNonce)
      || (pinnedOwnerNonce && value.ownerNonce !== pinnedOwnerNonce)) return;
    if (value.type === 'unavailable' && phase === 'hello' && exact(value, [...base, 'code'])
      && ['no_active_attempt', 'wrong_tab', 'expired', 'already_connected'].includes(value.code)) {
      finish(value.code, false); return;
    }
    if (value.type === 'challenge' && phase === 'hello' && exact(value, base)) {
      ownerNonce = value.ownerNonce; phase = 'ready';
      status.textContent = '已連上星準，正在準備本次登入。';
      try { post('ready', {ownerNonce}); } catch { finish('handshake_timeout', false); }
      return;
    }
    if (!ownerNonce || value.ownerNonce !== ownerNonce) return;
    if (value.type === 'start' && phase === 'ready' && exact(value, [...base, 'publicContext'])) { void arm(value.publicContext); return; }
    if (value.type === 'cancel' && exact(value, [...base, 'attemptId']) && value.attemptId === (context?.attemptId || null)) { finish('cancelled', false); return; }
    if (value.type === 'result' && phase === 'sent' && exact(value, [...base, 'attemptId', 'status'])
      && value.attemptId === context?.attemptId && ['received', 'ready', 'signed_in', 'failed'].includes(value.status)) {
      clearPendingLogin();
      if (value.status === 'received') { status.textContent = '星準已收到登入結果，正在核實。'; return; }
      if (value.status === 'ready') { status.textContent = '星準已核實，正在完成原分頁登入。'; return; }
      const success = value.status === 'signed_in';
      if (success) {
        // Receipt only: the owner has already completed and independently
        // verified the session. Send no URL or credential in this acknowledgement.
        loginConfirmed = true;
        try { post('returning', {ownerNonce, attemptId: context.attemptId}); } catch {}
      }
      finish('invalid_response', false, success);
      if (success) {
        back.textContent = '返回星準'; toggle.textContent = '星準｜已登入';
        status.textContent = '星準已完成登入，正在返回。';
        try { win.location.assign(OWNER_ORIGIN + '/platforms'); } catch { try { ownerWindow.focus(); } catch {} }
      }
    }
  }
  cancel.addEventListener('click', event => { if (event.isTrusted && phase !== 'sent') finish('cancelled'); });
  back.addEventListener('click', event => {
    if (!event.isTrusted) return;
    if (loginConfirmed) { try { win.location.assign(OWNER_ORIGIN + '/platforms'); } catch {} return; }
    if (usablePeer(ownerWindow)) { try { ownerWindow.focus(); return; } catch {} }
    try { win.location.assign(OWNER_ORIGIN + '/login?mobile=1'); } catch {}
  });
  try { if (usablePeer(win.opener)) ownerWindow = win.opener; } catch {}
  try {
    clientNonce = [...win.crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    win.addEventListener('message', onMessage); win.addEventListener('pagehide', onPagehide);
    timer = timers.setTimeout(() => finish(ownerWindow ? 'handshake_timeout' : 'no_owner'), 45000);
    if (ownerWindow) post('hello');
    else {
      status.textContent = '尚未找到原星準分頁，最多嘗試連線 45 秒。若剛從 App 內的 TZ 按指南針切到瀏覽器，請按下方「回星準重新開始」，在 Safari 從正式星準重新登入；不要在 TZ 才切換瀏覽器。';
      back.textContent = '回星準重新開始'; toggle.textContent = '星準｜檢查連線'; setExpanded(true);
    }
  } catch { finish(ownerWindow ? 'handshake_timeout' : 'no_owner', false); }
  return {cancel: () => finish('cancelled')};
}
