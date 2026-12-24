// Scorer phone + TV, sharing one mock backend that runs the REAL Code.gs
// doGet/doPost (pushLive/getLive + passcode check) with simulated Apps Script
// latency. Measures tap -> TV-drawn latency and checks the TV matches.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const fs = require('fs'); const vm = require('vm');
const GET_MS = Number(process.env.GET_MS || 300), POST_MS = Number(process.env.POST_MS || 300);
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
    else body = JSON.stringify(a === 'getLogGameData' ? { players, games: [] } : a === 'getLeagueName' ? { name: 'FreightWise Pickleballers' } : {});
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

// After a saved game the TV holds the winner screen ~30 s, then goes back to standby.
(async () => {
  const browser = await launch();
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  for (const ctx of [phoneCtx, tvCtx]) await ctx.route('https://mock.backend/**', backend);
  const phone = await phoneCtx.newPage(); const tv = await tvCtx.newPage();
  for (const [n, p] of [['phone', phone], ['tv', tv]]) p.on('pageerror', (e) => errors.push(n + ': ' + e.message));
  await phone.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await phone.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-player-grid .player-chip');
  await phone.click('#live-tv-setup'); await phone.waitForTimeout(300);
  const shareUrl = await phone.inputValue('#live-share-url');
  await phone.click('.live-share-card [data-close]');
  await tv.goto(shareUrl);
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting');
  for (const n of ['Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden']) { await phone.click(`.player-chip[data-player="${n}"]`); await phone.waitForTimeout(250); if (await phone.isVisible('#live-color-done')) { await phone.click('#live-color-done'); await phone.waitForTimeout(250); } }
  await phone.click('#live-start');
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'live', null, { timeout: 15000 });
  for (let i = 0; i < 30 && !(await phone.isVisible('#live-final')); i += 1) { await phone.waitForTimeout(450); await phone.click('#live-point'); }
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'final', null, { timeout: 20000 });
  const shots = [];
  if (process.env.SHOTS) { const t0 = Date.now(); for (const at of [1200, 2600, 3500, 4700, 6500]) { await tv.waitForTimeout(Math.max(0, at - (Date.now() - t0))); const f = `neon-${at}.png`; await tv.screenshot({ path: f }); shots.push(f); } }
  await phone.waitForTimeout(3000);
  const unsavedStillFinal = await tv.evaluate(() => document.getElementById('tv').dataset.screen);
  await phone.click('#live-save');
  await tv.waitForFunction(() => /Saved to the league/.test(document.getElementById('tv-final-foot').textContent), null, { timeout: 20000 });
  const savedAt = Date.now();
  await tv.waitForTimeout(9000);
  const at20 = await tv.evaluate(() => document.getElementById('tv').dataset.screen);
  const savedFoot = await tv.textContent('#tv-final-foot');
  const avs = await tv.$$eval('.tv-fav b', (els) => els.map((e) => e.textContent));
  const playing = await tv.$eval('#tv-final', (el) => el.classList.contains('play'));
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting', null, { timeout: 20000 });
  const backAfterS = Math.round((Date.now() - savedAt) / 1000);
  const sub = await tv.textContent('#tv-waiting-sub');
  // Rematch after the TV is back in standby: a new game takes over as usual.
  await phone.click('#live-rematch'); await phone.waitForTimeout(400);
  if (await phone.isVisible('#live-color-done')) await phone.click('#live-color-done');
  await phone.click('#live-start');
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'live', null, { timeout: 15000 });
  // Discarding an unfinished game clears the TV right away (unchanged).
  phone.on('dialog', (d) => d.accept());
  await phone.click('#live-point'); await phone.waitForTimeout(600);
  await phone.click('#live-discard');
  const t1 = Date.now();
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting', null, { timeout: 15000 });
  verify('standby', { unsavedStillFinal, at9s: at20, savedFoot, avs, playing, backAfterS, sub, discardClearMs: Date.now() - t1, errors }, {
    unsavedStillFinal: 'final', // an unsaved final stays up
    at9s: 'final', // still up 9 s after saving
    savedFoot: /^Saved to the league as g\d+ ✓$/,
    avs: ['Nate', 'Sam'],
    playing: true,
    backAfterS: (s) => s >= 12 && s <= 22, // then back to standby on its own (~15 s)
    sub: 'Last game: Nate & Sam beat Jody & Max 11–0. This screen switches on by itself when the next game starts.',
    discardClearMs: (ms) => ms < 5000, // discarding clears the TV right away
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
