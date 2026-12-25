// Phase 27: the Rules page on phones, a tablet, a computer and a TV-size
// screen: nothing runs off the side, every jump link lands on its section
// with the row of links still on screen, the way back to an open game, what
// it says in a Free league, and that it opens with no connection.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const SIZES = [['phone 320', 320, 568], ['phone 375', 375, 667], ['phone 430', 430, 932], ['sideways phone', 844, 390], ['tablet', 820, 1180], ['computer', 1280, 800], ['TV', 1920, 1080]];

// Runs in the page: what sticks out, and court labels that touch something.
function layoutProblems() {
  const vw = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth);
  document.querySelectorAll('main *:not(.rules-jump *)').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width && (r.left < -1 || r.right > vw + 1) && !el.classList.contains('rules-jump')) out.push('off the side: ' + el.tagName + '.' + el.getAttribute('class'));
  });
  document.querySelectorAll('.rules-board dl > div').forEach((row) => {
    const a = row.querySelector('dt').getBoundingClientRect(), b = row.querySelector('dd').getBoundingClientRect();
    if (a.right > b.left + 0.5) out.push('answer touches its question: ' + row.textContent);
  });
  document.querySelectorAll('.rules-score').forEach((el) => { if (el.getClientRects().length !== 1) out.push(`${el.textContent} splits over two lines`); });
  document.querySelectorAll('.rules-court').forEach((svg, n) => {
    const box = svg.getBoundingClientRect();
    const parts = [...svg.querySelectorAll('.rules-label, .rules-dot')].map((el) => [el.textContent || 'player', el.getBoundingClientRect()]);
    parts.forEach(([name, r], i) => {
      if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) out.push(`court ${n}: ${name} sticks out`);
      parts.slice(i + 1).forEach(([other, q]) => { if (r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom) out.push(`court ${n}: ${name} touches ${other}`); });
    });
  });
  return out;
}

function keepPasscode() { // by its plain name, and by the name with the server's address that Phase 28 gives it
  ['pickleballAdminPasscode', 'pickleballAdminPasscode:https://mock.backend/exec'].forEach((name) => localStorage.setItem(name, 'mock-only'));
}

