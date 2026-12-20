// Phase 18: the site installs as an app (PWA). Checks the manifest, the icons
// and iPhone launch screens it points at, the tags on every page, and that the
// service worker keeps every script a page loads.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
assert.ok(pages.length >= 12, 'expected the site pages');

const pngSize = (file) => {
  const buf = fs.readFileSync(path.join(ROOT, file));
  assert.strictEqual(buf.toString('ascii', 1, 4), 'PNG', `${file} is a PNG`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};

// The manifest: names, the same id as before (so phones that already
// installed it keep it), and icons that exist at the sizes they claim.
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.strictEqual(manifest.id, 'index.html', 'app id stays index.html');
assert.strictEqual(manifest.start_url, 'index.html');
assert.strictEqual(manifest.name, 'FreightWise Pickleballers');
assert.strictEqual(manifest.short_name, 'Pickleballers');
assert.ok(manifest.short_name.length <= 13, 'short name fits under a home-screen icon');
assert.strictEqual(manifest.display, 'standalone');
assert.strictEqual(manifest.scope, './');
assert.strictEqual(manifest.orientation, 'any', 'the TV page needs landscape');
for (const key of ['description', 'background_color', 'theme_color']) assert.ok(manifest[key], `manifest has ${key}`);

const icons = manifest.icons;
for (const icon of icons) {
  const [w, h] = icon.sizes.split('x').map(Number);
  assert.deepStrictEqual(pngSize(icon.src), [w, h], `${icon.src} is ${icon.sizes}`);
}
assert.ok(icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'), 'a 192 icon');
assert.ok(icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'), 'a 512 icon');
assert.ok(icons.some((i) => i.purpose === 'maskable'), 'a maskable icon for Android');

// Shortcuts (long-press the icon) open pages that exist.
assert.deepStrictEqual(manifest.shortcuts.map((s) => s.name), ['Standings', 'Live score', 'Log a game', 'Brackets']);
for (const s of manifest.shortcuts) {
  assert.ok(pages.includes(s.url), `shortcut ${s.name} opens ${s.url}`);
  for (const icon of s.icons || []) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `${icon.src} exists`);
}

// Every page: manifest link, iPhone tags with the app's name, and one launch
// screen per iPhone size whose picture is exactly that screen's pixels.
const tag = (head, name) => { const m = head.match(new RegExp(`<meta name="${name}" content="([^"]*)"`)); return m ? m[1] : null; };
let launchList = null;
for (const page of pages) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  const tv = page === 'live-view.html'; // the TV board installs as its own app (Phase 18e)
  assert.ok(head.includes(`<link rel="manifest" href="${tv ? 'manifest-tv.json' : 'manifest.json'}" />`), `${page} links the manifest`);
  assert.ok(head.includes('<link rel="apple-touch-icon" href="icons/apple-touch-icon.png" />'), `${page} has the iPhone icon`);
  assert.strictEqual(tag(head, 'apple-mobile-web-app-title'), tv ? 'Pickleballers TV' : 'Pickleballers', `${page} iPhone title`);
  assert.strictEqual(tag(head, 'apple-mobile-web-app-capable'), 'yes', page);
  assert.strictEqual(tag(head, 'apple-mobile-web-app-status-bar-style'), page === 'live-view.html' ? 'black-translucent' : 'black', `${page} status bar`);
  const launch = [...head.matchAll(/<link rel="apple-touch-startup-image" media="\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: portrait\)" href="([^"]+)" \/>/g)]
    .map((m) => ({ w: +m[1], h: +m[2], dpr: +m[3], href: m[4] }));
  assert.ok(launch.length >= 10, `${page} has iPhone launch screens`);
  const key = JSON.stringify(launch);
  if (launchList === null) launchList = key;
  assert.strictEqual(key, launchList, `${page} has the same launch screens as the other pages`);
}
const launch = JSON.parse(launchList);
const seen = new Set();
for (const l of launch) {
  const id = `${l.w}x${l.h}@${l.dpr}`;
  assert.ok(!seen.has(id), `launch screen ${id} listed once`); seen.add(id);
  assert.deepStrictEqual(pngSize(l.href), [l.w * l.dpr, l.h * l.dpr], `${l.href} matches ${id}`);
  assert.ok(fs.statSync(path.join(ROOT, l.href)).size < 150 * 1024, `${l.href} under 150 KB`);
}
for (const f of fs.readdirSync(path.join(ROOT, 'icons', 'splash'))) {
  assert.ok(launch.some((l) => l.href === `icons/splash/${f}`), `icons/splash/${f} is used by a page`);
}

// The service worker keeps every script and stylesheet the pages load, so an
// installed app opens offline.
const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const cached = new Set([...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]));
for (const page of pages) {
  if (['privacy.html', 'support.html'].includes(page)) continue; // store policy pages, online only
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  assert.ok(cached.has(page), `service worker keeps ${page}`);
  for (const m of html.matchAll(/<script src="(js\/[^"]+)"/g)) assert.ok(cached.has(m[1]), `service worker keeps ${m[1]} (${page})`);
}
assert.ok(cached.has('manifest.json'), 'service worker keeps the manifest');
for (const icon of icons) assert.ok(cached.has(icon.src), `service worker keeps ${icon.src}`);

