import {validatePairing} from './config.js';
const appOrigin = 'https://xingzhun-tz-handoff-test.onrender.com';
let pending;
function ownerSender(sender) {
  try {
    const url = new URL(sender.url);
    return sender.id === chrome.runtime.id && Number.isInteger(sender.tab?.id) && sender.frameId === 0
      && typeof sender.documentId === 'string' && url.origin === appOrigin && ['/', '/login'].includes(url.pathname);
  } catch { return false; }
}
function sameOwner(sender, job) {
  return ownerSender(sender) && sender.tab.id === job.owner.tabId && sender.documentId === job.owner.documentId;
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const monitorURL = chrome.runtime.getURL('monitor.html');
  if (message?.type === 'auto-start' && ownerSender(sender)) {
    (async () => {
      if (pending || typeof message.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(message.requestId)) return {error: 'busy'};
      const pair = validatePairing(message.pair);
      if (pair.origin !== appOrigin) return {error: 'wrong_origin'};
      let announce;
      const created = new Promise(resolve => { announce = resolve; });
      const job = {pair, owner: {tabId: sender.tab.id, documentId: sender.documentId, origin: appOrigin}, monitorTabId: undefined, created};
      pending = job;
      job.timer = setTimeout(() => { if (pending === job) { pending = undefined; job.pair = undefined; } }, 15000);
      try {
        const monitor = await chrome.tabs.create({url: monitorURL, active: false});
        job.monitorTabId = monitor.id; announce();
        if (pending !== job) return {error: 'cancelled'};
        return {started: true};
      } catch { if (pending === job) pending = undefined; clearTimeout(job.timer); job.pair = undefined; announce(); return {error: 'unavailable'}; }
    })().then(respond, () => respond({error: 'invalid_pairing'}));
    return true;
  }
  if (message?.type === 'auto-cancel' && pending && sameOwner(sender, pending) && message.attemptId === pending.pair?.attemptId) {
    const job = pending; pending = undefined; clearTimeout(job.timer); job.pair = undefined;
    respond({cancelled: true}); return;
  }
  if (message?.type === 'auto-claim' && sender.id === chrome.runtime.id && sender.url === monitorURL) {
    (async () => {
      const job = pending;
      if (!job) return {error: 'expired'};
      await job.created;
      if (pending !== job || message.monitorTabId !== job.monitorTabId || (sender.tab && sender.tab.id !== job.monitorTabId)) return {error: 'expired'};
      const tab = await chrome.tabs.get(job.monitorTabId);
      if (pending !== job || tab.url !== monitorURL) return {error: 'expired'};
      const pair = validatePairing(job.pair);
      pending = undefined; clearTimeout(job.timer); job.pair = undefined;
      return {pair, owner: job.owner};
    })().then(respond, () => respond({error: 'expired'}));
    return true;
  }
});
