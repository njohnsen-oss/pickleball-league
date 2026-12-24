// The practice copy (Phase 19): the real league backend (handler.js and
// platform.js, the same files the Supabase function runs) inside this
// phone's browser, on in-memory stores saved in localStorage. js/api.js
// sends requests here when the data source is 'demo'.
//
// It starts with made-up leagues on every plan and a made-up test account
// for every kind of user, so plans and roles can be tried from one phone
// with no email, no password and nothing sent anywhere. Every name here is
// invented. "Reset practice data" (js/config.js) starts it over.

import { createHandler } from '../supabase/functions/league/handler.js';
import { createMemoryStore } from '../supabase/functions/league/store-memory.js';
import { createPlatform } from '../supabase/functions/league/platform.js';
import { createMemoryPlatformStore } from '../supabase/functions/league/platform-memory.js';
import { PLAN_LIMITS, monthKey } from '../supabase/functions/league/plans.js';
import { todayIn, zonedToUtcMs } from '../supabase/functions/league/polls.js';
import { liveReplay } from '../supabase/functions/league/core.js';
import { latestRecaps } from '../supabase/functions/league/recaps.js';

const STATE_KEY = 'pickleballDemo:v6'; // v6: Phase 27 recent league nights, weekly and monthly recaps
const DEMO_CODE = '000000'; // the "emailed" code in the practice copy
const DAY = 24 * 60 * 60 * 1000;

// Passcodes are switched off in the practice copy: nobody knows this one.
const PASSCODE = 'demo-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

let world = null;

function makeAuth(state) {
  const sessionFor = (user) => {
    const token = 'demo-' + user.id + '-' + Math.random().toString(36).slice(2, 10);
    state.tokens[token] = user.id;
    return { accessToken: token, refreshToken: 'r-' + token, expiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, user: { id: user.id, email: user.email } };
  };
  const byEmail = (email) => state.users.find((u) => u.email === email);
  return {
    async sendCode(email) {
      if (!byEmail(email)) state.users.push({ id: newId(state), email });
    },
    async verifyCode(email, code) {
      const user = byEmail(email);
      if (!user || code !== DEMO_CODE) {
        const err = new Error('In the practice copy the code is always ' + DEMO_CODE + '.');
        err.wrongGuess = true;
        throw err;
      }
      return sessionFor(user);
    },
    async refresh(refreshToken) {
      const id = state.tokens[String(refreshToken).replace(/^r-/, '')];
      const user = state.users.find((u) => u.id === id);
      if (!user) throw new Error('Your sign-in has run out. Sign in again.');
      return sessionFor(user);
    },
    async getUser(token) {
      const user = state.users.find((u) => u.id === state.tokens[token]);
      return user ? { id: user.id, email: user.email } : null;
    },
    async signInPassword() {
      const err = new Error('The practice copy has no passwords. Use a test account, or an email code (' + DEMO_CODE + ').');
      err.wrongGuess = true;
      throw err;
    },
    async setPassword() { throw new Error('The practice copy has no passwords.'); },
    async deleteUser(id) { state.users = state.users.filter((u) => u.id !== id); },
    async testSession(email) { return sessionFor(byEmail(email)); },
  };
}

function newId(state) {
  state.n = (state.n || 0) + 1;
  return '00000000-0000-4000-8000-' + String(state.n).padStart(12, '0');
}

function build(state) {
  const stores = {};
  const handlers = {};
  const auth = makeAuth(state);
  const storeFor = (slug) => {
    if (!stores[slug]) {
      stores[slug] = createMemoryStore({});
      if (state.leagueData[slug]) Object.assign(stores[slug].db, state.leagueData[slug]);
      // Account names are kept once for the whole practice copy (in the real
      // backend they're one table for every league).
      Object.assign(stores[slug].db.profiles, state.profiles || {});
      state.leagueData[slug] = stores[slug].db;
    }
    return stores[slug];
  };
  const leagueHandler = (slug) => handlers[slug] || (handlers[slug] = createHandler({ store: storeFor(slug), env: { ADMIN_PASSCODE: PASSCODE, SCORER_PASSCODE: PASSCODE + '-s' }, auth }));
  const pstore = createMemoryPlatformStore({ storeFor, users: () => state.users });
  if (state.platform) Object.assign(pstore.db, state.platform);
  state.platform = pstore.db;
  const handle = createPlatform({ store: pstore, leagueHandler, auth });
  return { state, stores, pstore, handle, auth };
}

