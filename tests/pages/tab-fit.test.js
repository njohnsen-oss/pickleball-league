// Phase 18k: every bottom-tab label fits inside its own tab and on screen,
// at iPhone widths (320 is the first iPhone SE), with the five tabs a league member sees and the six an
// admin sees (Noah's report: "Leaderboard" ran into the left edge).
const fs = require('fs'); const path = require('path');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  // Every page with the tab bar reaches the screen edges, so env() insets work.
  const ROOT = path.join(__dirname, '..', '..');
  for (const f of fs.readdirSync(ROOT).filter((n) => n.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (html.includes('class="tab-bar"')) check(R, `${f}: viewport-fit=cover`, /name="viewport"[^>]*viewport-fit=cover/.test(html));
  }

  const widths = [{ w: 320, h: 568 }, { w: 375, h: 812 }, { w: 390, h: 844 }, { w: 428, h: 926 }, { w: 430, h: 932 }];
  for (const mode of ['admin', 'member']) {
    for (const { w, h } of widths) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
      await routeFakeBackend(ctx);
      if (mode === 'admin') await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(B + 'index.html');
      await page.waitForSelector('.podium-spot');
      // A signed-in player also gets the Log Game tab (five tabs).
      if (mode === 'member') await page.evaluate(() => document.body.classList.add('player-signed-in'));
      await page.waitForTimeout(600);
      const res = await page.evaluate(() => {
        const bar = document.querySelector('nav.tab-bar');
        const tabs = [...bar.querySelectorAll('a')].filter((a) => getComputedStyle(a).display !== 'none');
        const vw = document.documentElement.clientWidth;
        return {
          count: tabs.length,
          varTabs: bar.style.getPropertyValue('--tabs'),
          tabs: tabs.map((a) => {
            const text = [...a.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
            const range = document.createRange(); range.selectNodeContents(text);
            const t = range.getBoundingClientRect(); const box = a.getBoundingClientRect();
            return { label: text.textContent.trim(), fits: t.left >= box.left - 0.5 && t.right <= box.right + 0.5, onScreen: t.left >= 4 && t.right <= vw - 4, size: parseFloat(getComputedStyle(a).fontSize) };
          }),
        };
      });
      const tag = `${mode} ${w}px`;
      check(R, `${tag}: ${mode === 'admin' ? 6 : 5} tabs`, res.count === (mode === 'admin' ? 6 : 5), res.count);
      check(R, `${tag}: bar knows its tab count`, res.varTabs === String(res.count), res.varTabs);
      const bad = res.tabs.filter((t) => !t.fits || !t.onScreen);
      check(R, `${tag}: every label fits its tab and the screen`, bad.length === 0, bad);
      check(R, `${tag}: labels stay readable`, res.tabs.every((t) => t.size >= (w < 375 ? 8 : 9)), res.tabs.map((t) => t.size));
      await ctx.close();
    }
  }
  await browser.close();
  report('tab-fit', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
