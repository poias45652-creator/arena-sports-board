import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mountSafariHandoff} from './safari-entry.js';
import {validatePairing} from './config.js';
import {buildSafariSource} from './build-safari.mjs';

const ORIGIN = 'https://www.tz6868.com';
const PORTAL = 'https://arena-sports-board.onrender.com';
const TOKEN = 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln';
const pair = (extra = {}) => ({origin: PORTAL, attemptId: 'a'.repeat(64), pairSecret: 'b'.repeat(64), username: 'member1', expiresAt: Date.now() + 100000, ...extra});

class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.listeners = new Map(); this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  attachShadow(options) { this.shadowOptions = options; this.testShadow = new Element('shadow'); return this.testShadow; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
  async click(isTrusted = true) { if (!this.disabled) await this.listeners.get('click')?.({isTrusted}); }
  find(id) { return this.id === id ? this : this.children.map(child => child.find(id)).find(Boolean); }
  set innerHTML(value) { throw Error('HTML insertion is forbidden'); }
}

function harness({origin = ORIGIN, iframe = false, modern = true, submitResult = {status: 'ready'}, rejectSubmit = false} = {}) {
  const body = new Element('body'), timers = new Map(), events = new Map();
  const observed = [], submitted = [], cancelled = [];
  let nextTimer = 0, release;
  const doc = {body, documentElement: body, createElement: tag => new Element(tag), getElementById: id => body.find(id)};
  const win = {location: {origin}, AbortSignal: modern ? {timeout() {}} : {},
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, {fn, ms}); return id; }, clearTimeout(id) { timers.delete(id); },
    addEventListener(type, fn) { events.set(type, fn); }, removeEventListener(type, fn) { if (events.get(type) === fn) events.delete(type); }};
  win.top = iframe ? {} : win;
  Object.defineProperty(win, 'localStorage', {get() { throw Error('persistent storage forbidden'); }});
  Object.defineProperty(doc, 'cookie', {get() { throw Error('cookies forbidden'); }});
  const deps = {doc, win, validate: validatePairing,
    observe(options) { observed.push(options); return new Promise(resolve => { release = resolve; }); },
    cancelObserve(id) { cancelled.push(id); },
    async submit(value, token) {
      submitted.push({pair: structuredClone(value), token});
      if (rejectSubmit) throw Error('Synthetic CSP/network rejection');
      return submitResult;
    }};
  const destroy = mountSafariHandoff(deps);
  const host = doc.getElementById('xz-tz-handoff-userscript-v1');
  return {deps, doc, win, body, host, timers, observed, submitted, cancelled, destroy,
    node: id => host?.testShadow.find(id), resolve: value => release(value),
    expire() { for (const {fn} of [...timers.values()]) fn(); },
    pagehide() { events.get('pagehide')?.(); },
    async prepare(value = pair()) { this.node('pairing').value = JSON.stringify(value); await this.node('prepare').click(); },
  };
}

test('Safari helper only mounts once in the exact official top page, with no automatic observation', async () => {
  for (const options of [{origin: 'https://evil.test'}, {iframe: true}]) {
    const env = harness(options); assert.equal(env.host, undefined); assert.equal(env.observed.length, 0);
  }
  const env = harness();
  assert.deepEqual(env.host.shadowOptions, {mode: 'closed'});
  assert.equal(env.node('panel').hidden, true);
  assert.equal(env.observed.length, 0); assert.equal(env.submitted.length, 0);
  mountSafariHandoff(env.deps); assert.equal(env.body.children.length, 1);
  await env.node('launcher').click(false); assert.equal(env.node('panel').hidden, true);
  await env.node('launcher').click(); assert.equal(env.node('panel').hidden, false);
  env.destroy(); assert.equal(env.body.children.length, 0);
});

test('pairing confirmation clears input and uses text only without starting observation', async () => {
  const env = harness();
  const value = pair({username: '<img src=x onerror=alert(1)>'});
  await env.prepare(value);
  assert.equal(env.node('pairing').value, '');
  assert.equal(env.node('target').textContent, '接回網站：' + PORTAL + '\n本人帳號：' + value.username);
  assert.equal(env.node('activate').hidden, false);
  assert.equal(env.observed.length, 0);
  await env.node('activate').click(false);
  assert.equal(env.observed.length, 0);
  env.destroy();
});

test('explicit activation observes once, submits the normal result and erases captured token', async () => {
  const env = harness(); const value = pair(); await env.prepare(value);
  const waiting = env.node('activate').click();
  assert.equal(env.observed.length, 1);
  assert.deepEqual(env.observed[0], {attemptId: value.attemptId, username: value.username, expiresAt: value.expiresAt});
  assert.ok(!JSON.stringify(env.observed).includes(value.pairSecret));
  await env.node('activate').click(); assert.equal(env.observed.length, 1);
  const capture = {token: TOKEN}; env.resolve(capture); await waiting;
  assert.deepEqual(env.submitted, [{pair: value, token: TOKEN}]);
  assert.equal(capture.token, undefined);
  assert.equal(env.node('target').textContent, ''); assert.equal(env.node('pairing').value, '');
  assert.equal(env.node('status').textContent, '已送回星準，請回到原星準登入頁完成登入。');
  assert.equal(env.timers.size, 0); env.destroy();
});

