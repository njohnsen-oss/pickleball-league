// Phase 31, the overnight check, on the pages: what a saved bracket holds is
// shown as text and never run, only the site's own scripts run, a page
// doesn't wait for Google's fonts, long titles stay readable on phones, the
// Leaderboard fits a tablet held sideways, the store pages' titles have
// room, a finished game saves by itself on Wi-Fi without internet, and the
// Players page opens offline.
const { devices } = require('playwright');
const fs = require('fs'); const path = require('path');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');

const B = 'http://localhost:8765/';
const ROOT = path.join(__dirname, '..', '..');
const R = [];
const errors = [];
const check = (name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });
const phone = { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } };

async function signInAs(p, label) {
  await p.goto(B + 'leagues.html?api=demo');
  await p.waitForSelector('#test-account-list .test-account', { timeout: 30000 });
  await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.locator('#test-account-list .test-account', { hasText: label }).first().locator('button').click()]);
  await p.waitForSelector('#you-name:not(:empty)', { timeout: 20000 });
}

// A bracket saved before the server checked its parts, or by another server.
async function brackets(browser) {
  const ctx = await browser.newContext(phone);
  await routeFakeBackend(ctx);
  const nasty = (n) => `"><img src=x onerror="window.__ran=${n}">`;
  const players = [['Jamie Cole', 'Nate Jordan'], ['Jody Jarvis', 'Max Arden']];
  const bracket = {
    v: 1, name: 'Cup' + nasty(1), format: 'single', status: 'active', target: 11, bestOf: 1, finalBestOf: 1, counts: true,
    entrants: players.map((p, i) => ({ id: 'e' + i, seed: nasty(2), players: p, name: '', color: nasty(3), teamId: '', rating: 1000 })),
    matches: [{ id: 'm1' + nasty(4), round: 1, slot: 0, a: 'e0', b: 'e1', bestOf: 1, games: [{ a: nasty(5), b: nasty(6), gameId: nasty(7) }], winner: null, next: null, nextSide: null, bye: false }],
  };
  await ctx.route('https://mock.backend/**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'getBrackets') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ brackets: [{ id: 'b1', name: bracket.name, status: 'active', format: 'single', entrants: nasty(8), version: 1, updatedAt: new Date().toISOString(), counts: true }] }) });
    if (action === 'getBracket') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'b1', version: 1, bracket }) });
    if (action === 'getLive') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ live: null, updatedAt: null, version: 'none' }) });
    return route.fallback();
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('brackets ' + e.message));
  for (const [page, wait] of [['brackets.html', '.bk-card'], ['brackets.html?id=b1', '.bk-match'], ['live-view.html', '.tv-bk-m']]) {
    await p.goto(B + page); await p.waitForSelector(wait, { timeout: 15000 }).catch(() => {});
    if (/id=/.test(page)) { await p.evaluate(() => document.querySelector('.bk-match').click()); await p.waitForTimeout(400); }
    const seen = await p.evaluate((w) => ({ there: Boolean(document.querySelector(w)), tag: document.querySelectorAll('img[src="x"]').length, ran: window.__ran || 0 }), wait);
    check(page + ': a bracket’s parts are text', seen.there && !seen.tag && !seen.ran, seen);
  }
  await ctx.close();
}

async function policy(browser) {
  const without = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).filter((f) => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return !/<meta http-equiv="Content-Security-Policy" content="script-src 'self'; object-src 'none'; base-uri 'none'" \/>/.test(html) || /<script(?![^>]* src=)/.test(html) || /\son[a-z]+="/.test(html);
  });
  check('every page only runs the site’s own script files', without.length === 0, without);
  const ctx = await browser.newContext(phone);
  await routeFakeBackend(ctx);
  const p = await ctx.newPage();
  await p.goto(B + 'rules.html'); await p.waitForTimeout(400);
  const ran = await p.evaluate(async () => {
    const box = document.createElement('div');
    box.innerHTML = '<img src="x" onerror="window.__inline = 1">';
    document.body.appendChild(box);
    await new Promise((done) => setTimeout(done, 500));
    return Boolean(window.__inline);
  });
  check('code written into a page doesn’t run', !ran);
  await ctx.close();
}

