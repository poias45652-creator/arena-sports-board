import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {bookmarkletModule} from './bundle.mjs';
const APP = 'https://xingzhun-tz-handoff-test.onrender.com', TZ = 'https://www.tz6868.com';
const generated = await readFile(new URL('../tz-handoff-test/bookmarklet-data.js', import.meta.url), 'utf8');
const url = JSON.parse(generated.match(/export const BOOKMARKLET_URL = (.*);\n$/)[1]);
const code = decodeURIComponent(url.slice('javascript:'.length));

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

function sandbox() {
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
  const result = vm.runInContext(code, context);
  const emit = (type, event) => { for (const fn of [...(events.get(type) || [])]) fn(event); };
  return {body, posts, calls, navigations, XHR, win, owner, timers, originalOpen, originalFetch, result,
    message: value => emit('message', {source: owner, origin: APP, data: value}), pagehide: () => emit('pagehide', {})};
}
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('bookmarklet is a deterministic inline artifact with no loader, service submission or per-login credentials', async () => {
  assert.equal(generated, await bookmarkletModule()); assert.equal(generated, await bookmarkletModule());
  assert.ok(url.startsWith('javascript:')); assert.ok(url.length < 50000);
  assert.doesNotMatch(code, /pairSecret|\/api\/tz-handoff\/submit|import\(|<script|\.src\s*=|localStorage|sessionStorage|document\.cookie|console\./);
  assert.doesNotThrow(() => new Function(code));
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
