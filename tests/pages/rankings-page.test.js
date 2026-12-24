// Phase 3 end-to-end: rank-by switch, help text, +/- column, Settings anchor,
// profile anchor, clear, and the TV-refused note on the scorer.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend, FAKE_PROPS } = require('../helpers/fake-backend');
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
  const podium = () => page.$$eval('.podium-spot', (els) => els.map((e) => e.querySelector('.podium-name').textContent + ' ' + e.querySelector('.podium-rating').textContent));
  await page.goto(B + 'index.html'); await page.waitForSelector('.podium-spot'); await page.waitForTimeout(600);
  check(R, 'four rank-by buttons', (await page.$$('#rating-view button')).length === 4);
  check(R, 'help line explains the method', (await page.textContent('#rating-view-help')).includes('league rating'));
  const views = {};
  for (const v of ['league', 'dupr', 'winpct', 'pointdiff']) {
    await page.click(`#rating-view button[data-view="${v}"]`); await page.waitForTimeout(250);
    views[v] = { podium: await podium(), unit: await page.$eval('.pc-rating-label', (e) => e.textContent), help: await page.textContent('#rating-view-help') };
    if (SHOTS && v === 'pointdiff') await page.screenshot({ path: 'p3-pointdiff.png' });
  }
  // Drawn 2-1-3. Provisional players (too few games) stay off the podium.
  check(R, 'DUPR view podium', views.dupr.podium.join() === 'Jamie C. 3.67,Nate J. 3.74,Jamie T. 3.59', views.dupr.podium.join());
  check(R, 'Win % view: units + help', views.winpct.unit === 'won' && /Games won/.test(views.winpct.help), views.winpct.podium.join());
  check(R, '+/- view: units + help', views.pointdiff.unit === 'per game' && /point margin/.test(views.pointdiff.help), views.pointdiff.podium.join());
  await page.reload(); await page.waitForSelector('.podium-spot'); await page.waitForTimeout(400);
  check(R, 'choice remembered after reload', await page.$eval('#rating-view button[data-view="pointdiff"]', (b) => b.classList.contains('active')));
  await page.click('#how-ratings summary'); await page.waitForTimeout(200);
  const how = await page.textContent('#how-ratings');
  check(R, 'How ratings work covers all four + doubles', ['Rating', 'DUPR est.', 'Win %', 'point differential', 'Doubles', 'Placeholder scale'].every((t) => how.includes(t)));
  if (SHOTS) { await page.locator('#how-ratings').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'p3-how.png' }); }

  // Settings: set the anchor.
  await page.goto(B + 'settings.html'); await page.waitForTimeout(1200);
  const opts = await page.$$eval('#dupr-anchor-player option', (os) => os.length);
  check(R, 'Settings lists active players', opts === 10, opts);
  await page.selectOption('#dupr-anchor-player', 'Nate Jordan');
  await page.fill('#dupr-anchor-rating', '9');
  await page.click('#save-dupr-anchor-btn'); await page.waitForTimeout(300);
  check(R, 'out-of-range DUPR refused', /between 2.000 and 8.000/.test(await page.textContent('#dupr-anchor-status')));
  await page.fill('#dupr-anchor-rating', '3.75');
  await page.click('#save-dupr-anchor-btn'); await page.waitForTimeout(800);
  check(R, 'anchor saved', /Saved/.test(await page.textContent('#dupr-anchor-status')) && JSON.parse(FAKE_PROPS.DUPR_ANCHOR || '{}').rating === 3.75, await page.textContent('#dupr-anchor-status'));
  if (SHOTS) { await page.locator('#dupr-anchor-player').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'p3-settings.png' }); }

  await page.goto(B + 'index.html'); await page.waitForSelector('.podium-spot');
  await page.click('#rating-view button[data-view="dupr"]'); await page.waitForTimeout(800);
  // Nate is #1, so he's on the podium rather than in the card list.
  const noahCard = await page.$$eval('.podium-spot', (els) => els.filter((e) => e.querySelector('.podium-name').textContent === 'Nate J.')
    .map((e) => e.querySelector('.podium-rating').textContent)[0] || null);
  const anchorText = await page.textContent('#dupr-anchor-text');
  check(R, 'Leaderboard lines up to Nate 3.75', noahCard === '3.75' && /Nate Jordan/.test(anchorText), `${noahCard} / ${anchorText}`);
  await page.goto(B + 'player.html?name=Nate%20Jordan'); await page.waitForTimeout(1500);
  check(R, 'profile DUPR est. uses the anchor', (await page.textContent('#stat-dupr')) === '3.75');
  await page.goto(B + 'settings.html'); await page.waitForTimeout(1200);
  check(R, 'Settings shows the saved anchor', (await page.inputValue('#dupr-anchor-rating')) === '3.750' && (await page.inputValue('#dupr-anchor-player')) === 'Nate Jordan');
  await page.click('#clear-dupr-anchor-btn'); await page.waitForTimeout(800);
  check(R, 'Clear removes the anchor', !('DUPR_ANCHOR' in FAKE_PROPS) && /Cleared/.test(await page.textContent('#dupr-anchor-status')));

  // Desktop table: +/- column.
  const d = await browser.newContext({ viewport: { width: 1280, height: 860 } }); await routeFakeBackend(d);
  const dp = await d.newPage(); await dp.goto(B + 'index.html'); await dp.waitForTimeout(1500);
  const heads = await dp.$$eval('#leaderboard-table th', (ths) => ths.map((t) => t.textContent.trim()));
  check(R, 'desktop table has DUPR est. and +/−', heads.includes('DUPR est.') && heads.includes('+/−'), heads.join('|'));

  report('rankings-page', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
