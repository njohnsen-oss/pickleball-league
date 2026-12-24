// Phase 4: Teams page against the real Code.gs (fake sheet, all 95 games).
process.env.FULL_GAMES = '1'; // read by the fake backend when it loads
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const out = {}; const errors = [];
  async function page(unlocked) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    if (unlocked) await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/fonts/.test(m.text())) errors.push(m.text()); });
    p.on('dialog', (d) => d.accept());
    await p.goto('http://localhost:8765/teams.html');
    await p.waitForSelector('#teams-views:not([hidden])', { timeout: 15000 });
    return p;
  }
  // Locked: empty state, no suggestions.
  let p = await page(false);
  out.lockedEmpty = await p.isVisible('#teams-empty');
  out.lockedText = (await p.textContent('#teams-empty .locked-only')).trim().slice(0, 40);
  out.lockedSuggestHidden = !(await p.isVisible('#suggest-section'));
  if (process.env.SHOTS) await p.screenshot({ path: 'p4-locked.png', fullPage: true });
  await p.context().close();
  // Unlocked: make a team from a suggestion, edit it, remove it.
  p = await page(true);
  out.suggestions = await p.$$eval('.suggest-row b', (els) => els.map((e) => e.textContent));
  if (process.env.SHOTS) await p.screenshot({ path: 'p4-suggest.png', fullPage: true });
  await p.click('.suggest-row button[data-make]');
  await p.waitForSelector('#team-sheet.open');
  out.sheetSub = await p.textContent('#team-sheet-sub');
  out.defaultColor = await p.$eval('.live-swatch.selected', (el) => el.getAttribute('aria-label') || 'custom');
  await p.fill('#team-name', 'Dink Dynasty');
  await p.click('.live-swatch[data-hex="#5B8CFF"]');
  if (process.env.SHOTS) await p.screenshot({ path: 'p4-sheet.png' });
  await p.click('#team-save');
  await p.waitForSelector('.team-card');
  out.afterAdd = await p.$$eval('.team-card .pc-name', (els) => els.map((e) => e.textContent));
  out.suggestionsAfter = (await p.$$eval('.suggest-row b', (els) => els.map((e) => e.textContent))).length;
  out.dupBlocked = !(out.suggestions[0] && (await p.$$eval('.suggest-row b', (els) => els.map((e) => e.textContent))).includes(out.suggestions[0]));
  // Make a second, unnamed team.
  await p.click('.suggest-row button[data-make]'); await p.waitForSelector('#team-sheet.open');
  await p.click('#team-save'); await p.waitForFunction(() => document.querySelectorAll('.team-card').length === 2);
  await p.click('.team-card >> nth=0 >> summary');
  if (process.env.SHOTS) await p.screenshot({ path: 'p4-cards.png', fullPage: true });
  // Views re-sort.
  for (const v of ['winpct', 'pointdiff', 'rating']) { await p.click(`#team-view button[data-view="${v}"]`); out['view_' + v] = await p.$$eval('.team-card .pc-rating-value', (els) => els.map((e) => e.textContent)); }
  // Edit name, then remove.
  const firstId = await p.$eval('.team-card', (el) => el.dataset.team);
  await p.click(`.team-card[data-team="${firstId}"] summary`).catch(() => {});
  await p.$eval(`.team-card[data-team="${firstId}"]`, (el) => { el.open = true; });
  await p.click(`button[data-edit="${firstId}"]`); await p.waitForSelector('#team-sheet.open');
  out.editTitle = await p.textContent('#team-sheet-title');
  await p.fill('#team-name', 'Kitchen Kings'); await p.click('#team-save');
  await p.waitForFunction(() => [...document.querySelectorAll('.team-card .pc-name')].some((e) => e.textContent.includes('Kitchen Kings')));
  await p.$eval(`.team-card[data-team="${firstId}"]`, (el) => { el.open = true; });
  await p.click(`button[data-edit="${firstId}"]`); await p.waitForSelector('#team-sheet.open');
  await p.click('#team-remove');
  await p.waitForFunction(() => document.querySelectorAll('.team-card').length === 1);
  out.afterRemove = await p.$$eval('.team-card .pc-name', (els) => els.map((e) => e.textContent));
  // Too-dark custom color is refused.
  await p.click('.suggest-row button[data-make]'); await p.waitForSelector('#team-sheet.open');
  await p.$eval('#team-swatches input[type=color]', (el) => { el.value = '#0c1730'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  out.darkMsg = await p.textContent('#team-color-msg');
  verify('teams-page', { ...out, errors }, {
    lockedEmpty: true,
    lockedText: 'Set teams are pairs who play together a ',
    lockedSuggestHidden: true,
    suggestions: ['Jody & Nate', 'Jamie T. & Jody', 'Jamie C. & Max', 'Alex & Jody', 'Jamie C. & Nate', 'Jamie T. & Nate', 'Jamie C. & Jamie T.',
      'Alex & Jamie C.', 'Nate & Sam', 'Max & Nate', 'Jody & Max', 'Jamie C. & Jody', 'Leah & Sam', 'Alex & Nate'],
    sheetSub: 'Jody Jarvis & Nate Jordan · 19 games together',
    defaultColor: 'Lime',
    afterAdd: ['Dink Dynasty'],
    suggestionsAfter: 13,
    dupBlocked: true,
    view_winpct: ['42%', '15%'],
    view_pointdiff: ['−1.3', '−4.1'],
    view_rating: ['1079', '834'],
    editTitle: 'Edit team',
    afterRemove: ['Jamie T. & Jody'],
    darkMsg: 'Too dark to see on the court.',
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