function save(w = world) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(w.state)); } catch (err) { /* storage full: the practice copy just won't keep changes */ }
}

// ---------- The made-up world ----------

const ACCOUNTS = [
  { key: 'operator', label: 'Test Operator', email: 'operator@example.com', comp: 'club', operator: true },
  { key: 'free', label: 'Free Owner', email: 'free.owner@example.com', trialOver: true },
  { key: 'lite', label: 'Lite Owner', email: 'lite.owner@example.com', comp: 'lite' },
  { key: 'pro', label: 'Pro Owner', email: 'pro.owner@example.com', comp: 'pro' },
  { key: 'club', label: 'Club Owner', email: 'club.owner@example.com', comp: 'club' },
  { key: 'admin', label: 'Pro Admin', email: 'pro.admin@example.com' },
  { key: 'scorer', label: 'Pro Scorer', email: 'pro.scorer@example.com' },
  { key: 'player', label: 'Pat Player', email: 'pat.player@example.com' },
  { key: 'newbie', label: 'New Person', email: 'new.person@example.com' },
  // Phase 24: both had Pro and are on Free now, with more leagues than it covers.
  { key: 'dropped', label: 'Downgraded Owner', email: 'downgraded.owner@example.com', comp: 'pro' },
  { key: 'droppedPlayer', label: 'Downgraded Player', email: 'downgraded.player@example.com', comp: 'pro' },
  // Phase 25: their 14 days of Pro end in two days.
  { key: 'trial', label: 'Trial Owner', email: 'trial.owner@example.com' },
];

const FIRST = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Harper', 'Indy', 'Jules', 'Kai', 'Lane', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum'];
const names = (last, n) => FIRST.slice(0, n).map((f) => f + ' ' + last);

