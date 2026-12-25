// Plans and limits (Phase 19): Free, Lite, Pro and Club, with no payments
// yet. The same numbers live in the league.plan_limits table (the database
// backstops read them there); this file is the copy the league function and
// the tests use, so a request never needs an extra read to know a limit.
//
// Who gets what:
//   - A league gets the features of its plan: its comp plan (set by the
//     operator, e.g. the founding league = Club for life) or its owner's own plan,
//     whichever is better.
//   - A person's own plan sets how many leagues they can run and be in.
//   - A person's own plan is their comp plan (set by the operator, the
//     stand-in for a paid plan until Stripe), or a 14-day Pro trial that
//     starts the first time they start a league, or Free.
// `null` in a limit means unlimited.

export const PLANS = ['free', 'lite', 'pro', 'club'];

export const PLAN_LIMITS = {
  free: { plan: 'free', label: 'Free', maxPlayers: 12, maxOwned: 1, maxJoined: 1, liveScoring: false, ratingChoice: false, wrapped: false, recaps: false, roles: false, bracketsPerMonth: 0 },
  lite: { plan: 'lite', label: 'Lite', maxPlayers: 30, maxOwned: 1, maxJoined: 1, liveScoring: true, ratingChoice: true, wrapped: true, recaps: false, roles: false, bracketsPerMonth: 0 },
  pro: { plan: 'pro', label: 'Pro', maxPlayers: 60, maxOwned: 3, maxJoined: null, liveScoring: true, ratingChoice: true, wrapped: true, recaps: true, roles: true, bracketsPerMonth: 2 },
  club: { plan: 'club', label: 'Club', maxPlayers: null, maxOwned: null, maxJoined: null, liveScoring: true, ratingChoice: true, wrapped: true, recaps: true, roles: true, bracketsPerMonth: null },
};

export const TRIAL_DAYS = 14;
export const TRIAL_PLAN = 'pro';

export const ROLES = ['owner', 'admin', 'scorer', 'player'];
export const RATING_SYSTEMS = ['elo', 'pickle', 'both'];

// The plan names a person sees, and the feature each upgrade card is about.
export const FEATURE_NAMES = {
  liveScoring: 'Live scoring',
  ratingChoice: 'Choosing the rating display',
  wrapped: 'Wrapped (year in review)',
  recaps: 'Weekly and monthly recaps',
  roles: 'Scorer and admin roles',
  brackets: 'Tournament brackets',
};

export function rankOf(plan) {
  const i = PLANS.indexOf(plan);
  return i === -1 ? 0 : i;
}

export function isPlan(plan) {
  return PLANS.indexOf(plan) !== -1;
}

export function best(...plans) {
  return plans.filter(isPlan).sort((a, b) => rankOf(b) - rankOf(a))[0] || 'free';
}

export function limitsOf(plan) {
  return PLAN_LIMITS[isPlan(plan) ? plan : 'free'];
}

// The cheapest plan that has a feature, for upgrade cards ("on Lite and up").
export function lowestPlanWith(feature) {
  return PLANS.filter((p) => {
    const l = PLAN_LIMITS[p];
    if (feature === 'brackets') return l.bracketsPerMonth !== 0;
    return Boolean(l[feature]);
  })[0] || 'club';
}

function active(untilIso, nowMs) {
  return !untilIso || Date.parse(untilIso) > nowMs;
}

// account: { compPlan, compUntil, trialEndsAt } (any may be missing).
export function accountPlan(account, nowMs) {
  if (!account) return 'free';
  const comp = account.compPlan && active(account.compUntil, nowMs) ? account.compPlan : null;
  const trial = account.trialEndsAt && Date.parse(account.trialEndsAt) > nowMs ? TRIAL_PLAN : null;
  return best(comp, trial);
}

// Where an account's plan comes from, for the plan card: 'comp', 'trial' or 'free'.
export function accountPlanSource(account, nowMs) {
  const plan = accountPlan(account, nowMs);
  if (plan === 'free') return 'free';
  const comp = account.compPlan && active(account.compUntil, nowMs) ? account.compPlan : null;
  return comp && rankOf(comp) >= rankOf(plan) ? 'comp' : 'trial';
}

// The plan the operator gave a league, while it lasts (Phase 25: it can have
// an end date), or null.
export function leagueComp(league, nowMs) {
  return league && league.compPlan && active(league.compUntil, nowMs) ? league.compPlan : null;
}

// league: { compPlan, compUntil }, owner: the owner's account record (or null).
export function leaguePlan(league, ownerAccount, nowMs) {
  return best(leagueComp(league, nowMs), accountPlan(ownerAccount, nowMs));
}

// What a member's role does in a league on this plan. Owners always act as
// the league admin. Admins and scorers only act on plans with roles (Pro and
// Club); on other plans they keep the role but it's paused.
export function effectiveRole(role, plan) {
  if (role === 'owner') return 'admin';
  if (role === 'admin' || role === 'scorer') return limitsOf(plan).roles ? role : null;
  return null;
}

export function under(limit, count) {
  return limit === null || limit === undefined || count < limit;
}

// The month in a time zone, as YYYY-MM, for counting brackets per calendar
// month.
export function monthKey(nowMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'America/Chicago', year: 'numeric', month: '2-digit' }).format(new Date(nowMs));
  return parts.slice(0, 7);
}

// The features a page needs to decide what to show, from the league's plan.
export function featuresOf(plan) {
  const l = limitsOf(plan);
  return {
    liveScoring: l.liveScoring,
    ratingChoice: l.ratingChoice,
    wrapped: l.wrapped,
    recaps: l.recaps,
    roles: l.roles,
    brackets: l.bracketsPerMonth !== 0,
    bracketsPerMonth: l.bracketsPerMonth,
    maxPlayers: l.maxPlayers,
  };
}

