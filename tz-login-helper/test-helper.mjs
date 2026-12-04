import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {observeOfficialLogin, cancelOfficialLogin} from './observer.js';
import {submitOfficialLogin} from './submit.js';
import {validatePairing, SUBMISSION_ENABLED} from './config.js';

const ORIGIN = 'https://www.tz6868.com';
const LOGIN = ORIGIN + '/api/v2/login';
const PORTAL = 'https://arena-sports-board.onrender.com';
const NOW = 1800000000000;
const TOKEN = 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln';
const pair = (extra = {}) => ({origin: PORTAL, attemptId: 'a'.repeat(64), pairSecret: 'b'.repeat(64), username: 'member1', expiresAt: NOW + 100000, ...extra});
const payload = (extra = {}) => ({code: 200, data: {username: 'member1', token: TOKEN, user_id: 7, ...extra}});

function response(value, {status = 200, url = LOGIN, chunks, length = null} = {}) {
  const bytes = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  let cancelled = false;
  const result = {status, url, headers: new Headers(length === null ? {} : {'Content-Length': String(length)}),
    body: {getReader() { let index = 0; const parts = chunks || [bytes]; return {
      async read() { return index < parts.length ? {done: false, value: parts[index++]} : {done: true}; },
      async cancel() { cancelled = true; }
    }; }}, clone() { return result; }, get cancelled() { return cancelled; }};
  return result;
}

function sandbox({origin = ORIGIN, fetchResponse = response(payload())} = {}) {
  let now = NOW, nextTimer = 0;
  const timers = new Map(), pageListeners = new Map(), calls = [];
  class FakeXHR {
    constructor() { this.listeners = new Map(); this.responseType = ''; }
    open(...args) { this.openArgs = args; return 'native-open-result'; }
    send(body) { this.opaqueBody = body; }
    addEventListener(type, listener) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(listener); }
    removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
    respond(value, {status = 200, url = LOGIN, type = ''} = {}) {
      this.status = status; this.responseURL = url; this.responseType = type;
      this.response = value; this.responseText = typeof value === 'string' ? value : JSON.stringify(value);
      for (const listener of [...(this.listeners.get('loadend') || [])]) listener();
    }
  }
  const originalOpen = FakeXHR.prototype.open;
  const originalFetch = (...args) => { calls.push(args); return Promise.resolve(fetchResponse); };
  const window = {fetch: originalFetch,
    addEventListener(type, listener) { if (!pageListeners.has(type)) pageListeners.set(type, new Set()); pageListeners.get(type).add(listener); },
    removeEventListener(type, listener) { pageListeners.get(type)?.delete(listener); }};
  window.top = window;
  const context = vm.createContext({window, location: {origin, href: origin + '/login'}, XMLHttpRequest: FakeXHR,
    URL, TextDecoder, TextEncoder, Uint8Array, AbortSignal, Date: {now: () => now}, fetch: (...args) => window.fetch(...args),
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); }});
  Object.defineProperty(context, 'localStorage', {get() { throw Error('storage must not be read'); }});
  return {context, window, XHR: FakeXHR, calls, originalOpen, originalFetch,
    run(fn, ...args) { return vm.runInContext('(' + fn.toString() + ')', context)(...args); },
    dispatch(type) { for (const fn of [...(pageListeners.get(type) || [])]) fn(); },
    expire() { now += 180001; for (const fn of [...timers.values()]) fn(); },
    restored() { assert.equal(FakeXHR.prototype.open, originalOpen); assert.equal(window.fetch, originalFetch); assert.equal(window.__xzOfficialLoginObserverV1, undefined); assert.equal(timers.size, 0); }
  };
}
function options() { return {attemptId: pair().attemptId, username: 'member1', expiresAt: NOW + 100000}; }
const plain = value => JSON.parse(JSON.stringify(value));

