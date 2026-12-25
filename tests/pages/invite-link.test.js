// An admin's invite link opens the league that made it: the player signs in on
// their own phone and is linked, whichever league that phone looked at before.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  const signInAs = async (label) => {
    await p.goto(BASE + 'leagues.html?api=demo');
    await p.waitForFunction(() => Array.from(document.querySelectorAll('#test-account-list .test-account, #switch-test-btn')).some((e) => e.offsetParent), null, { timeout: 40000 });
    if (await p.isVisible('#switch-test-btn')) await p.click('#switch-test-btn');
    await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: label }).first().locator('button').click()]);
    await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
  };

  // The owner of a private league adds a player and makes their link.
  await signInAs('Pro Owner');
  await p.goto(BASE + 'players.html');
  await p.waitForSelector('#active-body tr', { timeout: 30000 });
  await p.fill('#name', 'Casey Claims');
  await p.click('#add-btn');
  const row = p.locator('#active-body tr', { hasText: 'Casey Claims' });
  await row.waitFor({ timeout: 20000 });
  await row.locator('button', { hasText: 'Invite' }).click();
  const link = await p.inputValue('#invite-link', { timeout: 20000 });
  out.names = new URL(link).searchParams.has('claim') && Boolean(new URL(link).searchParams.get('league'));

  // Someone in no league yet, whose phone looks at the founding league, opens it.
  await signInAs('New Person');
  await p.goto(link);
  await p.waitForFunction(() => /linked to|doesn’t work/i.test(document.getElementById('signin-status').textContent), null, { timeout: 20000 });
  out.says = (await p.textContent('#signin-status')).trim();
  await p.goto(BASE + 'leagues.html');
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
  await p.waitForTimeout(800);
  out.inTheLeague = await p.evaluate(() => /Pro Practice League/i.test(document.getElementById('my-leagues').textContent));
  await browser.close();
  verify('invite-link', { ...out, errors }, { names: true, says: 'You’re linked to Casey Claims.', inTheLeague: true, errors: [] });
})().catch((e) => { console.error(e); process.exit(1); });
