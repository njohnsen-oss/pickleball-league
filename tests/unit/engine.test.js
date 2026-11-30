const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const E = require(__dirname + '/../../js/live-score.js');

// Load the real deployed backend so the payload is checked by its own validators.
const gs = vm.createContext({});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), gs);

const D = { format: 'Doubles', sideA: ['Nate Jordan', 'Sam Price'], sideB: ['Jody Jarvis', 'Max Arden'], firstServingSide: 'A', target: 11, startedAt: 0 };
let t = 0; const ev = (r) => ({ result: r, at: (t += 7000) });
const play = (setup, seq) => { t = 0; return [...seq].map((c) => ev(c === 'P' ? 'Point' : 'Fault')); };

// 0-0-2 start rule and side-out flow
let s = E.replayLiveGame(D, []);
assert.equal(s.call, '0-0-2'); assert.equal(s.server, 'Nate Jordan'); assert.equal(s.serveCourt, 'right');
s = E.replayLiveGame(D, play(D, 'F'));
assert.equal(s.servingSide, 'B'); assert.equal(s.server, 'Jody Jarvis'); assert.equal(s.call, '0-0-1');
s = E.replayLiveGame(D, play(D, 'FP'));
assert.equal(s.call, '1-0-1'); assert.equal(s.server, 'Jody Jarvis'); assert.equal(s.serveCourt, 'left');
assert.deepEqual(s.courts.B, { right: 'Max Arden', left: 'Jody Jarvis' });
s = E.replayLiveGame(D, play(D, 'FPF'));
assert.equal(s.call, '1-0-2'); assert.equal(s.server, 'Max Arden'); assert.equal(s.serveCourt, 'right');
s = E.replayLiveGame(D, play(D, 'FPFF'));
assert.equal(s.servingSide, 'A'); assert.equal(s.call, '0-1-1'); assert.equal(s.server, 'Nate Jordan');
s = E.replayLiveGame(D, play(D, 'FPFFP'));
assert.equal(s.call, '1-1-1'); assert.deepEqual(s.courts.A, { right: 'Sam Price', left: 'Nate Jordan' });
// After an odd score side-out, the right-court player (not the original) serves first
s = E.replayLiveGame(D, play(D, 'FPFFPFF'));
assert.equal(s.servingSide, 'B'); assert.equal(s.server, 'Max Arden'); assert.equal(s.call, '1-1-1');

// Win by 2
s = E.replayLiveGame(D, play(D, 'P'.repeat(10)));
assert.equal(s.scores.A, 10); assert.ok(s.gamePoint);
s = E.replayLiveGame(D, play(D, 'P'.repeat(11)));
assert.ok(s.over); assert.equal(s.winner, 'A');
// Taps after the end are ignored
assert.equal(E.replayLiveGame(D, play(D, 'P'.repeat(13))).rallies.length, 11);

// Singles: court follows server score parity; side out on every fault
const S = { format: 'Singles', sideA: ['Jamie Cole'], sideB: ['Jody Jarvis'], firstServingSide: 'B', target: 11, startedAt: 0 };
s = E.replayLiveGame(S, []); assert.equal(s.call, '0-0'); assert.equal(s.server, 'Jody Jarvis'); assert.equal(s.serverNumber, null);
s = E.replayLiveGame(S, play(S, 'PF')); assert.equal(s.server, 'Jamie Cole'); assert.equal(s.call, '0-1'); assert.equal(s.serveCourt, 'right');
s = E.replayLiveGame(S, play(S, 'PFP')); assert.equal(s.serveCourt, 'left');

// Random full games: invariants + the real backend validators accept the payload
function randomGame(setup, seed) {
  let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const events = []; t = 0;
  while (!E.replayLiveGame(setup, events).over) events.push(ev(rnd() < 0.45 ? 'Point' : 'Fault'));
  return events;
}
let checked = 0, maxRallies = 0;
for (const setup of [D, S, { ...D, firstServingSide: 'B', target: 15 }, { ...S, target: 21 }]) {
  for (let seed = 1; seed <= 150; seed++) {
    const events = randomGame(setup, seed);
    const st = E.replayLiveGame(setup, events);
    maxRallies = Math.max(maxRallies, st.rallies.length);
    // undo = pop
    const prev = E.replayLiveGame(setup, events.slice(0, -1));
    assert.ok(!prev.over && prev.rallies.length === st.rallies.length - 1);
    // each service turn in doubles begins with the right-court player (except none) & server is on serving team
    st.rallies.forEach((r, i) => {
      const team = r.servingSide === 'A' ? setup.sideA : setup.sideB;
      assert.ok(team.includes(r.server));
      if (i > 0 && r.servingSide !== st.rallies[i - 1].servingSide && setup.format === 'Doubles') assert.equal(r.serverNumber, 1);
    });
    const payload = st.rallies.map((r) => ({ servingSide: r.servingSide, server: r.server, serverNumber: r.serverNumber, result: r.result, scoreA: r.scoreA, scoreB: r.scoreB, elapsedSec: r.elapsedSec }));
    const scores = gs.validateGameInput(setup.format, setup.sideA, setup.sideB, st.scores.A, st.scores.B);
    const rows = gs.validateRallies(JSON.parse(JSON.stringify(payload)), setup.format, setup.sideA, setup.sideB, scores);
    assert.equal(rows.length, st.rallies.length);
    const sum = E.summarizeLiveGame(setup, st);
    assert.equal(Object.values(sum.players).reduce((a, p) => a + p.servePoints, 0), st.scores.A + st.scores.B);
    checked++;
  }
}
console.log(`ALL ENGINE TESTS PASSED · ${checked} random games validated by Code.gs · max rallies ${maxRallies} (backend cap 400)`);
