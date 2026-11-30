// Phase 5 backend: brackets (tab on first create, version check, remove).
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
const E = require(__dirname + '/../../js/bracket-engine.js');
const team = (i) => ({ players: ['A' + i, 'B' + i], name: 'T' + i });
const mk = (n, name) => { const b = E.createSingleElimination({ name: 'Fall Cup', bestOf: 1 }, Array.from({ length: n }, (_, i) => team(i + 1))); if (name !== undefined) b.name = name; return b; };

assert.deepStrictEqual(get('getBrackets'), { brackets: [] });
assert.ok(!tabs.Brackets);
assert.match(post({ action: 'createBracket', passcode: 'nope', bracket: mk(4) }).error, /Incorrect passcode/);
assert.match(post({ action: 'createBracket', passcode: P, bracket: mk(4, '') }).error, /name/);
assert.match(post({ action: 'createBracket', passcode: P, bracket: mk(4, '=SUM(1)') }).error, /can’t start/);
assert.match(post({ action: 'createBracket', passcode: P, bracket: { ...mk(4), format: 'swiss' } }).error, /Unknown bracket format/);
assert.ok(!tabs.Brackets, 'no tab from refused creates');
const c = post({ action: 'createBracket', passcode: P, bracket: mk(5) });
assert.strictEqual(c.id, 'b1'); assert.strictEqual(c.version, 1);
assert.deepStrictEqual(tabs.Brackets.rows[0], ['BracketId', 'Name', 'Status', 'Version', 'UpdatedAt', 'Data']);
const list = get('getBrackets').brackets;
assert.strictEqual(list.length, 1); assert.strictEqual(list[0].entrants, 5); assert.strictEqual(list[0].format, 'single'); assert.strictEqual(list[0].status, 'active');
// Load, play a game, save with the right version; a stale save is refused.
const loaded = JSON.parse(ctx.doGet({ parameter: { action: 'getBracket', id: 'b1' } }).t);
const br = loaded.bracket; const m = E.upNext(br)[0];
E.applyBracketGame(br, m.id, { a: 11, b: 6 });
const u = post({ action: 'updateBracket', passcode: P, id: 'b1', version: loaded.version, bracket: br });
assert.strictEqual(u.version, 2);
assert.match(post({ action: 'updateBracket', passcode: P, id: 'b1', version: 1, bracket: br }).error, /changed on another phone/);
const again = JSON.parse(ctx.doGet({ parameter: { action: 'getBracket', id: 'b1' } }).t);
assert.strictEqual(again.bracket.matches.find((x) => x.id === m.id).winner, 'a');
// A finished bracket's status shows in the list.
const done = E.createSingleElimination({ name: 'Quick', bestOf: 1 }, [team(1), team(2)]);
const c2 = post({ action: 'createBracket', passcode: P, bracket: done });
E.applyBracketGame(done, done.matches[0].id, { a: 11, b: 9 });
post({ action: 'updateBracket', passcode: P, id: c2.id, version: 1, bracket: done });
assert.strictEqual(get('getBrackets').brackets.find((x) => x.id === 'b2').status, 'done');
// Remove hides it; a second remove says not found.
assert.deepStrictEqual(post({ action: 'removeBracket', passcode: P, id: 'b1' }), { id: 'b1', removed: true });
assert.deepStrictEqual(get('getBrackets').brackets.map((x) => x.id), ['b2']);
assert.match(post({ action: 'removeBracket', passcode: P, id: 'b1' }).error, /not found/);
assert.match(JSON.parse(ctx.doGet({ parameter: { action: 'getBracket', id: 'b9' } }).t).error, /not found/);
// Too big is refused.
const big = mk(4); big.entrants[0].name = 'x'.repeat(46000);
assert.match(post({ action: 'createBracket', passcode: P, bracket: big }).error, /too big/);
console.log('BRACKETS BACKEND TESTS PASSED');