test('pairing permits only the exact origin, strict fields, secrets and bounded expiry', () => {
  assert.deepEqual(validatePairing(pair(), NOW), pair());
  for (const value of [pair({origin: 'https://evil.test'}), pair({origin: PORTAL + '/'}), pair({expiresAt: NOW}), pair({expiresAt: NOW + 180001}),
    pair({attemptId: 'bad'}), pair({pairSecret: 'bad'}), pair({password: 'synthetic'}), pair({username: '\nmember'})]) assert.throws(() => validatePairing(value, NOW));
});

test('XHR captures only matching successful response, never reads request body, and restores wrappers', async () => {
  const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
  const xhr = new env.XHR(); assert.equal(xhr.open('POST', LOGIN), 'native-open-result');
  let reads = 0; const body = new Proxy({}, {get() { reads++; throw Error('body read'); }});
  xhr.send(body); xhr.respond(payload());
  assert.deepEqual(plain(await waiting), {token: TOKEN}); assert.equal(reads, 0); env.restored();
});

test('non-login and redirected responses cannot be captured', async () => {
  const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
  const other = new env.XHR(); other.open('POST', ORIGIN + '/api/v1/user'); other.respond(payload());
  const xhr = new env.XHR(); xhr.open('POST', LOGIN); xhr.respond(payload(), {url: 'https://evil.test/api/v2/login'});
  assert.deepEqual(plain(await waiting), {error: 'official_login_failed'}); env.restored();
});

test('unsuccessful and wrong-account login responses stop without returning credentials', async () => {
  for (const [value, expected] of [[{code: 401, data: {token: TOKEN}}, 'official_login_failed'], [payload({username: 'someone-else'}), 'account_mismatch'], [payload({token: 'not-a-session'}), 'invalid_response']]) {
    const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
    const xhr = new env.XHR(); xhr.open('POST', LOGIN); xhr.respond(value);
    const result = plain(await waiting); assert.deepEqual(result, {error: expected}); assert.ok(!JSON.stringify(result).includes(TOKEN)); env.restored();
  }
});

test('XHR response limits and JSON response type are enforced', async () => {
  for (const type of ['', 'json']) {
    const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
    const xhr = new env.XHR(); xhr.open('POST', LOGIN); xhr.respond(payload(), {type});
    assert.deepEqual(plain(await waiting), {token: TOKEN}); env.restored();
  }
  const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
  const xhr = new env.XHR(); xhr.open('POST', LOGIN); xhr.respond('x'.repeat(65537));
  assert.deepEqual(plain(await waiting), {error: 'invalid_response'}); env.restored();
});

test('expiry, official pagehide and explicit cancellation restore all observers', async () => {
  for (const end of ['expiry', 'pagehide', 'cancel']) {
    const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
    const xhr = new env.XHR(); xhr.open('POST', LOGIN);
    if (end === 'expiry') env.expire();
    if (end === 'pagehide') env.dispatch('pagehide');
    if (end === 'cancel') env.run(cancelOfficialLogin, pair().attemptId);
    const result = plain(await waiting);
    assert.deepEqual(result, {error: {expiry: 'expired', pagehide: 'page_closed', cancel: 'cancelled'}[end]});
    assert.equal(xhr.listeners.get('loadend')?.size || 0, 0); env.restored();
  }
});

test('wrong page, subframe, expired input and duplicate observers are rejected', async () => {
  assert.deepEqual(plain(await sandbox({origin: 'https://evil.test'}).run(observeOfficialLogin, options())), {error: 'wrong_page'});
  const subframe = sandbox(); subframe.window.top = {};
  assert.deepEqual(plain(await subframe.run(observeOfficialLogin, options())), {error: 'wrong_page'});
  const env = sandbox(); assert.deepEqual(plain(await env.run(observeOfficialLogin, {...options(), expiresAt: NOW})), {error: 'expired'});
  const first = env.run(observeOfficialLogin, options());
  assert.deepEqual(plain(await env.run(observeOfficialLogin, options())), {error: 'already_waiting'});
  env.expire(); await first; env.restored();
});

