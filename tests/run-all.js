// Runs every test: unit tests first, then page tests in a real browser.
//   node run-all.js            everything
//   node run-all.js teams      only tests whose path contains "teams" (or "unit", "pages")
// Serves the site on http://localhost:8765 (or uses a server already there).
// Exits 1 if anything fails. Page tests get one retry, since timing on a busy
// machine can make a slow page miss once; a second miss is a real failure.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PORT = 8765;
const filter = process.argv[2] || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain' };

function serve() {
  const server = http.createServer((req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', (e) => (e.code === 'EADDRINUSE' ? resolve(null) : reject(e)));
    server.listen(PORT, () => resolve(server));
  });
}

function run(file, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [file], { cwd: __dirname, env: process.env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += `\nTIMED OUT after ${timeoutMs / 1000}s`; child.kill('SIGKILL'); }, timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out, secs: ((Date.now() - t0) / 1000).toFixed(1) }); });
  });
}

const list = (dir) => fs.readdirSync(path.join(__dirname, dir)).filter((f) => f.endsWith('.test.js')).sort().map((f) => `${dir}/${f}`).filter((f) => f.includes(filter));

(async () => {
  const server = await serve();
  console.log(server ? `Serving the site on http://localhost:${PORT}` : `Using the server already on port ${PORT}`);
  const failed = [];
  const groups = [['unit', list('unit'), 120000, 0], ['pages', list('pages'), 240000, 1]];
  for (const [label, files, timeoutMs, retries] of groups) {
    if (!files.length) continue;
    console.log(`\n${label} tests (${files.length})`);
    for (const file of files) {
      let r = await run(file, timeoutMs);
      let tries = 0;
      while (!r.ok && tries < retries) { tries += 1; console.log(`  retry ${file}`); r = await run(file, timeoutMs); }
      console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${file} (${r.secs}s)${r.ok && tries ? ' passed on retry' : ''}`);
      if (r.ok && process.env.SHOTS_LOG) r.out.split('\n').filter((l) => l.startsWith('SHOT ')).forEach((l) => console.log(l)); // temporary
      if (!r.ok) { failed.push(file); console.log(r.out.split('\n').map((l) => '       ' + l).join('\n')); }
    }
  }
  if (server) server.close();
  if (!groups.some((g) => g[1].length)) { console.log(`No tests match "${filter}".`); process.exit(1); }
  console.log(failed.length ? `\n${failed.length} failed: ${failed.join(', ')}` : '\nAll tests passed.');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
