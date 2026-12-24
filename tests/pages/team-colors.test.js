// Phase 1 (team colors) end-to-end: picker rules, scorer + TV colors, resume,
// Win by 2, confetti palette, swapped rematch, and old games without colors.
// Mock backend runs the REAL Code.gs pushLive/getLive with short latency.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { report } = require('../helpers/check');
const fs = require('fs'); const vm = require('vm');
const E = require(__dirname + '/../../js/live-score.js');
const SHOTS = process.env.SHOTS === '1';
const store = {};
const gs = vm.createContext({
  CacheService: { getScriptCache: () => ({ get: (k) => (k in store ? store[k] : null), put: (k, v) => { store[k] = v; }, putAll: (o) => Object.assign(store, o), remove: (k) => { delete store[k]; }, removeAll: (ks) => ks.forEach((k) => delete store[k]) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ADMIN_PASSCODE' ? 'mock-only' : k === 'LEAGUE_NAME' ? 'FreightWise Pickleballers' : null) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), gs);
const players = [['p1', 'Jamie Cole', 1435], ['p2', 'Jody Jarvis', 1018], ['p3', 'Jamie Tate', 919], ['p4', 'Max Arden', 873], ['p8', 'Nate Jordan', 1122], ['p11', 'Sam Price', 1120]]
  .map(([PlayerId, Name, Elo]) => ({ PlayerId, Name, Elo, Archived: false }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function backend(route) {
  const req = route.request(); const url = new URL(req.url());
  await sleep(60);
  if (req.method() === 'GET') {
    const a = url.searchParams.get('action');
    const body = a === 'getLive' ? gs.doGet({ parameter: { action: 'getLive' } }).t
      : JSON.stringify(a === 'getLogGameData' ? { players, games: [] } : a === 'getLeagueName' ? { name: 'FreightWise Pickleballers' } : {});
    return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
  }
  const b = JSON.parse(req.postData());
  const body = b.action === 'pushLive' ? gs.doPost({ postData: { contents: req.postData() } }).t
    : b.action === 'logGame' ? JSON.stringify({ game: { GameId: 'g96', EloDeltaA: 9, EloDeltaB: -9 }, leaderboard: [] }) : JSON.stringify({ ok: true });
  return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
}
const cssVar = (page, name) => page.evaluate((n) => getComputedStyle(document.body).getPropertyValue(n).trim(), name);
const check = (results, name, ok, detail) => { results.push({ name, ok: Boolean(ok), detail }); };

(async () => {
  const browser = await launch();
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  for (const ctx of [phoneCtx, tvCtx]) await ctx.route('https://mock.backend/**', backend);
  const phone = await phoneCtx.newPage(); const tv = await tvCtx.newPage();
  const errors = [];
  for (const [n, p] of [['phone', phone], ['tv', tv]]) p.on('pageerror', (e) => errors.push(n + ': ' + e.message));
  const R = [];

  await phone.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await phone.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await phone.goto('http://localhost:8765/live-game.html');
  await phone.waitForSelector('#live-player-grid .player-chip');
  await phone.click('#live-tv-setup'); await phone.waitForTimeout(200);
  const shareUrl = await phone.inputValue('#live-share-url');
  await phone.click('.live-share-card [data-close]');
  await tv.goto(shareUrl);
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'waiting');

  const sheetOpen = () => phone.$eval('#live-color-sheet', (el) => !el.hidden && el.classList.contains('open'));
  const sheetClosed = () => phone.waitForFunction(() => document.getElementById('live-color-sheet').hidden, null, { timeout: 3000 }).then(() => true).catch(() => false);
  check(R, 'defaults lime/cyan', (await cssVar(phone, '--team-a')) === '#C8FF2E' && (await cssVar(phone, '--team-b')) === '#2EE6FF');
  await phone.click('.player-chip[data-player="Nate Jordan"]');
  check(R, 'no sheet after first player', !(await phone.$eval('#live-color-sheet', (el) => !el.hidden)));
  await phone.click('.player-chip[data-player="Sam Price"]'); await phone.waitForTimeout(250);
  check(R, 'sheet opens when Side A is filled', (await sheetOpen()) && (await phone.textContent('#live-color-title')) === 'Pick a color for Nate & Sam', await phone.textContent('#live-color-title'));
  check(R, '9 swatches incl. custom', (await phone.$$('#live-color-swatches .live-swatch')).length === 9);
  check(R, 'Cyan open for A while B is unpicked', !(await phone.$eval('#live-color-swatches [data-hex="#2EE6FF"]', (el) => el.classList.contains('blocked'))));
  await phone.click('#live-color-swatches [data-hex="#2EE6FF"]'); await phone.waitForTimeout(300);
  check(R, 'picking a color keeps the sheet up until Save', await sheetOpen());
  await phone.click('#live-color-done'); await sheetClosed();
  check(R, 'A cyan moves unpicked B off cyan', (await cssVar(phone, '--team-a')) === '#2EE6FF' && (await cssVar(phone, '--team-b')) === '#C8FF2E');
  await phone.click('#live-color-chip-a'); await phone.waitForTimeout(250);
  await phone.click('#live-color-swatches [data-hex="#C8FF2E"]'); await phone.waitForTimeout(300);
  check(R, 'A back to lime allowed (B unpicked), B slides to cyan', (await cssVar(phone, '--team-a')) === '#C8FF2E' && (await cssVar(phone, '--team-b')) === '#2EE6FF');
  await phone.click('#live-color-done'); await sheetClosed();
  await phone.click('#live-color-chip-a'); await phone.waitForTimeout(250);
  if (SHOTS) await phone.screenshot({ path: 'p1-sheet-a.png' });
  await phone.click('#live-color-done');
  check(R, 'Done keeps lime and closes', (await sheetClosed()) && (await cssVar(phone, '--team-a')) === '#C8FF2E');
  await phone.click('.player-chip[data-player="Jody Jarvis"]');
  await phone.click('.player-chip[data-player="Max Arden"]'); await phone.waitForTimeout(250);
  check(R, 'sheet opens when Side B is filled', (await sheetOpen()) && (await phone.textContent('#live-color-title')) === 'Pick a color for Jody & Max');
  check(R, 'only Lime blocked for B while A is Lime', JSON.stringify(await phone.$$eval('#live-color-swatches .live-swatch.blocked', (els) => els.map((el) => el.dataset.hex))) === '["#C8FF2E"]');
  await phone.click('#live-color-swatches [data-hex="#F2C14E"]'); await phone.waitForTimeout(300);
  check(R, 'B gold previews while the sheet is up', (await sheetOpen()) && (await cssVar(phone, '--team-b')) === '#F2C14E');
  await phone.click('#live-color-done');
  check(R, 'Save confirms and closes', (await sheetClosed()) && (await cssVar(phone, '--team-b')) === '#F2C14E');
  await phone.click('#live-color-chip-a'); await phone.waitForTimeout(250);
  check(R, 'card chip reopens Side A', (await sheetOpen()) && (await phone.textContent('#live-color-title')).includes('Nate & Sam'));
  await phone.click('#live-color-swatches [data-hex="#FF3DA5"]'); await phone.click('#live-color-done'); await sheetClosed();
  check(R, 'A magenta, B gold applied', (await cssVar(phone, '--team-a')) === '#FF3DA5' && (await cssVar(phone, '--team-b')) === '#F2C14E');
  check(R, 'ink: white on magenta, jet on gold', (await cssVar(phone, '--team-a-ink')) === '#FFFFFF' && (await cssVar(phone, '--team-b-ink')) === '#0A0A0C');
  check(R, 'chip shows the color name', (await phone.textContent('#live-color-chip-a')).includes('Magenta'));
  await phone.click('#live-color-chip-b'); await phone.waitForTimeout(250);
  await phone.click('#live-color-swatches [data-hex="#FF7A1A"]'); await phone.waitForTimeout(200);
  const previewed = await cssVar(phone, '--team-b');
  await phone.mouse.click(195, 60); // the dimmed area above the sheet
  check(R, 'tap outside cancels the pick', (await sheetClosed()) && previewed === '#FF7A1A' && (await cssVar(phone, '--team-b')) === '#F2C14E', previewed);

  await phone.click('#live-color-chip-b'); await phone.waitForTimeout(250);
  await phone.click('#live-color-swatches [data-hex="#FF3DA5"]'); await phone.waitForTimeout(300);
  const msg1 = await phone.$eval('#live-color-msg', (el) => (el.hidden ? '' : el.textContent));
  check(R, 'same color as A refused, sheet stays open', /other team/.test(msg1) && (await cssVar(phone, '--team-b')) === '#F2C14E' && (await sheetOpen()), msg1);
  const setCustom = (hex) => phone.$eval('#live-color-sheet input[type="color"]', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, hex);
  await setCustom('#fa40a0');
  const msg2 = await phone.$eval('#live-color-msg', (el) => (el.hidden ? '' : el.textContent));
  check(R, 'near-identical custom refused', /other team/.test(msg2) && (await cssVar(phone, '--team-b')) === '#F2C14E', msg2);
  await setCustom('#24345e');
  const msg3 = await phone.$eval('#live-color-msg', (el) => (el.hidden ? '' : el.textContent));
  check(R, 'too-dark custom refused', /dark/.test(msg3), msg3);
  await setCustom('#ccdf45');
  const msg4 = await phone.$eval('#live-color-msg', (el) => (el.hidden ? '' : el.textContent));
  check(R, 'neon-like custom now allowed (court ball has a jet ring)', !msg4 && (await cssVar(phone, '--team-b')) === '#CCDF45', msg4);
  await setCustom('#ff9ec7');
  check(R, 'valid custom accepted + marked Custom', (await cssVar(phone, '--team-b')) === '#FF9EC7'
    && await phone.$eval('#live-color-swatches .live-swatch.custom', (el) => el.classList.contains('selected')));
  if (SHOTS) await phone.screenshot({ path: 'p1-sheet-b.png' });
  await phone.click('#live-color-done'); await sheetClosed();
  check(R, 'preview pill and chip updated', (await phone.textContent('#live-color-chip-b')).includes('Custom'));
  if (SHOTS) { await phone.evaluate(() => window.scrollTo(0, 0)); await phone.screenshot({ path: 'p1-setup.png' }); }

  await phone.click('#live-start');
  await tv.waitForFunction(() => document.getElementById('tv').dataset.screen === 'live', null, { timeout: 15000 });
  check(R, 'TV got the colors', (await cssVar(tv, '--team-a')) === '#FF3DA5' && (await cssVar(tv, '--team-b')) === '#FF9EC7');
  await phone.waitForFunction(() => !document.querySelector('.live-btn.on-hold'), null, { timeout: 8000 });
  for (const t of ['Point', 'Point', 'Fault', 'Point', 'Fault', 'Fault']) { await phone.click(t === 'Point' ? '#live-point' : '#live-fault'); await phone.waitForTimeout(420); }
  const callBefore = await phone.textContent('#live-call');
  await phone.reload(); await phone.waitForTimeout(600);
  const callAfter = await phone.textContent('#live-call');
  check(R, 'reload resumes same call + colors', callBefore === callAfter && callBefore !== '0 – 0 – 2' && (await cssVar(phone, '--team-b')) === '#FF9EC7', `${callBefore} / ${callAfter}`);
  await tv.waitForTimeout(1500);
  check(R, 'TV court player uses team color', (await tv.$eval('.live-player.side-a > circle', (el) => getComputedStyle(el).fill)) === 'rgb(255, 61, 165)');
  if (SHOTS) { await phone.screenshot({ path: 'p1-scoring.png' }); await tv.screenshot({ path: 'p1-tv.png' }); }

  // Win by 2: push a 10-10 game straight to the backend, as the phone would.
  const setup = { format: 'Doubles', sideA: ['Nate Jordan', 'Sam Price'], sideB: ['Jody Jarvis', 'Max Arden'], firstServingSide: 'A', target: 11, startedAt: Date.now(), colors: { A: '#4DA8FF', B: '#FF9A2E' } };
  const events = [];
  for (let i = 0; i < 200; i += 1) {
    const s = E.replayLiveGame(setup, events);
    if (s.scores.A >= 10 && s.scores.B >= 10) break;
    events.push({ result: s.scores[s.servingSide] < 10 ? 'Point' : 'Fault', at: Date.now() });
  }
  const s1010 = E.replayLiveGame(setup, events);
  gs.pushLive({ requestId: 'wb2', setup, events, saved: null });
  await tv.waitForFunction(() => document.getElementById('tv-gamepoint').textContent === 'Win by 2' && !document.getElementById('tv-gamepoint').hidden, null, { timeout: 15000 }).catch(() => {});
  check(R, 'TV shows Win by 2 at 10-10', (await tv.textContent('#tv-gamepoint')) === 'Win by 2' && s1010.scores.A === 10 && s1010.scores.B === 10, JSON.stringify(s1010.scores));
  check(R, 'TV switched to the new game colors', (await cssVar(tv, '--team-a')) === '#4DA8FF');
  if (SHOTS) await tv.screenshot({ path: 'p1-tv-winby2.png' });

  // Old payload with no colors -> defaults.
  const old = { ...setup }; delete old.colors;
  gs.pushLive({ requestId: 'old', setup: old, events: events.slice(0, 6), saved: null });
  await tv.waitForFunction(() => getComputedStyle(document.body).getPropertyValue('--team-a').trim() === '#C8FF2E', null, { timeout: 15000 }).catch(() => {});
  check(R, 'old game without colors shows lime/cyan', (await cssVar(tv, '--team-a')) === '#C8FF2E' && (await cssVar(tv, '--team-b')) === '#2EE6FF');

  // Finish the phone game: confetti palette in the winner's color, Side outs wording, swapped rematch.
  await phone.evaluate(() => { const real = window.fireConfetti; window.__palettes = []; window.fireConfetti = (c, n, p) => { window.__palettes.push(p); return real(c, n, p); }; });
  let guard = 0;
  while (!(await phone.isVisible('#live-final')) && guard++ < 60) { await phone.click('#live-point'); await phone.waitForTimeout(380); }
  await phone.waitForTimeout(300);
  const winnerA = (await phone.textContent('#live-final-title')).startsWith('Nate');
  const palette = await phone.evaluate(() => window.__palettes[0]);
  check(R, 'confetti uses the winner color', palette && palette[0] === (winnerA ? '#FF3DA5' : '#FF9EC7'), JSON.stringify(palette));
  check(R, 'final says Side outs', (await phone.textContent('#live-final')).includes('Side outs'));
  if (SHOTS) await phone.screenshot({ path: 'p1-final.png' });
  await phone.click('#live-save'); await phone.waitForSelector('#live-swap-rematch', { state: 'visible', timeout: 8000 });
  await phone.click('#live-swap-rematch'); await phone.waitForTimeout(300);
  check(R, 'swapped rematch swaps colors, no popup', (await cssVar(phone, '--team-a')) === '#FF9EC7' && (await cssVar(phone, '--team-b')) === '#FF3DA5'
    && await phone.$eval('#live-color-sheet', (el) => el.hidden));

  report('team-colors', R, errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
