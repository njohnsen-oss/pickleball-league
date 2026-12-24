// Phase 28: a passcode belongs to the server it was entered for. A link that
// points this phone at another server (?api=) never sends it the live
// league's passcode, and unlocking there doesn't replace it.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { loadBackend } = require('../helpers/fake-backend');

const BASE = 'http://localhost:8765/';
const LIVE = 'https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league'; // the built-in live address (js/config.js); never really called here
const OTHER = 'https://example.test/exec';
const PAGES = ['index.html', 'players.html', 'settings.html', 'log-game.html', 'live-game.html', 'history.html', 'matchmaking.html', 'teams.html', 'brackets.html', 'wrapped.html', 'polls.html', 'leagues.html'];

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const be = loadBackend();
  const sent = { live: [], other: [] };
  const answer = (where) => async (route) => {
    const req = route.request();
    const post = req.method() === 'POST' ? req.postData() || '' : '';
    sent[where].push(req.url() + ' ' + post);
    if (!post) return route.fulfill({ contentType: 'application/json', body: be.get(Object.fromEntries(new URL(req.url()).searchParams.entries())) });
    const action = JSON.parse(post).action;
    const body = action === 'verifyAdmin' ? { ok: true, role: 'admin' } : action === 'getAccounts' ? { accounts: [], playerGames: [] } : { ok: true };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  };
  await ctx.route(LIVE + '**', answer('live'));
  await ctx.route(OTHER + '**', answer('other'));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE + 'manifest.json');
  await p.evaluate(() => { localStorage.setItem('pickleballAdminPasscode', 'live-only-code'); localStorage.setItem('pickleballAdminRole', 'admin'); });

  const out = {};
  await p.goto(BASE + 'players.html');
  await p.waitForTimeout(1200);
  out.liveUnlocked = await p.evaluate(() => document.body.classList.contains('admin-unlocked'));
  out.liveGetsIt = sent.live.some((x) => x.includes('live-only-code'));

  for (const page of PAGES) {
    await p.goto(BASE + page + '?api=' + encodeURIComponent(OTHER));
    await p.waitForTimeout(700);
  }
  out.otherWasAsked = sent.other.length > PAGES.length;
  out.otherNeverGetsIt = sent.other.filter((x) => x.includes('live-only-code')).length;
  out.otherLocked = await p.evaluate(() => !document.body.classList.contains('admin-unlocked'));

  // Unlock on the other server: it gets its own, the live one stays.
  await p.goto(BASE + 'settings.html?api=' + encodeURIComponent(OTHER));
  await p.fill('#passcode-input', 'other-code');
  await p.click('#save-passcode-btn');
  await p.waitForFunction(() => /Admin passcode remembered/.test(document.getElementById('passcode-status').textContent));
  out.liveKept = await p.evaluate(() => localStorage.getItem('pickleballAdminPasscode'));

  // Back on the live league, still unlocked, and the other code stays away.
  await p.evaluate(() => localStorage.removeItem('pickleballApiUrl'));
  sent.live.length = 0;
  await p.goto(BASE + 'players.html');
  await p.waitForTimeout(1200);
  out.backUnlocked = await p.evaluate(() => document.body.classList.contains('admin-unlocked'));
  out.liveNeverGetsOther = sent.live.filter((x) => x.includes('other-code')).length;
  await browser.close();
  verify('own-passcode', { ...out, errors }, {
    liveUnlocked: true, liveGetsIt: true,
    otherWasAsked: true, otherNeverGetsIt: 0, otherLocked: true,
    liveKept: 'live-only-code', backUnlocked: true, liveNeverGetsOther: 0,
    errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
