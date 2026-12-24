const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const out = {};
  for (const [dev, unlocked] of [['iPhone SE', true], ['iPhone 13', true], ['iPhone 13', false]]) {
    const ctx = await browser.newContext({ ...devices[dev] });
    await routeFakeBackend(ctx);
    if (unlocked) await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
    const p = await ctx.newPage();
    await p.goto('http://localhost:8765/brackets.html');
    await p.waitForSelector('#bk-list-view:not([hidden])');
    const tabs = await p.$$eval('nav.tab-bar a', (els) => els.filter((e) => e.offsetParent).map((e) => ({ t: e.textContent.trim(), active: e.classList.contains('active'), overflow: e.scrollWidth > e.clientWidth + 1 })));
    out[`${dev}${unlocked ? ' admin' : ''}`] = tabs.map((x) => x.t + (x.active ? '*' : '') + (x.overflow ? '!' : '')).join(' | ');
    if (process.env.SHOTS && dev === 'iPhone SE') { const bar = await p.$('nav.tab-bar'); await bar.screenshot({ path: 'tabbar-se.png' }); }
    await ctx.close();
  }
  // * marks the current page, ! would mean a label doesn't fit.
  verify('tab-bar', out, {
    'iPhone SE admin': 'Leaderboard | Log Game | Live | Brackets* | History | Players',
    'iPhone 13 admin': 'Leaderboard | Log Game | Live | Brackets* | History | Players',
    'iPhone 13': 'Leaderboard | Brackets* | History | Players',
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
