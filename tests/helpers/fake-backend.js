// Runs the real Code.gs in a vm against in-memory sheets. Player names are made up;
// the games and ratings come from a real league snapshot (Nov 22).
const fs = require('fs'); const vm = require('vm');

const PLAYERS = [
  ['PlayerId', 'Name', 'Elo', 'GamesPlayed', 'Wins', 'Losses', 'Archived'],
  ['p1', 'Jamie Cole', 1435, 52, 40, 12, ''], ['p2', 'Jody Jarvis', 1018, 71, 26, 45, ''],
  ['p3', 'Jamie Tate', 919, 42, 19, 23, ''], ['p4', 'Max Arden', 873, 33, 16, 17, ''],
  ['p5', 'Alex Ford', 689, 36, 9, 27, ''], ['p7', 'Tyler Eaton', 827, 7, 1, 6, true],
  ['p8', 'Nate Jordan', 1122, 67, 39, 28, ''], ['p11', 'Sam Price', 1120, 18, 12, 6, false],
  ['p12', 'Logan Jett', 1099, 4, 3, 1, true], ['p13', 'Leah Hale', 1147, 8, 7, 1, false],
  ['p14', 'Jesse Hart', 750, 6, 0, 6, false],
];
const G = (id, d, f, a1, a2, b1, b2, sa, sb, w, dA, dB, dA1, dA2, dB1, dB2) =>
  [id, new Date(d), f, a1, a2, b1, b2, sa, sb, w, dA, dB, dA1, dA2, dB1, dB2];
const GAMES = [
  ['GameId', 'Date', 'Format', 'SideA_Player1', 'SideA_Player2', 'SideB_Player1', 'SideB_Player2', 'ScoreA', 'ScoreB', 'Winner', 'EloDeltaA', 'EloDeltaB', 'EloDeltaA1', 'EloDeltaA2', 'EloDeltaB1', 'EloDeltaB2'],
  G('g83', '2026-10-29T18:15:29', 'Doubles', 'Jamie Cole', 'Nate Jordan', 'Jamie Tate', 'Jody Jarvis', 11, 6, 'A', 4, -2, 5, 3, -4, -1),
  G('g84', '2026-10-29T18:38:24', 'Doubles', 'Jamie Cole', 'Jamie Tate', 'Nate Jordan', 'Jody Jarvis', 9, 11, 'B', -12, 9, -11, -13, 10, 8),
  G('g85', '2026-10-29T18:59:01', 'Singles', 'Jamie Cole', '', 'Nate Jordan', '', 11, 1, 'A', 8, -4, 8, '', -4, ''),
  G('g86', '2026-10-29T19:01:04', 'Doubles', 'Jamie Cole', 'Jamie Tate', 'Nate Jordan', 'Jody Jarvis', 11, 6, 'A', 7, -5, 6, 8, -6, -5),
  G('g87', '2026-11-09T16:00:02', 'Doubles', 'Nate Jordan', 'Sam Price', 'Jody Jarvis', 'Max Arden', 11, 7, 'A', 10, -6, 5, 14, -4, -8),
  G('g88', '2026-11-09T16:00:30', 'Doubles', 'Nate Jordan', 'Jamie Tate', 'Jamie Cole', 'Max Arden', 12, 10, 'A', 13, -15, 10, 16, -14, -16),
  G('g89', '2026-11-09T16:01:04', 'Doubles', 'Sam Price', 'Nate Jordan', 'Jody Jarvis', 'Jamie Cole', 11, 9, 'A', 18, -17, 32, 3, -14, -21),
  G('g90', '2026-11-09T16:01:37', 'Doubles', 'Max Arden', 'Jamie Tate', 'Jody Jarvis', 'Jesse Hart', 11, 2, 'A', 23, -31, 28, 18, -7, -55),
  G('g91', '2026-11-09T16:02:06', 'Doubles', 'Sam Price', 'Nate Jordan', 'Jamie Cole', 'Jamie Tate', 7, 11, 'B', -12, 10, -22, -3, 11, 9),
  G('g92', '2026-11-09T16:03:46', 'Doubles', 'Nate Jordan', 'Jesse Hart', 'Jody Jarvis', 'Max Arden', 6, 11, 'B', -24, 15, -6, -43, 12, 18),
  G('g93', '2026-11-09T16:04:17', 'Doubles', 'Max Arden', 'Jamie Cole', 'Sam Price', 'Jesse Hart', 11, 4, 'A', 7, -15, 6, 8, -11, -19),
  G('g94', '2026-11-09T16:04:43', 'Doubles', 'Nate Jordan', 'Jody Jarvis', 'Jamie Cole', 'Jamie Tate', 11, 6, 'A', 10, -11, 10, 9, -10, -13),
  G('g95', '2026-11-09T16:05:15', 'Doubles', 'Nate Jordan', 'Jamie Tate', 'Jody Jarvis', 'Max Arden', 11, 2, 'A', 9, -9, 8, 10, -6, -13),
];

// FULL_GAMES=1 swaps in all 95 league games (fixtures/games-all.json, rating
// deltas zeroed) so league-wide numbers like the DUPR-style estimate are real.
if (process.env.FULL_GAMES) {
  const all = require('../fixtures/games-all.json');
  GAMES.length = 1;
  all.forEach((g) => GAMES.push([g.GameId, new Date(g.Date), g.Format, g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2, g.ScoreA, g.ScoreB, g.Winner, 0, 0, 0, g.SideA_Player2 ? 0 : '', 0, g.SideB_Player2 ? 0 : '']));
}

