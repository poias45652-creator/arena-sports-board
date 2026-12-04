import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const SOURCE = await readFile(new URL('./auto-bridge.js', import.meta.url), 'utf8');
const ORIGIN = 'https://xingzhun-tz-handoff-test.onrender.com';
const CHANNEL = 'xingzhun-tz-handoff';
const NOW = 1800000000000;
const ATTEMPT = 'a'.repeat(64);
const REQUEST = 'request_123';
const pair = extra => ({origin: ORIGIN, attemptId: ATTEMPT, pairSecret: 'b'.repeat(64), username: 'member1', expiresAt: NOW + 100000, ...extra});
const message = (type, extra = {}) => ({channel: CHANNEL, version: 2, source: 'page', type, requestId: REQUEST, ...extra});
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

function harness({origin = ORIGIN, pathname = '/login', iframe = false, start} = {}) {
  let now = NOW;
  const windowEvents = new Map(), documentEvents = new Map(), runtimeListeners = [];
  const calls = [], posts = [], errors = [];
  const listen = (events, type, callback) => {
    if (!events.has(type)) events.set(type, new Set());
    events.get(type).add(callback);
  };
  const emit = (events, type, event) => {
    for (const callback of [...(events.get(type) || [])]) {
      try { Promise.resolve(callback(event)).catch(error => errors.push(error)); }
      catch (error) { errors.push(error); }
    }
  };
  const location = {origin, pathname, href: origin + pathname};
  const document = {addEventListener: (type, callback) => listen(documentEvents, type, callback)};
  const window = {
    location,
    addEventListener: (type, callback) => listen(windowEvents, type, callback),
    postMessage(data, destination) { posts.push({data: plain(data), destination}); },
  };
  window.top = iframe ? {} : window;
  const chrome = {runtime: {
    id: 'test-extension',
    getURL: path => 'chrome-extension://test-extension/' + path,
    onMessage: {addListener: callback => runtimeListeners.push(callback)},
    async sendMessage(data) {
      const value = plain(data); calls.push(value);
      if (value.type === 'auto-start') return start ? start(value) : {started: true};
      return {cancelled: true};
    },
  }};
  const context = vm.createContext({window, document, location, chrome, URL, Date: class extends Date { static now() { return now; } }});
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(context, name, {get() { throw Error('persistent storage forbidden'); }});
  vm.runInContext(SOURCE, context, {filename: 'auto-bridge.js'});
  const button = {disabled: false, ownerDocument: document};
  return {
    window, location, document, chrome, calls, posts, errors,
    click({trusted = true, matching = true, disabled = false, foreignDocument = false} = {}) {
      button.disabled = disabled; button.ownerDocument = foreignDocument ? {} : document;
      emit(documentEvents, 'click', {isTrusted: trusted, target: {closest: selector => matching && selector === 'button#tz-handoff-auto-start' ? button : null}});
    },
    post(data, event = {}) { emit(windowEvents, 'message', {source: window, origin, data, ...event}); },
    status(data, sender = {}) {
      const verifiedSender = {id: chrome.runtime.id, url: chrome.runtime.getURL('monitor.html'), ...sender};
      for (const callback of runtimeListeners) callback(data, verifiedSender);
    },
    advance(ms) { now += ms; },
    pagehide() { emit(windowEvents, 'pagehide', {}); },
    pageshow() { emit(windowEvents, 'pageshow', {persisted: true}); },
    async settle() { await flush(); assert.deepEqual(errors, []); },
  };
}

test('auto bridge mounts only on the fixed test site root/login top document and has no automatic start', async () => {
  for (const options of [{origin: 'https://arena-sports-board.onrender.com'}, {origin: 'https://evil.test'}, {pathname: '/login/other'}, {pathname: '/dashboard'}, {iframe: true}]) {
    const env = harness(options); env.click(); env.post(message('probe')); env.post(message('start', {pair: pair()})); await env.settle();
    assert.deepEqual(env.calls, []); assert.deepEqual(env.posts, []);
  }
  for (const pathname of ['/', '/login']) {
    const env = harness({pathname}); assert.deepEqual(env.calls, []); assert.deepEqual(env.posts, []);
    env.post(message('probe')); await env.settle();
    assert.deepEqual(env.calls, []);
    assert.deepEqual(env.posts, [{destination: ORIGIN, data: {channel: CHANNEL, version: 2, source: 'extension', type: 'ready', requestId: REQUEST, features: ['auto_pair'], extensionVersion: '0.2.0'}}]);
  }
});

