// Phase 18d: the Notifications section in Settings shows the right thing for
// each phone: add-to-home-screen first on iPhone in Safari, "not turned on"
// until the league has its keys, the choices and Turn on button once it does,
// and nothing inside the native apps.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
const B = 'http://localhost:8765/';
const check = (R, name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
// A made-up public key (65 bytes, base64url): only its shape matters here.
const FAKE_KEY = 'B' + 'A'.repeat(86);

async function withKey(ctx) {
  await ctx.route('https://mock.backend/**', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'GET' && url.searchParams.get('action') === 'pushKey') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ publicKey: FAKE_KEY, kinds: ['live', 'results'] }) });
    }
    return route.fallback();
  });
}

async function sectionText(browser, device, setup) {
  const ctx = await browser.newContext({ ...devices[device] });
  await routeFakeBackend(ctx);
  if (setup) await setup(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(B + 'settings.html');
  await page.waitForFunction(() => {
    const s = document.getElementById('push-section');
    return s && (s.hidden || document.getElementById('push-body').dataset.state);
  }, null, { timeout: 8000 }).catch(() => {});
  const out = await page.evaluate(() => ({
    hidden: document.getElementById('push-section').hidden,
    state: document.getElementById('push-body').dataset.state || '',
    text: document.getElementById('push-body').textContent.replace(/\s+/g, ' ').trim(),
    choices: Array.from(document.querySelectorAll('#push-body input[name="push-kind"]')).map((i) => i.value + (i.checked ? '*' : '')),
    button: (document.querySelector('#push-on, #push-off') || {}).textContent || '',
  }));
  await ctx.close();
  return { ...out, errors };
}

(async () => {
  const browser = await launch();
  const R = [];
  const errors = [];

  const notSetUp = await sectionText(browser, 'Pixel 7');
  check(R, 'no league keys: says not turned on', notSetUp.state === 'not-set-up' && /aren’t turned on/.test(notSetUp.text), notSetUp);

  const android = await sectionText(browser, 'Pixel 7', withKey);
  check(R, 'Android with keys: choices and Turn on', android.state === 'off' && android.choices.join() === 'live*,results*' && android.button === 'Turn on notifications', android);

  const safari = await sectionText(browser, 'iPhone 13', withKey);
  check(R, 'iPhone in Safari: add to Home Screen first', safari.state === 'install-first' && /Home Screen/.test(safari.text), safari);

  const installed = await sectionText(browser, 'iPhone 13', async (ctx) => {
    await withKey(ctx);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  });
  check(R, 'iPhone home-screen app: can turn on', installed.state === 'off' && installed.button === 'Turn on notifications', installed);

  const nativeApp = await (async () => {
    const ua = devices['Pixel 7'].userAgent + ' PickleballersApp/1.0';
    const ctx = await browser.newContext({ ...devices['Pixel 7'], userAgent: ua });
    await routeFakeBackend(ctx); await withKey(ctx);
    const page = await ctx.newPage();
    await page.goto(B + 'settings.html'); await page.waitForTimeout(1000);
    const hidden = await page.evaluate(() => document.getElementById('push-section').hidden);
    await ctx.close();
    return hidden;
  })();
  check(R, 'native Android app: section hidden', nativeApp);

  [notSetUp, android, safari, installed].forEach((r) => errors.push(...r.errors));
  await browser.close();
  report('push-settings', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
