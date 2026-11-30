// Scorekeeper passcode: what it can and cannot do.
const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const props = { ADMIN_PASSCODE: 'mock-only', SCORER_PASSCODE: 'scorer-only' };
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
const E = require(__dirname + '/../../js/bracket-engine.js');
const S = 'scorer-only';
const team = (i) => ({ players: ['A' + i, 'B' + i], name: 'T' + i });
assert.deepStrictEqual(post({ action: 'verifyAdmin', passcode: P }), { ok: true, role: 'admin' });
assert.deepStrictEqual(post({ action: 'verifyAdmin', passcode: S }), { ok: true, role: 'scorer' });
assert.match(post({ action: 'verifyAdmin', passcode: 'nope' }).error, /Incorrect passcode/);
// Admin-only actions refuse a scorekeeper without the word "passcode".
const r1 = post({ action: 'addTeam', passcode: S, player1: 'Jody Jarvis', player2: 'Nate Jordan' });
assert.strictEqual(r1.error, 'Only the league admin can do that.');
const b = E.createSingleElimination({ name: 'Cup', bestOf: 1 }, [team(1), team(2), team(3), team(4)]);
assert.strictEqual(post({ action: 'createBracket', passcode: S, bracket: b }).error, 'Only the league admin can do that.');
const c = post({ action: 'createBracket', passcode: P, bracket: b });
const load = () => JSON.parse(ctx.doGet({ parameter: { action: 'getBracket', id: c.id } }).t);
// Scorer adds a result: allowed.
let cur = load(); let br = cur.bracket;
E.applyBracketGame(br, E.upNext(br)[0].id, { a: 11, b: 6 });
const ok = post({ action: 'updateBracket', passcode: S, id: c.id, version: cur.version, bracket: br });
assert.strictEqual(ok.version, 2, JSON.stringify(ok));
// Scorer undo: refused. Scorer rename: refused. Scorer changing a score: refused.
cur = load(); br = cur.bracket; E.undoBracketGame(br, br.matches.find((m) => m.games.length).id);
assert.match(post({ action: 'updateBracket', passcode: S, id: c.id, version: cur.version, bracket: br }).error, /Only the league admin can change or undo/);
cur = load(); br = cur.bracket; br.name = 'Hacked';
assert.match(post({ action: 'updateBracket', passcode: S, id: c.id, version: cur.version, bracket: br }).error, /Only the league admin/);
cur = load(); br = cur.bracket; br.matches.find((m) => m.games.length).games[0].b = 9;
assert.match(post({ action: 'updateBracket', passcode: S, id: c.id, version: cur.version, bracket: br }).error, /Only the league admin/);
// Admin undo: allowed.
cur = load(); br = cur.bracket; E.undoBracketGame(br, br.matches.find((m) => m.games.length).id);
assert.strictEqual(post({ action: 'updateBracket', passcode: P, id: c.id, version: cur.version, bracket: br }).version, 3);
// Live display: scorer allowed.
assert.ok(!post({ action: 'pushLive', passcode: S, live: null }).error);
// No SCORER_PASSCODE set: the scorer code is just wrong.
delete props.SCORER_PASSCODE;
assert.match(post({ action: 'verifyAdmin', passcode: S }).error, /Incorrect passcode/);
console.log('ROLES BACKEND TESTS PASSED');