// The message and upgrade hint for a feature a league's plan doesn't have.
export function upgradeError(feature, plan) {
  const need = PLAN_LIMITS[lowestPlanWith(feature)].label;
  const err = new Error(FEATURE_NAMES[feature] + (/s$/.test(FEATURE_NAMES[feature]) ? ' are on ' : ' is on ') + need + ' and up. This league is on ' + limitsOf(plan).label + '.');
  err.upgrade = { feature, plan, needs: lowestPlanWith(feature) };
  return err;
}

// ---------------------------------------------------------------------
// Phase 24: which leagues stay open when a person is in, or runs, more
// than their plan covers (a downgrade, or a trial that ended). Nothing is
// deleted: the rest wait, read-only, until the plan (or a handover) makes
// room again.
//   run   leagues they own. Past the limit, a league is read-only for
//         everyone in it: leaderboard, history and Wrapped stay open.
//   play  leagues they're in. Past the limit, they can still see a league
//         but not log games there. Nobody else notices.
// Who stays open, in this order: leagues the operator comped (never frozen;
// they still use a slot), the ones the person picked, the ones that are
// open now (so nothing flips by itself), the last one played in, the oldest.
// ---------------------------------------------------------------------

export const SWITCH_DAYS = 30; // how often a person over the limit may change their pick

const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);

function order(rows, kind) {
  const run = kind === 'run';
  const score = (r) => [
    r.comped ? 1 : 0,
    // A read-only league needs no spot to play in, and the open league they
    // run comes first: an owner always plays at home.
    run ? 0 : r.open ? 1 : 0,
    run ? 0 : r.role === 'owner' ? 1 : 0,
    (run ? r.keepRun : r.keepPlay) ? 1 : 0,
    (run ? r.open : !r.viewOnly) ? 1 : 0,
    time(run ? r.lastGameAt : r.myLastGameAt),
    -time(run ? r.createdAt : r.joinedAt),
  ];
  return rows.map((r) => ({ r, s: score(r) })).sort((a, b) => {
    for (let i = 0; i < a.s.length; i++) if (a.s[i] !== b.s[i]) return b.s[i] - a.s[i];
    return a.r.slug < b.r.slug ? -1 : 1;
  }).map((x) => x.r);
}

function stayOpen(rows, limit, kind) {
  const list = order(rows, kind);
  return new Set(list.filter((r, i) => r.comped || limit === null || i < limit).map((r) => r.slug));
}

// rows: one per league the person is in (platform-*.js standing()):
//   { leagueId, slug, name, role, comped, open, viewOnly, keepRun, keepPlay,
//     lastGameAt, myLastGameAt, createdAt, joinedAt }
// Returns the same leagues with what each should be on these limits.
export function shareOut(rows, limits) {
  const owned = rows.filter((r) => r.role === 'owner');
  const openRun = stayOpen(owned, limits.maxOwned, 'run');
  const after = rows.map((r) => ({ ...r, open: r.role === 'owner' ? openRun.has(r.slug) : r.open }));
  const openPlay = stayOpen(after, limits.maxJoined, 'play');
  return after.map((r) => ({ ...r, viewOnly: !openPlay.has(r.slug) }));
}

// What a person past a limit can pick from: { limit, slots, leagues }, or
// null when everything fits. `slots` leaves out leagues that are always open.
// `open` on each league is what it is now, or would be on these limits.
export function choices(rows, limits, kind) {
  const run = kind === 'run';
  const limit = run ? limits.maxOwned : limits.maxJoined;
  const out = shareOut(rows, limits);
  const mine = out.filter((r) => (run ? r.role === 'owner' : r.open));
  if (limit === null || mine.length <= limit) return null;
  const fixed = mine.filter((r) => r.comped || (!run && r.role === 'owner'));
  const pick = mine.filter((r) => fixed.indexOf(r) === -1);
  if (!pick.length) return null;
  return {
    limit, slots: Math.max(0, limit - fixed.length), always: fixed.map((r) => r.name),
    leagues: pick.map((r) => ({ slug: r.slug, name: r.name, open: run ? r.open : !r.viewOnly })),
  };
}

// The plan an account falls back to when its trial ends, or null when the
// trial isn't what holds its plan up.
export function planAfterTrial(account, nowMs) {
  if (accountPlanSource(account, nowMs) !== 'trial') return null;
  return accountPlan({ ...account, trialEndsAt: null }, nowMs);
}

// ---------------------------------------------------------------------
// Phase 25: the 14-day Pro trial says when it's about to end, in the app
// and in a notice: 3 days before, and 1 day before.
// ---------------------------------------------------------------------

export const TRIAL_REMINDER_DAYS = [3, 1];
const DAY = 24 * 60 * 60 * 1000;

// The trial that's about to end (3 days or less), or null: { endsAt, plan },
// where `plan` is what the account has after it.
export function trialEnding(account, nowMs) {
  const plan = planAfterTrial(account, nowMs);
  if (!plan) return null;
  const left = Date.parse(account.trialEndsAt) - nowMs;
  return left <= TRIAL_REMINDER_DAYS[0] * DAY ? { endsAt: account.trialEndsAt, plan } : null;
}

// Which notice is due and hasn't been sent: 3, 1 or null.
// account.trialReminded is the last one sent.
export function trialReminderDue(account, nowMs) {
  const ending = trialEnding(account, nowMs);
  if (!ending) return null;
  const left = Date.parse(ending.endsAt) - nowMs;
  const step = left <= TRIAL_REMINDER_DAYS[1] * DAY ? TRIAL_REMINDER_DAYS[1] : TRIAL_REMINDER_DAYS[0];
  return account.trialReminded && account.trialReminded <= step ? null : step;
}
