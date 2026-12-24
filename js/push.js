// Notifications (Phase 18d): the "Notifications" section in Settings.
// A phone picks what it wants ("Who's playing?" polls, "A game is live",
// "New results", weekly and monthly recaps, and news for the person signed in) and turns notifications on; the league backend (push.js in
// the Supabase function) sends them through the phone's own push service.
// Nothing here needs a passcode or sign-in: the notices only repeat what the
// site shows anyway.
//
// Phase 22: a phone has one push address for every league, so "on" means
// this league has it (pushStatus), not just that the phone has one. An
// address made with other keys (the TEST league's, or before the keys were
// changed) can't get this league's notices: it counts as off, and Turn on
// swaps it for a new one.
//
// iPhone and iPad allow notifications only from the app on the Home Screen
// (iOS 16.4 or later), so in Safari itself this says to add it first.
// Inside the native iPhone and Android apps the section stays hidden.
//
// Where players find it: only admins see the Settings gear, so the Leagues
// page has a Notifications button for everyone, and the Leaderboard offers a
// "Get notified" card on phones that can turn it on (hidden for 30 days after
// "Not now", and while the "Get the app" card shows).
//
// Markup: <section id="push-section" hidden> with #push-body (settings.html),
// <div id="notify-card" hidden> (index.html).

const PUSH_ENDPOINT_KEY = 'pickleballPushEndpoint';
const NOTIFY_LATER_KEY = 'pickleballNotifyLaterAt';
const NOTIFY_LATER_MS = 30 * 24 * 60 * 60 * 1000;

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function pushIsAppleMobile() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function pushIsInstalled() {
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
  } catch (err) { /* old browser */ }
  return window.navigator.standalone === true;
}

