// ==UserScript==
// @name         星準 TZ 登入交接（手機測試版）
// @namespace    https://arena-sports-board.onrender.com/
// @version      0.1.0
// @description  經本人明確啟用，交接這次 TZ 正常登入結果；不代填帳密或操作人機驗證。
// @match        https://www.tz6868.com/*
// @noframes
// @run-at       document-idle
// @inject-into  page
// @grant        none
// ==/UserScript==

(function () {
"use strict";
// Built from tz-login-helper sources. No remote dependencies or GM APIs.
const ALLOWED_ORIGINS = Object.freeze(["https://arena-sports-board.onrender.com"]);
function validatePairing(value, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).sort().join(',') !== 'attemptId,expiresAt,origin,pairSecret,username') throw Error('invalid_pairing');
  if (!ALLOWED_ORIGINS.includes(value.origin)
      || typeof value.attemptId !== 'string' || !/^[a-f0-9]{64}$/.test(value.attemptId)
      || typeof value.pairSecret !== 'string' || !/^[a-f0-9]{64}$/.test(value.pairSecret)
      || typeof value.username !== 'string' || !value.username.trim() || value.username.length > 128 || /[\x00-\x1f\x7f]/.test(value.username)
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now || value.expiresAt > now + 180000) throw Error('invalid_pairing');
  return {...value, username: value.username.trim()};
}

function observeOfficialLogin({attemptId, username, expiresAt}) {
  const origin = 'https://www.tz6868.com';
  const endpoint = origin + '/api/v2/login';
  const key = '__xzOfficialLoginObserverV1';
  const now = Date.now();
  if (window !== window.top || location.origin !== origin) return Promise.resolve({error: 'wrong_page'});
  if (typeof attemptId !== 'string' || typeof username !== 'string' || !username.trim()
      || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 180000) return Promise.resolve({error: 'expired'});
  if (window[key]) return Promise.resolve({error: 'already_waiting'});
  return new Promise(resolve => {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalFetch = window.fetch;
    const tracked = new Map();
    const readers = new Set();
    let stopped = false;
    let timer;
    const control = {attemptId, cancel: () => finish({error: 'cancelled'})};
    function finish(result) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('pagehide', pagehide);
      if (XMLHttpRequest.prototype.open === wrappedOpen) XMLHttpRequest.prototype.open = originalOpen;
      if (window.fetch === wrappedFetch) window.fetch = originalFetch;
      for (const [xhr, listener] of tracked) xhr.removeEventListener('loadend', listener);
      tracked.clear();
      for (const reader of readers) { try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {} }
      readers.clear();
      if (window[key] === control) delete window[key];
      resolve(result);
    }
    function pagehide() { finish({error: 'page_closed'}); }
    function matches(method, url) {
      try { return String(method).toUpperCase() === 'POST' && new URL(url, location.href).href === endpoint; }
      catch { return false; }
    }
    function accept(payload) {
      if (stopped) return;
      if (Date.now() >= expiresAt) return finish({error: 'expired'});
      if (!payload || String(payload.code) !== '200' || !payload.data) return finish({error: 'official_login_failed'});
      const data = payload.data;
      if (typeof data.username !== 'string' || data.username.trim().toLowerCase() !== username.trim().toLowerCase()) return finish({error: 'account_mismatch'});
      if (typeof data.token !== 'string' || data.token.length > 3000
          || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(data.token)) return finish({error: 'invalid_response'});
      // No device identifier is guessed. The official response has no device_id.
      // The server must decide how to preserve an existing verified binding.
      finish({token: data.token});
    }
    function detach(xhr) {
      const listener = tracked.get(xhr);
      if (listener) xhr.removeEventListener('loadend', listener);
      tracked.delete(xhr);
    }
    function wrappedOpen(...args) {
      detach(this);
      const result = Reflect.apply(originalOpen, this, args);
      if (!stopped && matches(args[0], args[1])) {
        const xhr = this;
        const listener = () => {
          detach(xhr);
          if (stopped) return;
          try {
            if (xhr.responseURL !== endpoint || xhr.status !== 200) return finish({error: 'official_login_failed'});
            if (xhr.responseType === 'json') return accept(xhr.response);
            if (xhr.responseType !== '' && xhr.responseType !== 'text') return finish({error: 'invalid_response'});
            const text = xhr.responseText;
            if (typeof text !== 'string' || text.length > 65536) return finish({error: 'invalid_response'});
            accept(JSON.parse(text));
          } catch { finish({error: 'invalid_response'}); }
        };
        tracked.set(xhr, listener);
        xhr.addEventListener('loadend', listener);
      }
      return result;
    }
    async function inspectFetch(response) {
      if (stopped) return;
      if (response.status !== 200 || response.url !== endpoint) return finish({error: 'official_login_failed'});
      let reader;
      try {
        const copy = response.clone();
        if (Number(copy.headers.get('Content-Length')) > 65536 || !copy.body) return finish({error: 'invalid_response'});
        reader = copy.body.getReader();
        readers.add(reader);
        const decoder = new TextDecoder();
        let text = '', size = 0;
        while (!stopped) {
          const chunk = await reader.read();
          if (stopped) return;
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 65536) return finish({error: 'invalid_response'});
          text += decoder.decode(chunk.value, {stream: true});
        }
        if (!stopped) accept(JSON.parse(text + decoder.decode()));
      } catch { if (!stopped) finish({error: 'invalid_response'}); }
      finally {
        if (reader) {
          readers.delete(reader);
          try { await reader.cancel(); } catch {}
        }
      }
    }
    function wrappedFetch(...args) {
      let selected = false;
      try {
        const input = args[0], options = args[1];
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
        selected = matches(options?.method || input?.method || 'GET', url);
      } catch {}
      const result = Reflect.apply(originalFetch, this, args);
      if (selected && !stopped) Promise.resolve(result).then(inspectFetch, () => finish({error: 'official_login_failed'}));
      return result;
    }
    try {
      Object.defineProperty(window, key, {value: control, configurable: true});
      XMLHttpRequest.prototype.open = wrappedOpen;
      if (typeof originalFetch === 'function') window.fetch = wrappedFetch;
      window.addEventListener('pagehide', pagehide, {once: true});
      timer = setTimeout(() => finish({error: 'expired'}), Math.min(180000, expiresAt - now));
    } catch { finish({error: 'observer_unavailable'}); }
  });
}

