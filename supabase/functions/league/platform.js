// Many leagues, accounts, roles and plans (Phase 19), with no payments yet.
//
// This sits in front of the one-league handler (handler.js). Every request
// names its league (`league` = the league's short address; none means
// FreightWise, so the watch, the Shortcut, older phones and the Slack post
// keep working unchanged). This layer:
//   1. finds the league and the caller (a signed-in session, or a passcode,
//      which only works in FreightWise),
//   2. works out the caller's role there and the league's plan,
//   3. refuses what the role or plan doesn't allow, with an upgrade hint,
//   4. hands the request to that league's handler, marked with the role.
// Plus its own actions: start, join and switch leagues, members and roles,
// league settings, and the operator's plan switcher (comp plans stand in for
// paid plans until Stripe).
//
// createPlatform({ store, leagueHandler, auth, now, defaultSlug, env })
//   store          platform-pg.js or platform-memory.js
//   leagueHandler  (slug) -> handle() from handler.js for that league
//   auth           the same Supabase Auth helper handler.js uses
//   notifyLeague   (slug, message) -> { sent, skipped } sends a push notice to
//                  every phone that turned on that league's notifications
//                  (Phase 20 polls). Left out: no notices (tests, practice copy).
// returns handle({ method, params, body, client, session })
//   session: the sign-in sent in the x-league-session header (GET reads of
//   private leagues).

import * as PL from './plans.js';
import * as PO from './polls.js';
import { ACTOR } from './handler.js';

const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const SIGN_IN_AGAIN = 'Your sign-in has run out. Sign in again.';
const PRIVATE_LEAGUE = 'This league is private. Sign in and join it to see it.';
const NOT_STAFF = 'Only the league’s owner, admins or scorers can do that.';
const NOT_ADMIN = 'Only the league’s owner or an admin can do that.';
const READ_ONLY = 'This league is read-only until its owner upgrades again.';
const DAY_MS = 24 * 60 * 60 * 1000;
const OFFER_DAYS = 7; // how long an offer to hand over a league waits (Phase 24)
// What counts as logging a game (Phase 24): a person past "leagues you can
// be in" keeps everything else in a league they can only look at.
const RECORD_ACTIONS = ['logGame', 'pushLive', 'liveTap', 'liveSave', 'liveRematch'];

// Reads a player who isn't staff may still make, plus the account actions
// that handler.js already checks itself.
const ACCOUNT_ACTIONS = ['sendSignInCode', 'verifySignInCode', 'refreshSignIn', 'passwordSignIn', 'setLogin', 'whoAmI', 'claimPlayer', 'setMyName', 'checkIn', 'undoMyGame', 'deleteMyAccount'];
const OPEN_ACTIONS = ['pushSubscribe', 'pushUnsubscribe', 'pushStatus'];

function fail(message, extra) {
  const err = new Error(message);
  if (extra) Object.assign(err, extra);
  throw err;
}

