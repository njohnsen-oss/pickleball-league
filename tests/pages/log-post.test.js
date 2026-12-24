// Log a Game after Balance was removed: no balance UI, post-game actions still work.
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
  await p.goto('http://localhost:8765/log-game.html');
  await p.waitForSelector('#player-grid .player-chip');
  const out = { balanceUi: await p.$('#balance-btn, #balance-panel, #rebalance-btn').then(Boolean) };
  await p.click('#format-toggle button[data-format="Doubles"]');
  for (const n of ['Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden']) await p.click(`.player-chip[data-player="${n}"]`);
  await p.fill('#scoreA', '11'); await p.fill('#scoreB', '8');
  await p.click('#submit-btn');
  await p.waitForSelector('#post-game-panel', { state: 'visible', timeout: 10000 });
  out.actions = await p.$$eval('.post-game-actions .quick-action', (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
  await p.click('#swap-sides-btn');
  out.afterSwapA = await p.$$eval('#slot-names-a .slot-name', (els) => els.map((e) => e.textContent.replace('×', '')));
  out.scoreCleared = (await p.inputValue('#scoreA')) === '';
  if (process.env.SHOTS) await p.screenshot({ path: 'log-post.png' });
  verify('log-post', { ...out, errors }, {
    balanceUi: false,
    actions: ['↻Rematch', '⇄Swap sides', '↶Undo'],
    afterSwapA: ['Jody Jarvis', 'Max Arden'],
    scoreCleared: true,
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
