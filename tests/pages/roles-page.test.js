// Scorekeeper vs admin in the app: what each sees and can do.
const { devices } = require('playwright');
const { launch } = require('../helpers/browser');
const { verify } = require('../helpers/check');
const { routeFakeBackend } = require('../helpers/fake-backend');
(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await routeFakeBackend(ctx);
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const out = {};
  const tabs = () => p.$$eval('nav.tab-bar a', (els) => els.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
  // Locked
  await p.goto('http://localhost:8765/brackets.html');
  await p.waitForSelector('#bk-list-view:not([hidden])');
  out.lockedTabs = (await tabs()).join(' | ');
  out.mmLinkForAll = await p.isVisible('#bk-list-view .live-mm-link');
  // Unlock as scorekeeper through the header button.
  await p.click('#admin-mode-toggle');
  await p.fill('#passcode-modal-input', 'scorer-only');
  await p.click('#passcode-modal-ok');
  await p.waitForFunction(() => document.body.classList.contains('staff-unlocked'));
  out.pill = await p.textContent('#admin-mode-toggle');
  out.scorerTabs = (await tabs()).join(' | ');
  out.scorerNewBracket = await p.isVisible('#bk-new');
  out.settingsLink = await p.isVisible('#settings-btn');
  // Admin makes a bracket (as if on another phone), the scorekeeper plays it.
  await p.evaluate(async () => {
    const b = createSingleElimination({ name: 'Scorer Cup', bestOf: 1 }, [{ players: ['Nate Jordan', 'Jody Jarvis'] }, { players: ['Jamie Cole', 'Max Arden'] }]);
    await apiPost('createBracket', { passcode: 'mock-only', bracket: b });
  });
  await p.goto('http://localhost:8765/brackets.html?id=b1');
  await p.waitForSelector('#bk-next .bk-match');
  await p.click('#bk-next .bk-match'); await p.waitForSelector('#bk-sheet.open');
  out.scorerCanPlay = await p.isVisible('#bk-live-btn') && await p.isVisible('#bk-enter-save');
  await p.fill('#bk-enter-a', '11'); await p.fill('#bk-enter-b', '6'); await p.click('#bk-enter-save');
  await p.waitForFunction(() => document.getElementById('bk-sheet').hidden);
  out.champ = (await p.textContent('#bk-champ')).replace(/\s+/g, ' ').trim();
  await p.click('#bk-board .bk-match'); await p.waitForSelector('#bk-sheet.open');
  out.scorerUndoVisible = await p.isVisible('#bk-undo');
  out.scorerRemoveVisible = await p.isVisible('#bk-remove');
  // A scorekeeper trying an admin action directly is refused but stays signed in.
  const refused = await p.evaluate(async () => { try { await apiPost('addTeam', { passcode: 'scorer-only', player1: 'Nate Jordan', player2: 'Sam Price' }); return 'allowed'; } catch (e) { return e.message; } });
  out.refused = refused;
  // Live and Log Game open for the scorekeeper; Teams suggestions and History edits stay hidden.
  await p.goto('http://localhost:8765/live-game.html');
  await p.waitForSelector('#live-player-grid .player-chip');
  out.liveOpen = await p.isVisible('#live-setup');
  await p.goto('http://localhost:8765/log-game.html');
  await p.waitForSelector('#player-grid .player-chip');
  out.logOpen = await p.isVisible('#log-game-form');
  await p.goto('http://localhost:8765/teams.html');
  await p.waitForSelector('#teams-views:not([hidden])');
  out.teamsSuggestHidden = !(await p.isVisible('#suggest-section'));
  await p.goto('http://localhost:8765/history.html');
  await p.waitForTimeout(1500);
  out.historyEditHidden = await p.$$eval('.card-actions', (els) => els.every((e) => !e.offsetParent));
  // Lock, then unlock as admin: everything back.
  await p.click('#admin-mode-toggle');
  out.afterLock = await p.evaluate(() => [document.body.className, localStorage.getItem('pickleballAdminRole:https://mock.backend/exec')]);
  await p.click('#admin-mode-toggle');
  await p.fill('#passcode-modal-input', 'mock-only'); await p.click('#passcode-modal-ok');
  await p.waitForFunction(() => document.body.classList.contains('admin-unlocked'));
  out.adminPill = await p.textContent('#admin-mode-toggle');
  // An old browser unlocked before roles (passcode, no role) counts as admin.
  await p.evaluate(() => { localStorage.removeItem('pickleballAdminRole:https://mock.backend/exec'); });
  await p.goto('http://localhost:8765/teams.html'); await p.waitForSelector('#teams-views:not([hidden])');
  out.oldBrowserAdmin = await p.isVisible('#suggest-section');
  verify('roles-page', { ...out, errors }, {
    lockedTabs: 'Leaderboard | Brackets | History | Players',
    mmLinkForAll: true,
    pill: '🔓Scorer',
    scorerTabs: 'Leaderboard | Log Game | Live | Brackets | History | Players',
    scorerNewBracket: false,
    settingsLink: false,
    scorerCanPlay: true,
    champ: 'ChampionNate & JodyNate Jordan & Jody Jarvis',
    scorerUndoVisible: false,
    scorerRemoveVisible: false,
    refused: 'Only the league admin can do that.',
    liveOpen: true,
    logOpen: true,
    teamsSuggestHidden: true,
    historyEditHidden: true,
    afterLock: ['', null],
    adminPill: '🔓Admin',
    oldBrowserAdmin: true,
    errors: [],
  });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
