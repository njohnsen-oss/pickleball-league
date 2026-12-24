// Phase 5 end to end: make a single-elimination bracket, enter a score, live
// score a game into it, best-of-3 final with undo, champion; round robin with
// ratings off; the TV's standby board.
process.env.FAKE_TEAMS = '1'; // read by the fake backend when it loads
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  global.__posts = [];
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  await ctx.addInitScript(() => localStorage.setItem('pickleballAdminPasscode:https://mock.backend/exec', 'mock-only'));
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const out = {};
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: `p5-${n}.png`, fullPage: true }); };

  await p.goto('http://localhost:8765/brackets.html');
  await p.waitForSelector('#bk-list-view:not([hidden])');
  out.emptyList = (await p.textContent('#bk-list')).includes('No brackets yet');
  await p.click('#bk-new');
  await p.waitForSelector('#bk-create-view:not([hidden]) .player-chip');
  await p.waitForSelector('#bk-team-row .team-pick');
  await p.fill('#bk-name', 'Fall Cup');
  await p.click('#bk-final');
  await p.click('.team-pick[data-team="t1"]');
  await p.click('.team-pick[data-team="t2"]');
  for (const n of ['Sam Price', 'Jamie Tate', 'Alex Ford', 'Leah Hale']) await p.click(`#bk-player-grid .player-chip[data-player="${n}"]`);
  out.entrants = await p.$$eval('#bk-entrants .bk-ent-name b', (els) => els.map((e) => e.textContent));
  out.blockedTeam = await p.$$eval('#bk-team-row .team-pick', (els) => els.map((e) => e.getAttribute('aria-pressed')));
  await shot('create');
  await p.click('#bk-create');
  await p.waitForSelector('#bk-view:not([hidden]) .bk-match');
  out.url = new URL(p.url()).search;
  out.meta = await p.textContent('#bk-meta');
  out.upNext = await p.$$eval('#bk-next .bk-match', (els) => els.map((e) => [...e.querySelectorAll('.bk-mname')].map((x) => x.textContent).join(' vs ')));
  await shot('board');

  // Semi 1: enter a final score.
  await p.click('#bk-next .bk-match >> nth=0');
  await p.waitForSelector('#bk-sheet.open');
  await p.fill('#bk-enter-a', '11'); await p.fill('#bk-enter-b', '10');
  await p.click('#bk-enter-save');
  out.badScore = await p.textContent('#bk-sheet-status');
  await p.fill('#bk-enter-b', '7');
  await p.click('#bk-enter-save');
  await p.waitForFunction(() => document.getElementById('bk-sheet').hidden);
  out.afterSemi1 = await p.$$eval('#bk-next .bk-match', (els) => els.length);

  // Semi 2: live score it.
  await p.click('#bk-next .bk-match >> nth=0');
  await p.waitForSelector('#bk-sheet.open');
  const liveHref = await p.getAttribute('#bk-live-btn', 'href');
  await p.click('#bk-live-btn');
  await p.waitForSelector('#live-bk-banner:not([hidden]) b', { timeout: 15000 });
  out.banner = await p.textContent('#live-bk-banner');
  for (let i = 0; i < 2; i += 1) { if (await p.isVisible('#live-color-done')) { await p.click('#live-color-done'); await p.waitForTimeout(350); } }
  await p.click('#live-start');
  await p.waitForSelector('#live-scoring', { state: 'visible' });
  await p.waitForTimeout(1600);
  for (let i = 0; i < 70 && !(await p.isVisible('#live-final')); i += 1) { await p.waitForTimeout(150); await p.click('#live-point').catch(() => {}); }
  await p.click('#live-save');
  await p.waitForSelector('#live-back-bk:not([hidden])', { timeout: 15000 });
  out.liveSaved = await p.textContent('#live-save-status');
  await shot('live-saved');
  await p.click('#live-back-bk a');
  await p.waitForSelector('#bk-view:not([hidden]) .bk-match');
  out.finalReady = await p.$$eval('#bk-next .bk-match', (els) => els.map((e) => [...e.querySelectorAll('.bk-mname')].map((x) => x.textContent).join(' vs ')));

  // Final, best of 3: a game, undo it, then two games.
  const enter = async (a, b) => { await p.click('#bk-next .bk-match >> nth=0'); await p.waitForSelector('#bk-sheet.open'); await p.fill('#bk-enter-a', String(a)); await p.fill('#bk-enter-b', String(b)); await p.click('#bk-enter-save'); await p.waitForFunction(() => document.getElementById('bk-sheet').hidden); };
  await enter(11, 5);
  await p.click('#bk-next .bk-match >> nth=0'); await p.waitForSelector('#bk-sheet.open');
  out.finalSub = await p.textContent('#bk-sheet-sub');
  await p.click('#bk-undo');
  await p.waitForFunction(() => /undone/.test(document.getElementById('bk-sheet-status').textContent));
  out.afterUndo = await p.textContent('#bk-sheet-sub');
  await p.click('#bk-sheet [data-close]', { position: { x: 20, y: 20 } }); await p.waitForTimeout(300);
  await enter(11, 5); await enter(12, 10);
  out.champ = await p.textContent('#bk-champ');
  await shot('champ');

  // Round robin, ratings off: no league saves.
  await p.goto('http://localhost:8765/brackets.html?new=1');
  await p.waitForSelector('#bk-team-row .team-pick');
  await p.fill('#bk-name', 'Fun RR');
  await p.click('#bk-format button[data-value="roundrobin"]');
  await p.click('#bk-counts');
  await p.click('.team-pick[data-team="t1"]'); await p.click('.team-pick[data-team="t2"]');
  await p.click('#bk-player-grid .player-chip[data-player="Sam Price"]'); await p.click('#bk-player-grid .player-chip[data-player="Jesse Hart"]');
  const logsBefore = global.__posts.filter((a) => a === 'logGame').length;
  await p.click('#bk-create');
  await p.waitForSelector('#bk-view:not([hidden]) .bk-table');
  for (const [a, b] of [[11, 3], [11, 9], [6, 11]]) await enter(a, b);
  out.rrMeta = await p.textContent('#bk-meta');
  out.rrStandings = await p.$$eval('.bk-table tbody tr', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  out.rrChamp = await p.textContent('#bk-champ');
  out.rrLeagueSaves = global.__posts.filter((a) => a === 'logGame').length - logsBefore;
  await shot('rr');

  // List shows both, TV standby shows the newest.
  await p.goto('http://localhost:8765/brackets.html');
  await p.waitForSelector('.bk-card');
  out.list = await p.$$eval('.bk-card b', (els) => els.map((e) => e.textContent));
  // An 8-team bracket mid-way, made directly (the fake roster is too small), for the TV.
  await p.evaluate(async () => {
    const names = ['Kitchen Kings', 'Dink Dynasty', 'Net Ninjas', 'Lob City', 'Third Shot', 'Erne Express', 'Spin Doctors', 'Volley Llamas'];
    const colors = ['#4DA8FF', '#1FC2A7', '#A57BFF', '#FF9A2E', '#FF4FA3', '#F25C43', '#AEB9CC', '#F6F1E7'];
    const b = createSingleElimination({ name: 'Winter Cup', bestOf: 1, finalBestOf: 3 }, names.map((n, i) => ({ players: ['X' + i, 'Y' + i], name: n, color: colors[i] })));
    upNext(b).slice(0, 3).forEach((m, i) => applyBracketGame(b, m.id, { a: 11, b: 4 + i }));
    await apiPost('createBracket', { passcode: 'mock-only', bracket: b });
  });
  const tv = await ctx.newPage(); tv.on('pageerror', (e) => errors.push('tv: ' + e.message));
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.goto('http://localhost:8765/live-view.html');
  await tv.waitForSelector('#tv-bk:not([hidden]) .tv-bk-m', { timeout: 15000 });
  out.tvHead = await tv.textContent('.tv-bk-head');
  if (process.env.SHOTS) await tv.screenshot({ path: 'p5-tv.png' });
  verify('brackets-page', { ...out, errors }, {
    emptyList: true,
    entrants: ['Dink Dynasty', 'Jamie C. & Max', 'Sam & Jamie T.', 'Alex & Leah'],
    blockedTeam: ['true', 'true'],
    url: /^\?id=b1(&|$)/,
    meta: 'Single elimination · 4 teams · Games to 11 · final best of 3 · Counts toward ratings',
    upNext: ['Dink Dynasty vs Alex & Leah', 'Jamie C. & Max vs Sam & Jamie T.'],
    badScore: 'That isn’t a finished game to 11 (win by 2)',
    afterSemi1: 1,
    banner: /^Fall Cup · Semifinals/,
    liveSaved: /^Saved as g\d+\..*Bracket updated\.$/,
    finalReady: ['Dink Dynasty vs Jamie C. & Max'],
    finalSub: 'Best of 3 · 1–0 in games',
    afterUndo: 'Best of 3 · 0–0 in games',
    champ: 'ChampionDink DynastyJody Jarvis & Nate Jordan',
    rrMeta: 'Round robin · 3 teams · Games to 11 · Ratings off',
    rrStandings: ['1Dink Dynasty2-0+7', '2Jamie C. & Max1-1+3', '3Sam & Jesse0-2−10'],
    rrChamp: 'ChampionDink DynastyJody Jarvis & Nate Jordan',
    rrLeagueSaves: 0,
    list: ['Fun RR', 'Fall Cup'],
    tvHead: 'Winter CupUp next: Net Ninjas vs Erne Express',
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