export function createPlatform({ store, leagueHandler, auth = null, now = () => new Date(), defaultSlug = 'freightwise', env = () => undefined, notifyLeague = null }) {
  const nowMs = () => now().getTime();

  // ---- Who is calling ----

  async function userOf(token, required) {
    if (!token || typeof token !== 'string') {
      if (required) fail('Sign in first.');
      return null;
    }
    if (!auth) fail('Player sign-in isn’t turned on for this league yet.');
    const user = await auth.getUser(token);
    if (!user || !user.id) {
      if (required) fail(SIGN_IN_AGAIN);
      return null;
    }
    return user;
  }

  async function accountOf(userId) {
    return (await store.account(userId)) || { userId, compPlan: null, compUntil: null, trialEndsAt: null, trialStartedAt: null, isOperator: false, isTest: false, label: '' };
  }

  const owners = new WeakMap(); // league record -> its owner's account, when it was just read

  async function planOfLeague(league) {
    const owner = owners.has(league) ? owners.get(league) : league.ownerUserId ? await store.account(league.ownerUserId) : null;
    return PL.leaguePlan(league, owner, nowMs());
  }

  // ---- Leagues past a plan's limits (Phase 24) ----
  // An account's leagues are sorted out (plans.js shareOut) whenever its plan
  // isn't the one they were last sorted for: a downgrade, an upgrade, or a
  // trial that ran out, which nothing announces. It happens on the next
  // visit, so no job has to watch the clock.

  const isDue = (account) => Boolean(account) && PL.accountPlan(account, nowMs()) !== (account.settledPlan || 'free');

  async function standingOf(userId) {
    // FreightWise never freezes, whatever its plan row says.
    return (await store.standing(userId)).map((r) => (r.slug === defaultSlug ? { ...r, comped: true } : r));
  }

  async function settle(userId) {
    const plan = PL.accountPlan(await store.account(userId), nowMs());
    const was = await standingOf(userId);
    const next = PL.shareOut(was, PL.limitsOf(plan));
    const leagues = next.filter((r, i) => r.role === 'owner' && r.open !== was[i].open);
    const members = next.filter((r, i) => r.viewOnly !== was[i].viewOnly);
    const shut = (rows) => rows.some((r) => r.role === 'owner' && !r.open);
    const looking = (rows) => rows.some((r) => r.viewOnly);
    await store.applyStanding(userId, {
      plan, leagues, members,
      // Everything is open again: an old pick shouldn't decide the next time.
      clearRun: shut(was) && !shut(next),
      clearPlay: looking(was) && !looking(next),
    });
    // A league that closed or opened may free or fill a spot for a member
    // who is past their own limit.
    if (leagues.length) {
      for (const id of await store.viewOnlyPeople(leagues.map((l) => l.leagueId))) if (id !== userId) await settle(id);
    }
  }

  async function freshAccount(userId) {
    const account = await accountOf(userId);
    if (!isDue(account)) return account;
    await settle(userId);
    return accountOf(userId);
  }

  // The league named in a request, with its owner's leagues sorted out.
  async function freshLeague(slug) {
    const league = await leagueOrFail(slug);
    if (!league.ownerUserId) return league;
    const owner = await store.account(league.ownerUserId);
    if (isDue(owner)) {
      await settle(league.ownerUserId);
      return leagueOrFail(slug);
    }
    owners.set(league, owner);
    return league;
  }

  function neverCloses(league) {
    return Boolean(league.compPlan) || league.slug === defaultSlug;
  }

  // Can this member log games here on their own plan?
  async function canOnlyLook(league, userId, membership) {
    if (!membership || neverCloses(league) || userId === league.ownerUserId) return false;
    if (isDue(await store.account(userId))) {
      await settle(userId);
      return Boolean((await store.membership(league.id, userId)).viewOnly);
    }
    return Boolean(membership.viewOnly);
  }

  // A game that was being scored when the league closed can still finish.
  async function finishesLiveGame(league, body) {
    const saving = body.action === 'logGame' && body.requestId;
    const going = (body.action === 'pushLive' && !isLiveStart(body)) || (body.action === 'liveTap' && body.tap !== 'Rematch') || body.action === 'liveSave';
    if (!saving && !going) return false;
    // A save from the phone doesn't say which court it was on.
    const courts = saving ? Array.from({ length: 20 }, (_, i) => i + 1) : [body.court];
    for (const court of courts) {
      const rec = await leagueHandler(league.slug)({ method: 'GET', params: { action: 'getLive', court } });
      const live = rec && rec.live;
      if (!live || live.saved) continue;
      if (saving ? live.requestId === body.requestId : body.action !== 'pushLive' || live.requestId === (body.live || {}).requestId) return true;
    }
    return false;
  }

  function limitWords(kind, plan) {
    const limits = PL.limitsOf(plan);
    const n = kind === 'run' ? limits.maxOwned : limits.maxJoined;
    return 'Your ' + limits.label + ' plan lets you ' + (kind === 'run' ? 'run ' : 'play in ') + limitText(n, 'league');
  }

  // What the Leagues page needs to offer a pick: now (over the limit), or
  // ahead of a trial that ends (soon).
  async function picksOf(account, rows) {
    const t = nowMs();
    const plan = PL.accountPlan(account, t);
    const again = (at) => (at && Date.parse(at) + PL.SWITCH_DAYS * DAY_MS > t ? new Date(Date.parse(at) + PL.SWITCH_DAYS * DAY_MS).toISOString() : null);
    const out = {};
    for (const kind of ['run', 'play']) {
      const nowPick = PL.choices(rows, PL.limitsOf(plan), kind);
      if (nowPick) {
        out[kind] = { ...nowPick, planLabel: PL.limitsOf(plan).label, from: null, nextPickAt: again(kind === 'run' ? account.runPickedAt : account.playPickedAt) };
        continue;
      }
      const later = PL.planAfterTrial(account, t);
      const laterPick = later && PL.choices(rows, PL.limitsOf(later), kind);
      if (laterPick) out[kind] = { ...laterPick, planLabel: PL.limitsOf(later).label, from: account.trialEndsAt, nextPickAt: null };
    }
    return out;
  }

  // The person picks which leagues stay open (kind 'run') or which ones they
  // keep playing in ('play'). Past the limit, a pick holds for 30 days, so
  // one plan can't be passed around every league. Ahead of a trial's end it
  // can change any time.
  async function keepLeagues(user, body) {
    const kind = body.kind === 'play' ? 'play' : 'run';
    const slugs = [...new Set((Array.isArray(body.leagues) ? body.leagues : []).map(String))];
    const account = await freshAccount(user.id);
    const rows = await standingOf(user.id);
    const pick = (await picksOf(account, rows))[kind];
    if (!pick) fail('All your leagues are open, so there’s nothing to pick.');
    if (!pick.slots) fail(kind === 'run' ? 'Your plan’s spots are all used by leagues that always stay open.' : 'Your own league uses the spot your plan has.');
    if (!slugs.length) fail('Pick at least one league.');
    if (slugs.length > pick.slots) fail('Pick ' + limitText(pick.slots, 'league') + ' or fewer.');
    if (slugs.some((s) => !pick.leagues.some((l) => l.slug === s))) fail('That league isn’t one you can pick.');
    const same = slugs.every((s) => pick.leagues.some((l) => l.slug === s && l.open));
    if (!pick.from && !same && pick.nextPickAt) {
      fail('You switched less than ' + PL.SWITCH_DAYS + ' days ago. You can switch again on ' + new Date(pick.nextPickAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/Chicago' }) + ', or upgrade to open them all.', { upgrade: { feature: 'leagues', plan: PL.accountPlan(account, nowMs()), needs: 'pro' } });
    }
    await store.setKeeps(user.id, kind, rows.filter((r) => slugs.indexOf(r.slug) !== -1).map((r) => r.leagueId));
    if (!pick.from) {
      if (!same) await store.saveAccount(user.id, kind === 'run' ? { runPickedAt: now().toISOString() } : { playPickedAt: now().toISOString() });
      await settle(user.id);
    }
    return { ok: true, account: await accountSummary(user) };
  }

  async function leagueOrFail(slug) {
    const league = await store.leagueBySlug(String(slug || defaultSlug));
    if (!league) fail('That league doesn’t exist. Check the link, or pick a league.');
    return league;
  }

  async function operatorOrFail(user) {
    const account = await store.account(user.id);
    if (!account || !account.isOperator) fail('Only the app’s operator can do that.');
    return account;
  }

  // ---- What a league looks like to a caller ----

  async function usageOf(league, plan) {
    const limits = PL.limitsOf(plan);
    const players = await store.activePlayerCount(league.id);
    const out = { players, maxPlayers: limits.maxPlayers };
    if (limits.bracketsPerMonth) {
      const month = PL.monthKey(nowMs(), league.timeZone);
      out.bracketsThisMonth = league.ownerUserId ? await store.bracketCount(league.ownerUserId, month) : 0;
      out.bracketsPerMonth = limits.bracketsPerMonth;
      out.month = month;
    }
    return out;
  }

  async function leagueInfo(league, user) {
    const plan = await planOfLeague(league);
    const membership = user ? await store.membership(league.id, user.id) : null;
    const role = membership ? membership.role : null;
    const staffRole = role ? PL.effectiveRole(role, plan) : null;
    const canManage = role === 'owner' || staffRole === 'admin';
    const readOnly = league.status === 'read_only';
    const features = PL.featuresOf(plan);
    // A league closed by a downgrade keeps its history, Wrapped included.
    if (readOnly) features.wrapped = true;
    const info = {
      slug: league.slug,
      name: league.name,
      isPublic: league.isPublic,
      isDefault: league.slug === defaultSlug,
      plan,
      planLabel: PL.limitsOf(plan).label,
      comped: Boolean(league.compPlan),
      ratingSystem: features.ratingChoice ? league.ratingSystem : 'elo',
      savedRatingSystem: league.ratingSystem,
      features,
      usage: await usageOf(league, plan),
      myRole: role,
      myStaffRole: staffRole,
      rolePaused: Boolean(role && role !== 'player' && role !== 'owner' && !staffRole),
      readOnly,
      viewOnly: !readOnly && (await canOnlyLook(league, user && user.id, membership)),
    };
    if (canManage) info.inviteCode = league.inviteCode;
    if (role === 'owner') info.handover = await handoverOf(league);
    return info;
  }

  async function accountSummary(user) {
    const account = await freshAccount(user.id);
    const t = nowMs();
    const plan = PL.accountPlan(account, t);
    const limits = PL.limitsOf(plan);
    const leagues = await store.leaguesOfUser(user.id);
    const owned = leagues.filter((l) => l.role === 'owner').length;
    const out = {
      plan,
      planLabel: limits.label,
      source: PL.accountPlanSource(account, t),
      trialEndsAt: account.trialEndsAt && Date.parse(account.trialEndsAt) > t ? account.trialEndsAt : null,
      trialUsed: Boolean(account.trialStartedAt),
      compUntil: account.compPlan ? account.compUntil || null : null,
      isOperator: Boolean(account.isOperator),
      isTest: Boolean(account.isTest),
      owned,
      maxOwned: limits.maxOwned,
      joined: leagues.length,
      maxJoined: limits.maxJoined,
      leagues: [],
    };
    for (const l of leagues) {
      const plan = await planOfLeague(l);
      const readOnly = l.status === 'read_only';
      out.leagues.push({ slug: l.slug, name: l.name, role: l.role, plan, planLabel: PL.limitsOf(plan).label, isPublic: l.isPublic, readOnly, viewOnly: !readOnly && l.viewOnly && !neverCloses(l) });
    }
    // Phase 24: a pick to make when there are more leagues than the plan
    // covers (now, or once the trial ends), and leagues offered to them.
    out.picks = leagues.length > 1 ? await picksOf(account, await standingOf(user.id)) : {};
    out.offers = await offersFor(user);
    return out;
  }

  // ---- Starting and joining leagues ----

  function newInviteCode() {
    let code = '';
    while (code.length < 6) {
      for (const b of crypto.getRandomValues(new Uint8Array(12))) {
        if (b < 248 && code.length < 6) code += INVITE_ALPHABET[b % 31];
      }
    }
    return code;
  }

  function cleanLeagueName(v) {
    const name = String(v || '').trim().replace(/\s+/g, ' ');
    if (!name) fail('Give the league a name.');
    if (name.length > 60) fail('Keep the league name to 60 characters or fewer.');
    return name;
  }

  function slugFrom(name) {
    const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    return base.length >= 2 ? base : 'league';
  }

  async function freeSlug(name) {
    const base = slugFrom(name);
    for (let i = 0; i < 50; i++) {
      const slug = i === 0 ? base : base + '-' + (i + 1);
      if (!(await store.leagueBySlug(slug))) return slug;
    }
    fail('Couldn’t make a short address for that name. Try another name.');
  }

  function cleanPlayerName(v) {
    const name = String(v || '').trim().replace(/\s+/g, ' ');
    if (!name) return '';
    if (name.length > 60) fail('Keep the player name to 60 characters or fewer.');
    return name;
  }

  function limitText(limit, noun) {
    return limit === 1 ? '1 ' + noun : limit + ' ' + noun + 's';
  }

  async function checkCanJoinAnother(user, account) {
    const plan = PL.accountPlan(account, nowMs());
    const limits = PL.limitsOf(plan);
    const joined = (await store.leaguesOfUser(user.id)).length;
    if (!PL.under(limits.maxJoined, joined)) {
      fail('Your ' + limits.label + ' plan lets you be in ' + limitText(limits.maxJoined, 'league') + '. Upgrade to Pro to join more, or leave a league first.', { upgrade: { feature: 'leagues', plan, needs: 'pro' } });
    }
  }

  async function createLeague(user, body) {
    const name = cleanLeagueName(body.name);
    const playerName = cleanPlayerName(body.playerName);
    let account = await accountOf(user.id);
    // The first league an account starts gets 14 days of Pro, no card.
    if (!account.trialStartedAt) {
      const start = now();
      account = await store.saveAccount(user.id, {
        trialStartedAt: start.toISOString(),
        trialEndsAt: new Date(start.getTime() + PL.TRIAL_DAYS * DAY_MS).toISOString(),
      });
    }
    const plan = PL.accountPlan(account, nowMs());
    const limits = PL.limitsOf(plan);
    const mine = await store.leaguesOfUser(user.id);
    const owned = mine.filter((l) => l.role === 'owner').length;
    if (!PL.under(limits.maxOwned, owned)) {
      fail('Your ' + limits.label + ' plan lets you run ' + limitText(limits.maxOwned, 'league') + '. Upgrade to run more, or archive one first.', { upgrade: { feature: 'leagues', plan, needs: plan === 'pro' ? 'club' : 'pro' } });
    }
    if (!PL.under(limits.maxJoined, mine.length)) {
      fail('Your ' + limits.label + ' plan lets you be in ' + limitText(limits.maxJoined, 'league') + '. Upgrade to Pro, or leave a league first.', { upgrade: { feature: 'leagues', plan, needs: 'pro' } });
    }
    const league = await store.createLeague({
      slug: await freeSlug(name),
      name,
      ownerUserId: user.id,
      isPublic: body.isPublic === true,
      inviteCode: newInviteCode(),
      timeZone: 'America/Chicago',
    });
    if (playerName) await store.addLinkedPlayer(league.id, playerName, user.id);
    return { ok: true, league: await leagueInfo(league, user), account: await accountSummary(user) };
  }

  async function joinLeague(user, body) {
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) fail('Enter the 6-character league code.');
    const league = await store.leagueByInvite(code);
    if (!league) fail('That league code doesn’t work. Check it with the league owner.', { wrongGuess: true });
    if (await store.membership(league.id, user.id)) return { ok: true, already: true, league: await leagueInfo(league, user) };
    if ((await freshLeague(league.slug)).status === 'read_only') fail(READ_ONLY + ' New players can join then.');
    await checkCanJoinAnother(user, await accountOf(user.id));
    const playerName = cleanPlayerName(body.playerName);
    const claim = String(body.claimPlayerId || '');
    if (playerName || claim) {
      const plan = await planOfLeague(league);
      if (playerName) await checkPlayerRoom(league, plan);
      await store.addMembership(league.id, user.id, 'player');
      if (claim) await store.claimPlayer(league.id, claim, user.id);
      else await store.addLinkedPlayer(league.id, playerName, user.id);
    } else {
      await store.addMembership(league.id, user.id, 'player');
    }
    return { ok: true, league: await leagueInfo(league, user), account: await accountSummary(user) };
  }

  async function previewInvite(body) {
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) fail('Enter the 6-character league code.');
    const league = await store.leagueByInvite(code);
    if (!league) fail('That league code doesn’t work. Check it with the league owner.', { wrongGuess: true });
    return { name: league.name, slug: league.slug, unclaimed: await store.unclaimedPlayers(league.id) };
  }

  async function leaveLeague(user, league) {
    const m = await store.membership(league.id, user.id);
    if (!m) fail('You’re not in this league.');
    if (m.role === 'owner') fail('Owners can’t leave their own league. Hand it to someone else first.');
    await store.unlinkPlayerOfUser(league.id, user.id);
    await store.removeMembership(league.id, user.id);
    await settle(user.id); // a spot is free again
    return { ok: true, account: await accountSummary(user) };
  }

  async function checkPlayerRoom(league, plan) {
    const limits = PL.limitsOf(plan);
    const count = await store.activePlayerCount(league.id);
    if (!PL.under(limits.maxPlayers, count)) {
      fail('This league has ' + count + ' players, the most a ' + limits.label + ' league can have. Upgrade the league to add more, or archive a player first.', { upgrade: { feature: 'players', plan, needs: PL.PLANS[PL.rankOf(plan) + 1] || 'club' } });
    }
  }

  // ---- Members and roles ----

  async function manager(league, user) {
    const m = await store.membership(league.id, user.id);
    const plan = await planOfLeague(league);
    const role = m ? m.role : null;
    if (role !== 'owner' && PL.effectiveRole(role, plan) !== 'admin') fail(NOT_ADMIN);
    return { role, plan };
  }

  async function getMembers(league, user) {
    const me = await manager(league, user);
    return { members: await store.members(league.id), plan: me.plan, rolesOn: PL.limitsOf(me.plan).roles };
  }

  async function setMemberRole(league, user, body) {
    const me = await manager(league, user);
    const target = String(body.userId || '');
    const role = String(body.role || '');
    if (['admin', 'scorer', 'player'].indexOf(role) === -1) fail('Pick admin, scorer or player.');
    const m = await store.membership(league.id, target);
    if (!m) fail('That person isn’t in this league.');
    if (m.role === 'owner') fail('The owner’s role can’t be changed here.');
    if (role !== 'player' && !PL.limitsOf(me.plan).roles) throw PL.upgradeError('roles', me.plan);
    // Admins manage scorers and players, not other admins.
    if (me.role !== 'owner' && (m.role === 'admin' || role === 'admin')) fail('Only the owner can add or change admins.');
    await store.setRole(league.id, target, role);
    return { ok: true, members: await store.members(league.id) };
  }

  async function removeMember(league, user, body) {
    const me = await manager(league, user);
    const target = String(body.userId || '');
    const m = await store.membership(league.id, target);
    if (!m) fail('That person isn’t in this league.');
    if (m.role === 'owner') fail('The owner can’t be removed.');
    if (me.role !== 'owner' && m.role === 'admin') fail('Only the owner can remove an admin.');
    await store.unlinkPlayerOfUser(league.id, target);
    await store.removeMembership(league.id, target);
    await settle(target);
    return { ok: true, members: await store.members(league.id) };
  }

  // ---- Handing a league to someone else (Phase 24) ----
  // The owner offers it to a member; it changes hands only when that person
  // accepts (Noah's pick, Dec 23, 2026). The old owner stays on as an admin.
  // The league goes onto the new owner's plan, unless it's comped itself.

  function nameOfMember(m) {
    return m ? m.label || m.playerName || m.email || 'a member' : 'someone who left';
  }

  async function ownerOnly(league, user) {
    const m = await store.membership(league.id, user.id);
    if (!m || m.role !== 'owner') fail('Only the league’s owner can hand it over.');
  }

  function roomFor(row) {
    return PL.under(PL.limitsOf(PL.accountPlan(row.account, nowMs())).maxOwned, row.owned);
  }

  // What the league would be on with this person's plan behind it.
  function planUnder(league, account) {
    const plan = PL.leaguePlan(league, account, nowMs());
    return { plan, planLabel: PL.limitsOf(plan).label };
  }

  async function handoverOf(league) {
    const offer = await store.openOffer(league.id, now().toISOString());
    if (!offer || offer.fromUserId !== league.ownerUserId) return null;
    const to = (await store.members(league.id)).find((m) => m.userId === offer.toUserId);
    return to ? { to: nameOfMember(to), expiresAt: offer.expiresAt } : null;
  }

  async function handoverOptions(league, user) {
    await ownerOnly(league, user);
    const members = await store.members(league.id);
    const people = (await store.memberAccounts(league.id)).filter((r) => r.role !== 'owner').map((r) => ({
      userId: r.userId, name: nameOfMember(members.find((m) => m.userId === r.userId)), role: r.role, hasRoom: roomFor(r), ...planUnder(league, r.account),
    }));
    return { people, pending: await handoverOf(league), plan: await planOfLeague(league), comped: Boolean(league.compPlan), offerDays: OFFER_DAYS };
  }

  async function offerLeague(league, user, body) {
    await ownerOnly(league, user);
    const target = String(body.userId || '');
    if (target === user.id) fail('You already own this league.');
    const row = (await store.memberAccounts(league.id)).find((r) => r.userId === target);
    if (!row) fail('Pick someone who is in this league. They need to join with an account first.');
    const name = nameOfMember((await store.members(league.id)).find((m) => m.userId === target));
    if (!roomFor(row)) fail(name + ' already runs as many leagues as their plan allows. They can upgrade or hand one over first.');
    await store.createOffer({ leagueId: league.id, fromUserId: user.id, toUserId: target, expiresAt: new Date(nowMs() + OFFER_DAYS * DAY_MS).toISOString() });
    return { ok: true, pending: await handoverOf(league) };
  }

  async function takeBackOffer(league, user) {
    await ownerOnly(league, user);
    const offer = await store.openOffer(league.id, now().toISOString());
    if (offer) await store.closeOffer(offer.id, false);
    return { ok: true, pending: null };
  }

  async function offersFor(user) {
    const out = [];
    for (const offer of await store.offersTo(user.id, now().toISOString())) {
      const league = await store.leagueById(offer.leagueId);
      const row = league && (await store.memberAccounts(league.id)).find((r) => r.userId === user.id);
      if (!row || league.ownerUserId !== offer.fromUserId) continue;
      const from = (await store.members(league.id)).find((m) => m.userId === offer.fromUserId);
      const planNow = await planOfLeague(league);
      const players = await store.activePlayerCount(league.id);
      const next = planUnder(league, row.account);
      const max = PL.limitsOf(next.plan).maxPlayers;
      out.push({
        slug: league.slug, name: league.name, from: nameOfMember(from), expiresAt: offer.expiresAt, hasRoom: roomFor(row), comped: Boolean(league.compPlan),
        planNow, planNowLabel: PL.limitsOf(planNow).label, ...next, players, overCap: max !== null && players > max, maxPlayers: max,
      });
    }
    return out;
  }

  async function answerOffer(league, user, body) {
    const offer = await store.openOffer(league.id, now().toISOString());
    if (!offer || offer.toUserId !== user.id || offer.fromUserId !== league.ownerUserId) fail('That offer isn’t open any more. Ask the league’s owner.');
    if (body.accept !== true) {
      await store.closeOffer(offer.id, false);
      return { ok: true, accepted: false, account: await accountSummary(user) };
    }
    const row = (await store.memberAccounts(league.id)).find((r) => r.userId === user.id);
    if (!row) fail('Join this league first.');
    if (!roomFor(row)) {
      const plan = PL.accountPlan(row.account, nowMs());
      fail(limitWords('run', plan) + ', and you’re using ' + (row.owned === 1 ? 'it' : 'them all') + '. Upgrade, or hand one over first. The offer stays open until then.', { upgrade: { feature: 'leagues', plan, needs: plan === 'pro' ? 'club' : 'pro' } });
    }
    await giveLeague(league, user.id);
    await store.closeOffer(offer.id, true);
    return { ok: true, accepted: true, account: await accountSummary(user) };
  }

  // Moves the league, then sorts out both people's leagues: the old owner
  // may have room for one that was closed, and a closed league opens when
  // the new owner has room for it.
  async function giveLeague(league, userId) {
    const before = league.ownerUserId;
    await store.transferOwnership(league.id, userId);
    await settle(userId);
    if (before && before !== userId) await settle(before);
  }

  // An owner who deletes their account leaves each league to its
  // longest-serving admin with room for it. With no such admin the league
  // stays as it is, without an owner, and the operator can pick one.
  async function heirsOf(userId) {
    const out = [];
    const taken = {};
    for (const league of (await store.leaguesOfUser(userId)).filter((l) => l.role === 'owner')) {
      const heir = (await store.memberAccounts(league.id)).find((r) => r.role === 'admin' && roomFor({ ...r, owned: r.owned + (taken[r.userId] || 0) }));
      if (!heir) continue;
      taken[heir.userId] = (taken[heir.userId] || 0) + 1;
      out.push({ leagueId: league.id, userId: heir.userId });
    }
    return out;
  }

  async function setLeagueSettings(league, user, body) {
    const me = await manager(league, user);
    const patch = {};
    if ('isPublic' in body) {
      if (me.role !== 'owner') fail('Only the owner can make the league public or private.');
      patch.isPublic = body.isPublic === true;
    }
    if ('ratingSystem' in body) {
      const r = String(body.ratingSystem);
      if (PL.RATING_SYSTEMS.indexOf(r) === -1) fail('Pick a rating display.');
      if (!PL.limitsOf(me.plan).ratingChoice) throw PL.upgradeError('ratingChoice', me.plan);
      patch.ratingSystem = r;
    }
    if (body.newInviteCode === true) patch.inviteCode = newInviteCode();
    await store.updateLeague(league.id, patch);
    return { ok: true, league: await leagueInfo(await store.leagueBySlug(league.slug), user) };
  }

  // ---- The operator's plan switcher ----

  async function opOverview() {
    const t = nowMs();
    const accounts = (await store.allAccounts()).map((a) => ({
      userId: a.userId, email: a.email, label: a.label || '', isTest: Boolean(a.isTest), isOperator: Boolean(a.isOperator),
      compPlan: a.compPlan || null, compUntil: a.compUntil || null,
      trialEndsAt: a.trialEndsAt || null, trialActive: Boolean(a.trialEndsAt && Date.parse(a.trialEndsAt) > t),
      plan: PL.accountPlan(a, t),
    }));
    const leagues = [];
    for (const l of await store.allLeagues()) {
      leagues.push({
        slug: l.slug, name: l.name, isPublic: l.isPublic, compPlan: l.compPlan || null,
        ownerUserId: l.ownerUserId || null, plan: await planOfLeague(l), readOnly: l.status === 'read_only',
        players: await store.activePlayerCount(l.id), members: await store.members(l.id),
      });
    }
    return { accounts, leagues, plans: PL.PLANS.map((p) => PL.PLAN_LIMITS[p]), testLogins: await store.flag('test_logins') };
  }

  function planOrNull(v) {
    if (v === null || v === '' || v === undefined || v === 'none') return null;
    if (!PL.isPlan(String(v))) fail('Pick Free, Lite, Pro or Club.');
    return String(v);
  }

  async function opSetAccountPlan(body) {
    const userId = String(body.userId || '');
    if (!(await store.userExists(userId))) fail('Account not found.');
    const plan = planOrNull(body.plan);
    const patch = { compPlan: plan, compUntil: null, compReason: plan ? String(body.reason || 'Set by the operator').slice(0, 120) : null };
    if (body.endTrial === true) patch.trialEndsAt = now().toISOString();
    if (body.resetTrial === true) { patch.trialStartedAt = null; patch.trialEndsAt = null; }
    await store.saveAccount(userId, patch);
    await settle(userId);
    return opOverview();
  }

  async function opSetLeaguePlan(body) {
    const league = await leagueOrFail(body.slug);
    await store.updateLeague(league.id, { compPlan: planOrNull(body.plan) });
    if (league.ownerUserId) await settle(league.ownerUserId);
    return opOverview();
  }

  // Adds, changes or removes a member's role in any league. Join limits still
  // apply (the database checks them too), so the plan switcher shows what a
  // real person would run into.
  async function opSetRole(body) {
    const league = await leagueOrFail(body.slug);
    const userId = String(body.userId || '');
    if (!(await store.userExists(userId))) fail('Account not found.');
    const role = body.role ? String(body.role) : null;
    if (role && PL.ROLES.indexOf(role) === -1) fail('Pick owner, admin, scorer or player.');
    const m = await store.membership(league.id, userId);
    if (!role) {
      if (m && m.role === 'owner') fail('Pick a new owner first.');
      if (m) { await store.unlinkPlayerOfUser(league.id, userId); await store.removeMembership(league.id, userId); await settle(userId); }
      return opOverview();
    }
    if (role === 'owner') {
      if (!m) await checkCanJoinAnother({ id: userId }, await accountOf(userId));
      await giveLeague(league, userId);
      return opOverview();
    }
    if (!m) {
      await checkCanJoinAnother({ id: userId }, await accountOf(userId));
      await store.addMembership(league.id, userId, role);
    } else {
      if (m.role === 'owner') fail('Pick a new owner first.');
      await store.setRole(league.id, userId, role);
    }
    return opOverview();
  }

  // ---- Test sign-in (TEST project only) ----
  // Signs in as a made-up test account with no email and no password, so
  // each kind of user can be tried from one phone. Works only while the
  // database flag test_logins is on (set by hand on TEST, never on live),
  // and only for accounts marked as test accounts.

  async function testAccounts() {
    if (!(await store.flag('test_logins'))) return { available: false, accounts: [] };
    const t = nowMs();
    const accounts = [];
    for (const a of (await store.allAccounts()).filter((x) => x.isTest)) {
      const leagues = await store.leaguesOfUser(a.userId);
      accounts.push({ userId: a.userId, label: a.label || a.email, plan: PL.accountPlan(a, t), isOperator: Boolean(a.isOperator), leagues: leagues.map((l) => ({ name: l.name, role: l.role })) });
    }
    accounts.sort((x, y) => (x.label < y.label ? -1 : 1));
    return { available: true, accounts };
  }

  async function testSignIn(body) {
    if (!(await store.flag('test_logins'))) fail('Test sign-in is only on the TEST project.');
    const userId = String(body.userId || '');
    const account = await store.account(userId);
    if (!account || !account.isTest) fail('That isn’t a test account.');
    const email = await store.emailOf(userId);
    if (!auth || !auth.testSession) fail('Test sign-in isn’t set up on this server.');
    const s = await auth.testSession(email);
    return { session: { accessToken: s.accessToken, refreshToken: s.refreshToken, expiresAt: s.expiresAt } };
  }

  // ---- "Who's playing?" polls (Phase 20) ----
  // The owner or an admin asks the league who can play on a day, at a start
  // time, for a play window. Every member answers yes or no (one answer
  // each, changeable until play starts). In FreightWise, a signed-in player
  // linked to a player there counts as a member too. Open on every plan
  // (Noah's pick, Dec 22, 2026).

  async function pollMemberRole(league, user) {
    if (!user) return null;
    const m = await store.membership(league.id, user.id);
    if (m) return m.role;
    if (league.slug === defaultSlug && (await store.linkedPlayerName(league.id, user.id))) return 'player';
    return null;
  }

  async function canRunPolls(league, user) {
    if (!user) return false;
    const m = await store.membership(league.id, user.id);
    if (!m) return false;
    if (m.role === 'owner') return true;
    return PL.effectiveRole(m.role, await planOfLeague(league)) === 'admin';
  }

  async function pollViews(league, polls, user) {
    const votes = await store.pollVotes(polls.map((p) => p.id));
    const ids = new Set();
    polls.forEach((p) => { if (p.createdBy) ids.add(p.createdBy); });
    votes.forEach((v) => ids.add(v.userId));
    const names = await store.displayNames(league.id, [...ids]);
    const t = nowMs();
    return polls.map((p) => PO.pollView(p, votes.filter((v) => v.pollId === p.id), names, { nowMs: t, userId: user ? user.id : null }));
  }

  async function pollOrFail(league, pollId) {
    const id = String(pollId || '');
    const poll = id && id.length <= 64 ? await store.poll(league.id, id) : null;
    if (!poll) fail('That poll isn’t here any more.');
    return poll;
  }

  async function getPolls(league, user) {
    const role = await pollMemberRole(league, user);
    if (!league.isPublic && !role && !(user && (await store.account(user.id) || {}).isOperator)) fail(PRIVATE_LEAGUE, { privateLeague: true });
    const t = nowMs();
    const polls = await store.pollsOfLeague(league.id, new Date(t - PO.KEEP_CLOSED_DAYS * DAY_MS).toISOString());
    const views = await pollViews(league, polls, user);
    // Open polls first, soonest first; then closed ones, newest first.
    const open = views.filter((v) => v.open).sort((a, b) => (a.closesAt < b.closesAt ? -1 : 1));
    const closed = views.filter((v) => !v.open).sort((a, b) => (a.closesAt < b.closesAt ? 1 : -1));
    return {
      polls: open.concat(closed),
      canCreate: league.status !== 'read_only' && (await canRunPolls(league, user)),
      canAnswer: Boolean(role),
      signedIn: Boolean(user),
      timeZone: league.timeZone,
      today: PO.todayIn(t, league.timeZone),
    };
  }

  async function createPoll(league, user, body) {
    if (!(await canRunPolls(league, user))) fail(NOT_ADMIN);
    if (league.status === 'read_only') fail(READ_ONLY);
    const t = nowMs();
    const clean = PO.cleanPoll(body, { nowMs: t, timeZone: league.timeZone });
    if ((await store.openPollCount(league.id, new Date(t).toISOString())) >= PO.MAX_OPEN_POLLS) {
      fail('This league already has ' + PO.MAX_OPEN_POLLS + ' open polls. Cancel one, or wait for one to close.');
    }
    const poll = await store.createPoll({ leagueId: league.id, createdBy: user.id, ...clean });
    let push = { sent: 0, skipped: 'not set up' };
    if (notifyLeague) {
      try {
        push = (await notifyLeague(league.slug, PO.pollMessage(poll, league.slug, t))) || push;
      } catch (err) {
        console.error('poll push failed: ' + (err && err.message ? err.message : 'error'));
        push = { sent: 0, skipped: 'failed' };
      }
    }
    const [view] = await pollViews(league, [poll], user);
    return { ok: true, poll: view, push };
  }

  async function answerPoll(league, user, body) {
    if (!(await pollMemberRole(league, user))) fail(league.slug === defaultSlug ? 'Sign in and pick which player you are to answer polls.' : 'Join this league first.');
    const answer = PO.cleanAnswer(body.answer);
    const poll = await pollOrFail(league, body.pollId);
    if (poll.cancelledAt) fail('This poll was cancelled.');
    if (Date.parse(poll.closesAt) <= nowMs()) fail('This poll closed when play started.');
    await store.setPollVote(poll.id, user.id, answer, now().toISOString());
    const [view] = await pollViews(league, [poll], user);
    return { ok: true, poll: view };
  }

  async function cancelPoll(league, user, body) {
    if (!(await canRunPolls(league, user))) fail(NOT_ADMIN);
    const poll = await pollOrFail(league, body.pollId);
    if (!poll.cancelledAt) await store.cancelPoll(poll.id, now().toISOString());
    const [view] = await pollViews(league, [await store.poll(league.id, poll.id)], user);
    return { ok: true, poll: view };
  }

  // ---- Gates on the league's own actions ----

  function isLiveStart(body) {
    if (body.action === 'liveRematch' || (body.action === 'liveTap' && body.tap === 'Rematch')) return true;
    return body.action === 'pushLive' && body.live && Array.isArray(body.live.events) && body.live.events.length === 0 && !body.live.saved;
  }

  async function gateLeagueWrite(league, plan, body) {
    const limits = PL.limitsOf(plan);
    if (isLiveStart(body) && !limits.liveScoring) throw PL.upgradeError('liveScoring', plan);
    if (body.action === 'addPlayer' || body.action === 'unarchivePlayer') await checkPlayerRoom(league, plan);
    if (body.action === 'createBracket') {
      if (limits.bracketsPerMonth === 0) throw PL.upgradeError('brackets', plan);
      if (limits.bracketsPerMonth !== null) {
        const month = PL.monthKey(nowMs(), league.timeZone);
        const used = league.ownerUserId ? await store.bracketCount(league.ownerUserId, month) : 0;
        if (used >= limits.bracketsPerMonth) {
          fail('This league’s owner has used ' + used + ' of ' + limits.bracketsPerMonth + ' brackets this month (counted across their leagues). Club has no limit.', { upgrade: { feature: 'brackets', plan, needs: 'club' } });
        }
      }
    }
  }

  async function leagueRead(params, sessionToken) {
    const league = await leagueOrFail(params.league);
    if (!league.isPublic) {
      const user = await userOf(sessionToken, false);
      const allowed = user && ((await store.membership(league.id, user.id)) || (await store.account(user.id) || {}).isOperator);
      if (!allowed) fail(PRIVATE_LEAGUE, { privateLeague: true });
    }
    return leagueHandler(league.slug)({ method: 'GET', params });
  }

  async function leagueWrite(body, client) {
    const league = await freshLeague(body.league);
    const isDefault = league.slug === defaultSlug;
    const action = body.action;
    const request = { ...body };
    delete request.league;
    if (ACCOUNT_ACTIONS.indexOf(action) !== -1 || OPEN_ACTIONS.indexOf(action) !== -1) {
      if (OPEN_ACTIONS.indexOf(action) !== -1 && !league.isPublic) {
        const user = await userOf(body.session, true);
        if (!(await store.membership(league.id, user.id))) fail(PRIVATE_LEAGUE);
      }
      if (action === 'checkIn' && league.status === 'read_only') fail(READ_ONLY);
      if (action === 'deleteMyAccount') {
        const user = await userOf(body.session, true);
        const heirs = await heirsOf(user.id);
        const res = await leagueHandler(league.slug)({ method: 'POST', body: request, client });
        if (res.error) return res;
        await store.dropUser(user.id);
        for (const h of heirs) {
          await store.transferOwnership(h.leagueId, h.userId);
          await settle(h.userId);
        }
        return res;
      }
      if (action === 'claimPlayer' && !isDefault) {
        // A player invite in another league also makes the person a member.
        const user = await userOf(body.session, true);
        if (!(await store.membership(league.id, user.id))) {
          if (league.status === 'read_only') fail(READ_ONLY + ' New players can join then.');
          await checkCanJoinAnother(user, await accountOf(user.id));
          const res = await leagueHandler(league.slug)({ method: 'POST', body: request, client });
          if (!res.error) await store.addMembership(league.id, user.id, 'player');
          return res;
        }
      }
      return leagueHandler(league.slug)({ method: 'POST', body: request, client });
    }
    const plan = await planOfLeague(league);
    if (request.passcode) {
      // Passcodes are FreightWise's, during the move to accounts. New
      // leagues never take them.
      if (!isDefault) fail('Passcodes only work in the FreightWise league. Sign in instead.');
    } else if (request.session) {
      const user = await userOf(request.session, true);
      const m = await store.membership(league.id, user.id);
      if (m) {
        const role = PL.effectiveRole(m.role, plan);
        if (role) request[ACTOR] = role;
      }
      if (!request[ACTOR] && !(action === 'logGame' && m)) {
        if (!m && !isDefault) fail('Join this league first.');
        if (action !== 'logGame') fail(m && m.role !== 'player' ? 'Your ' + m.role + ' role is paused while this league is on ' + PL.limitsOf(plan).label + '. Scorer and admin roles are on Pro and up.' : NOT_STAFF);
      }
      if (RECORD_ACTIONS.indexOf(action) !== -1 && (await canOnlyLook(league, user.id, m)) && !(await finishesLiveGame(league, request))) {
        const mine = PL.accountPlan(await store.account(user.id), nowMs());
        fail(limitWords('play', mine) + '. You can still see this one. Pick where you play on the Leagues page, or upgrade.', { upgrade: { feature: 'leagues', plan: mine, needs: 'pro' } });
      }
    } else if (!isDefault) {
      fail('Sign in first.');
    }
    if (league.status === 'read_only' && !(await finishesLiveGame(league, request))) fail(READ_ONLY);
    await gateLeagueWrite(league, plan, request);
    const res = await leagueHandler(league.slug)({ method: 'POST', body: request, client });
    if (action === 'createBracket' && res && !res.error && league.ownerUserId) {
      await store.logBracket(league.ownerUserId, league.id, PL.monthKey(nowMs(), league.timeZone));
    }
    if (res && res.error === 'Incorrect passcode' && !isDefault) return { error: NOT_STAFF };
    return res;
  }

  async function doPost(body, client) {
    const action = body.action;
    switch (action) {
      case 'getPlans': return { plans: PL.PLANS.map((p) => PL.PLAN_LIMITS[p]), trialDays: PL.TRIAL_DAYS };
      case 'leagueInfo': {
        const league = await freshLeague(body.league);
        const user = await userOf(body.session, false);
        const operator = user ? Boolean((await store.account(user.id) || {}).isOperator) : false;
        if (!league.isPublic && !operator && !(user && (await store.membership(league.id, user.id)))) {
          return { slug: league.slug, name: league.name, isPublic: false, locked: true };
        }
        return leagueInfo(league, user);
      }
      case 'myAccount': return accountSummary(await userOf(body.session, true));
      case 'createLeague': return createLeague(await userOf(body.session, true), body);
      case 'previewInvite': return previewInvite(body);
      case 'joinLeague': return joinLeague(await userOf(body.session, true), body);
      case 'leaveLeague': return leaveLeague(await userOf(body.session, true), await leagueOrFail(body.league));
      case 'getMembers': return getMembers(await leagueOrFail(body.league), await userOf(body.session, true));
      case 'setMemberRole': return setMemberRole(await leagueOrFail(body.league), await userOf(body.session, true), body);
      case 'removeMember': return removeMember(await leagueOrFail(body.league), await userOf(body.session, true), body);
      case 'keepLeagues': return keepLeagues(await userOf(body.session, true), body);
      case 'handoverOptions': return handoverOptions(await freshLeague(body.league), await userOf(body.session, true));
      case 'offerLeague': return offerLeague(await freshLeague(body.league), await userOf(body.session, true), body);
      case 'takeBackOffer': return takeBackOffer(await leagueOrFail(body.league), await userOf(body.session, true));
      case 'answerOffer': return answerOffer(await freshLeague(body.league), await userOf(body.session, true), body);
      case 'setLeagueSettings': return setLeagueSettings(await leagueOrFail(body.league), await userOf(body.session, true), body);
      case 'getPolls': return getPolls(await freshLeague(body.league), await userOf(body.session, false));
      case 'createPoll': return createPoll(await freshLeague(body.league), await userOf(body.session, true), body);
      case 'answerPoll': return answerPoll(await leagueOrFail(body.league), await userOf(body.session, true), body);
      case 'cancelPoll': return cancelPoll(await leagueOrFail(body.league), await userOf(body.session, true), body);
      case 'testAccounts': return testAccounts();
      case 'testSignIn': return testSignIn(body);
      case 'opOverview': case 'opSetAccountPlan': case 'opSetLeaguePlan': case 'opSetRole': {
        await operatorOrFail(await userOf(body.session, true));
        if (action === 'opOverview') return opOverview();
        if (action === 'opSetAccountPlan') return opSetAccountPlan(body);
        if (action === 'opSetLeaguePlan') return opSetLeaguePlan(body);
        return opSetRole(body);
      }
      default: return leagueWrite(body, client);
    }
  }

  function errorOut(err) {
    if (err && err.severity) {
      // A database backstop (trigger) says no: its message is written for people.
      if (err.code === 'P0001' && err.message) return { error: err.message };
      console.error(err);
      return { error: 'The league server hit a problem. Try again in a moment.' };
    }
    const out = { error: (err && err.message) || String(err) };
    if (err && err.upgrade) out.upgrade = err.upgrade;
    if (err && err.privateLeague) out.privateLeague = true;
    return out;
  }

  return async function handle({ method, params = {}, body = '', client = '', session = '' }) {
    if (method === 'GET') {
      try {
        return await leagueRead(params, session);
      } catch (err) {
        return errorOut(err);
      }
    }
    let parsed = null;
    try { parsed = typeof body === 'string' ? JSON.parse(body) : body; } catch (e) { parsed = null; }
    if (!parsed || typeof parsed !== 'object') return { error: 'Send the request as JSON' };
    try {
      return await doPost(parsed, client);
    } catch (err) {
      const out = errorOut(err);
      if (parsed.action === 'liveTap' || parsed.action === 'liveSave' || parsed.action === 'liveRematch') out.text = out.error;
      return out;
    }
  };
}
