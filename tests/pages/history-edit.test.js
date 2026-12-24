// Phase 28: editing a game keeps its day and time. An evening game in
// Nashville is already the next day in UTC; the date box used to show that
// day, and saving (even just a score) moved the game and lost its time.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');

const PLAYED = '2026-12-22T01:15:00.000Z'; // Monday, Dec 21, 7:15 PM in Nashville

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-US', timezoneId: 'America/Chicago' });
  await routeFakeBackend(ctx);
  const edits = [];
  await ctx.route('https://mock.backend/**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const post = JSON.parse(req.postData() || '{}');
      if (post.action === 'editGame') edits.push(post);
      return route.fallback();
    }
    if (!/getLogGameData/.test(req.url())) return route.fallback();
    const players = ['Nate Jordan', 'Sam Price'].map((Name, i) => ({ PlayerId: 'p' + i, Name, Elo: 1000, Archived: false }));
    const games = [{ GameId: 'g1', Date: PLAYED, Format: 'Singles', SideA_Player1: 'Nate Jordan', SideA_Player2: '', SideB_Player1: 'Sam Price', SideB_Player2: '', ScoreA: 11, ScoreB: 7, Winner: 'A', EloDeltaA: 5, EloDeltaB: -5, RallyCount: 1, DurationSec: 60 }];
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ players, games }) });
  });
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const out = {};
  const edit = async (change) => {
    await p.click('button[data-action="edit"]');
    await p.waitForSelector('.edit-card');
    out.box = await p.inputValue('.edit-date');
    await change();
    await p.click('.edit-card [data-action="save"]');
    await p.waitForSelector('.edit-card', { state: 'detached' });
  };
  await p.goto('http://localhost:8765/history.html');
  await p.waitForSelector('.game-card');
  out.card = (await p.textContent('.game-meta .meta-left span')).trim();
  out.oneRally = (await p.textContent('.rally-log-toggle')).trim();
  await edit(() => p.fill('.edit-scoreB', '8'));
  out.onlyTheScore = [edits[0].date, edits[0].scoreB];
  await edit(() => p.fill('.edit-date', '2026-12-19'));
  out.anotherDay = edits[1].date;
  await browser.close();
  verify('history-edit', { ...out, errors }, {
    card: '12/21/2026', box: '2026-12-21', oneRally: /1 rally\b/,
    onlyTheScore: [PLAYED, '8'], // the moment it was played, untouched
    anotherDay: '2026-12-20T01:15:00.000Z', // Dec 19, still 7:15 PM
    errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
