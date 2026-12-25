// Phase 32: the app and Noah's league are both called Pickleballers, with no
// company name in front (his words, Dec 25, 2026: remove it everywhere). The
// founding league's short name in links and the database still holds that
// word, so this checks two things in every file of the repo: it's only ever
// written the way the short name is, and only in the files that need it.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const SLUG = 'freight' + 'wise';
const WORD = new RegExp('freight[\\s_-]*w', 'i');

// What a phone, a visitor or the server loads: the short name and nothing else.
const NEEDS_IT = {
  'js/config.js': /^const DEFAULT_LEAGUE_SLUG = '@@';$/,
  'js/demo-backend.mjs': /seedLeague\(\{ slug: '@@', name: 'Practice Pickleballers'/,
  'css/rules.css': /\.when-@@ \{ display: none; \}$/,
  'rules.html': /<span class="when-@@">DUPR est\.<\/span>/,
  'supabase/functions/league/index.ts': /\|\| '@@';$/,
  'supabase/functions/league/platform.js': /defaultSlug = '@@'/,
};
// Guides, tests and SQL may name it too. Migrations that ran stay as they were.
const MAY_NAME_IT = (f) => /^(tests\/|supabase\/test-only\/)/.test(f) || /^[A-Z0-9-]+\.txt$/.test(f);
const LEFT_AS_IT_RAN = (f) => f.startsWith('supabase/migrations/');

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? dir + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!/^(\.git|node_modules|build|\.gradle|tv-layout-shots)$/.test(e.name)) walk(rel); }
    else if (/\.(html|js|mjs|cjs|ts|css|json|svg|txt|md|sql|toml|ya?ml|xml|kts?|swift|plist|strings|properties|webmanifest|sh|py)$/.test(e.name)) files.push(rel);
  }
})('');
assert.ok(files.length > 150, 'looked at the whole repo');

const seen = {};
for (const f of files) {
  if (LEFT_AS_IT_RAN(f)) continue;
  fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
    if (!WORD.test(line)) return;
    const where = `${f}:${i + 1}: ${line.trim().slice(0, 120)}`;
    assert.ok(!WORD.test(line.split(SLUG).join('')), 'the company name is back: ' + where);
    if (MAY_NAME_IT(f)) return;
    assert.ok(NEEDS_IT[f] && new RegExp(NEEDS_IT[f].source.replace('@@', SLUG)).test(line), 'the short name is somewhere new, can people see it? ' + where);
    seen[f] = true;
  });
}
assert.deepStrictEqual(Object.keys(NEEDS_IT).filter((f) => !seen[f]), [], 'a file no longer has the short name: take it off the list');

// The names people do see.
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
assert.strictEqual(manifest.name, 'Pickleballers');
for (const page of fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))) assert.ok(read(page).includes('<meta property="og:site_name" content="Pickleballers" />'), page + ' says Pickleballers in a link preview');
console.log('PLAIN NAME TESTS PASSED');
