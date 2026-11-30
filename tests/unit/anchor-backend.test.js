// Phase 3 backend: DUPR anchor setting (getLeagueName + setDuprAnchor via doPost).
const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const props = { ADMIN_PASSCODE: 'mock-only', LEAGUE_NAME: 'TEST league' };
const sheet = (values) => ({ getDataRange: () => ({ getValues: () => values }), getLastRow: () => values.length, getLastColumn: () => values[0].length, getRange: () => ({ getValues: () => [values[0]] }) });
const players = [['PlayerId', 'Name', 'Elo', 'GamesPlayed', 'Wins', 'Losses', 'Archived'], ['p8', 'Nate Jordan', 1122, 67, 39, 28, '']];
const ctx = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: (k) => { delete props[k]; } }) },
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => (n === 'Players' ? sheet(players) : null) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: () => null, put() {}, putAll() {}, removeAll() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), ctx);
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).t);
const get = (action) => JSON.parse(ctx.doGet({ parameter: { action } }).t);

assert.deepStrictEqual(get('getLeagueName'), { name: 'TEST league', duprAnchor: null });
assert.match(post({ action: 'setDuprAnchor', passcode: 'wrong', player: 'Nate Jordan', rating: 3.75 }).error, /Incorrect passcode/);
assert.match(post({ action: 'setDuprAnchor', passcode: 'mock-only', player: 'Nate Jordan', rating: 9 }).error, /between 2/);
assert.match(post({ action: 'setDuprAnchor', passcode: 'mock-only', player: 'Nobody', rating: 3.5 }).error, /Player not found/);
assert.deepStrictEqual(post({ action: 'setDuprAnchor', passcode: 'mock-only', player: 'Nate Jordan', rating: '3.7512' }), { duprAnchor: { player: 'Nate Jordan', rating: 3.751 } });
assert.deepStrictEqual(get('getLeagueName').duprAnchor, { player: 'Nate Jordan', rating: 3.751 });
props.DUPR_ANCHOR = 'not json';
assert.strictEqual(get('getLeagueName').duprAnchor, null);
assert.deepStrictEqual(post({ action: 'setDuprAnchor', passcode: 'mock-only', player: '' }), { duprAnchor: null });
assert.ok(!('DUPR_ANCHOR' in props));
console.log('ANCHOR BACKEND TESTS PASSED');
