// Phase 18b: with the service worker in charge and no connection, pages this
// phone has saved still open (with the league as it was last seen), a page it
// never saved shows offline.html with a list of what works, and the worker
// waits for the page's go-ahead before a new version takes over.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' });
  await routeFakeBackend(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));

  // Online: first visit installs the worker; the next load is under its control.
  await page.goto(B + 'index.html');
  await page.waitForSelector('.podium-spot');
  const state = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return { active: Boolean(reg.active), scope: reg.scope };
  });
  check(R, 'service worker installs', state.active, state);
  await page.reload(); await page.waitForSelector('.podium-spot');
  check(R, 'page is under the service worker', await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const cache = await caches.open(keys[0]);
    const urls = (await cache.keys()).map((r) => new URL(r.url).pathname.replace(/^\//, ''));
    return { keys, has: ['index.html', 'offline.html', 'history.html', 'js/offline.js', 'js/install.js'].filter((u) => urls.includes(u)) };
  });
  check(R, 'one cache, with the pages saved', cached.keys.length === 1 && cached.has.length === 5, cached);

  // Offline.
  await ctx.setOffline(true);
  await page.reload(); await page.waitForTimeout(1500);
  check(R, 'offline: leaderboard opens from the saved copy', (await page.$$('.podium-spot')).length === 3);
  await page.goto(B + 'history.html'); await page.waitForTimeout(1500);
  check(R, 'offline: a saved page that was never opened still opens', /Recent Games/.test(await page.textContent('header.top-bar')));
  await page.goto(B + 'privacy.html'); await page.waitForSelector('#offline-pages li', { timeout: 8000 }).catch(() => {});
  check(R, 'offline: an unsaved page shows the offline page', /Offline/.test(await page.textContent('header.top-bar')));
  const listed = await page.$$eval('#offline-pages a', (as) => as.map((a) => a.textContent));
  check(R, 'offline page lists the saved pages', listed.includes('Leaderboard') && listed.includes('History') && listed.includes('Live scorer'), listed);
  await page.click('#offline-pages a[href="index.html"]'); await page.waitForTimeout(1500);
  check(R, 'offline page links work', (await page.$$('.podium-spot')).length === 3);
  await ctx.setOffline(false);

  // Updates wait for the page: the worker's install code doesn't take over by itself.
  const sw = await page.evaluate(() => fetch('service-worker.js').then((r) => r.text()));
  check(R, 'a new version waits for the page', !/install[\s\S]{0,200}skipWaiting\(\)/.test(sw.replace(/\/\/.*$/gm, '')) && /SKIP_WAITING/.test(sw));

  await ctx.close();
  await browser.close();
  report('offline', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
