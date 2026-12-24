// Phase 18g: sharing into the installed app on Android (share.html).
// Pickleballers links open their page (without any ?api= switch), a score
// offers Log Game with it filled in, anything else gets a way home.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const share = (p) => B + 'share.html?' + new URLSearchParams(p).toString();

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const pathAfter = async (url) => {
    await page.goto(url); await page.waitForLoadState('domcontentloaded'); await page.waitForTimeout(500);
    const u = new URL(page.url());
    // Every page puts the app's own saved backend back in its address
    // (config.js), so leave that one out; any other ?api= is a failure.
    if (u.searchParams.get('api') === 'https://mock.backend/exec') u.searchParams.delete('api');
    return u.pathname.replace(/^\//, '') + u.search;
  };

  check(R, 'site link in text opens that page', (await pathAfter(share({ text: 'Bracket is up https://njohnsen-oss.github.io/pickleball-league/brackets.html?id=b7 see you there' }))) === 'brackets.html?id=b7');
  check(R, 'site link in url field opens that page', (await pathAfter(share({ title: 'Live', url: 'https://njohnsen-oss.github.io/pickleball-league/live-view.html' }))) === 'live-view.html');
  const stripped = await pathAfter(share({ url: 'https://njohnsen-oss.github.io/pickleball-league/history.html?api=https%3A%2F%2Fevil.example%2Fx&x=1' }));
  check(R, 'a data-source switch in a shared link is dropped', stripped === 'history.html?x=1', stripped);
  check(R, 'the app keeps its own backend', await page.evaluate(() => localStorage.getItem('pickleballApiUrl')) === 'https://mock.backend/exec');
  check(R, 'site root opens the leaderboard', (await pathAfter(share({ url: 'https://njohnsen-oss.github.io/pickleball-league/' }))) === 'index.html');

  await page.goto(share({ text: 'Avery and I won 11-7 tonight' })); await page.waitForTimeout(400);
  check(R, 'a score is recognized', /looks like a score/.test(await page.textContent('#share-lead')));
  const logHref = await page.getAttribute('#share-actions a.btn', 'href');
  check(R, 'Log a game link carries the score', logHref === 'log-game.html?sa=11&sb=7', logHref);
  await page.click('#share-actions a.btn'); await page.waitForTimeout(1500);
  const scores = await page.evaluate(() => [document.getElementById('scoreA').value, document.getElementById('scoreB').value]);
  check(R, 'Log Game opens with the score filled in', scores.join() === '11,7', scores);

  await page.goto(share({ text: 'Lunch at noon?', url: 'https://example.com/menu' })); await page.waitForTimeout(400);
  check(R, 'another site stays put', new URL(page.url()).pathname === '/share.html');
  check(R, 'anything else: says so, with a way home', /isn’t a Pickleballers link/.test(await page.textContent('#share-lead')) && (await page.getAttribute('#share-actions a.btn', 'href')) === 'index.html');
  check(R, 'shared text shown as text', (await page.textContent('#share-text')).includes('Lunch at noon?'));

  await ctx.close();
  await browser.close();
  report('share-target', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
