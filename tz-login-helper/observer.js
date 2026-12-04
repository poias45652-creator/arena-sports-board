// This function is serialized into the official page's MAIN world. Keep it
// self-contained. Never pass pairing secrets, service keys, or passwords here.
export function observeOfficialLogin({attemptId, username, expiresAt}) {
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

export function cancelOfficialLogin(attemptId) {
  const control = window.__xzOfficialLoginObserverV1;
  if (control?.attemptId === attemptId && typeof control.cancel === 'function') control.cancel();
}
