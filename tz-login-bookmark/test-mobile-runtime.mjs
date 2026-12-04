import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const SOURCE = await readFile(new URL('./mobile-runtime.js', import.meta.url), 'utf8');
const TZ = 'https://www.tz6868.com';
const OWNER = 'https://xingzhun-tz-handoff-test.onrender.com';
const CHANNEL = 'xingzhun-tz-bookmark';
const NOW = 1800000000000;
const ATTEMPT = 'a'.repeat(64);
const OWNER_NONCE = 'd'.repeat(32);
const TOKEN = 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln';
const publicContext = extra => ({attemptId: ATTEMPT, username: 'member1', expiresAt: NOW + 100000, ...extra});
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.attributes = new Map(); this.listeners = new Map(); this.textContent = ''; this.disabled = false; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  attachShadow(options) { this.shadowOptions = options; this.testShadow = new Element('shadow'); return this.testShadow; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
  find(id) { return this.id === id ? this : this.children.map(child => child.find(id)).find(Boolean); }
  click(trusted = true) { if (!this.disabled) this.listeners.get('click')?.({isTrusted: trusted}); }
  set innerHTML(value) { throw Error('HTML insertion forbidden'); }
}

function harness({origin = TZ, iframe = false, opener = 'owner', cryptoFails = false, observerInstalled = true, observeThrows = false, postThrows = false, navigationThrows = false} = {}) {
  let clock = NOW, nextTimer = 0, resolveObservation, cryptoCalls = 0;
  const body = new Element('body'), events = new Map(), jobs = new Map();
  const posts = [], observed = [], cancelled = [], navigations = [], effects = [];
  const owner = {closed: opener === 'closed', focuses: 0,
    postMessage(data, destination) { if (postThrows) throw Error('synthetic post failure'); posts.push({data: plain(data), destination}); },
    focus() { this.focuses++; },
  };
  const doc = {body, documentElement: body, createElement: tag => new Element(tag), getElementById: id => body.find(id)};
  Object.defineProperty(doc, 'cookie', {get() { throw Error('cookies forbidden'); }});
  const win = {location: {origin, href: origin + '/', assign(url) { if (navigationThrows) throw Error('synthetic navigation failure'); navigations.push(url); }},
    crypto: {getRandomValues(bytes) { cryptoCalls++; if (cryptoFails) throw Error('synthetic crypto failure'); assert.equal(bytes.length, 16); bytes.forEach((_, index) => { bytes[index] = (index + cryptoCalls) % 256; }); return bytes; }},
    addEventListener(type, listener) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(listener); },
    removeEventListener(type, listener) { events.get(type)?.delete(listener); },
  };
  win.top = iframe ? {} : win;
  win.opener = opener === 'none' ? null : opener === 'self' ? win : owner;
  for (const object of [win, owner]) for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(object, name, {get() { throw Error('storage forbidden'); }});
  win.fetch = () => { effects.push('fetch'); throw Error('runtime must not send HTTP requests'); };
  const sandbox = vm.createContext({fetch: win.fetch, XMLHttpRequest: class { constructor() { effects.push('xhr'); throw Error('runtime must not send HTTP requests'); } }});
  const create = vm.runInContext('"use strict";\n' + SOURCE.replace('export function ', 'function ') + '\ncreateMobileBookmarkRuntime;', sandbox);
  const deps = {win, doc, now: () => clock, timers: {
    setTimeout(callback, delay) { const id = ++nextTimer; jobs.set(id, {callback, at: clock + delay}); return id; },
    clearTimeout(id) { jobs.delete(id); },
  },
  observe(value) {
    observed.push(plain(value));
    if (observeThrows) throw Error('synthetic observer failure');
    if (observerInstalled) win.__xzOfficialLoginObserverV1 = {attemptId: value.attemptId};
    return new Promise(resolve => { resolveObservation = resolve; });
  },
  cancelObserve(attemptId) { cancelled.push(attemptId); if (win.__xzOfficialLoginObserverV1?.attemptId === attemptId) delete win.__xzOfficialLoginObserverV1; },
  };
  const runtime = create(deps);
  const host = doc.getElementById('xz-tz-bookmark-v1');
  const env = {runtime, deps, create, win, doc, owner, body, host, posts, observed, cancelled, navigations, effects, jobs, events,
    get cryptoCalls() { return cryptoCalls; },
    node: id => host?.testShadow.find(id),
    ownerMessage(type, extra = {}) { return {channel: CHANNEL, version: 1, source: 'owner', type, clientNonce: posts.find(post => post.data.type === 'hello')?.data.clientNonce, ownerNonce: OWNER_NONCE, ...extra}; },
    probe(extra = {}, overrides = {}) { this.send({channel: CHANNEL, version: 1, source: 'owner', type: 'probe', ownerNonce: OWNER_NONCE, ...extra}, overrides); },
    send(value, overrides = {}) { for (const listener of [...(events.get('message') || [])]) listener({source: owner, origin: OWNER, data: value, ...overrides}); },
    challenge() { this.send(this.ownerMessage('challenge')); },
    arm(value = publicContext()) { this.challenge(); this.send(this.ownerMessage('start', {publicContext: value})); },
    resolve(value) { assert.equal(typeof resolveObservation, 'function'); resolveObservation(value); },
    pagehide() { for (const listener of [...(events.get('pagehide') || [])]) listener(); },
    advance(ms, runTimers = true) {
      clock += ms;
      if (runTimers) for (const [id, job] of [...jobs]) if (job.at <= clock) { jobs.delete(id); job.callback(); }
    },
    async capture(value = {token: TOKEN}) { this.resolve(value); await flush(); return value; },
    result(status, extra = {}) { this.send(this.ownerMessage('result', {attemptId: ATTEMPT, status, ...extra})); },
  };
  return env;
}

