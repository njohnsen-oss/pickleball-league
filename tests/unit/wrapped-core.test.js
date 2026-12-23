// Phase 13 and 21: Wrapped numbers (js/wrapped-core.js) and drawing
// (js/wrapped-cards.js) on small made-up leagues.
const assert = require('assert');
const W = require('../../js/wrapped-core.js');
const C = require('../../js/wrapped-cards.js');
const all = require('../fixtures/games-all.json');

const G = (id, date, a, b, sa, sb, deltas = {}) => ({
  GameId: id, Date: date, Format: a.length === 2 ? 'Doubles' : 'Singles',
  SideA_Player1: a[0], SideA_Player2: a[1] || '', SideB_Player1: b[0], SideB_Player2: b[1] || '',
  ScoreA: sa, ScoreB: sb, Winner: sa > sb ? 'A' : 'B', ...deltas,
});
const card = (cards, key) => cards.find((c) => c.key === key);
const keys = (cards) => cards.map((c) => c.key).join();

// Which year opens: last year all through January, else the newest year.
const two = [G('g1', '2025-06-01T10:00:00', ['Pat'], ['Lee'], 11, 5), G('g2', '2026-01-05T10:00:00', ['Pat'], ['Lee'], 11, 7)];
assert.deepStrictEqual(W.wrappedYears(two), [2026, 2025]);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2026-01-20T12:00:00')), 2025);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2026-02-01T12:00:00')), 2026);
assert.strictEqual(W.wrappedDefaultYear([], new Date('2026-05-01T12:00:00')), 2026);
assert.strictEqual(W.wrappedDefaultYear(two, new Date('2027-07-01T12:00:00')), 2026);

// No games in the span: no cards, nothing thrown.
assert.deepStrictEqual(W.wrappedStory(W.wrappedStats(two, 2024), null), []);
assert.deepStrictEqual(W.wrappedStory(W.wrappedStats(null, 2024), 'Pat'), []);

// Everyone sees the league's clock: 12:01 AM UTC is still Tuesday evening in Nashville.
assert.strictEqual(W.wrappedWallClock([{ Date: '2026-12-16T00:01:00.000Z' }])[0].Date, '2026-12-15T18:01:00');
assert.strictEqual(W.wrappedWallClock([{ Date: '2026-07-01T04:30:00.000Z' }])[0].Date, '2026-06-30T23:30:00');
assert.strictEqual(W.wrappedWallClock([{ Date: 'nope' }])[0].Date, 'nope');

