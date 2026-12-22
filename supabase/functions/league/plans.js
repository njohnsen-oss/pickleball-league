// Plans and limits (Phase 19): Free, Lite, Pro and Club, with no payments
// yet. The same numbers live in the league.plan_limits table (the database
// backstops read them there); this file is the copy the league function and
// the tests use, so a request never needs an extra read to know a limit.
//
// Who gets what:
//   - A league gets the features of its plan: its comp plan (set by the
//     operator, e.g. FreightWise = Club for life) or its owner's own plan,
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

// league: { compPlan }, owner: the owner's account record (or null).
export function leaguePlan(league, ownerAccount, nowMs) {
  return best(league && league.compPlan, accountPlan(ownerAccount, nowMs));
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

// The first day of the month in a time zone, as YYYY-MM-01, for counting
// brackets per calendar month.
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
  const err = new Error(FEATURE_NAMES[feature] + ' is on ' + need + ' and up. This league is on ' + limitsOf(plan).label + '.');
  err.upgrade = { feature, plan, needs: lowestPlanWith(feature) };
  return err;
}
