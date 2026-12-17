// Phase 10: with LEAGUE_MOVED_TO set, Code.gs refuses every write (games,
// live taps, admin actions) and keeps answering reads.
const assert = require('assert');
const { loadBackend, FAKE_PROPS } = require('../helpers/fake-backend');

const be = loadBackend();
const post = (body) => JSON.parse(be.post(JSON.stringify(body)));

// Not moved: writes work as before.
assert.strictEqual(post({ action: 'verifyAdmin', passcode: 'mock-only' }).role, 'admin');

FAKE_PROPS.LEAGUE_MOVED_TO = 'https://example.test/functions/v1/league';
try {
  for (const body of [
    { action: 'logGame', passcode: 'scorer-only', format: 'Singles', sideAPlayers: ['Jamie Cole'], sideBPlayers: ['Nate Jordan'], scoreA: 11, scoreB: 3 },
    { action: 'pushLive', passcode: 'scorer-only', fresh: true, live: null },
    { action: 'liveTap', passcode: 'scorer-only', tap: 'Point' },
    { action: 'addPlayer', passcode: 'mock-only', name: 'New Person' },
    { action: 'verifyAdmin', passcode: 'mock-only' },
  ]) {
    const r = post(body);
    assert.match(r.error, /league has moved/, body.action);
    assert.strictEqual(r.text, r.error, body.action + ' gives the watch a message too');
    assert.strictEqual(r.movedTo, FAKE_PROPS.LEAGUE_MOVED_TO);
  }
  const board = JSON.parse(be.get({ action: 'getLeaderboard' }));
  assert.ok(Array.isArray(board) && board.length > 0, 'reads still work');
} finally {
  delete FAKE_PROPS.LEAGUE_MOVED_TO;
}
assert.strictEqual(post({ action: 'verifyAdmin', passcode: 'mock-only' }).role, 'admin', 'unsetting it undoes the switch');
console.log('moved-backend: writes refused, reads served, and it undoes cleanly');
