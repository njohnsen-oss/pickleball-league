// Phase 24: leagues past a plan's limits wait read-only (a downgrade, a
// trial that ended), owners hand a league to someone who accepts it, and
// The founding league never closes. Same set-up as plans-backend.test.js: platform.js
// in front of the real league handler, in memory, with a fake clock. Every
// name, email and passcode is made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const PL = await import(path.join(ROOT, 'plans.js'));

  let clock = Date.parse('2026-12-01T15:00:00Z');
  const now = () => new Date(clock);
  const days = (d) => { clock += d * 24 * 60 * 60 * 1000; };
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  // A fresh world per part, so one part's leagues never help another's.
  function world() {
    const users = [];
    const tokens = {};
    const auth = {
      async getUser(token) { const u = users.find((x) => x.id === tokens[token]); return u ? { id: u.id, email: u.email } : null; },
      async deleteUser(id) { users.splice(users.findIndex((u) => u.id === id), 1); },
    };
    const stores = {};
    const handlers = {};
    const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
    const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {}, auth }));
    const pstore = createMemoryPlatformStore({ storeFor, users: () => users, now });
    const handle = createPlatform({ store: pstore, leagueHandler, auth, now });
    const post = async (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.9' });
    const w = {
      pstore, post, storeFor,
      get: async (params, session) => handle({ method: 'GET', params, session }),
      person(name, plan) {
        const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email: name.toLowerCase().replace(/ /g, '.') + '@example.com' };
        users.push(u);
        tokens['tok-' + u.id] = u.id;
        const p = { ...u, name, token: 'tok-' + u.id };
        return plan ? pstore.saveAccount(u.id, { compPlan: plan }).then(() => p) : Promise.resolve(p);
      },
      async league(owner, name) {
        const res = await post({ action: 'createLeague', session: owner.token, name, playerName: owner.name });
        assert.ok(res.ok, 'set-up: ' + err(res));
        return res.league;
      },
      async join(person, league) {
        const res = await post({ action: 'joinLeague', session: person.token, code: league.inviteCode, playerName: person.name });
        assert.ok(res.ok, 'set-up: ' + err(res));
      },
      game: (person, slug, extra) => post({ action: 'logGame', league: slug, session: person.token, date: now().toISOString(), format: 'Singles', sideAPlayers: [person.name], sideBPlayers: ['Gus Guest'], scoreA: 11, scoreB: 5, ...extra }),
      info: (slug, person) => post({ action: 'leagueInfo', league: slug, session: person && person.token }),
      me: (person) => post({ action: 'myAccount', session: person.token }),
      plan: (person, plan) => pstore.saveAccount(person.id, { compPlan: plan }),
    };
    return w;
  }
  const opens = (acct) => acct.leagues.filter((l) => !l.readOnly).map((l) => l.slug).sort().join(' ');

  // ---- 1. A trial ends with three leagues running ----
  {
    const w = world();
    const olive = await w.person('Olive Owner');
    const leagues = {};
    for (const [slug, name] of [['one', 'One League'], ['two', 'Two League'], ['three', 'Three League']]) {
      leagues[slug] = await w.league(olive, name);
      await w.post({ action: 'addPlayer', league: leagues[slug].slug, session: olive.token, name: 'Gus Guest' });
    }
    ok(!err(await w.game(olive, 'one-league')), 'a game in One');
    days(1);
    ok(!err(await w.game(olive, 'two-league')), 'a later game in Two');

    let me = await w.me(olive);
    ok(me.source === 'trial' && opens(me) === 'one-league three-league two-league', 'on the trial all three are open');
    ok(me.picks.run && me.picks.run.from === me.trialEndsAt && me.picks.run.slots === 1 && me.picks.run.planLabel === 'Free', 'the page can warn ahead: Free runs 1 once the trial ends');
    ok(me.picks.run.leagues.filter((l) => l.open).map((l) => l.slug).join() === 'two-league', 'without a pick, the last one played in would stay');

    // Being scored when the trial ends: it can finish.
    clock = Date.parse(me.trialEndsAt) - 30 * 60 * 1000;
    const live = { requestId: 'live-one', setup: { format: 'Singles', sideA: ['Olive Owner'], sideB: ['Gus Guest'], firstServingSide: 'A', target: 11, startedAt: clock }, events: [], saved: null };
    const pushed = await w.post({ action: 'pushLive', league: 'one-league', session: olive.token, live, fresh: true });
    ok(pushed.ok, 'a live game starts in One during the trial');
    clock += 60 * 60 * 1000;
    const tapped = { ...live, events: [{ t: 'P', at: clock }] };
    ok((await w.info('one-league', olive)).readOnly === true, 'trial over: One is read-only on the next visit, with nothing run by hand');
    ok((await w.info('two-league', olive)).readOnly === false, 'Two, the last one played in, stays open');
    ok((await w.info('three-league', olive)).readOnly === true, 'Three is read-only');
    const push2 = await w.post({ action: 'pushLive', league: 'one-league', session: olive.token, live: tapped, baseVersion: pushed.version });
    ok(!err(push2), 'the live game in One keeps scoring: ' + err(push2));
    ok(/read-only/.test(err(await w.post({ action: 'pushLive', league: 'one-league', session: olive.token, live: { ...live, requestId: 'live-new' }, fresh: true }))) , 'a new live game doesn’t start there');
    ok(!err(await w.game(olive, 'one-league', { requestId: 'live-one' })), 'and the running game can be saved');

    // Closed: everything can be seen, nothing changed.
    ok(/read-only/.test(err(await w.game(olive, 'one-league'))), 'no new games in a closed league');
    ok(/read-only/.test(err(await w.game(olive, 'one-league', { requestId: 'something-else' }))), 'a save that isn’t the running game is refused');
    ok(/read-only/.test(err(await w.post({ action: 'addPlayer', league: 'one-league', session: olive.token, name: 'Nia New' }))), 'no new players');
    ok(/read-only/.test(err(await w.post({ action: 'createPoll', league: 'one-league', session: olive.token, date: '2026-12-30', startTime: '18:00', minutes: 60 }))), 'no new polls');
    ok((await w.post({ action: 'getPolls', league: 'one-league', session: olive.token })).canCreate === false && (await w.post({ action: 'getPolls', league: 'two-league', session: olive.token })).canCreate === true, 'and the page doesn’t offer to ask');
    ok(/read-only/.test(err(await w.post({ action: 'checkIn', league: 'one-league', session: olive.token }))), 'no check-in');
    ok((await w.get({ action: 'getGames', league: 'one-league' }, olive.token)).length === 2 && (await w.get({ action: 'getLeaderboard', league: 'one-league' }, olive.token)).length === 2, 'history and leaderboard still open');
    const closed = await w.info('one-league', olive);
    ok(closed.features.wrapped === true && closed.plan === 'free' && closed.features.liveScoring === false, 'Wrapped stays open in a closed league');
    ok((await w.info('two-league', olive)).features.wrapped === false, 'the open league is an ordinary Free league');
    const joiner = await w.person('Jo Joiner');
    ok(/read-only/.test(err(await w.post({ action: 'joinLeague', session: joiner.token, code: leagues.one.inviteCode, playerName: 'Jo Joiner' }))), 'nobody new joins a closed league');

    // The owner picks another one: once right away, then every 30 days.
    me = await w.me(olive);
    ok(opens(me) === 'two-league' && me.picks.run.from === null && me.picks.run.nextPickAt === null, 'the automatic choice can be changed straight away');
    ok(/at least one/.test(err(await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: [] }))), 'an empty pick is refused');
    ok(/1 league or fewer/.test(err(await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['one-league', 'two-league'] }))), 'two leagues on Free is refused');
    ok(/isn’t one you can pick/.test(err(await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['freightwise'] }))), 'a league that isn’t theirs is refused');
    const picked = await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['one-league'] });
    ok(picked.ok && opens(picked.account) === 'one-league', 'the owner’s pick wins');
    ok(!err(await w.game(olive, 'one-league')) && /read-only/.test(err(await w.game(olive, 'two-league'))), 'One takes games again, Two doesn’t');
    const again = await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['two-league'] });
    ok(/less than 30 days ago/.test(err(again)) && again.upgrade.needs === 'pro', 'switching back right away is refused');
    ok(!err(await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['one-league'] })), 'saving the same pick again is fine');
    days(31);
    ok(opens((await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['two-league'] })).account) === 'two-league', 'after 30 days they can switch');

    // Upgrading brings every league back as it was.
    await w.plan(olive, 'pro');
    me = await w.me(olive);
    ok(opens(me) === 'one-league three-league two-league' && !me.picks.run, 'Pro again: all three open, nothing to pick');
    ok((await w.get({ action: 'getGames', league: 'one-league' }, olive.token)).length === 3, 'no game was lost');
    await w.plan(olive, null);
    me = await w.me(olive);
    ok(opens(me) === 'one-league' && me.picks.run.nextPickAt === null, 'the next downgrade starts over: last played stays, old picks are forgotten');
    ok(/nothing to pick/.test(err(await w.post({ action: 'keepLeagues', session: joiner.token, kind: 'run', leagues: ['x'] }))), 'someone inside their limits has nothing to pick');
  }

  // ---- 2. A pick made before the trial ends ----
  {
    const w = world();
    const olive = await w.person('Olive Owner');
    await w.league(olive, 'One League');
    await w.league(olive, 'Two League');
    await w.post({ action: 'addPlayer', league: 'two-league', session: olive.token, name: 'Gus Guest' });
    await w.game(olive, 'two-league');
    ok(!err(await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['two-league'] })), 'picks ahead');
    const res = await w.post({ action: 'keepLeagues', session: olive.token, kind: 'run', leagues: ['one-league'] });
    ok(res.ok && opens(res.account) === 'one-league two-league', 'can change it freely; both stay open until the trial ends');
    days(15);
    ok(opens(await w.me(olive)) === 'one-league', 'the pick decides, not the last game');
  }

  // ---- 3. Club to Pro, comped leagues, and the founding league ----
  {
    const w = world();
    const fw = w.pstore.seedLeague({ slug: 'freightwise', name: 'Test Founding League', isPublic: true, compPlan: 'club', ratingSystem: 'both' });
    const nell = await w.person('Nell Runner', 'club');
    await w.pstore.addMembership(fw.id, nell.id, 'owner');
    fw.ownerUserId = nell.id;
    w.pstore.db.leagues[0].ownerUserId = nell.id;
    let me = await w.me(nell);
    ok(me.plan === 'club' && me.source === 'comp' && me.maxOwned === null && me.maxJoined === null && me.compUntil === null, 'a Club account runs and joins any number, with no end date');
    for (const n of ['A', 'B', 'C', 'D']) await w.league(nell, 'League ' + n);
    ok(opens(await w.me(nell)).split(' ').length === 5, 'Club: the founding league and four more, all open');
    await w.pstore.saveAccount(nell.id, { trialEndsAt: now().toISOString(), compPlan: 'pro' });
    days(1);
    me = await w.me(nell);
    ok(opens(me).split(' ').length === 3 && /freightwise/.test(opens(me)), 'down to Pro: the founding league and two more');
    ok(me.picks.run.slots === 2 && me.picks.run.leagues.length === 4 && me.picks.run.always.join() === 'Test Founding League', 'the founding league isn’t up for picking, it always stays');
    await w.plan(nell, null);
    me = await w.me(nell);
    ok(opens(me) === 'freightwise', 'down to Free: only the founding league is left open');
    ok(/always stay open/.test(err(await w.post({ action: 'keepLeagues', session: nell.token, kind: 'run', leagues: ['league-a'] }))), 'it uses the one spot');
    ok(!err(await w.post({ action: 'addPlayer', passcode: A, name: 'Pia Player' })), 'the founding league works as always with its passcode');
    w.pstore.db.leagues[0].compPlan = null;
    await w.pstore.saveAccount(nell.id, { settledPlan: 'club' });
    ok(opens(await w.me(nell)) === 'freightwise', 'even with its own Club plan removed, the founding league never closes');
    const op = await w.person('Oz Operator', 'club');
    await w.pstore.saveAccount(op.id, { isOperator: true });
    const ov = await w.post({ action: 'opSetLeaguePlan', session: op.token, slug: 'league-a', plan: 'lite' });
    ok(ov.leagues.find((l) => l.slug === 'league-a').readOnly === false && ov.leagues.find((l) => l.slug === 'league-b').readOnly === true, 'comping a closed league opens it');
    const ov2 = await w.post({ action: 'opSetAccountPlan', session: op.token, userId: nell.id, plan: 'club' });
    ok(ov2.leagues.every((l) => !l.readOnly), 'the operator’s plan switcher takes effect at once');
  }

  // ---- 4. In more leagues than the plan covers ----
  {
    const w = world();
    const owner = await w.person('Cleo Club', 'club');
    const vera = await w.person('Vera Visitor', 'pro');
    const made = [];
    for (const n of ['Red', 'Blue', 'Gold']) {
      const l = await w.league(owner, n + ' League');
      await w.post({ action: 'addPlayer', league: l.slug, session: owner.token, name: 'Gus Guest' });
      await w.join(vera, l);
      made.push(l);
    }
    await w.game(vera, 'red-league');
    days(1);
    await w.game(vera, 'blue-league');
    await w.plan(vera, null);
    let me = await w.me(vera);
    const looking = (a) => a.leagues.filter((l) => l.viewOnly).map((l) => l.slug).sort().join(' ');
    ok(looking(me) === 'gold-league red-league' && me.leagues.every((l) => !l.readOnly), 'Free plays in 1: the last one they played in, and the leagues themselves stay open');
    const no = await w.game(vera, 'red-league');
    ok(/play in 1 league/.test(err(no)) && no.upgrade, 'no games logged in the others');
    ok((await w.info('red-league', vera)).viewOnly === true && !err(await w.get({ action: 'getGames', league: 'red-league' }, vera.token)), 'they still see them');
    ok(!err(await w.game(vera, 'blue-league')), 'games in the one they keep');
    ok(!err(await w.game(owner, 'red-league', { sideAPlayers: ['Vera Visitor'] })), 'others can still log games with them there');
    const pick = await w.post({ action: 'keepLeagues', session: vera.token, kind: 'play', leagues: ['gold-league'] });
    ok(pick.ok && looking(pick.account) === 'blue-league red-league' && !err(await w.game(vera, 'gold-league')), 'they pick another');
    ok(/less than 30 days/.test(err(await w.post({ action: 'keepLeagues', session: vera.token, kind: 'play', leagues: ['blue-league'] }))), 'and can’t hop every day');
    ok(looking((await w.post({ action: 'leaveLeague', league: 'gold-league', session: vera.token })).account) === 'red-league', 'leaving one frees the spot for the next');
    // The owner drops to Free too, and the league that stays is the one Vera
    // isn't playing in: hers closes for everyone.
    await w.pstore.saveAccount(owner.id, { compPlan: null, trialEndsAt: now().toISOString() });
    await w.pstore.setKeeps(owner.id, 'run', [w.pstore.db.leagues.find((l) => l.slug === 'red-league').id]);
    await w.me(owner);
    me = await w.me(vera);
    ok(me.leagues.find((l) => l.slug === 'blue-league').readOnly && !me.leagues.find((l) => l.slug === 'red-league').viewOnly, 'when the league they kept closes, the open one takes its spot');
  }

  // ---- 5. Handing a league over ----
  {
    const w = world();
    const pia = await w.person('Pia Pro', 'pro');
    const pat = await w.person('Pat Player');
    const rae = await w.person('Rae Runner');
    const out = await w.person('Otto Outside');
    const cup = await w.league(pia, 'Cup League');
    await w.league(pia, 'Dink League');
    await w.pstore.saveAccount(pia.id, { trialEndsAt: now().toISOString() });
    await w.join(pat, cup);
    ok(/Only the league’s owner/.test(err(await w.post({ action: 'offerLeague', league: 'cup-league', session: pat.token, userId: pat.id }))), 'a player can’t offer the league');
    await w.post({ action: 'setMemberRole', league: 'cup-league', session: pia.token, userId: pat.id, role: 'admin' });
    ok(/Only the league’s owner/.test(err(await w.post({ action: 'handoverOptions', league: 'cup-league', session: pat.token }))), 'nor can an admin');
    ok(/in this league/.test(err(await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: out.id }))), 'someone outside the league can’t get it');
    ok(/already own/.test(err(await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pia.id }))), 'nor the owner themself');
    let opts = await w.post({ action: 'handoverOptions', league: 'cup-league', session: pia.token });
    ok(opts.people.length === 1 && opts.people[0].name === 'Pat Player' && opts.people[0].hasRoom && opts.people[0].plan === 'free' && opts.plan === 'pro', 'the owner sees who can take it, and that it would be on Free');

    const offered = await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pat.id });
    ok(offered.ok && offered.pending.to === 'Pat Player', 'offered');
    ok((await w.info('cup-league', pia)).myRole === 'owner' && (await w.info('cup-league', pia)).handover.to === 'Pat Player', 'nothing changes until Pat accepts');
    let offers = (await w.me(pat)).offers;
    ok(offers.length === 1 && offers[0].from === 'Pia Pro' && offers[0].planNow === 'pro' && offers[0].plan === 'free' && offers[0].hasRoom, 'Pat sees the offer and what plan it would be on');
    ok((await w.me(rae)).offers.length === 0, 'nobody else does');
    ok(/isn’t open/.test(err(await w.post({ action: 'answerOffer', league: 'cup-league', session: pia.token, accept: true }))), 'only Pat can answer it');

    ok(!err(await w.post({ action: 'takeBackOffer', league: 'cup-league', session: pia.token })) && (await w.me(pat)).offers.length === 0, 'the owner takes it back');
    ok(/isn’t open/.test(err(await w.post({ action: 'answerOffer', league: 'cup-league', session: pat.token, accept: true }))), 'a taken-back offer can’t be accepted');
    await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pat.id });
    ok((await w.post({ action: 'answerOffer', league: 'cup-league', session: pat.token, accept: false })).accepted === false && (await w.info('cup-league', pia)).handover === null, 'Pat turns it down: the league stays put');
    await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pat.id });
    days(8);
    ok((await w.me(pat)).offers.length === 0 && /isn’t open/.test(err(await w.post({ action: 'answerOffer', league: 'cup-league', session: pat.token, accept: true }))), 'an offer runs out after 7 days');

    // No room: Pat runs a league already.
    await w.pstore.saveAccount(pat.id, { trialStartedAt: now().toISOString(), trialEndsAt: null, compPlan: 'pro' });
    await w.league(pat, 'Pat League');
    await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pat.id });
    await w.plan(pat, null);
    const full = await w.post({ action: 'answerOffer', league: 'cup-league', session: pat.token, accept: true });
    ok(/run 1 league, and you’re using it/.test(err(full)) && full.upgrade, 'no spot free: refused, with the way out');
    ok((await w.me(pat)).offers.length === 1 && (await w.me(pat)).offers[0].hasRoom === false, 'the offer stays open');
    ok(/already runs/.test(err(await w.post({ action: 'offerLeague', league: 'cup-league', session: pia.token, userId: pat.id }))), 'and a new one can’t be made to them');
    await w.plan(pat, 'pro');
    const yes = await w.post({ action: 'answerOffer', league: 'cup-league', session: pat.token, accept: true });
    ok(yes.accepted && (await w.info('cup-league', pat)).myRole === 'owner' && (await w.info('cup-league', pat)).plan === 'pro', 'with room, Pat accepts and owns it');
    const pia2 = await w.info('cup-league', pia);
    ok(pia2.myRole === 'admin' && pia2.myStaffRole === 'admin', 'Pia stays on as an admin');
    ok(w.pstore.db.memberships.filter((m) => m.role === 'owner' && m.leagueId === w.pstore.db.leagues[0].id).length === 1, 'exactly one owner');
    ok((await w.me(pia)).owned === 1 && !err(await w.post({ action: 'leaveLeague', league: 'cup-league', session: pia.token })), 'and can leave now');

    // A closed league opens when someone with room takes it, and giving one
    // away opens the next one the old owner had.
    await w.league(pia, 'Extra League');
    await w.join(rae, await w.info('dink-league', pia));
    await w.plan(pia, null);
    let me = await w.me(pia);
    const shut = me.leagues.find((l) => l.readOnly).slug;
    ok(opens(me).split(' ').length === 1, 'Pia drops to Free with two leagues');
    if (shut !== 'dink-league') await w.post({ action: 'keepLeagues', session: pia.token, kind: 'run', leagues: ['extra-league'] });
    ok((await w.info('dink-league', pia)).readOnly, 'Dink League is closed');
    ok(!err(await w.post({ action: 'offerLeague', league: 'dink-league', session: pia.token, userId: rae.id })), 'a closed league can be handed over');
    ok((await w.post({ action: 'answerOffer', league: 'dink-league', session: rae.token, accept: true })).accepted, 'Rae takes it');
    ok((await w.info('dink-league', rae)).readOnly === false && (await w.info('extra-league', pia)).readOnly === false, 'both leagues are open: each owner runs one');

    // Someone whose leagues are all taken in still isn't given a third.
    const max = await w.person('Max Many');
    ok((await w.me(max)).offers.length === 0 && Object.keys((await w.me(max)).picks).length === 0, 'an account in no league has no offers and no picks');
  }

  // ---- 6. An owner deletes their account ----
  {
    const w = world();
    const dot = await w.person('Dot Departing', 'pro');
    const full = await w.person('Fay Full', 'pro');
    const ann = await w.person('Ann Admin');
    const l = await w.league(dot, 'Left League');
    const solo = await w.league(dot, 'Solo League');
    await w.join(full, l);
    days(1);
    await w.join(ann, l);
    for (const p of [full, ann]) await w.post({ action: 'setMemberRole', league: l.slug, session: dot.token, userId: p.id, role: 'admin' });
    await w.league(full, 'Fay League');
    await w.pstore.saveAccount(full.id, { compPlan: null, trialEndsAt: now().toISOString() });
    ok(!err(await w.post({ action: 'deleteMyAccount', league: l.slug, session: dot.token })), 'the owner deletes their account');
    ok((await w.info(l.slug, ann)).myRole === 'owner', 'the league goes to the longest-serving admin with room');
    const left = await w.pstore.leagueBySlug(solo.slug);
    ok(left && left.ownerUserId === null, 'a league with no admin is kept, for the operator to give an owner');
  }

  // ---- 7. The sorting itself ----
  {
    const row = (slug, x) => ({ slug, leagueId: slug, name: slug, role: 'owner', comped: false, open: true, viewOnly: false, keepRun: false, keepPlay: false, lastGameAt: null, myLastGameAt: null, createdAt: '2026-01-01T00:00:00Z', joinedAt: '2026-01-01T00:00:00Z', ...x });
    const open = (rows, plan) => PL.shareOut(rows, PL.limitsOf(plan)).filter((r) => r.open).map((r) => r.slug).join(' ');
    ok(open([row('a'), row('b', { createdAt: '2025-06-01T00:00:00Z' })], 'free') === 'b', 'nobody played in either: the older league stays');
    ok(open([row('a', { open: false, lastGameAt: '2026-05-01T00:00:00Z' }), row('b')], 'free') === 'b', 'an open league doesn’t close because a closed one looks newer');
    ok(open([row('a'), row('b', { role: 'player' }), row('c', { role: 'admin' })], 'free') === 'a b c', 'other people’s leagues aren’t theirs to close');
    ok(open([row('a', { comped: true }), row('b'), row('c', { comped: true })], 'free') === 'a c', 'comped leagues stay open even past the limit');
    ok(PL.planAfterTrial({ compPlan: 'club', trialEndsAt: '2027-01-01T00:00:00Z' }, clock) === null, 'a trial under a Club plan ends without a change');
  }

  // ---- 8. The pages send the sign-in with every action that needs one ----
  {
    const fs = require('fs');
    const api = fs.readFileSync(path.join(__dirname, '../../js/api.js'), 'utf8');
    const listed = /const SESSION_ACTIONS = \[([\s\S]*?)\];/.exec(api)[1];
    const platform = fs.readFileSync(path.join(ROOT, 'platform.js'), 'utf8');
    const needs = [...platform.matchAll(/case '(\w+)': return [^\n]*userOf\(body\.session, true\)/g)].map((m) => m[1]);
    const missing = needs.filter((x) => listed.indexOf("'" + x + "'") === -1);
    ok(needs.length >= 15 && missing.length === 0, 'js/api.js sends the sign-in for: ' + (missing.join(', ') || needs.length + ' actions'));
  }

  console.log(`PASS league limits: ${checks} checks`);
})().catch((e) => { console.error(e); process.exit(1); });