test('bookmark runtime is limited to the official top page and starts only a nonce handshake', () => {
  for (const options of [{origin: OWNER}, {origin: 'https://evil.test'}, {iframe: true}]) {
    const env = harness(options); assert.equal(env.runtime, null); assert.equal(env.host, undefined); assert.deepEqual(env.posts, []); assert.equal(env.cryptoCalls, 0);
  }
  const env = harness();
  assert.deepEqual(plain(env.host.shadowOptions), {mode: 'closed'}); assert.equal(env.cryptoCalls, 1);
  assert.deepEqual(env.observed, []); assert.deepEqual(env.effects, []);
  assert.equal(env.posts.length, 1); assert.equal(env.posts[0].destination, OWNER);
  assert.deepEqual(Object.keys(env.posts[0].data).sort(), ['channel', 'clientNonce', 'source', 'type', 'version']);
  assert.match(env.posts[0].data.clientNonce, /^[a-f0-9]{32}$/);
  assert.equal(env.posts[0].data.type, 'hello');
  assert.equal(env.create(env.deps), null); assert.equal(env.body.children.length, 1);
  env.runtime.cancel();
  const restarted = env.create(env.deps); assert.ok(restarted); assert.equal(env.body.children.length, 1); assert.equal(env.cryptoCalls, 2); restarted.cancel();
});

test('missing or invalid opener waits only 45 seconds for owner discovery without observing login', () => {
  for (const opener of ['none', 'closed', 'self']) {
    const env = harness({opener});
    assert.equal(env.host.getAttribute('data-state'), 'active'); assert.equal(env.jobs.size, 1);
    assert.equal(env.node('xz-tz-mobile-details').hidden, true); assert.match(env.node('status').textContent, /正在重新連接/);
    assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); assert.deepEqual(env.effects, []);
    env.advance(44999); assert.equal(env.host.getAttribute('data-state'), 'active');
    env.advance(1); assert.equal(env.host.getAttribute('data-state'), 'done'); assert.equal(env.jobs.size, 0);
    assert.match(env.node('status').textContent, /沒有可用的原星準連線/);
    assert.equal(env.events.get('message')?.size || 0, 0); assert.equal(env.events.get('pagehide')?.size || 0, 0);
  }
});

test('crypto and handshake posting failures fail closed', () => {
  for (const options of [{cryptoFails: true}, {postThrows: true}]) {
    const env = harness(options); assert.equal(env.host.getAttribute('data-state'), 'done');
    assert.deepEqual(env.observed, []); assert.deepEqual(env.effects, []); assert.equal(env.jobs.size, 0);
    assert.equal(env.events.get('message')?.size || 0, 0); assert.equal(env.events.get('pagehide')?.size || 0, 0);
    assert.match(env.node('status').textContent, /原星準分頁未回應完整配對資料/);
    assert.doesNotMatch(env.node('status').textContent, /改用助手/);
  }
});

