// Phase 18: the "Get the app" card on the leaderboard and the section in
// Settings. iPhone gets the Add to Home Screen steps; Android gets an Install
// button once the browser offers one (beforeinstallprompt); nothing shows in
// the installed app, the native apps, or for 30 days after "Not now".
// Screenshots: SHOTS_DIR=<folder> (or SHOTS=1) saves the card and the
// leaderboard at phone and wide sizes.
const fs = require('fs');
const path = require('path');
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const SHOTS_DIR = process.env.SHOTS_DIR || (process.env.SHOTS === '1' ? 'install-shots' : '');
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

// Stands in for Chrome's install offer, which a test browser never makes.
const offerInstall = (page) => page.evaluate(() => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  window.__prompted = 0;
  e.prompt = () => { window.__prompted += 1; return Promise.resolve(); };
  e.userChoice = Promise.resolve({ outcome: 'accepted' });
  window.dispatchEvent(e);
  return e.defaultPrevented;
});

const visible = (page, sel) => page.$eval(sel, (el) => !el.hidden && el.offsetParent !== null).catch(() => false);

async function openBoard(ctx) {
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', (e) => page.__errors.push(e.message));
  await page.goto(B + 'index.html');
  await page.waitForSelector('.podium-spot');
  await page.waitForTimeout(300);
  return page;
}

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];
  if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });

  // 1. iPhone in Safari: the card shows the steps; Not now puts it off.
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    const page = await openBoard(ctx);
    check(R, 'iPhone: card shows', await visible(page, '#install-card'));
    check(R, 'iPhone: title', /Get the Pickleballers app/.test(await page.textContent('#install-card')));
    check(R, 'iPhone: no Install button', !(await page.$('#install-card .install-go')));
    check(R, 'iPhone: steps start closed', !(await visible(page, '#install-card .install-steps')));
    await page.click('#install-card .install-how');
    const steps = await page.$$eval('#install-card .install-steps li', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    check(R, 'iPhone: three steps', steps.length === 3 && /Share/.test(steps[0]) && /Add to Home Screen/.test(steps[1]) && /Add\.?$/.test(steps[2]), steps);
    check(R, 'iPhone: How to install says it is open', (await page.getAttribute('#install-card .install-how', 'aria-expanded')) === 'true');
    if (SHOTS_DIR) {
      await (await page.$('#install-card')).screenshot({ path: path.join(SHOTS_DIR, 'install-card-iphone.png') });
      await page.click('#install-card .install-how');
      await page.screenshot({ path: path.join(SHOTS_DIR, 'install-board-iphone.png') });
    }
    await page.click('#install-card .install-later');
    check(R, 'iPhone: Not now hides it', !(await visible(page, '#install-card')));
    await page.reload(); await page.waitForSelector('.podium-spot'); await page.waitForTimeout(300);
    check(R, 'iPhone: stays hidden after reload', !(await visible(page, '#install-card')));
    // Settings always keeps the steps, even after Not now.
    await page.goto(B + 'settings.html'); await page.waitForTimeout(600);
    check(R, 'iPhone settings: Get the app shows', await visible(page, '#install-section'));
    await page.click('#install-section .install-how');
    check(R, 'iPhone settings: steps open', await visible(page, '#install-section .install-steps'));
    if (SHOTS_DIR) await (await page.$('#install-section')).screenshot({ path: path.join(SHOTS_DIR, 'install-settings-iphone.png') });
    // A month later it comes back.
    await page.evaluate(() => localStorage.setItem('pickleballInstallDismissedAt', String(Date.now() - 31 * 24 * 3600 * 1000)));
    await page.goto(B + 'index.html'); await page.waitForSelector('.podium-spot'); await page.waitForTimeout(300);
    check(R, 'iPhone: back after 30 days', await visible(page, '#install-card'));
    errors.push(...page.__errors);
    await ctx.close();
  }

  // 2. iPhone, opened from the home screen: nothing to install.
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
    const page = await openBoard(ctx);
    check(R, 'installed iPhone app: no card', !(await visible(page, '#install-card')));
    await page.goto(B + 'settings.html'); await page.waitForTimeout(600);
    check(R, 'installed iPhone app: settings says installed', /using the installed app/.test(await page.textContent('#install-section')));
    errors.push(...page.__errors);
    await ctx.close();
  }

  // 3. Inside the native iPhone app (it adds the in-app class): no card, no section.
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    // Like the app's own script, at document start. The <html> element may not
    // exist yet when an init script runs, so add the class as soon as it does.
    await ctx.addInitScript(() => {
      const add = () => (document.documentElement ? (document.documentElement.classList.add('in-app'), true) : false);
      if (!add()) new MutationObserver((m, o) => { if (add()) o.disconnect(); }).observe(document, { childList: true });
    });
    const page = await openBoard(ctx);
    check(R, 'native app: no card', !(await visible(page, '#install-card')));
    await offerInstall(page);
    check(R, 'native app: still no card after an install offer', !(await visible(page, '#install-card')));
    await page.goto(B + 'settings.html'); await page.waitForTimeout(600);
    check(R, 'native app: no settings section', !(await visible(page, '#install-section')));
    errors.push(...page.__errors);
    await ctx.close();
  }

  // 4. Android: nothing until Chrome offers the install, then an Install button.
  {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] });
    await routeFakeBackend(ctx);
    const page = await openBoard(ctx);
    check(R, 'Android: no card before the offer', !(await visible(page, '#install-card')));
    check(R, 'Android: the offer is kept for our button', await offerInstall(page));
    check(R, 'Android: card shows', await visible(page, '#install-card'));
    check(R, 'Android: Install button, no steps', (await page.$('#install-card .install-go')) && !(await page.$('#install-card .install-how')));
    if (SHOTS_DIR) await (await page.$('#install-card')).screenshot({ path: path.join(SHOTS_DIR, 'install-card-android.png') });
    await page.click('#install-card .install-go');
    await page.waitForTimeout(200);
    check(R, 'Android: Install opens the browser prompt once', (await page.evaluate(() => window.__prompted)) === 1);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await page.waitForTimeout(100);
    check(R, 'Android: card gone after install', !(await visible(page, '#install-card')));
    errors.push(...page.__errors);
    await ctx.close();
  }

  // 5. Android app (its user agent says PickleballersApp): no card even with an offer.
  {
    const ua = devices['Pixel 7'].userAgent + ' PickleballersApp/1.0';
    const ctx = await browser.newContext({ ...devices['Pixel 7'], userAgent: ua });
    await routeFakeBackend(ctx);
    const page = await openBoard(ctx);
    check(R, 'Android app: offer left alone', !(await offerInstall(page)));
    check(R, 'Android app: no card', !(await visible(page, '#install-card')));
    errors.push(...page.__errors);
    await ctx.close();
  }

  // 6. A computer browser with no install offer: no card; Settings explains.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await routeFakeBackend(ctx);
    const page = await openBoard(ctx);
    check(R, 'computer: no card', !(await visible(page, '#install-card')));
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, 'install-board-wide.png') });
    await page.goto(B + 'settings.html'); await page.waitForTimeout(600);
    check(R, 'computer: settings says where to install', /Chrome on Android/.test(await page.textContent('#install-section')));
    errors.push(...page.__errors);
    await ctx.close();
  }

  await browser.close();
  report('install-card', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
