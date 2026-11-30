// Phase 2 matchmaker rules, against the real roster ratings.
const assert = require('assert');
const M = require(__dirname + '/../../js/matchmaker.js');
const ratings = { 'Jamie Cole': 1435, 'Leah Hale': 1147, 'Nate Jordan': 1122, 'Sam Price': 1120, 'Jody Jarvis': 1018, 'Jamie Tate': 919, 'Max Arden': 873, 'Jesse Hart': 750, 'Alex Ford': 689 };
const all = Object.keys(ratings);
const play = (present, rounds, mode, courts = 1, format = 'Doubles', seed = 1) => {
  const r = M.makeRound({ present, ratings, courts, format, mode, rounds, seed });
  rounds.push(r);
  return r;
};
const out = [];

// 1. Everyone gets one game per round when it fits; no one appears twice.
{
  const r = M.makeRound({ present: all.slice(0, 8), ratings, courts: 2, format: 'Doubles', mode: 'balanced', rounds: [], seed: 7 });
  const names = r.games.flatMap((g) => g.a.concat(g.b));
  assert.strictEqual(r.games.length, 2); assert.strictEqual(new Set(names).size, 8); assert.strictEqual(r.sitOut.length, 0);
  out.push('8 players / 2 courts: 2 games, nobody twice');
}

// 2. Balanced beats a naive split: best-vs-worst gap stays small.
{
  const r = M.makeRound({ present: all.slice(0, 4), ratings, courts: 1, format: 'Doubles', mode: 'balanced', rounds: [], seed: 3 });
  const g = r.games[0];
  // Cole (1435) should be paired with the weakest of the four to balance.
  const caveTeam = g.a.includes('Jamie Cole') ? g.a : g.b;
  assert.ok(caveTeam.includes('Sam Price') || caveTeam.includes('Nate Jordan') || caveTeam.includes('Leah Hale'));
  // It must be the closest of the three possible pairings of these four.
  const [p, q, r2, s2] = all.slice(0, 4);
  const options = [[[p, q], [r2, s2]], [[p, r2], [q, s2]], [[p, s2], [q, r2]]].map(([x, y]) => Math.abs(M.mmWinChance(x, y, ratings) - 0.5));
  assert.ok(Math.abs(Math.abs(g.chanceA - 0.5) - Math.min(...options)) < 1e-9, 'picked the closest pairing');
  out.push(`4 players balanced: ${g.a.join(' & ')} vs ${g.b.join(' & ')} (${Math.round(g.chanceA * 100)}%)`);
}

// 3. Sit-outs rotate fairly: 9 players, 2 courts, 9 rounds -> everyone sits exactly once.
{
  const rounds = [];
  for (let i = 0; i < 9; i += 1) play(all, rounds, 'balanced', 2, 'Doubles', 100 + i);
  const sat = {}; all.forEach((n) => { sat[n] = 0; });
  rounds.forEach((r) => r.sitOut.forEach((n) => { sat[n] += 1; }));
  assert.ok(Object.values(sat).every((v) => v === 1), JSON.stringify(sat));
  out.push('9 players / 2 courts / 9 rounds: everyone sat out exactly once');
}

// 4. Rotate partners: 4 players, 3 rounds -> all three different partnerships.
{
  const rounds = [];
  const four = all.slice(0, 4);
  for (let i = 0; i < 3; i += 1) play(four, rounds, 'rotate', 1, 'Doubles', 50 + i);
  const pairs = new Set(rounds.flatMap((r) => r.games.flatMap((g) => [g.a.slice().sort().join('|'), g.b.slice().sort().join('|')])));
  assert.strictEqual(pairs.size, 6, 'six distinct partnerships over 3 rounds');
  out.push('4 players rotate: 3 rounds, every pairing once');
}

// 5. Balanced also avoids repeating tonight's partners when it can.
{
  const rounds = [];
  for (let i = 0; i < 4; i += 1) play(all.slice(0, 8), rounds, 'balanced', 2, 'Doubles', 200 + i);
  const meet = M.mmMeetings(rounds.flatMap((r) => r.games));
  const maxPartner = Math.max(...Object.values(meet.partners));
  assert.ok(maxPartner <= 2, 'no pair partnered more than twice in 4 rounds: ' + maxPartner);
  out.push(`8 players balanced, 4 rounds: max times with the same partner = ${maxPartner}`);
}

// 6. Odd counts: 5 players, 1 court -> 1 sits; 6 players, 2 courts -> doubles + singles; 3 players -> singles + 1 sits.
{
  const r5 = M.makeRound({ present: all.slice(0, 5), ratings, courts: 1, format: 'Doubles', mode: 'balanced', rounds: [], seed: 9 });
  assert.strictEqual(r5.games.length, 1); assert.strictEqual(r5.sitOut.length, 1);
  const r6 = M.makeRound({ present: all.slice(0, 6), ratings, courts: 2, format: 'Doubles', mode: 'balanced', rounds: [], seed: 9 });
  assert.deepStrictEqual(r6.games.map((g) => g.a.length + g.b.length).sort(), [2, 4]); assert.strictEqual(r6.sitOut.length, 0);
  const r3 = M.makeRound({ present: all.slice(0, 3), ratings, courts: 1, format: 'Doubles', mode: 'balanced', rounds: [], seed: 9 });
  assert.strictEqual(r3.games.length, 1); assert.strictEqual(r3.games[0].a.length, 1); assert.strictEqual(r3.sitOut.length, 1);
  const r1 = M.makeRound({ present: all.slice(0, 1), ratings, courts: 1, format: 'Doubles', mode: 'balanced', rounds: [], seed: 9 });
  assert.strictEqual(r1.games.length, 0);
  out.push('odd counts: 5→1 sits, 6 on 2 courts→doubles+singles, 3→singles+1 sits, 1→no game');
}

// 7. Singles format; random mode still never repeats tonight's opponent if avoidable.
{
  const rounds = [];
  const four = all.slice(0, 4);
  for (let i = 0; i < 3; i += 1) play(four, rounds, 'random', 2, 'Singles', 300 + i);
  const meet = M.mmMeetings(rounds.flatMap((r) => r.games));
  assert.ok(Math.max(...Object.values(meet.opponents)) === 1, JSON.stringify(meet.opponents));
  out.push('4 players singles random, 3 rounds: every opponent different');
}

// 8. Speed: 16 players on 4 courts.
{
  const names = Array.from({ length: 16 }, (_, i) => 'P' + i);
  const rr = {}; names.forEach((n, i) => { rr[n] = 800 + i * 40; });
  const t = Date.now();
  const r = M.makeRound({ present: names, ratings: rr, courts: 4, format: 'Doubles', mode: 'balanced', rounds: [], seed: 1 });
  const ms = Date.now() - t;
  assert.strictEqual(r.games.length, 4); assert.ok(ms < 1500, ms + 'ms');
  out.push(`16 players / 4 courts in ${ms} ms`);
}

console.log(out.join('\n') + '\nMATCHMAKER TESTS PASSED');
