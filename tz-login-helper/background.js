import {SUBMISSION_ENABLED, OFFICIAL_ORIGIN, validatePairing} from './config.js';

// Only a brief, in-memory handoff to an extension tab. The long-running observer
// lives in that tab, not in this service worker or a popup that closes on blur.
let pending;
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const popupURL = chrome.runtime.getURL('popup.html');
  const monitorURL = chrome.runtime.getURL('monitor.html');
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'start' && sender.url === popupURL) {
    (async () => {
      if (!SUBMISSION_ENABLED) return {error: 'disabled'};
      const pair = validatePairing(message.pair);
      if (pending) return {error: 'already_waiting'};
      const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
      if (!Number.isInteger(tab?.id) || new URL(tab.url).origin !== OFFICIAL_ORIGIN) return {error: 'wrong_page'};
      let announceCreated;
      const created = new Promise(resolve => { announceCreated = resolve; });
      const job = {pair, tzTabId: tab.id, monitorTabId: null, created};
      pending = job;
      const expiry = setTimeout(() => { if (pending === job) pending = undefined; }, 15000);
      try {
        const monitor = await chrome.tabs.create({url: monitorURL, active: true});
        job.monitorTabId = monitor.id;
        announceCreated();
        return {started: true};
      } catch {
        if (pending === job) pending = undefined;
        clearTimeout(expiry);
        announceCreated();
        return {error: 'unavailable'};
      }
    })().then(respond, () => respond({error: 'invalid_pairing'}));
    return true;
  }
  if (message?.type === 'claim' && sender.url === monitorURL) {
    (async () => {
      const job = pending;
      if (!job) return {error: 'expired'};
      await job.created;
      if (pending !== job || message.monitorTabId !== job.monitorTabId
          || (sender.tab && sender.tab.id !== job.monitorTabId)) return {error: 'expired'};
      // Extension pages may have no sender.tab. Check the extension's own
      // getCurrent() ID against our freshly created tab and its current URL.
      const monitor = await chrome.tabs.get(job.monitorTabId);
      if (pending !== job || monitor.url !== monitorURL) return {error: 'expired'};
      pending = undefined;
      return {pair: validatePairing(job.pair), tzTabId: job.tzTabId};
    })().then(respond, () => respond({error: 'expired'}));
    return true;
  }
});