test('a missing opener can bind one fixed-origin probe and complete the existing nonce handshake', async () => {
  const env = harness({opener: 'none'});
  env.probe();
  assert.equal(env.posts.length, 1); assert.equal(env.posts[0].data.type, 'hello'); assert.equal(env.posts[0].destination, OWNER);
  assert.deepEqual(env.observed, []); assert.deepEqual(env.effects, []); assert.equal(env.jobs.size, 1);
  env.arm(); assert.equal(env.observed.length, 1); assert.equal(env.node('toggle').textContent, '星準｜已就緒');
  const captured = await env.capture(); assert.equal(captured.token, undefined);
  assert.equal(env.posts.filter(post => post.data.type === 'login').length, 1);
  assert.equal(env.posts.at(-1).destination, OWNER); assert.equal(env.posts.at(-1).data.token, TOKEN);
  env.pagehide(); assert.equal(env.jobs.size, 0);
});

test('discovery ignores foreign origins, invalid sources and any extra probe fields', () => {
  const invalidData = [{channel: 'other'}, {version: 2}, {source: 'bookmark'}, {type: 'challenge'},
    {ownerNonce: 'short'}, {ownerNonce: 'F'.repeat(32)}, {ownerNonce: null}, {clientNonce: 'a'.repeat(32)},
    {attemptId: ATTEMPT}, {token: TOKEN}, {pairSecret: 'b'.repeat(64)}];
  for (const change of invalidData) {
    const env = harness({opener: 'none'}); env.probe(change);
    assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); assert.equal(env.jobs.size, 1); env.runtime.cancel();
  }
  for (const source of [null, {}, {closed: true, postMessage() {}}, {get closed() { throw Error('blocked'); }}]) {
    const env = harness({opener: 'none'}); env.probe({}, {source});
    assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); env.runtime.cancel();
  }
  const env = harness({opener: 'none'});
  env.probe({}, {origin: 'https://evil.test'}); env.probe({}, {source: env.win});
  env.send(null); env.send([]); assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); env.runtime.cancel();
});

test('a probe pins both source and owner nonce and cannot reset the discovery deadline', () => {
  const env = harness({opener: 'none'}), second = {closed: false, postMessage() { throw Error('must not rebind'); }};
  env.advance(44000); env.probe(); const jobs = [...env.jobs.entries()];
  env.probe({ownerNonce: 'e'.repeat(32)}); env.probe({}, {source: second});
  env.send(env.ownerMessage('challenge', {ownerNonce: 'e'.repeat(32)}));
  env.send(env.ownerMessage('challenge'), {source: second});
  assert.equal(env.posts.length, 1); assert.deepEqual(env.observed, []); assert.deepEqual([...env.jobs.entries()], jobs);
  env.advance(1000); assert.equal(env.host.getAttribute('data-state'), 'done');
  assert.match(env.node('status').textContent, /原星準分頁未回應完整配對資料/);
  assert.equal(env.events.get('message')?.size || 0, 0); env.probe(); assert.equal(env.posts.length, 1);
});

test('a still-valid opener is never replaced by discovery probes', () => {
  const env = harness(), other = {closed: false, postMessage() { throw Error('must retain opener'); }};
  env.probe({}, {source: other}); env.probe({ownerNonce: 'e'.repeat(32)});
  assert.equal(env.posts.length, 1); env.arm(); assert.equal(env.observed.length, 1); env.runtime.cancel();
});

test('cancellation and pagehide close discovery without accepting a late probe', () => {
  for (const action of ['cancel', 'pagehide']) {
    const env = harness({opener: 'none'});
    if (action === 'cancel') env.runtime.cancel(); else env.pagehide();
    env.probe(); assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); assert.equal(env.jobs.size, 0);
    assert.equal(env.events.get('message')?.size || 0, 0); assert.equal(env.events.get('pagehide')?.size || 0, 0);
  }
});

test('return without a usable owner navigates only on a trusted click to the fixed mobile page', () => {
  const env = harness({opener: 'none'}); env.advance(45000);
  assert.equal(env.node('back').textContent, '回星準重新開始');
  env.node('back').click(false); assert.deepEqual(env.navigations, []);
  env.node('back').click(); assert.deepEqual(env.navigations, [OWNER + '/bookmark?mobile=1']);
  const connected = harness(); connected.node('back').click(); assert.equal(connected.owner.focuses, 1);
  assert.deepEqual(connected.navigations, []); connected.owner.closed = true; connected.node('back').click();
  assert.deepEqual(connected.navigations, [OWNER + '/bookmark?mobile=1']); connected.runtime.cancel();
});

