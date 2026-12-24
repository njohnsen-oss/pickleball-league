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
  const phone = { ctx, page, asked: [], answer: true };
  page.on('dialog', (d) => { phone.asked.push(d.message()); return phone.answer ? d.accept() : d.dismiss(); });
  await page.goto(BASE + 'manifest.json'); // same site, no app code
  await page.evaluate((test) => { // unlocked on both servers: each keeps its own passcode
    localStorage.setItem('pickleballAdminPasscode', 'mock-only');
    localStorage.setItem('pickleballAdminPasscode:' + test, 'mock-only');
  }, TEST);
  return phone;
}

// A game this phone left open before Phase 26: one name, whatever the league.
const OLD_GAME = 'pickleballLiveGame';
async function leaveOldGame(page, a, b) {
  await page.goto(BASE + 'manifest.json');
  await page.evaluate(([key, sideA, sideB]) => {
    const at = Date.now() - 600000;
    localStorage.setItem(key, JSON.stringify({
      setup: { format: 'Singles', sideA: [sideA], sideB: [sideB], firstServingSide: 'A', target: 11, startedAt: at, oddsA: 0.5 },
      events: [1, 2, 3].map((i) => ({ result: 'Point', at: at + i * 20000, id: 'old-' + i })),
      requestId: 'old-game-1', saved: null, syncVersion: null, pendingOps: [],
    }));
  }, [OLD_GAME, a, b]);
}
const oldGameKept = (page) => page.evaluate((key) => localStorage.getItem(key) !== null, OLD_GAME);
const toLive = async (page) => { // like tapping "Use the live league" on any page
  await page.goto(BASE + 'manifest.json');
  await page.evaluate(() => localStorage.removeItem('pickleballApiUrl'));
  await page.goto(BASE + 'live-game.html');
  await settle(page);
};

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

  // 4. The update reaches a phone with a real game open. It has only ever been
  //    in the live league, so the game just carries on.
  await part('old game, live only', async () => {
    const w = world();
    const { ctx, page, asked } = await phoneIn(browser, w);
    await leaveOldGame(page, 'Nate Jordan', 'Jody Jarvis');
    await toLive(page);
    check('a real game open before the update carries on', /^Nate 3 – 0/.test(await callOf(page) || ''), await callOf(page));
    await point(page);
    check('it reaches the live TV, with no question asked', w.onTv('live') === 'Nate Jordan v Jody Jarvis · 4' && !asked.length, { tv: w.onTv('live'), asked });
    check('and is kept with its league from now on', !(await oldGameKept(page)));
    await ctx.close();
  });

  // 5. The same with no connection when the page opens.
  await part('old game, offline', async () => {
    const w = world();
    const { ctx, page } = await phoneIn(browser, w);
    await leaveOldGame(page, 'Nate Jordan', 'Jody Jarvis');
    await ctx.route(LIVE + '**', (r) => r.abort());
    await page.goto(BASE + 'live-game.html');
    await page.waitForSelector('#live-scoring', { state: 'visible' });
    check('it carries on without a connection too', /^Nate 3 – 0/.test(await callOf(page) || ''), await callOf(page));
    await ctx.close();
  });

  // 6. A made-up game from the TEST server, left open before the update.
  await part('old TEST game', async () => {
    const w = world();
    const phone = await phoneIn(browser, w);
    const { ctx, page } = phone;
    await onTest(page); await settle(page);
    await leaveOldGame(page, 'Avery Club', 'Gray Club');
    await toLive(page);
    check('an old TEST game stays out of the live league', (await screen(page)) === 'setup' && w.sentTo('live', 'Avery Club') === 0 && !phone.asked.length, { call: await callOf(page), asked: phone.asked });
    check('but isn’t thrown away', await oldGameKept(page));
    await onTest(page); await settle(page);
    check('it comes back on TEST once the scorer says so', phone.asked.length === 1 && /^Avery 3 – 0/.test(await callOf(page) || '') && w.onTv('test') === 'Avery Club v Gray Club · 3', { asked: phone.asked, tv: w.onTv('test') });
    await ctx.close();
  });

  // 7. Players who are in both leagues: only the scorer can tell.
  await part('old game, names in both', async () => {
    const w = world();
    const phone = await phoneIn(browser, w);
    const { ctx, page } = phone;
    await onTest(page); await settle(page);
    await leaveOldGame(page, 'Nate Jordan', 'Jody Jarvis');
    phone.answer = false;
    await toLive(page);
    check('the question names the game and the league', phone.asked.length === 1 && /Nate vs Jody, 3–0/.test(phone.asked[0]) && /started in FreightWise Pickleballers \(the live league\)\?/.test(phone.asked[0]), phone.asked);
    check('a no keeps it off the live league', (await screen(page)) === 'setup' && w.sentTo('live', 'Nate Jordan') === 0, w.sent);
    await toLive(page);
    check('and isn’t asked again there', phone.asked.length === 1 && (await screen(page)) === 'setup', phone.asked);
    phone.answer = true;
    await onTest(page); await settle(page);
    check('a yes brings it back in the league it’s from', phone.asked.length === 2 && w.onTv('test') === 'Nate Jordan v Jody Jarvis · 3' && w.sentTo('live', 'Nate Jordan') === 0, { asked: phone.asked, tv: w.onTv('test') });
    check('and the old copy is gone', !(await oldGameKept(page)));
    await ctx.close();
  });

  // 8. Matchmaking: tonight's plan stays with its league too.
  await part('matchmaking', async () => {
    const w = world();
    const { ctx, page } = await phoneIn(browser, w);
    const mm = async (query) => { await page.goto(BASE + 'matchmaking.html' + (query || '')); await page.waitForSelector('#mm-roster .player-chip', { state: 'visible' }); await sleep(900); };
    const here = () => page.textContent('#mm-count');
    const toLiveMm = async () => { await page.goto(BASE + 'manifest.json'); await page.evaluate(() => localStorage.removeItem('pickleballApiUrl')); await mm(); };
    const testMm = '?api=' + encodeURIComponent(TEST);
    await mm(testMm);
    for (const n of ['Avery Club', 'Gray Club', 'Nate Jordan', 'Sam Price']) await page.click(`#mm-roster .player-chip[data-player="${n}"]`);
    await page.click('#mm-make');
    await toLiveMm();
    check('a TEST night isn’t in the live league', (await here()) === '0 here' && !(await page.isVisible('#mm-round')), await here());
    await page.click('#mm-roster .player-chip[data-player="Jody Jarvis"]');
    await mm(testMm);
    check('it’s still planned on TEST', (await here()) === '4 here' && (await page.isVisible('#mm-round')), await here());

    // A night planned before the update.
    const old = (names) => page.evaluate((present) => {
      Object.keys(localStorage).filter((k) => k.startsWith('pickleballMatchmaking')).forEach((k) => localStorage.removeItem(k));
      const d = new Date();
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      localStorage.setItem('pickleballMatchmaking', JSON.stringify({ day, present, courts: 2, format: 'Doubles', mode: 'balanced', target: 15, rounds: [] }));
    }, names);
    await old(['Avery Club', 'Nate Jordan']);
    await toLiveMm();
    check('an old TEST night stays out of the live league', (await here()) === '0 here', await here());
    await old(['Jamie Cole', 'Nate Jordan', 'Jody Jarvis']);
    await toLiveMm();
    check('an old night with this league’s players carries on', (await here()) === '3 here' && (await page.textContent('#mm-courts')) === '2', await here());
    await ctx.close();
  });

  report('game-home', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
