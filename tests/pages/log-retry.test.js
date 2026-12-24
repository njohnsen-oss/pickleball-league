// Phase 28: Log Game on a weak connection. When the answer to a save gets
// lost, saving again sends the same id, so the league keeps one game. A list
// that can't refresh afterwards doesn't turn a finished save into an error,
// and a page that can't load its players says so.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  const saves = [];
  let loseAnswer = false; let listsDown = false;
  await ctx.route('https://mock.backend/**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return listsDown && /getLogGameData/.test(req.url()) ? route.abort() : route.fallback();
    const post = JSON.parse(req.postData() || '{}');
    if (post.action === 'logGame') {
      saves.push(post);
      if (loseAnswer) return route.abort();
    }
    return route.fallback();
  });
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const status = async () => (await p.textContent('#status')).trim();
  const settled = () => p.waitForFunction(() => !document.getElementById('submit-btn').disabled && !/Saving/.test(document.getElementById('status').textContent));
  const save = async () => { await p.click('#submit-btn'); await settled(); };
  const out = {};

  await p.goto('http://localhost:8765/log-game.html');
  await p.waitForSelector('#player-grid .player-chip');
  for (const n of ['Nate Jordan', 'Sam Price']) await p.click(`#player-grid .player-chip[data-player="${n}"]`);
  await p.fill('#scoreA', '11'); await p.fill('#scoreB', '7');
  loseAnswer = true;
  await save();
  out.lost = await status();
  loseAnswer = false;
  await save();
  out.saved = await status();
  out.sameId = saves.length === 2 && saves[0].requestId === saves[1].requestId;

  // The same people and score again is a new game.
  await p.click('#rematch-btn');
  await p.waitForTimeout(200);
  if (!(await p.locator('#slot-names-a').textContent()).includes('Nate')) for (const n of ['Nate Jordan', 'Sam Price']) await p.click(`#player-grid .player-chip[data-player="${n}"]`);
  await p.fill('#scoreA', '11'); await p.fill('#scoreB', '7');
  listsDown = true;
  await save();
  out.newId = saves.length === 3 && saves[2].requestId !== saves[1].requestId;
  await p.waitForTimeout(600);
  out.savedThoughListsFailed = await status();
  await p.click('#undo-game-btn');
  await p.waitForFunction(() => /undone|Error/.test(document.getElementById('status').textContent));
  await p.waitForTimeout(600); // long enough for the failed refresh to have its say
  out.undoneThoughListsFailed = await status();

  // Nothing kept from an earlier visit, and no connection to the league.
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('pickleballCache:')).forEach((k) => localStorage.removeItem(k)));
  await p.goto('http://localhost:8765/log-game.html');
  await p.waitForTimeout(1200);
  out.cantLoad = await status();
  out.boxesHaveNames = await p.evaluate(() => ['scoreA', 'scoreB'].every((id) => document.getElementById(id).labels.length === 1));
  await browser.close();
  verify('log-retry', { ...out, errors }, {
    lost: /Error: Could not reach/, saved: /^Saved!/, sameId: true, newId: true,
    savedThoughListsFailed: /^Saved!/, undoneThoughListsFailed: /undone/,
    cantLoad: /Could not load players/, boxesHaveNames: true, errors: [],
  });
})().catch((e) => { console.error(e); process.exit(1); });