test('early unavailable diagnostics end only the initial handshake without observation or navigation', () => {
  const codes = {no_active_attempt: /沒有等待中的登入/, wrong_tab: /這次新開的 TZ 分頁/,
    expired: /配對已過期/, already_connected: /已建立連線，無法再次配對/};
  for (const [code, expected] of Object.entries(codes)) {
    const env = harness(); env.send(env.ownerMessage('unavailable', {code}));
    assert.equal(env.host.getAttribute('data-state'), 'done'); assert.match(env.node('status').textContent, expected);
    assert.doesNotMatch(env.node('status').textContent, /改用助手/); assert.equal(env.node('cancel').disabled, true);
    assert.equal(env.jobs.size, 0); assert.equal(env.events.get('message')?.size || 0, 0);
    assert.equal(env.events.get('pagehide')?.size || 0, 0); assert.equal(env.posts.length, 1);
    assert.deepEqual(env.observed, []); assert.deepEqual(env.cancelled, []); assert.deepEqual(env.effects, []); assert.deepEqual(env.navigations, []);
    env.challenge(); env.send(env.ownerMessage('start', {publicContext: publicContext()}));
    assert.deepEqual(env.observed, []); assert.equal(env.posts.length, 1);
  }
});

test('unavailable diagnostics reject foreign peers, malformed schemas and unsupported codes', () => {
  const changes = [{clientNonce: 'f'.repeat(32)}, {ownerNonce: 'short'}, {ownerNonce: 'F'.repeat(32)},
    {ownerNonce: ['d'.repeat(32)]}, {ownerNonce: undefined}, {source: 'bookmark'}, {channel: 'other'}, {version: 2},
    {code: 'signed_in'}, {code: 'no_owner'}, {code: ['expired']}, {code: undefined}, {unexpected: true}, {pairSecret: 'b'.repeat(64)}];
  for (const change of changes) {
    const env = harness(); env.send(env.ownerMessage('unavailable', {code: 'expired', ...change}));
    assert.equal(env.host.getAttribute('data-state'), 'active'); assert.equal(env.jobs.size, 1);
    assert.equal(env.node('status').textContent, '正在連接原星準分頁。'); assert.deepEqual(env.observed, []);
    assert.equal(env.posts.length, 1); env.runtime.cancel();
  }
  for (const event of [{origin: 'https://evil.test'}, {source: {}}]) {
    const env = harness(); env.send(env.ownerMessage('unavailable', {code: 'expired'}), event);
    assert.equal(env.host.getAttribute('data-state'), 'active'); assert.equal(env.jobs.size, 1);
    assert.deepEqual(env.observed, []); assert.equal(env.posts.length, 1); env.runtime.cancel();
  }
});

test('unavailable cannot replace an established handshake or interrupt an armed observation', async () => {
  const env = harness(); env.challenge();
  assert.equal(env.node('status').textContent, '已連上星準，正在準備本次登入。');
  env.send(env.ownerMessage('unavailable', {code: 'no_active_attempt'}));
  assert.equal(env.host.getAttribute('data-state'), 'active'); assert.equal(env.posts.length, 2);
  assert.equal(env.node('status').textContent, '已連上星準，正在準備本次登入。');
  env.send(env.ownerMessage('start', {publicContext: publicContext()}));
  env.send(env.ownerMessage('unavailable', {code: 'expired'}));
  assert.equal(env.observed.length, 1); assert.equal(env.host.getAttribute('data-state'), 'active');
  assert.match(env.node('status').textContent, /已就緒/); assert.deepEqual(env.cancelled, []);
  await env.capture(); assert.equal(env.posts.filter(post => post.data.type === 'login').length, 1);
  env.pagehide();
});

test('challenge binds both nonces, exact schema, captured source and fixed owner origin', () => {
  const badData = [null, [], {version: 2}, {source: 'bookmark'}, {channel: 'other'}, {clientNonce: 'f'.repeat(32)}, {ownerNonce: 'short'}, {ownerNonce: 'F'.repeat(32)}, {extra: true}];
  for (const invalid of badData) {
    const env = harness(); env.send(invalid === null || Array.isArray(invalid) ? invalid : env.ownerMessage('challenge', invalid));
    assert.equal(env.posts.length, 1); assert.deepEqual(env.observed, []); env.runtime.cancel();
  }
  for (const overrides of [{origin: 'https://evil.test'}, {source: {}}]) {
    const env = harness(); env.send(env.ownerMessage('challenge'), overrides); assert.equal(env.posts.length, 1); env.runtime.cancel();
  }
  const env = harness(); const replacement = {postMessage() { throw Error('must retain captured opener'); }}; env.win.opener = replacement;
  env.send(env.ownerMessage('challenge'), {source: replacement}); assert.equal(env.posts.length, 1);
  env.challenge(); assert.equal(env.posts.at(-1).data.type, 'ready'); assert.equal(env.posts.at(-1).data.ownerNonce, OWNER_NONCE);
  assert.equal(env.node('status').textContent, '已連上星準，正在準備本次登入。');
  env.challenge(); assert.equal(env.posts.length, 2); env.runtime.cancel();
});

