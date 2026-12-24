// Scorer phone + TV, sharing one mock backend that runs the REAL Code.gs
// doGet/doPost (pushLive/getLive + passcode check) with simulated Apps Script
// latency. Measures tap -> TV-drawn latency and checks the TV matches.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const fs = require('fs'); const vm = require('vm');
const GET_MS = Number(process.env.GET_MS || 200), POST_MS = Number(process.env.POST_MS || 200);
const SHOTS = process.env.SHOTS === '1';
const store = {};
const gs = vm.createContext({
  CacheService: { getScriptCache: () => ({ get: (k) => (k in store ? store[k] : null), put: (k, v) => { store[k] = v; }, putAll: (o) => Object.assign(store, o), remove: (k) => { delete store[k]; }, removeAll: (ks) => ks.forEach((k) => delete store[k]) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ADMIN_PASSCODE' ? 'mock-only' : k === 'LEAGUE_NAME' ? 'FreightWise Pickleballers' : null) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), gs);
const players = [['p1','Jamie Cole',1435],['p2','Jody Jarvis',1018],['p3','Jamie Tate',919],['p4','Max Arden',873],['p8','Nate Jordan',1122],['p11','Sam Price',1120],['p14','Jesse Hart',750]]
  .map(([PlayerId, Name, Elo]) => ({ PlayerId, Name, Elo, Archived: false }));
const TEAMS = [{ TeamId: 't1', Player1: 'Jody Jarvis', Player2: 'Nate Jordan', Name: 'Dink Dynasty', Color: '#4DA8FF' }, { TeamId: 't2', Player1: 'Jamie Cole', Player2: 'Max Arden', Name: '', Color: '#1FC2A7' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms) => ms * (0.75 + Math.random() * 0.5);
let gets = 0, posts = 0;
async function backend(route) {
  const req = route.request(); const url = new URL(req.url());
  if (req.method() === 'GET') {
    const a = url.searchParams.get('action');
    const lat = a === 'getLive' ? jitter(GET_MS) : 50;
    await sleep(lat / 2);
    let body;
    if (a === 'getLive') {
      gets += 1;
      // Long poll, emulated async here (Utilities.sleep can't block Node): same rule as Code.gs getLive(since).
      const since = url.searchParams.get('since');
      if (since && process.env.NO_LONGPOLL !== '1') { let waited = 0; while ((store.liveGameVersion || 'none') === since && waited < 5000) { await sleep(150); waited += 150; } }
      body = gs.doGet({ parameter: { action: 'getLive' } }).t;
    }
    else body = JSON.stringify(a === 'getLogGameData' ? { players, games: [] } : a === 'getLeagueName' ? { name: 'FreightWise Pickleballers' } : a === 'getTeams' ? { teams: TEAMS } : {});
    await sleep(lat / 2);
    return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
  }
  const b = JSON.parse(req.postData());
  const lat = b.action === 'pushLive' ? jitter(POST_MS) : 300;
  await sleep(lat / 2);
  let body;
  if (b.action === 'pushLive') { posts += 1; body = gs.doPost({ postData: { contents: req.postData() } }).t; }
  else if (b.action === 'logGame') {
    const sc = gs.validateGameInput(b.format, b.sideAPlayers, b.sideBPlayers, b.scoreA, b.scoreB);
    gs.validateRallies(b.rallies, b.format, b.sideAPlayers, b.sideBPlayers, sc);
    body = JSON.stringify({ game: { GameId: 'g96', EloDeltaA: 9, EloDeltaB: -9 }, leaderboard: [] });
  } else body = JSON.stringify({ ok: true });
  await sleep(lat / 2);
  return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
}
// Set teams in the live scorer: team color preselected, team name on the TV.
(async () => {
  const browser = await launch();
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  for (const ctx of [phoneCtx, tvCtx]) await ctx.route('https://mock.backend/**', backend);
  const phone = await phoneCtx.newPage(); const tv = await tvCtx.newPage();
  const errors = []; for (const p of [phone, tv]) p.on('pageerror', (e) => errors.push(e.message));
  await phone.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await phone.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-player-grid .player-chip');
  await phone.waitForTimeout(500);
  await phone.click('#live-tv-setup'); await phone.waitForTimeout(300);
  const shareUrl = await phone.inputValue('#live-share-url');
  await phone.click('.live-share-card [data-close]');
  await tv.goto(shareUrl);
  const out = {};
  await phone.click('.player-chip[data-player="Nate Jordan"]'); await phone.waitForTimeout(200);
  await phone.click('.player-chip[data-player="Jody Jarvis"]'); await phone.waitForTimeout(400);
  out.sheetTitleA = await phone.textContent('#live-color-title');
  out.selectedA = await phone.$eval('#live-color-swatches .selected', (el) => el.dataset.hex || 'custom');
  if (process.env.SHOTS) await phone.screenshot({ path: 'p4-live-sheet.png' });
  await phone.click('#live-color-done'); await phone.waitForTimeout(300);
  await phone.click('.player-chip[data-player="Jamie Cole"]'); await phone.waitForTimeout(200);
  await phone.click('.player-chip[data-player="Max Arden"]'); await phone.waitForTimeout(400);
  out.sheetTitleB = await phone.textContent('#live-color-title');
  out.selectedB = await phone.$eval('#live-color-swatches .selected', (el) => el.dataset.hex || 'custom');
  await phone.click('#live-color-done'); await phone.waitForTimeout(300);
  out.firstServer = await phone.$$eval('#live-first-server button', (els) => els.map((e) => e.textContent.trim()));
  await phone.click('#live-start');
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'live', null, { timeout: 15000 });
  await tv.waitForTimeout(3500);
  out.stored = await phone.evaluate(() => JSON.parse(localStorage.getItem(LIVE_STORAGE_KEY)).setup.teams);
  out.tvTeamA = await tv.$eval('#tv-team-a .tv-team-name', (el) => el.textContent).catch(() => null);
  out.tvTeamB = await tv.$('#tv-team-b .tv-team-name').then((el) => Boolean(el));
  if (process.env.SHOTS) await tv.screenshot({ path: 'p4-tv-live.png' });
  for (let i = 0; i < 30 && !(await phone.isVisible('#live-final')); i += 1) { await phone.waitForTimeout(350); await phone.click('#live-point'); }
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'final', null, { timeout: 20000 });
  await tv.waitForTimeout(6500);
  out.finalTeam = await tv.textContent('#tv-final-team');
  out.finalTeamShown = await tv.isVisible('#tv-final-team');
  out.phoneFinal = await phone.textContent('#live-final-title');
  if (process.env.SHOTS) await tv.screenshot({ path: 'p4-tv-final.png' });
  verify('teams-live', { ...out, errors }, {
    sheetTitleA: 'Pick a color for Dink Dynasty',
    selectedA: 'custom',
    sheetTitleB: 'Pick a color for Jamie & Max',
    selectedB: 'custom',
    firstServer: ['Dink Dynasty', 'Jamie & Max'],
    stored: { A: { id: 't1', name: 'Dink Dynasty' }, B: { id: 't2', name: '' } },
    tvTeamA: 'Dink Dynasty',
    tvTeamB: false, // unnamed team: no team line on the TV
    finalTeam: 'Dink Dynasty',
    finalTeamShown: true,
    phoneFinal: 'Dink Dynasty win',
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
