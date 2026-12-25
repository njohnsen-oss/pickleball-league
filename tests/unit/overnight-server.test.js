// Phase 31, the overnight check, in the league backend: plan limits that a
// hand-made request could step past, a Save sent again long after, notices
// after an undo, guessing league codes, and what may be saved in a bracket
// or as a date. On in-memory stores with a fake clock. Requests sent in the
// same moment are proven on a real Postgres before shipping (SUPABASE.txt
// part 15). Every name, email and passcode is made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const E = require('../../js/bracket-engine.js');
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const C = await import(path.join(ROOT, 'core.js'));

  let clock = Date.parse('2026-12-21T15:00:00Z');
  const now = () => new Date(clock);
  const users = [];
  const auth = { async getUser(token) { const u = users.find((x) => x.token === token); return u ? { id: u.id, email: u.email } : null; } };
  const stores = {};
  const handlers = {};
  const told = [];
  const env = { ADMIN_PASSCODE: 'admin-test-only', SCORER_PASSCODE: 'scorer-test-only' };
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env, now, sleep: async () => {}, auth, notify: (m) => told.push({ slug, ...m }) }));
  const store = createMemoryPlatformStore({ storeFor, users: () => users, now });
  const handle = createPlatform({ store, leagueHandler, auth, now });
  const post = (body, client) => handle({ method: 'POST', body: JSON.stringify(body), client: client || '203.0.113.9' });
  const get = (params, session) => handle({ method: 'GET', params, session });
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  async function person(name, plan) {
    const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email: name.toLowerCase().replace(' ', '.') + '@example.com', token: 'tok-' + users.length };
    users.push(u);
    await store.saveAccount(u.id, { label: name, compPlan: plan || null, trialStartedAt: plan === undefined ? null : new Date(clock - 60 * DAY).toISOString(), trialEndsAt: plan === undefined ? null : new Date(clock - 46 * DAY).toISOString() });
    return u;
  }
  const opal = await person('Opal Operator', 'club');
  const fw = store.seedLeague({ slug: 'freightwise', name: 'Test Founders', isPublic: true, compPlan: 'club', ownerUserId: opal.id });
  await store.addMembership(fw.id, opal.id, 'owner');
  const NAMES = ['Avery Stone', 'Blake Rivers', 'Casey Moore', 'Drew Hart'];
  async function league(who, slug) {
    const res = await post({ action: 'createLeague', session: who.token, name: slug, slug });
    assert.ok(res.ok, slug + ': ' + err(res));
    for (const name of NAMES) assert.ok(!(await post({ action: 'addPlayer', league: slug, session: who.token, name })).error);
    return res.league;
  }
  const snap = (taps, more) => ({ requestId: 'req-' + taps + '-' + clock, setup: { format: 'Doubles', sideA: NAMES.slice(0, 2), sideB: NAMES.slice(2), firstServingSide: 'A', target: 11, startedAt: clock }, events: Array.from({ length: taps }, (_, i) => ({ result: 'Point', at: clock + i, id: 't' + i })), saved: null, ...more });

  // ---- Free has no live scoring, however the game is sent ----
  const fay = await person('Fay Free', null);
  await league(fay, 'free-one');
  const live = (who, slug, g) => post({ action: 'pushLive', league: slug, session: who.token, live: g });
  ok(/Lite and up/.test(err(await live(fay, 'free-one', snap(0)))), 'a new game is refused');
  ok(/Lite and up/.test(err(await live(fay, 'free-one', snap(1)))), 'and one that starts with a point');
  ok(/Lite and up/.test(err(await live(fay, 'free-one', snap(11, { saved: { gameId: 'g1' } })))), 'and one that says it’s saved');
  ok((await get({ action: 'getLive', league: 'free-one' }, fay.token)).live === null, 'nothing got to the TV');
  // A game that was going when the plan ended can still be finished.
  const lee = await person('Lee Lite', 'lite');
  await league(lee, 'lite-one');
  const g1 = snap(0);
  ok((await live(lee, 'lite-one', g1)).ok, 'Lite starts one');
  await store.saveAccount(lee.id, { compPlan: null });
  ok((await live(lee, 'lite-one', { ...g1, events: snap(3).events })).ok, 'the plan ends: the same game goes on');
  ok(/Lite and up/.test(err(await live(lee, 'lite-one', snap(2)))), 'another one doesn’t start');

  // ---- A Save whose answer got lost, sent again later ----
  const cleo = await person('Cleo Club', 'club');
  await league(cleo, 'club-one');
  const as = (action, more) => post({ action, league: 'club-one', session: cleo.token, ...(more || {}) });
  const game = (id, a, b) => as('logGame', { requestId: id, date: new Date(clock).toISOString(), format: 'Doubles', sideAPlayers: NAMES.slice(0, 2), sideBPlayers: NAMES.slice(2), scoreA: a, scoreB: b });
  const news = () => told.filter((m) => m.slug === 'club-one').length;
  const first = await game('save-1', 11, 6);
  const count = async () => (await get({ action: 'getGames', league: 'club-one' }, cleo.token)).length;
  ok(first.game.GameId === 'g1' && news() === 1, 'saved, one notice');
  for (const [wait, words] of [[15 * MIN, '15 minutes'], [8 * DAY, 'a week']]) {
    clock += wait;
    const again = await game('save-1', 11, 6);
    ok(again.game.GameId === 'g1' && (await count()) === 1, `sent again after ${words}: still one game`);
    ok(again.leaderboard.length === 4 && again.leaderboard[0].GamesPlayed === 1, 'the answer has the standings, like the first one');
    ok(news() === 1, 'and no second notice');
  }
  // The number of an undone game goes to the next one, which is news too.
  await as('deleteGame', { gameId: 'g1' });
  const next = await game('save-2', 7, 11);
  ok(next.game.GameId === 'g1' && news() === 2, 'the game after an undo gets its notice');

  // ---- Dates that can’t be right ----
  const dated = (date) => as('logGame', { date, format: 'Singles', sideAPlayers: [NAMES[0]], sideBPlayers: [NAMES[1]], scoreA: 11, scoreB: 3 });
  ok(/too far back/.test(err(await dated('1899-01-01'))) && /too far back/.test(err(await dated('0202-12-20'))), 'a year that slipped');
  ok(/hasn't happened/.test(err(await dated(new Date(clock + 3 * DAY).toISOString()))), 'next week');
  ok(!(await dated(new Date(clock + 20 * 60 * MIN).toISOString())).error, 'tomorrow somewhere else is fine');
  ok(!(await dated('2019-05-01')).error, 'and so is an old game');
  ok(/too far back/.test(err(await as('editGame', { gameId: 'g1', date: '1999-12-31', format: 'Doubles', sideAPlayers: NAMES.slice(0, 2), sideBPlayers: NAMES.slice(2), scoreA: 11, scoreB: 3 }))), 'the same when a game is edited');

  // ---- What a bracket may hold ----
  const teams = [[NAMES[0], NAMES[1]], [NAMES[2], NAMES[3]]].map((players, i) => ({ id: 'e' + (i + 1), players, name: i ? '' : 'Net Gains', color: i ? '' : '#F25C43', teamId: i ? '' : 't1', rating: 1000 + i }));
  const good = () => E.createBracketFrom({ name: 'Friday cup', format: 'single', target: 11, bestOf: 1, finalBestOf: 3, counts: true }, teams);
  const kept = await as('createBracket', { bracket: good() });
  ok(kept.id === 'b1', 'a real one is saved: ' + err(kept));
  const bad = [
    ['a match name', (b) => { b.matches[0].id = 'm1"><b>'; }], ['a seed', (b) => { b.entrants[0].seed = '<b>1</b>'; }], ['a team id', (b) => { b.entrants[0].id = 'e1<'; }],
    ['a score', (b) => { b.matches[0].games = [{ a: '<b>', b: 3 }]; }], ['best of', (b) => { b.matches[0].bestOf = ['3']; }], ['a color', (b) => { b.entrants[0].color = 'red;x'; }],
    ['a winner', (b) => { b.matches[0].winner = 'c'; }], ['no games list', (b) => { b.matches[0].games = null; }], ['a player that isn’t a name', (b) => { b.entrants[0].players = [{}, 'x']; }],
    ['a round', (b) => { b.matches[0].round = -1; }], ['a target', (b) => { b.target = 'eleven'; }], ['a missing match', (b) => { b.matches[0] = null; }],
  ];
  for (const [what, spoil] of bad) { const b = good(); spoil(b); ok(/can’t be saved/.test(err(await as('createBracket', { bracket: b }))), what + ' is refused'); }
  const played = (await get({ action: 'getBracket', id: 'b1', league: 'club-one' }, cleo.token)).bracket;
  E.applyBracketGame(played, played.matches[0].id, { a: 11, b: 4, gameId: 'g1', requestId: 'r1' });
  ok(!(await as('updateBracket', { id: 'b1', version: 1, bracket: played })).error, 'a played match is saved');
  const { entrants, matches } = E.createBracketFrom({ name: 'All', format: 'roundrobin', target: 15, bestOf: 1, finalBestOf: 1, counts: false }, teams.concat({ id: 'e3', players: ['A B', 'C D'], name: '', color: '', teamId: '', rating: null }));
  ok(C.cleanBracketData({ name: 'All', format: 'roundrobin', entrants, matches }).data.status === 'active', 'a round robin with a pair and no rating too');

  // ---- Two brackets a month on Pro, and a refused one costs nothing ----
  const pia = await person('Pia Pro', 'pro');
  await league(pia, 'pro-one');
  const cup = (b) => post({ action: 'createBracket', league: 'pro-one', session: pia.token, bracket: b });
  ok(/no matches/.test(err(await cup({ ...good(), matches: [] }))) && (await store.bracketCount(pia.id, '2026-12')) === 0, 'one that can’t be made gives its spot back');
  ok(!(await cup(good())).error && !(await cup(good())).error, 'two are fine');
  const third = await cup(good());
  ok(/used 2 of 2/.test(err(third)) && third.upgrade.needs === 'club', 'the third is refused: ' + err(third));

  // ---- The free trial starts with the league, not before it ----
  const tess = await person('Tess Trial');
  const make = store.createLeague;
  store.createLeague = async () => { throw new Error('boom'); };
  ok(/boom/.test(err(await post({ action: 'createLeague', session: tess.token, name: 'First League' }))) && !(await store.account(tess.id)).trialStartedAt, 'a league that couldn’t be made leaves the trial unused');
  store.createLeague = make;
  const mine = await post({ action: 'createLeague', session: tess.token, name: 'First League' });
  ok(mine.ok && mine.league.plan === 'pro' && Boolean((await store.account(tess.id)).trialStartedAt), 'the first one that works starts it');

  // ---- Two joins in one moment: the loser is undone ----
  const joe = await person('Joe Joiner', null);
  const add = store.addMembership;
  store.addMembership = async () => { await add.call(store, fw.id, joe.id, 'player'); throw new Error('one too many'); };
  const code = (await store.leagueBySlug('club-one')).inviteCode;
  const lost = await post({ action: 'joinLeague', session: joe.token, code, playerName: 'Joe Joiner' });
  store.addMembership = add;
  ok(/lets you be in 1 league/.test(err(lost)), 'it says why: ' + err(lost));
  ok(!(await get({ action: 'getPlayers', league: 'club-one' }, cleo.token)).some((p) => p.Name === 'Joe Joiner'), 'and leaves no player behind');

  // The same with a player's own invite link: the player is free again for a new link.
  const jill = await person('Jill Joiner', null);
  const drew = (await get({ action: 'getPlayers', league: 'club-one' }, cleo.token)).find((p) => p.Name === 'Drew Hart');
  const link = await post({ action: 'createInvite', league: 'club-one', session: cleo.token, playerId: drew.PlayerId });
  assert.ok(link.code, 'a player invite: ' + err(link));
  store.addMembership = async () => { await add.call(store, fw.id, jill.id, 'player'); throw new Error('one too many'); };
  const lost2 = await post({ action: 'claimPlayer', league: 'club-one', session: jill.token, code: link.code });
  store.addMembership = add;
  ok(/lets you be in 1 league/.test(err(lost2)), 'it says why there too: ' + err(lost2));
  ok((await store.unclaimedPlayers((await store.leagueBySlug('club-one')).id)).some((p) => p.Name === 'Drew Hart'), 'and Drew’s player isn’t taken');

  // ---- Guessing league codes ----
  const guess = (i, client) => post({ action: 'previewInvite', code: 'ZZZZZ' + 'ABCDEFGH'[i] }, client);
  for (let i = 0; i < 5; i += 1) ok(/doesn’t work/.test(err(await guess(i, '198.51.100.7'))), 'wrong code ' + (i + 1));
  ok(/Too many wrong tries/.test(err(await guess(5, '198.51.100.7'))), 'then a wait');
  ok(/Too many wrong tries/.test(err(await post({ action: 'joinLeague', session: tess.token, code }, '198.51.100.7'))), 'for joining too');
  ok((await post({ action: 'previewInvite', code }, '198.51.100.8')).slug === 'club-one', 'someone else isn’t held up');
  clock += 3 * MIN;
  ok((await post({ action: 'previewInvite', code }, '198.51.100.7')).slug === 'club-one', 'and it ends after 2 minutes');
  ok((await post({ action: 'verifyAdmin', passcode: 'admin-test-only' }, '198.51.100.7')).wrongTriesToday === 0, 'Settings doesn’t call them passcode tries');

  // ---- One IPv6 network is one visitor ----
  ok(C.networkOf('2001:db8:aa:1::5') === C.networkOf('2001:0db8:00aa:0001:ffff:0:0:9') && C.networkOf('2001:db8:aa:1::5') !== C.networkOf('2001:db8:aa:2::5'), 'the first four groups count');
  ok(C.networkOf('::ffff:203.0.113.4') === '203.0.113.4' && C.networkOf('203.0.113.4') === '203.0.113.4' && C.networkOf('unknown') === 'unknown' && C.networkOf('::1') === '0:0:0:0::/64', 'other addresses');
  for (let i = 1; i <= 5; i += 1) await post({ action: 'verifyAdmin', passcode: 'wrong' }, '2001:db8:1:1::' + i);
  ok(/Too many wrong passcode/.test(err(await post({ action: 'verifyAdmin', passcode: 'wrong' }, '2001:db8:1:1:9::1'))), 'hopping inside it doesn’t reset the count');

  console.log(`OVERNIGHT SERVER TESTS PASSED (${checks} checks)`);
})().catch((e) => { console.error(e); process.exit(1); });
