// Phase 19: many leagues, roles and plan limits in the Supabase backend.
// Runs platform.js in front of the real league handler, on in-memory stores
// with a fake clock and a fake Supabase Auth. Names, emails and passcodes
// here are all made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';
const E = require(path.join(__dirname, '../../js/bracket-engine.js'));

function fakeAuth() {
  const users = [];
  const tokens = {};
  let n = 0;
  return {
    users,
    add(email) {
      const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email };
      users.push(u);
      const token = 'tok-' + (n += 1);
      tokens[token] = u.id;
      return { ...u, token };
    },
    async getUser(token) {
      const u = users.find((x) => x.id === tokens[token]);
      return u ? { id: u.id, email: u.email } : null;
    },
    async testSession(email) {
      const u = users.find((x) => x.email === email);
      const token = 'tok-' + (n += 1);
      tokens[token] = u.id;
      return { accessToken: token, refreshToken: 'ref-' + token, expiresAt: 4102444800, user: { id: u.id, email } };
    },
  };
}

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const PL = await import(path.join(ROOT, 'plans.js'));

  let clock = Date.parse('2026-12-21T15:00:00Z');
  const now = () => new Date(clock);
  const days = (d) => { clock += d * 24 * 60 * 60 * 1000; };
  const auth = fakeAuth();
  const stores = {};
  const handlers = {};
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {}, auth }));
  const pstore = createMemoryPlatformStore({ storeFor, users: () => auth.users, now });
  const handle = createPlatform({ store: pstore, leagueHandler, auth, now });
  const post = async (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.9' });
  const get = async (params, session) => handle({ method: 'GET', params, session });
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  // The founding league: public, comped Club, run with passcodes.
  pstore.seedLeague({ slug: 'freightwise', name: 'Test Founding League', isPublic: true, compPlan: 'club', ratingSystem: 'both' });
  for (const name of ['Avery Test', 'Blake Test', 'Casey Test', 'Drew Test']) {
    ok(!err(await post({ action: 'addPlayer', passcode: A, name })), 'passcode adds ' + name + ' with no league named');
  }
  ok((await get({ action: 'getLeaderboard' })).length === 4, 'a read with no league goes to the founding league, no sign-in');
  const fwGame = { action: 'logGame', passcode: S, date: now().toISOString(), format: 'Doubles', sideAPlayers: ['Avery Test', 'Blake Test'], sideBPlayers: ['Casey Test', 'Drew Test'], scoreA: 11, scoreB: 7 };
  ok(!err(await post(fwGame)), 'scorer passcode still logs a founding league game');
  const fwInfo = await post({ action: 'leagueInfo' });
  ok(fwInfo.plan === 'club' && fwInfo.comped && fwInfo.ratingSystem === 'both' && fwInfo.isDefault, 'the founding league is Club, comped, both ratings');

  // 1. A new account starts a league: private, 14 days of Pro, owner is a player.
  const owner = auth.add('owner@example.com');
  ok(/Sign in first/.test(err(await post({ action: 'createLeague', name: 'Tuesday Dinkers' }))), 'starting a league needs a sign-in');
  const made = await post({ action: 'createLeague', session: owner.token, name: 'Tuesday Dinkers', playerName: 'Owen Owner' });
  ok(made.ok && made.league.slug === 'tuesday-dinkers' && made.league.isPublic === false, 'new league is private with a short address');
  ok(made.league.plan === 'pro' && made.account.source === 'trial' && made.account.trialEndsAt, 'first league starts a 14-day Pro trial');
  ok(/^[A-Z2-9]{6}$/.test(made.league.inviteCode) && made.league.myRole === 'owner', 'owner sees the 6-character invite code');
  const L = 'tuesday-dinkers';
  const code = made.league.inviteCode;

  // 2. Private reads: only members (and the operator).
  ok(/private/.test(err(await get({ action: 'getLeaderboard', league: L }))), 'a private league hides its leaderboard from visitors');
  ok((await get({ action: 'getLeaderboard', league: L }, owner.token)).length === 1, 'the owner reads it (one player: themself)');
  const stranger = auth.add('stranger@example.com');
  ok(/private/.test(err(await get({ action: 'getPlayers', league: L }, stranger.token))), 'a signed-in non-member can’t read it either');
  ok((await post({ action: 'leagueInfo', league: L, session: stranger.token })).locked === true, 'league info for a non-member only says it’s locked');

  // 3. Passcodes never work outside the founding league.
  ok(/only work in the Pickleballers league/.test(err(await post({ action: 'addPlayer', league: L, passcode: A, name: 'Sneaky Test' }))), 'admin passcode refused in a new league');

  // 4. Joining with the code; join limits come from the person's own plan.
  const pat = auth.add('pat@example.com');
  const preview = await post({ action: 'previewInvite', code: code.toLowerCase() });
  ok(preview.name === 'Tuesday Dinkers', 'the code shows which league it is');
  const joined = await post({ action: 'joinLeague', session: pat.token, code, playerName: 'Pat Player' });
  ok(joined.ok && joined.league.myRole === 'player' && joined.account.joined === 1, 'Pat joins as a player');
  ok((await get({ action: 'getPlayers', league: L }, pat.token)).some((p) => p.Name === 'Pat Player'), 'a member reads the private league');
  await post({ action: 'createLeague', session: stranger.token, name: 'Other Club', playerName: 'Sol Stranger' });
  const other = await post({ action: 'leagueInfo', league: 'other-club', session: stranger.token });
  const blocked = await post({ action: 'joinLeague', session: pat.token, code: other.inviteCode, playerName: 'Pat Player' });
  ok(/lets you be in 1 league/.test(err(blocked)) && blocked.upgrade && blocked.upgrade.needs === 'pro', 'Free player can’t join a 2nd league (upgrade hint)');

  // 5. A player logs their own game; staff actions are refused.
  await post({ action: 'addPlayer', league: L, session: owner.token, name: 'Quinn Guest' });
  await post({ action: 'addPlayer', league: L, session: owner.token, name: 'Rory Guest' });
  const game = { action: 'logGame', league: L, date: now().toISOString(), format: 'Doubles', sideAPlayers: ['Owen Owner', 'Pat Player'], sideBPlayers: ['Quinn Guest', 'Rory Guest'], scoreA: 11, scoreB: 9 };
  ok(!err(await post({ ...game, session: pat.token })), 'a player logs a game they played in');
  ok(/owner, admins or scorers/.test(err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Nope Test' }))), 'a player can’t add players');

  // 6. Roles on Pro (the trial): scorer logs any game, can't add players.
  ok(!err(await post({ action: 'setMemberRole', league: L, session: owner.token, userId: pat.id, role: 'scorer' })), 'owner makes Pat a scorer');
  ok(!err(await post({ ...game, sideAPlayers: ['Quinn Guest', 'Owen Owner'], sideBPlayers: ['Rory Guest', 'Pat Player'], session: pat.token })), 'scorer logs a game');
  ok(/admin/.test(err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Nope Test' }))), 'scorer can’t add players');
  ok(/owner or an admin/.test(err(await post({ action: 'getMembers', league: L, session: pat.token }))), 'scorer can’t manage members');
  ok(!err(await post({ action: 'setMemberRole', league: L, session: owner.token, userId: pat.id, role: 'admin' })), 'owner makes Pat an admin');
  ok(!err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Sage Guest' })), 'admin adds a player');
  ok(/Only the owner/.test(err(await post({ action: 'setLeagueSettings', league: L, session: pat.token, isPublic: true }))), 'only the owner makes it public');

  // 7. Pro: live scoring on; brackets 2 a month across the owner's leagues.
  const live = { requestId: 'live-1', setup: { format: 'Doubles', sideA: ['Owen Owner', 'Pat Player'], sideB: ['Quinn Guest', 'Rory Guest'], firstServingSide: 'A', target: 11, startedAt: clock }, events: [], saved: null };
  ok((await post({ action: 'pushLive', league: L, session: owner.token, live, fresh: true })).ok, 'Pro league starts a live game');
  const bracket = () => E.createSingleElimination({ name: 'Cup', bestOf: 1 }, [{ players: ['Owen Owner', 'Pat Player'], name: 'O' }, { players: ['Quinn Guest', 'Rory Guest'], name: 'Q' }]);
  ok(!err(await post({ action: 'createBracket', league: L, session: owner.token, bracket: bracket() })), 'bracket 1 of 2');
  ok(!err(await post({ action: 'createBracket', league: L, session: owner.token, bracket: bracket() })), 'bracket 2 of 2');
  const third = await post({ action: 'createBracket', league: L, session: owner.token, bracket: bracket() });
  ok(/used 2 of 2 brackets/.test(err(third)) && third.upgrade.needs === 'club', '3rd bracket this month refused');
  ok((await post({ action: 'leagueInfo', league: L, session: owner.token })).usage.bracketsThisMonth === 2, 'usage shows 2 of 2');
  ok(!err(await post({ action: 'setLeagueSettings', league: L, session: owner.token, ratingSystem: 'pickle' })), 'Pro owner picks Pickle Rating');

  // 8. Pro runs up to 3 leagues.
  ok(!err(await post({ action: 'createLeague', session: owner.token, name: 'Second League' })), '2nd league');
  ok(!err(await post({ action: 'createLeague', session: owner.token, name: 'Third League' })), '3rd league');
  const fourth = await post({ action: 'createLeague', session: owner.token, name: 'Fourth League' });
  ok(/run 3 leagues/.test(err(fourth)) && fourth.upgrade.needs === 'club', '4th league refused on Pro');

  // 9. The trial ends: the league drops to Free.
  days(15);
  const free = await post({ action: 'leagueInfo', league: L, session: owner.token });
  ok(free.plan === 'free' && free.ratingSystem === 'elo' && free.savedRatingSystem === 'pickle', 'after 14 days: Free, Elo shown, choice remembered');
  const live2 = { ...live, requestId: 'live-2' };
  const liveRes = await post({ action: 'pushLive', league: L, session: owner.token, live: live2, fresh: true });
  ok(/Live scoring is on Lite and up/.test(err(liveRes)) && liveRes.upgrade.feature === 'liveScoring', 'Free league can’t start live scoring');
  ok(/Brackets|brackets/.test(err(await post({ action: 'createBracket', league: L, session: owner.token, bracket: bracket() }))), 'Free league can’t make brackets');
  ok(/paused/.test(err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Paused Test' }))), 'admin role is paused on Free');
  ok(/Pro and up/.test(err(await post({ action: 'setMemberRole', league: L, session: owner.token, userId: pat.id, role: 'scorer' }))), 'roles can’t be given on Free');
  ok(/Lite and up/.test(err(await post({ action: 'setLeagueSettings', league: L, session: owner.token, ratingSystem: 'both' }))), 'rating choice needs Lite');

  // 10. Player cap: Free is 12 active players.
  let count = (await get({ action: 'getPlayers', league: L }, owner.token)).length;
  while (count < 12) {
    ok(!err(await post({ action: 'addPlayer', league: L, session: owner.token, name: 'Filler ' + count })), 'player ' + (count + 1) + ' of 12');
    count += 1;
  }
  const thirteenth = await post({ action: 'addPlayer', league: L, session: owner.token, name: 'Filler Thirteen' });
  ok(/12 players/.test(err(thirteenth)) && thirteenth.upgrade.needs === 'lite', '13th player refused on Free');

  // 11. The operator's plan switcher.
  const op = auth.add('operator@example.com');
  ok(/operator/.test(err(await post({ action: 'opOverview', session: owner.token }))), 'not the operator: refused');
  await pstore.saveAccount(op.id, { isOperator: true, compPlan: 'club', isTest: true, label: 'Test Operator' });
  const ov = await post({ action: 'opOverview', session: op.token });
  ok(ov.accounts.length === auth.users.length && ov.leagues.length === 5, 'operator sees every account and league');
  ok(!err(await post({ action: 'opSetLeaguePlan', session: op.token, slug: L, plan: 'lite' })), 'operator sets the league to Lite');
  ok((await post({ action: 'leagueInfo', league: L, session: owner.token })).plan === 'lite', 'league is now Lite');
  ok(!err(await post({ action: 'addPlayer', league: L, session: owner.token, name: 'Filler Thirteen' })), 'Lite takes a 13th player');
  ok((await post({ action: 'pushLive', league: L, session: owner.token, live: live2, fresh: true })).ok, 'Lite starts a live game');
  ok(/paused/.test(err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Paused Test' }))), 'admin still paused on Lite (roles are Pro+)');
  ok(!err(await post({ action: 'opSetAccountPlan', session: op.token, userId: owner.id, plan: 'club' })), 'operator comps the owner Club');
  ok((await post({ action: 'leagueInfo', league: L, session: owner.token })).plan === 'club', 'owner’s Club lifts the league');
  ok(!err(await post({ action: 'addPlayer', league: L, session: pat.token, name: 'Back To Work' })), 'admin role works again on Club');
  ok(!err(await post({ action: 'opSetAccountPlan', session: op.token, userId: pat.id, plan: 'pro' })), 'operator gives Pat Pro');
  ok(!err(await post({ action: 'joinLeague', session: pat.token, code: other.inviteCode, playerName: 'Pat Player' })), 'Pat (Pro) joins a 2nd league');
  ok(!err(await post({ action: 'opSetRole', session: op.token, slug: 'other-club', userId: pat.id, role: 'scorer' })), 'operator makes Pat a scorer there');
  ok(/must be|Pick/.test(err(await post({ action: 'opSetAccountPlan', session: op.token, userId: pat.id, plan: 'gold' }))), 'unknown plan refused');

  // 12. Multi-league isolation: same names, separate leagues.
  ok(!err(await post({ action: 'addPlayer', league: 'other-club', session: stranger.token, name: 'Avery Test' })), 'same name in another league is fine');
  const fwGames = (await get({ action: 'getGames' })).length;
  const otherGames = (await get({ action: 'getGames', league: 'other-club' }, stranger.token)).length;
  ok(fwGames === 1 && otherGames === 0, 'games stay in their own league');

  // 13. Test sign-in: only with the flag, only for test accounts.
  ok(/only on the TEST/.test(err(await post({ action: 'testSignIn', userId: op.id }))), 'test sign-in off by default');
  ok((await post({ action: 'testAccounts' })).available === false, 'test account list hidden by default');
  pstore.setFlag('test_logins', true);
  ok(/isn’t a test account/.test(err(await post({ action: 'testSignIn', userId: owner.id }))), 'real accounts can’t be signed into');
  const ts = await post({ action: 'testSignIn', userId: op.id });
  ok(ts.session && (await post({ action: 'myAccount', session: ts.session.accessToken })).isOperator, 'test operator signs in with no email or password');
  ok((await post({ action: 'testAccounts' })).accounts.length === 1, 'only test accounts are listed');

  // 14. Plan helpers.
  ok(PL.effectiveRole('scorer', 'lite') === null && PL.effectiveRole('scorer', 'pro') === 'scorer' && PL.effectiveRole('owner', 'free') === 'admin', 'effective roles');
  ok(PL.lowestPlanWith('liveScoring') === 'lite' && PL.lowestPlanWith('brackets') === 'pro' && PL.lowestPlanWith('roles') === 'pro', 'upgrade targets');
  ok(PL.accountPlan({ compPlan: 'lite', trialEndsAt: new Date(clock + 1000).toISOString() }, clock) === 'pro', 'trial beats a lower comp');

  console.log(`PASS plans backend: ${checks} checks`);
})().catch((e) => { console.error(e); process.exit(1); });