async function seed() {
  const state = { version: 6, users: [], tokens: {}, leagueData: {}, platform: null, n: 0, profiles: {} };
  world = build(state);
  const { pstore, auth, handle } = world;
  const id = {};
  const tok = {};
  for (const a of ACCOUNTS) {
    const userId = newId(state);
    state.users.push({ id: userId, email: a.email });
    id[a.key] = userId;
    const patch = { isTest: true, label: a.label };
    if (a.comp) Object.assign(patch, { compPlan: a.comp, compReason: 'Practice copy' });
    if (a.operator) patch.isOperator = true;
    if (a.trialOver) Object.assign(patch, { trialStartedAt: new Date(Date.now() - 30 * DAY).toISOString(), trialEndsAt: new Date(Date.now() - 16 * DAY).toISOString() });
    await pstore.saveAccount(userId, patch);
    state.profiles[userId] = { displayName: a.label };
    tok[a.key] = (await auth.testSession(a.email)).accessToken;
  }
  const post = (body) => handle({ method: 'POST', body });
  const must = async (body) => {
    const res = await post(body);
    if (res && res.error) throw new Error('Practice copy setup: ' + res.error + ' (' + body.action + ')');
    return res;
  };

  // The founding league: public, Club for life, owned by the operator, with
  // the 95 made-up games the tests use.
  const fw = pstore.seedLeague({ slug: 'freightwise', name: 'Practice FreightWise', isPublic: true, compPlan: 'club', ratingSystem: 'both', ownerUserId: id.operator, inviteCode: 'FWTEST' });
  await pstore.addMembership(fw.id, id.operator, 'owner');
  let games = [];
  try {
    const res = await fetch(new URL('tests/fixtures/games-all.json', document.baseURI).href);
    games = await res.json();
  } catch (err) { games = []; }
  const fwNames = [];
  games.forEach((g) => ['SideA_Player1', 'SideA_Player2', 'SideB_Player1', 'SideB_Player2'].forEach((k) => { if (g[k] && fwNames.indexOf(g[k]) === -1) fwNames.push(g[k]); }));
  await must({ action: 'setLeagueName', passcode: PASSCODE, name: 'Practice FreightWise' });
  for (const name of fwNames) await must({ action: 'addPlayer', passcode: PASSCODE, name });
  for (const g of games) {
    await must({ action: 'logGame', passcode: PASSCODE, date: g.Date, format: g.Format, sideAPlayers: [g.SideA_Player1, g.SideA_Player2].filter(Boolean), sideBPlayers: [g.SideB_Player1, g.SideB_Player2].filter(Boolean), scoreA: g.ScoreA, scoreB: g.ScoreB });
  }

  await recentNights(must, fwNames);

  // One league per plan, each run by its owner (a signed-in session).
  const leagues = [
    { owner: 'free', name: 'Free Practice League', last: 'Free', players: 11 },
    { owner: 'lite', name: 'Lite Practice League', last: 'Lite', players: 8, isPublic: true },
    { owner: 'pro', name: 'Pro Practice League', last: 'Pro', players: 9 },
    { owner: 'club', name: 'Club Practice League', last: 'Club', players: 8 },
  ];
  const slugs = {};
  for (const l of leagues) {
    const made = await must({ action: 'createLeague', session: tok[l.owner], name: l.name, isPublic: Boolean(l.isPublic), playerName: l.last === 'Free' ? 'Fran Free' : 'Owner ' + l.last });
    const slug = made.league.slug;
    slugs[l.owner] = slug;
    const roster = names(l.last, l.players - 1);
    for (const name of roster) await must({ action: 'addPlayer', league: slug, session: tok[l.owner], name });
    // A handful of games so leaderboards aren't empty.
    for (let i = 0; i < 6; i++) {
      const p = [roster[i % roster.length], roster[(i + 1) % roster.length], roster[(i + 2) % roster.length], roster[(i + 3) % roster.length]];
      await must({ action: 'logGame', league: slug, session: tok[l.owner], date: new Date(Date.now() - (6 - i) * DAY).toISOString(), format: 'Doubles', sideAPlayers: [p[0], p[1]], sideBPlayers: [p[2], p[3]], scoreA: 11, scoreB: 4 + i });
    }
  }
  // The owners' own plans come from comp plans, not the trial that starting
  // a league gave them (Free Owner's trial is over).
  for (const k of ['lite', 'pro', 'club']) await pstore.saveAccount(id[k], { trialEndsAt: new Date(Date.now() - DAY).toISOString() });
  await pstore.saveAccount(id.free, { trialEndsAt: new Date(Date.now() - 16 * DAY).toISOString() });

  // Pro league: an admin, a scorer and a player, each linked to a player.
  const pro = await pstore.leagueBySlug(slugs.pro);
  for (const [key, role, player] of [['admin', 'admin', 'Ari Admin'], ['scorer', 'scorer', 'Sky Scorer'], ['player', 'player', 'Pat Player']]) {
    await pstore.addMembership(pro.id, id[key], role);
    await pstore.addLinkedPlayer(pro.id, player, id[key]);
  }
  // Pro Owner has used 1 of their 2 brackets this month.
  await pstore.logBracket(id.pro, pro.id, monthKey(Date.now(), 'America/Chicago'));

  // Phase 24: an owner of three leagues and a player in two, both back on
  // Free. The last league played in stays open; the rest wait.
  for (const [i, name] of ['Downgrade One', 'Downgrade Two', 'Downgrade Three'].entries()) {
    const made = await must({ action: 'createLeague', session: tok.dropped, name, playerName: 'Dana Downgrade' });
    const slug = made.league.slug;
    for (const player of names(['One', 'Two', 'Three'][i], 5)) await must({ action: 'addPlayer', league: slug, session: tok.dropped, name: player });
    const p = names(['One', 'Two', 'Three'][i], 4);
    for (let g = 0; g < 3; g++) await must({ action: 'logGame', league: slug, session: tok.dropped, date: new Date(Date.now() - (10 - i * 3 - g) * DAY).toISOString(), format: 'Doubles', sideAPlayers: [p[0], p[1]], sideBPlayers: [p[2], p[3]], scoreA: 11, scoreB: 5 + g });
  }
  for (const k of ['pro', 'club']) {
    const code = (await pstore.leagueBySlug(slugs[k])).inviteCode;
    await must({ action: 'joinLeague', session: tok.droppedPlayer, code, playerName: 'Devon Downgrade' });
  }
  // Devon played in the Club league, so that's the one that stays playable.
  const club = names('Club', 3);
  await must({ action: 'logGame', league: slugs.club, session: tok.club, date: new Date().toISOString(), format: 'Doubles', sideAPlayers: ['Devon Downgrade', club[0]], sideBPlayers: [club[1], club[2]], scoreA: 11, scoreB: 8 });
  for (const k of ['dropped', 'droppedPlayer']) {
    await pstore.saveAccount(id[k], { compPlan: null, compReason: null, trialStartedAt: new Date(Date.now() - 30 * DAY).toISOString(), trialEndsAt: new Date(Date.now() - 16 * DAY).toISOString() });
    await must({ action: 'myAccount', session: tok[k] }); // sorts their leagues out
  }

  // Phase 25: a league started 12 days ago, so its owner's trial ends in two.
  const trialLeague = await must({ action: 'createLeague', session: tok.trial, name: 'Trial Practice League', playerName: 'Terry Trial' });
  for (const name of names('Trial', 5)) await must({ action: 'addPlayer', league: trialLeague.league.slug, session: tok.trial, name });
  await pstore.saveAccount(id.trial, { trialStartedAt: new Date(Date.now() - 12 * DAY).toISOString(), trialEndsAt: new Date(Date.now() + 2 * DAY).toISOString() });

  // Phase 20: "Who's playing?" polls, two days out, with a few answers.
  // Pat Player and the owners haven't answered, so there's one to try.
  const inDays = (d) => todayIn(Date.now() + d * DAY, 'America/Chicago');
  const proPoll = await must({ action: 'createPoll', league: slugs.pro, session: tok.pro, date: inDays(2), startTime: '17:30', minutes: 90, note: 'Practice poll: courts 3 and 4' });
  await must({ action: 'answerPoll', league: slugs.pro, session: tok.admin, pollId: proPoll.poll.id, answer: 'yes' });
  await must({ action: 'answerPoll', league: slugs.pro, session: tok.scorer, pollId: proPoll.poll.id, answer: 'no' });
  await must({ action: 'createPoll', league: slugs.pro, session: tok.admin, date: inDays(5), startTime: '12:00', minutes: 60, note: '' });
  for (const k of ['free', 'lite', 'club']) {
    await must({ action: 'createPoll', league: slugs[k], session: tok[k], date: inDays(3), startTime: '18:00', minutes: 120, note: '' });
  }
  await must({ action: 'createPoll', session: tok.operator, date: inDays(2), startTime: '17:00', minutes: 120, note: 'Practice poll' });

  pstore.setFlag('test_logins', true);
  Object.values(world.stores).forEach((s) => Object.assign(s.db.profiles, state.profiles));
  state.tokens = {}; // the setup sessions aren't anyone's
  await comeOut();
  save();
}

