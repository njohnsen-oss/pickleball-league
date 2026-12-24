// The league on screen, its plan and your role in it (Phase 19).
// Asks the backend for leagueInfo once per page (remembering the last answer
// per data source and league, so pages draw at once), then:
//   - body classes: plan-free|lite|pro|club, lacks-<feature> for each
//     feature the league's plan doesn't have (live, brackets, wrapped,
//     recaps, rating-choice), rating-elo|pickle (one-system leagues), other-league (not FreightWise),
//     league-locked (a private league you aren't in)
//   - the "Leagues" link under the banner
//   - a 'leagueinfochange' event (js/admin.js re-checks member roles)
// Hiding things is only for the page; the league function checks every
// request again.

const LEAGUE_INFO_PREFIX = 'pickleballLeagueInfo:';
const LEAGUE_INFO_EVENT = 'leagueinfochange';
const FEATURE_LABELS = {
  liveScoring: 'Live scoring',
  ratingChoice: 'Choosing the rating display',
  wrapped: 'Wrapped, the year in review',
  recaps: 'Weekly and monthly recaps',
  roles: 'Scorer and admin roles',
  brackets: 'Tournament brackets',
  players: 'More players',
  leagues: 'More leagues',
};
const PLAN_LABELS = { free: 'Free', lite: 'Lite', pro: 'Pro', club: 'Club' };
const LOWEST_PLAN = { liveScoring: 'lite', ratingChoice: 'lite', wrapped: 'lite', recaps: 'pro', roles: 'pro', brackets: 'pro' };

function leagueInfoKey() {
  return LEAGUE_INFO_PREFIX + (APPS_SCRIPT_URL || '') + ':' + (currentLeagueSlug() || DEFAULT_LEAGUE_SLUG);
}

function cachedLeagueInfo() {
  try { return JSON.parse(localStorage.getItem(leagueInfoKey()) || 'null'); } catch (err) { return null; }
}

function leagueHas(feature) {
  const info = cachedLeagueInfo();
  if (!info || !info.features) return true; // older backend: nothing is gated
  return info.features[feature] !== false;
}

function applyLeagueInfo(info) {
  const body = document.body;
  if (!body) return;
  ['free', 'lite', 'pro', 'club'].forEach((p) => body.classList.toggle('plan-' + p, Boolean(info && info.plan === p)));
  const f = (info && info.features) || {};
  body.classList.toggle('lacks-live', f.liveScoring === false);
  body.classList.toggle('lacks-brackets', f.brackets === false);
  body.classList.toggle('lacks-wrapped', f.wrapped === false);
  body.classList.toggle('lacks-recaps', f.recaps === false);
  body.classList.toggle('lacks-rating-choice', f.ratingChoice === false);
  // Only a one-system league hides the other rating; "both" needs no class.
  const rating = (info && info.ratingSystem) || (isDefaultLeague() ? 'both' : 'elo');
  ['elo', 'pickle'].forEach((r) => body.classList.toggle('rating-' + r, rating === r));
  body.classList.toggle('other-league', !isDefaultLeague());
  body.classList.toggle('league-locked', Boolean(info && info.locked));
  body.classList.toggle('league-read-only', Boolean(info && info.readOnly));
  renderClosedStrip(info);
  renderNoticeStrips(info);
  // A spot marked data-plan-gate="<feature>" shows the upgrade card when the
  // league's plan lacks that feature (and is empty otherwise).
  document.querySelectorAll('[data-plan-gate]').forEach((el) => {
    const feature = el.getAttribute('data-plan-gate');
    el.innerHTML = f[feature] === false ? upgradeCardHtml(feature, info) : '';
  });
  const usage = document.getElementById('bk-usage');
  if (usage) {
    const u = (info && info.usage) || {};
    usage.hidden = !u.bracketsPerMonth;
    if (u.bracketsPerMonth) usage.textContent = (u.bracketsThisMonth || 0) + ' of ' + u.bracketsPerMonth + ' brackets used this month. Club has no limit.';
  }
  document.dispatchEvent(new CustomEvent(LEAGUE_INFO_EVENT, { detail: { info } }));
}

// Phase 24: a league waiting read-only because its owner runs more than their
// plan covers, or one you can only look at because you're in more than yours.
function closedLeagueText(info) {
  if (info.archived) {
    return info.myRole === 'owner'
      ? 'You archived this league, so it’s read-only. Everything is still here. Open it again from the Leagues page.'
      : 'This league’s owner archived it, so it’s read-only. The leaderboard, history and Wrapped are still here.';
  }
  if (info.readOnly) {
    return info.myRole === 'owner'
      ? 'This league is read-only: you run more leagues than your plan covers. Everything is still here. Pick which one stays open, hand one over, or upgrade.'
      : 'This league is read-only for now, because its owner’s plan covers fewer leagues. The leaderboard, history and Wrapped are still here.';
  }
  return 'You can see everything here but not log games: you’re in more leagues than your plan covers.';
}

function renderClosedStrip(info) {
  const old = document.getElementById('league-closed');
  const banner = document.getElementById('league-banner');
  if (old) old.remove();
  if (!info || !(info.readOnly || info.viewOnly) || !banner) return;
  // The Leagues page says it on its own cards; the TV board stays as it is.
  if (/(^|\/)(live-view|leagues)\.html$/.test(window.location.pathname)) return;
  const strip = document.createElement('a');
  strip.id = 'league-closed';
  strip.className = 'league-closed';
  strip.href = 'leagues.html';
  strip.textContent = closedLeagueText(info);
  (document.getElementById('league-switch') || banner).insertAdjacentElement('afterend', strip);
}

