// Phase 7 backend: liveTap / liveSave / liveRematch and pushLive's baseVersion check, on the real Code.gs.
const assert = require('assert');
const { loadBackend } = require('../helpers/fake-backend');
const be = loadBackend();
const P = 'scorer-only';
const post = (o) => JSON.parse(be.post(JSON.stringify(o)));
const live = () => JSON.parse(be.get({ action: 'getLive' }));
const tap = (t, extra) => post({ action: 'liveTap', passcode: P, tap: t, ...extra });

// No game yet
let r = tap('Point');
assert.match(r.error, /No live game/); assert.equal(r.text, r.error);
assert.match(post({ action: 'liveTap', passcode: 'nope', tap: 'Point' }).text, /passcode/i);
assert.match(tap('Lob').text, /Point, Fault, Undo, Score, Save or Rematch/);

// Phone starts a game (fresh)
const setup = { format: 'Doubles', sideA: ['Nate Jordan', 'Jody Jarvis'], sideB: ['Jamie Cole', 'Max Arden'], firstServingSide: 'A', target: 11, startedAt: Date.now(),
  colors: { A: '#C8FF2E', B: '#2EE6FF' }, teams: { A: { id: 't1', name: 'Dink Dynasty' }, B: null } };
let p = post({ action: 'pushLive', passcode: P, live: { requestId: 'game1', setup, events: [], saved: null }, fresh: true });
assert.equal(p.ok, true); let phoneVersion = p.version;

// Watch taps
r = tap('Point', { tapId: 't-1' });
assert.equal(r.ok, true); assert.equal(r.call, '1-0-2'); assert.match(r.text, /^Point · 1-0-2\nNate serves$/);
assert.equal(r.sides.A, 'Dink Dynasty'); assert.equal(r.sides.B, 'Jamie & Max');
r = tap('Point', { tapId: 't-1' }); // same tapId again: no double count
assert.equal(r.call, '1-0-2'); assert.equal(live().live.events.length, 1);
r = tap('Fault'); assert.match(r.text, /^Side out · 0-1-1\nJamie serves$/);
r = tap('Fault'); assert.match(r.text, /^2nd server · 0-1-2\nMax serves$/);
r = tap('Undo'); assert.match(r.text, /^Undone · 0-1-1/);
r = tap('Score'); assert.match(r.text, /0-1-1\nJamie serves\nDink Dynasty 1 · Jamie & Max 0/);
assert.equal(live().live.events.filter((e) => e.by === 'watch').length, 2);

// Phone pushes with an old baseVersion -> conflict, nothing overwritten
const stale = post({ action: 'pushLive', passcode: P, live: { requestId: 'game1', setup, events: [{ result: 'Point', at: Date.now() }], saved: null }, baseVersion: phoneVersion });
assert.equal(stale.conflict, true); assert.equal(stale.current.live.events.length, 2);
// Phone rebases on top of the server and pushes with the current version -> accepted
const rebased = stale.current.live.events.concat([{ result: 'Point', at: Date.now() }]);
p = post({ action: 'pushLive', passcode: P, live: { requestId: 'game1', setup, events: rebased, saved: null }, baseVersion: stale.current.version });
assert.equal(p.ok, true); assert.equal(live().live.events.length, 3); phoneVersion = p.version;
// A phone from before Phase 7 (no baseVersion) still overwrites
p = post({ action: 'pushLive', passcode: P, live: { requestId: 'game1', setup, events: rebased, saved: null } });
assert.equal(p.ok, true);

