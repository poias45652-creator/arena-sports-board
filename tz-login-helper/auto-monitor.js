import {validatePairing} from './config.js';
import {observeOfficialLogin, cancelOfficialLogin} from './observer.js';
import {submitOfficialLogin} from './submit.js';
const APP_ORIGIN = 'https://xingzhun-tz-handoff-test.onrender.com';
const TZ_ORIGIN = 'https://www.tz6868.com';
const TZ_LOGIN = TZ_ORIGIN + '/login?id=login';

export function createAutoMonitor({api, ui, win, validate = validatePairing, timers = {setTimeout, clearTimeout}}) {
  let pair, owner, attemptId, target, tzTabId, capture, expiryTimer, ended = false;
  let waitingReject, waitingCleanup = () => {};
  const earlyCancels = [];
  function validOwnerSender(sender) {
    try {
      const url = new URL(sender.url);
      return sender.id === api.runtime.id && sender.frameId === 0 && typeof sender.documentId === 'string'
        && Number.isInteger(sender.tab?.id) && url.origin === APP_ORIGIN && ['/', '/login'].includes(url.pathname);
    } catch { return false; }
  }
  function sameOwner(sender) { return validOwnerSender(sender) && owner && sender.tab.id === owner.tabId && sender.documentId === owner.documentId; }
  async function ownerAlive() {
    if (!owner) return false;
    try {
      const tab = await api.tabs.get(owner.tabId);
      const tabURL = new URL(tab.url);
      if (tabURL.origin !== APP_ORIGIN || !['/', '/login'].includes(tabURL.pathname)) return false;
      const frames = await api.scripting.executeScript({target: {tabId: owner.tabId, documentIds: [owner.documentId]}, world: 'ISOLATED',
        func: function ownerIdentity() { return {origin: location.origin, pathname: location.pathname, main: window === window.top}; }});
      return frames[0]?.documentId === owner.documentId && frames[0]?.result?.origin === APP_ORIGIN
        && ['/', '/login'].includes(frames[0]?.result?.pathname) && frames[0].result.main === true;
    } catch { return false; }
  }
  async function notify(status) {
    if (!owner || !attemptId) return;
    try { await api.tabs.sendMessage(owner.tabId, {type: 'auto-status', attemptId, status}, {documentId: owner.documentId}); } catch {}
  }
  function detach() {
    timers.clearTimeout(expiryTimer); waitingCleanup(); waitingReject?.(Error('stopped')); waitingReject = undefined;
    api.tabs.onUpdated.removeListener(onUpdated); api.tabs.onRemoved.removeListener(onRemoved);
    api.runtime.onMessage.removeListener(onMessage); win.removeEventListener('pagehide', onPagehide);
    ui.cancel.disabled = true; ui.tz.disabled = true;
  }
  async function stop(reason = 'cancelled') {
    if (ended) return;
    ended = true; detach();
    if (capture) capture.token = undefined;
    pair = undefined;
    ui.status.textContent = reason === 'expired' ? '配對已過期，請回測試站重新開始。' : reason === 'failed' ? '交接未完成，請回測試站重新開始。' : '已停止這次交接。';
    await notify(reason);
    if (target && attemptId) try { await api.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}); } catch {}
  }
  function onPagehide() { void stop('cancelled'); }
  function onRemoved(tabId) { if (tabId === owner?.tabId || tabId === tzTabId) void stop('cancelled'); }
  function onUpdated(tabId, change) {
    if (ended) return;
    if (tabId === owner?.tabId && (change.status === 'loading' || (change.url && new URL(change.url).origin !== APP_ORIGIN))) void stop('cancelled');
    if (tabId === tzTabId && target && (change.status === 'loading' || (change.url && new URL(change.url).origin !== TZ_ORIGIN))) void stop('cancelled');
  }
  function onMessage(message, sender, respond) {
    if (message?.type !== 'auto-cancel' || !validOwnerSender(sender) || !/^[a-f0-9]{64}$/.test(message.attemptId || '')) return;
    if (!owner) { if (earlyCancels.length < 8) earlyCancels.push({sender, attemptId: message.attemptId}); return; }
    if (message.attemptId === attemptId && sameOwner(sender)) { void stop('cancelled'); respond({cancelled: true}); }
  }
  function waitForTZ(tabId) {
    return new Promise((resolve, reject) => {
      let done = false;
      waitingReject = reject;
      const finish = (error, tab) => {
        if (done) return; done = true; waitingCleanup(); waitingReject = undefined;
        if (error) reject(error); else resolve(tab);
      };
      const inspect = tab => {
        try {
          if ((!tab.url || tab.url === 'about:blank') && tab.status !== 'complete' && tab.pendingUrl === TZ_LOGIN) return;
          if (!tab.url || new URL(tab.url).origin !== TZ_ORIGIN) return finish(Error('wrong_origin'));
          if (tab.status === 'complete') return finish(null, tab);
        } catch { finish(Error('wrong_origin')); }
      };
      const changed = (id, change, tab) => { if (id === tabId) inspect(tab); };
      const timeout = timers.setTimeout(() => finish(Error('load_timeout')), 30000);
      waitingCleanup = () => { timers.clearTimeout(timeout); api.tabs.onUpdated.removeListener(changed); };
      api.tabs.onUpdated.addListener(changed);
      api.tabs.get(tabId).then(inspect, error => finish(error));
    });
  }
  ui.cancel.addEventListener('click', () => { void stop('cancelled'); });
  ui.tz.addEventListener('click', () => { if (!ended && Number.isInteger(tzTabId)) api.tabs.update(tzTabId, {active: true}).catch(() => {}); });
  win.addEventListener('pagehide', onPagehide);
  api.tabs.onUpdated.addListener(onUpdated); api.tabs.onRemoved.addListener(onRemoved); api.runtime.onMessage.addListener(onMessage);
  async function run() {
    try {
      const self = await api.tabs.getCurrent();
      if (ended) return;
      if (!Number.isInteger(self?.id)) throw Error('missing_monitor');
      const claim = await api.runtime.sendMessage({type: 'auto-claim', monitorTabId: self.id});
      if (ended) return;
      pair = validate(claim?.pair); attemptId = pair.attemptId; owner = claim.owner;
      if (pair.origin !== APP_ORIGIN || !Number.isInteger(owner?.tabId) || typeof owner.documentId !== 'string' || owner.origin !== APP_ORIGIN) throw Error('invalid_owner');
      if (earlyCancels.some(item => item.attemptId === attemptId && sameOwner(item.sender))) { await stop('cancelled'); return; }
      earlyCancels.length = 0;
      expiryTimer = timers.setTimeout(() => { void stop('expired'); }, Math.max(0, pair.expiresAt - Date.now()));
      if (!await ownerAlive()) throw Error('owner_gone');
      if (ended) return;
      ui.status.textContent = '正在開啟 TZ 官方登入頁。';
      const tab = await api.tabs.create({url: TZ_LOGIN, active: false}); tzTabId = tab.id;
      if (ended) return;
      await waitForTZ(tzTabId); if (ended) return;
      const frame = (await api.scripting.executeScript({target: {tabId: tzTabId, frameIds: [0]}, world: 'ISOLATED',
        func: function officialIdentity() { return {origin: location.origin, main: window === window.top}; }}))[0];
      if (ended) return;
      if (frame?.result?.origin !== TZ_ORIGIN || frame.result.main !== true || typeof frame.documentId !== 'string') throw Error('wrong_page');
      target = {tabId: tzTabId, documentIds: [frame.documentId]};
      const capturePending = api.scripting.executeScript({target, world: 'MAIN', func: observeOfficialLogin, args: [{attemptId, username: pair.username, expiresAt: pair.expiresAt}]});
      capturePending.catch(() => {});
      const armed = await api.scripting.executeScript({target, world: 'MAIN', func: id => window.__xzOfficialLoginObserverV1?.attemptId === id, args: [attemptId]});
      if (ended) {
        await api.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}).catch(() => {});
        await capturePending.catch(() => {}); return;
      }
      if (armed[0]?.result !== true || !await ownerAlive()) throw Error('not_armed');
      if (ended) return;
      ui.status.textContent = '請親自在 TZ 完成驗證與登入；成功交接後會回到原測試站分頁。'; ui.tz.disabled = false;
      await notify('waiting'); if (ended) return;
      await api.tabs.update(tzTabId, {active: true});
      const results = await capturePending; capture = results[0]?.result;
      if (ended) return;
      if (!capture?.token || !await ownerAlive()) throw Error('missing_login');
      if (ended) return;
      validate(pair); ui.cancel.disabled = true; ui.status.textContent = '正在交給星準測試站核實。';
      await notify('submitting'); if (ended) return;
      const response = await api.scripting.executeScript({target, world: 'ISOLATED', func: submitOfficialLogin, args: [pair, capture.token]});
      capture.token = undefined;
      if (ended) return;
      if (response[0]?.result?.status !== 'ready') throw Error('not_ready');
      const alive = await ownerAlive(); if (ended) return;
      ended = true; detach(); pair = undefined;
      ui.status.textContent = '已送回測試站，請在原分頁完成登入。';
      await notify('ready');
      if (alive && await ownerAlive()) await api.tabs.update(owner.tabId, {active: true});
    } catch { if (!ended) await stop('failed'); }
    finally {
      if (capture) capture.token = undefined; capture = undefined; pair = undefined;
      if (target && attemptId) try { await api.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}); } catch {}
    }
  }
  return {run, stop};
}

if (typeof chrome !== 'undefined' && typeof document !== 'undefined') {
  const session = createAutoMonitor({api: chrome, win: window, ui: {status: document.querySelector('#status'), cancel: document.querySelector('#cancel'), tz: document.querySelector('#tz')}});
  void session.run();
}
