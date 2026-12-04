import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const helperDir = fileURLToPath(new URL('.', import.meta.url));
const script = fileURLToPath(new URL('./build-chrome.py', import.meta.url));
const PROD = 'https://arena-sports-board.onrender.com';
const TEST = 'https://xingzhun-tz-handoff-test.onrender.com';
const TZ = 'https://www.tz6868.com';
const env = {...process.env, PYTHONDONTWRITEBYTECODE: '1'};
const python = `
import importlib.util, io, json, zipfile
spec = importlib.util.spec_from_file_location('helper_build', 'build-chrome.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
result = {}
for name, test_mode in [('production', False), ('test', True)]:
    first = module.archive_bytes(test_mode)
    assert first == module.archive_bytes(test_mode)
    with zipfile.ZipFile(io.BytesIO(first)) as archive:
        result[name] = {entry: archive.read(entry).decode() for entry in archive.namelist()}
print(json.dumps(result))
`;
const archives = JSON.parse(execFileSync('python3', ['-c', python], {cwd: helperDir, env, encoding: 'utf8'}));
const files = mode => Object.fromEntries(Object.entries(archives[mode]).map(([name, value]) => [name.split('/')[1], value]));
const bundles = {production: files('production'), test: files('test')};
const pairing = origin => ({origin, attemptId: 'a'.repeat(64), pairSecret: 'b'.repeat(64), expiresAt: Date.now() + 100000, username: 'member1'});

test('test and production archives contain only runtime files and isolated destination domains', async () => {
  const runtime = ['README.md', 'background.js', 'config.js', 'manifest.json', 'monitor.html', 'monitor.js', 'observer.js', 'popup.html', 'popup.js', 'style.css', 'submit.js'];
  for (const [mode, data] of Object.entries(bundles)) {
    const expected = mode === 'test' ? runtime.filter(name => !['background.js', 'monitor.js', 'popup.html', 'popup.js'].includes(name)).concat(['auto-background.js', 'auto-bridge.js', 'auto-monitor.js']) : runtime;
    assert.deepEqual(Object.keys(data).sort(), [...expected].sort());
    const destination = mode === 'test' ? TEST : PROD;
    const excluded = mode === 'test' ? PROD : TEST;
    const manifest = JSON.parse(data['manifest.json']);
    assert.deepEqual(manifest.host_permissions, [TZ + '/*', destination + '/*']);
    assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
    for (const [name, source] of Object.entries(data)) {
      if (name !== 'README.md' || mode === 'test') assert.ok(!source.includes(excluded), mode + '/' + name);
    }
    assert.ok(data['monitor.html'].includes('href="' + destination + '/login"'));
    assert.equal(data['observer.js'], await readFile(new URL('./observer.js', import.meta.url), 'utf8'));
  }
  assert.match(JSON.parse(bundles.test['manifest.json']).name, /獨立測試站/);
  const auto = JSON.parse(bundles.test['manifest.json']);
  assert.equal(auto.version, '0.2.0'); assert.equal(auto.background.service_worker, 'auto-background.js');
  assert.deepEqual(auto.content_scripts, [{matches: [TEST + '/*'], js: ['auto-bridge.js'], all_frames: false, run_at: 'document_start', world: 'ISOLATED'}]);
  assert.equal(auto.externally_connectable, undefined); assert.equal(auto.action.default_popup, undefined);
  for (const [name, source] of Object.entries(bundles.production)) {
    assert.equal(source, await readFile(new URL('./' + name, import.meta.url), 'utf8'));
  }
  assert.ok(Object.keys(archives.test).every(name => name.startsWith('tz-login-helper-test/')));
  assert.ok(Object.keys(archives.production).every(name => name.startsWith('tz-login-helper/')));
});

test('each packaged config accepts only its own origin and rejects cross-environment pairing', () => {
  for (const [mode, source] of Object.entries(bundles)) {
    const config = vm.runInNewContext(source['config.js'].replaceAll('export ', '') + '\n({validatePairing, ALLOWED_ORIGINS});');
    const own = mode === 'test' ? TEST : PROD;
    assert.equal(config.ALLOWED_ORIGINS.length, 1); assert.equal(config.ALLOWED_ORIGINS[0], own);
    assert.equal(config.validatePairing(pairing(own)).origin, own);
    for (const other of [mode === 'test' ? PROD : TEST, 'https://evil.test']) assert.throws(() => config.validatePairing(pairing(other)));
  }
});

test('packaged submit functions send only to their fixed origin and refuse the other environment', async () => {
  for (const [mode, source] of Object.entries(bundles)) {
    const calls = [], window = {}; window.top = window;
    const own = mode === 'test' ? TEST : PROD;
    const context = {window, location: {origin: TZ}, AbortSignal, TextDecoder,
      fetch: async (url, options) => { calls.push({url, options}); return new Response('{"status":"ready"}'); }};
    const submit = vm.runInNewContext(source['submit.js'].replace('export ', '') + '\nsubmitOfficialLogin;', context);
    const token = 'e30.eyJleHAiOjk5OTk5OTk5OTl9.c2ln';
    assert.equal((await submit(pairing(own), token)).status, 'ready');
    assert.equal(calls[0].url, own + '/api/tz-handoff/submit');
    assert.equal(calls[0].options.credentials, 'omit');
    assert.deepEqual(Object.keys(JSON.parse(calls[0].options.body)).sort(), ['attemptId', 'pairSecret', 'token']);
    assert.equal((await submit(pairing(mode === 'test' ? PROD : TEST), token)).error, 'expired');
    assert.equal(calls.length, 1);
  }
});

test('builder CLI refuses arbitrary origin and output-path arguments', () => {
  for (const args of [['--origin', 'https://evil.test'], ['--test', 'https://evil.test'], ['--test', '--output', '/tmp/forbidden.zip']]) {
    const result = spawnSync('python3', [script, ...args], {cwd: helperDir, env, encoding: 'utf8'});
    assert.equal(result.status, 2); assert.match(result.stderr, /unrecognized arguments/);
  }
});

test('test builder fails closed if a destination literal drifts or permissions broaden', () => {
  const checks = `
import importlib.util, json
spec = importlib.util.spec_from_file_location('helper_build', 'build-chrome.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
for source in ['', 'same same']:
    try:
        module.replace_once(source, 'same', 'replacement', 'synthetic')
        raise AssertionError('drift unexpectedly accepted')
    except ValueError:
        pass
files = module.package_files(False)
manifest = json.loads(files['manifest.json'])
manifest['host_permissions'].append('https://evil.test/*')
files['manifest.json'] = json.dumps(manifest).encode()
class FakeFile:
    def __init__(self, name): self.name = name
    def read_bytes(self): return files[self.name]
class FakeRoot:
    def __truediv__(self, name): return FakeFile(name)
module.ROOT = FakeRoot()
try:
    module.package_files(True)
    raise AssertionError('broader manifest unexpectedly accepted')
except ValueError:
    pass
print('ok')
`;
  assert.equal(execFileSync('python3', ['-c', checks], {cwd: helperDir, env, encoding: 'utf8'}).trim(), 'ok');
});