test('start requires the established handshake and only the public attempt context', () => {
  const env = harness(); env.send(env.ownerMessage('start', {publicContext: publicContext()})); assert.deepEqual(env.observed, []);
  env.challenge();
  for (const extra of [{clientNonce: 'f'.repeat(32)}, {ownerNonce: 'e'.repeat(32)}, {pairSecret: 'b'.repeat(64)}]) env.send(env.ownerMessage('start', {publicContext: publicContext(), ...extra}));
  assert.deepEqual(env.observed, []);
  env.send(env.ownerMessage('start', {publicContext: publicContext({username: '<img src=x onerror=alert(1)>'})}));
  assert.equal(env.observed.length, 1); assert.deepEqual(Object.keys(env.observed[0]).sort(), ['attemptId', 'expiresAt', 'username']);
  assert.match(env.node('identity').textContent, /<img src=x onerror=alert\(1\)>/);
  assert.equal(env.posts.at(-1).data.type, 'armed');
  env.send(env.ownerMessage('start', {publicContext: publicContext()})); assert.equal(env.observed.length, 1); env.runtime.cancel();
});

test('invalid attempt, username, secret fields and TTL outside 180 seconds never install observation', () => {
  const invalid = [null, [], publicContext({attemptId: 'bad'}), publicContext({username: ''}), publicContext({username: 'member\n1'}),
    publicContext({username: 'x'.repeat(129)}), publicContext({expiresAt: NOW}), publicContext({expiresAt: NOW + 180001}),
    publicContext({expiresAt: NOW + 100.5}), publicContext({pairSecret: 'b'.repeat(64)}), publicContext({token: TOKEN})];
  for (const value of invalid) {
    const env = harness(); env.arm(value); assert.deepEqual(env.observed, []); assert.equal(env.host.getAttribute('data-state'), 'done');
    assert.equal(env.posts.at(-1).data.code, 'invalid_response'); assert.equal(env.jobs.size, 0);
  }
  const boundary = harness(); boundary.arm(publicContext({expiresAt: NOW + 180000})); assert.equal(boundary.observed.length, 1); boundary.runtime.cancel();
});

test('armed is announced only after the normal observer is installed', async () => {
  for (const options of [{observerInstalled: false}, {observeThrows: true}]) {
    const env = harness(options); env.arm(); await flush();
    assert.ok(!env.posts.some(post => post.data.type === 'armed'));
    assert.equal(env.posts.at(-1).data.code, 'observer_unavailable'); assert.ok(env.cancelled.includes(ATTEMPT)); assert.equal(env.jobs.size, 0);
    if (!options.observeThrows) await env.capture({error: 'cancelled'});
  }
});

test('successful normal login transfers one token only to the saved opener and clears its local copy', async () => {
  const env = harness(); env.arm(); const capture = await env.capture();
  assert.equal(capture.token, undefined);
  const login = env.posts.filter(post => post.data.type === 'login'); assert.equal(login.length, 1);
  assert.equal(login[0].destination, OWNER); assert.equal(login[0].data.token, TOKEN);
  assert.deepEqual(Object.keys(login[0].data).sort(), ['attemptId', 'channel', 'clientNonce', 'ownerNonce', 'source', 'token', 'type', 'version']);
  assert.deepEqual(env.effects, []); assert.equal(env.node('cancel').disabled, true);
  env.send(env.ownerMessage('start', {publicContext: publicContext()})); env.challenge();
  assert.equal(env.posts.filter(post => post.data.type === 'login').length, 1); assert.equal(env.observed.length, 1);
  env.pagehide(); assert.equal(env.jobs.size, 0);
});

