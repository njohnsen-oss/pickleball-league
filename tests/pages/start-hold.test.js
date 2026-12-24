const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const players = [['p8','Nate Jordan',1122],['p11','Sam Price',1120],['p2','Jody Jarvis',1018],['p4','Max Arden',873]].map(([PlayerId, Name, Elo]) => ({ PlayerId, Name, Elo, Archived: false }));
(async () => {
  const b = await launch(); const errors = [];
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route('https://mock.backend/**', async (r) => { const req = r.request(); const a = new URL(req.url()).searchParams.get('action'); if (req.method() === 'POST') { await new Promise((res) => setTimeout(res, 800)); return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); } r.fulfill({ contentType: 'application/json', body: JSON.stringify(a === 'getLogGameData' ? { players, games: [] } : { name: 'FreightWise Pickleballers' }) }); });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://localhost:8765/manifest.json'); // same site, no app code: point it at the fake backend first
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec'); localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'); });
  await p.goto('http://localhost:8765/live-game.html'); await p.waitForSelector('.player-chip');
  for (const n of ['Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden']) { await p.click(`.player-chip[data-player="${n}"]`); await p.waitForTimeout(250); if (await p.isVisible('#live-color-done')) { await p.click('#live-color-done'); await p.waitForTimeout(250); } }
  const t0 = Date.now(); await p.click('#live-start'); await p.waitForTimeout(500);
  const held = await p.evaluate(() => document.getElementById('live-point').classList.contains('on-hold'));
  if (process.env.SHOTS) await p.screenshot({ path: 'hold.png' });
  await p.evaluate(() => document.getElementById('live-point').click()); // should be ignored
  const eventsDuring = await p.evaluate(() => JSON.parse(localStorage.getItem(LIVE_STORAGE_KEY)).events.length);
  await p.waitForFunction(() => !document.getElementById('live-point').classList.contains('on-hold'), null, { timeout: 6000 });
  const releasedAfter = Date.now() - t0;
  await p.click('#live-point'); await p.waitForTimeout(200);
  const eventsAfter = await p.evaluate(() => JSON.parse(localStorage.getItem(LIVE_STORAGE_KEY)).events.length);
  verify('start-hold', { errors, held, eventsDuring, releasedAfter, eventsAfter }, {
    errors: [],
    held: true, // buttons are held right after Start
    eventsDuring: 0, // a tap during the hold is ignored
    releasedAfter: (ms) => ms >= 1000 && ms <= 6000,
    eventsAfter: 1, // and counts once the hold ends
  });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