function urlKeyToBytes(key) {
  const s = key.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function currentPushSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

// Was this push address made with the league's key? (Browsers that don't
// say which key are taken at their word.)
function pushKeyMatches(sub, publicKey) {
  const made = sub && sub.options && sub.options.applicationServerKey;
  if (!made) return true;
  const a = new Uint8Array(made);
  const b = urlKeyToBytes(publicKey);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// Hidden choices (a plan without live scoring) don't count.
function pushKinds() {
  return Array.from(document.querySelectorAll('#push-body input[name="push-kind"]:checked'))
    .filter((el) => getComputedStyle(el.closest('.push-choice')).display !== 'none').map((el) => el.value);
}

function pushStatus(kind, text) {
  const el = document.getElementById('push-status');
  if (!el) return;
  el.className = 'status' + (kind ? ' ' + kind : '');
  el.textContent = text;
  el.style.display = text ? 'block' : 'none';
}

// "A game is live" needs live scoring, which starts at the Lite plan, and
// recaps (Phase 27) start at Pro (js/league.js hides .needs-live and
// .needs-recaps on a league without them).
const PUSH_CHOICES = `
  <label class="push-choice"><input type="checkbox" name="push-kind" value="polls" checked /> “Who’s playing?” polls</label>
  <label class="push-choice needs-live"><input type="checkbox" name="push-kind" value="live" checked /> A game is live</label>
  <label class="push-choice"><input type="checkbox" name="push-kind" value="results" checked /> New results</label>
  <label class="push-choice needs-recaps"><input type="checkbox" name="push-kind" value="recaps" checked /> Weekly and monthly recaps</label>`;
const PUSH_CHOICE_MINE = `
  <label class="push-choice"><input type="checkbox" name="push-kind" value="mine" checked /> News for you: your Pro trial ending, or a league offered to you</label>`;

// Phase 25: news for one person needs to know whose phone this is, so that
// choice shows (and is sent) only while signed in. Without mineChoice the
// backend leaves it on, ready for when they do sign in.
function pushSignedIn() {
  return typeof getSignIn === 'function' && Boolean(getSignIn());
}

function pushChoices(kinds) {
  return { kinds, pollsChoice: true, ...(pushHasRecaps() ? { recapsChoice: true } : {}), ...(pushSignedIn() ? { mineChoice: true } : {}) };
}

function pushHasRecaps() {
  return typeof leagueHas !== 'function' || leagueHas('recaps');
}

function renderPushBody(state) {
  const body = document.getElementById('push-body');
  const help = (t) => `<p class="field-help">${t}</p>`;
  if (state === 'unsupported') {
    body.innerHTML = help('This browser can’t show notifications from Pickleballers.');
  } else if (state === 'install-first') {
    body.innerHTML = help('On iPhone and iPad, notifications work in the Pickleballers app on your Home Screen. Add it first (Get the app, above), then turn them on there.');
  } else if (state === 'not-set-up') {
    body.innerHTML = help('Notifications aren’t turned on for this league yet.');
  } else if (state === 'unreachable') {
    body.innerHTML = help('Couldn’t check this league’s notifications just now. Open Settings again in a moment.');
  } else if (state === 'blocked') {
    body.innerHTML = help('Notifications are blocked for Pickleballers on this device. Allow them in the device’s settings, then come back here.');
  } else if (state === 'on' || state === 'off') {
    body.innerHTML = help(state === 'on'
      ? 'Notifications are on for this device. Pick what you get:'
      : 'Get a notification on this device when:')
      + `<div class="push-choices">${PUSH_CHOICES}${pushSignedIn() ? PUSH_CHOICE_MINE : ''}</div>
      <div id="push-status" class="status" style="display: none"></div>
      <div class="button-row">${state === 'on'
        ? '<button type="button" class="btn" id="push-save" data-needs-connection>Save</button><button type="button" class="btn secondary" id="push-off" data-needs-connection>Turn off</button>'
        : '<button type="button" class="btn" id="push-on" data-needs-connection>Turn on notifications</button>'}</div>`;
  }
  body.dataset.state = state;
}

// What Settings shows: the state, and the kinds saved for this phone.
async function pushState() {
  if (!pushSupported()) return pushIsAppleMobile() && !pushIsInstalled() ? 'install-first' : 'unsupported';
  if (pushIsAppleMobile() && !pushIsInstalled()) return 'install-first';
  let key = null;
  try {
    key = (await apiGet('pushKey')).publicKey;
  } catch (err) {
    // An older backend doesn't know about notifications; anything else is a
    // connection problem (or a private league this phone isn't in).
    return /Unknown action/i.test(err.message) ? 'not-set-up' : 'unreachable';
  }
  if (!key) return 'not-set-up';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await currentPushSubscription().catch(() => null);
  if (!sub || !pushKeyMatches(sub, key)) return 'off';
  try {
    savedKinds = (await apiPost('pushStatus', { endpoint: sub.endpoint })).kinds;
  } catch (err) {
    return 'unreachable';
  }
  return savedKinds ? 'on' : 'off';
}
let savedKinds = null;

function pushInNativeApp() {
  return document.documentElement.classList.contains('in-app') || /PickleballersApp/.test(navigator.userAgent);
}

async function refreshPushSection() {
  const section = document.getElementById('push-section');
  if (!section) return;
  if (pushInNativeApp()) { section.hidden = true; return; }
  section.hidden = false;
  const state = await pushState();
  renderPushBody(state);
  if (state === 'on') setPushKinds(savedKinds);
  if (typeof renderOfflineState === 'function') renderOfflineState();
}

// Asks the phone, then signs it up with the league. Returns the new state.
async function subscribePhone(kinds) {
  // The permission prompt must come straight from this tap (iPhone rule).
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const { publicKey } = await apiGet('pushKey');
  if (!publicKey) return 'not-set-up';
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !pushKeyMatches(sub, publicKey)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKeyToBytes(publicKey) });
  await apiPost('pushSubscribe', { subscription: sub.toJSON(), ...pushChoices(kinds) });
  try { localStorage.setItem(PUSH_ENDPOINT_KEY, sub.endpoint); } catch (err) { /* private browsing */ }
  return 'on';
}

async function turnPushOn() {
  const kinds = pushKinds();
  if (!kinds.length) { pushStatus('error', 'Pick at least one.'); return; }
  pushStatus('', 'Turning on…');
  try {
    const state = await subscribePhone(kinds);
    renderPushBody(state);
    if (state === 'off') pushStatus('error', 'Notifications weren’t allowed. Tap Turn on notifications to try again.');
    if (state !== 'on') return;
    setPushKinds(kinds);
    pushStatus('success', 'Notifications are on.');
  } catch (err) {
    pushStatus('error', 'Couldn’t turn on notifications: ' + err.message);
  }
}

