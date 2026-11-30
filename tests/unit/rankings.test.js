const assert = require('assert');
global.duprStyleRatings = require(__dirname + '/../../js/dupr-style.js').duprStyleRatings;
const R = require(__dirname + '/../../js/rankings.js');
const games = require('../fixtures/games-all.json');
const pd = R.pointDiffByPlayer(games);
// Hand check: Jesse Hart's 6 games.
let jim = 0; let n = 0;
games.forEach((g) => { const a = [g.SideA_Player1, g.SideA_Player2], b = [g.SideB_Player1, g.SideB_Player2]; const m = g.ScoreA - g.ScoreB; if (a.includes('Jesse Hart')) { jim += m; n++; } if (b.includes('Jesse Hart')) { jim -= m; n++; } });
assert.strictEqual(pd['Jesse Hart'].games, n); assert.ok(Math.abs(pd['Jesse Hart'].avg - jim / n) < 1e-9);
const players = [['Jamie Cole', 1435, 52, 40], ['Leah Hale', 1147, 8, 7], ['Nate Jordan', 1122, 67, 39], ['Sam Price', 1120, 18, 12], ['Jody Jarvis', 1018, 71, 26], ['Jamie Tate', 919, 42, 19], ['Max Arden', 873, 33, 16], ['Jesse Hart', 750, 6, 0], ['Alex Ford', 689, 36, 9]]
  .map(([Name, Elo, GamesPlayed, Wins]) => ({ Name, Elo, GamesPlayed, Wins }));
const ctx = R.rankingContext(players, games, null);
const order = (k) => R.sortByRanking(k, players, ctx).map((p) => p.Name.split(' ')[0] + ' ' + R.RANKING_METHODS[k].format(R.RANKING_METHODS[k].value(p, ctx)));
['league', 'dupr', 'winpct', 'pointdiff'].forEach((k) => console.log(k.padEnd(10), order(k).join(', ')));
assert.strictEqual(R.sortByRanking('winpct', players, ctx)[0].Name, 'Leah Hale');
const anchored = R.rankingContext(players, games, { player: 'Nate Jordan', rating: 3.75 });
assert.ok(Math.abs(anchored.dupr.ratings['Nate Jordan'] - 3.75) < 1e-9);
assert.strictEqual(R.RANKING_METHODS.pointdiff.format(-2.25), '−2.3'); assert.strictEqual(R.RANKING_METHODS.pointdiff.format(1.04), '+1.0');
console.log('RANKINGS TESTS PASSED');
