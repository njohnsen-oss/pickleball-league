// Player sign-in (Phase 17).
// A player signs in on signin.html with a 6-digit code from their email.
// The league function does the Supabase Auth calls, so the site holds no key
// and a ?api= link (like the TEST link) signs in to that backend's accounts.
//
// The sign-in is kept per data source in this browser:
//   { accessToken, refreshToken, expiresAt, me }
// `me` is { email, displayName, player: { PlayerId, Name } | null, checkedIn, day }.
// Body classes: .account-signed-in (signed in) and .player-signed-in (signed
// in and linked to a player, so they can log their own games and check in).
// Hiding controls is UX; the league function checks every request again.

const SIGN_IN_STORAGE_PREFIX = 'pickleballSignIn:';
const SIGN_IN_EVENT = 'signinchange';

function signInStorageKey() {
  return SIGN_IN_STORAGE_PREFIX + (typeof APPS_SCRIPT_URL === 'string' ? APPS_SCRIPT_URL : '');
}

function getSignIn() {
  try {
    const raw = localStorage.getItem(signInStorageKey());
    const s = raw ? JSON.parse(raw) : null;
    return s && s.accessToken && s.refreshToken ? s : null;
  } catch (err) {
    return null;
  }
}

function saveSignIn(session, me) {
  const prev = getSignIn() || {};
  const next = {
    accessToken: session ? session.accessToken : prev.accessToken,
    refreshToken: session ? session.refreshToken : prev.refreshToken,
    expiresAt: session ? Number(session.expiresAt) || 0 : prev.expiresAt,
    me: me === undefined ? prev.me || null : me,
  };
  try { localStorage.setItem(signInStorageKey(), JSON.stringify(next)); } catch (err) { /* private browsing */ }
  applySignInState();
  return next;
}

function clearSignIn() {
  try { localStorage.removeItem(signInStorageKey()); } catch (err) { /* nothing saved */ }
  applySignInState();
}

function signedInMe() {
  const s = getSignIn();
  return s ? s.me || null : null;
}

function isPlayerSignedIn() {
  const me = signedInMe();
  return Boolean(me && me.player);
}

function isSignInError(err) {
  return /sign in (again|first)|sign-in has run out/i.test(String(err && err.message));
}

// A fresh access token, refreshing it first when it's about to run out.
// Returns null (and forgets the sign-in) when it can't be refreshed.
let refreshing = null;
async function currentSessionToken() {
  const s = getSignIn();
  if (!s) return null;
  if (s.expiresAt && s.expiresAt * 1000 - Date.now() > 60 * 1000) return s.accessToken;
  if (!refreshing) {
    refreshing = apiPost('refreshSignIn', { refreshToken: s.refreshToken })
      .then((res) => saveSignIn(res.session).accessToken)
      .catch((err) => {
        if (isSignInError(err)) { clearSignIn(); return null; }
        throw err; // offline or server trouble: keep the sign-in for next time
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

// POST as the signed-in player. Forgets a sign-in the server no longer takes.
async function accountPost(action, payload) {
  const session = await currentSessionToken();
  if (!session) throw new Error('Sign in first.');
  try {
    return await apiPost(action, { ...(payload || {}), session });
  } catch (err) {
    if (isSignInError(err)) clearSignIn();
    throw err;
  }
}

async function refreshMe() {
  const me = await accountPost('whoAmI', {});
  saveSignIn(null, me);
  return me;
}

// What a write sends: the passcode when this browser is unlocked for staff,
// otherwise a linked player's sign-in, otherwise ask for a passcode.
// Returns { passcode } or { session }, or null when cancelled.
async function writeCredential() {
  const staff = typeof isStaffUnlocked === 'function' && isStaffUnlocked();
  if (!staff && isPlayerSignedIn()) {
    const session = await currentSessionToken();
    if (session) return { session };
  }
  if (typeof getOrPromptPasscode !== 'function') return null;
  const passcode = await getOrPromptPasscode();
  return passcode ? { passcode } : null;
}

function accountLabel(me) {
  if (!me) return 'Sign in';
  const name = (me.displayName || (me.player && me.player.Name) || me.email || '').trim();
  return name ? name.split(/\s+/)[0] : 'Account';
}

function applySignInState() {
  const s = getSignIn();
  const me = s ? s.me : null;
  document.body.classList.toggle('account-signed-in', Boolean(s));
  document.body.classList.toggle('player-signed-in', Boolean(me && me.player));
  const btn = document.getElementById('account-btn');
  if (btn) {
    btn.textContent = s ? accountLabel(me) : 'Sign in';
    btn.classList.toggle('signed-in', Boolean(s));
    btn.setAttribute('aria-label', s ? 'Your account' : 'Sign in');
  }
  document.dispatchEvent(new CustomEvent(SIGN_IN_EVENT, { detail: { me } }));
}

function buildAccountButton() {
  const header = document.querySelector('header.top-bar');
  if (!header || document.getElementById('account-btn') || document.body.classList.contains('no-account-button')) {
    applySignInState();
    return;
  }
  let actions = header.querySelector('.header-actions');
  if (!actions) {
    actions = document.createElement('div');
    actions.className = 'header-actions';
    header.appendChild(actions);
  }
  const btn = document.createElement('a');
  btn.id = 'account-btn';
  btn.className = 'account-btn';
  btn.href = 'signin.html';
  actions.insertBefore(btn, actions.firstChild);
  applySignInState();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildAccountButton);
else buildAccountButton();
