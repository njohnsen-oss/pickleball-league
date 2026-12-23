// Phase 18b: writes the service worker's cache version and file list from the
// files actually being published, so nobody bumps STATIC_CACHE or keeps the
// list by hand. The Site workflow runs it on the gathered site folder:
//   node .github/scripts/build-sw.js _site <version>
// <version> is the commit's short ID, so every publish is a new version and
// phones fetch the new files once, in the background.
const fs = require('fs');
const path = require('path');

// What a phone keeps for offline use: every page, script, stylesheet, the
// theme's fonts, textures and logos, the manifest and the app icons. Not the
// iPhone launch screens (each phone needs one, iOS fetches it itself), the
// link-preview card, store-only pages, or anything outside the site.
const SKIP_PAGES = new Set(['privacy.html', 'support.html']);
function wanted(rel) {
  if (/^[^/]+\.html$/.test(rel)) return !SKIP_PAGES.has(rel);
  if (/^js\/.+\.js$/.test(rel)) return true;
  if (/^css\/[^/]+\.css$/.test(rel)) return true;
  if (/^theme\/css\/[^/]+\.css$/.test(rel)) return true;
  if (/^theme\/fonts\/[^/]+\.woff2$/.test(rel)) return true;
  if (/^theme\/(textures|logos)\/[^/]+\.(svg|webp)$/.test(rel)) return true;
  if (/^icons\/[^/]+\.(png|ico)$/.test(rel)) return true;
  return rel === 'manifest.json' || rel === 'manifest-tv.json';
}

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function buildServiceWorker(source, files, version) {
  const assets = ['./', ...files.filter(wanted).sort().map((f) => './' + f)];
  const list = `/* BUILD:ASSETS */\nconst STATIC_ASSETS = ${JSON.stringify(assets, null, 2).replace(/"/g, "'")};\n/* BUILD:ASSETS:END */`;
  const cache = `/* BUILD:VERSION */ const STATIC_CACHE = 'pickleball-static-${version}'; /* BUILD:VERSION:END */`;
  const swapped = source
    .replace(/\/\* BUILD:VERSION \*\/[\s\S]*?\/\* BUILD:VERSION:END \*\//, () => cache)
    .replace(/\/\* BUILD:ASSETS \*\/[\s\S]*?\/\* BUILD:ASSETS:END \*\//, () => list);
  if (!swapped.includes(cache) || !swapped.includes(list)) throw new Error('service-worker.js is missing its BUILD markers');
  return { source: swapped, assets };
}

if (require.main === module) {
  const [siteDir, version] = process.argv.slice(2);
  if (!siteDir || !/^[\w.-]+$/.test(version || '')) {
    console.error('usage: node build-sw.js <site folder> <version>');
    process.exit(1);
  }
  const swPath = path.join(siteDir, 'service-worker.js');
  const original = fs.readFileSync(swPath, 'utf8');
  if (!original.includes('/* BUILD:ASSETS */')) {
    // The emergency clean-up worker (RUNBOOK.txt part 2b) has no list: publish it as is.
    console.log('service-worker.js has no BUILD markers: left as is');
    process.exit(0);
  }
  const { source, assets } = buildServiceWorker(original, walk(siteDir), version);
  fs.writeFileSync(swPath, source);
  console.log(`service-worker.js: version ${version}, ${assets.length} files kept for offline`);
}

module.exports = { buildServiceWorker, wanted };