// Sharing into the app on Android (Phase 18g).
assert.deepStrictEqual(manifest.share_target, { action: 'share.html', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } }, 'share target');
assert.ok(pages.includes('share.html') && cached.has('share.html') && cached.has('js/share.js'), 'share page kept offline');

// The TV board's own app (Phase 18e): full screen, landscape, only the board.
const tvApp = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest-tv.json'), 'utf8'));
assert.strictEqual(tvApp.id, 'live-view.html', 'TV app id');
assert.notStrictEqual(tvApp.id, manifest.id, 'TV app is a separate app');
assert.strictEqual(tvApp.start_url, 'live-view.html');
assert.strictEqual(tvApp.scope, 'live-view.html', 'TV app only covers the board');
assert.strictEqual(tvApp.display, 'fullscreen');
assert.strictEqual(tvApp.orientation, 'landscape');
assert.strictEqual(tvApp.name, 'Pickleballers TV');
for (const icon of tvApp.icons) {
  const [w, h] = icon.sizes.split('x').map(Number);
  assert.deepStrictEqual(pngSize(icon.src), [w, h], `TV ${icon.src} is ${icon.sizes}`);
}
assert.ok(cached.has('manifest-tv.json'), 'service worker keeps the TV manifest');

// Phase 18j: screenshots for Android's install sheet. Chrome wants each side
// between 320 and 3840 pixels, no more than 2.3 times as long as it is wide,
// and at least one phone (narrow) picture; a wide one is for computers.
const shots = manifest.screenshots || [];
const { wanted: wantedOnPhone } = require('../../.github/scripts/build-sw.js');
assert.ok(shots.filter((s) => s.form_factor === 'narrow').length >= 1, 'a phone screenshot');
assert.ok(shots.some((s) => s.form_factor === 'wide'), 'a computer screenshot');
for (const shot of shots) {
  const [w, h] = shot.sizes.split('x').map(Number);
  assert.deepStrictEqual(pngSize(shot.src), [w, h], `${shot.src} is ${shot.sizes}`);
  assert.ok(Math.min(w, h) >= 320 && Math.max(w, h) <= 3840, `${shot.src}: size Chrome accepts`);
  assert.ok(Math.max(w, h) / Math.min(w, h) <= 2.3, `${shot.src}: not too long for Chrome`);
  assert.ok(shot.form_factor === 'wide' ? w > h : h > w, `${shot.src}: ${shot.form_factor} matches its shape`);
  assert.ok(shot.label && shot.label.length <= 60, `${shot.src} has a short label`);
  assert.ok(!cached.has(shot.src) && !wantedOnPhone(shot.src), `${shot.src} isn't kept on every phone`);
}

console.log('PWA INSTALL TESTS PASSED');
