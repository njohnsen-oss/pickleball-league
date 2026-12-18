// Phase 13: every page has link-preview tags, and the card image exists.
// Preview bots don't run JS or follow relative paths, so the tags must be in
// the HTML and the image and page links must be absolute.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const BASE = 'https://njohnsen-oss.github.io/pickleball-league/';
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
assert.ok(pages.length >= 12, 'expected the site pages');

const meta = (html, attr, key) => {
  const m = html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`));
  return m ? m[1] : null;
};

for (const page of pages) {
  const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  for (const key of ['og:type', 'og:site_name', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt']) {
    assert.ok(meta(head, 'property', key), `${page} is missing ${key}`);
  }
  assert.ok(meta(head, 'name', 'description'), `${page} is missing description`);
  assert.strictEqual(meta(head, 'name', 'twitter:card'), 'summary_large_image', page);
  assert.strictEqual(meta(head, 'property', 'og:url'), page === 'index.html' ? BASE : BASE + page, page);
  const img = meta(head, 'property', 'og:image');
  assert.ok(img.startsWith(BASE), `${page} og:image must be absolute`);
  assert.ok(fs.existsSync(path.join(ROOT, img.slice(BASE.length))), `${page} og:image file is missing`);
  assert.strictEqual(meta(head, 'property', 'og:description'), meta(head, 'name', 'description'), page);
}

// The card is a 1200x630 JPEG and small enough for chat apps to fetch fast.
const card = fs.readFileSync(path.join(ROOT, 'icons', 'social-card.jpg'));
assert.strictEqual(card.readUInt16BE(0), 0xffd8, 'social card is a JPEG');
let i = 2, size = null;
while (i < card.length) {
  const marker = card.readUInt16BE(i);
  if (marker >= 0xffc0 && marker <= 0xffc3) { size = [card.readUInt16BE(i + 7), card.readUInt16BE(i + 5)]; break; }
  i += 2 + card.readUInt16BE(i + 2);
}
assert.deepStrictEqual(size, [1200, 630], 'social card is 1200x630');
assert.ok(card.length < 300 * 1024, 'social card under 300 KB');
console.log('LINK PREVIEW TESTS PASSED');
