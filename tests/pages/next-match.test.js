// The next match opens ready to start: after a game is saved, "Play live" in
// Matchmaking or "Live score this game" in a bracket fills in the new teams.
// A game that isn't saved yet stays, and the page says to finish it first.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';
const link = (from, a, b) => BASE + 'live-game.html?' + new URLSearchParams({ from, format: 'Singles', target: '11', a, b });

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 40000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: 'Test Operator' }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });

  const closeColors = async () => { for (let i = 0; i < 4; i += 1) { await p.waitForTimeout(400); if (await p.isVisible('#live-color-done')) await p.click('#live-color-done'); } };
  const lineup = () => p.evaluate(() => (document.getElementById('live-setup').offsetParent ? [document.getElementById('live-slots-a'), document.getElementById('live-slots-b')].map((e) => (e.querySelector('[data-clear-slot]') || { getAttribute: () => '' }).getAttribute('aria-label').replace('Remove ', '')) : 'no line-up'));

  await p.goto(link('mm', 'Sam Price', 'Jamie Tate'));
  await closeColors();
  await p.click('#live-start');
  await p.waitForFunction(() => document.getElementById('live-point').offsetParent && !document.querySelector('.live-btn.on-hold'), null, { timeout: 15000 });
  await p.click('#live-point');
  await p.waitForTimeout(500);

  // One rally in: the next match has to wait.
  await p.goto(link('bracket', 'Sam Price', 'Alex Ford'));
  await p.waitForSelector('#live-point', { state: 'visible' });
  await p.waitForTimeout(700);
  out.unsavedStays = await lineup();
  out.says = await p.textContent('#live-toast');

  for (let i = 0; i < 40 && !(await p.isVisible('#live-final')); i += 1) { await p.click('#live-point'); await p.waitForTimeout(430); }
  await p.click('#live-save');
  await p.waitForSelector('#live-after-save', { state: 'visible', timeout: 15000 });

  // Saved: the next match is ready.
  await p.goto(link('mm', 'Leah Hale', 'Alex Ford'));
  await closeColors();
  out.nextIsReady = await lineup();
  out.canStart = await p.isEnabled('#live-start');
  await browser.close();
  verify('next-match', { ...out, errors }, {
    unsavedStays: 'no line-up', says: 'Finish or discard this game first, then start the bracket game', nextIsReady: ['Leah Hale', 'Alex Ford'], canStart: true, errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