function cancelOfficialLogin(attemptId) {
  const control = window.__xzOfficialLoginObserverV1;
  if (control?.attemptId === attemptId && typeof control.cancel === 'function') control.cancel();
}

async function submitOfficialLogin(pair, token) {
  const allowedOrigin = 'https://arena-sports-board.onrender.com';
  if (window !== window.top || location.origin !== 'https://www.tz6868.com'
      || pair?.origin !== allowedOrigin || !/^[a-f0-9]{64}$/.test(pair?.attemptId || '')
      || !/^[a-f0-9]{64}$/.test(pair?.pairSecret || '')
      || !Number.isSafeInteger(pair?.expiresAt) || pair.expiresAt <= Date.now()
      || typeof token !== 'string' || token.length > 3000
      || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return {error: 'expired'};
  let reader;
  try {
    const response = await fetch(allowedOrigin + '/api/tz-handoff/submit', {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(25000), headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
      body: JSON.stringify({attemptId: pair.attemptId, pairSecret: pair.pairSecret, token})
    });
    if (response.status !== 200 || Number(response.headers.get('Content-Length')) > 4096 || !response.body) return {error: 'submission_rejected'};
    reader = response.body.getReader();
    let size = 0, text = '';
    const decoder = new TextDecoder();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) return {error: 'submission_rejected'};
      text += decoder.decode(value, {stream: true});
    }
    const result = JSON.parse(text + decoder.decode());
    return result?.status === 'ready' ? {status: 'ready'} : {error: 'submission_rejected'};
  } catch { return {error: 'submission_unavailable'}; }
  finally {
    token = undefined;
    if (reader) try { await reader.cancel(); } catch {}
  }
}

