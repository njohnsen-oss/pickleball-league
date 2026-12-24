// Phase 18j: makes the app screenshots that Android's install sheet shows
// (manifest.json "screenshots") from the test site with the fake backend
// (made-up players). Not a test; run it when the look changes:
//   cd tests && node tools/store-screenshots.js ../icons/screenshots
// Then check the pictures before committing them.
const fs = require('fs'); const http = require('http'); const path = require('path');
const { launch } = require('../helpers/browser');
const { routeFakeBackend } = require('../helpers/fake-backend');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.resolve(process.argv[2] || 'store-shots');
const PORT = 8766;
const B = `http://localhost:${PORT}/`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

// Narrow = a phone (Android shows these in its install sheet), wide = a computer.
const SHOTS = [
  { file: 'standings-phone.png', page: 'index.html', wait: '.podium-spot', size: 'narrow', label: 'Standings and power rankings' },
  { file: 'history-phone.png', page: 'history.html', wait: '.game-card, .history-item, main li', size: 'narrow', label: 'Every game, with rating changes' },
  { file: 'log-game-phone.png', page: 'log-game.html', wait: '#scoreA', size: 'narrow', scorer: true, label: 'Log a game in a few taps' },
  { file: 'standings-wide.png', page: 'index.html', wait: '.podium-spot', size: 'wide', label: 'Standings on a computer' },
];
const VIEW = { narrow: { viewport: { width: 412, height: 880 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, wide: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } };

function serve() {
  const server = http.createServer((req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(PORT, () => resolve(server)));
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const browser = await launch();
  for (const s of SHOTS) {
    const ctx = await browser.newContext({ ...VIEW[s.size], colorScheme: 'dark' });
    await routeFakeBackend(ctx);
    await ctx.addInitScript((scorer) => {
      localStorage.setItem('pickleballInstallDismissedAt', String(Date.now())); // no "Get the app" card in a picture of the app
      if (scorer) localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'scorer-only'); // the fake backend's scorekeeper passcode
    }, Boolean(s.scorer));
    const page = await ctx.newPage();
    await page.goto(B + s.page);
    await page.waitForSelector(s.wait, { timeout: 15000 }).catch(() => console.warn(`${s.file}: ${s.wait} not found, taking it anyway`));
    // The test backend makes every page say it isn't the live league; a
    // league member never sees that, so it's left out of the picture.
    await page.addStyleTag({ content: '.data-source-note { display: none !important; }' });
    await page.waitForTimeout(2500); // let the entrance animations finish
    await page.screenshot({ path: path.join(OUT, s.file) });
    console.log(`${s.file}  ${s.label}`);
    await ctx.close();
  }
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
