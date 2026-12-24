// Phase 2 (Matchmaking) end-to-end on a phone: check-in, rounds, swaps,
// persistence, Play live (prefill + color sheets + back link), Log score prefill.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const SHOTS = process.env.SHOTS === '1';
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const R = [];
  await page.goto(B + 'live-game.html'); await page.waitForTimeout(800);
  check(R, 'Live setup links to Matchmaking', await page.isVisible('.live-mm-link'));
  await page.click('.live-mm-link'); await page.waitForSelector('#mm-roster .player-chip');
  check(R, 'roster lists active players', (await page.$$('#mm-roster .player-chip')).length === 9);
  await page.click('#mm-all');
  check(R, 'All ticks everyone', (await page.textContent('#mm-count')) === '9 here');
  await page.click('#mm-courts-up');
  check(R, 'courts stepper', (await page.textContent('#mm-courts')) === '2');
  if (SHOTS) await page.screenshot({ path: 'p2-checkin.png' });
  await page.click('#mm-make'); await page.waitForTimeout(400);
  const games1 = await page.$$('#mm-games .mm-game');
  const sit1 = await page.$$eval('#mm-sitout .mm-name', (els) => els.map((e) => e.dataset.name));
  check(R, 'round 1: 2 games, 1 sits out', games1.length === 2 && sit1.length === 1, sit1.join());
  if (SHOTS) { await page.locator('#mm-round').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'p2-round.png' }); }
  const firstName = await page.$eval('#mm-games .mm-game .mm-name', (el) => el.dataset.name);
  await page.click(`#mm-games .mm-name[data-name="${firstName}"]`);
  check(R, 'swap hint asks for the second name', (await page.textContent('#mm-swap-hint')).startsWith('Now tap'));
  await page.click(`#mm-sitout .mm-name[data-name="${sit1[0]}"]`); await page.waitForTimeout(200);
  const sitAfter = await page.$$eval('#mm-sitout .mm-name', (els) => els.map((e) => e.dataset.name));
  const inGame = await page.$$eval('#mm-games .mm-name', (els) => els.map((e) => e.dataset.name));
  check(R, 'swap with the bench works', sitAfter[0] === firstName && inGame.includes(sit1[0]));
  await page.click('#mm-make'); await page.waitForTimeout(400);
  const sit2 = await page.$$eval('#mm-sitout .mm-name', (els) => els.map((e) => e.dataset.name));
  check(R, 'round 2 benches someone new', sit2.length === 1 && sit2[0] !== firstName, `${firstName} -> ${sit2[0]}`);
  check(R, 'round 1 listed under Earlier rounds', (await page.$$('#mm-earlier-list li')).length === 1);
  await page.click('#mm-reshuffle'); await page.waitForTimeout(400);
  check(R, 'reshuffle keeps the round number', (await page.textContent('#mm-round-title')) === 'Round 2' && (await page.$$('#mm-earlier-list li')).length === 1);
  await page.reload(); await page.waitForSelector('#mm-games .mm-game');
  check(R, 'reload keeps the night', (await page.textContent('#mm-round-title')) === 'Round 2' && (await page.textContent('#mm-count')) === '9 here');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(R, 'fits a 390px phone (no sideways scroll)', overflow <= 0, overflow);

  // Log score prefill (doubles).
  const logHref = await page.$eval('#mm-games .mm-game .mm-log', (el) => el.getAttribute('href'));
  const team = await page.$$eval('#mm-games .mm-game:first-child .mm-name', (els) => els.map((e) => e.dataset.name));
  const lp = await ctx.newPage(); lp.on('pageerror', (e) => errors.push('log: ' + e.message));
  await lp.goto(B + logHref); await lp.waitForTimeout(1500);
  const filled = await lp.$$eval('.slot-name.filled', (els) => els.map((e) => e.textContent));
  check(R, 'Log score opens Log Game with the doubles lineup', filled.length === 4 && team.every((n) => filled.some((f) => f.includes(n))), filled.join(' | '));
  await lp.close();

  // Play live: prefill, color sheet A then B, game, back link.
  await page.click('#mm-games .mm-game:first-child .mm-play');
  await page.waitForSelector('#live-color-sheet.open', { timeout: 5000 });
  check(R, 'Play live: lineup arrives filled', (await page.$$('#live-slots-a .slot-name.filled')).length === 2 && (await page.$$('#live-slots-b .slot-name.filled')).length === 2);
  check(R, 'URL cleaned after prefill', !page.url().includes('?'));
  const titleA = await page.textContent('#live-color-title');
  if (SHOTS) await page.screenshot({ path: 'p2-live-sheet.png' });
  await page.click('#live-color-done'); await page.waitForTimeout(600);
  const titleB = await page.textContent('#live-color-title');
  check(R, 'color sheet asks Side A then Side B', titleA !== titleB && (await page.$eval('#live-color-sheet', (el) => !el.hidden)), `${titleA} / ${titleB}`);
  await page.click('#live-color-done'); await page.waitForTimeout(500);
  await page.click('#live-start');
  await page.waitForFunction(() => !document.querySelector('.live-btn.on-hold'), null, { timeout: 8000 });
  let guard = 0;
  while (!(await page.isVisible('#live-final')) && guard++ < 40) { await page.click('#live-point'); await page.waitForTimeout(350); }
  await page.click('#live-save'); await page.waitForSelector('#live-back-mm:not([hidden])', { timeout: 8000 }).catch(() => {});
  check(R, 'after Save: Back to Matchmaking', await page.isVisible('#live-back-mm'));
  await page.click('#live-back-mm a'); await page.waitForSelector('#mm-games .mm-game');
  check(R, 'back on Matchmaking, night intact', (await page.textContent('#mm-round-title')) === 'Round 2');
  report('matchmaking-page', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