test('BFCache restoration resumes probing with no previous gesture or active attempt', async () => {
  const env = harness(); env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  env.pagehide(); env.pageshow(); env.post(message('probe')); await env.settle();
  assert.equal(env.posts.at(-1).data.type, 'ready');
  env.post(message('start', {pair: pair()})); await env.settle();
  assert.equal(env.calls.filter(item => item.type === 'auto-start').length, 1);
  env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  assert.equal(env.calls.filter(item => item.type === 'auto-start').length, 2);
  env.pagehide(); await env.settle();
  assert.equal(env.calls.filter(item => item.type === 'auto-cancel').length, 2);
});

test('starting requires a trusted click on the enabled button in this document', async () => {
  for (const click of [null, {trusted: false}, {matching: false}, {disabled: true}, {foreignDocument: true}]) {
    const env = harness(); if (click) env.click(click);
    env.post(message('start', {pair: pair()})); await env.settle();
    assert.deepEqual(env.calls, []);
    assert.equal(env.posts.at(-1)?.data.code, 'gesture_required');
  }
  const env = harness(); env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  assert.deepEqual(env.calls, [{type: 'auto-start', requestId: REQUEST, pair: pair()}]);
  assert.equal(env.posts.at(-1).data.type, 'started');
  assert.equal(env.posts.at(-1).data.attemptId, ATTEMPT);
  assert.ok(env.posts.every(post => !JSON.stringify(post).includes(pair().pairSecret)));
});

test('foreign messages and malformed schemas cannot start, probe or cancel a job', async () => {
  const invalid = [
    message('probe', {unexpected: true}), message('start'), message('start', {pair: pair(), password: 'synthetic'}),
    message('start', {pair: pair(), requestId: 'short'}), message('start', {pair: pair(), requestId: 'x'.repeat(81)}),
    message('start', {pair: pair(), requestId: 'invalid id'}), message('start', {pair: pair(), channel: 'other'}),
    message('start', {pair: pair(), version: 1}), message('start', {pair: pair(), source: 'extension'}),
    message('other'), null, [],
  ];
  for (const value of invalid) {
    const env = harness(); env.click(); env.post(value); await env.settle();
    assert.deepEqual(env.calls, []); assert.deepEqual(env.posts, []);
  }
  for (const event of [{source: {}}, {origin: 'https://evil.test'}]) {
    const env = harness(); env.click(); env.post(message('start', {pair: pair()}), event); await env.settle();
    assert.deepEqual(env.calls, []); assert.deepEqual(env.posts, []);
  }
  const env = harness(); env.click(); env.post(message('start', {pair: pair({attemptId: 'bad'})})); await env.settle();
  assert.deepEqual(env.calls, []);
});

test('gesture permission expires after 45 seconds and is consumed before awaiting the first start', async () => {
  const expired = harness(); expired.click(); expired.advance(45000);
  expired.post(message('start', {pair: pair()})); await expired.settle(); assert.deepEqual(expired.calls, []);
  let release;
  const env = harness({start: () => new Promise(resolve => { release = resolve; })});
  env.click(); env.post(message('start', {pair: pair()}));
  env.post(message('start', {pair: pair(), requestId: 'second_123'})); await env.settle();
  assert.equal(env.calls.filter(call => call.type === 'auto-start').length, 1);
  release({started: true}); await env.settle();
  env.post(message('start', {pair: pair(), requestId: 'third_123'})); await env.settle();
  assert.equal(env.calls.filter(call => call.type === 'auto-start').length, 1);
});

