// Phase 20: "Who's playing?" polls in the Supabase backend.
// Runs platform.js in front of the real league handler, on in-memory stores
// with a fake clock and a fake Supabase Auth, plus a fake push sender. Names
// and emails here are all made up.
const assert = require('assert');
const path = require('path');
const { webcrypto: crypto } = require('crypto');

const ROOT = path.join(__dirname, '../../supabase/functions/league');
const A = 'admin-test-only';
const S = 'scorer-test-only';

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
  };
}

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));
  const { createPlatform } = await import(path.join(ROOT, 'platform.js'));
  const { createMemoryPlatformStore } = await import(path.join(ROOT, 'platform-memory.js'));
  const PO = await import(path.join(ROOT, 'polls.js'));
  const P = await import(path.join(ROOT, 'push.js'));

  let checks = 0;
  const ok = (cond, label) => { assert.ok(cond, label); checks += 1; };
  const err = (res) => (res && res.error) || '';

  // 1. Time zones: a poll closes when play starts, in the league's time zone.
  const tz = 'America/Chicago';
  ok(new Date(PO.zonedToUtcMs('2026-12-24', '17:30', tz)).toISOString() === '2026-12-24T23:30:00.000Z', 'winter: 5:30 PM Chicago is 23:30 UTC');
  ok(new Date(PO.zonedToUtcMs('2027-07-01', '18:00', tz)).toISOString() === '2027-07-01T23:00:00.000Z', 'summer: 6 PM Chicago is 23:00 UTC');
  ok(new Date(PO.zonedToUtcMs('2027-03-14', '09:00', tz)).toISOString() === '2027-03-14T14:00:00.000Z', 'the morning clocks spring forward');
  ok(new Date(PO.zonedToUtcMs('2027-11-07', '09:00', tz)).toISOString() === '2027-11-07T15:00:00.000Z', 'the morning clocks fall back');
  ok(PO.todayIn(Date.parse('2026-12-23T04:30:00Z'), tz) === '2026-12-22', 'today is the league’s today (10:30 PM the day before)');
  ok(PO.dayLabel('2026-12-24') === 'Thu, Dec 24' && PO.timeLabel('17:30', 90) === '5:30 PM to 7:00 PM', 'labels');
  ok(PO.timeLabel('11:00', 120) === '11:00 AM to 1:00 PM' && PO.timeLabel('23:00', 120) === '11:00 PM to 1:00 AM', 'labels across noon and midnight');
  const short = [['14:00', 120], ['17:30', 90], ['17:30', 120], ['11:00', 120], ['11:30', 60], ['12:00', 60], ['09:15', 45], ['23:00', 120], ['22:00', 120], ['00:00', 60]]
    .map(([t, m]) => PO.shortTimeLabel(t, m)).join(' | ');
  ok(short === '2 to 4 PM | 5:30 to 7 PM | 5:30 to 7:30 PM | 11 AM to 1 PM | 11:30 AM to 12:30 PM | 12 to 1 PM | 9:15 to 10 AM | 11 PM to 1 AM | 10 PM to 12 AM | 12 to 1 AM', 'short times for a notice: ' + short);

  // The world: the founding league, plus a new league with an owner, admin, scorer, player.
  let clock = Date.parse('2026-12-22T15:00:00Z'); // 9 AM in Chicago
  const now = () => new Date(clock);
  const hours = (h) => { clock += h * 60 * 60 * 1000; };
  const auth = fakeAuth();
  const stores = {};
  const handlers = {};
  const storeFor = (slug) => stores[slug] || (stores[slug] = createMemoryStore({ now: () => clock }));
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env: { ADMIN_PASSCODE: A, SCORER_PASSCODE: S }, now, sleep: async () => {}, auth }));
  const pstore = createMemoryPlatformStore({ storeFor, users: () => auth.users, now });
  const notices = [];
  const notifyLeague = async (slug, message) => { notices.push({ slug, message }); return { sent: 3, removed: 0 }; };
  const handle = createPlatform({ store: pstore, leagueHandler, auth, now, notifyLeague });
  const post = async (body) => handle({ method: 'POST', body: JSON.stringify(body), client: '203.0.113.9' });

  pstore.seedLeague({ slug: 'freightwise', name: 'Test Founding League', isPublic: true, compPlan: 'club', ratingSystem: 'both' });
  for (const name of ['Avery Test', 'Blake Test']) await post({ action: 'addPlayer', passcode: A, name });

  const owner = auth.add('owner@example.com');
  const made = await post({ action: 'createLeague', session: owner.token, name: 'Tuesday Dinkers', playerName: 'Owen Owner' });
  const L = made.league.slug;
  const code = made.league.inviteCode;
  const people = {};
  for (const [key, name] of [['admin', 'Ada Admin'], ['scorer', 'Sam Scorer'], ['player', 'Pip Player']]) {
    people[key] = auth.add(key + '@example.com');
    ok((await post({ action: 'joinLeague', session: people[key].token, code, playerName: name })).ok, key + ' joins');
  }
  const members = (await post({ action: 'getMembers', league: L, session: owner.token })).members;
  const idOf = (u) => members.find((m) => m.userId === u.id).userId;
  ok((await post({ action: 'setMemberRole', league: L, session: owner.token, userId: idOf(people.admin), role: 'admin' })).ok, 'owner makes an admin (Pro trial)');
  ok((await post({ action: 'setMemberRole', league: L, session: owner.token, userId: idOf(people.scorer), role: 'scorer' })).ok, 'owner makes a scorer');
  const stranger = auth.add('stranger@example.com');

  // 2. Who can start a poll: the owner and admins only.
  const ask = { action: 'createPoll', league: L, date: '2026-12-24', startTime: '17:30', minutes: 90, note: 'Court 3, bring water' };
  ok(/Sign in first/.test(err(await post(ask))), 'a poll needs a sign-in');
  ok(/owner or an admin/.test(err(await post({ ...ask, session: stranger.token }))), 'a stranger can’t start one');
  ok(/owner or an admin/.test(err(await post({ ...ask, session: people.player.token }))), 'a player can’t start one');
  ok(/owner or an admin/.test(err(await post({ ...ask, session: people.scorer.token }))), 'a scorer can’t start one');
  ok(notices.length === 0, 'refused polls send nothing');

  // What a poll needs.
  const bad = async (patch, re, label) => ok(re.test(err(await post({ ...ask, session: owner.token, ...patch }))), label);
  await bad({ date: '2026-02-30' }, /Pick the day/, 'a day that doesn’t exist');
  await bad({ date: '' }, /Pick the day/, 'no day');
  await bad({ startTime: '25:00' }, /start time/, 'a start time that doesn’t exist');
  await bad({ minutes: 20 }, /30 minutes to 6 hours/, 'too short');
  await bad({ minutes: 400 }, /30 minutes to 6 hours/, 'too long');
  await bad({ minutes: 70 }, /30 minutes to 6 hours/, 'not a quarter hour');
  await bad({ date: '2026-12-22', startTime: '08:30' }, /already passed/, 'a start that has passed (8:30 this morning)');
  await bad({ date: '2027-03-01' }, /60 days/, 'more than 60 days ahead');
  await bad({ note: 'x'.repeat(121) }, /120 characters/, 'a long note');

  // 3. The owner starts one: it goes out as a push notice to the league.
  const first = await post({ ...ask, session: owner.token });
  ok(first.ok && first.poll.open && first.poll.dayLabel === 'Thu, Dec 24' && first.poll.timeLabel === '5:30 PM to 7:00 PM', 'poll made: ' + JSON.stringify(first.poll));
  ok(first.poll.closesAt === '2026-12-24T23:30:00.000Z' && first.poll.note === 'Court 3, bring water', 'closes when play starts');
  ok(first.poll.createdBy === 'Owen Owner' && first.poll.yesCount === 0 && first.poll.noCount === 0, 'no answers yet, shows who asked');
  ok(first.push.sent === 3, 'the owner hears how many phones got it');
  ok(notices.length === 1 && notices[0].slug === L, 'one notice, to this league');
  const msg = notices[0].message;
  ok(msg.kind === 'polls' && msg.title === 'Who’s playing?' && msg.body === 'Can you play Thursday, Dec 24 from 5:30 to 7 PM? Court 3, bring water', 'notice words: ' + msg.body);
  ok(msg.url === 'polls.html?league=' + L + '#poll-' + first.poll.id && msg.tag === 'poll-' + first.poll.id, 'the notice opens this poll in this league');
  ok(msg.ttl === Math.floor((Date.parse('2026-12-24T23:30:00Z') - clock) / 1000), 'the notice expires when play starts');
  const second = await post({ ...ask, session: people.admin.token, date: '2026-12-29', startTime: '12:00', minutes: 60, note: '' });
  ok(second.ok && second.poll.createdBy === 'Ada Admin', 'an admin starts one too');
  ok(PO.pollMessage(second.poll, L, clock).body === 'Can you play Tuesday, Dec 29 from 12 to 1 PM?', 'no note, just the question');

  // 4. Reading polls: members only in a private league.
  ok(/private/.test(err(await post({ action: 'getPolls', league: L }))), 'a visitor can’t see a private league’s polls');
  ok(/private/.test(err(await post({ action: 'getPolls', league: L, session: stranger.token }))), 'nor a signed-in stranger');
  let list = await post({ action: 'getPolls', league: L, session: people.player.token });
  ok(list.polls.length === 2 && list.polls[0].id === first.poll.id, 'soonest open poll first');
  ok(list.canAnswer === true && list.canCreate === false, 'a player answers but can’t start polls');
  ok((await post({ action: 'getPolls', league: L, session: people.admin.token })).canCreate === true, 'an admin can start polls');
  ok(list.today === '2026-12-22' && list.timeZone === tz, 'the page gets the league’s today');

  // 5. Answering: one answer each, changeable, with names and counts.
  const answer = (who, a, pollId = first.poll.id) => { clock += 60 * 1000; return post({ action: 'answerPoll', league: L, session: who.token, pollId, answer: a }); };
  ok(/Join this league/.test(err(await answer(stranger, 'yes'))), 'a stranger can’t answer');
  ok(/Answer/.test(err(await answer(people.player, 'maybe'))), 'only yes or no');
  ok(/isn’t here/.test(err(await answer(people.player, 'yes', 'poll-nope'))), 'an unknown poll');
  let r = await answer(people.player, 'yes');
  ok(r.ok && r.poll.yesCount === 1 && r.poll.myAnswer === 'yes' && r.poll.yes[0] === 'Pip Player', 'player is in');
  await answer(people.scorer, 'no');
  await answer(people.admin, 'yes');
  r = await answer(owner, 'yes');
  ok(r.poll.yesCount === 3 && r.poll.noCount === 1 && r.poll.no[0] === 'Sam Scorer', 'three in, one out');
  ok(r.poll.yes.join() === 'Pip Player,Ada Admin,Owen Owner', 'in the order they answered');
  r = await answer(people.player, 'no');
  ok(r.poll.yesCount === 2 && r.poll.noCount === 2 && r.poll.myAnswer === 'no', 'player changes their mind');
  r = await answer(people.player, 'no');
  ok(r.poll.no.join() === 'Sam Scorer,Pip Player', 'the same answer again keeps its place');
  list = await post({ action: 'getPolls', league: L, session: people.scorer.token });
  ok(list.polls[0].myAnswer === 'no' && list.polls[1].myAnswer === null, 'each person sees their own answers');

  // 6. Cancelling: owner or admin; then nobody can answer.
  ok(/owner or an admin/.test(err(await post({ action: 'cancelPoll', league: L, session: people.player.token, pollId: second.poll.id }))), 'a player can’t cancel');
  r = await post({ action: 'cancelPoll', league: L, session: people.admin.token, pollId: second.poll.id });
  ok(r.ok && r.poll.cancelled && !r.poll.open, 'an admin cancels');
  ok(/cancelled/.test(err(await answer(people.player, 'yes', second.poll.id))), 'no answers on a cancelled poll');

  // 7. A poll closes when play starts, and leaves the list a week later.
  clock = Date.parse('2026-12-24T23:30:00Z'); // play starts
  ok(/closed when play started/.test(err(await answer(people.admin, 'no'))), 'no answers once play starts');
  list = await post({ action: 'getPolls', league: L, session: owner.token });
  ok(list.polls.every((p) => !p.open) && list.polls[0].id === second.poll.id, 'both closed, the latest day first');
  const done = list.polls.find((p) => p.id === first.poll.id);
  ok(done.yesCount === 2 && done.noCount === 2, 'the final count stays');
  hours(24 * 13);
  list = await post({ action: 'getPolls', league: L, session: owner.token });
  ok(list.polls.length === 0, 'closed polls leave the list after a week');

  // 8. At most 10 open polls in a league.
  for (let i = 1; i <= 10; i++) {
    const res = await post({ ...ask, session: owner.token, date: '2027-01-' + String(10 + i), note: '' });
    ok(res.ok, 'open poll ' + i);
  }
  ok(/10 open polls/.test(err(await post({ ...ask, session: owner.token, date: '2027-01-25' }))), 'an 11th open poll waits');

  // 9. The founding league: a signed-in player linked to a player there can answer.
  const fw = await pstore.leagueBySlug('freightwise');
  const fwPoll = await pstore.createPoll({ leagueId: fw.id, createdBy: null, date: '2027-01-12', startTime: '17:00', minutes: 120, note: '', closesAt: new Date(PO.zonedToUtcMs('2027-01-12', '17:00', tz)).toISOString() });
  const fwPlayer = auth.add('fw.player@example.com');
  ok(/pick which player/.test(err(await post({ action: 'answerPoll', session: fwPlayer.token, pollId: fwPoll.id, answer: 'yes' }))), 'the founding league: not linked yet');
  const fwPlayers = await storeFor('freightwise').read((t) => t.players());
  await storeFor('freightwise').write((t) => t.linkPlayer(fwPlayers[0].PlayerId, fwPlayer.id));
  r = await post({ action: 'answerPoll', session: fwPlayer.token, pollId: fwPoll.id, answer: 'yes' });
  ok(r.ok && r.poll.yes[0] === 'Avery Test', 'the founding league: a linked player answers');
  const fwList = await post({ action: 'getPolls' });
  ok(fwList.polls.length === 1 && fwList.canAnswer === false && fwList.signedIn === false && fwList.polls[0].createdBy === 'A league admin', 'the founding league is public: visitors see the count');
  ok(/owner or an admin/.test(err(await post({ action: 'createPoll', session: fwPlayer.token, date: '2027-01-13', startTime: '17:00', minutes: 60 }))), 'the founding league: a player can’t start one');

  // 10. A push that fails doesn't stop the poll.
  const failing = createPlatform({ store: pstore, leagueHandler, auth, now, notifyLeague: async () => { throw new Error('push service down'); } });
  const errLog = console.error;
  console.error = () => {};
  const viaFailing = await failing({ method: 'POST', body: JSON.stringify({ ...ask, league: 'freightwise', session: fwPlayer.token }) });
  ok(/owner or an admin/.test(err(viaFailing)), 'still checks the role first');
  const quiet = createPlatform({ store: pstore, leagueHandler, auth, now });
  await post({ action: 'cancelPoll', league: L, session: owner.token, pollId: (await post({ action: 'getPolls', league: L, session: owner.token })).polls[0].id });
  const noPush = await quiet({ method: 'POST', body: JSON.stringify({ ...ask, session: owner.token, date: '2027-01-26', note: '' }) });
  ok(noPush.ok && noPush.push.skipped === 'not set up', 'no push sender: the poll is still made');
  await post({ action: 'cancelPoll', league: L, session: owner.token, pollId: noPush.poll.id });
  const broken = await failing({ method: 'POST', body: JSON.stringify({ ...ask, session: owner.token, date: '2027-01-27', note: '' }) });
  console.error = errLog;
  ok(broken.ok && broken.push.skipped === 'failed', 'a failed push: the poll is still made');

  // 11. The push sender sends a poll to the phones that picked polls (Phase 22).
  const vapidKeys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env = {
    VAPID_PUBLIC_KEY: P.b64url(new Uint8Array(await crypto.subtle.exportKey('raw', vapidKeys.publicKey))),
    VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', vapidKeys.privateKey)).d,
    VAPID_SUBJECT: 'mailto:league@example.test',
  };
  const pushStore = createMemoryStore({});
  for (const [endpoint, kinds] of [['https://web.push.apple.com/polls-and-live', ['polls', 'live']], ['https://web.push.apple.com/polls-only', ['polls']], ['https://fcm.googleapis.com/fcm/send/results-only', ['results']]]) {
    const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const p256dh = P.b64url(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
    await pushStore.write((t) => t.savePushSubscription({ endpoint, p256dh, auth: P.b64url(crypto.getRandomValues(new Uint8Array(16))), kinds }));
  }
  const calls = [];
  const sendPush = P.createPushSender({ store: pushStore, env, fetchImpl: async (url, opts) => { calls.push({ url, opts }); return { status: 201 }; } });
  const pollSent = await sendPush(PO.pollMessage(first.poll, L, Date.parse('2026-12-22T15:00:00Z')));
  ok(pollSent.sent === 2 && calls.every((c) => /polls-/.test(c.url)), 'a poll reaches the phones that picked polls');
  ok(calls.every((c) => c.opts.headers.Urgency === 'normal' && Number(c.opts.headers.TTL) > 0), 'normal urgency, expires at the start');
  calls.length = 0;
  await sendPush(P.resultMessage({ GameId: 'g1', SideA_Player1: 'Avery Test', SideB_Player1: 'Blake Test', ScoreA: 11, ScoreB: 3 }));
  ok(calls.length === 1 && /results-only/.test(calls[0].url), 'results still go only to phones that picked them');
  const payload = P.pushPayload(PO.pollMessage(first.poll, L, Date.parse('2026-12-22T15:00:00Z')));
  ok(payload.notification.navigate === 'https://njohnsen-oss.github.io/pickleball-league/polls.html?league=' + L + '#poll-' + first.poll.id, 'iPhones open the poll page by themselves');
  ok(payload.notification.body === 'Can you play Thursday, Dec 24 from 5:30 to 7 PM? Court 3, bring water' && payload.body === payload.notification.body, 'the same sentence for iPhones and for the rest');

  console.log(`POLLS BACKEND TESTS PASSED (${checks} checks)`);
})().catch((e) => { console.error(e); process.exit(1); });
