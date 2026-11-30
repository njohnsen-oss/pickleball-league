const assert = require('assert');
const E = require(__dirname + '/../../js/live-score.js');
const base = { format: 'Doubles', sideA: ['A1', 'A2'], sideB: ['B1', 'B2'], firstServingSide: 'A', target: 11, startedAt: 0 };
let t = Date.now();
const even = E.liveWinModel({ ...base, oddsA: null });
const msEven = Date.now() - t;
const s0 = E.replayLiveGame(base, []);
const c0 = even.chanceA(s0);
console.log('even start (A serves 0-0-2):', c0.toFixed(3), 'ms', msEven);
assert.ok(c0 > 0.45 && c0 < 0.56);
t = Date.now();
const fav = E.liveWinModel({ ...base, oddsA: 0.7 });
const msFav = Date.now() - t;
console.log('calibrated x', fav.rallyOddsA.toFixed(4), 'start', fav.chanceA(s0).toFixed(3), 'ms', msFav);
assert.ok(Math.abs(fav.chanceA(s0) - 0.7) < 0.005);
// Leading should help; a won game is 1/0
const ev = (seq) => [...seq].map((c, i) => ({ result: c === 'P' ? 'Point' : 'Fault', at: i * 1000 }));
const lead = E.replayLiveGame(base, ev('PPPPP'));
assert.ok(even.chanceA(lead) > 0.75, 'A up 5-0 should be a big favorite: ' + even.chanceA(lead));
const won = E.replayLiveGame(base, ev('PPPPPPPPPPP'));
assert.equal(won.over, true); assert.equal(even.chanceA(won), 1);
// Deuce symmetric-ish and B serving at 10-10 favors B slightly
const singles = E.liveWinModel({ ...base, format: 'Singles', sideA: ['A1'], sideB: ['B1'], oddsA: 0.4 });
console.log('singles start', singles.chanceA(E.replayLiveGame({ ...base, format: 'Singles', sideA: ['A1'], sideB: ['B1'] }, [])).toFixed(3));
// Random games: chance always within [0,1]
for (let g = 0; g < 200; g++) {
  const evs = []; let st = E.replayLiveGame(base, evs);
  while (!st.over) { evs.push({ result: Math.random() < 0.55 ? 'Point' : 'Fault', at: evs.length }); st = E.replayLiveGame(base, evs); const c = fav.chanceA(st); assert.ok(c >= 0 && c <= 1 && !Number.isNaN(c)); }
}
const run = E.liveCurrentRun(E.replayLiveGame(base, ev('PPFFPP')));
console.log('run', run); 
console.log('WIN CHANCE TESTS PASSED');
