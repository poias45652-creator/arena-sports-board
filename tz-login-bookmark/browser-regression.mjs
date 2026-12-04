// Native Chromium regression. Every request is fulfilled by an in-memory
// fixture or aborted; this script never contacts TZ or the deployed test app.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BOOKMARKLET_URL} from '../tz-handoff-test/bookmarklet-data.js';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const APP = 'https://xingzhun-tz-handoff-test.onrender.com';
const TZ = 'https://www.tz6868.com';
const APP_PAGE = APP + '/bookmark';
const TZ_LOGIN = TZ + '/login?id=login';
const USERNAME = 'fixture-tz';
const ATTEMPT = 'a'.repeat(64), SECRET = 'b'.repeat(64);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN = [encode({alg: 'HS256', typ: 'JWT'}), encode({sub: 'synthetic-only'}), 'c3ludGhldGlj'].join('.');
const sourceRoot = new URL('../tz-handoff-test/', import.meta.url);
const files = {
  '/bookmark': 'bookmark.html', '/bookmark-client.js': 'bookmark-client.js',
  '/bookmarklet-data.js': 'bookmarklet-data.js', '/bookmark.css': 'bookmark.css', '/styles.css': 'styles.css',
};
const assets = new Map(await Promise.all(Object.entries(files).map(async ([path, name]) => [path, await readFile(new URL(name, sourceRoot))])));
const serverSource = await readFile(new URL('server.ts', sourceRoot), 'utf8');
const csp = serverSource.match(/const CSP="([^"]+)";/)?.[1];
assert.ok(csp?.includes("script-src 'self'"), 'The fixture must preserve the application CSP');
assert.ok(BOOKMARKLET_URL.startsWith('javascript:'), 'Build the actual bookmarklet before running this regression');
const headers = {'Content-Security-Policy': csp, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff'};
const fixtureHTML = '<!doctype html><meta charset="utf-8"><title>Synthetic TZ fixture</title><h1>Offline browser fixture</h1>';
const unsigned = {signedIn: false, testOnly: true, productionAccess: false};
const signed = {signedIn: true, username: USERNAME, memberId: 'tz:42', testOnly: true, productionAccess: false};
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
async function bounded(promise, description, timeout = 10000) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(description)), timeout); })]); }
  finally { clearTimeout(timer); }
}
function safeError(error) {
  const name = /^[A-Za-z]{1,40}$/.test(error?.name || '') ? error.name : 'Error';
  return name + (String(error?.message).includes('Illegal invocation') ? ' (Illegal invocation)' : '');
}

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}),
  headless: true, args: ['--no-sandbox', '--disable-background-networking'],
});

