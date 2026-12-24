// The scorer says why when the backend refuses the TV link, and stays quiet when it doesn't.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');

async function startGame(browser, pushError) {
  if (pushError) process.env.PUSH_ERROR = pushError; else delete process.env.PUSH_ERROR; // read by the fake backend per request
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const page = await ctx.newPage();
  await page.goto('http://localhost:8765/live-game.html'); await page.waitForSelector('#live-player-grid .player-chip');
  for (const n of ['Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden']) { await page.click(`.player-chip[data-player="${n}"]`); await page.waitForTimeout(250); if (await page.isVisible('#live-color-done')) { await page.click('#live-color-done'); await page.waitForTimeout(250); } }
  await page.click('#live-start'); await page.waitForTimeout(2500);
  const shown = await page.isVisible('#live-tv-alert');
  const text = shown ? await page.textContent('#live-tv-alert') : '';
  if (process.env.SHOTS) await page.screenshot({ path: `p3-tvalert-${pushError ? 'refused' : 'ok'}.png` });
  await ctx.close();
  return { shown, text };
}

(async () => {
  const browser = await launch();
  const ok = await startGame(browser, null);
  const refused = await startGame(browser, 'Wrong passcode');
  verify('tv-alert', { ok, refused }, {
    ok: { shown: false, text: '' },
    refused: { shown: true, text: 'TV link refused: the passcode on this phone doesn’t match this league. Scoring still works; lock and unlock again with the right one.' },
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