function makeSheet(values) {
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues: () => values.slice(r - 1, r - 1 + nr).map((row) => {
      const out = row.slice(c - 1, c - 1 + nc); while (out.length < nc) out.push(''); return out; }),
    setValues: (vals) => vals.forEach((vr, i) => { while (values.length < r + i) values.push([]); vr.forEach((v, j) => { values[r - 1 + i][c - 1 + j] = v; }); }),
    setValue: (v) => { while (values.length < r) values.push([]); values[r - 1][c - 1] = v; },
  });
  return {
    getDataRange: () => ({ getValues: () => values.map((r) => r.slice()) }),
    getLastRow: () => values.length,
    getLastColumn: () => (values[0] ? values[0].length : 0),
    getRange: range,
    appendRow: (row) => { values.push(row.slice()); },
    deleteRows: (start, n) => { values.splice(start - 1, n); },
    getName: () => '',
  };
}

// FAKE_TEAMS=1 starts with two set teams already made (else no Teams tab).
const TEAMS = process.env.FAKE_TEAMS ? [['TeamId', 'Player1', 'Player2', 'Name', 'Color', 'CreatedAt', 'Archived'],
  ['t1', 'Jody Jarvis', 'Nate Jordan', 'Dink Dynasty', '#4DA8FF', new Date('2026-11-23T10:00:00'), false],
  ['t2', 'Jamie Cole', 'Max Arden', '', '#1FC2A7', new Date('2026-11-23T10:01:00'), false]] : null;

const FAKE_PROPS = { LEAGUE_NAME: 'FreightWise Pickleballers', ADMIN_PASSCODE: 'mock-only', SCORER_PASSCODE: 'scorer-only' };

function loadBackend() {
  const sheets = { Players: makeSheet(PLAYERS), Games: makeSheet(GAMES), Rallies: makeSheet([['GameId', 'Seq', 'ElapsedSec', 'ServingSide', 'Server', 'ServerNumber', 'Result', 'ScoreA', 'ScoreB']]) };
  if (TEAMS) sheets.Teams = makeSheet(TEAMS.map((r) => r.slice()));
  const store = {};
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = makeSheet([])) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in FAKE_PROPS ? FAKE_PROPS[k] : null), setProperty: (k, v) => { FAKE_PROPS[k] = String(v); }, deleteProperty: (k) => { delete FAKE_PROPS[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => store[k] || null, put: (k, v) => { store[k] = v; }, putAll: (o) => Object.assign(store, o), remove: (k) => { delete store[k]; }, removeAll: (ks) => (ks || []).forEach((k) => { delete store[k]; }) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getDocumentLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    Utilities: { sleep() {}, getUuid: () => 'uuid-' + Math.random().toString(36).slice(2, 10) },
    Logger: { log() {} },
    console,
  });
  vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), ctx);
  return {
    ctx, store,
    get(params) { return ctx.doGet({ parameter: params }).text; },
    post(raw) { return ctx.doPost({ postData: { contents: raw } }).text; },
    // getLive?since= without the vm's busy-wait: wait here (async) for the live version to move.
    async getLiveAsync(since, maxMs = 3000) {
      const t0 = Date.now();
      while (since && (store.liveGameVersion || 'none') === since && Date.now() - t0 < maxMs) await new Promise((r) => setTimeout(r, 80));
      return ctx.doGet({ parameter: { action: 'getLive' } }).text;
    },
  };
}

// Wires a Playwright context so the app's API calls hit the fake backend.
async function routeFakeBackend(context) {
  const be = loadBackend();
  let gameCounter = 0;
  await context.route('https://mock.backend/**', async (route) => {
    const url = new URL(route.request().url());
    const params = Object.fromEntries(url.searchParams.entries());
    if (route.request().method() !== 'GET') {
      let body = '{"ok":true}';
      try {
        const post = JSON.parse(route.request().postData() || '{}');
        if (post.action === 'logGame') body = JSON.stringify({ game: { GameId: 'g96', EloDeltaA: 9, EloDeltaB: -9 }, leaderboard: [] });
        if (post.action === 'pushLive') body = process.env.PUSH_ERROR ? JSON.stringify({ error: process.env.PUSH_ERROR }) : JSON.stringify({ ok: true, version: String(Date.now()) });
        if (['setDuprAnchor', 'verifyAdmin', 'addTeam', 'updateTeam', 'removeTeam', 'createBracket', 'updateBracket', 'removeBracket'].includes(post.action)) body = be.post(route.request().postData());
        if (post.action === 'logGame') { gameCounter += 1; body = JSON.stringify({ game: { GameId: 'g' + (95 + gameCounter), EloDeltaA: 9, EloDeltaB: -9 }, leaderboard: [] }); }
        if (post.action === 'deleteGame') body = JSON.stringify({ ok: true });
        if (global.__posts) global.__posts.push(post.action);
      } catch (e) { /* plain ok */ }
      return route.fulfill({ contentType: 'application/json', body });
    }
    return route.fulfill({ contentType: 'application/json', body: be.get(params) });
  });
  await context.addInitScript(() => {
    localStorage.setItem('pickleballApiUrl', 'https://mock.backend/exec');
  });
}

module.exports = { loadBackend, routeFakeBackend, FAKE_PROPS };