async function signInAs(p, label) { // practice copy, like plans-practice.test.js
  await p.goto(B + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  const row = p.locator('#test-account-list .test-account', { hasText: label }).first();
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), row.locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

(async () => {
  const browser = await launch();
  const R = []; const errors = [];
  const watch = (page) => page.on('pageerror', (e) => errors.push(e.message));

  for (const [name, width, height] of SIZES) {
    const phone = width < 900;
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    await routeFakeBackend(ctx);
    const page = await ctx.newPage(); watch(page);
    await page.goto(B + 'rules.html');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const bad = await page.evaluate(layoutProblems);
    check(R, `${name}: everything fits`, bad.length === 0, bad.slice(0, 6));
    check(R, `${name}: starts at the quick answers`, await page.evaluate(() => { const lit = [...document.querySelectorAll('.rules-jump [aria-current]')].map((a) => a.hash); return window.scrollY === 0 && (lit.length === 0 || lit.join() === '#quick'); }));
    if (process.env.SHOTS) await page.screenshot({ path: `rules-${width}.png`, fullPage: true });

    const ids = await page.$$eval('.rules-jump a', (as) => as.map((a) => a.hash.slice(1)));
    const missed = [];
    for (const id of ids) {
      await page.click(`.rules-jump a[href="#${id}"]`);
      const lands = (i) => {
        const bar = document.getElementById('rules-jump'); const b = bar.getBoundingClientRect();
        const h = document.querySelector('#' + i + ' h2').getBoundingClientRect();
        const tabs = document.querySelector('nav.tab-bar').getBoundingClientRect();
        const floor = tabs.width > window.innerWidth / 2 ? tabs.top : window.innerHeight;
        const lit = [...bar.querySelectorAll('[aria-current]')]; const l = lit.length === 1 ? lit[0].getBoundingClientRect() : null;
        return { barAtTop: Math.abs(b.top) < 2, seen: h.top >= b.bottom - 1 && h.bottom <= floor, lit: lit.map((a) => a.hash.slice(1)).join(), litSeen: Boolean(l && l.left >= -1 && l.right <= window.innerWidth + 1), tap: Math.min(...[...bar.querySelectorAll('a')].map((a) => a.getBoundingClientRect().height)) };
      };
      const good = (at) => at.barAtTop && at.seen && at.lit === id && at.litSeen && at.tap >= 44;
      let at = null;
      for (let t = 0; t < 20; t += 1) { at = await page.evaluate(lands, id); if (good(at)) break; await page.waitForTimeout(100); }
      if (!good(at)) missed.push({ id, ...at });
    }
    check(R, `${name}: every jump link lands on its section`, ids.length === 12 && missed.length === 0, missed.slice(0, 3));
    await ctx.close();
  }

  // Names and the way back to a game still open on this phone.
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  const page = await ctx.newPage(); watch(page);
  await page.goto(B + 'rules.html');
  check(R, 'the founding league calls it DUPR est.', await page.isVisible('.when-freightwise') && !(await page.isVisible('.when-other-league')));
  check(R, 'no open game: no way back shown', !(await page.isVisible('#rules-back')));
  await page.evaluate(() => localStorage.setItem(leagueStorageName('pickleballLiveGame'), JSON.stringify({ setup: { format: 'Singles', sideA: ['Kai Cole'], sideB: ['Ana Reed'], firstServingSide: 'A', target: 11, startedAt: 1 }, events: [] })));
  await page.reload();
  check(R, 'open game: the way back shows', await page.isVisible('#rules-back'));
  await page.evaluate(() => localStorage.setItem(leagueStorageName('pickleballLiveGame'), '{broken'));
  await page.reload();
  check(R, 'a broken saved game does no harm', !(await page.isVisible('#rules-back')) && await page.isVisible('#quick h2'));
  await page.evaluate(() => localStorage.clear());

  // The ways in.
  await page.goto(B + 'index.html'); await page.waitForSelector('.podium-spot');
  await page.click('a.rules-link'); await page.waitForSelector('#quick');
  check(R, 'Leaderboard opens it', new URL(page.url()).pathname === '/rules.html', page.url());
  await page.goto(B + 'live-game.html');
  check(R, 'Live links to it before unlocking', await page.isVisible('.admin-required-card a[href="rules.html"]'));
  await page.evaluate(keepPasscode);
  await page.reload(); await page.waitForSelector('#live-setup', { state: 'visible' });
  check(R, 'Live links to it on the setup screen', await page.isVisible('#live-setup a[href="rules.html"]') && !(await page.isVisible('.admin-required-card a[href="rules.html"]')));
  await ctx.close();

  // From the middle of a live game and back: the game is as it was.
  const game = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(game);
  await game.addInitScript(keepPasscode);
  const g = await game.newPage(); watch(g);
  await g.goto(B + 'live-game.html?format=Singles&target=11&a=Jamie%20Cole&b=Nate%20Jordan');
  await g.waitForSelector('#live-color-sheet:not([hidden])', { timeout: 8000 }).catch(() => {});
  for (let i = 0; i < 3 && await g.isVisible('#live-color-done'); i += 1) { await g.click('#live-color-done'); await g.waitForTimeout(500); }
  await g.click('#live-start');
  await g.waitForSelector('#live-scoring', { state: 'visible' });
  // Point and Fault wait ("Get ready") while the TV shows the start.
  await g.waitForTimeout(600);
  await g.waitForFunction(() => !document.getElementById('live-point').classList.contains('on-hold'), null, { timeout: 12000 });
  await g.click('#live-point');
  await g.waitForFunction(() => /1/.test(document.getElementById('live-call').textContent), null, { timeout: 8000 }).catch(() => {});
  const before = await g.textContent('#live-call');
  await g.click('#live-scoring a[href="rules.html#quick"]'); await g.waitForSelector('#rules-back:not([hidden])');
  check(R, 'mid-game: opens at the quick answers', await g.waitForFunction(() => { const t = document.querySelector('#quick h2').getBoundingClientRect().top; return t > 0 && t < window.innerHeight / 2; }, null, { timeout: 5000 }).then(() => true, () => false));
  await g.click('#rules-back'); await g.waitForSelector('#live-scoring', { state: 'visible' });
  await g.waitForFunction((c) => document.getElementById('live-call').textContent === c, before, { timeout: 8000 }).catch(() => {});
  check(R, 'mid-game: back to the same score', before === await g.textContent('#live-call') && /1/.test(before), before);
  await game.close();

  // A Free league in the practice copy has no live scoring, brackets or
  // second rating, so the page leaves those out.
  const demo = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const d = await demo.newPage(); watch(d);
  await signInAs(d, 'Free Owner');
  await d.goto(B + 'rules.html');
  await d.waitForFunction(() => document.body.classList.contains('plan-free'), null, { timeout: 20000 });
  const free = await d.evaluate(() => { const seen = (s) => [...document.querySelectorAll(s)].some((e) => e.offsetParent); return { live: seen('#app .needs-live'), brackets: seen('#formats .needs-brackets'), second: seen('#ratings .dupr-only'), rating: seen('#ratings .elo-only'), rules: seen('#quick dl') }; });
  check(R, 'Free league: only what it has', !free.live && !free.brackets && !free.second && free.rating && free.rules, free);
  await demo.close();

  // No connection: saved with the rest of the app, opened for the first time offline.
  const off = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'allow' });
  await routeFakeBackend(off);
  const o = await off.newPage(); watch(o);
  await o.goto(B + 'index.html'); await o.waitForSelector('.podium-spot');
  await o.evaluate(() => navigator.serviceWorker.ready); await o.reload(); await o.waitForSelector('.podium-spot');
  await off.setOffline(true);
  await o.goto(B + 'rules.html'); await o.waitForSelector('#offline-strip', { timeout: 8000 }).catch(() => {});
  check(R, 'offline: opens', /Rules/.test(await o.textContent('header.top-bar h1')) && await o.isVisible('#offline-strip'));
  check(R, 'offline: its look is saved too', await o.evaluate(() => getComputedStyle(document.getElementById('rules-jump')).position === 'sticky'));
  await o.click('.rules-jump a[href="#kitchen"]');
  check(R, 'offline: jump links work', await o.waitForFunction(() => { const t = document.querySelector('#kitchen h2').getBoundingClientRect().top; return t > 0 && t < 200; }, null, { timeout: 5000 }).then(() => true, () => false));
  await off.close();

  await browser.close();
  report('rules-page', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