// Phase 27: league nights in the last two full weeks, this week and last
// month, scored live, so the newest recaps have something to tell. The same
// games on the same days for everyone: a small random-number recipe with a
// fixed start.
async function recentNights(must, known) {
  const roster = known.length >= 8 ? known.slice(0, 8) : names('Practice', 8);
  if (known.length < 8) for (const name of roster) await must({ action: 'addPlayer', passcode: PASSCODE, name });
  let n = 20261224;
  const random = () => { n = (Math.imul(n, 1103515245) + 12345) & 0x7fffffff; return n / 0x7fffffff; };
  const [week, month] = latestRecaps(Date.now(), 'America/Chicago');
  const day = (key, add) => new Date(Date.parse(key + 'T00:00:00Z') + add * DAY).toISOString().slice(0, 10);
  const nights = [[month.key + '-04', 5], [month.key + '-11', 6], [month.key + '-18', 5], [day(week.key, -6), 5], [day(week.key, -4), 5], [day(week.key, 1), 7], [day(week.key, 3), 6], [day(week.key, 7), 4]];
  const today = todayIn(Date.now(), 'America/Chicago');
  for (const [date, count] of nights.filter(([d]) => d < today).sort()) {
    let at = zonedToUtcMs(date, '17:30', 'America/Chicago');
    for (let g = 0; g < count; g += 1) {
      const four = roster.slice().sort(() => random() - 0.5).slice(0, 4);
      const setup = { format: 'Doubles', sideA: four.slice(0, 2), sideB: four.slice(2), firstServingSide: random() < 0.5 ? 'A' : 'B', target: 11, startedAt: at };
      // The earlier in the list, the better the player.
      const strength = (names2) => names2.reduce((sum, name) => sum + 8 - roster.indexOf(name), 0);
      const share = strength(setup.sideA) / (strength(setup.sideA) + strength(setup.sideB));
      const events = [];
      let state = liveReplay(setup, events);
      while (!state.over) {
        const edge = state.servingSide === 'A' ? share : 1 - share;
        events.push({ at: at + (events.length + 1) * 14000, result: random() < 0.25 + 0.4 * edge ? 'Point' : 'Fault' });
        state = liveReplay(setup, events);
      }
      await must({ action: 'logGame', passcode: PASSCODE, date: new Date(at).toISOString(), format: 'Doubles', sideAPlayers: setup.sideA, sideBPlayers: setup.sideB, scoreA: state.scores.A, scoreB: state.scores.B, rallies: state.rallies });
      at += (events.length * 14 + 240) * 1000;
    }
  }
}