// Phase 25: news for this person, whichever league is on screen: a league
// someone offers them, or their Pro trial about to end. Each has its own
// strip on every page; the Leagues page has full cards for both, and the TV
// board stays as it is.
function noticeLines(info) {
  const n = (info && info.notices) || {};
  const lines = (n.offers || []).map((o) => `${o.from} wants to hand you ${o.name}. Tap to answer.`);
  if (n.trial && Date.parse(n.trial.endsAt) > Date.now()) {
    const day = new Date(n.trial.endsAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    lines.push(`Your Pro trial ends ${day}. After that your leagues are on ${n.trial.planLabel}, and nothing is deleted.`);
  }
  return lines;
}

function renderNoticeStrips(info) {
  document.querySelectorAll('.league-notice').forEach((el) => el.remove());
  const banner = document.getElementById('league-banner');
  if (!banner || /(^|\/)(live-view|leagues)\.html$/.test(window.location.pathname)) return;
  let after = document.getElementById('league-closed') || document.getElementById('league-switch') || banner;
  noticeLines(info).forEach((text) => {
    const strip = document.createElement('a');
    strip.className = 'league-closed league-notice';
    strip.href = 'leagues.html';
    strip.textContent = text;
    after.insertAdjacentElement('afterend', strip);
    after = strip;
  });
}

let leagueInfoLoad = null;
function loadLeagueInfo(force) {
  if (leagueInfoLoad && !force) return leagueInfoLoad;
  leagueInfoLoad = (async () => {
    const session = typeof currentSessionToken === 'function' ? await currentSessionToken().catch(() => null) : null;
    const payload = session ? { session } : {};
    const info = await apiPost('leagueInfo', payload);
    try { localStorage.setItem(leagueInfoKey(), JSON.stringify(info)); } catch (err) { /* private browsing */ }
    applyLeagueInfo(info);
    return info;
  })().catch((err) => {
    // An older backend doesn't know leagueInfo: leave everything as it was.
    if (/Unknown action/.test(err.message)) return null;
    // The league picked on this phone is gone: back to FreightWise.
    if (/league doesn’t exist/.test(err.message) && !isDefaultLeague()) {
      setCurrentLeague('');
      window.location.reload();
      return null;
    }
    return cachedLeagueInfo();
  });
  return leagueInfoLoad;
}

// The card a page shows instead of a feature the league's plan doesn't have.
// No prices yet: plans are switched by the operator while they're tested.
function upgradeCardHtml(feature, info) {
  const i = info || cachedLeagueInfo() || {};
  const need = PLAN_LABELS[LOWEST_PLAN[feature] || 'pro'];
  const now = PLAN_LABELS[i.plan] || 'Free';
  const who = i.myRole === 'owner' ? 'You can upgrade this league from the Leagues page.' : 'The league owner can upgrade it.';
  return '<div class="upgrade-card" role="note">'
    + '<div class="modal-kicker">' + need + ' and up</div>'
    + '<h2>' + FEATURE_LABELS[feature] + '</h2>'
    + '<p>This league is on ' + now + '. ' + FEATURE_LABELS[feature] + ' comes with ' + need + ', Pro and Club. ' + who + '</p>'
    + '<a class="btn" href="leagues.html#plans">See plans</a>'
    + '</div>';
}

// For an error a write came back with: the upgrade card if it's about the
// plan, otherwise null (show the message as usual).
function upgradeCardForError(err) {
  if (!err || !err.upgrade) return null;
  const f = err.upgrade.feature;
  if (LOWEST_PLAN[f]) return upgradeCardHtml(f);
  const need = PLAN_LABELS[err.upgrade.needs] || 'a bigger plan';
  return '<div class="upgrade-card" role="note"><div class="modal-kicker">' + need + ' and up</div><h2>' + FEATURE_LABELS[f] + '</h2>'
    + '<p>' + String(err.message).replace(/[<>&]/g, '') + '</p><a class="btn" href="leagues.html#plans">See plans</a></div>';
}

function renderLeagueSwitch() {
  const banner = document.getElementById('league-banner');
  if (!banner || document.getElementById('league-switch')) return;
  if (/(^|\/)live-view\.html$/.test(window.location.pathname)) return; // the TV board stays as it is
  const link = document.createElement('a');
  link.id = 'league-switch';
  link.className = 'league-switch' + (IS_DEMO ? '' : ' signin-only');
  link.href = 'leagues.html';
  link.textContent = 'Leagues';
  banner.insertAdjacentElement('afterend', link);
}

function startLeagueContext() {
  const cached = cachedLeagueInfo();
  if (cached) applyLeagueInfo(cached);
  else applyLeagueInfo(null);
  renderLeagueSwitch();
  if (APPS_SCRIPT_URL) loadLeagueInfo();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startLeagueContext);
else startLeagueContext();
// Signing in or out changes your role here.
let lastSignedIn = null;
document.addEventListener('signinchange', () => {
  const now = typeof getSignIn === 'function' && getSignIn() ? (getSignIn().accessToken || '').slice(-12) : '';
  if (lastSignedIn === null) { lastSignedIn = now; return; }
  if (now === lastSignedIn) return;
  lastSignedIn = now;
  loadLeagueInfo(true);
});
