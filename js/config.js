// Resolves the league backend URL at runtime:
// 1. A `?api=` query param (so a bookmarked link carries the URL with it)
// 2. Otherwise, whatever was saved in this browser's localStorage last time
// 3. Otherwise, the league's own backend (DEFAULT_API_URL), so the plain site
//    link just works for new visitors. The Settings page can still point a
//    browser somewhere else (e.g. the TEST backend).
//
// The URL is not a secret: every visitor's browser calls it anyway, and every
// change still needs the admin or scorekeeper passcode (see SUPABASE.txt).

const API_STORAGE_KEY = 'pickleballApiUrl';
const DEFAULT_API_URL = 'https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league';

// Phase 10: the league moved from Apps Script to Supabase. A phone that had
// the old live URL saved (from a ?api= link or Settings) moves with it.
const MOVED_API_URLS = [
  'https://script.google.com/macros/s/AKfycby4AkdoS5sUBVfoRsmD1oiY-SwxYwbqsA3NgEvfsmVCDAK1oFNXjHRRm_6bjV-dA3QA/exec',
];
try {
  if (MOVED_API_URLS.indexOf(localStorage.getItem(API_STORAGE_KEY)) !== -1) localStorage.removeItem(API_STORAGE_KEY);
} catch (err) {
  // Storage unavailable (private browsing): nothing saved to move.
}

// Shown in the banner at the top of every page until the real league name
// (set via the Settings page, stored server-side as a Script Property so
// it's shared across everyone rather than per-browser) is fetched — and
// permanently, as a fallback, if nothing's been set there yet.
const DEFAULT_LEAGUE_NAME = 'Pickleball League';

// Phase 19: the practice copy. `?api=demo` (or opening a preview of a
// branch on raw.githack.com) runs the league backend inside this phone's
// browser (js/demo-backend.mjs) with made-up leagues, players and test
// accounts. Nothing is sent anywhere; "Reset practice data" starts it over.
const DEMO_API_URL = 'demo';
const LIVE_API_WORD = 'live';
const PREVIEW_HOSTS = ['raw.githack.com', 'rawcdn.githack.com'];

