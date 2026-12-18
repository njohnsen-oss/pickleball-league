// Phase 13: Wrapped numbers (js/wrapped-core.js) on small made-up leagues.
const assert = require('assert');
const W = require('../../js/wrapped-core.js');

const G = (id, date, a, b, sa, sb, deltas = {}) => ({
  GameId: id, Date: date, Format: a.length === 2 ? 'Doubles' : 'Singles',
  SideA_Player1: a[0], SideA_Player2: a[1] || '', SideB_Player1: b[0], SideB_Player2: b[1] || '',
  ScoreA: sa, ScoreB: sb, Winner: sa > sb ? 'A' : 'B', ...deltas,
});

// Which year opens: last year all through January, else the newest year.
const two = [G('g1', '2025-06-01T10:00:00', ['Pat'], ['Lee'], 11, 5), G('g2', '2026-01-05T10:00:00', ['Pat'], ['Lee'], 11, 7)];
assert.deepStrictEqual(W.wrappedYears(two), [2026, 2025]);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2026-01-20T12:00:00')), 2025);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2026-02-01T12:00:00')), 2026);
assert.strictEqual(W.wrappedDefaultYear([], new Date('2026-05-01T12:00:00')), 2026);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2027-07-01T12:00:00')), 2026);

// No games that year: no cards, nothing thrown.
assert.deepStrictEqual(W.computeWrapped(two, { year: 2024 }).cards, []);
assert.deepStrictEqual(W.computeWrapped(null, { year: 2024 }).cards, []);

// A tiny league: ties for most games, streak dates, close games, rating climb.
const games = [
  G('g1', '2026-03-01T10:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 9, { EloDeltaA1: 6, EloDeltaA2: 4, EloDeltaB1: -5, EloDeltaB2: -5 }),
  G('g2', '2026-03-01T10:20:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 4, { EloDeltaA1: 3, EloDeltaA2: 3, EloDeltaB1: -3, EloDeltaB2: -3 }),
  G('g3', '2026-03-08T10:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 9, 11, { EloDeltaA1: -7, EloDeltaA2: -7, EloDeltaB1: 7, EloDeltaB2: 7 }),
  G('g4', '2026-03-08T10:20:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 15, 13, { EloDeltaA1: 4, EloDeltaA2: 4, EloDeltaB1: -4, EloDeltaB2: -4 }),
  G('g5', '2026-03-15T10:00:00', ['Pat'], ['Lee'], 11, 3, { EloDeltaA1: 2, EloDeltaB1: -2 }),
];
const league = W.computeWrapped(games, { year: 2026 });
const card = (r, key) => r.cards.find((c) => c.key === key);
assert.strictEqual(card(league, 'games').big, '5');
assert.strictEqual(card(league, 'games').line, 'games. 97 points, 4 players.');
assert.strictEqual(card(league, 'busiest').big, 'Mar 1'); // ties go to the earlier day
assert.strictEqual(card(league, 'most-games').big, 'Lee & Pat');
assert.strictEqual(card(league, 'most-games').line, '5 games each.');
assert.strictEqual(card(league, 'climber').big, 'Pat');
assert.strictEqual(card(league, 'climber').line, '+8 rating points this year.');
assert.strictEqual(card(league, 'duo').big, 'Kim & Pat');
assert.strictEqual(card(league, 'duo').line, '3–1 as partners.');
assert.strictEqual(card(league, 'close').big, '3'); // 11-9, 9-11, 15-13
assert.strictEqual(card(league, 'close').line, 'games. The longest went 15–13.');
assert.ok(!card(league, 'streak'), 'a 2-win run is too short for the league card');
assert.strictEqual(league.cards[league.cards.length - 1].key, 'outro');

const pat = W.computeWrapped(games, { year: 2026, player: 'Pat' });
assert.strictEqual(pat.player, 'Pat');
assert.strictEqual(card(pat, 'p-games').line, 'games in 2026: 4 wins, 1 loss.');
assert.strictEqual(card(pat, 'p-climb').big, '+8');
// Two runs of 2: the first one counts.
assert.strictEqual(card(pat, 'p-streak').line, 'wins in a row, on Mar 1.');
assert.strictEqual(card(pat, 'p-partner').big, 'Kim');
const lee = W.computeWrapped(games, { year: 2026, player: 'Lee' });
assert.strictEqual(card(lee, 'p-climb').big, '−7'); // -5 -3 +7 -4 -2
assert.strictEqual(card(lee, 'p-nemesis').big, 'Pat');
assert.strictEqual(card(lee, 'p-nemesis').line, 'You went 1–4 against them.');
// An unknown name falls back to the league.
assert.strictEqual(W.computeWrapped(games, { year: 2026, player: 'Nobody' }).player, null);

assert.strictEqual(W.wrappedOrdinal(1), '1st'); assert.strictEqual(W.wrappedOrdinal(12), '12th'); assert.strictEqual(W.wrappedOrdinal(23), '23rd');
assert.strictEqual(W.wrappedSigned(0.4), '0');
console.log('WRAPPED CORE TESTS PASSED');