test('failed, malformed and oversized login results cannot transfer credentials', async () => {
  for (const result of [{error: 'account_mismatch'}, {error: 'official_login_failed'}, {error: 'untrusted_error'}, {}, {token: 'not-a-jwt'}, {token: 'a'.repeat(3001)}]) {
    const env = harness(); env.arm(); const capture = await env.capture(result);
    assert.equal(capture.token, undefined); assert.ok(!env.posts.some(post => post.data.type === 'login'));
    assert.equal(env.host.getAttribute('data-state'), 'done'); assert.equal(env.jobs.size, 0);
    assert.ok(env.cancelled.includes(ATTEMPT)); assert.deepEqual(env.effects, []);
    if (result.error === 'account_mismatch') assert.equal(env.posts.at(-1).data.code, 'account_mismatch');
  }
});

test('cancel and expiry stop observation and discard a late token', async () => {
  for (const action of ['cancel', 'expiry']) {
    const env = harness(); env.arm();
    if (action === 'cancel') env.node('cancel').click(); else env.advance(100000);
    assert.equal(env.host.getAttribute('data-state'), 'done'); assert.ok(env.cancelled.includes(ATTEMPT));
    const capture = await env.capture(); assert.equal(capture.token, undefined);
    assert.ok(!env.posts.some(post => post.data.type === 'login')); assert.equal(env.jobs.size, 0);
    assert.equal(env.posts.at(-1).data.code, action === 'cancel' ? 'cancelled' : 'expired');
  }
  const suspended = harness(); suspended.arm(); suspended.advance(100000, false); await suspended.capture();
  assert.ok(!suspended.posts.some(post => post.data.type === 'login')); assert.equal(suspended.posts.at(-1).data.code, 'expired');
  const handshake = harness(); handshake.advance(45000); assert.equal(handshake.host.getAttribute('data-state'), 'done'); assert.equal(handshake.posts.length, 1);
  assert.match(handshake.node('status').textContent, /原星準分頁未回應完整配對資料/);
  assert.doesNotMatch(handshake.node('status').textContent, /改用助手/);
});

test('owner cancellation requires null before start and the exact attempt after start', async () => {
  const early = harness(); early.challenge(); early.send(early.ownerMessage('cancel', {attemptId: ATTEMPT}));
  assert.equal(early.host.getAttribute('data-state'), 'active'); early.send(early.ownerMessage('cancel', {attemptId: null}));
  assert.equal(early.host.getAttribute('data-state'), 'done'); assert.ok(!early.posts.some(post => post.data.type === 'error'));
  const env = harness(); env.arm();
  for (const attemptId of [null, 'bad', 'c'.repeat(64)]) env.send(env.ownerMessage('cancel', {attemptId}));
  assert.equal(env.host.getAttribute('data-state'), 'active'); env.send(env.ownerMessage('cancel', {attemptId: ATTEMPT}));
  assert.equal(env.host.getAttribute('data-state'), 'done'); await env.capture(); assert.ok(!env.posts.some(post => post.data.type === 'login'));
});

test('a valid handshake cancellation prevents a late start from installing an observer', () => {
  const env = harness(); env.challenge();
  env.send(env.ownerMessage('cancel', {attemptId: null}));
  env.send(env.ownerMessage('start', {publicContext: publicContext()}));
  assert.equal(env.host.getAttribute('data-state'), 'done');
  assert.deepEqual(env.observed, []); assert.equal(env.jobs.size, 0);
  assert.ok(!env.posts.some(post => ['armed', 'login'].includes(post.data.type)));
});

test('pagehide before a token reports page_closed but pagehide after transmission only cleans up', async () => {
  const before = harness(); before.arm(); before.pagehide();
  assert.equal(before.posts.at(-1).data.code, 'page_closed'); assert.equal(before.posts.at(-1).data.attemptId, ATTEMPT);
  assert.equal(before.body.children.length, 0); await before.capture(); assert.ok(!before.posts.some(post => post.data.type === 'login'));
  for (const ready of [false, true]) {
    const after = harness(); after.arm(); await after.capture(); if (ready) after.result('ready');
    const count = after.posts.length; after.pagehide();
    assert.equal(after.posts.length, count); assert.equal(after.body.children.length, 0); assert.equal(after.jobs.size, 0);
    assert.equal(after.events.get('message')?.size || 0, 0); assert.equal(after.events.get('pagehide')?.size || 0, 0);
    after.result('signed_in'); assert.deepEqual(after.navigations, []);
  }
});

