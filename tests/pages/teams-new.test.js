// New team with any two players, plus the "not the live league" notice.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  await p.goto('http://localhost:8765/teams.html');
  await p.waitForSelector('#teams-views:not([hidden])');
  out.notice = await p.isVisible('.data-source-note');
  await p.click('#team-new');
  await p.waitForSelector('#team-sheet.open');
  out.startSub = await p.textContent('#team-sheet-sub');
  out.saveDisabledAtStart = await p.$eval('#team-save', (b) => b.disabled);
  await p.click('#team-player-grid .player-chip[data-player="Jesse Hart"]');
  await p.click('#team-player-grid .player-chip[data-player="Leah Hale"]');
  out.pairSub = await p.textContent('#team-sheet-sub');
  out.othersDisabled = await p.$$eval('#team-player-grid .player-chip:disabled', (els) => els.length);
  await p.fill('#team-name', 'Late Bloomers');
  if (process.env.SHOTS) await p.screenshot({ path: 'p5-newteam.png' });
  await p.click('#team-save');
  await p.waitForSelector('.team-card');
  out.cards = await p.$$eval('.team-card .pc-name', (els) => els.map((e) => e.textContent));
  // Same pair again is blocked in the sheet.
  await p.click('#team-new'); await p.waitForSelector('#team-sheet.open');
  await p.click('#team-player-grid .player-chip[data-player="Leah Hale"]');
  await p.click('#team-player-grid .player-chip[data-player="Jesse Hart"]');
  out.dupSub = await p.textContent('#team-sheet-sub');
  out.dupBlocked = await p.$eval('#team-save', (b) => b.disabled);
  // Deselect works.
  await p.click('#team-player-grid .player-chip[data-player="Jesse Hart"]');
  out.afterDeselect = await p.textContent('#team-sheet-sub');
  // The notice's button forgets the other data source.
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.route('**/*', (r) => (r.request().url().includes('supabase.co') ? r.abort() : r.continue()));
  await p.click('#use-live-league');
  await p.waitForLoadState('load');
  out.apiAfter = await p.evaluate(() => localStorage.getItem('pickleballApiUrl'));
  out.urlAfter = new URL(p.url()).search;
  verify('teams-new', { ...out, errors }, {
    notice: true,
    startSub: 'Pick two players',
    saveDisabledAtStart: true,
    pairSub: 'Jesse Hart & Leah Hale · no games together yet',
    othersDisabled: 7,
    cards: ['Late BloomersPROVISIONAL'],
    dupSub: 'Late Bloomers is already a team',
    dupBlocked: true,
    afterDeselect: 'Pick two players',
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
