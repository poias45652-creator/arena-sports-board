import {SUBMISSION_ENABLED, OFFICIAL_ORIGIN, validatePairing} from './config.js';
import {observeOfficialLogin, cancelOfficialLogin} from './observer.js';
import {submitOfficialLogin} from './submit.js';
const status = document.querySelector('#status');
const button = document.querySelector('#cancel');
const tzButton = document.querySelector('#tz');
let pair, attemptId, target, tzTabId, cancelled = false;
async function cancel() {
  cancelled = true;
  button.disabled = true;
  tzButton.disabled = true;
  status.textContent = '已取消這次交接。';
  if (target && attemptId) try {
    await chrome.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]});
  } catch {}
  pair = undefined;
}
button.addEventListener('click', cancel);
tzButton.addEventListener('click', () => {
  if (Number.isInteger(tzTabId) && !cancelled) chrome.tabs.update(tzTabId, {active: true}).catch(() => {});
});
window.addEventListener('pagehide', cancel, {once: true});
async function run() {
  try {
    if (!SUBMISSION_ENABLED) throw Error();
    const monitorTab = await chrome.tabs.getCurrent();
    if (cancelled) return;
    if (!Number.isInteger(monitorTab?.id)) throw Error();
    const claim = await chrome.runtime.sendMessage({type: 'claim', monitorTabId: monitorTab.id});
    if (cancelled) return;
    pair = validatePairing(claim?.pair);
    attemptId = pair.attemptId;
    tzTabId = claim.tzTabId;
    const frame = (await chrome.scripting.executeScript({target: {tabId: tzTabId, frameIds: [0]}, world: 'ISOLATED', func: () => ({origin: location.origin, main: window === window.top})}))[0];
    if (cancelled) return;
    if (frame?.result?.origin !== OFFICIAL_ORIGIN || frame.result.main !== true || typeof frame.documentId !== 'string') throw Error();
    target = {tabId: tzTabId, documentIds: [frame.documentId]};
    const capturePending = chrome.scripting.executeScript({target, world: 'MAIN', func: observeOfficialLogin, args: [{attemptId: pair.attemptId, username: pair.username, expiresAt: pair.expiresAt}]});
    capturePending.catch(() => {});
    // Await a second, short call so the user is not told to log in before the
    // observer is actually installed. Never pass the pairing secret to MAIN.
    const armed = await chrome.scripting.executeScript({target, world: 'MAIN', func: id => window.__xzOfficialLoginObserverV1?.attemptId === id, args: [pair.attemptId]});
    if (cancelled) {
      await chrome.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}).catch(() => {});
      await capturePending.catch(() => {});
      return;
    }
    if (armed[0]?.result !== true) {
      await chrome.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}).catch(() => {});
      await capturePending.catch(() => {});
      throw Error();
    }
    status.textContent = '請回到 TZ，親自完成驗證並登入；此分頁只等待這次登入結果。';
    tzButton.disabled = false;
    const capture = await capturePending;
    if (cancelled) return;
    let result = capture[0]?.result;
    if (!result?.token) {
      status.textContent = result?.error === 'account_mismatch' ? 'TZ 登入帳號與這次星準配對不符，已停止交接。' : '未取得這次成功登入結果，請回星準重新開始。';
      return;
    }
    validatePairing(pair);
    status.textContent = '正在把這次登入結果交給星準核實。';
    button.disabled = true;
    const response = await chrome.scripting.executeScript({target, world: 'ISOLATED', func: submitOfficialLogin, args: [pair, result.token]});
    result.token = undefined;
    result = undefined;
    if (!cancelled) status.textContent = response[0]?.result?.status === 'ready' ? '已送回星準，請返回原登入頁完成登入。' : '交接未完成，請返回星準重新開始。';
  } catch { if (!cancelled) status.textContent = '這次交接未能完成。請保留 TZ 正常登入狀態，回星準重新開始。'; }
  finally {
    if (target && attemptId) try { await chrome.scripting.executeScript({target, world: 'MAIN', func: cancelOfficialLogin, args: [attemptId]}); } catch {}
    pair = undefined; attemptId = undefined; button.disabled = true; tzButton.disabled = true;
  }
}
run();
