const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const store = {}; let sleeps = 0; let onSleep = null; let fakeNow = 1e12;
class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [fakeNow])); } static now() { return fakeNow; } }
const cache = { get: (k) => (k in store ? store[k] : null), put: (k, v) => { store[k] = v; }, putAll: (o) => Object.assign(store, o), remove: (k) => { delete store[k]; }, removeAll: (ks) => ks.forEach((k) => delete store[k]) };
const ctx = vm.createContext({
  CacheService: { getScriptCache: () => cache },
  Date: FakeDate,
  Utilities: { sleep: (ms) => { sleeps += 1; fakeNow += ms + 60; if (onSleep) onSleep(sleeps); } }, // +60ms per cache read
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ADMIN_PASSCODE' ? 'secret-test' : null) }) },
  LockService: { getScriptLock: () => ({ waitLock() { throw new Error('pushLive must not take the script lock'); }, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), ctx);
const get = (p) => JSON.parse(ctx.doGet({ parameter: { action: 'getLive', ...p } }).t);
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).t);
assert.deepEqual(get({}), { live: null, updatedAt: null, version: 'none' });
assert.match(post({ action: 'pushLive', passcode: 'wrong', live: { setup: {}, events: [] } }).error, /passcode/i);
const live = { requestId: 'r1', setup: { format: 'Doubles', sideA: ['A1', 'A2'], sideB: ['B1', 'B2'], firstServingSide: 'A', target: 11, startedAt: 1 }, events: [{ result: 'Point', at: 2 }], saved: null };
const pushed = post({ action: 'pushLive', passcode: 'secret-test', live }); // lock mock throws if pushLive took the lock
assert.equal(pushed.ok, true);
const got = get({}); assert.deepEqual(got.live, live); assert.equal(got.version, pushed.version);
// Long poll: unchanged -> waits ~5s of wall clock (5000/(150+60) -> 24 sleeps) then returns the same version
sleeps = 0; let t0 = fakeNow; const same = get({ since: pushed.version }); assert.equal(same.version, pushed.version); assert.equal(sleeps, 46); assert.ok(fakeNow - t0 >= 5000 && fakeNow - t0 < 5200);
// Long poll: a push lands during the wait -> returns right after it
sleeps = 0; let second = null;
onSleep = (n) => { if (n === 3) second = post({ action: 'pushLive', passcode: 'secret-test', live: { ...live, events: live.events.concat({ result: 'Fault', at: 3 }) } }); };
const changed = get({ since: pushed.version }); onSleep = null;
assert.equal(sleeps, 3); assert.equal(changed.version, second.version); assert.equal(changed.live.events.length, 2);
// Different since -> immediate
sleeps = 0; get({ since: 'stale' }); assert.equal(sleeps, 0);
assert.match(post({ action: 'pushLive', passcode: 'secret-test', live: { nope: 1 } }).error, /missing/);
assert.deepEqual(post({ action: 'pushLive', passcode: 'secret-test', live: null }), { ok: true, cleared: true });
assert.deepEqual(get({}), { live: null, updatedAt: null, version: 'none' });
sleeps = 0; get({ since: 'none' }); assert.equal(sleeps, 46); // nothing on: waits, still nothing
console.log('BACKEND LIVE TESTS PASSED (long poll included)');
