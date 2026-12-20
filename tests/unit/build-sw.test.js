// Phase 18b: the publish step writes the service worker's version and file
// list (.github/scripts/build-sw.js). Checks what it keeps and leaves out,
// that the result still runs, and that the Site workflow calls it.
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const { buildServiceWorker, wanted } = require(path.join(ROOT, '.github', 'scripts', 'build-sw.js'));

const source = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
for (const marker of ['/* BUILD:VERSION */', '/* BUILD:VERSION:END */', '/* BUILD:ASSETS */', '/* BUILD:ASSETS:END */']) {
  assert.ok(source.includes(marker), `service-worker.js keeps ${marker}`);
}

// Every committed file, as the publish step sees them.
const files = require('child_process').execSync('git ls-files', { cwd: ROOT }).toString().trim().split('\n')
  .filter((f) => !f.startsWith('.github/') && !f.startsWith('tests/') && f !== '.gitignore');
const { source: built, assets } = buildServiceWorker(source, files, 'abc1234');

new vm.Script(built); // still valid JavaScript
assert.ok(built.includes("const STATIC_CACHE = 'pickleball-static-abc1234';"), 'version from the commit');
const kept = new Set(assets.map((a) => a.replace(/^\.\//, '')));
assert.ok(kept.has(''), 'keeps the site root');
for (const f of files) {
  if (/^[^/]+\.html$/.test(f) && !['privacy.html', 'support.html'].includes(f)) assert.ok(kept.has(f), `keeps ${f}`);
  if (/^js\/.+\.js$/.test(f) || /^css\/.+\.css$/.test(f)) assert.ok(kept.has(f), `keeps ${f}`);
}
for (const f of ['offline.html', 'manifest.json', 'icons/icon-192.png', 'icons/icon-maskable-512.png', 'theme/fonts/inter-latin-400-normal.woff2', 'theme/textures/net-mesh.svg']) {
  assert.ok(kept.has(f), `keeps ${f}`);
}
for (const f of kept) {
  if (!f) continue;
  assert.ok(!f.startsWith('icons/splash/'), `leaves out launch screen ${f}`);
  assert.ok(!/^(apple|android|supabase)\//.test(f), `leaves out ${f}`);
  assert.ok(!/\.(txt|gs|md|jpg)$/.test(f), `leaves out ${f}`);
  assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} exists`);
}
assert.ok(!kept.has('privacy.html') && !kept.has('support.html'), 'store pages stay online-only');
assert.ok(!wanted('icons/social-card.jpg') && !wanted('Code.gs'), 'no link card, no backend');

// The hand list in the repo (used by the local test server) is the same set.
const handList = new Set([...source.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]));
for (const f of handList) assert.ok(kept.has(f), `published list covers ${f || './'}`);

// Running it again on its own output gives the same file.
assert.strictEqual(buildServiceWorker(built, files, 'abc1234').source, built, 'second run changes nothing');
assert.throws(() => buildServiceWorker('const x = 1;', files, 'abc1234'), /BUILD markers/);

const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'site.yml'), 'utf8');
assert.ok(/node \.github\/scripts\/build-sw\.js _site "\$\{GITHUB_SHA::7\}"/.test(workflow), 'Site workflow writes the service worker');
assert.ok(workflow.indexOf('build-sw.js') > workflow.indexOf('git archive HEAD'), 'after the site files are gathered');
assert.ok(workflow.indexOf('build-sw.js') < workflow.indexOf('upload-pages-artifact'), 'before they are published');
console.log('BUILD SW TESTS PASSED');