test('cancel, expiry and pagehide stop an armed attempt and ignore late results', async () => {
  for (const end of ['cancel', 'expiry', 'pagehide']) {
    const env = harness(); const value = pair(); await env.prepare(value);
    const waiting = env.node('activate').click();
    if (end === 'cancel') await env.node('cancel').click();
    if (end === 'expiry') env.expire();
    if (end === 'pagehide') env.pagehide();
    assert.ok(env.cancelled.includes(value.attemptId));
    const capture = {token: TOKEN}; env.resolve(capture); await waiting;
    assert.equal(env.submitted.length, 0); assert.equal(capture.token, undefined);
    assert.equal(env.node('target').textContent, ''); assert.equal(env.node('pairing').value, '');
    assert.equal(env.timers.size, 0);
    if (end === 'pagehide') assert.equal(env.body.children.length, 0);
    env.destroy();
  }
});

test('unapproved, expired, malformed and untrusted pairing never arms the helper', async () => {
  for (const value of [pair({origin: 'https://evil.test'}), pair({expiresAt: Date.now() - 1}), pair({password: 'synthetic'}), pair({pairSecret: 'bad'})]) {
    const env = harness(); await env.prepare(value); await env.node('activate').click();
    assert.equal(env.observed.length, 0); assert.equal(env.node('pairing').value, ''); env.destroy();
  }
  const env = harness(); env.node('pairing').value = JSON.stringify(pair());
  await env.node('prepare').click(false); await env.node('activate').click();
  assert.equal(env.observed.length, 0); env.destroy();
});

test('prepared pairing expires before activation and unsupported Safari stops before observing', async () => {
  const expired = harness(); await expired.prepare(); expired.expire(); await expired.node('activate').click();
  assert.equal(expired.observed.length, 0); assert.equal(expired.node('target').textContent, ''); expired.destroy();
  const old = harness({modern: false}); await old.prepare(); await old.node('activate').click();
  assert.equal(old.observed.length, 0); assert.match(old.node('status').textContent, /更新 iOS/); old.destroy();
});

test('unsuccessful or wrong-account observations do not submit', async () => {
  for (const error of ['account_mismatch', 'official_login_failed', 'expired']) {
    const env = harness(); await env.prepare(); const waiting = env.node('activate').click();
    env.resolve({error}); await waiting; assert.equal(env.submitted.length, 0);
    assert.equal(env.node('target').textContent, ''); assert.equal(env.timers.size, 0); env.destroy();
  }
});

test('CSP/network rejection and non-ready response clear state without a fallback', async () => {
  for (const options of [{rejectSubmit: true}, {submitResult: {status: 'pending'}}, {submitResult: {error: 'submission_rejected'}}]) {
    const env = harness(options); await env.prepare(); const waiting = env.node('activate').click();
    const capture = {token: TOKEN}; env.resolve(capture); await waiting;
    assert.equal(env.submitted.length, 1); assert.equal(capture.token, undefined);
    assert.match(env.node('status').textContent, /未完成/); assert.equal(env.node('target').textContent, ''); env.destroy();
  }
});

test('pagehide or expiry during submission clears local state but cannot retract an already sent request', async () => {
  for (const end of ['pagehide', 'expiry']) {
    const env = harness();
    // The controller receives dependencies by value at mount time, so replace
    // its submitted promise through the result object rather than a network.
    env.destroy();
    let releaseSubmit;
    env.deps.submit = (value, token) => {
      env.submitted.push({pair: structuredClone(value), token});
      return new Promise(resolve => { releaseSubmit = resolve; });
    };
    const destroy = mountSafariHandoff(env.deps);
    const host = env.doc.getElementById('xz-tz-handoff-userscript-v1');
    const node = id => host.testShadow.find(id);
    node('pairing').value = JSON.stringify(pair()); await node('prepare').click();
    const waiting = node('activate').click();
    const capture = {token: TOKEN}; env.resolve(capture);
    await Promise.resolve();
    assert.equal(env.submitted.length, 1); assert.equal(node('cancel').disabled, true);
    await node('cancel').click(); assert.match(node('status').textContent, /正在/);
    if (end === 'pagehide') env.pagehide(); else env.expire();
    assert.equal(capture.token, undefined); assert.equal(node('target').textContent, '');
    releaseSubmit({status: 'ready'}); await waiting;
    assert.equal(env.submitted.length, 1);
    assert.doesNotMatch(node('status').textContent, /已送回/);
    if (end === 'pagehide') assert.equal(env.body.children.length, 0);
    destroy();
  }
});

test('generated mobile artifact is deterministic, self-contained and permission-scoped', async () => {
  const source = await readFile(new URL('../public/tz-login-safari.user.js', import.meta.url), 'utf8');
  assert.equal(source, buildSafariSource());
  assert.deepEqual([...source.matchAll(/^\/\/ @match\s+(.*)$/gm)].map(match => match[1]), [ORIGIN + '/*']);
  assert.match(source, /^\/\/ @noframes$/m); assert.match(source, /^\/\/ @inject-into\s+page$/m);
  assert.match(source, /^\/\/ @grant\s+none$/m); assert.match(source, /^\/\/ @run-at\s+document-idle$/m);
  assert.doesNotMatch(source, /@require|@connect|@updateURL|\bGM[._]|\b(?:localStorage|sessionStorage)\b|document\.cookie|console\./);
  assert.doesNotMatch(source, /^import\s/m);
  assert.doesNotThrow(() => new Function(source));
});
