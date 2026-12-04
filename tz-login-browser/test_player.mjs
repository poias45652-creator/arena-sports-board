import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('./player.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace('__CAPTURE_ENABLED__', 'false');

function player() {
  const elements = new Map();
  const windowListeners = new Map();
  const activeUrls = new Set();
  const revokedUrls = [];
  let createdUrls = 0;
  let socket;
  const element = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        src: '', value: '', hidden: false, disabled: false,
        addEventListener() {},
        removeAttribute(name) { if (name === 'src') this.src = ''; },
      });
    }
    return elements.get(id);
  };
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 0;
    sent = [];
    constructor() { socket = this; }
    send(value) { this.sent.push(JSON.parse(value)); }
    open() { this.readyState = 1; this.onopen?.(); }
    frame(value = new Blob(['frame'], { type: 'image/jpeg' })) { this.onmessage?.({ data: value }); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  vm.runInNewContext(script, {
    Blob, WebSocket: FakeWebSocket,
    URL: {
      createObjectURL() {
        const url = `blob:frame-${++createdUrls}`;
        activeUrls.add(url);
        return url;
      },
      revokeObjectURL(url) { activeUrls.delete(url); revokedUrls.push(url); },
    },
    document: { getElementById: element, querySelectorAll: () => [] },
    window: { addEventListener: (name, callback) => windowListeners.set(name, callback) },
    location: { hash: `#${'a'.repeat(64)}`, host: 'viewer.example', pathname: `/s/${'b'.repeat(48)}` },
    history: { replaceState() {} },
    performance: { now: () => 0 },
  });
  return {
    socket, picture: element('picture'), activeUrls, revokedUrls,
    get createdUrls() { return createdUrls; },
    get credits() { return socket.sent.filter(value => value.type === 'frame-ready').length; },
    pagehide: () => windowListeners.get('pagehide')(),
  };
}

test('opens with one credit and acknowledges each frame only after decoding', () => {
  const view = player();
  view.socket.open();
  assert.equal(view.credits, 1);
  view.socket.frame();
  assert.equal(view.credits, 1);
  view.picture.onload();
  assert.equal(view.credits, 2);
  assert.deepEqual([...view.activeUrls], ['blob:frame-1']);

  view.socket.frame();
  assert.equal(view.credits, 2);
  assert.deepEqual([...view.activeUrls], ['blob:frame-1', 'blob:frame-2']);
  view.picture.onload();
  assert.equal(view.credits, 3);
  assert.deepEqual([...view.activeUrls], ['blob:frame-2']);
  assert.deepEqual(view.revokedUrls, ['blob:frame-1']);
});

test('slow decoding does not queue images, allocate more URLs, or acknowledge early', () => {
  const view = player();
  view.socket.open();
  view.socket.frame();
  const pendingLoad = view.picture.onload;
  const pendingError = view.picture.onerror;
  for (let index = 0; index < 100; index++) view.socket.frame();
  assert.equal(view.createdUrls, 1);
  assert.equal(view.credits, 1);
  assert.equal(view.picture.onload, pendingLoad);

  view.socket.close();
  assert.equal(view.activeUrls.size, 0);
  assert.equal(view.picture.src, '');
  assert.equal(view.picture.onload, null);
  assert.equal(view.picture.onerror, null);
  pendingLoad();
  pendingError();
  view.socket.frame();
  assert.equal(view.credits, 1);
  assert.equal(view.createdUrls, 1);
  assert.deepEqual(view.revokedUrls, ['blob:frame-1']);
});

test('close releases both the displayed and pending frame and ignores stale callbacks', () => {
  const view = player();
  view.socket.open();
  view.socket.frame();
  const oldLoad = view.picture.onload;
  oldLoad();
  view.socket.frame();
  const pendingLoad = view.picture.onload;
  const pendingError = view.picture.onerror;
  view.socket.close();
  oldLoad();
  pendingLoad();
  pendingError();
  assert.equal(view.activeUrls.size, 0);
  assert.equal(view.picture.src, '');
  assert.equal(view.credits, 2);
  assert.deepEqual(view.revokedUrls, ['blob:frame-2', 'blob:frame-1']);
});

test('decode error releases URLs and grants exactly one new credit', () => {
  const view = player();
  view.socket.open();
  view.socket.frame();
  view.picture.onload();
  view.socket.frame();
  const failedLoad = view.picture.onload;
  const failedError = view.picture.onerror;
  assert.equal(view.credits, 2);
  failedError();
  assert.equal(view.credits, 3);
  assert.equal(view.activeUrls.size, 0);
  assert.equal(view.picture.src, '');
  assert.deepEqual(view.revokedUrls, ['blob:frame-1', 'blob:frame-2']);
  failedError();
  failedLoad();
  assert.equal(view.credits, 3);
  view.socket.frame();
  view.picture.onload();
  assert.equal(view.credits, 4);
  assert.deepEqual([...view.activeUrls], ['blob:frame-3']);
});

test('pagehide releases every URL before close and remains safe when callbacks arrive later', () => {
  const view = player();
  view.socket.open();
  view.socket.frame();
  view.picture.onload();
  view.socket.frame();
  const pendingLoad = view.picture.onload;
  const pendingError = view.picture.onerror;
  const close = view.socket.close.bind(view.socket);
  view.socket.close = () => {
    assert.equal(view.activeUrls.size, 0);
    assert.equal(view.picture.src, '');
    close();
  };
  view.pagehide();
  pendingLoad();
  pendingError();
  view.pagehide();
  assert.equal(view.activeUrls.size, 0);
  assert.equal(view.credits, 2);
  assert.deepEqual(view.revokedUrls, ['blob:frame-2', 'blob:frame-1']);
});

test('a stale decoded-frame callback cannot acknowledge or release the next pending frame', () => {
  const view = player();
  view.socket.open();
  view.socket.frame();
  const oldLoad = view.picture.onload;
  oldLoad();
  view.socket.frame();
  const nextLoad = view.picture.onload;
  oldLoad();
  assert.equal(view.credits, 2);
  assert.equal(view.picture.onload, nextLoad);
  assert.equal(view.activeUrls.size, 2);
  nextLoad();
  assert.equal(view.credits, 3);
  assert.deepEqual([...view.activeUrls], ['blob:frame-2']);
});

test('non-binary messages do not allocate a URL or grant more credits', () => {
  const view = player();
  view.socket.open();
  view.socket.frame('{"status":"pending"}');
  assert.equal(view.createdUrls, 0);
  assert.equal(view.credits, 1);
});

test('pagehide before connection opens prevents later frames and initial credit', () => {
  const view = player();
  view.pagehide();
  view.socket.open();
  view.socket.frame();
  assert.equal(view.createdUrls, 0);
  assert.equal(view.credits, 0);
});