test('cancel is bound to the active attempt and late start replies cannot revive a cancelled job', async () => {
  let release;
  const env = harness({start: () => new Promise(resolve => { release = resolve; })});
  env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  env.post(message('cancel', {attemptId: 'c'.repeat(64)})); await env.settle();
  assert.equal(env.calls.filter(call => call.type === 'auto-cancel').length, 0);
  env.post(message('cancel', {attemptId: ATTEMPT})); await env.settle();
  assert.deepEqual(env.calls.at(-1), {type: 'auto-cancel', attemptId: ATTEMPT});
  release({started: true}); await env.settle();
  assert.equal(env.calls.filter(call => call.type === 'auto-cancel').length, 2);
  assert.ok(!env.posts.some(post => post.data.type === 'started'));
  assert.equal(env.posts.at(-1).data.status, 'cancelled');
});

test('pagehide revokes permission, cancels an active job and cancels again after a late start reply', async () => {
  let release;
  const env = harness({start: () => new Promise(resolve => { release = resolve; })});
  env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  env.pagehide(); await env.settle(); const postsAtHide = env.posts.length;
  release({started: true}); await env.settle();
  assert.equal(env.calls.filter(call => call.type === 'auto-cancel').length, 2);
  env.click(); env.post(message('probe')); env.post(message('start', {pair: pair()})); await env.settle();
  assert.equal(env.posts.length, postsAtHide);
  assert.equal(env.calls.filter(call => call.type === 'auto-start').length, 1);
  const unstarted = harness(); unstarted.click(); unstarted.pagehide(); unstarted.post(message('start', {pair: pair()})); await unstarted.settle();
  assert.deepEqual(unstarted.calls, []);
});

test('only the extension monitor may relay matching allowlisted status, without forwarding extra fields', async () => {
  const env = harness(); env.click(); env.post(message('start', {pair: pair()})); await env.settle();
  const before = env.posts.length;
  const waiting = {type: 'auto-status', attemptId: ATTEMPT, status: 'waiting'};
  env.status(waiting, {id: 'other-extension'}); env.status(waiting, {url: env.chrome.runtime.getURL('popup.html')});
  env.status({...waiting, attemptId: 'c'.repeat(64)}); env.status({...waiting, status: 'untrusted'}); env.status({...waiting, type: 'other'});
  assert.equal(env.posts.length, before);
  env.status({...waiting, token: 'never-forward-me', pairSecret: 'never-forward-me'});
  assert.deepEqual(env.posts.at(-1).data, {channel: CHANNEL, version: 2, source: 'extension', type: 'status', requestId: REQUEST, attemptId: ATTEMPT, status: 'waiting'});
  env.status({...waiting, status: 'ready'}); const terminalCount = env.posts.length;
  env.status({...waiting, status: 'waiting'}); assert.equal(env.posts.length, terminalCount);
});

test('terminal status before the start reply cannot trigger an erroneous cancellation or a second started event', async () => {
  for (const status of ['ready', 'cancelled', 'expired', 'failed']) {
    let release;
    const env = harness({start: () => new Promise(resolve => { release = resolve; })});
    env.click(); env.post(message('start', {pair: pair()})); await env.settle();
    env.status({type: 'auto-status', attemptId: ATTEMPT, status});
    release({started: true}); await env.settle();
    assert.equal(env.calls.filter(call => call.type === 'auto-cancel').length, 0);
    assert.ok(!env.posts.some(post => post.data.type === 'started'));
    assert.equal(env.posts.at(-1).data.status, status);
  }
});

test('runtime failure releases the attempt but does not reuse the consumed gesture', async () => {
  for (const start of [async () => ({error: 'rejected'}), async () => { throw Error('synthetic failure'); }]) {
    const env = harness({start}); env.click(); env.post(message('start', {pair: pair()})); await env.settle();
    assert.equal(env.posts.at(-1).data.type, 'error');
    env.post(message('start', {pair: pair(), requestId: 'second_123'})); await env.settle();
    assert.equal(env.calls.filter(call => call.type === 'auto-start').length, 1);
    env.click(); env.post(message('start', {pair: pair(), requestId: 'third_123'})); await env.settle();
    assert.equal(env.calls.filter(call => call.type === 'auto-start').length, 2);
  }
});