function resolveApiUrl() {
  const params = new URLSearchParams(window.location.search);
  let url = params.get('api');
  // `?api=live`: this one page with the real league, on a branch preview.
  // Not saved, so the next preview still opens the practice copy.
  if (url === LIVE_API_WORD) return DEFAULT_API_URL;
  if (!url && PREVIEW_HOSTS.indexOf(window.location.hostname) !== -1 && !localStorage.getItem(API_STORAGE_KEY)) url = DEMO_API_URL;

  if (url) {
    localStorage.setItem(API_STORAGE_KEY, url);
  } else {
    url = localStorage.getItem(API_STORAGE_KEY);
  }

  if (!url) return DEFAULT_API_URL; // clean link, nothing to carry in the URL

  if (url) {
    params.set('api', url);
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? '?' + query : ''}${window.location.hash}`);
  }

  return url;
}

function resetApiUrl() {
  localStorage.removeItem(API_STORAGE_KEY);
  const params = new URLSearchParams(window.location.search);
  params.delete('api');
  const query = params.toString();
  window.history.replaceState({}, '', `${window.location.pathname}${query ? '?' + query : ''}`);
  window.location.reload();
}

const APPS_SCRIPT_URL = resolveApiUrl();
const IS_DEMO = APPS_SCRIPT_URL === DEMO_API_URL;

// ---------- Which league (Phase 19) ----------
// One account can be in several leagues. The league this phone is looking
// at is remembered per data source; `?league=<short address>` picks one.
// '' (nothing picked) is the founding league, so every old link and bookmark keeps
// opening it, and requests for it look exactly as before.
const LEAGUE_STORAGE_PREFIX = 'pickleballLeague:';
const DEFAULT_LEAGUE_SLUG = 'freightwise';

function leagueStorageKey() {
  return LEAGUE_STORAGE_PREFIX + (APPS_SCRIPT_URL || '');
}

// Read once, like the server above (Phase 26): another tab can switch
// leagues, and this page stays in the one it opened with until it's opened
// again. A live game left open must not start sending to the other league.
let pageLeagueSlug = '';
try { pageLeagueSlug = localStorage.getItem(leagueStorageKey()) || ''; } catch (err) { /* private browsing: the founding league */ }

function currentLeagueSlug() {
  return pageLeagueSlug;
}

function isDefaultLeague() {
  const slug = currentLeagueSlug();
  return !slug || slug === DEFAULT_LEAGUE_SLUG;
}

function setCurrentLeague(slug) {
  const clean = String(slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  pageLeagueSlug = clean === DEFAULT_LEAGUE_SLUG ? '' : clean;
  try {
    if (!pageLeagueSlug) localStorage.removeItem(leagueStorageKey());
    else localStorage.setItem(leagueStorageKey(), pageLeagueSlug);
  } catch (err) { /* private browsing: the next page is back on the founding league */ }
  if (typeof invalidateAllCache === 'function') invalidateAllCache();
}

// ---------- Kept on this phone for one server (Phase 28) ----------
// The live league keeps the plain names (the iPhone and Android apps read the
// passcode by its plain name). TEST, the practice copy or any other ?api= link
// gets its own, so nothing saved for the live league is sent to another
// server or shown as another server's.
const OTHER_SERVER = APPS_SCRIPT_URL === DEFAULT_API_URL ? '' : ':' + (APPS_SCRIPT_URL || '');

// ---------- Kept on this phone for one league (Phase 26) ----------
// An open live game and tonight's matchmaking belong to the league they were
// started in, so they're saved under that server and league.
function leagueStorageName(name) {
  return name + ':' + (APPS_SCRIPT_URL || '') + ':' + (currentLeagueSlug() || DEFAULT_LEAGUE_SLUG);
}

// Before Phase 26 they had one name for every league. Is this the only league
// this phone has been in? Then an old one can only be from here. Pages leave
// a few things behind per server and league, so look for anyone else's.
function onlyLeagueOnThisPhone() {
  const here = {
    'pickleballLeague:': APPS_SCRIPT_URL,
    'pickleballLeagueInfo:': APPS_SCRIPT_URL + ':' + (currentLeagueSlug() || DEFAULT_LEAGUE_SLUG),
    'pickleballSignIn:': APPS_SCRIPT_URL,
    'pickleballSignInAvailable:': APPS_SCRIPT_URL,
  };
  return !Object.keys(localStorage).some((k) => (k.indexOf('pickleballDemo') === 0
    ? !IS_DEMO
    : Object.keys(here).some((prefix) => k.indexOf(prefix) === 0 && k !== prefix + here[prefix])));
}

(function pickLeagueFromLink() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('league')) return;
  setCurrentLeague(params.get('league'));
  params.delete('league');
  const query = params.toString();
  window.history.replaceState({}, '', `${window.location.pathname}${query ? '?' + query : ''}${window.location.hash}`);
})();

// First-ever visit (or after clearing the data source): send the user to a
// guided setup page instead of blocking every page load with a native
// prompt(). returnTo carries them back to whatever they were trying to
// open once they've configured a URL there.
const IS_SETTINGS_PAGE = window.location.pathname.endsWith('settings.html');
if (!APPS_SCRIPT_URL && !IS_SETTINGS_PAGE) {
  const returnTo = window.location.pathname.split('/').pop() + window.location.search;
  window.location.href = `settings.html?returnTo=${encodeURIComponent(returnTo)}`;
}

// Lets the browser start DNS/TCP/TLS for the backend's host before the
// first fetch() fires, shaving that handshake off the perceived load time.
function addPreconnect(url) {
  try {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = new URL(url).origin;
    document.head.appendChild(link);
  } catch (err) {
    // Malformed/missing URL — nothing to preconnect to, not fatal.
  }
}

if (APPS_SCRIPT_URL) addPreconnect(APPS_SCRIPT_URL);

function wireSettingsButton() {
  const btn = document.getElementById('settings-btn');
  if (!btn) return;
  btn.title = 'Settings';
  btn.addEventListener('click', () => {
    window.location.href = 'settings.html';
  });
}

function renderLeagueBanner() {
  const banner = document.getElementById('league-banner');
  if (!banner) return;

  banner.textContent = DEFAULT_LEAGUE_NAME;
  if (!APPS_SCRIPT_URL) return; // not configured yet — nothing to fetch

  apiGetCached('getLeagueName', null, (data) => {
    if (data && data.name) banner.textContent = data.name;
  }).catch(() => {
    // Non-fatal — banner just stays on the hardcoded default.
  });
}

// A ?api= link (like the TEST link) is remembered on this phone. So it's
// never a surprise, every page says so, with one tap back to the league.
function renderDataSourceNotice() {
  const banner = document.getElementById('league-banner');
  if (!banner || !APPS_SCRIPT_URL || APPS_SCRIPT_URL === DEFAULT_API_URL) return;
  if (IS_DEMO) {
    const demo = document.createElement('div');
    demo.className = 'data-source-note demo-note';
    demo.innerHTML = '<span>Practice copy: made-up leagues that live only on this phone. Nothing here reaches the real league.</span>'
      + '<button type="button" class="small" id="reset-demo">Reset practice data</button>';
    banner.insertAdjacentElement('afterend', demo);
    demo.querySelector('#reset-demo').addEventListener('click', () => {
      if (!window.confirm('Start the practice copy over? Everything you changed in it goes.')) return;
      try {
        Object.keys(localStorage).filter((k) => k.indexOf('pickleballDemo') === 0 || k.indexOf('pickleballSignIn:demo') === 0 || k.indexOf('pickleballLeague') === 0 || k.indexOf('pickleballLeagueInfo') === 0).forEach((k) => localStorage.removeItem(k));
      } catch (err) { /* nothing saved */ }
      if (typeof invalidateAllCache === 'function') invalidateAllCache();
      window.location.href = 'leagues.html';
    });
    return;
  }
  const note = document.createElement('div');
  note.className = 'data-source-note';
  note.innerHTML = '<span>This phone is using a different data source, not the live league.</span>'
    + '<button type="button" class="small" id="use-live-league">Use the live league</button>';
  banner.insertAdjacentElement('afterend', note);
  note.querySelector('#use-live-league').addEventListener('click', () => {
    if (typeof invalidateAllCache === 'function') invalidateAllCache();
    resetApiUrl();
  });
}

// ---------- Offline (Phase 18c) ----------
// A strip under the banner while the phone is offline, saying how old the
// league data on screen is (js/api.js notes when the backend last answered).
// Buttons marked data-needs-connection are turned off until it's back, so
// nobody taps Save and waits for an error. The live scorer keeps scoring
// offline, so its strip says that instead.
const LAST_ONLINE_KEY = 'pickleballLastOnlineAt';

function offlineAsOfText() {
  let at = 0;
  try { at = Number(localStorage.getItem(LAST_ONLINE_KEY)) || 0; } catch (err) { at = 0; }
  if (!at) return '';
  const when = new Date(at);
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = when.toDateString() === new Date().toDateString();
  return sameDay ? time : when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time;
}

function offlineStripText() {
  if (/(^|\/)live-game\.html$/.test(window.location.pathname)) {
    return 'Offline. Scoring keeps working, and you can save the game when you’re back online.';
  }
  const asOf = offlineAsOfText();
  return asOf
    ? `Offline. Showing the league as of ${asOf}.`
    : 'Offline. Some things won’t load until you’re back online.';
}

function renderOfflineState() {
  const offline = navigator.onLine === false;
  document.documentElement.classList.toggle('is-offline', offline);
  const banner = document.getElementById('league-banner');
  let strip = document.getElementById('offline-strip');
  if (offline && banner) {
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'offline-strip';
      strip.className = 'offline-strip';
      strip.setAttribute('role', 'status');
      banner.insertAdjacentElement('afterend', strip);
    }
    strip.textContent = offlineStripText();
  } else if (strip) {
    strip.remove();
  }
  document.querySelectorAll('[data-needs-connection]').forEach((el) => {
    if (offline && !el.disabled) {
      el.disabled = true;
      el.dataset.offlineDisabled = '1';
      el.title = 'Needs a connection';
    } else if (!offline && el.dataset.offlineDisabled) {
      el.disabled = false;
      delete el.dataset.offlineDisabled;
      el.removeAttribute('title');
    }
  });
}

window.addEventListener('online', renderOfflineState);
window.addEventListener('offline', renderOfflineState);

// The installed app (home screen): a class for styling and app-only notes,
// and a request that the browser keep this site's saved data.
function isStandaloneDisplay() {
  try {
    if (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch (err) { /* old browser */ }
  return window.navigator.standalone === true;
}

function markInstalledApp() {
  if (!isStandaloneDisplay() || document.documentElement.classList.contains('in-app')) return;
  document.documentElement.classList.add('installed-app');
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (err) { /* not offered */ }
}

function initChrome() {
  try { if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); } catch (err) { /* not offered */ }
  wireSettingsButton();
  renderLeagueBanner();
  renderDataSourceNotice();
  markInstalledApp();
  renderOfflineState();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initChrome);
} else {
  initChrome();
}

// Install the static app shell for home-screen use. League data itself keeps
// using the existing local cache in api.js, so a previously viewed page can
// still render useful read-only data when the connection is spotty.
//
// Updates (Phase 18b): a new service worker installs in the background and
// waits; this tells it to take over unless a live game is being scored on
// this page. Pages already load fresh files from the network, so nothing
// changes on screen. The two pages that stay open for hours pick up the new
// version by reloading themselves, but only between games: the TV board
// (live-view) while it shows the waiting screen, and the scorer (live-game)
// while it's on the setup screen.
function swGameInProgress() {
  return Boolean(document.body && document.body.classList.contains('live-in-progress'));
}

function swIdleForReload() {
  const page = window.location.pathname.split('/').pop();
  if (page === 'live-view.html') {
    const tv = document.getElementById('tv');
    return Boolean(tv && tv.dataset.screen === 'waiting');
  }
  if (page === 'live-game.html') {
    const setup = document.getElementById('live-setup');
    return Boolean(setup && setup.style.display !== 'none' && !swGameInProgress());
  }
  return false;
}

function swReloadsItself() {
  return /(^|\/)(live-view|live-game)\.html$/.test(window.location.pathname);
}

function swActivateWaiting(reg) {
  if (reg && reg.waiting && navigator.serviceWorker.controller && !swGameInProgress()) {
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  }
}

// The practice copy (and branch previews) skip the app's saved copy, so a
// preview always runs the newest files.
if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol) && !IS_DEMO && PREVIEW_HOSTS.indexOf(window.location.hostname) === -1) {
  let swUpdated = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // first install: nothing to reload
    swUpdated = true;
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').then((reg) => {
      swActivateWaiting(reg);
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener('statechange', () => { if (next.state === 'installed') swActivateWaiting(reg); });
      });
      // A live game just ended on this page: let a waiting version in now.
      new MutationObserver(() => swActivateWaiting(reg)).observe(document.body, { attributes: true, attributeFilter: ['class'] });
      if (swReloadsItself()) {
        // Long-lived pages look for a new version every 30 minutes and
        // reload once they're between games.
        setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
        setInterval(() => { if (swUpdated && swIdleForReload()) window.location.reload(); }, 15 * 1000);
      }
    }).catch(() => {});
  });
}

// Phase 18k: the bottom tabs size their labels to fit. Admin and scorekeeper
// modes add tabs, so the bar is told how many it shows (css/arena.css).
function countTabs() {
  const bar = document.querySelector('nav.tab-bar');
  if (!bar) return;
  const shown = [...bar.querySelectorAll('a')].filter((a) => getComputedStyle(a).display !== 'none').length;
  if (shown) bar.style.setProperty('--tabs', String(shown));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', countTabs);
else countTabs();
document.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(countTabs).observe(document.body, { attributes: true, attributeFilter: ['class'] });
});
