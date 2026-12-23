// Which league backend a page talks to (js/config.js, resolveApiUrl).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const code = fs.readFileSync(path.join(__dirname, '../../js/config.js'), 'utf8');
const start = code.indexOf('const API_STORAGE_KEY');
const end = code.indexOf('const IS_DEMO');
assert.ok(start > 0 && end > start, 'js/config.js still has the address part');

function open(href, saved) {
  const u = new URL(href);
  const store = saved ? { pickleballApiUrl: saved } : {};
  const location = { hostname: u.hostname, search: u.search, pathname: u.pathname, hash: u.hash };
  const box = {
    URLSearchParams, location,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    window: { location, history: { replaceState() {} } },
  };
  vm.runInNewContext(`${code.slice(start, end)}\nthis.out = { used: APPS_SCRIPT_URL, live: DEFAULT_API_URL };`, box);
  return { used: box.out.used, live: box.out.live, saved: store.pickleballApiUrl || null };
}

const PREVIEW = 'https://raw.githack.com/x/y/branch/wrapped.html';
const SITE = 'https://example.test/wrapped.html';

// The site itself: the league's own backend, nothing saved.
let r = open(SITE);
assert.strictEqual(r.used, r.live);
assert.strictEqual(r.saved, null);

// A branch preview: the practice copy.
assert.strictEqual(open(PREVIEW).used, 'demo');

// ?api=live: the real league for this page only. What was saved stays saved.
r = open(`${PREVIEW}?api=live`);
assert.strictEqual(r.used, r.live);
assert.strictEqual(r.saved, null);
r = open(`${PREVIEW}?api=live`, 'demo');
assert.strictEqual(r.used, r.live);
assert.strictEqual(r.saved, 'demo');

// A full address is still used and remembered.
r = open(`${PREVIEW}?api=https://test.example/league`);
assert.strictEqual(r.used, 'https://test.example/league');
assert.strictEqual(r.saved, 'https://test.example/league');

console.log('API ADDRESS TESTS PASSED');