async function fixture({holdSubmit = false} = {}) {
  const context = await browser.newContext({serviceWorkers: 'block'});
  context.setDefaultTimeout(10000);
  const state = {errors: [], blocked: [], routeErrors: [], order: [], signedIn: false, ready: false,
    submitCount: 0, completeCount: 0, cancelCount: 0, loginCount: 0, returns: 0,
    submitSeen: deferred(), submitGate: deferred(), owner: null, popup: null};
  context.on('page', page => page.on('pageerror', error => state.errors.push(safeError(error))));
  await context.addInitScript(() => {
    // Record message types only. Never retain payloads, accounts or capabilities.
    window.__bookmarkRegressionTypes = [];
    window.addEventListener('message', event => {
      const data = event.data;
      if (data?.channel === 'xingzhun-tz-bookmark' &&
          ['hello', 'challenge', 'ready', 'start', 'armed', 'login', 'result', 'error', 'unavailable', 'cancel'].includes(data.type) &&
          window.__bookmarkRegressionTypes.length < 32) window.__bookmarkRegressionTypes.push(data.type);
    });
  });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const json = value => route.fulfill({status: 200, headers: url.origin === APP ? headers : {}, contentType: 'application/json', body: JSON.stringify(value)});
    try {
      if ((url.origin === APP || url.origin === TZ) && url.pathname === '/favicon.ico') return await route.fulfill({status: 204, body: ''});
      if (url.origin === TZ) {
        if (method === 'GET' && ['/login', '/home'].includes(url.pathname)) return await route.fulfill({contentType: 'text/html', body: fixtureHTML});
        if (method === 'POST' && url.pathname === '/api/v2/login') {
          state.loginCount++; state.order.push('fixture:login');
          return await json({code: 200, data: {username: USERNAME, user_id: 42, token: TOKEN}});
        }
      }
      if (url.origin === APP) {
        if (method === 'GET' && assets.has(url.pathname)) {
          if (url.pathname === '/bookmark' && request.frame().page() === state.popup) {
            state.returns++; state.order.push('popup:return');
          }
          const contentType = url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'text/html';
          return await route.fulfill({headers, contentType, body: assets.get(url.pathname)});
        }
        if (method === 'GET' && url.pathname === '/api/test-config') return await json({username: USERNAME, testOnly: true});
        if (method === 'GET' && url.pathname === '/api/test-session') {
          state.order.push(state.signedIn ? 'session:verified' : 'session:unsigned');
          return await json(state.signedIn ? signed : unsigned);
        }
        if (url.pathname === '/api/tz-handoff') {
          if (method === 'POST') {
            assert.ok(request.postDataJSON()?.username === USERNAME, 'Unexpected fixture account');
            return await json({attemptId: ATTEMPT, pairSecret: SECRET, expiresAt: Date.now() + 180000});
          }
          if (method === 'DELETE') { state.cancelCount++; state.order.push('attempt:cancel'); return await json({cancelled: true}); }
          if (method === 'GET') return await json({status: state.ready ? 'ready' : 'pending'});
        }
        if (method === 'POST' && url.pathname === '/api/tz-handoff/submit') {
          const data = request.postDataJSON();
          assert.ok(Object.keys(data).sort().join(',') === 'attemptId,pairSecret,token' &&
            data.attemptId === ATTEMPT && data.pairSecret === SECRET && data.token === TOKEN, 'Synthetic submission mismatch');
          state.submitCount++; state.order.push('attempt:submit'); state.submitSeen.resolve();
          if (holdSubmit) await state.submitGate.promise;
          state.ready = true;
          return await json({status: 'ready'});
        }
        if (method === 'POST' && url.pathname === '/api/tz-handoff/complete') {
          assert.ok(state.ready, 'Completion preceded the synthetic identity check');
          state.completeCount++; state.order.push('attempt:complete'); state.signedIn = true;
          return await json({signedIn: true});
        }
      }
      state.blocked.push('non-fixture request');
      await route.abort('blockedbyclient');
    } catch (error) {
      state.routeErrors.push(safeError(error));
      await route.abort('failed').catch(() => {});
    }
  });
  return {context, state, async close() { state.submitGate.resolve(); await context.close(); }};
}

async function executeBookmark(page) {
  // Execute the generated javascript: URL, preserving native Window timers.
  await page.evaluate(url => { location.href = url; }, BOOKMARKLET_URL);
}
async function startFlow(f) {
  const owner = await f.context.newPage(); f.state.owner = owner;
  await owner.goto(APP_PAGE);
  await owner.waitForFunction(() => !document.getElementById('bookmark-start').disabled);
  const created = owner.waitForEvent('popup');
  await owner.locator('#bookmark-start').click();
  const popup = await created; f.state.popup = popup;
  await popup.waitForURL(TZ_LOGIN);
  await executeBookmark(popup);
  await owner.waitForFunction(() => document.getElementById('status-line').textContent.includes('書籤已準備'));
  assert.deepEqual(await owner.evaluate(() => window.__bookmarkRegressionTypes.slice(0, 3)), ['hello', 'ready', 'armed']);
  assert.deepEqual(await popup.evaluate(() => window.__bookmarkRegressionTypes.slice(0, 2)), ['challenge', 'start']);
  return {owner, popup};
}
async function syntheticLogin(popup, method) {
  await popup.evaluate(async transport => {
    if (transport === 'fetch') {
      const response = await fetch('/api/v2/login', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      await response.arrayBuffer();
      return;
    }
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest(); xhr.open('POST', '/api/v2/login'); xhr.responseType = 'json';
      xhr.onload = () => xhr.status === 200 ? resolve() : reject(Error('Synthetic XHR failed'));
      xhr.onerror = () => reject(Error('Synthetic XHR failed')); xhr.send('{}');
    });
  }, method);
}
async function confirmedReturn(f, owner, popup) {
  await owner.locator('#success-panel').waitFor({state: 'visible'});
  await popup.waitForURL(APP_PAGE);
  await popup.locator('#success-panel').waitFor({state: 'visible'});
  assert.equal(await owner.locator('#success-member-id').innerText(), 'tz:42');
  assert.equal(f.state.submitCount, 1); assert.equal(f.state.completeCount, 1); assert.equal(f.state.returns, 1);
  const completed = f.state.order.indexOf('attempt:complete');
  const verified = f.state.order.indexOf('session:verified');
  const returned = f.state.order.indexOf('popup:return');
  assert.ok(completed >= 0 && completed < verified && verified < returned, 'Popup returned before owner session confirmation');
  assert.equal(f.state.cancelCount, 0);
}
function healthy(f) {
  assert.deepEqual(f.state.errors, [], 'Unexpected native browser error');
  assert.deepEqual(f.state.routeErrors, [], 'Fixture handler failed');
  assert.deepEqual(f.state.blocked, [], 'A non-fixture request was blocked');
}

