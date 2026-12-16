// Phase 9b: Settings tells the admin how many wrong passcode tries came in
// over the last day, and shows the backend's "too many tries" message.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  // The newer backend's verifyAdmin answers (Code.gs never sends the count).
  let answer = { ok: true, role: 'admin', wrongTriesToday: 7 };
  await ctx.route('https://mock.backend/**', async (route) => {
    const post = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {};
    if (post.action !== 'verifyAdmin') return route.fallback();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
  });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  const save = async (value) => {
    await p.fill('#passcode-input', value);
    await p.click('#save-passcode-btn');
    await p.waitForFunction(() => !/Checking/.test(document.getElementById('passcode-status').textContent));
    return (await p.textContent('#passcode-status')).trim();
  };
  await p.goto('http://localhost:8765/settings.html');
  await p.waitForSelector('#save-passcode-btn');
  out.adminSeesCount = await save('mock-only');
  answer = { ok: true, role: 'admin', wrongTriesToday: 1 };
  out.oneTry = await save('mock-only');
  answer = { ok: true, role: 'admin', wrongTriesToday: 0 };
  out.noTries = await save('mock-only');
  answer = { ok: true, role: 'scorer' };
  out.scorer = await save('scorer-only');
  answer = { error: 'Too many wrong passcode tries. Wait 2 minutes, then try again.' };
  out.locked = await save('anything');
  out.errors = errors;
  await browser.close();
  verify('passcode-tries', out, {
    adminSeesCount: /Admin passcode remembered in this browser\. 7 wrong passcode tries in the last day\./,
    oneTry: /1 wrong passcode try in the last day\./,
    noTries: (v) => /Admin passcode remembered/.test(v) && !/wrong/.test(v),
    scorer: (v) => /Scorekeeper/.test(v) && !/wrong/.test(v),
    locked: /Could not unlock: Too many wrong passcode tries/,
    errors: [],
  });
})();
