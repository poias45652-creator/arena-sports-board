import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {bookmarkletModule} from './bundle.mjs';
const APP = 'https://xingzhun-tz-handoff-test.onrender.com', PROD = 'https://arena-sports-board.onrender.com', TZ = 'https://www.tz6868.com';
const generated = await readFile(new URL('../tz-handoff-test/bookmarklet-data.js', import.meta.url), 'utf8');
const url = JSON.parse(generated.match(/export const BOOKMARKLET_URL = (.*);\n$/)[1]);
const code = decodeURIComponent(url.slice('javascript:'.length));
const productionGenerated = await readFile(new URL('../app/login/tz-bookmark-data.ts', import.meta.url), 'utf8');
const productionURL = JSON.parse(productionGenerated.match(/export const PRODUCTION_BOOKMARKLET_URL = (.*);\n$/)[1]);
const productionCode = decodeURIComponent(productionURL.slice('javascript:'.length));

class Element {
  children = []; attrs = new Map(); events = new Map(); value = ''; textContent = ''; disabled = false;
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  attachShadow() { return this.shadow = new Element(); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  getAttribute(key) { return this.attrs.get(key); }
  addEventListener(type, fn) { this.events.set(type, fn); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  find(id) { return this.id === id ? this : this.children.map(child => child.find(id)).find(Boolean); }
  set innerHTML(value) { throw Error('HTML insertion'); }
}

function sandbox({javascript = code, ownerOrigin = APP} = {}) {
  const body = new Element(), events = new Map(), timers = new Map(), posts = [], calls = [], navigations = [];
  const doc = {body, documentElement: body, createElement: () => new Element(), getElementById: id => body.find(id)};
  let next = 0;
  const location = {origin: TZ, href: TZ + '/login?id=login', assign: url => navigations.push(url)};
  const owner = {closed: false, postMessage: (message, origin) => posts.push({message: structuredClone(message), origin}), focus() {}};
  class XHR {
    events = new Map(); responseType = '';
    open() {}
    send(body) { this.request = body; }
    addEventListener(type, fn) { this.events.set(type, fn); }
    removeEventListener(type, fn) { if (this.events.get(type) === fn) this.events.delete(type); }
    finish(value) { this.responseURL = TZ + '/api/v2/login'; this.status = 200; this.responseText = JSON.stringify(value); this.events.get('loadend')?.(); }
  }
  const originalOpen = XHR.prototype.open, originalFetch = (...args) => { calls.push(args); return Promise.reject(Error('No network in tests')); };
  const win = {location, opener: owner, fetch: originalFetch, crypto: {getRandomValues: buffer => buffer.fill(7)},
    addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
    removeEventListener(type, fn) { events.get(type)?.delete(fn); }}; win.top = win;
  // Native Window timers reject a foreign receiver. The former permissive
  // Node stubs missed a Chromium Illegal invocation before the first hello.
  function setTimer(fn) { if(this!==undefined&&this!==win)throw new TypeError('Illegal invocation');timers.set(++next,fn);return next; }
  function clearTimer(id) { if(this!==undefined&&this!==win)throw new TypeError('Illegal invocation');timers.delete(id); }
  win.setTimeout=setTimer;win.clearTimeout=clearTimer;
  const context = vm.createContext({window: win, document: doc, location, XMLHttpRequest: XHR, URL, Uint8Array, TextDecoder,
    setTimeout: setTimer, clearTimeout: clearTimer});
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(context, name, {get() { throw Error('storage'); }});
  const result = vm.runInContext(javascript, context);
  const emit = (type, event) => { for (const fn of [...(events.get(type) || [])]) fn(event); };
  return {body, posts, calls, navigations, XHR, win, owner, timers, originalOpen, originalFetch, result,
    message: (value, extra = {}) => emit('message', {source: owner, origin: ownerOrigin, data: value, ...extra}), pagehide: () => emit('pagehide', {})};
}
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('bookmarklet is a deterministic inline artifact with no loader, service submission or per-login credentials', async () => {
  assert.equal(generated, await bookmarkletModule()); assert.equal(generated, await bookmarkletModule());
  assert.ok(url.startsWith('javascript:')); assert.ok(url.length < 50000);
  assert.doesNotMatch(code, /pairSecret|\/api\/tz-handoff\/submit|import\(|<script|\.src\s*=|localStorage|sessionStorage|document\.cookie|console\./);
  assert.doesNotThrow(() => new Function(code));
});

test('production and test builds have one fixed destination each and deterministic module contracts', async () => {
  assert.equal(productionGenerated, await bookmarkletModule('production'));
  assert.equal(productionGenerated, await bookmarkletModule('production'));
  assert.equal(generated, await bookmarkletModule('test'));
  assert.ok(code.includes(APP)); assert.ok(!code.includes(PROD));
  assert.ok(productionCode.includes(PROD)); assert.ok(!productionCode.includes(APP));
  assert.match(code, /["']\/bookmark["']/); assert.doesNotMatch(code, /["']\/platforms["']/);
  assert.match(productionCode, /["']\/platforms["']/); assert.doesNotMatch(productionCode, /["']\/bookmark["']/);
  assert.ok(productionURL.startsWith('javascript:')); assert.ok(productionURL.length < 50000);
  assert.doesNotMatch(productionCode, /__XZ_BOOKMARK_PRODUCTION__|pairSecret|\/api\/tz-handoff\/submit|import\(|<script|\.src\s*=|localStorage|sessionStorage|document\.cookie|console\./);
  assert.doesNotMatch(code, /__XZ_BOOKMARK_PRODUCTION__/);
  assert.doesNotThrow(() => new Function(productionCode));
});

test('builder accepts only the reviewed target enum, not arbitrary origin or return-path options', async () => {
  for (const target of [null, true, 'staging', APP, PROD, '/platforms', {origin: PROD, returnPath: '/platforms'}, ['production']]) {
    await assert.rejects(bookmarkletModule(target), /Unknown fixed bookmarklet target/);
  }
});

test('each actual artifact rejects cross-environment messages and returns only to its own fixed path', async () => {
  for (const variant of [{javascript: code, ownerOrigin: APP, otherOrigin: PROD, path: '/bookmark'},
    {javascript: productionCode, ownerOrigin: PROD, otherOrigin: APP, path: '/platforms'}]) {
    const env = sandbox(variant); const hello = env.posts[0].message;
    assert.equal(env.posts[0].origin, variant.ownerOrigin);
    const common = {channel: hello.channel, version: 1, source: 'owner', clientNonce: hello.clientNonce, ownerNonce: 'd'.repeat(32)};
    env.message({...common, type: 'challenge'}, {origin: variant.otherOrigin});
    assert.deepEqual(env.posts.map(item => item.message.type), ['hello']);
    env.message({...common, type: 'challenge'});
    const publicContext = {attemptId: 'a'.repeat(64), username: 'member1', expiresAt: Date.now() + 100000};
    env.message({...common, type: 'start', publicContext}, {origin: variant.otherOrigin});
    assert.equal(env.XHR.prototype.open, env.originalOpen);
    env.message({...common, type: 'start', publicContext});
    assert.equal(env.posts.at(-1).message.type, 'armed');
    const xhr = new env.XHR(); xhr.open('POST', TZ + '/api/v2/login');
    xhr.finish({code: 200, data: {username: 'member1', token: 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln'}}); await settle();
    assert.equal(env.posts.at(-1).message.type, 'login');
    assert.ok(env.posts.every(item => item.origin === variant.ownerOrigin));
    const signedIn = {...common, type: 'result', attemptId: publicContext.attemptId, status: 'signed_in'};
    env.message(signedIn, {origin: variant.otherOrigin});
    env.message(signedIn, {source: {}});
    env.message({...signedIn, ownerNonce: 'e'.repeat(32)});
    env.message({...signedIn, attemptId: 'f'.repeat(64)});
    env.message({...signedIn, returnURL: 'https://evil.test/'});
    assert.deepEqual(env.navigations, []);
    env.message({...signedIn, status: 'ready'}); assert.deepEqual(env.navigations, []);
    env.message(signedIn); assert.deepEqual(env.navigations, [variant.ownerOrigin + variant.path]);
    assert.equal(env.calls.length, 0); assert.equal(env.timers.size, 0);
  }
});

test('the actual minified bookmarklet handshakes, observes normal XHR without reading its body and sends one token', async () => {
  const env = sandbox(); assert.equal(env.result, undefined);
  assert.equal(env.posts.length, 1); assert.equal(env.posts[0].origin, APP);
  const hello = env.posts[0].message;
  const common = {channel: hello.channel, version: 1, source: 'owner', clientNonce: hello.clientNonce, ownerNonce: 'd'.repeat(32)};
  env.message({...common, type: 'challenge'});
  const publicContext = {attemptId: 'a'.repeat(64), username: 'member1', expiresAt: Date.now() + 100000};
  env.message({...common, type: 'start', publicContext});
  assert.equal(env.posts.at(-1).message.type, 'armed');
  let bodyReads = 0;
  const xhr = new env.XHR(); xhr.open('POST', TZ + '/api/v2/login');
  xhr.send(new Proxy({}, {get() { bodyReads++; throw Error('credentials body read'); }}));
  xhr.finish({code: 200, data: {username: 'member1', token: 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln'}});
  await settle();
  assert.equal(bodyReads, 0); assert.equal(env.calls.length, 0);
  assert.deepEqual(env.posts.map(item => item.message.type), ['hello', 'ready', 'armed', 'login']);
  assert.ok(env.posts.every(item => item.origin === APP));
  assert.equal(env.XHR.prototype.open, env.originalOpen); assert.equal(env.win.fetch, env.originalFetch);
  env.message({...common, type: 'result', attemptId: publicContext.attemptId, status: 'ready'});
  assert.equal(env.navigations.length, 0);
  env.message({...common, type: 'result', attemptId: publicContext.attemptId, status: 'signed_in'});
  assert.deepEqual(env.navigations, [APP + '/bookmark']);
  env.message({...common, type: 'result', attemptId: publicContext.attemptId, status: 'signed_in'});
  assert.equal(env.navigations.length, 1); assert.equal(env.timers.size, 0);
});

test('normal TZ navigation after token transfer does not retract owner verification', async () => {
  const env = sandbox(); const hello = env.posts[0].message;
  const common = {channel: hello.channel, version: 1, source: 'owner', clientNonce: hello.clientNonce, ownerNonce: 'e'.repeat(32)};
  env.message({...common, type: 'challenge'});
  env.message({...common, type: 'start', publicContext: {attemptId: 'a'.repeat(64), username: 'member1', expiresAt: Date.now() + 100000}});
  const xhr = new env.XHR(); xhr.open('POST', TZ + '/api/v2/login');
  xhr.finish({code: 200, data: {username: 'member1', token: 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln'}}); await settle();
  env.pagehide(); await settle();
  assert.deepEqual(env.posts.map(item => item.message.type), ['hello', 'ready', 'armed', 'login']);
  assert.equal(env.body.children.length, 0); assert.equal(env.timers.size, 0);
});
