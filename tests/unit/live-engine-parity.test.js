// Code.gs liveReplay must match js/live-score.js replayLiveGame on every field the watch uses.
const assert = require('assert'); const fs = require('fs'); const vm = require('vm');
const E = require(__dirname + '/../../js/live-score.js');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(__dirname + '/../../Code.gs', 'utf8'), ctx);
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let games = 0, rallies = 0;
for (let g = 0; g < 4000; g += 1) {
  const doubles = rnd() < 0.75;
  const setup = { format: doubles ? 'Doubles' : 'Singles', sideA: doubles ? ['A1 x', 'A2 y'] : ['A1 x'], sideB: doubles ? ['B1 z', 'B2 w'] : ['B1 z'],
    firstServingSide: rnd() < 0.5 ? 'A' : 'B', target: [11, 15, 21, 5][Math.floor(rnd() * 4)], startedAt: 1000 };
  const events = []; const n = Math.floor(rnd() * 90);
  let t = 1000;
  for (let i = 0; i < n; i += 1) { t += Math.floor(rnd() * 40000) - 3000; events.push({ result: rnd() < 0.55 ? 'Point' : 'Fault', at: t }); }
  for (let k = 0; k <= events.length; k += Math.max(1, Math.floor(events.length / 6))) {
    const a = E.replayLiveGame(setup, events.slice(0, k));
    const b = JSON.parse(JSON.stringify(ctx.liveReplay(setup, events.slice(0, k))));
    for (const f of ['target', 'doubles', 'scores', 'servingSide', 'receivingSide', 'server', 'serverNumber', 'rallies', 'over', 'winner', 'call', 'gamePoint', 'elapsedSec']) {
      assert.deepStrictEqual(b[f], JSON.parse(JSON.stringify(a[f])), `game ${g} k ${k} field ${f}`);
    }
    rallies += a.rallies.length;
  }
  games += 1;
}
console.log(`LIVE ENGINE PARITY PASSED · ${games} random games, ${rallies} rallies compared`);