async function fonts(browser) {
  const ctx = await browser.newContext(phone);
  await routeFakeBackend(ctx);
  await ctx.route('https://fonts.googleapis.com/**', (route) => new Promise((done) => setTimeout(done, 4000)).then(() => route.abort()).catch(() => {}));
  const p = await ctx.newPage();
  for (const page of ['live-game.html', 'live-view.html', 'rules.html']) {
    p.goto(B + page).catch(() => {});
    await p.waitForTimeout(2200);
    const at = await p.evaluate(() => (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0).catch(() => 0);
    check(page + ' shows while Google’s fonts are still on their way', at > 0 && at < 2200, at);
    await p.waitForTimeout(2600);
  }
  await ctx.close();
}

// How far a title's words stick out of the box that paints them (they're
// drawn by its background, so what sticks out can't be seen).
const cutOff = () => {
  const h = document.querySelector('header.top-bar h1');
  const words = document.createRange(); words.selectNodeContents(h);
  return Math.round(words.getBoundingClientRect().right - h.getBoundingClientRect().right);
};

async function titles(browser) {
  const ctx = await browser.newContext(phone);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('titles ' + e.message));
  await signInAs(p, 'Club Owner');
  const cut = [];
  for (const page of ['index.html', 'matchmaking.html', 'brackets.html', 'wrapped.html', 'history.html', 'polls.html', 'signin.html', 'settings.html']) {
    await p.goto(B + page); await p.waitForTimeout(700);
    for (const w of [320, 360, 390, 430]) {
      await p.setViewportSize({ width: w, height: 800 });
      for (const name of ['Noah', 'Christopher']) {
        await p.evaluate((n) => { document.getElementById('account-btn').textContent = n; }, name);
        await p.waitForTimeout(40);
        const by = await p.evaluate(cutOff);
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (by > 1 || wide > 1) cut.push([page, w, name, by, wide]);
      }
    }
  }
  check('titles aren’t cut beside a name, ⚙ and Admin', cut.length === 0, cut);
  await p.goto(B + 'wrapped.html'); await p.waitForTimeout(600);
  check('Wrapped: name, ⚙ and Admin sit together', await p.evaluate(() => document.querySelectorAll('header.top-bar .header-actions').length === 1 && document.getElementById('account-btn').parentElement === document.getElementById('admin-mode-toggle').parentElement));

  await p.goto(B + 'index.html'); await p.waitForSelector('#leaderboard-table tbody tr', { state: 'attached' });
  const over = [];
  for (const w of [900, 960, 1024, 1112, 1160, 1180, 1280]) {
    await p.setViewportSize({ width: w, height: 768 }); await p.waitForTimeout(120);
    const by = await p.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth, table: document.getElementById('leaderboard-table').getBoundingClientRect().width, inside: document.getElementById('leaderboard-table-wrap').clientWidth }));
    if (by.page > 1 || !(by.table > 500) || (w >= 1000 && by.table > by.inside + 1)) over.push([w, by]);
  }
  check('the Leaderboard fits a tablet held sideways', over.length === 0, over);
  await ctx.close();

  const store = await browser.newContext(phone);
  const s = await store.newPage();
  const bad = [];
  for (const page of ['privacy.html', 'support.html', 'offline.html', 'share.html?text=hello']) {
    await s.goto(B + page); await s.waitForTimeout(300);
    for (const w of [390, 1280]) {
      await s.setViewportSize({ width: w, height: 800 }); await s.waitForTimeout(60);
      const at = await s.evaluate(() => ({ top: document.querySelector('h1').getBoundingClientRect().top, left: document.querySelector('h1').getBoundingClientRect().left - document.querySelector('.info-lead').getBoundingClientRect().left }));
      if (at.top < 16 || Math.abs(at.left) > 2) bad.push([page, w, at]);
    }
  }
  check('Privacy, Help, Offline and Shared: the title has room and lines up', bad.length === 0, bad);
  await store.close();
}

