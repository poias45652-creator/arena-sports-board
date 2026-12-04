// This controller runs in the TZ page world. Closed shadow DOM helps avoid
// accidental page/UI collisions; it is not a separate security world.
export function mountSafariHandoff({observe, cancelObserve, submit, validate, doc = document, win = window}) {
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
