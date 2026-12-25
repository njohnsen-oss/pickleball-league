// Phase 25, the eight plan gaps, in the league backend: platform.js in front
// of the real league handler, on in-memory stores with a fake clock. The
// same rules in the database are proven on a real Postgres before shipping
// (SUPABASE.txt part 13), and backups in unit/backups.test.js.
// Every name, email and passcode is made up.
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const HOUR = 60 * 60 * 1000;

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const LG = await import(path.join(ROOT, 'leagues.js'));

  // 9 AM Central on a Monday.
  let clock = Date.parse('2026-12-21T15:00:00Z');
  const now = () => new Date(clock);
  const wait = (hours) => { clock += hours * HOUR; };
  const users = [];
  const auth = { async getUser(token) { const u = users.find((x) => x.token === token); return u ? { id: u.id, email: u.email } : null; } };
  const stores = {};
  const handlers = {};
  const env = { ADMIN_PASSCODE: 'admin-test-only', SCORER_PASSCODE: 'scorer-test-only' };
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env, now, sleep: async () => {}, auth }));
  const store = createMemoryPlatformStore({ storeFor, users: () => users, now });
  const told = [];
  let phones = 1;
  const handle = createPlatform({ store, leagueHandler, auth, now, notifyPerson: async (userId, message) => { told.push({ userId, ...message }); return { sent: phones }; } });
  const post = (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.9' });
  const get = (params, session) => handle({ method: 'GET', params, session });
  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  async function person(name, plan) {
    const u = { id: '00000000-0000-4000-8000-' + String(users.length + 1).padStart(12, '0'), email: name.toLowerCase().replace(' ', '.') + '@example.com', token: 'tok-' + users.length };
    users.push(u);
    await store.saveAccount(u.id, { label: name, compPlan: plan || null });
    storeFor('freightwise').db.profiles[u.id] = { displayName: name };
    return u;
  }
  const opal = await person('Opal Operator', 'club');
  const pia = await person('Pia Pro', 'pro');
  const pat = await person('Pat Player');
  const fay = await person('Fay Free');
  await store.saveAccount(opal.id, { isOperator: true });
  const fw = store.seedLeague({ slug: 'freightwise', name: 'Test Founders', isPublic: true, compPlan: 'club', ownerUserId: opal.id });
  await store.addMembership(fw.id, opal.id, 'owner');

  // ---- Starting a league: its web address and time zone ----
  ok(LG.addressFrom('Tuesday Dinkers!') === 'tuesday-dinkers' && LG.addressFrom('Éclair & Co.') === 'eclair-co', 'addresses from names');
  ok(LG.addressFrom('??') === 'league' && LG.addressFrom('Admin') === 'league-admin', 'never empty, never one the app needs');
  for (const bad of ['ab', 'a'.repeat(31), 'two words', '-edge', 'dou--ble', 'settings', 'a/b']) assert.throws(() => LG.cleanAddress(bad), /web address/i, bad);
  ok((await post({ action: 'checkAddress', session: pia.token, name: 'Tuesday Dinkers' })).slug === 'tuesday-dinkers', 'one is offered');
  ok(/time zone/.test(err(await post({ action: 'createLeague', session: pia.token, name: 'X League', timeZone: 'Mars/Base' }))), 'a made-up time zone is refused');
  const made = await post({ action: 'createLeague', session: pia.token, name: 'Tuesday Dinkers', slug: 'Tues-Dinks', timeZone: 'America/Los_Angeles', playerName: 'Pia Pro' });
  ok(made.ok && made.league.slug === 'tues-dinks' && made.league.timeZone === 'America/Los_Angeles', 'the picks stick: ' + err(made));
  const taken = await post({ action: 'checkAddress', session: pat.token, slug: 'tues-dinks' });
  ok(taken.ok === false && taken.suggestion === 'tues-dinks-2', 'a taken one gets a free one like it');
  ok(/taken/.test(err(await post({ action: 'createLeague', session: opal.token, name: 'Other', slug: 'tues-dinks' }))), 'and can’t be used twice');
  const old = await post({ action: 'createLeague', session: opal.token, name: 'Old Page League' });
  ok(old.league.slug === 'old-page-league' && old.league.timeZone === 'America/Chicago', 'an older page sends neither: as before');
  const L = 'tues-dinks';
  const as = (who, action, more) => post({ action, league: L, session: who.token, ...(more || {}) });

  // ---- Invites ----
  const code = made.league.inviteCode;
  ok(made.league.inviteOn === true && made.league.tvInvite === false, 'the invite works from the start, the TV switch starts off');
  const tv = async (who) => (await get({ action: 'getTvInvite', league: L }, who && who.token));
  ok((await tv(pia)).code === null, 'TV off: no code handed over');
  await as(pia, 'setLeagueSettings', { tvInvite: true });
  ok((await tv(pia)).code === code, 'TV on: the code');
  ok(/private/.test(err(await tv(null))), 'a private league’s code never goes to a stranger');
  ok((await post({ action: 'joinLeague', session: pat.token, code, playerName: 'Pat Player' })).ok, 'Pat joins');
  await as(pia, 'setLeagueSettings', { inviteOn: false });
  ok((await tv(pia)).code === null, 'invite off: nothing for the TV, whatever its switch says');
  ok(/turned off/.test(err(await post({ action: 'previewInvite', code }))) && /turned off/.test(err(await post({ action: 'joinLeague', session: fay.token, code, playerName: 'Fay' }))), 'and the code opens nothing');
  await as(pia, 'setLeagueSettings', { inviteOn: true });
  const renewed = (await as(pia, 'setLeagueSettings', { newInviteCode: true })).league.inviteCode;
  ok(renewed !== code && (await tv(pia)).code === renewed && /doesn’t work/.test(err(await post({ action: 'previewInvite', code }))), 'a new code: the TV follows, the old one is dead');
  ok(/owner or an admin/.test(err(await as(pat, 'setLeagueSettings', { tvInvite: false }))), 'players can’t switch any of it');
  // The founding league never had a code: turning the TV on makes its first.
  ok((await get({ action: 'getTvInvite' })).code === null, 'the founding league: nothing until its owner says so');
  const first = await post({ action: 'setLeagueSettings', session: opal.token, tvInvite: true });
  ok(/^[A-Z0-9]{6}$/.test(first.league.inviteCode) && (await get({ action: 'getTvInvite' })).code === first.league.inviteCode, 'then a first code is made, and the TV has it');

  // ---- Who changed what ----
  for (const name of ['Avery Test', 'Blake Test', 'Casey Test']) ok(!err(await as(pia, 'addPlayer', { name })), 'add ' + name);
  const game = { date: now().toISOString(), format: 'Doubles', sideAPlayers: ['Pia Pro', 'Avery Test'], sideBPlayers: ['Blake Test', 'Casey Test'], scoreA: 11, scoreB: 4, requestId: 'req-1' };
  const g = await as(pia, 'logGame', game);
  await as(pia, 'logGame', game); // the phone tried twice
  await as(pia, 'editGame', { ...game, requestId: undefined, gameId: g.game.GameId, scoreB: 6 });
  await post({ action: 'addPlayer', passcode: env.ADMIN_PASSCODE, name: 'Drew Test' });
  const lines = (await as(pia, 'getActivity')).lines;
  ok(lines[0].actor === 'Pia Pro' && /^Changed Pia Pro & Avery Test 11–4 .* to Pia Pro & Avery Test 11–6/.test(lines[0].text), 'newest first, with before and after: ' + JSON.stringify(lines[0]));
  ok(lines.filter((l) => /^Logged/.test(l.text)).length === 1, 'a retried save is one line');
  ok(['Joined with the league code as Pat Player', 'Turned the invite off', 'Made a new league code', 'Put the invite on the TV screen', 'Started the league'].every((t) => lines.some((l) => l.text === t)), 'settings and members too');
  ok(!JSON.stringify(lines).includes('@'), 'never an email');
  ok((await post({ action: 'getActivity', session: opal.token })).lines[0].actor === 'Admin passcode', 'a passcode change says so');
  ok(/owner or an admin/.test(err(await as(pat, 'getActivity'))), 'not for players');
  for (let i = 0; i < 35; i += 1) await as(pia, 'setLeagueSettings', { isPublic: i % 2 === 0 });
  const page1 = await as(pia, 'getActivity');
  const page2 = await as(pia, 'getActivity', { before: page1.lines[page1.lines.length - 1].id });
  ok(page1.more && page1.lines.length === 30 && page2.lines.length > 0 && !page2.lines.some((l) => page1.lines.some((x) => x.id === l.id)), 'older ones on the next page');
  await as(pia, 'setLeagueSettings', { isPublic: false });

  // ---- Handing over ----
  told.length = 0;
  const offer = await as(pia, 'offerLeague', { userId: pat.id });
  ok(offer.told === true && told.length === 1 && told[0].userId === pat.id && told[0].kind === 'mine' && /^Pia Pro wants to hand you Tuesday Dinkers/.test(told[0].body), 'the new owner gets a notice');
  ok((await post({ action: 'leagueInfo', session: pat.token })).notices.offers[0].slug === L, 'and every page can say so');
  await as(pia, 'takeBackOffer');
  ok(!(await post({ action: 'leagueInfo', session: pat.token })).notices.offers, 'taken back: gone');
  phones = 0;
  ok((await as(pia, 'offerLeague', { userId: pat.id })).told === false, 'no phone to tell: the owner is asked to say so');
  phones = 1;

  // ---- Closing a league ----
  ok(/Only the league’s owner/.test(err(await as(pat, 'archiveLeague'))) && /Only the league’s owner/.test(err(await as(pat, 'deleteLeague', { confirmName: 'Tuesday Dinkers' }))), 'only the owner');
  const closed = await as(pia, 'archiveLeague');
  ok(closed.ok && closed.account.owned === 0 && closed.account.leagues[0].archived, 'archived, and it uses no spot');
  const info = await as(pat, 'leagueInfo');
  ok(info.readOnly && info.archived && info.features.wrapped && !info.notices.offers, 'read-only for everyone, Wrapped stays, the open offer ends');
  ok(/archived/.test(err(await as(pia, 'addPlayer', { name: 'New Name' }))) && /archived/.test(err(await as(pat, 'logGame', { ...game, requestId: 'req-2' }))), 'nothing new saves');
  ok((await tv(pia)).code === null && (await get({ action: 'getLeaderboard', league: L }, pat.token)).length === 5, 'no TV invite; the leaderboard still shows');
  ok((await as(pia, 'openLeague')).ok && !err(await as(pia, 'addPlayer', { name: 'New Name' })), 'opened again');
  ok(/exactly/.test(err(await as(pia, 'deleteLeague', { confirmName: 'Tuesday Dinker' }))) && /exactly/.test(err(await as(pia, 'deleteLeague'))), 'deleting takes its name');
  const deleted = await as(pia, 'deleteLeague', { confirmName: ' tuesday  DINKERS ' });
  ok(deleted.ok && deleted.account.leagues.length === 0 && deleted.account.deleted[0].slug === L, 'gone from the list, kept for its owner');
  ok(/doesn’t exist/.test(err(await as(pia, 'leagueInfo'))) && /doesn’t work/.test(err(await post({ action: 'previewInvite', code: renewed }))), 'gone for everyone');
  ok((await post({ action: 'checkAddress', session: pat.token, slug: L })).ok === false, 'nobody else can take its address meanwhile');
  ok(/can’t be brought back/.test(err(await post({ action: 'restoreLeague', session: pat.token, slug: L }))), 'nobody else can bring it back');
  wait(29 * 24);
  const back = await post({ action: 'restoreLeague', session: pia.token, slug: L });
  ok(back.ok && !back.archived && (await get({ action: 'getLeaderboard', league: L }, pia.token)).length === 6, 'back on day 29 with everyone in it');
  await as(pia, 'deleteLeague', { confirmName: 'Tuesday Dinkers' });
  const seen = await post({ action: 'opOverview', session: opal.token });
  ok(seen.deleted.length === 1 && (await post({ action: 'opRestoreLeague', session: opal.token, slug: L })).deleted.length === 0, 'the operator can bring one back too');
  await as(pia, 'deleteLeague', { confirmName: 'Tuesday Dinkers' });
  wait(31 * 24);
  ok(/can’t be brought back/.test(err(await post({ action: 'restoreLeague', session: pia.token, slug: L }))), 'after 30 days it can’t');
  for (const action of ['archiveLeague', 'deleteLeague']) ok(/founding league/.test(err(await post({ action, session: opal.token, confirmName: 'Test Founders' }))), 'the founding league: no ' + action);

  // One spot (Free): archiving frees it, but it can't be passed around.
  await post({ action: 'createLeague', session: fay.token, name: 'Fay One' });
  await store.saveAccount(fay.id, { trialEndsAt: now().toISOString() });
  wait(1);
  ok(/archive one first/.test(err(await post({ action: 'createLeague', session: fay.token, name: 'Fay Two' }))), 'Free runs one');
  await post({ action: 'archiveLeague', league: 'fay-one', session: fay.token });
  ok((await post({ action: 'createLeague', session: fay.token, name: 'Fay Two' })).ok, 'archive it and start another');
  ok(/run 1 league/.test(err(await post({ action: 'openLeague', league: 'fay-one', session: fay.token }))), 'no room for both');
  wait(1);
  await post({ action: 'archiveLeague', league: 'fay-two', session: fay.token });
  ok(/less than 30 days ago/.test(err(await post({ action: 'openLeague', league: 'fay-one', session: fay.token }))), 'no hopping between the two');
  ok((await post({ action: 'openLeague', league: 'fay-two', session: fay.token })).ok, 'the one just archived opens right back up');

  // ---- The plan switcher: reasons and last days ----
  ok(/Only the app’s operator/.test(err(await post({ action: 'opOverview', session: pia.token }))), 'operator only');
  const day = '2027-03-31';
  let ov = await post({ action: 'opSetAccountPlan', session: opal.token, userId: fay.id, plan: 'pro', reason: 'Helping test', until: day });
  let a = ov.accounts.find((x) => x.userId === fay.id);
  ok(a.plan === 'pro' && a.compReason === 'Helping test' && a.compUntil === '2027-04-01T04:59:00.000Z', 'through the last minute of that day: ' + JSON.stringify(a));
  a = (await post({ action: 'opSetAccountPlan', session: opal.token, userId: fay.id, plan: 'club' })).accounts.find((x) => x.userId === fay.id);
  ok(a.plan === 'club' && a.compReason === 'Helping test' && a.compUntil, 'changing the plan alone keeps both');
  ok(/still to come/.test(err(await post({ action: 'opSetAccountPlan', session: opal.token, userId: fay.id, plan: 'pro', until: '2020-01-01' }))) && /end date again/.test(err(await post({ action: 'opSetAccountPlan', session: opal.token, userId: fay.id, plan: 'pro', until: '2027-02-31' }))), 'a day that’s gone, or never was, is refused');
  ov = await post({ action: 'opSetLeaguePlan', session: opal.token, slug: 'fay-two', plan: 'club', reason: 'Season sponsor', until: day });
  ok(ov.leagues.find((l) => l.slug === 'fay-two').compReason === 'Season sponsor', 'leagues too');
  ok(/no end date/.test(err(await post({ action: 'opSetLeaguePlan', session: opal.token, slug: 'freightwise', plan: 'club', until: day }))), 'the founding league’s plan never ends');
  clock = Date.parse('2027-04-02T15:00:00Z');
  const ended = await post({ action: 'leagueInfo', league: 'fay-two', session: fay.token });
  ok(ended.plan === 'free' && ended.comped === false, 'both end by themselves on the day after');

  // ---- Trial reminders ----
  const tia = await person('Tia Trial');
  await post({ action: 'createLeague', session: tia.token, name: 'Tia League', timeZone: 'America/New_York' });
  const ends = clock + 14 * 24 * HOUR;
  const run = () => { store.db.jobTokens.t = 'reminders'; return post({ action: 'runJob', token: 't' }); };
  ok(/isn’t open/.test(err(await post({ action: 'runJob', token: 'guess' }))) && /isn’t open/.test(err(await post({ action: 'runJob' }))), 'the job needs a one-time token');
  told.length = 0;
  ok((await run()).due === 0, 'two weeks out: nothing');
  clock = ends - 72 * HOUR + 60 * 1000; // 11 AM in New York, three days before
  ok((await post({ action: 'myAccount', session: tia.token })).trialEnding.planLabel === 'Free' && (await post({ action: 'leagueInfo', session: tia.token })).notices.trial.planLabel === 'Free', 'the pages say it from three days out');
  clock = ends - 72 * HOUR + 10 * HOUR; // 9 PM there
  ok((await run()).due === 0, 'not in the evening');
  clock = ends - 72 * HOUR + 24 * HOUR;
  ok((await run()).due === 1 && told.length === 1 && told[0].title === 'Your Pro trial ends Friday' && !/[.]$/.test(told[0].body), 'next morning, once: ' + JSON.stringify(told));
  ok((await run()).due === 0, 'not twice');
  clock = ends - 23 * HOUR;
  ok((await run()).due === 1 && told[1].title === 'Your Pro trial ends tomorrow', 'and once more the day before');
  ok((await run()).due === 0 && told.length === 2, 'then never again');
  clock = ends + HOUR;
  ok(!(await post({ action: 'myAccount', session: tia.token })).trialEnding && !(await post({ action: 'leagueInfo', session: tia.token })).notices.trial, 'over: nothing more to say');
  ok((await run()).due === 0, 'and nothing sent after the end');

  console.log(`PASS plan gaps: ${checks} checks`);
})().catch((e) => { console.error(e); process.exit(1); });