test('fetch observes the original promise without inspecting its request body', async () => {
  const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
  let reads = 0; const init = {method: 'POST', get body() { reads++; throw Error('body read'); }};
  const result = await env.window.fetch(LOGIN, init);
  assert.equal(result.status, 200);
  assert.deepEqual(plain(await waiting), {token: TOKEN}); assert.equal(reads, 0); env.restored();
});

test('fetch body streaming limits cancel the clone and fail closed', async () => {
  const reply = response('', {chunks: [new Uint8Array(65537)]});
  const env = sandbox({fetchResponse: reply}); const waiting = env.run(observeOfficialLogin, options());
  await env.window.fetch(LOGIN, {method: 'POST'});
  assert.deepEqual(plain(await waiting), {error: 'invalid_response'}); assert.equal(reply.cancelled, true); env.restored();
});

test('cleanup preserves a later third-party wrapper', async () => {
  const env = sandbox(); const waiting = env.run(observeOfficialLogin, options());
  const later = () => Promise.resolve(response({})); env.window.fetch = later;
  env.expire(); await waiting;
  assert.equal(env.window.fetch, later); assert.equal(env.XHR.prototype.open, env.originalOpen);
});

test('submission uses fixed endpoint, omits cookies, refuses redirects and returns only ready', async () => {
  const env = sandbox({fetchResponse: response({status: 'ready', token: 'must-not-escape'})});
  assert.deepEqual(plain(await env.run(submitOfficialLogin, pair(), TOKEN)), {status: 'ready'});
  const [url, init] = env.calls[0]; assert.equal(url, PORTAL + '/api/tz-handoff/submit');
  assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.referrerPolicy, 'no-referrer');
  assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(), ['attemptId', 'pairSecret', 'token']);
  assert.equal(JSON.parse(init.body).token, TOKEN); assert.equal(init.headers.Authorization, undefined);
});

test('submission rejects unapproved origin, stale pairing and false successes without disclosure', async () => {
  const env = sandbox();
  for (const input of [pair({origin: 'https://evil.test'}), pair({expiresAt: NOW})]) assert.deepEqual(plain(await env.run(submitOfficialLogin, input, TOKEN)), {error: 'expired'});
  assert.equal(env.calls.length, 0);
  for (const reply of [response({status: 'ready'}, {status: 202}), response({status: 'failed', error: TOKEN}), response('x'.repeat(4097))]) {
    const current = sandbox({fetchResponse: reply});
    const result = plain(await current.run(submitOfficialLogin, pair(), TOKEN));
    assert.notEqual(result.status, 'ready'); assert.ok(!JSON.stringify(result).includes(TOKEN));
  }
});