// Save before it's over -> refused, with text
r = post({ action: 'liveSave', passcode: P }); assert.match(r.text, /^Not saved: The game isn't over yet/);
assert.match(tap('Save').text, /^Not saved: The game isn't over yet/);
assert.match(tap('Rematch').text, /still going/);
// Rematch before saved -> refused
assert.match(post({ action: 'liveRematch', passcode: P }).text, /still going/);

// Play it out from the watch: B serving at 0-1-?; keep pressing until over
let guard = 0; do { r = tap(live().live.events.length % 3 === 0 ? 'Fault' : 'Point'); } while (!r.over && guard++ < 200);
assert.equal(r.over, true); assert.match(r.text, /^Game over · .* win \d+-\d+\nRun Save/);
const after = tap('Point'); assert.equal(after.rallies, r.rallies); // taps after the end change nothing
assert.match(tap('Undo').text, /Undone/); r = tap('Point'); // undo still works before saving
if (!r.over) { guard = 0; do { r = tap('Point'); } while (!r.over && guard++ < 50); }

// Save from the watch -> logGame writes the game + rallies, live record marked saved
const gamesBefore = JSON.parse(be.get({ action: 'getGames' })).length;
r = post({ action: 'liveSave', passcode: P });
assert.equal(r.ok, true, JSON.stringify(r)); assert.match(r.text, /^Saved · .* win \d+-\d+$/); assert.ok(r.saved.gameId);
const games = JSON.parse(be.get({ action: 'getGames' }));
assert.equal(games.length, gamesBefore + 1);
const saved = games.find((g) => g.GameId === r.saved.gameId);
assert.equal(saved.Format, 'Doubles'); assert.equal(Math.max(saved.ScoreA, saved.ScoreB), 11);
const ral = JSON.parse(be.get({ action: 'getGameRallies', gameId: r.saved.gameId }));
assert.ok((ral.rallies || ral).length >= 11, 'rallies stored');
assert.equal(live().live.saved.by, 'watch');
// Saving again (or the phone's logGame with the same requestId) gives the same game back
const again = tap('Save'); assert.equal(again.saved.gameId, r.saved.gameId);
const phoneSave = post({ action: 'logGame', passcode: P, requestId: 'game1', date: new Date().toISOString(), format: 'Doubles', sideAPlayers: setup.sideA, sideBPlayers: setup.sideB, scoreA: 0, scoreB: 0 });
assert.equal(phoneSave.game.GameId, r.saved.gameId); assert.equal(JSON.parse(be.get({ action: 'getGames' })).length, gamesBefore + 1);
assert.match(tap('Point').text, /already saved/);

// Rematch: sides and colors swap, loser serves first, new requestId, odds from ratings
const won = live().live; const wonState = tap('Score');
r = post({ action: 'liveRematch', passcode: P });
assert.equal(r.ok, true); assert.match(r.text, /^Rematch · Jamie & Max vs Dink Dynasty\n\w+ serves first · 0-0-2$/);
const next = live().live;
assert.notEqual(next.requestId, 'game1'); assert.deepEqual(next.setup.sideA, setup.sideB); assert.deepEqual(next.setup.colors, { A: '#2EE6FF', B: '#C8FF2E' });
assert.deepEqual(next.setup.teams, { A: null, B: { id: 't1', name: 'Dink Dynasty' } });
assert.equal(next.setup.firstServingSide, wonState.winner === 'A' ? 'A' : 'B');
assert.ok(next.setup.oddsA > 0 && next.setup.oddsA < 1);
assert.equal(next.events.length, 0);

// A phone that missed all this and pushes its old game with baseVersion -> conflict showing the new game
const old = post({ action: 'pushLive', passcode: P, live: { requestId: 'game1', setup, events: [], saved: null }, baseVersion: phoneVersion });
assert.equal(old.conflict, true); assert.equal(old.current.live.requestId, next.requestId);
// Fresh always wins (new game / discard on the phone)
assert.equal(post({ action: 'pushLive', passcode: P, live: null, fresh: true }).cleared, true);
assert.match(tap('Point').text, /No live game/);

// Bracket games are refused by liveSave
post({ action: 'pushLive', passcode: P, live: { requestId: 'bk1', setup: { ...setup, target: 1, bracket: { id: 'b1', match: 'm1' } }, events: [{ result: 'Point', at: Date.now() }, { result: 'Point', at: Date.now() }], saved: null }, fresh: true });
r = post({ action: 'liveSave', passcode: P }); assert.match(r.text, /Bracket games save from the phone/);

// Singles text has no server number
post({ action: 'pushLive', passcode: P, live: { requestId: 's1', setup: { format: 'Singles', sideA: ['Nate Jordan'], sideB: ['Jody Jarvis'], firstServingSide: 'B', target: 11, startedAt: Date.now() }, events: [], saved: null }, fresh: true });
assert.match(tap('Point').text, /^Point · 1-0\nJody serves$/);
assert.match(tap('Fault').text, /^Side out · 0-1\nNate serves$/);
console.log('WATCH BACKEND TESTS PASSED');