async function savePushKinds() {
  const kinds = pushKinds();
  if (!kinds.length) { pushStatus('error', 'Pick at least one, or tap Turn off.'); return; }
  try {
    const sub = await currentPushSubscription();
    if (!sub) { renderPushBody('off'); return; }
    await apiPost('pushSubscribe', { subscription: sub.toJSON(), ...pushChoices(kinds) });
    pushStatus('success', 'Saved.');
  } catch (err) {
    pushStatus('error', 'Couldn’t save: ' + err.message);
  }
}

// Off for this league only: the phone keeps its push address, because its
// other leagues may be using it. With no league using it, nothing is sent.
async function turnPushOff() {
  try {
    const sub = await currentPushSubscription();
    if (sub) await apiPost('pushUnsubscribe', { endpoint: sub.endpoint });
    try {
      localStorage.removeItem(PUSH_ENDPOINT_KEY);
      localStorage.setItem(NOTIFY_LATER_KEY, String(Date.now())); // they said no: don't offer it on the Leaderboard
    } catch (err) { /* private browsing */ }
    renderPushBody('off');
    pushStatus('success', 'Notifications are off for this league on this device.');
  } catch (err) {
    pushStatus('error', 'Couldn’t turn them off: ' + err.message);
  }
}

function setPushKinds(kinds) {
  document.querySelectorAll('#push-body input[name="push-kind"]').forEach((el) => { el.checked = kinds.indexOf(el.value) !== -1; });
}

// ---------- The Leaderboard's "Get notified" card ----------

function notifyLater() {
  try { return Date.now() - (Number(localStorage.getItem(NOTIFY_LATER_KEY)) || 0) < NOTIFY_LATER_MS; } catch (err) { return false; }
}

async function refreshNotifyCard() {
  const card = document.getElementById('notify-card');
  if (!card || pushInNativeApp() || notifyLater()) return;
  if ((await pushState()) !== 'off') return;
  const live = typeof leagueHas !== 'function' || leagueHas('liveScoring');
  card.innerHTML = '<strong class="install-title">Get notified</strong>'
    + `<p class="install-intro">Get a notification on this device for “Who’s playing?” polls${live ? ', live games' : ''}${pushHasRecaps() ? ', new results and recaps' : ' and new results'}. You can change it any time under Leagues.</p>`
    + '<div class="button-row"><button type="button" class="btn" id="notify-on" data-needs-connection>Turn on</button>'
    + '<button type="button" class="btn secondary" id="notify-later">Not now</button></div>';
  card.dataset.kinds = (live ? 'polls,live,results' : 'polls,results') + (pushHasRecaps() ? ',recaps' : '') + (pushSignedIn() ? ',mine' : '');
  card.hidden = false;
  if (typeof renderOfflineState === 'function') renderOfflineState();
}

function notifyCardSays(text) {
  const card = document.getElementById('notify-card');
  card.innerHTML = `<strong class="install-title" role="status">${text}</strong>`;
}

async function notifyCardOn() {
  const card = document.getElementById('notify-card');
  const kinds = card.dataset.kinds.split(',');
  document.getElementById('notify-on').disabled = true;
  try {
    const state = await subscribePhone(kinds);
    if (state === 'on') notifyCardSays('Notifications are on.');
    else if (state === 'blocked') notifyCardSays('Notifications are blocked for Pickleballers in this device’s settings.');
    else document.getElementById('notify-on').disabled = false;
  } catch (err) {
    notifyCardSays('Couldn’t turn on notifications just now. Try again from Leagues, then Notifications.');
  }
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#notify-on')) notifyCardOn();
  else if (e.target.closest('#notify-later')) {
    try { localStorage.setItem(NOTIFY_LATER_KEY, String(Date.now())); } catch (err) { /* private browsing */ }
    document.getElementById('notify-card').hidden = true;
  } else if (e.target.closest('#push-on')) turnPushOn();
  else if (e.target.closest('#push-save')) savePushKinds();
  else if (e.target.closest('#push-off')) turnPushOff();
});

function startPush() {
  refreshPushSection();
  refreshNotifyCard();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPush);
else startPush();