test('helper submission is available only with narrow manifest permissions and validated pairing', async () => {
  assert.equal(SUBMISSION_ENABLED, true);
  const manifest = JSON.parse(await readFile(new URL('./manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, [ORIGIN + '/*', PORTAL + '/*']);
  assert.equal(manifest.content_scripts, undefined);
});

async function monitorHarness(executeScript, action, suffix) {
  const saved = {chrome: globalThis.chrome, document: globalThis.document, window: globalThis.window};
  const elements = Object.fromEntries(['#status', '#cancel', '#tz'].map(key => [key, {disabled: false, textContent: '', events: {}, addEventListener(type, fn) { this.events[type] = fn; }}]));
  try {
    globalThis.document = {querySelector: selector => elements[selector]};
    globalThis.window = {addEventListener() {}};
    globalThis.chrome = {runtime: {sendMessage: async message => {
      assert.deepEqual(message, {type: 'claim', monitorTabId: 9});
      return {pair: pair({expiresAt: Date.now() + 100000}), tzTabId: 8};
    }}, scripting: {executeScript}, tabs: {getCurrent: async () => ({id: 9}), update: async () => {}}};
    await import('./monitor.js?test=' + suffix);
    await new Promise(resolve => setImmediate(resolve));
    await action(elements);
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
}

test('monitor cancellation during the initial page check never installs an observer', async () => {
  const calls = []; let release;
  await monitorHarness(options => {
    calls.push(options);
    return new Promise(resolve => { release = resolve; });
  }, async elements => {
    await elements['#cancel'].events.click();
    release([{documentId: 'doc1', result: {origin: ORIGIN, main: true}}]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.equal(elements['#status'].textContent, '已取消這次交接。');
  }, 'cancel-before-arm');
});

test('monitor removes an installed observer if the arm confirmation API fails', async () => {
  const calls = []; let finishCapture;
  await monitorHarness(async options => {
    calls.push(options);
    if (calls.length === 1) return [{documentId: 'doc1', result: {origin: ORIGIN, main: true}}];
    if (options.func.name === 'observeOfficialLogin') return new Promise(resolve => { finishCapture = resolve; });
    if (options.func.name === 'cancelOfficialLogin') { finishCapture?.([{result: {error: 'cancelled'}}]); return []; }
    throw Error('synthetic API error');
  }, async elements => {
    assert.equal(calls.filter(call => call.func.name === 'cancelOfficialLogin').length, 1);
    assert.equal(calls.filter(call => call.func.name === 'submitOfficialLogin').length, 0);
    assert.equal(elements['#cancel'].disabled, true);
  }, 'arm-failed');
});

async function brokerHarness({monitorURLOverride, senderTab} = {}) {
  const source = (await readFile(new URL('./background.js', import.meta.url), 'utf8')).replace(/^import .*;\n/, '');
  const extensionRoot = 'chrome-extension://synthetic-extension/';
  let listener;
  const chrome = {runtime: {id: 'synthetic-extension', getURL: file => extensionRoot + file,
    onMessage: {addListener(fn) { listener = fn; }}},
    tabs: {query: async () => [{id: 8, url: ORIGIN + '/'}], create: async () => ({id: 9}),
      get: async id => ({id, url: monitorURLOverride || extensionRoot + 'monitor.html'})}};
  vm.runInNewContext(source, {chrome, SUBMISSION_ENABLED, OFFICIAL_ORIGIN: ORIGIN, validatePairing, URL, setTimeout() { return 1; }, clearTimeout() {}});
  function message(value, file = 'monitor.html', extra = {}) {
    return new Promise(resolve => {
      const sender = {id: chrome.runtime.id, url: extensionRoot + file, ...extra};
      if (senderTab !== undefined && file === 'monitor.html') sender.tab = senderTab;
      if (listener(value, sender, resolve) !== true) resolve(undefined);
    });
  }
  const input = pair({expiresAt: Date.now() + 100000});
  assert.deepEqual(plain(await message({type: 'start', pair: input}, 'popup.html')), {started: true});
  return {message, input};
}

test('broker lets the exact monitor tab claim when extension sender has no tab', async () => {
  const env = await brokerHarness();
  assert.deepEqual(plain(await env.message({type: 'claim', monitorTabId: 9})), {pair: env.input, tzTabId: 8});
  assert.deepEqual(plain(await env.message({type: 'claim', monitorTabId: 9})), {error: 'expired'});
});

test('broker refuses mismatched tab, changed monitor URL and untrusted message sender', async () => {
  for (const options of [{senderTab: {id: 10}}, {monitorURLOverride: 'https://evil.test/'}]) {
    const env = await brokerHarness(options);
    assert.deepEqual(plain(await env.message({type: 'claim', monitorTabId: 9})), {error: 'expired'});
  }
  const env = await brokerHarness();
  assert.deepEqual(plain(await env.message({type: 'claim', monitorTabId: 10})), {error: 'expired'});
  assert.equal(await env.message({type: 'claim', monitorTabId: 9}, 'popup.html'), undefined);
  assert.equal(await env.message({type: 'claim', monitorTabId: 9}, 'monitor.html', {id: 'another-extension'}), undefined);
  assert.deepEqual(plain(await env.message({type: 'claim', monitorTabId: 9})), {pair: env.input, tzTabId: 8});
});