const cases = [
  ['fetch login and confirmed return', async () => {
    const f = await fixture();
    try { const {owner, popup} = await startFlow(f); await syntheticLogin(popup, 'fetch'); await confirmedReturn(f, owner, popup); healthy(f); }
    finally { await f.close(); }
  }],
  ['XHR login and return after runtime destruction', async () => {
    const f = await fixture({holdSubmit: true});
    try {
      const {owner, popup} = await startFlow(f); await syntheticLogin(popup, 'xhr');
      await bounded(f.state.submitSeen.promise, 'Synthetic XHR result did not reach the owner');
      await popup.goto(TZ + '/home');
      assert.equal(await popup.locator('#xz-tz-bookmark-v1').count(), 0);
      f.state.submitGate.resolve(); await confirmedReturn(f, owner, popup); healthy(f);
    } finally { await f.close(); }
  }],
  ['owner cancellation cleans up native timers', async () => {
    const f = await fixture();
    try {
      const {owner, popup} = await startFlow(f); await owner.locator('#cancel-button').click();
      await popup.waitForFunction(() => document.getElementById('xz-tz-bookmark-v1')?.getAttribute('data-state') === 'done');
      await owner.waitForFunction(() => !document.getElementById('bookmark-start').disabled);
      assert.equal(await popup.evaluate(() => typeof window.__xzOfficialLoginObserverV1), 'undefined');
      assert.equal(f.state.cancelCount, 1); assert.equal(f.state.submitCount, 0); assert.equal(f.state.completeCount, 0); healthy(f);
    } finally { await f.close(); }
  }],
  ['missing opener ends with a diagnostic', async () => {
    const f = await fixture();
    try {
      const page = await f.context.newPage(); await page.goto(TZ_LOGIN); await executeBookmark(page);
      await page.waitForFunction(() => document.getElementById('xz-tz-bookmark-v1')?.getAttribute('data-state') === 'done');
      const session = await f.context.newCDPSession(page);
      try {
        const tree = await session.send('Accessibility.getFullAXTree');
        assert.ok(tree.nodes.some(node => node.name?.value?.includes('沒有可用的原星準連線')), 'Missing-opener diagnostic was not visible');
      } finally { await session.detach(); }
      assert.equal(await page.evaluate(() => typeof window.__xzOfficialLoginObserverV1), 'undefined');
      assert.equal(f.state.submitCount, 0); assert.equal(f.state.completeCount, 0); assert.equal(f.state.loginCount, 0); healthy(f);
    } finally { await f.close(); }
  }],
];

try {
  for (const [name, run] of cases) {
    try { await run(); console.log('PASS ' + name); }
    catch (error) { throw Error(name + ': ' + safeError(error), {cause: undefined}); }
  }
  console.log('4/4 native browser regressions passed; all requests intercepted.');
} finally { await browser.close(); }
