// Phase 18c: what the app says and does while the phone is offline, and the
// app-only notes when it runs from the home screen.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const stripText = (page) => page.$eval('#offline-strip', (el) => el.textContent).catch(() => null);

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];

  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));

    // Leaderboard: no strip online; offline it says how old the data is.
    await page.goto(B + 'index.html'); await page.waitForSelector('.podium-spot');
    check(R, 'online: no strip', (await stripText(page)) === null);
    check(R, 'the backend answer time is noted', await page.evaluate(() => Number(localStorage.getItem('pickleballLastOnlineAt')) > Date.now() - 60000));
    await ctx.setOffline(true); await page.waitForTimeout(300);
    const text = await stripText(page);
    check(R, 'offline: strip says the data time', /^Offline\. Showing the league as of \d{1,2}:\d{2}/.test(text || ''), text);
    check(R, 'offline: data stays on screen', (await page.$$('.podium-spot')).length === 3);
    await ctx.setOffline(false); await page.waitForTimeout(300);
    check(R, 'back online: strip goes', (await stripText(page)) === null);

    // Log Game: Save is off while offline, back on after.
    await page.goto(B + 'log-game.html'); await page.waitForTimeout(1200);
    check(R, 'log game: Save on while online', !(await page.$eval('#submit-btn', (b) => b.disabled)));
    await ctx.setOffline(true); await page.waitForTimeout(300);
    const off = await page.$eval('#submit-btn', (b) => ({ disabled: b.disabled, title: b.title }));
    check(R, 'log game: Save off while offline', off.disabled && off.title === 'Needs a connection', off);
    await ctx.setOffline(false); await page.waitForTimeout(300);
    check(R, 'log game: Save back on', !(await page.$eval('#submit-btn', (b) => b.disabled)));

    // Live scorer: offline strip says scoring keeps working.
    await page.goto(B + 'live-game.html'); await page.waitForTimeout(1200);
    await ctx.setOffline(true); await page.waitForTimeout(300);
    check(R, 'scorer: offline strip says scoring works', /Scoring keeps working/.test((await stripText(page)) || ''));
    await ctx.setOffline(false);

    // Sign-in page in the browser: no app-only notes.
    await page.goto(B + 'signin.html'); await page.waitForTimeout(800);
    const notes = await page.$$eval('.installed-only', (els) => els.map((e) => getComputedStyle(e).display));
    check(R, 'browser: app-only notes hidden', notes.length === 2 && notes.every((d) => d === 'none'), notes);
    await ctx.close();
  }

  {
    // From the iPhone home screen.
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(B + 'signin.html'); await page.waitForTimeout(800);
    check(R, 'installed app: marked', await page.evaluate(() => document.documentElement.classList.contains('installed-app')));
    const notes = await page.$$eval('.installed-only', (els) => els.map((e) => getComputedStyle(e).display));
    check(R, 'installed app: sign-in notes shown', notes.length === 2 && notes.every((d) => d === 'block'), notes);
    const text = await page.textContent('#app-code-note');
    check(R, 'installed app: code note explains the email link', /type the code/.test(text) && /opens your browser/.test(text));
    await ctx.close();
  }

  await browser.close();
  report('offline-ui', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
