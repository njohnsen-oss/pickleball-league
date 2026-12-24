// Phase 28: a player's name is whatever someone typed when they joined, so
// every page shows it as text. A name with code in it must never run.
// Uses the practice copy with one name swapped for a nasty one.
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');

const BASE = 'http://localhost:8765/';
const NASTY = '<img src=x onerror=window.__ran=1> Cole';
const PAGES = ['index.html', 'history.html', 'players.html', 'player.html?name=' + encodeURIComponent(NASTY), 'player.html?name=Jody%20Jarvis',
  'matchup.html?a=Jody%20Jarvis&b=' + encodeURIComponent(NASTY), 'matchmaking.html', 'teams.html', 'brackets.html?new=1', 'polls.html', 'log-game.html',
  'live-game.html', 'live-view.html', 'wrapped.html', 'leagues.html', 'operator.html', 'settings.html', 'signin.html'];

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: label }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(p.url() + ' ' + e.message));
  await signInAs(p, 'Test Operator');
  const swapped = await p.evaluate((nasty) => {
    const key = Object.keys(localStorage).find((k) => k.indexOf('pickleballDemo') === 0);
    const before = localStorage.getItem(key);
    const after = before.split('Jamie Cole').join(JSON.stringify(nasty).slice(1, -1));
    localStorage.setItem(key, after);
    return before !== after;
  }, NASTY);
  const ran = [];
  let shown = 0;
  for (const page of PAGES) {
    await p.goto(BASE + page);
    await p.waitForLoadState('load');
    await p.waitForTimeout(1200);
    if (page === 'history.html') { // the edit form lists every name too
      await p.locator('button[data-action="edit"]').first().click();
      await p.waitForSelector('.edit-card');
      await p.waitForTimeout(300);
    }
    const seen = await p.evaluate((nasty) => ({ ran: Boolean(window.__ran), tag: Boolean(document.querySelector('img[src="x"]')), text: document.body.textContent.includes(nasty) }), NASTY);
    if (seen.ran || seen.tag) ran.push(page.split('?')[0]);
    if (seen.text) shown += 1;
  }
  await browser.close();
  verify('names-as-text', { swapped, ran, shown, errors }, {
    swapped: true,
    ran: [], // no page turned the name into code
    shown: (n) => n >= 8, // and the pages really had it on them, as text
    errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