test('ready never redirects; only a valid signed_in result navigates once to the fixed path', async () => {
  const env = harness(); env.arm(); await env.capture(); env.result('ready');
  assert.deepEqual(env.navigations, []); assert.equal(env.host.getAttribute('data-state'), 'active'); assert.match(env.node('status').textContent, /正在完成/);
  for (const extra of [{clientNonce: 'f'.repeat(32)}, {ownerNonce: 'e'.repeat(32)}, {attemptId: 'c'.repeat(64)}, {target: 'https://evil.test'}]) env.result('signed_in', extra);
  env.send(env.ownerMessage('result', {attemptId: ATTEMPT, status: 'signed_in'}), {source: {}});
  env.send(env.ownerMessage('result', {attemptId: ATTEMPT, status: 'signed_in'}), {origin: 'https://evil.test'});
  env.result('unknown'); assert.deepEqual(env.navigations, []);
  env.result('signed_in'); assert.deepEqual(env.navigations, [OWNER + '/bookmark?mobile=1']);
  assert.equal(new URL(env.navigations[0]).search, '?mobile=1'); assert.equal(new URL(env.navigations[0]).hash, '');
  assert.equal(env.host.getAttribute('data-state'), 'done'); assert.equal(env.jobs.size, 0);
  env.result('signed_in'); assert.equal(env.navigations.length, 1);
  const failed = harness(); failed.arm(); await failed.capture(); failed.result('failed'); assert.deepEqual(failed.navigations, []); assert.equal(failed.host.getAttribute('data-state'), 'done');
});

test('a result before token transfer cannot navigate and navigation failure only focuses the captured owner', async () => {
  const early = harness(); early.arm(); early.result('signed_in'); assert.deepEqual(early.navigations, []); early.runtime.cancel(); await early.capture();
  const env = harness({navigationThrows: true}); env.arm(); await env.capture();
  env.node('back').click(false); assert.equal(env.owner.focuses, 0);
  env.node('back').click(); assert.equal(env.owner.focuses, 1);
  env.result('signed_in'); assert.deepEqual(env.navigations, []); assert.equal(env.owner.focuses, 2);
});

test('mobile bookmark begins as a compact accessible button with hidden bounded details', () => {
  const env = harness(), toggle = env.node('toggle'), panel = env.node('xz-tz-mobile-details');
  assert.equal(panel.hidden, true); assert.equal(toggle.textContent, '星準｜連線中');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false'); assert.equal(toggle.getAttribute('aria-controls'), panel.id);
  for (const id of ['toggle', 'collapse', 'cancel', 'back']) assert.equal(env.node(id).type, 'button');
  assert.match(env.node('collapse-hint').textContent, /收合後仍會持續連線/);
  const style = env.host.testShadow.children.find(node => node.tagName === 'style').textContent;
  assert.match(style, /\[hidden\]\{display:none!important\}/);
  assert.match(style, /top:calc\(env\(safe-area-inset-top,0px\) \+ 8px\)/);
  assert.match(style, /min-height:44px/); assert.match(style, /max-height:.*?overflow:auto/);
  assert.doesNotMatch(style, /inset:0|height:100(?:d)?vh|width:100vw/);
  assert.equal(env.owner.focuses, 0); env.runtime.cancel();
});

test('expanding and collapsing details preserve the observer, host, timers and handshake', async () => {
  const env = harness(); env.arm();
  const panel = env.node('xz-tz-mobile-details'), toggle = env.node('toggle');
  const posts = plain(env.posts), jobs = [...env.jobs.entries()], host = env.host;
  toggle.click(false); assert.equal(panel.hidden, true);
  toggle.click(); assert.equal(panel.hidden, false); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  env.node('collapse').click(false); assert.equal(panel.hidden, false);
  env.node('collapse').click(); assert.equal(panel.hidden, true); assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(env.doc.getElementById('xz-tz-bookmark-v1'), host); assert.equal(env.body.children.length, 1);
  assert.equal(host.getAttribute('data-state'), 'active'); assert.deepEqual(env.cancelled, []);
  assert.deepEqual(env.posts, posts); assert.deepEqual([...env.jobs.entries()], jobs); assert.equal(env.owner.focuses, 0);
  const captured = await env.capture(); assert.equal(captured.token, undefined);
  assert.equal(env.posts.filter(post => post.data.type === 'login').length, 1);
  assert.equal(toggle.textContent, '星準｜核實中'); assert.equal(panel.hidden, true);
  env.runtime.cancel();
});

