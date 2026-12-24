// Scorer phone + TV, sharing one mock backend that runs the REAL Code.gs
// doGet/doPost (pushLive/getLive + passcode check) with simulated Apps Script
// latency. Measures tap -> TV-drawn latency and checks the TV matches.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const fs = require('fs'); const vm = require('vm');
const GET_MS = Number(process.env.GET_MS || 700), POST_MS = Number(process.env.POST_MS || 1100);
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

(async () => {
  const browser = await launch();
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  for (const ctx of [phoneCtx, tvCtx]) await ctx.route('https://mock.backend/**', backend);
  const phone = await phoneCtx.newPage(); const tv = await tvCtx.newPage();
  for (const [n, p] of [['phone', phone], ['tv', tv]]) { p.on('pageerror', (e) => errors.push(n + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); }); }

  await phone.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await phone.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-player-grid .player-chip');
  // TV opens the share link fresh (no localStorage) — exactly what a TV would do.
  await phone.click('#live-tv-setup');
  await phone.waitForTimeout(300);
  const shareUrl = await phone.inputValue('#live-share-url');
  const qrOk = await phone.$eval('#live-share-qr', (el) => el.innerHTML.includes('<svg'));
  if (SHOTS) await phone.screenshot({ path: 'tv-share-sheet.png' });
  await phone.click('.live-share-card [data-close]');
  await tv.goto(shareUrl);
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting');
  if (SHOTS) await tv.screenshot({ path: 'tv-waiting.png' });

  for (const n of ['Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden']) { await phone.click(`.player-chip[data-player="${n}"]`); await phone.waitForTimeout(250); if (await phone.isVisible('#live-color-done')) { await phone.click('#live-color-done'); await phone.waitForTimeout(250); } }
  const t0 = Date.now();
  await phone.click('#live-start');
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'live', null, { timeout: 15000 });
  const startLatency = Date.now() - t0;

  // A realistic game: rallies 1.2–3s apart, plus some quick double-entries.
  const seq = 'FPFFPPFPPFPFPPFFPPPPFPPFPPPFPPPPPPPPPPPPPPPP';
  const taps = []; let shot = 0;
  for (let i = 0; i < seq.length; i += 1) {
    if (await phone.isVisible('#live-final')) break;
    const quick = i % 9 === 4;
    await phone.waitForTimeout(quick ? 420 : 1200 + Math.random() * 1800);
    const before = await phone.evaluate(() => JSON.parse(localStorage.getItem(LIVE_STORAGE_KEY)).events.length);
    const at = Date.now();
    await phone.click(seq[i] === 'P' ? '#live-point' : '#live-fault');
    taps.push({ n: before + 1, at });
    if (SHOTS && shot === 0 && i === 14) { await tv.waitForTimeout(2500); await tv.screenshot({ path: 'tv-live.png' }); shot++; }
    if (SHOTS && await tv.$eval('#tv-gamepoint', (el) => !el.hidden).catch(() => false) && shot === 1) { await tv.waitForTimeout(400); await tv.screenshot({ path: 'tv-gamepoint.png' }); shot++; }
  }
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'final', null, { timeout: 20000 });
  await tv.waitForTimeout(600);
  if (SHOTS) await tv.screenshot({ path: 'tv-final.png' });
  await phone.click('#live-save');
  await tv.waitForFunction(() => /Saved to the league/.test(document.getElementById('tv-final-foot').textContent), null, { timeout: 20000 });

  // Latency: first time the TV drew a state that includes tap n.
  const applied = await tv.evaluate(() => window.liveViewStats.applied);
  const lat = taps.map((t) => {
    const hit = applied.find((a) => { const parts = a.key.split('|'); return Number(parts[1]) >= t.n && a.at >= t.at; });
    return hit ? hit.at - t.at : null;
  }).filter((x) => x !== null).sort((a, b) => a - b);
  const pct = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))];
  const stats = await tv.evaluate(() => window.liveViewStats);
  const tvScore = await tv.textContent('#tv-final-score');
  const phoneScore = await phone.textContent('#live-final-score');
  const portrait = await browser.newContext({ ...devices['iPhone 13'] });
  await portrait.route('https://mock.backend/**', backend);
  const spectator = await portrait.newPage();
  spectator.on('pageerror', (e) => errors.push('spectator: ' + e.message));
  await spectator.goto(shareUrl);
  await spectator.waitForFunction(() => document.getElementById('tv').dataset.screen === 'final');
  if (SHOTS) { await spectator.waitForTimeout(1500); await spectator.screenshot({ path: 'tv-phone-final.png' }); }
  const seen = {
    simulated: { GET_MS, POST_MS }, qrOk, shareUrl: shareUrl.slice(0, 60) + '…',
    startLatencyMs: startLatency, taps: taps.length, measured: lat.length,
    tapToTvMs: { p50: pct(0.5), p90: pct(0.9), max: lat[lat.length - 1], min: lat[0] },
    tvRoundTripMedian: stats.roundTrips.slice().sort((a, b) => a - b)[Math.floor(stats.roundTrips.length / 2)],
    renderMsMax: Math.max(...stats.renderMs), requests: { getLive: gets, pushLive: posts },
    finalMatch: tvScore === phoneScore, tvScore, phoneScore, errors,
  };
  console.log(JSON.stringify(seen.tapToTvMs)); // timing, for the log
  // Simulated Apps Script delays (GET 0.7 s, POST 1.1 s); limits leave room for a slow CI machine.
  verify('tv-sync', seen, {
    qrOk: true,
    startLatencyMs: (ms) => ms < 5000,
    measured: (n, all) => n === all.taps && n > 20, // the TV showed every tap
    tapToTvMs: (t) => t.p90 < 4000,
    renderMsMax: (ms) => ms < 500,
    finalMatch: true,
    tvScore: '11 – 9',
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
