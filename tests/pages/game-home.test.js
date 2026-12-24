// Phase 26: a live game stays with the league and server it was started in.
// One phone, the live league, and a TEST server with two leagues of its own
// (each a real Code.gs). Every score sent anywhere is noted, so a game that
// follows the phone somewhere else shows up here.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');

const BASE = 'http://localhost:8765/';
const LIVE = 'https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league'; // the built-in live backend (js/config.js)
const TEST = 'https://example.test/league';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = [];
const check = (name, ok, detail) => R.push({ name, ok: Boolean(ok), detail });

// A backend with its own copy of the made-up players and games.
function freshBackend(extraPlayers) {
  delete require.cache[require.resolve('../helpers/fake-backend')];
  const be = require('../helpers/fake-backend').loadBackend();
  (extraPlayers || []).forEach((name) => be.post(JSON.stringify({ action: 'addPlayer', passcode: 'mock-only', name })));
  return be;
}

function world() {
  const homes = {
    live: freshBackend(),
    test: freshBackend(['Avery Club', 'Gray Club']),
    second: freshBackend(['Second Sam', 'Second Sue']),
  };
  const sent = []; // { home, action, names }
  const homeOf = (url, league) => (url.startsWith(LIVE) ? 'live' : league === 'second' ? 'second' : 'test');
  const route = async (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const json = (body) => r.fulfill({ contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });
    if (req.method() === 'GET') {
      const q = Object.fromEntries(url.searchParams.entries());
      const be = homes[homeOf(req.url(), q.league)];
      return json(q.action === 'getLive' ? await be.getLiveAsync(q.since, 800) : be.get(q));
    }
    const body = JSON.parse(req.postData() || '{}');
    const home = homeOf(req.url(), body.league);
    if (body.action === 'leagueInfo') return json({ plan: 'club', features: {}, myStaffRole: home === 'second' ? 'admin' : '' });
    if (home === 'second' && !body.passcode) body.passcode = 'mock-only'; // the owner's sign-in stands in for a passcode there
    if (body.action === 'pushLive' && body.live) sent.push({ home, action: 'pushLive', names: body.live.setup.sideA.concat(body.live.setup.sideB) });
    if (body.action === 'logGame') sent.push({ home, action: 'logGame', names: body.sideAPlayers.concat(body.sideBPlayers) });
    return json(homes[home].post(JSON.stringify(body)));
  };
  return {
    sent,
    route,
    onTv: (home) => { const rec = JSON.parse(homes[home].get({ action: 'getLive' })); return rec.live ? rec.live.setup.sideA.concat(rec.live.setup.sideB).join(' v ') + ' · ' + rec.live.events.length : null; },
    games: (home) => JSON.parse(homes[home].get({ action: 'getGames' })).length,
    sentTo: (home, name) => sent.filter((s) => s.home === home && s.names.includes(name)).length,
  };
}

const errors = [];
async function phoneIn(browser, w) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.route(LIVE + '**', w.route);
  await ctx.route(TEST + '**', w.route);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + 'manifest.json'); // same site, no app code
  await page.evaluate(() => localStorage.setItem('pickleballAdminPasscode', 'mock-only'));
  return { ctx, page };
}

const onTest = (page, league) => page.goto(`${BASE}live-game.html?api=${encodeURIComponent(TEST)}${league === undefined ? '' : '&league=' + league}`);
const settle = async (page) => { // players are in (setup), or a game came back
  await page.waitForFunction(() => document.querySelector('#live-player-grid .player-chip') || document.getElementById('live-setup').style.display === 'none');
  await sleep(1200);
};
const screen = (page) => page.evaluate(() => ['setup', 'scoring', 'final'].find((s) => document.getElementById('live-' + s).style.display === 'block'));
const callOf = (page) => page.evaluate(() => (document.getElementById('live-scoring').style.display === 'block' ? document.getElementById('live-team-a').querySelector('.live-tile-names').textContent + ' ' + document.getElementById('live-call').textContent : null));

async function startSingles(page, a, b) {
  await page.click('#live-format [data-format="Singles"]');
  for (const n of [a, b]) {
    await page.click(`.player-chip[data-player="${n}"]`);
    await page.waitForTimeout(300);
    if (await page.isVisible('#live-color-done')) { await page.click('#live-color-done'); await page.waitForTimeout(300); }
  }
  await page.click('#live-start');
  await page.waitForFunction(() => !document.querySelector('.live-btn.on-hold'), null, { timeout: 8000 });
}
const point = async (page) => { await page.click('#live-point'); await sleep(700); };

