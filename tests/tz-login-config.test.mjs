import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const moduleUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const compile = path => ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
}).outputText;
const configUrl = moduleUrl(compile('lib/tz-login-config.ts'));
const {createTzLoginConfigReader, readTzLoginConfig, TzLoginConfigError} = await import(configUrl);
const fixture = () => ({code: 200, data: {captcha: {
  enforce: true, provider: 'turnstile', sitekey: '0x4AAAAAAF8nazVaG7dEtS1M',
  actions: {'/api/v2/login': 'login', '/api/v1/register': 'register'},
}, privateUnknownField: 'provider-private-fixture'}});
const expected = {required: true, provider: 'turnstile', siteKey: '0x4AAAAAAF8nazVaG7dEtS1M', action: 'login'};

test('reads only the fixed official JSON endpoint and exposes the observed public captcha contract', async () => {
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://www.tz6868.com/api/v1/config');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(options.headers, {Accept: 'application/json'});
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(fixture());
  };
  const result = await readTzLoginConfig(fetcher);
  assert.deepEqual(result, expected);
  assert.ok(!JSON.stringify(result).includes('provider-private-fixture'));
  assert.ok(Object.isFrozen(result));
});

test('coalesces concurrent reads, refreshes after 30 seconds, and never serves stale data after failure', async () => {
  let clock = 0, calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const reader = createTzLoginConfigReader(async () => {
    calls++;
    if (calls === 1) await gate;
    if (calls === 2) throw new Error('upstream-secret-fixture');
    return Response.json(fixture());
  }, () => clock);
  const first = reader(), second = reader();
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await first, expected);
  assert.deepEqual(await second, expected);
  clock = 29_999;
  assert.deepEqual(await reader(), expected);
  assert.equal(calls, 1);
  clock = 30_000;
  await assert.rejects(reader, error => error.code === 'tz_config_unavailable' && !error.message.includes('secret'));
  await assert.rejects(reader, TzLoginConfigError);
  assert.equal(calls, 2);
  clock = 33_000;
  assert.deepEqual(await reader(), expected);
  assert.equal(calls, 3);
});

test('disabled, unknown, or changed challenge contracts fail closed', async () => {
  const variants = [
    {enforce: false}, {enforce: 'true'}, {provider: 'friendlycaptcha'}, {provider: ''},
    {actions: {'/api/v1/login': 'login'}}, {actions: {'/api/v2/login': 'register'}},
    {sitekey: ''}, {sitekey: 'https://attacker.test/key'}, {sitekey: '0x4AAAAAAF8nazVaG7dEtS1M\n'},
    {sitekey: null}, {actions: []},
  ];
  for (const variant of variants) {
    const payload = fixture();
    Object.assign(payload.data.captcha, variant);
    await assert.rejects(createTzLoginConfigReader(async () => Response.json(payload)),
      error => error instanceof TzLoginConfigError && error.code === 'tz_config_unsupported');
  }
  for (const payload of [null, [], {}, {code: '200', data: fixture().data}, {code: 200, data: {}}]) {
    await assert.rejects(createTzLoginConfigReader(async () => Response.json(payload)), TzLoginConfigError);
  }
});

test('HTTP errors, redirects, non-JSON and malformed bodies return only safe configuration errors', async () => {
  const sources = [
    () => new Response('upstream-secret-fixture', {status: 503}),
    () => new Response(null, {status: 302, headers: {Location: 'https://attacker.test/'}}),
    () => new Response('<html>upstream-secret-fixture</html>', {headers: {'Content-Type': 'text/html'}}),
    () => new Response('{private-secret', {headers: {'Content-Type': 'application/json'}}),
    () => { throw new Error('https://private.test/?token=upstream-secret-fixture'); },
  ];
  for (const source of sources) {
    await assert.rejects(createTzLoginConfigReader(async () => source()), error => {
      assert.equal(error.code, 'tz_config_unavailable');
      assert.ok(!error.message.includes('secret'));
      return true;
    });
  }
});

test('bounds declared and streamed bytes, cancels oversized streams, and rejects invalid UTF-8', async () => {
  await assert.rejects(createTzLoginConfigReader(async () => new Response('{}', {
    headers: {'Content-Type': 'application/json', 'Content-Length': String(128 * 1024 + 1)},
  })), TzLoginConfigError);
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(128 * 1024 + 1)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(createTzLoginConfigReader(async () => new Response(stream, {
    headers: {'Content-Type': 'application/json'},
  })), TzLoginConfigError);
  assert.equal(cancelled, true);
  await assert.rejects(createTzLoginConfigReader(async () => new Response(new Uint8Array([0xff]), {
    headers: {'Content-Type': 'application/json'},
  })), TzLoginConfigError);
});

test('public route returns only allowlisted configuration or a safe 503 without upstream details', async () => {
  globalThis.__tzConfigTestRead = async () => expected;
  const stubUrl = moduleUrl(`export {TzLoginConfigError} from ${JSON.stringify(configUrl)}; export const readTzLoginConfig=()=>globalThis.__tzConfigTestRead();`);
  const route = await import(moduleUrl(compile('app/api/tz-login-config/route.ts').replace("'@/lib/tz-login-config'", JSON.stringify(stubUrl))));
  try {
    const success = await route.GET();
    assert.equal(success.status, 200);
    assert.equal(success.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await success.json(), expected);
    for (const error of [new Error('provider-secret-fixture'), new TzLoginConfigError('tz_config_unsupported')]) {
      globalThis.__tzConfigTestRead = async () => { throw error; };
      const failure = await route.GET();
      assert.equal(failure.status, 503);
      assert.equal(failure.headers.get('Cache-Control'), 'no-store');
      const payload = await failure.json();
      assert.deepEqual(Object.keys(payload).sort(), ['code', 'error']);
      assert.ok(!payload.error.includes('secret'));
      assert.match(payload.error, /TZ 登入驗證/);
    }
  } finally { delete globalThis.__tzConfigTestRead; }
});
