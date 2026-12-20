// Phase 18i: the service worker's notification code, run in a sandbox. It
// shows the notice from either the plain fields or the Declarative Web Push
// ones, and a tap only ever opens a page of this app.
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'service-worker.js'), 'utf8');
const SCOPE = 'https://njohnsen-oss.github.io/pickleball-league/';

function load() {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    registration: { scope: SCOPE, showNotification: async (title, options) => { shown.push({ title, options }); } },
    navigator: { setAppBadge: async () => {} },
    clients: { matchAll: async () => [], openWindow: async (url) => { opened.push(url); } },
    skipWaiting: () => {},
  };
  vm.runInNewContext(src, { self, caches: {}, fetch: () => {}, URL, Set, Promise, setTimeout, clearTimeout, console });
  const fire = async (type, event) => { const waits = []; handlers[type]({ ...event, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return { fire, shown, opened };
}
const pushOf = (obj) => ({ data: { json: () => obj, text: () => JSON.stringify(obj) } });

(async () => {
  let sw = load();
  await sw.fire('push', pushOf({ title: 'New result', body: 'Avery beat Casey 11–4', url: 'history.html', tag: 'result-g9' }));
  assert.deepStrictEqual([sw.shown[0].title, sw.shown[0].options.body, sw.shown[0].options.data.url, sw.shown[0].options.tag],
    ['New result', 'Avery beat Casey 11–4', 'history.html', 'result-g9'], 'plain fields');

  sw = load();
  await sw.fire('push', pushOf({ web_push: 8030, mutable: true, notification: { title: 'A game is live', body: 'Avery vs Casey. Tap to watch.', navigate: SCOPE + 'live-view.html', tag: 'live' } }));
  assert.deepStrictEqual([sw.shown[0].title, sw.shown[0].options.body, sw.shown[0].options.data.url, sw.shown[0].options.tag],
    ['A game is live', 'Avery vs Casey. Tap to watch.', SCOPE + 'live-view.html', 'live'], 'declarative fields alone');

  sw = load();
  await sw.fire('push', { data: { json: () => { throw new Error('not json'); }, text: () => 'hello' } });
  assert.strictEqual(sw.shown[0].title, 'Pickleballers', 'text payload still shows');
  assert.strictEqual(sw.shown[0].options.body, 'hello');

  const tap = async (url) => { const s = load(); await s.fire('notificationclick', { notification: { close() {}, data: { url } } }); return s.opened[0]; };
  assert.strictEqual(await tap('history.html'), SCOPE + 'history.html', 'relative page opens in the app');
  assert.strictEqual(await tap(SCOPE + 'live-view.html'), SCOPE + 'live-view.html', 'full address in the app opens');
  assert.strictEqual(await tap('https://evil.example/x'), SCOPE + 'index.html', 'another site never opens');
  console.log('SW PUSH TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
