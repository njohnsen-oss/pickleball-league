// Phase 4 backend: set teams (Teams tab created on first add; add/update/remove; validation).
const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const props = { ADMIN_PASSCODE: 'mock-only' };
function mockSheet(rows) {
  const s = {
    rows,
    getDataRange: () => ({ getValues: () => s.rows.map((r) => r.slice()) }),
    getLastRow: () => s.rows.length,
    getLastColumn: () => (s.rows[0] ? s.rows[0].length : 0),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => ((s.rows[r - 1 + i] || [])[c - 1 + j] ?? ''))),
      setValues: (vals) => vals.forEach((vr, i) => { while (s.rows.length < r + i) s.rows.push([]); vr.forEach((v, j) => { s.rows[r - 1 + i][c - 1 + j] = v; }); }),
      setValue: (v) => { while (s.rows.length < r) s.rows.push([]); s.rows[r - 1][c - 1] = v; },
    }),
  };
  return s;
}
const tabs = {
  Players: mockSheet([['PlayerId', 'Name', 'Elo', 'GamesPlayed', 'Wins', 'Losses', 'Archived'], ['p2', 'Jody Jarvis', 1018, 50, 30, 20, false], ['p8', 'Nate Jordan', 1122, 67, 39, 28, false], ['p11', 'Sam Price', 1120, 20, 12, 8, false], ['p20', 'Old Timer', 900, 3, 1, 2, true]]),
};
const ss = { getSheetByName: (n) => tabs[n] || null, insertSheet: (n) => (tabs[n] = mockSheet([])) };
const ctx = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
  SpreadsheetApp: { getActiveSpreadsheet: () => ss },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {}, putAll() {}, removeAll() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), ctx);
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).t);
const get = (action) => JSON.parse(ctx.doGet({ parameter: { action } }).t);
const P = 'mock-only';

assert.deepStrictEqual(get('getTeams'), { teams: [] });
assert.ok(!tabs.Teams, 'no tab until the first team');
assert.match(post({ action: 'addTeam', passcode: 'wrong', player1: 'Jody Jarvis', player2: 'Nate Jordan' }).error, /Incorrect passcode/);
assert.ok(!tabs.Teams, 'a refused add makes no tab');
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Jody Jarvis' }).error, /two different/);
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Old Timer' }).error, /Player not found/);
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Nate Jordan', name: '=HYPERLINK("x")' }).error, /can’t start/);
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Nate Jordan', name: 'x'.repeat(31) }).error, /30 characters/);
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Nate Jordan', color: 'red' }).error, /#F25C43/);
assert.ok(!tabs.Teams, 'validation runs before the tab is made');

const a = post({ action: 'addTeam', passcode: P, player1: 'Nate Jordan', player2: 'Jody Jarvis', name: '  Dink   Dynasty ', color: '#4da8ff' });
assert.strictEqual(a.team.TeamId, 't1');
assert.deepStrictEqual([a.team.Player1, a.team.Player2, a.team.Name, a.team.Color], ['Jody Jarvis', 'Nate Jordan', 'Dink Dynasty', '#4DA8FF']);
assert.deepStrictEqual(tabs.Teams.rows[0], ['TeamId', 'Player1', 'Player2', 'Name', 'Color', 'CreatedAt', 'Archived']);
assert.match(post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Nate Jordan' }).error, /Dink Dynasty is already a team/);
const b = post({ action: 'addTeam', passcode: P, player1: 'Nate Jordan', player2: 'Sam Price' });
assert.strictEqual(b.team.TeamId, 't2'); assert.strictEqual(b.team.Name, ''); assert.strictEqual(b.team.Color, '');
assert.strictEqual(get('getTeams').teams.length, 2);

const u = post({ action: 'updateTeam', passcode: P, teamId: 't2', name: 'Price Squad', color: '#1FC2A7' });
assert.deepStrictEqual([u.team.Name, u.team.Color], ['Price Squad', '#1FC2A7']);
assert.strictEqual(tabs.Teams.rows[2][3], 'Price Squad');
assert.match(post({ action: 'updateTeam', passcode: P, teamId: 't9', name: 'x' }).error, /Team not found/);

assert.deepStrictEqual(post({ action: 'removeTeam', passcode: P, teamId: 't1' }), { TeamId: 't1', Archived: true });
assert.deepStrictEqual(get('getTeams').teams.map((t) => t.TeamId), ['t2']);
assert.match(post({ action: 'removeTeam', passcode: P, teamId: 't1' }).error, /Team not found/);
const again = post({ action: 'addTeam', passcode: P, player1: 'Jody Jarvis', player2: 'Nate Jordan' });
assert.strictEqual(again.team.TeamId, 't3', 'a removed pair can be made again, with a new id');
tabs.Teams.rows[0][3] = 'Nickname';
assert.match(get('getTeams').error, /column 4 should be "Name"/);
console.log('TEAMS BACKEND TESTS PASSED');