// What the database's hourly job does on the real servers: every league with
// a week or a month to look back on gets its recap.
async function comeOut() {
  const { pstore, handle } = world;
  for (const league of await pstore.allLeagues()) {
    pstore.db.jobTokens.practice = 'recaps';
    await handle({ method: 'POST', body: { action: 'runJob', token: 'practice', league: league.slug } });
  }
  delete pstore.db.jobTokens.practice;
}

async function ready() {
  if (world) return world;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch (err) { saved = null; }
  if (saved && saved.version === 6) {
    world = build(saved);
    await comeOut(); // a new week or month since last time
    return world;
  }
  await seed();
  return world;
}

// Another tab of the practice copy changed something (the TV page next to the
// scoring phone): read it again before the next answer (Phase 28).
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === STATE_KEY || e.key === null) world = null; });

let queue = Promise.resolve();

// request({ method: 'GET', params, session }) or request({ method: 'POST', body })
export function request(req) {
  const run = queue.then(async () => {
    const w = await ready();
    // Answers come one at a time here, so the live game's "wait until it
    // changes" would hold up the next tap for five seconds: answer right away
    // and the page asks again shortly (Phase 28).
    const { since, ...params } = req.params || {};
    const res = req.method === 'GET'
      ? await w.handle({ method: 'GET', params, session: req.session || '' })
      : await w.handle({ method: 'POST', body: req.body, client: '' });
    if (req.method !== 'GET') save(w);
    return res;
  });
  queue = run.catch(() => {});
  return run;
}

export const plans = PLAN_LIMITS;