function mountSafariHandoff({observe, cancelObserve, submit, validate, doc = document, win = window}) {
  const hostId = 'xz-tz-handoff-userscript-v1';
  if (win !== win.top || win.location.origin !== 'https://www.tz6868.com' || doc.getElementById(hostId)) return () => {};
  const host = doc.createElement('div');
  host.id = hostId;
  const shadow = host.attachShadow({mode: 'closed'});
  const style = doc.createElement('style');
  style.textContent = ':host{all:initial;position:fixed;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:2147483647;font:15px system-ui,-apple-system,sans-serif;color:#f7f7f7}section{box-sizing:border-box;width:min(340px,calc(100vw - 24px));max-height:75vh;overflow:auto;background:#081723;border:1px solid #d5b467;border-radius:14px;padding:16px;box-shadow:0 8px 35px #0008}h2{font-size:18px;color:#f0cf88;margin:0 0 12px}p{font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}label{display:block;margin:8px 0}textarea{box-sizing:border-box;width:100%;min-height:100px;border-radius:7px;border:1px solid #69808d;background:#142634;color:#fff;padding:9px;font:16px system-ui}button{box-sizing:border-box;width:100%;margin-top:9px;padding:11px;border:0;border-radius:8px;background:#e7c478;color:#1e190d;font:600 15px system-ui}button:disabled{opacity:.5}button.secondary{background:#263d50;color:#fff}[hidden]{display:none!important}#launcher{width:auto;max-width:90vw;box-shadow:0 3px 14px #0007}';
  shadow.appendChild(style);
  function element(tag, id, text) {
    const node = doc.createElement(tag);
    if (id) node.id = id;
    if (text) node.textContent = text;
    return node;
  }
  const launcher = element('button', 'launcher', '星準登入交接');
  const panel = element('section', 'panel'); panel.hidden = true;
  const heading = element('h2', '', '星準登入交接');
  const explanation = element('p', '', '測試版。僅在你啟用後，觀察這次 TZ 正常登入的成功回應，再交給星準核實。請勿貼帳密或登入憑證。');
  const label = element('label', '', '星準配對資料'); label.htmlFor = 'pairing';
  const input = element('textarea', 'pairing'); input.maxLength = 4096; input.autocomplete = 'off'; input.spellcheck = false;
  const prepare = element('button', 'prepare', '確認配對資料');
  const target = element('p', 'target'); target.hidden = true;
  const activate = element('button', 'activate', '啟用本次交接'); activate.hidden = true;
  const cancel = element('button', 'cancel', '取消並清除配對'); cancel.className = 'secondary'; cancel.hidden = true;
  const status = element('p', 'status', '尚未啟用，不會觀察登入。'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const collapse = element('button', 'collapse', '收合面板'); collapse.className = 'secondary';
  for (const node of [heading, explanation, label, input, prepare, target, activate, cancel, status, collapse]) panel.appendChild(node);
  shadow.appendChild(launcher); shadow.appendChild(panel);
  (doc.body || doc.documentElement).appendChild(host);

  let prepared, current, timer, disposed = false;
  const clearTimer = () => { if (timer !== undefined) win.clearTimeout(timer); timer = undefined; };
  function resetUI(message) {
    input.value = ''; input.hidden = false; label.hidden = false;
    prepare.hidden = false; prepare.disabled = false; activate.hidden = true; activate.disabled = false;
    cancel.hidden = true; cancel.disabled = false; target.textContent = ''; target.hidden = true;
    status.textContent = message; launcher.textContent = '星準登入交接';
  }
  function clear(message) {
    clearTimer();
    prepared = undefined;
    const job = current; current = undefined;
    if (job) {
      job.cancelled = true;
      job.pair = undefined;
      if (job.capture) job.capture.token = undefined;
      job.capture = undefined;
      try { cancelObserve(job.attemptId); } catch {}
    }
    resetUI(message);
  }
  function schedule(expiresAt) {
    clearTimer();
    timer = win.setTimeout(() => {
      clear('配對已過期，請回星準重新開始。');
      if (!disposed) panel.hidden = false;
    }, Math.min(180000, Math.max(0, expiresAt - Date.now())));
  }
  launcher.addEventListener('click', event => {
    if (!event.isTrusted || disposed) return;
    panel.hidden = !panel.hidden;
  });
  collapse.addEventListener('click', () => { panel.hidden = true; });
  prepare.addEventListener('click', event => {
    if (!event.isTrusted || disposed || current) return;
    try {
      if (input.value.length > 4096) throw Error();
      prepared = validate(JSON.parse(input.value));
      input.value = '';
      target.textContent = '接回網站：' + prepared.origin + '\n本人帳號：' + prepared.username;
      target.hidden = false; input.hidden = true; label.hidden = true; prepare.hidden = true;
      activate.hidden = false; cancel.hidden = false;
      status.textContent = '請確認上述網站與帳號。按下啟用後，成功登入憑證只會送至這個星準網站。';
      schedule(prepared.expiresAt);
    } catch { clear('配對資料無效或已過期，請回星準重新取得。'); }
  });
  cancel.addEventListener('click', () => {
    if (current?.phase === 'submitting') return;
    clear('已取消，配對資料已清除。');
  });
  activate.addEventListener('click', async event => {
    if (!event.isTrusted || disposed || current || !prepared) return;
    if (typeof win.AbortSignal?.timeout !== 'function') {
      clear('此 Safari 缺少交接所需功能，請更新 iOS 後再試。');
      return;
    }
    let job;
    try {
      const pair = validate(prepared); prepared = undefined;
      job = {pair, attemptId: pair.attemptId, phase: 'waiting', cancelled: false, capture: undefined};
      current = job;
      activate.hidden = true; prepare.hidden = true; cancel.hidden = false;
      status.textContent = '已啟用本次交接。請親自在 TZ 完成驗證並按登入；不會代填帳密或操作驗證。';
      launcher.textContent = '星準交接等待中'; panel.hidden = true;
      job.capture = await observe({attemptId: pair.attemptId, username: pair.username, expiresAt: pair.expiresAt});
      if (disposed || job.cancelled || current !== job) return;
      if (!job.capture?.token) {
        clear(job.capture?.error === 'account_mismatch' ? 'TZ 登入帳號與這次配對不符，已停止交接。' : '未取得本次成功登入結果，請回星準重新開始。');
        panel.hidden = false; return;
      }
      validate(job.pair);
      job.phase = 'submitting'; cancel.disabled = true;
      status.textContent = '正在把本次登入結果交給星準核實。'; launcher.textContent = '星準核實中';
      const outcome = await submit(job.pair, job.capture.token);
      if (disposed || job.cancelled || current !== job) return;
      clear(outcome?.status === 'ready' ? '已送回星準，請回到原星準登入頁完成登入。' : '交接未完成。連線或網站政策可能不允許這次請求，請回星準重新開始。');
      panel.hidden = false;
    } catch {
      if (!disposed && (!job || !job.cancelled) && (!job || current === job)) {
        clear('交接未完成，請確認 Safari 網站權限與連線，再回星準重新開始。');
        panel.hidden = false;
      }
    } finally {
      if (job?.capture) job.capture.token = undefined;
      if (job) { job.capture = undefined; job.pair = undefined; }
    }
  });
  function destroy() {
    if (disposed) return;
    disposed = true;
    clear('已停止交接。');
    win.removeEventListener('pagehide', destroy);
    host.remove();
  }
  win.addEventListener('pagehide', destroy, {once: true});
  return destroy;
}
mountSafariHandoff({observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin, submit: submitOfficialLogin, validate: validatePairing});
})();
