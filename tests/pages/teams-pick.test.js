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
const TEAMS = [{ TeamId: 't1', Player1: 'Jody Jarvis', Player2: 'Nate Jordan', Name: 'Dink Dynasty', Color: '#4DA8FF' }, { TeamId: 't2', Player1: 'Jamie Cole', Player2: 'Max Arden', Name: '', Color: '#1FC2A7' }, { TeamId: 't3', Player1: 'Nate Jordan', Player2: 'Sam Price', Name: 'Price Squad', Color: '#A57BFF' }];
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
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.route('https://mock.backend/**', backend);
  const phone = await ctx.newPage();
  const errors = []; phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await phone.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-team-picks:not([hidden]) .team-pick');
  const out = {};
  const slots = () => phone.evaluate(() => JSON.parse(JSON.stringify(window.draft ? draft.slots : {})));
  const picks = () => phone.$$eval('.team-pick', (els) => els.map((e) => `${e.textContent.trim()}${e.disabled ? ' [off]' : ''}${e.getAttribute('aria-pressed') === 'true' ? ' [on]' : ''}`));
  out.start = await picks();
  await phone.click('#live-format button[data-format="Singles"]');
  await phone.click('.team-pick[data-team="t1"]'); await phone.waitForTimeout(400);
  out.formatAfter = await phone.$eval('#live-format button.active', (el) => el.dataset.format);
  out.sheetTitle = await phone.textContent('#live-color-title');
  out.sheetColor = await phone.$eval('#live-color-swatches .selected', (el) => el.dataset.hex);
  if (process.env.SHOTS) await phone.screenshot({ path: 'p4-pick-sheet.png' });
  await phone.click('#live-color-done'); await phone.waitForTimeout(300);
  out.slotsA = await phone.$$eval('#live-slots-a .live-slot-name', (els) => els.map((e) => e.textContent));
  out.afterA = await picks();
  await phone.click('.team-pick[data-team="t2"]'); await phone.waitForTimeout(400);
  await phone.click('#live-color-done'); await phone.waitForTimeout(300);
  out.slotsB = await phone.$$eval('#live-slots-b .live-slot-name', (els) => els.map((e) => e.textContent));
  out.startEnabled = !(await phone.$eval('#live-start', (el) => el.disabled));
  if (process.env.SHOTS) await phone.screenshot({ path: 'p4-pick-full.png' });
  await phone.click('.team-pick[data-team="t1"]'); await phone.waitForTimeout(300);
  out.afterRemoveA = await phone.$$eval('#live-slots-a .live-slot-name', (els) => els.length);
  out.picksAfterRemove = await picks();
  // A player picked by hand, then their team: the partner joins that side.
  await phone.click('.player-chip[data-player="Sam Price"]'); await phone.waitForTimeout(200);
  await phone.click('.team-pick[data-team="t3"]'); await phone.waitForTimeout(400);
  out.slotsAfterPartner = await phone.$$eval('#live-slots-a .live-slot-name', (els) => els.map((e) => e.textContent));
  out.sheetForPartner = await phone.isVisible('#live-color-sheet:not([hidden])');
  verify('teams-pick', { ...out, errors }, {
    start: ['JJNJDink Dynasty', 'JCMAJamie & Max', 'NJSPPrice Squad'],
    formatAfter: 'Doubles',
    sheetTitle: 'Pick a color for Dink Dynasty',
    slotsA: ['Jody', 'Nate'],
    afterA: ['JJNJDink DynastyA [on]', 'JCMAJamie & Max', 'NJSPPrice Squad [off]'], // shares Nate: can't be the other side
    slotsB: ['Jamie', 'Max'],
    startEnabled: true,
    afterRemoveA: 0,
    picksAfterRemove: ['JJNJDink Dynasty', 'JCMAJamie & MaxB [on]', 'NJSPPrice Squad'],
    slotsAfterPartner: ['Sam', 'Nate'],
    sheetForPartner: true,
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
