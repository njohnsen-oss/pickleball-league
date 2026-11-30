const assert = require('assert');
const B = require(__dirname + '/../../js/bracket-engine.js');
const team = (i) => ({ players: ['P' + i + 'a', 'P' + i + 'b'], name: 'T' + i });
const teams = (n) => Array.from({ length: n }, (_, i) => team(i + 1));
const play = (b, m, a, bb, rid) => B.applyBracketGame(b, m.id, { a, b: bb, requestId: rid });
const label = (b, id) => (B.bracketEntrant(b, id) || {}).name;

assert.deepStrictEqual(B.bracketSeedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
assert.deepStrictEqual(B.bracketSeedOrder(4), [1, 4, 2, 3]);

// 5 teams: size 8, three byes to seeds 1-3, seed 1 and 2 only meet in the final.
let b = B.createSingleElimination({ name: 'Cup', target: 11, bestOf: 1, finalBestOf: 3 }, teams(5));
assert.strictEqual(b.matches.length, 7);
const r1 = b.matches.filter((m) => m.round === 1);
assert.strictEqual(r1.filter((m) => m.bye).length, 3);
assert.deepStrictEqual(B.upNext(b).map((m) => [label(b, m.a), label(b, m.b)]), [['T4', 'T5'], ['T2', 'T3']]); // 2 v 3 both had byes
assert.strictEqual(B.bracketRoundName(b, 2), 'Semifinals');
assert.strictEqual(B.bracketRoundName(b, 3), 'Final');
assert.throws(() => play(b, b.matches.find((m) => m.round === 2), 11, 3), /waiting/);
assert.throws(() => play(b, B.upNext(b)[0], 11, 10), /win by 2/);
assert.throws(() => play(b, B.upNext(b)[0], 9, 7), /finished game to 11/);
play(b, B.upNext(b)[0], 7, 11, 'r1'); // T5 upsets T4
assert.strictEqual(play(b, b.matches.find((m) => m.id === 'm2'), 7, 11, 'r1').duplicate, true, 'retry ignored');
const semis = B.upNext(b);
assert.deepStrictEqual(semis.map((m) => [label(b, m.a), label(b, m.b)]), [['T1', 'T5'], ['T2', 'T3']]);
play(b, semis[0], 11, 4); play(b, semis[1], 13, 11);
const final = B.upNext(b)[0];
assert.strictEqual(final.bestOf, 3);
play(b, final, 11, 8);
assert.strictEqual(b.status, 'active');
assert.deepStrictEqual(B.seriesScore(final), { a: 1, b: 0 });
play(b, final, 6, 11);
// Undo inside the final works; undo a semi is blocked once the final has started.
assert.throws(() => B.undoBracketGame(b, semis[0].id), /next match has already started/);
assert.strictEqual(B.undoBracketGame(b, final.id).a, 6);
play(b, final, 6, 11); play(b, final, 11, 9);
assert.strictEqual(b.status, 'done');
assert.strictEqual(B.champion(b).name, 'T1');
assert.throws(() => play(b, final, 11, 2), /already decided/);
// Undo the final's deciding game re-opens it.
B.undoBracketGame(b, final.id); assert.strictEqual(b.status, 'active'); assert.strictEqual(final.winner, null);

// Sizes 2..32 build a full tree with no double byes.
for (let n = 2; n <= 32; n += 1) {
  const x = B.createSingleElimination({}, teams(n));
  let size = 2; while (size < n) size *= 2;
  assert.strictEqual(x.matches.length, size - 1, 'matches for ' + n);
  assert.ok(x.matches.filter((m) => m.round === 1).every((m) => m.a || m.b));
  // Play everything out: higher seed (lower number) always wins.
  let guard = 0;
  while (B.upNext(x).length && guard < 100) { const m = B.upNext(x)[0]; const sa = B.bracketEntrant(x, m.a).seed; const sb = B.bracketEntrant(x, m.b).seed; play(x, m, sa < sb ? 11 : 5, sa < sb ? 5 : 11); guard += 1; }
  assert.strictEqual(x.status, 'done'); assert.strictEqual(B.champion(x).seed, 1);
}

// Round robin: everyone plays everyone once; odd count gives rests.
for (const n of [2, 3, 4, 5, 6, 7, 8, 12]) {
  const rr = B.createRoundRobin({ bestOf: 1 }, teams(n));
  assert.strictEqual(rr.matches.length, n * (n - 1) / 2);
  const pairs = new Set(rr.matches.map((m) => [m.a, m.b].sort().join('-')));
  assert.strictEqual(pairs.size, rr.matches.length);
  // nobody plays twice in a round
  const rounds = {}; rr.matches.forEach((m) => { rounds[m.round] = rounds[m.round] || new Set(); assert.ok(!rounds[m.round].has(m.a) && !rounds[m.round].has(m.b)); rounds[m.round].add(m.a); rounds[m.round].add(m.b); });
}
const rr = B.createRoundRobin({ bestOf: 1 }, teams(4));
// T1 beats all; T2 beats T3 and T4; T3 beats T4.
rr.matches.forEach((m) => { const sa = B.bracketEntrant(rr, m.a).seed; const sb = B.bracketEntrant(rr, m.b).seed; play(rr, m, sa < sb ? 11 : 3, sa < sb ? 3 : 11); });
assert.strictEqual(rr.status, 'done');
assert.deepStrictEqual(B.roundRobinStandings(rr).map((r) => label(rr, r.id)), ['T1', 'T2', 'T3', 'T4']);
assert.strictEqual(B.champion(rr).name, 'T1');
// Head-to-head breaks a two-way tie.
const h = B.createRoundRobin({ bestOf: 1 }, teams(3));
const find = (x, y) => h.matches.find((m) => [m.a, m.b].sort().join() === [x, y].sort().join());
const res = (m, winner, margin) => play(h, m, m.a === winner ? 11 : 11 - margin, m.a === winner ? 11 - margin : 11);
res(find('e1', 'e2'), 'e2', 2); res(find('e1', 'e3'), 'e1', 10); res(find('e2', 'e3'), 'e3', 2);
// all 1-1: three-way tie -> point margin: e1 +8, e2 0, e3 -8
assert.deepStrictEqual(B.roundRobinStandings(h).map((r) => r.id), ['e1', 'e2', 'e3']);

// Entrant checks and side matching.
assert.throws(() => B.createSingleElimination({}, [team(1)]), /at least 2/);
assert.throws(() => B.createSingleElimination({}, [team(1), { players: ['P1a', 'X'] }]), /two teams/);
assert.throws(() => B.createRoundRobin({}, teams(13)), /up to 12/);
const s2 = B.createSingleElimination({}, teams(2));
assert.strictEqual(B.bracketSideOf(s2, s2.matches[0], ['P2b', 'P2a']), 'b');
assert.strictEqual(B.bracketSideOf(s2, s2.matches[0], ['P1a', 'P2a']), '');
assert.ok(JSON.stringify(B.createRoundRobin({ bestOf: 3 }, teams(12))).length < 30000, 'fits a Sheet cell');
console.log('BRACKET ENGINE TESTS PASSED');