test('arming automatically collapses an opened panel without stealing focus or cancelling observation', async () => {
  const env = harness(), panel = env.node('xz-tz-mobile-details');
  env.node('toggle').click(); assert.equal(panel.hidden, false);
  env.arm(); assert.equal(panel.hidden, true); assert.equal(env.node('toggle').textContent, '星準｜已就緒');
  assert.equal(env.node('toggle').getAttribute('aria-expanded'), 'false'); assert.equal(env.owner.focuses, 0);
  assert.deepEqual(env.cancelled, []); assert.equal(env.observed.length, 1);
  assert.deepEqual(env.posts.map(post => post.data.type), ['hello', 'ready', 'armed']);
  await env.capture(); assert.equal(env.posts.at(-1).data.type, 'login'); env.runtime.cancel();
});

test('the expanded mobile panel can cancel and never displays or transfers a later token', async () => {
  const env = harness(); env.arm(); env.node('toggle').click();
  assert.equal(env.node('xz-tz-mobile-details').hidden, false); env.node('cancel').click();
  assert.equal(env.node('toggle').textContent, '星準｜已取消'); assert.equal(env.host.getAttribute('data-state'), 'done');
  assert.equal(env.node('cancel').disabled, true); assert.equal(env.jobs.size, 0); assert.ok(env.cancelled.includes(ATTEMPT));
  const captured = await env.capture(); assert.equal(captured.token, undefined);
  assert.equal(env.posts.some(post => post.data.type === 'login'), false);
  const text = node => node.textContent + node.children.map(text).join('');
  assert.equal(text(env.host.testShadow).includes(TOKEN), false);
  assert.equal(env.doc.getElementById('xz-tz-bookmark-v1'), env.host);
});

test('mobile expiry expands its explanation but remains collapsible after cleanup', async () => {
  const env = harness(); env.arm(); env.advance(100000);
  assert.equal(env.node('toggle').textContent, '星準｜已逾時'); assert.equal(env.node('xz-tz-mobile-details').hidden, false);
  assert.equal(env.node('toggle').getAttribute('aria-expanded'), 'true'); assert.match(env.node('status').textContent, /配對已過期/);
  assert.equal(env.jobs.size, 0); assert.ok(env.cancelled.includes(ATTEMPT));
  env.node('collapse').click(); assert.equal(env.node('xz-tz-mobile-details').hidden, true);
  env.node('toggle').click(); assert.equal(env.node('xz-tz-mobile-details').hidden, false);
  const captured = await env.capture(); assert.equal(captured.token, undefined);
  assert.equal(env.posts.some(post => post.data.type === 'login'), false); assert.equal(env.owner.focuses, 0);
});

test('mobile connection errors expand useful details without claiming login success', () => {
  const env = harness({opener: 'none'}); env.advance(45000);
  assert.equal(env.node('toggle').textContent, '星準｜查看訊息'); assert.equal(env.node('xz-tz-mobile-details').hidden, false);
  assert.match(env.node('status').textContent, /沒有可用的原星準連線/); assert.equal(env.jobs.size, 0);
  env.node('collapse').click(); assert.equal(env.node('xz-tz-mobile-details').hidden, true);
  assert.deepEqual(env.posts, []); assert.deepEqual(env.observed, []); assert.deepEqual(env.navigations, []);
  assert.match(env.node('collapse-hint').textContent, /本次連線已結束/);
  assert.doesNotMatch(env.node('collapse-hint').textContent, /仍會持續連線/);
});

test('mobile summary distinguishes submitted identity from a confirmed login result', async () => {
  const env = harness(); env.arm(); await env.capture();
  assert.equal(env.node('toggle').textContent, '星準｜核實中'); env.result('ready');
  assert.equal(env.node('toggle').textContent, '星準｜核實中'); assert.deepEqual(env.navigations, []);
  env.result('signed_in'); assert.equal(env.node('toggle').textContent, '星準｜查看結果');
  assert.equal(env.host.getAttribute('data-state'), 'done'); assert.equal(env.node('xz-tz-mobile-details').hidden, true);
  assert.equal(env.navigations.length, 1);
});

test('the mobile entry selects the mobile runtime while the desktop entry retains its original runtime', async () => {
  const mobile = await readFile(new URL('./mobile-entry.js', import.meta.url), 'utf8');
  const desktop = await readFile(new URL('./entry.js', import.meta.url), 'utf8');
  assert.match(mobile, /import \{createMobileBookmarkRuntime\} from '\.\/mobile-runtime\.js'/);
  assert.match(mobile, /createMobileBookmarkRuntime\(\{win: window, doc: document, observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin\}\)/);
  assert.match(desktop, /import \{createBookmarkRuntime\} from '\.\/runtime\.js'/);
  assert.doesNotMatch(desktop, /mobile-runtime|createMobileBookmarkRuntime/);
});
