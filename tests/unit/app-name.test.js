// Phase 33: the app is called League Night Pickleball, League Night where space
// is short (Noah's pick, Dec 25, 2026). His own league keeps the name
// Pickleballers. That's a league's name, so it comes from the database, and a
// page may only say it where it means that league. This checks every file a
// phone, a TV or a link preview loads.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FULL = 'League Night Pickleball';
const SHORT = 'League Night';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
assert.ok(pages.length >= 20, 'expected the site pages');

// The old name is left only in names nobody reads, and where it's the league.
const NOT_WORDS = [/theme\/css\/pickleballers-theme\.css/g, /PickleballersApp\b/g];
const THE_LEAGUE = {
  'js/leagues.js': /slug: DEFAULT_LEAGUE_SLUG, name: 'Pickleballers \(public\)'/,
  'js/demo-backend.mjs': /name: 'Practice Pickleballers'/,
};
const files = pages.concat(
  fs.readdirSync(path.join(ROOT, 'js')).filter((f) => /\.m?js$/.test(f)).map((f) => 'js/' + f),
  ['manifest.json', 'manifest-tv.json', 'service-worker.js', 'tools/push-keys.html'],
);
for (const f of files) {
  read(f).split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // a note in the code
    const words = NOT_WORDS.reduce((s, re) => s.replace(re, ''), line);
    if (!/pickleballers/i.test(words)) return;
    assert.ok(THE_LEAGUE[f] && THE_LEAGUE[f].test(line), `the app's old name is here: ${f}:${i + 1}: ${line.trim().slice(0, 140)}`);
  });
}

// The installed apps.
const app = JSON.parse(read('manifest.json')); const tv = JSON.parse(read('manifest-tv.json'));
assert.deepStrictEqual([app.name, app.short_name, tv.name, tv.short_name], [FULL, SHORT, SHORT + ' TV', SHORT + ' TV']);
// Phones that already have the app go by these. A new name must never change them.
assert.deepStrictEqual([app.id, app.start_url, app.scope, tv.id, tv.start_url, tv.scope], ['index.html', 'index.html', './', 'live-view.html', 'live-view.html', 'live-view.html']);

// Browser tabs and link previews use the full name: "Wrapped · League Night"
// would read like a night, not an app.
const tag = (html, key) => (html.match(new RegExp(`<meta property="${key}" content="([^"]*)"`)) || [])[1];
for (const page of pages) {
  const html = read(page);
  assert.strictEqual(tag(html, 'og:site_name'), FULL, page);
  assert.ok(tag(html, 'og:title') === FULL || tag(html, 'og:title').endsWith(' · ' + FULL), `${page}: link title`);
  assert.ok(tag(html, 'og:image:alt').startsWith(FULL + ' crest'), `${page}: words for the link picture`);
  assert.ok(html.match(/<title>([^<]*)<\/title>/)[1].endsWith(' — ' + FULL), `${page}: tab title`);
}
assert.strictEqual(tag(read('index.html'), 'og:title'), FULL, 'the front page is the app itself');
console.log('APP NAME TESTS PASSED');