async function useTheLiveLeague(page) {
  await Promise.all([page.waitForEvent('load'), page.click('#use-live-league')]);
  await page.goto(BASE + 'live-game.html');
  await settle(page);
}

// A part that can't go on (say, a stray game is in the way of the setup
// screen) fails with what was seen up to there, and the next part still runs.
async function part(name, run) {
  try { await run(); } catch (err) { check(name + ' ran to the end', false, err.message.split('\n')[0]); }
}

(async () => {
  const browser = await launch();

  // 1. What happened on Dec 23: a made-up game open on the TEST server, then
  //    "Use the live league". Nothing of it may reach the live league.
  await part('TEST and live', async () => {
    const w = world();
    const { ctx, page } = await phoneIn(browser, w);
    await onTest(page); await settle(page);
    await startSingles(page, 'Avery Club', 'Gray Club');
    await point(page);
    check('the TEST game is on the TEST TV', w.onTv('test') === 'Avery Club v Gray Club · 1', w.onTv('test'));
    await useTheLiveLeague(page);
    check('the live league opens on its own setup screen', (await screen(page)) === 'setup', await callOf(page));
    check('the live TV never gets the TEST game', w.onTv('live') === null && w.sentTo('live', 'Avery Club') === 0, { tv: w.onTv('live'), sent: w.sent });

    // A real game started now is the live league's own.
    await startSingles(page, 'Nate Jordan', 'Jody Jarvis');
    await point(page); await point(page);
    check('a real game goes to the live TV', w.onTv('live') === 'Nate Jordan v Jody Jarvis · 2', w.onTv('live'));

    // Back on TEST its game is where it was left, and the real one stays home.
    await onTest(page); await settle(page);
    check('the TEST game is still there on TEST', /^Avery 1 – 0/.test(await callOf(page) || ''), await callOf(page));
    await point(page);
    check('the real game never reaches TEST', w.sentTo('test', 'Nate Jordan') === 0 && w.onTv('test') === 'Avery Club v Gray Club · 2', w.onTv('test'));

    // And back again: finish the real game and save it. Only the live league counts it.
    const before = { live: w.games('live'), test: w.games('test') };
    await useTheLiveLeague(page);
    check('the real game is still there on live', /^Nate 2 – 0/.test(await callOf(page) || ''), await callOf(page));
    for (let i = 0; i < 9; i += 1) await point(page);
    await page.waitForSelector('#live-save', { state: 'visible' });
    await page.click('#live-save');
    await page.waitForFunction(() => /^Saved as/.test(document.getElementById('live-save-status').textContent), null, { timeout: 8000 });
    check('saved to the live league only', w.games('live') === before.live + 1 && w.games('test') === before.test, { before, live: w.games('live'), test: w.games('test') });
    await ctx.close();
  });

  // 2. Two leagues on one server: each keeps its own game.
  await part('two leagues', async () => {
    const w = world();
    const { ctx, page } = await phoneIn(browser, w);
    await onTest(page, 'second'); await settle(page);
    await startSingles(page, 'Second Sam', 'Second Sue');
    await point(page);
    check('the second league’s game is on its TV', w.onTv('second') === 'Second Sam v Second Sue · 1', w.onTv('second'));
    await onTest(page, 'freightwise'); await settle(page);
    check('another league on the same server starts clean', (await screen(page)) === 'setup' && w.sentTo('test', 'Second Sam') === 0, { call: await callOf(page), sent: w.sent });

    // 3. A game left open in one tab while another tab switches leagues.
    await onTest(page, 'second'); await settle(page);
    check('and it’s still there in its own league', /^Second 1 – 0/.test(await callOf(page) || ''), await callOf(page));
    const other = await ctx.newPage();
    other.on('pageerror', (e) => errors.push(e.message));
    await other.goto(`${BASE}index.html?api=${encodeURIComponent(TEST)}&league=freightwise`);
    await sleep(800);
    await other.close();
    await page.bringToFront();
    await point(page); await sleep(800);
    check('a tab left open keeps sending to its own league', w.sentTo('test', 'Second Sam') === 0 && w.onTv('second') === 'Second Sam v Second Sue · 2', { second: w.onTv('second'), first: w.onTv('test') });
    await ctx.close();
  });

  report('game-home', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
