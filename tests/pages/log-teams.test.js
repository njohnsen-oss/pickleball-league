// Log a Game: set-team picks fill a side, switch to Doubles, and save the right lineup.
process.env.FULL_GAMES = '1'; process.env.FAKE_TEAMS = '1'; // read by the fake backend when it loads
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  let logged = null;
  ctx.on('request', (r) => { if (r.method() === 'POST') { try { const b = JSON.parse(r.postData()); if (b.action === 'logGame') logged = b; } catch (e) {} } });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://localhost:8765/log-game.html');
  await p.waitForSelector('#team-picks:not([hidden]) .team-pick', { timeout: 15000 });
  const out = {};
  const picks = () => p.$$eval('.team-pick', (els) => els.map((e) => `${e.querySelector('.team-pick-name').textContent}${e.disabled ? ' [off]' : ''}${e.classList.contains('picked') ? ' [on]' : ''}`));
  out.start = await picks();
  out.formatBefore = await p.$eval('#format-toggle .active', (e) => e.dataset.format);
  await p.click('.team-pick[data-team="t1"]');
  out.formatAfter = await p.$eval('#format-toggle .active', (e) => e.dataset.format);
  out.sideA = await p.$$eval('#slot-names-a .slot-name', (els) => els.map((e) => e.textContent.replace('×', '')));
  await p.click('.team-pick[data-team="t2"]');
  out.sideB = await p.$$eval('#slot-names-b .slot-name', (els) => els.map((e) => e.textContent.replace('×', '')));
  out.afterBoth = await picks();
  if (process.env.SHOTS) await p.screenshot({ path: 'p4-log-picks.png' });
  await p.click('.team-pick[data-team="t1"]');
  out.sideAAfterRemove = await p.$$eval('#slot-names-a .slot-name.filled', (els) => els.length);
  await p.click('.team-pick[data-team="t1"]');
  await p.fill('#scoreA', '11'); await p.fill('#scoreB', '7');
  await p.click('#submit-btn');
  await p.waitForFunction(() => /Saved|saved|g96/.test(document.getElementById('status').textContent) || document.getElementById('post-game-panel').style.display !== 'none', null, { timeout: 10000 }).catch(() => {});
  out.logged = logged && { format: logged.format, a: logged.sideAPlayers, b: logged.sideBPlayers, score: [logged.scoreA, logged.scoreB] };
  verify('log-teams', { ...out, errors }, {
    start: ['Dink Dynasty', 'Jamie C. & Max'],
    formatBefore: 'Singles',
    formatAfter: 'Doubles',
    sideA: ['Jody Jarvis', 'Nate Jordan'],
    sideB: ['Jamie Cole', 'Max Arden'],
    afterBoth: ['Dink Dynasty [on]', 'Jamie C. & Max [on]'],
    sideAAfterRemove: 0,
    logged: { format: 'Doubles', a: ['Jody Jarvis', 'Nate Jordan'], b: ['Jamie Cole', 'Max Arden'], score: ['11', '7'] },
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
