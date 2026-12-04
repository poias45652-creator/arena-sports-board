import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createAutoMonitor} from './auto-monitor.js';
import {validatePairing} from './config.js';
const APP = 'https://xingzhun-tz-handoff-test.onrender.com', TZ = 'https://www.tz6868.com', EXT = 'chrome-extension://helper/';
const pair = () => ({origin: APP, attemptId: 'a'.repeat(64), pairSecret: 'b'.repeat(64), username: 'member1', expiresAt: Date.now() + 100000});
const validate = value => { validatePairing({...value, origin: 'https://arena-sports-board.onrender.com'}); if (value.origin !== APP) throw Error(); return {...value}; };
const sender = (extra = {}) => ({id: 'helper', url: APP + '/login', frameId: 0, documentId: 'owner-doc', tab: {id: 1}, ...extra});
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {resolve, reject, promise}; };
class Event { listeners = new Set(); addListener = fn => this.listeners.add(fn); removeListener = fn => this.listeners.delete(fn); emit(...args) { for (const fn of [...this.listeners]) fn(...args); } }

async function background({deferCreate = false} = {}) {
  const source = (await readFile(new URL('./auto-background.js', import.meta.url), 'utf8')).replace(/^import .*;\n/, '');
  let listener; const created = deferred(), calls = [], timers = new Map(); let next = 0;
  const chrome = {runtime: {id: 'helper', getURL: file => EXT + file, onMessage: {addListener: fn => { listener = fn; }}}, tabs: {
    create: options => { calls.push(options); return deferCreate ? created.promise : Promise.resolve({id: 2}); },
    get: async () => ({id: 2, url: EXT + 'monitor.html'})}};
  vm.runInNewContext(source, {chrome, validatePairing: validate, URL, setTimeout: fn => { timers.set(++next, fn); return next; }, clearTimeout: id => timers.delete(id)});
  const message = (value, from = sender()) => new Promise(resolve => { if (listener(value, from, resolve) !== true) resolve(undefined); });
  return {message, calls, created, timers};
}

test('automatic broker rejects wrong origin, frame and missing owner document before creating tabs', async () => {
  const env = await background();
  for (const from of [sender({id: 'other'}), sender({url: 'https://evil.test/'}), sender({url: APP + '/success'}), sender({frameId: 2}), sender({documentId: undefined})]) {
    assert.equal(await env.message({type: 'auto-start', requestId: 'request123', pair: pair()}, from), undefined);
  }
  assert.equal(env.calls.length, 0);
});

test('automatic broker binds the initiating document and supports monitor senders without tab', async () => {
  const env = await background(); const value = pair();
  assert.deepEqual(plain(await env.message({type: 'auto-start', requestId: 'request123', pair: value})), {started: true});
  const monitor = {id: 'helper', url: EXT + 'monitor.html'};
  const result = plain(await env.message({type: 'auto-claim', monitorTabId: 2}, monitor));
  assert.deepEqual(result, {pair: value, owner: {tabId: 1, documentId: 'owner-doc', origin: APP}});
  assert.deepEqual(plain(await env.message({type: 'auto-claim', monitorTabId: 2}, monitor)), {error: 'expired'});
  assert.equal(env.timers.size, 0);
});

test('automatic broker closes a cancellation race while creating the monitor and denies replay', async () => {
  const env = await background({deferCreate: true}); const value = pair();
  const start = env.message({type: 'auto-start', requestId: 'request123', pair: value});
  assert.deepEqual(plain(await env.message({type: 'auto-start', requestId: 'request124', pair: value})), {error: 'busy'});
  await env.message({type: 'auto-cancel', attemptId: value.attemptId}, sender({documentId: 'other-doc'}));
  assert.deepEqual(plain(await env.message({type: 'auto-cancel', attemptId: value.attemptId})), {cancelled: true});
  env.created.resolve({id: 2}); assert.deepEqual(plain(await start), {error: 'cancelled'});
  assert.deepEqual(plain(await env.message({type: 'auto-claim', monitorTabId: 2}, {id: 'helper', url: EXT + 'monitor.html'})), {error: 'expired'});
});

function monitor({deferCreate = false, blankLoading = false, deferClaim = false, deferArm = false, deferSubmit = false} = {}) {
  const capture = deferred(), created = deferred(), claimed = deferred(), armed = deferred(), submitted = deferred();
  const calls = [], statuses = [], updates = [], timeouts = new Map(); let nextTimer = 0, ownerPresent = true, observerInstalled = false;
  const events = {updated: new Event(), removed: new Event(), message: new Event()}, page = new Map();
  const value = pair(); const claim = {pair: value, owner: {tabId: 1, documentId: 'owner-doc', origin: APP}};
  const ui = Object.fromEntries(['status', 'cancel', 'tz'].map(name => [name, {textContent: '', disabled: false, addEventListener() {}}]));
  const api = {runtime: {id: 'helper', onMessage: events.message, sendMessage: async () => deferClaim ? claimed.promise : claim},
    tabs: {onUpdated: events.updated, onRemoved: events.removed, getCurrent: async () => ({id: 2}),
      get: async id => id === 1 ? {id, url: ownerPresent ? APP + '/login' : 'https://evil.test/'} : blankLoading ? {id, url: 'about:blank', pendingUrl: TZ + '/login?id=login', status: 'loading'} : {id, url: TZ + '/login?id=login', status: 'complete'},
      create: options => { calls.push({create: options}); return deferCreate ? created.promise : Promise.resolve({id: 3}); },
      update: async (id, options) => { updates.push({id, options}); },
      sendMessage: async (id, message, options) => { statuses.push({id, ...message, options}); }},
    scripting: {executeScript: async options => {
      calls.push(options);
      switch (options.func.name) {
        case 'ownerIdentity': if (!ownerPresent) throw Error('document missing'); return [{documentId: 'owner-doc', result: {origin: APP, pathname: '/login', main: true}}];
        case 'officialIdentity': return [{documentId: 'tz-doc', result: {origin: TZ, main: true}}];
        case 'observeOfficialLogin': observerInstalled = !deferArm; return capture.promise;
        case 'cancelOfficialLogin': if (observerInstalled) capture.resolve([{result: {error: 'cancelled'}}]); return [];
        case 'submitOfficialLogin': return deferSubmit ? submitted.promise : [{result: {status: 'ready'}}];
        default: return deferArm ? armed.promise : [{result: true}];
      }
    }}};
  const session = createAutoMonitor({api, ui, validate, win: {addEventListener: (name, fn) => page.set(name, fn), removeEventListener: name => page.delete(name)},
    timers: {setTimeout: fn => { timeouts.set(++nextTimer, fn); return nextTimer; }, clearTimeout: id => timeouts.delete(id)}});
  return {session, api, ui, events, calls, statuses, updates, timeouts, value, claim, capture, created, claimed, armed, submitted,
    removeOwner() { ownerPresent = false; }, installObserver() { observerInstalled = true; }, pagehide() { page.get('pagehide')?.(); }};
}

