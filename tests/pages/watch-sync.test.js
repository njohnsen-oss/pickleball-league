// Phase 7: phone scorer + TV + a "watch" (liveTap/liveSave/liveRematch straight to the backend), all on the real Code.gs.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { loadBackend } = require('../helpers/fake-backend');
const LIVE = 'https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league'; // the built-in live backend (js/config.js)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const be = loadBackend();
  const P = 'mock-only';
  const watch = (o) => JSON.parse(be.post(JSON.stringify({ passcode: 'scorer-only', ...o })));
  const handler = async (route) => {
    const req = route.request();
    await sleep(120); // Apps Script-ish latency
    if (req.method() === 'GET') {
      const q = Object.fromEntries(new URL(req.url()).searchParams.entries());
      const body = q.action === 'getLive' ? await be.getLiveAsync(q.since) : be.get(q);
      return route.fulfill({ contentType: 'application/json', body });
    }
    return route.fulfill({ contentType: 'application/json', body: be.post(req.postData()) });
  };
  const browser = await launch();
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  for (const c of [phoneCtx, tvCtx]) await c.route(LIVE + '**', handler);
  await phoneCtx.addInitScript(() => { if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i', 1); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); } });
  const phone = await phoneCtx.newPage(); const tv = await tvCtx.newPage();
  const errors = []; for (const p of [phone, tv]) p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-player-grid .player-chip');
  for (const n of ['Nate Jordan', 'Jody Jarvis']) await phone.click(`.player-chip[data-player="${n}"]`);
  await phone.waitForTimeout(300); if (await phone.isVisible('#live-color-done')) await phone.click('#live-color-done');
  for (const n of ['Jamie Cole', 'Max Arden']) await phone.click(`.player-chip[data-player="${n}"]`);
  await phone.waitForTimeout(300); if (await phone.isVisible('#live-color-done')) await phone.click('#live-color-done');
  await phone.click('#live-start');
  await tv.goto('http://localhost:8765/live-view.html');
  await phone.waitForFunction(() => !document.querySelector('.live-btn.on-hold'), null, { timeout: 8000 });
  await phone.waitForTimeout(1500);

  // a) watch taps show up on the phone and the TV
  const t0 = Date.now();
  out.w1 = watch({ action: 'liveTap', tap: 'Point' }).text;
  await phone.waitForFunction(() => document.getElementById('live-call').textContent === '1 – 0 – 2', null, { timeout: 8000 });
  out.phoneLagMs = Date.now() - t0;
  out.toast = await phone.textContent('#live-toast');
  watch({ action: 'liveTap', tap: 'Point' }); watch({ action: 'liveTap', tap: 'Point' });
  await phone.waitForFunction(() => document.getElementById('live-call').textContent === '3 – 0 – 2', null, { timeout: 8000 });
  await tv.waitForFunction(() => /3/.test(document.querySelector('#tv-team-a .tv-score')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  out.tvScoreA = (await tv.textContent('#tv-team-a .tv-score').catch(() => '')).trim();

  // b) phone and watch tap at the same moment: both count
  await phone.click('#live-point');
  out.w2 = watch({ action: 'liveTap', tap: 'Point' }).call;
  await sleep(3500);
  out.afterBoth = await phone.textContent('#live-call');
  out.serverEvents = JSON.parse(be.get({ action: 'getLive' })).live.events.length;
  out.phoneEvents = await phone.evaluate(() => JSON.parse(localStorage.getItem(LIVE_STORAGE_KEY)).events.length);

  // c) phone undo reaches the backend
  await phone.click('#live-undo'); await sleep(2500);
  out.afterUndo = [await phone.textContent('#live-call'), JSON.parse(be.get({ action: 'getLive' })).live.events.length];

  // d) reload mid-game while the watch keeps scoring
  watch({ action: 'liveTap', tap: 'Fault' });
  await phone.reload(); await phone.waitForTimeout(2500);
  out.afterReload = await phone.textContent('#live-call');

  // e) finish from the watch, save from the watch
  let r; let g = 0; do { r = watch({ action: 'liveTap', tap: 'Point' }); if (!r.over && g % 4 === 3) r = watch({ action: 'liveTap', tap: 'Fault' }); } while (!r.over && g++ < 100);
  out.overText = r.text;
  await phone.waitForSelector('#live-final', { state: 'visible', timeout: 8000 });
  const saved = watch({ action: 'liveSave' });
  out.saveText = saved.text;
  await phone.waitForFunction(() => /from the watch/.test(document.getElementById('live-save-status').textContent), null, { timeout: 8000 });
  out.phoneSaved = (await phone.textContent('#live-save-status')).slice(0, 80);
  out.saveBtnHidden = !(await phone.isVisible('#live-save'));
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'final', null, { timeout: 10000 }).catch(() => {});
  out.tvScreen = await tv.evaluate(() => document.getElementById('tv').dataset.screen);

  // f) rematch from the watch: the phone follows into the new game
  out.rematch = watch({ action: 'liveRematch' }).text;
  await phone.waitForSelector('#live-scoring', { state: 'visible', timeout: 8000 });
  out.rematchCall = await phone.textContent('#live-call');
  out.rematchSideA = await phone.textContent('#live-team-a .live-tile-names');
  await phone.waitForTimeout(1500);
  await phone.click('#live-point'); await sleep(2500);
  out.rematchServer = JSON.parse(be.get({ action: 'getLive' })).live.events.length;
  out.errors = errors;
  verify('watch-sync', out, {
    w1: 'Point · 1-0-2\nNate serves',
    phoneLagMs: (ms) => ms < 4000,
    toast: '⌚ Point · 1-0-2',
    tvScoreA: '3',
    w2: '4-0-2',
    afterBoth: '5 – 0 – 2', // phone and watch tapped together: both count
    serverEvents: 5,
    phoneEvents: 5,
    afterUndo: ['4 – 0 – 2', 4],
    afterReload: '0 – 4 – 1',
    overText: 'Game over · Nate & Jody win 11-8\nRun Save to put it in the league.',
    saveText: 'Saved · Nate & Jody win 11-8',
    phoneSaved: /^Saved as g\d+ from the watch\./,
    saveBtnHidden: true,
    tvScreen: 'final',
    rematch: 'Rematch · Jamie & Max vs Nate & Jody\nJamie serves first · 0-0-2',
    rematchCall: '0 – 0 – 2',
    rematchSideA: 'Jamie & Max',
    rematchServer: 1,
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
