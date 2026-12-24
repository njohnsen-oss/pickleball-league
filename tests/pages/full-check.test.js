// Phase 28: the smaller things the full check of the app found, one check
// each: a finished game that came back on the TV, the TV asking the league
// more and more often, a claim button that stayed gray, a right passcode
// forgotten during a lockout, a role that jumped back to an old one, a
// bracket match that closed by itself, and links Settings shouldn't follow.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');

const BASE = 'http://localhost:8765/';
const MOCK = 'https://mock.backend/exec';

async function signInAs(p, label) {
  await p.goto(BASE + 'leagues.html?api=demo');
  await p.waitForFunction(() => {
    const shown = (el) => Boolean(el && el.offsetParent);
    return shown(document.querySelector('#test-account-list .test-account')) || shown(document.getElementById('switch-test-btn'));
  }, null, { timeout: 30000 });
  if (await p.isVisible('#switch-test-btn')) await p.click('#switch-test-btn');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 20000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: label }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

(async () => {
  const browser = await launch();
  const errors = [];
  const out = {};
  const phone = async (answer) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await routeFakeBackend(ctx);
    if (answer) await ctx.route('https://mock.backend/**', answer);
    await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(p.url() + ' ' + e.message));
    return p;
  };
  const json = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  const posted = (route) => (route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {});

  // A saved game still open on the phone: opening Live sends it to the TV
  // once, not every time (each send put the winner screen back up).
  {
    const pushes = [];
    const p = await phone((route) => { const post = posted(route); if (post.action === 'pushLive') pushes.push(post); return route.fallback(); });
    await p.goto(BASE + 'manifest.json');
    await p.evaluate(() => {
      const at = Date.now() - 900000;
      localStorage.setItem('pickleballLiveGame:https://mock.backend/exec:freightwise', JSON.stringify({
        setup: { format: 'Singles', sideA: ['Nate Jordan'], sideB: ['Sam Price'], firstServingSide: 'A', target: 11, startedAt: at, oddsA: 0.5 },
        events: Array.from({ length: 11 }, (_, i) => ({ result: 'Point', at: at + i * 20000, id: 'e' + i })),
        requestId: 'done-game', saved: { gameId: 'g1', deltaA: 5, deltaB: -5 }, syncVersion: null, pendingOps: [],
      }));
    });
    const open = async () => { await p.goto(BASE + 'live-game.html'); await p.waitForSelector('#live-final', { state: 'visible' }); await p.waitForTimeout(1500); };
    await open();
    const first = pushes.length;
    await open();
    await open();
    out.savedGameToTv = [first, pushes.length - first];
    await p.context().close();
  }

  // The TV page asks the league one question at a time, however often
  // someone switches away from it and back.
  {
    let open = 0; let most = 0; let counting = false;
    const p = await phone(async (route) => {
      if (!/getLive/.test(route.request().url())) return route.fallback();
      open += 1; if (counting) most = Math.max(most, open);
      await new Promise((r) => { setTimeout(r, 1700); });
      open -= 1;
      return json(route, { live: null, updatedAt: null, version: 'none' }).catch(() => {});
    });
    await p.goto(BASE + 'live-view.html');
    await p.waitForTimeout(600);
    for (let i = 0; i < 5; i += 1) {
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.waitForTimeout(120);
    }
    await p.waitForTimeout(2600); // the older questions are answered by now
    counting = true;
    await p.waitForTimeout(6000);
    out.questionsAtOnce = most;
    await p.context().close();
  }

  // Claiming a player that doesn't work the first time: the button is ready
  // for another try.
  {
    const me = { email: 'kai@example.com', displayName: '', player: null, checkedIn: false };
    const p = await phone((route) => {
      const post = posted(route);
      if (post.action === 'whoAmI') return json(route, me);
      if (post.action === 'claimPlayer') return json(route, { error: 'That invite link has run out. Ask for a new one.' });
      return route.fallback();
    });
    await p.goto(BASE + 'manifest.json');
    await p.evaluate(([mock, who]) => {
      localStorage.setItem('pickleballSignIn:' + mock, JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Math.floor(Date.now() / 1000) + 3600, me: who }));
      sessionStorage.setItem('pickleballPendingClaim', 'ABCDEFGHJK');
    }, [MOCK, me]);
    await p.goto(BASE + 'signin.html');
    await p.waitForSelector('#claim-btn', { state: 'visible' });
    await p.waitForTimeout(800);
    await p.click('#claim-btn');
    await p.waitForTimeout(600);
    out.claimAgain = [await p.isEnabled('#claim-btn'), (await p.textContent('#signin-status')).trim()];
    await p.context().close();
  }

  // Signing out while the page is still asking the league who you are: you
  // stay signed out, on the sign-in form.
  {
    const me = { email: 'kai@example.com', displayName: 'Kai', player: null, checkedIn: false };
    const p = await phone(async (route) => {
      if (posted(route).action !== 'whoAmI') return route.fallback();
      await new Promise((r) => { setTimeout(r, 1200); });
      return json(route, me).catch(() => {});
    });
    await p.goto(BASE + 'manifest.json');
    await p.evaluate(([mock, who]) => localStorage.setItem('pickleballSignIn:' + mock, JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Math.floor(Date.now() / 1000) + 3600, me: who })), [MOCK, me]);
    await p.goto(BASE + 'signin.html');
    await p.click('#sign-out-btn');
    await p.waitForTimeout(2000);
    out.staysOut = [await p.isVisible('#email-step'), await p.isVisible('#account-step')];
    await p.context().close();
  }

  // "Too many wrong passcode tries" isn't "wrong passcode": the one on this
  // phone stays. A refused one still goes.
  {
    let say = 'Too many wrong passcode tries. Wait 2 minutes, then try again.';
    const p = await phone((route) => (posted(route).action === 'recomputeRatings' ? json(route, { error: say }) : route.fallback()));
    const kept = () => p.evaluate(() => localStorage.getItem('pickleballAdminPasscode:https://mock.backend/exec'));
    const recompute = async () => { await p.click('#recompute-btn'); await p.waitForFunction(() => /^Error/.test(document.getElementById('recompute-status').textContent)); return kept(); };
    await p.goto(BASE + 'settings.html');
    out.afterLockout = await recompute();
    await p.goto(BASE + 'settings.html');
    say = 'Incorrect passcode.';
    out.afterWrong = await recompute();
    await p.context().close();
  }

  // Settings goes back only to a page of this app.
  {
    const p = await phone();
    const goesTo = async (to) => { await p.goto(BASE + 'settings.html?returnTo=' + encodeURIComponent(to)); await p.waitForTimeout(300); return p.evaluate(() => document.getElementById('continue-link').href); };
    out.backTo = [await goesTo('log-game.html?a=1'), await goesTo('javascript:window.__ran=1'), await goesTo('https://example.test/x')];
    await p.context().close();
  }

  // Leagues you have a role in, on the practice copy.
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(p.url() + ' ' + e.message));
    await signInAs(p, 'Pro Owner');
    const pick = p.locator('.member-row select').first();
    await pick.waitFor({ timeout: 20000 });
    const was = await pick.inputValue();
    const saved = was === 'scorer' ? 'admin' : 'scorer';
    await pick.selectOption(saved);
    await p.waitForFunction(() => /is now/.test(document.body.innerText));
    await p.evaluate(() => { const real = window.apiPost; window.apiPost = (action, body) => (action === 'setMemberRole' ? Promise.reject(new Error('Could not reach the data source.')) : real(action, body)); });
    await pick.selectOption('player');
    await p.waitForFunction(() => /Could not reach/.test(document.body.innerText));
    out.roleBackTo = (await pick.inputValue()) === saved;

    await signInAs(p, 'Pro Owner');
    await p.goto(BASE + 'settings.html');
    await p.waitForFunction(() => document.body.classList.contains('admin-unlocked'), null, { timeout: 15000 });
    await p.waitForTimeout(500);
    out.unlockedByRole = (await p.textContent('#passcode-status')).trim();

    // A double tap on Add player adds one, and says so.
    await signInAs(p, 'Test Operator');
    await p.goto(BASE + 'players.html');
    await p.waitForSelector('#active-body tr', { timeout: 20000 });
    await p.fill('#name', 'Robin Twotap');
    await p.evaluate(() => { const b = document.getElementById('add-btn'); b.click(); b.click(); });
    await p.waitForFunction(() => /Robin Twotap/.test(document.getElementById('active-body').textContent), null, { timeout: 6000 }).catch(() => {}); // the check below says what's wrong
    await p.waitForTimeout(600);
    out.addedOnce = [(await p.textContent('#status')).trim(), await p.locator('#active-body tr', { hasText: 'Robin Twotap' }).count()];

    // The practice copy with the TV page open in another tab: a new game and
    // its points show up there by themselves, within a few seconds.
    const tv = await ctx.newPage();
    await tv.goto(BASE + 'live-view.html');
    await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting', null, { timeout: 20000 });
    await p.goto(BASE + 'live-game.html');
    await p.waitForSelector('#live-player-grid .player-chip');
    await p.click('#live-format button[data-format="Singles"]');
    for (const n of ['Sam Price', 'Jamie Tate']) {
      await p.click(`#live-player-grid .player-chip[data-player="${n}"]`);
      await p.waitForTimeout(350);
      if (await p.isVisible('#live-color-done')) { await p.click('#live-color-done'); await p.waitForTimeout(350); }
    }
    await p.click('#live-start');
    await p.waitForFunction(() => document.getElementById('live-point').offsetParent && !document.getElementById('live-point').disabled, null, { timeout: 15000 });
    await p.waitForTimeout(4700);
    await p.click('#live-point');
    const tapped = Date.now();
    out.practiceTv = await tv.waitForFunction(() => /1/.test(document.getElementById('tv-call').textContent), null, { timeout: 15000 }).then(() => (Date.now() - tapped < 4000 ? 'followed' : 'late'), () => 'never');
    await tv.close();
    p.once('dialog', (d) => d.accept());
    await p.click('#live-discard');
    await p.waitForTimeout(600);

    // Close one match and open the next right away: it stays open.
    await signInAs(p, 'Test Operator');
    await p.goto(BASE + 'brackets.html?new=1');
    await p.waitForSelector('#bk-create-view:not([hidden]) .player-chip', { timeout: 20000 });
    await p.fill('#bk-name', 'Check Cup');
    for (const n of ['Sam Price', 'Jamie Tate', 'Alex Ford', 'Leah Hale']) await p.click(`#bk-player-grid .player-chip[data-player="${n}"]`);
    await p.click('#bk-create');
    await p.waitForSelector('#bk-view:not([hidden]) .bk-match:not([disabled])', { timeout: 20000 });
    await p.evaluate(() => { const id = document.querySelector('.bk-match:not([disabled])').dataset.match; openSheet(id); closeSheet(); openSheet(id); });
    await p.waitForTimeout(500);
    out.sheetStays = await p.isVisible('#bk-sheet');
    await ctx.close();
  }

  await browser.close();
  verify('full-check', { ...out, errors }, {
    savedGameToTv: [1, 0], questionsAtOnce: 1,
    staysOut: [true, false],
    claimAgain: (v) => v[0] === true && /run out/.test(v[1]),
    afterLockout: 'mock-only', afterWrong: null,
    backTo: (v) => /\/log-game\.html\?a=1$/.test(v[0]) && /\/index\.html$/.test(v[1]) && /\/index\.html$/.test(v[2]),
    roleBackTo: true, addedOnce: ['Added Robin Twotap.', 1], unlockedByRole: /signed in as an admin/, practiceTv: 'followed', sheetStays: true,
    errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
