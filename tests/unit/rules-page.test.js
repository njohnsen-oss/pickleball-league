// Phase 27: what the Rules page says about the app must match the code, so a
// change to the scoring, ratings or brackets that forgets the page fails here.
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'rules.html'), 'utf8');
const main = html.slice(html.indexOf('<main>'), html.indexOf('</main>'));
const words = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const section = (id) => {
  const at = main.indexOf(`id="${id}"`);
  assert.ok(at !== -1, `the page has #${id}`);
  return words(main.slice(at, main.indexOf('</section>', at)));
};
const says = (id, re) => assert.ok(re.test(section(id)), `#${id} says ${re}`);

(async () => {
  const live = require(path.join(ROOT, 'js', 'live-score.js'));
  const bk = require(path.join(ROOT, 'js', 'bracket-engine.js'));
  const { DUPR_STYLE } = require(path.join(ROOT, 'js', 'dupr-style.js'));
  const core = await import('../../supabase/functions/league/core.js');

  // Live scoring: the order of serve as the page tells it, played on the engine.
  const setup = { format: 'Doubles', sideA: ['A Right', 'A Left'], sideB: ['B Right', 'B Left'], firstServingSide: 'A', target: 11, startedAt: 0 };
  const play = (taps, s = setup) => live.replayLiveGame(s, [...taps].map((t) => ({ result: t === 'P' ? 'Point' : 'Fault', at: 0 })));
  assert.strictEqual(play('').call, '0-0-2'); says('scoring', /Doubles starts at 0-0-2/);
  assert.deepStrictEqual([play('F').servingSide, play('F').serverNumber], ['B', 1], 'one server on the first turn');
  says('scoring', /only one server on its first turn/);
  // Side out: the player on the right serves first.
  assert.strictEqual(play('F').server, play('F').courts.B.right); says('order', /the player on the right serves first/);
  // A point: partners swap, same server.
  assert.strictEqual(play('FP').server, 'B Right'); assert.strictEqual(play('FP').courts.B.left, 'B Right');
  says('order', /Swap sides with your partner, and the same player serves again/);
  // First server loses: the partner serves from where they stand; then a side out.
  assert.strictEqual(play('FPF').server, 'B Left'); assert.deepStrictEqual(play('FPF').courts.B, play('FP').courts.B);
  assert.strictEqual(play('FPFF').servingSide, 'A');
  assert.deepStrictEqual(play('FP').courts.A, play('F').courts.A, 'the receiving side stays put'); says('order', /The receiving side stays put/);
  // Even: whoever started on the right is on the right. Odd: on the left.
  for (const [taps, court] of [['', 'right'], ['P', 'left'], ['PP', 'right'], ['PPP', 'left']]) assert.strictEqual(play(taps).courts.A[court], 'A Right', `${taps.length} points`);
  // Only the serving side scores, win by 2, two numbers in singles.
  assert.deepStrictEqual(play('F').scores, { A: 0, B: 0 }); says('scoring', /Only the serving side scores/);
  assert.strictEqual(live.LIVE_DEFAULT_TARGET, 11); says('scoring', /Games go to 11, win by 2/);
  const ten = 'P'.repeat(10) + 'F' + 'P'.repeat(10);
  assert.strictEqual(play(ten + 'P').over, false); assert.strictEqual(play(ten + 'PP').over, true);
  assert.strictEqual(play('', { ...setup, format: 'Singles', sideA: ['A'], sideB: ['B'] }).call, '0-0');

  // The games the scorer offers.
  const targets = [...fs.readFileSync(path.join(ROOT, 'live-game.html'), 'utf8').matchAll(/<button type="button" data-target="(\d+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(targets, ['11', '15', '21']); says('app', /Games go to 11, 15 or 21, win by 2/);

  // Log Game: any score up to 99 that isn't a tie.
  const log = (a, b) => core.validateGameInput('Singles', ['A'], ['B'], a, b);
  assert.deepStrictEqual(log(99, 3), { scoreA: 99, scoreB: 3 }); assert.deepStrictEqual(log(4, 3), { scoreA: 4, scoreB: 3 });
  assert.throws(() => log(100, 3)); assert.throws(() => log(7, 7));
  says('app', /any final score up to 99 that isn’t a tie/);

  // Ratings.
  assert.strictEqual(core.STARTING_ELO, 1000); says('ratings', /Everyone starts at 1000/);
  assert.strictEqual(core.SCORE_WEIGHT_MAX, 1.28);
  assert.ok(core.scoreEvidenceWeight(11, 3) < 1.28 && core.scoreEvidenceWeight(11, 2) === 1.28 && core.scoreEvidenceWeight(11, 0) === 1.28);
  says('ratings', /up to 28% more for a win by 9 or more/);
  assert.strictEqual(core.PROVISIONAL_MIN_GAMES, 8); says('ratings', /after 8 games/);
  assert.deepStrictEqual([DUPR_STYLE.MIN, DUPR_STYLE.MAX, DUPR_STYLE.HALF_LIFE_DAYS], [2, 8, 180]);
  says('ratings', /from 2\.0 to 8\.0/); says('ratings', /six months before the latest counts half/);

  // Brackets.
  assert.deepStrictEqual([bk.BRACKET_MAX_SINGLE, bk.BRACKET_MAX_ROUND_ROBIN], [32, 12]);
  says('formats', /Up to 32 teams/); says('formats', /up to 12 teams/);
  assert.throws(() => bk.checkGameScore(11, 10, 11)); assert.throws(() => bk.checkGameScore(9, 3, 11));
  assert.deepStrictEqual(bk.checkGameScore(12, 10, 11), { a: 12, b: 10 }); says('formats', /only takes a finished score/);

  // Every jump link has a section, every section a jump link, in page order.
  const jumps = [...main.matchAll(/<a href="#([a-z]+)">/g)].map((m) => m[1]);
  const sections = [...main.matchAll(/<section class="rules-section" id="([a-z]+)">/g)].map((m) => m[1]);
  assert.ok(jumps.length >= 10); assert.deepStrictEqual(jumps, sections);
  // The official rulebook is linked, on USA Pickleball's own site.
  assert.ok(/<a href="https:\/\/usapickleball\.org\/[^"]+" target="_blank" rel="noopener">official USA Pickleball rulebook<\/a>/.test(main));
  // Links into the app go to pages and sections that exist.
  for (const m of main.matchAll(/href="([a-z-]+\.html)(?:#([a-z-]+))?"/g)) {
    const file = path.join(ROOT, m[1]); assert.ok(fs.existsSync(file), m[1]);
    if (m[2]) assert.ok(fs.readFileSync(file, 'utf8').includes(`id="${m[2]}"`), `${m[1]} has #${m[2]}`);
  }
  // Pages people start from link here, and the offline page lists it.
  for (const f of ['index.html', 'live-game.html', 'settings.html', 'support.html']) assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes('href="rules.html'), `${f} links to the rules`);
  assert.ok(fs.readFileSync(path.join(ROOT, 'js', 'offline.js'), 'utf8').includes("['rules.html', 'Rules']"));
  console.log('RULES PAGE FACTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