test('automatic monitor pins both documents, opens the fixed TZ login and returns only after ready', async () => {
  const env = monitor(); const run = env.session.run(); await tick();
  assert.deepEqual(env.calls.find(item => item.create)?.create, {url: TZ + '/login?id=login', active: false});
  assert.equal(env.updates[0].id, 3);
  const observation = env.calls.find(item => item.func?.name === 'observeOfficialLogin');
  assert.deepEqual(observation.target, {tabId: 3, documentIds: ['tz-doc']});
  assert.ok(!JSON.stringify(observation.args).includes(env.value.pairSecret));
  const token = {token: 'synthetic.token.value'}; env.capture.resolve([{result: token}]); await run;
  assert.deepEqual(env.statuses.map(item => item.status), ['waiting', 'submitting', 'ready']);
  assert.ok(env.statuses.every(item => item.options.documentId === 'owner-doc'));
  assert.deepEqual(env.updates.map(item => item.id), [3, 1]); assert.equal(token.token, undefined);
  assert.equal(env.timeouts.size, 0);
});

test('claimed monitor receives cancellation itself and owner navigation stops before submission', async () => {
  for (const mode of ['cancel', 'navigate', 'close']) {
    const env = monitor(); const run = env.session.run(); await tick();
    if (mode === 'cancel') env.events.message.emit({type: 'auto-cancel', attemptId: env.value.attemptId}, sender(), () => {});
    if (mode === 'navigate') env.events.updated.emit(1, {status: 'loading'}, {});
    if (mode === 'close') env.events.removed.emit(1);
    await run;
    assert.equal(env.calls.filter(item => item.func?.name === 'submitOfficialLogin').length, 0);
    assert.equal(env.updates.filter(item => item.id === 1).length, 0);
    assert.equal(env.timeouts.size, 0);
  }
});

test('late creation and early pre-claim cancellation never inject into TZ', async () => {
  const env = monitor({deferCreate: true}); const run = env.session.run(); await tick();
  await env.session.stop(); env.created.resolve({id: 3}); await run;
  assert.equal(env.calls.filter(item => item.func?.name === 'officialIdentity').length, 0);
  const early = monitor({deferClaim: true}); const runEarly = early.session.run(); await tick();
  early.events.message.emit({type: 'auto-cancel', attemptId: early.value.attemptId}, sender(), () => {});
  early.claimed.resolve(early.claim); await runEarly;
  assert.equal(early.calls.filter(item => item.create).length, 0);
});

test('new official tab may load from about blank, but a foreign redirect fails closed', async () => {
  for (const accepted of [true, false]) {
    const env = monitor({blankLoading: true}); const run = env.session.run(); await tick();
    assert.equal(env.calls.filter(item => item.func?.name === 'officialIdentity').length, 0);
    env.events.updated.emit(3, {status: 'complete'}, {id: 3, status: 'complete', url: accepted ? TZ + '/login?id=login' : 'https://evil.test/'});
    await tick();
    if (accepted) { assert.equal(env.updates[0].id, 3); await env.session.stop(); }
    await run;
    if (!accepted) assert.equal(env.updates.length, 0);
  }
});

test('cancellation during arming cancels a late-installed observer a second time', async () => {
  const env = monitor({deferArm: true}); const run = env.session.run(); await tick();
  await env.session.stop(); env.installObserver(); env.armed.resolve([{result: true}]); await run;
  assert.ok(env.calls.filter(item => item.func?.name === 'cancelOfficialLogin').length >= 2);
  assert.equal(env.updates.length, 0);
});

test('replaced owner document and late ready after cancellation cannot submit or focus owner', async () => {
  const env = monitor(); const run = env.session.run(); await tick(); env.removeOwner(); env.capture.resolve([{result: {token: 'synthetic.token.value'}}]); await run;
  assert.equal(env.calls.filter(item => item.func?.name === 'submitOfficialLogin').length, 0);
  assert.equal(env.updates.filter(item => item.id === 1).length, 0);
  const late = monitor({deferSubmit: true}); const runLate = late.session.run(); await tick(); late.capture.resolve([{result: {token: 'synthetic.token.value'}}]); await tick();
  await late.session.stop(); late.submitted.resolve([{result: {status: 'ready'}}]); await runLate;
  assert.equal(late.statuses.filter(item => item.status === 'ready').length, 0);
  assert.equal(late.updates.filter(item => item.id === 1).length, 0);
});