// Wi-Fi with no internet behind it: the phone thinks it's online, so nobody
// tells the page when the internet is back.
async function saveByItself(browser) {
  const ctx = await browser.newContext(phone);
  await routeFakeBackend(ctx);
  let down = true;
  const sent = [];
  await ctx.route('https://mock.backend/**', async (route) => {
    const post = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {};
    if (post.action !== 'logGame') return route.fallback();
    sent.push(post.requestId);
    if (down) return route.abort();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ game: { GameId: 'g96', EloDeltaA: 5, EloDeltaB: -5, ScoreA: post.scoreA, ScoreB: post.scoreB }, leaderboard: [] }) });
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only');
    localStorage.setItem('pickleballLiveBroadcast', 'off');
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('save ' + e.message));
  await p.goto(B + 'live-game.html'); await p.waitForSelector('.player-chip');
  await p.evaluate(() => {
    const at = Date.now() - 600000;
    game = { setup: { format: 'Singles', sideA: ['Jamie Cole'], sideB: ['Nate Jordan'], firstServingSide: 'A', target: 11, startedAt: at }, events: Array.from({ length: 11 }, (_, i) => ({ result: 'Point', at: at + i * 1000, id: 'e' + i })), requestId: 'one-game', saved: null, syncVersion: null, pendingOps: [] };
    storeGame(); render();
  });
  const status = () => p.evaluate(() => document.getElementById('live-save-status').textContent);
  await p.click('#live-save'); await p.waitForTimeout(700);
  check('no answer: the game stays', /Not saved yet/.test(await status()), await status());
  await p.reload(); await p.waitForTimeout(500);
  check('it still says so after a reload', /Not saved yet/.test(await status()), await status());
  down = false; // the internet is back, and nothing tells the page
  await p.waitForFunction(() => /Saved as g96/.test(document.getElementById('live-save-status').textContent), null, { timeout: 20000 }).catch(() => {});
  check('and saves by itself', /Saved as g96/.test(await status()), await status());
  check('with the same receipt number each time', sent.length >= 2 && new Set(sent).size === 1, sent);

  // The first try got through after all, then Undo changed the score.
  await p.evaluate(() => { game.saved = null; game.requestId = 'two'; game.events = game.events.concat([]); storeGame(); render(); });
  await ctx.route('https://mock.backend/**', async (route) => {
    const post = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {};
    return post.action === 'logGame' ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ game: { GameId: 'g97', EloDeltaA: 5, EloDeltaB: -5, ScoreA: 11, ScoreB: 4 }, leaderboard: [] }) }) : route.fallback();
  });
  await p.click('#live-save'); await p.waitForTimeout(700);
  check('a score the league has differently is pointed out', /already had this game as 11–4/.test(await status()), await status());

  // A game that was waiting to save is given up, and another one is played.
  // Nobody tapped Save on that one, so it may not save by itself.
  let refuse = true;
  const later = [];
  await ctx.route('https://mock.backend/**', async (route) => {
    const post = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {};
    if (post.action !== 'logGame') return route.fallback();
    later.push(post.requestId);
    return refuse ? route.abort() : route.fulfill({ contentType: 'application/json', body: JSON.stringify({ game: { GameId: 'g98', EloDeltaA: 5, EloDeltaB: -5, ScoreA: 11, ScoreB: 0 }, leaderboard: [] }) });
  });
  const play = (id) => p.evaluate((requestId) => {
    const at = Date.now() - 600000;
    game = { setup: { format: 'Singles', sideA: ['Jamie Cole'], sideB: ['Nate Jordan'], firstServingSide: 'A', target: 11, startedAt: at }, events: Array.from({ length: 11 }, (_, i) => ({ result: 'Point', at: at + i * 1000, id: requestId + i })), requestId, saved: null, syncVersion: null, pendingOps: [] };
    storeGame(); render();
  }, id);
  const comeBack = () => p.evaluate(() => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); });
  await play('given-up'); await p.click('#live-save'); await p.waitForTimeout(500);
  await p.evaluate(() => backToSetup(true, false));
  refuse = false;
  await play('the-next-one'); await comeBack(); await p.waitForTimeout(600);
  check('another game never saves without a tap', !later.includes('the-next-one') && !/Saved/.test(await status()), later);
  // The same for a tap that came in after Save, like an Undo on the watch.
  refuse = true;
  await play('changed'); await p.click('#live-save'); await p.waitForTimeout(500);
  await p.evaluate(() => { game.events = game.events.slice(0, 10); storeGame(); render(); });
  // Counted after the change: the wait above can take longer than the app's own
  // 5 seconds here, and a try from before the change is right (Phase 33).
  await p.waitForTimeout(100);
  const tries = later.length;
  refuse = false;
  await comeBack(); await p.waitForTimeout(400);
  check('nor does a game that changed since Save', later.length === tries, later);
  await ctx.close();
}

async function offlinePages(browser) {
  const ctx = await browser.newContext(phone);
  await routeFakeBackend(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('offline ' + e.message));
  await p.goto(B + 'players.html'); await p.waitForSelector('#active-body tr');
  const rows = (await p.$$('#active-body tr')).length;
  await ctx.route('https://mock.backend/**', (route) => route.abort());
  await p.reload(); await p.waitForTimeout(900);
  check('Players: the list as this phone last saw it', (await p.$$('#active-body tr')).length === rows && rows > 3, rows);
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('pickleballCache:')).forEach((k) => localStorage.removeItem(k)); });
  await p.goto(B + 'history.html'); await p.waitForTimeout(900);
  const h = await p.evaluate(() => ({ error: document.getElementById('loading').textContent, none: getComputedStyle(document.getElementById('empty-state')).display }));
  check('History: an error doesn’t also say there are no games', /Error loading/.test(h.error) && h.none === 'none', h);
  await p.goto(B + 'live-view.html');
  check('TV: no LIVE before it knows', !/live/i.test(await p.textContent('#tv-pill-text')));
  await ctx.close();
}

(async () => {
  const browser = await launch();
  await Promise.all([brackets(browser), policy(browser), fonts(browser), titles(browser), saveByItself(browser), offlinePages(browser)]);
  await browser.close();
  report('overnight-pages', R, errors);
})().catch((e) => { console.error(e); process.exit(1); });