// ---- A tiny league's year ----
const games = [
  G('g1', '2026-03-01T10:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 9, { EloDeltaA1: 6, EloDeltaA2: 4, EloDeltaB1: -5, EloDeltaB2: -5 }),
  G('g2', '2026-03-01T10:20:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 4, { EloDeltaA1: 3, EloDeltaA2: 3, EloDeltaB1: -3, EloDeltaB2: -3 }),
  G('g3', '2026-03-08T10:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 9, 11, { EloDeltaA1: -7, EloDeltaA2: -7, EloDeltaB1: 7, EloDeltaB2: 7 }),
  G('g4', '2026-03-08T10:20:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 15, 13, { EloDeltaA1: 4, EloDeltaA2: 4, EloDeltaB1: -4, EloDeltaB2: -4 }),
  G('g5', '2026-03-15T10:00:00', ['Pat'], ['Lee'], 11, 3, { EloDeltaA1: 2, EloDeltaB1: -2 }),
];
const year = W.wrappedStats(games, 2026);
const league = W.wrappedStory(year, null, { league: 'Tiny' });
assert.strictEqual(card(league, 'title').kicker, 'Tiny');
assert.strictEqual(card(league, 'games').big.n, 5);
assert.strictEqual(card(league, 'games').text, '97 points and 4 players');
assert.strictEqual(card(league, 'busiest').head, '2 games on Mar 1'); // ties go to the earlier day
assert.strictEqual(card(league, 'most-games').head, 'Lee & Pat\n5 each');
assert.strictEqual(card(league, 'climber').head, 'Pat rose 8 points');
assert.strictEqual(card(league, 'duo').head, 'Kim & Pat\n3–1');
assert.strictEqual(card(league, 'close').head, '3 games were that close'); // 11-9, 9-11, 15-13
assert.strictEqual(card(league, 'close').rows[0].who, 'Pat & Kim over Lee & Sam'); // the longest first
assert.ok(!card(league, 'streak'), 'a 2-win run is too short for the league card');
assert.strictEqual(league[league.length - 1].key, 'end');
assert.ok(!card(W.wrappedStory(year, null, { rating: false }), 'climber'), 'no rating cards when the league hides that rating');

const pat = W.wrappedStory(year, 'Pat');
assert.strictEqual(card(pat, 'games').alt, '4 won, 1 lost');
assert.deepStrictEqual(card(pat, 'games').balls, ['on', 'on', 'off', 'on', 'on']);
assert.deepStrictEqual(card(pat, 'rating').big, { n: 8, pre: '+' });
assert.strictEqual(card(pat, 'rating').text, 'Your high point was +9 on Mar 1');
assert.strictEqual(card(pat, 'streak').text, 'Mar 1'); // two runs of 2: the first one counts
assert.strictEqual(card(pat, 'partners').head, 'Best with Kim\n3–1');
// 3 wins and no losses is a better duo than 4 wins and 2 losses.
const pairGames = (n, a, b, won, from) => Array.from({ length: n }, (_, k) =>
  G(`p${from + k}`, `2026-06-0${from + k}T17:00:00`, a, b, won ? 11 : 5, won ? 5 : 11));
const duoYear = W.wrappedStats([
  ...pairGames(4, ['Pat', 'Kim'], ['Lee', 'Sam'], true, 1), ...pairGames(2, ['Pat', 'Kim'], ['Lee', 'Sam'], false, 5),
  ...pairGames(3, ['Pat', 'Sam'], ['Lee', 'Kim'], true, 7),
], 2026);
assert.strictEqual(card(W.wrappedStory(duoYear, null), 'duo').head, 'Pat & Sam\n3–0');
// Partners level at the top share the headline, so nobody is left out.
const mixed = W.wrappedStats([
  G('m1', '2026-05-05T17:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 11, 5),
  G('m2', '2026-05-05T17:20:00', ['Pat', 'Lee'], ['Kim', 'Sam'], 11, 6),
  G('m3', '2026-05-05T17:40:00', ['Pat', 'Sam'], ['Kim', 'Lee'], 7, 11),
], W.wrappedNightSpan('2026-05-05'));
assert.strictEqual(card(W.wrappedStory(mixed, 'Pat'), 'partners').head, 'Unbeaten with 2 partners');
assert.strictEqual(card(W.wrappedStory(mixed, 'Sam'), 'partners').head, 'Most often with Kim'); // no wins with anyone
const lee = W.wrappedStory(year, 'Lee');
assert.deepStrictEqual(card(lee, 'rating').big, { n: 7, pre: '−' }); // -5 -3 +7 -4 -2
assert.strictEqual(card(lee, 'rivals').head, 'Pat took 4 of 5 from you');
assert.deepStrictEqual(W.wrappedStory(year, 'Nobody'), []);

// Nicknames: one each, and the best record is always the one to beat.
const nicks = W.wrappedNicknames(W.wrappedStats(all, 2026));
assert.strictEqual(nicks['Jamie Cole'].title, 'The one to beat');
assert.strictEqual(nicks['Jody Jarvis'].title, 'Always on court');
assert.ok(Object.values(nicks).every((n) => C.WR_ICONS[n.icon]), 'every nickname has an icon');

// Players who share a first name get an initial; a full clash gets full names.
assert.deepStrictEqual(W.wrappedShortNames(['Jamie Cole', 'Jamie Tate', 'Sam Price']), { 'Jamie Cole': 'Jamie C', 'Jamie Tate': 'Jamie T', 'Sam Price': 'Sam' });
assert.deepStrictEqual(W.wrappedShortNames(['Jo Tate', 'Jo Todd']), { 'Jo Tate': 'Jo Tate', 'Jo Todd': 'Jo Todd' });

// ---- A league night, rally by rally ----
// 'A' and 'B': that side's server scored. '.': the serve was lost.
const rallies = (server, plan) => {
  let side = 'A'; let a = 0; let b = 0;
  return plan.split('').map((c, i) => {
    if (c !== '.') { side = c; if (c === 'A') a += 1; else b += 1; }
    const row = { Seq: i + 1, ElapsedSec: (i + 1) * 20, ServingSide: side, Server: server[side], Result: c === '.' ? 'Fault' : 'Point', ScoreA: a, ScoreB: b };
    if (c === '.') side = side === 'A' ? 'B' : 'A';
    return row;
  });
};
const comeback = rallies({ A: 'Pat', B: 'Lee' }, '.BBBBBBBBBB.AAAAAAAAAAAA'); // 0-10, then 12 straight
const night = [
  { ...G('n1', '2026-11-05T17:00:00', ['Pat', 'Kim'], ['Lee', 'Sam'], 12, 10), RallyCount: comeback.length, DurationSec: 480 },
  { ...G('n2', '2026-11-05T17:20:00', ['Pat', 'Sam'], ['Lee', 'Kim'], 11, 2) },
  { ...G('n3', '2026-11-05T17:40:00', ['Lee', 'Sam'], ['Kim', 'Ash'], 11, 7) },
];
assert.deepStrictEqual(W.wrappedNights(night.concat(games)).map((n) => `${n.key} ${n.games}`), ['2026-11-05 3'], 'two games on a date are not a league night');
assert.strictEqual(W.wrappedNightSpan('2026-02-31'), null);
assert.strictEqual(W.wrappedNightSpan('tonight'), null);
const n = W.wrappedStats(night, W.wrappedNightSpan('2026-11-05'));
assert.strictEqual(n.span.noun, 'night');
assert.strictEqual(W.wrappedStats([G('m1', '2026-11-07T09:00:00', ['Pat'], ['Lee'], 11, 2)], W.wrappedNightSpan('2026-11-07')).span.noun, 'day', 'a morning is not a night');
assert.deepStrictEqual(W.wrappedRallyIds(n), ['n1'], 'only live-scored games have a rally log');
W.wrappedAddRallies(n, { n1: comeback });
assert.strictEqual(n.live.games, 1);
assert.strictEqual(n.live.scored, 22);
assert.strictEqual(n.live.players.Pat.run, 12);
assert.strictEqual(n.live.players.Pat.clutch, 10, 'points scored while the other side sat on game point');
assert.strictEqual(n.live.players.Pat.closed, 1);
const patNight = W.wrappedStory(n, 'Pat');
assert.strictEqual(card(patNight, 'games').head, '2 of 3 games\n2–0 and +11');
assert.deepStrictEqual(card(patNight, 'games').slots.map((x) => x.result), ['W', 'W', null]);
assert.strictEqual(card(patNight, 'tape').head, 'Down 0–10\nYou won it 12–10');
assert.strictEqual(card(patNight, 'tape').kicker, '5:00 PM with Kim');
const leeNight = W.wrappedStory(n, 'Lee');
assert.strictEqual(card(leeNight, 'tape').head, 'Up 10–0\nIt ended 10–12');
const whole = W.wrappedStory(n, null, { league: 'Tiny' });
assert.strictEqual(card(whole, 'title').name, 'Nov 5');
assert.strictEqual(card(whole, 'scores').rows.length, 3);
// A log that no longer matches the saved score (the game was edited) is left out.
const edited = W.wrappedStats([{ ...night[0], ScoreA: 11, ScoreB: 9 }], W.wrappedNightSpan('2026-11-05'));
assert.strictEqual(W.wrappedAddRallies(edited, { n1: comeback }).live, null);
// Rallies kept on the phone in short form read back the same.
assert.deepStrictEqual(W.wrappedAddRallies(W.wrappedStats(night, n.span), { n1: W.wrappedSqueeze(comeback) }).live.players, n.live.players);
assert.strictEqual(W.wrappedTarget({ A: 12, B: 10 }), 11);
assert.strictEqual(W.wrappedTarget({ A: 15, B: 9 }), 15);
assert.strictEqual(W.wrappedTarget({ A: 21, B: 19 }), 21);

// ---- Drawing: every card of every story comes out whole, and with no
// punctuation (Noah's rule). Inside a number is fine: 1.14, 2,339, 5:18. ----
const words = (html) => html.replace(/<[^>]*>/g, '\n').replace(/&amp;/g, '&').replace(/&#39;/g, '’').replace(/&(lt|gt|quot);/g, '');
const punctuated = (text) => /[.,:;!?…—]/.test(text.replace(/(\d)[.,:](?=\d)/g, '$1'));
assert.ok(punctuated('Won by 2.') && punctuated('Pat: 3') && !punctuated('1.14 points in 2,339 at 5:18 PM'));
const tones = C.wrappedTones(all);
let drawn = 0;
[W.wrappedStats(all, 2026), n].concat(W.wrappedNights(all).map((x) => W.wrappedStats(all, W.wrappedNightSpan(x.key)))).forEach((s) => {
  [null].concat(s.roster.map((p) => p.name)).forEach((who) => {
    const cards = W.wrappedStory(s, who);
    assert.strictEqual(new Set(keys(cards).split(',')).size, cards.length, `card keys are unique for ${who}`);
    cards.forEach((c, i) => {
      const html = C.wrCard(c, i, cards.length, tones[who] || C.WR_LEAGUE_TONE, '');
      assert.ok(!/undefined|NaN|null|Infinity/.test(html), `${who || 'league'} ${s.span.key} ${c.key}: ${html.slice(0, 200)}`);
      assert.ok(!punctuated(words(html)), `${who || 'league'} ${s.span.key} ${c.key} has punctuation: ${words(html).replace(/\n+/g, ' | ')}`);
      drawn += 1;
    });
  });
});
assert.ok(drawn > 500, String(drawn));
assert.ok(Object.values(nicks).every((x) => !punctuated(x.title)));
// Names are text, never HTML.
const bad = '<img src=x onerror=1>';
const evil = W.wrappedStats([G('x', '2026-03-01T10:00:00', [bad], ['Pat'], 11, 9)], 2026);
W.wrappedStory(evil, bad).concat(W.wrappedStory(evil, null)).forEach((c, i) => assert.ok(!C.wrCard(c, i, 9, C.WR_LEAGUE_TONE, '').includes('<img')));
// A player's color comes from when they first showed up, so it never moves.
assert.deepStrictEqual(C.wrappedTones(all)['Jamie Cole'], C.wrappedTones(all.concat(G('new', '2026-12-01T10:00:00', ['New Person'], ['Jamie Cole'], 11, 1)))['Jamie Cole']);

assert.strictEqual(W.wrappedOrdinal(1), '1st'); assert.strictEqual(W.wrappedOrdinal(12), '12th'); assert.strictEqual(W.wrappedOrdinal(23), '23rd');
assert.strictEqual(W.wrappedSigned(0.4), '0');
console.log('WRAPPED CORE TESTS PASSED');
