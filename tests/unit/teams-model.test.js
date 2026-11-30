const assert = require('assert');
const M = require(__dirname + '/../../js/teams-model.js');
const games = require('../fixtures/games-all.json').slice().reverse(); // newest first, like getGames
const elo = { 'Jamie Cole': 1435, 'Jody Jarvis': 1018, 'Jamie Tate': 919, 'Max Arden': 873, 'Nate Jordan': 1122, 'Sam Price': 1120, 'Jesse Hart': 750 };
const ratingOf = (n) => (n in elo ? elo[n] : 1000);
const pairs = M.pairGames(games);
const jn = pairs[M.teamKey('Nate Jordan', 'Jody Jarvis')];
assert.strictEqual(jn.length, 19);
const s = M.teamStats('Nate Jordan', 'Jody Jarvis', jn, ratingOf);
assert.strictEqual(s.wins + s.losses, 19);
assert.ok(Number.isFinite(s.rating) && Number.isFinite(s.pointDiff));
// Rating moves the right way: all wins > prior, all losses < prior, none = prior.
const fake = (won) => Array.from({ length: 6 }, () => ({ won, ours: won ? 11 : 5, theirs: won ? 5 : 11, opponents: ['Max Arden', 'Jesse Hart'] }));
const up = M.teamStats('Nate Jordan', 'Jody Jarvis', fake(true), ratingOf);
const down = M.teamStats('Nate Jordan', 'Jody Jarvis', fake(false), ratingOf);
const none = M.teamStats('Nate Jordan', 'Jody Jarvis', [], ratingOf);
assert.ok(up.rating > up.prior && down.rating < down.prior && none.rating === none.prior && none.games === 0);
assert.ok(up.provisional && !s.provisional);
// Suggestions: 5+ games, not already a team, active players only.
const active = Object.keys(elo);
const sug = M.suggestTeams(pairs, [{ Player1: 'Jody Jarvis', Player2: 'Nate Jordan' }], active);
assert.ok(sug.every((x) => x.games >= 5));
assert.ok(!sug.some((x) => x.key === M.teamKey('Jody Jarvis', 'Nate Jordan')));
assert.ok(!sug.some((x) => x.p1 === 'Alex Ford' || x.p2 === 'Alex Ford'), 'inactive players left out');
const short = M.shortNamer(active);
assert.strictEqual(short('Jamie Cole'), 'Jamie C.'); assert.strictEqual(short('Nate Jordan'), 'Nate');
assert.strictEqual(M.teamLabelFor({ Player1: 'Jamie Cole', Player2: 'Nate Jordan', Name: '' }, short), 'Jamie C. & Nate');
assert.strictEqual(M.teamLabelFor({ Player1: 'a', Player2: 'b', Name: 'Dink Dynasty' }, short), 'Dink Dynasty');
assert.ok(M.findSetTeam([{ Player1: 'Jody Jarvis', Player2: 'Nate Jordan', TeamId: 't1' }], 'Nate Jordan', 'Jody Jarvis'));
console.log('TEAMS MODEL TESTS PASSED');
const rows = sug.map((x) => { const st = M.teamStats(x.p1, x.p2, pairs[x.key], ratingOf); return [x.p1 + ' & ' + x.p2, x.games, `${st.wins}-${st.losses}`, Math.round(st.rating), Math.round(st.prior), st.pointDiff.toFixed(1)]; });
console.log([['Jody & Nate', 19, `${s.wins}-${s.losses}`, Math.round(s.rating), Math.round(s.prior), s.pointDiff.toFixed(1)]].concat(rows).map((r) => r.join('  ')).join('\n'));
