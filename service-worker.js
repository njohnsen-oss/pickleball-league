// Service worker: keeps the site's own files on the phone so the installed
// app opens offline. League data never comes through here (it's on another
// site), so it's never cached by this file; js/api.js keeps the last answers.
//
// Phase 18b:
// - The cache version and file list are written at publish time by
//   .github/scripts/build-sw.js (the Site workflow), from the files actually
//   published, so nobody has to bump STATIC_CACHE or keep the list by hand.
//   The list below is what a local test server uses.
// - A new version installs, then waits until the app is closed. It never takes
//   over while someone is using the app (Phase 34, js/config.js says why).
// - Opening a page: if the network hasn't answered in NAV_TIMEOUT_MS, show
//   the saved copy and keep that page on its saved files, so its markup and
//   scripts always come from the same version. A page never saved on this
//   device, with no connection, gets offline.html.
// Emergency (a bad version is stuck on phones): RUNBOOK.txt part 2b.

/* BUILD:VERSION */ const STATIC_CACHE = 'pickleball-static-v35-offline'; /* BUILD:VERSION:END */
const NAV_TIMEOUT_MS = 4000;
const OFFLINE_PAGE = './offline.html';

/* BUILD:ASSETS */
const STATIC_ASSETS = [
  './',
  './index.html',
  './log-game.html',
  './live-game.html',
  './live-view.html',
  './history.html',
  './players.html',
  './player.html',
  './matchup.html',
  './settings.html',
  './matchmaking.html',
  './teams.html',
  './brackets.html',
  './signin.html',
  './leagues.html',
  './operator.html',
  './wrapped.html',
  './offline.html',
  './share.html',
  './polls.html',
  './rules.html',
  './css/style.css',
  './css/night.css',
  './css/arena.css',
  './css/wrapped.css',
  './css/ball-fx.css',
  './css/info.css',
  './css/rules.css',
  './theme/css/pickleballers-theme.css',
  './theme/fonts/graduate-latin-400-normal.woff2',
  './theme/fonts/inter-latin-400-normal.woff2',
  './theme/fonts/inter-latin-600-normal.woff2',
  './theme/fonts/inter-latin-800-normal.woff2',
  './theme/textures/grain.svg',
  './theme/textures/arena-bg.svg',
  './theme/textures/arena-bg-tv.svg',
  './theme/textures/spotlight-overlay.svg',
  './theme/textures/iso-court.svg',
  './theme/textures/iso-court-only.svg',
  './theme/logos/crest-transparent.svg',
  './theme/textures/ball-neon.svg',
  './theme/textures/ball-3d.webp',
  './theme/textures/ball-spin.webp',
  './theme/textures/ball-close.webp',
  './theme/textures/court-lines.svg',
  './js/late-fonts.js',
  './js/moved.js',
  './js/config.js',
  './js/api.js',
  './js/league.js',
  './js/leagues.js',
  './js/invite.js',
  './js/polls.js',
  './js/poll-banner.js',
  './js/operator.js',
  './js/admin.js',
  './js/auth.js',
  './js/signin.js',
  './js/leaderboard.js',
  './js/wrapped-core.js',
  './js/wrapped-cards.js',
  './js/wrapped.js',
  './js/log-game.js',
  './js/live-score.js',
  './js/team-colors.js',
  './js/live-render.js',
  './js/ball-fx.js',
  './js/try-effects.js',
  './js/live-game.js',
  './js/live-view.js',
  './js/vendor/qrcode.min.js',
  './js/history.js',
  './js/players.js',
  './js/player.js',
  './js/dupr-style.js',
  './js/rankings.js',
  './js/matchup.js',
  './js/settings.js',
  './js/matchmaker.js',
  './js/matchmaking.js',
  './js/teams-model.js',
  './js/teams.js',
  './js/bracket-engine.js',
  './js/bracket-sync.js',
  './js/brackets.js',
  './js/csv.js',
  './js/install.js',
  './js/offline.js',
  './js/push.js',
  './js/share.js',
  './js/rules.js',
  './manifest.json',
  './manifest-tv.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-maskable-512.png',
  './icons/favicon.ico',
  './icons/favicon-32.png'
];
/* BUILD:ASSETS:END */

// Pages opened from the saved copy (network too slow): their scripts and
// styles come from the saved copy too. Lost if the browser stops this
// worker, which only means those requests go back to network first.
const savedCopyClients = new Set();

self.addEventListener('install', (event) => {
  // No skipWaiting() here: it stops the version in use, and a page being opened
  // through that one is lost (Phase 34).
  // Straight from the site ('reload'): the browser keeps files for up to ten
  // minutes, so a new version could save the old one's files (Phase 31).
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS.map((url) => new Request(url, { cache: 'reload' })))));
});

// A page opened before Phase 34 still asks to be taken over at once. Only the TV
// board gets it: nobody taps there, and that board waits for it to reload itself.
self.addEventListener('message', (event) => {
  const from = (event.source && event.source.url) || '';
  if (event.data && event.data.type === 'SKIP_WAITING' && /\/live-view\.html(?:[?#]|$)/.test(from)) self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// `cache: 'no-cache'` forces a conditional request (If-None-Match /
// If-Modified-Since) instead of letting the browser's own HTTP cache answer
// from its copy. Without it, network-first isn't actually network-first:
// fetch() here goes through the same HTTP cache as any other request, and
// GitHub Pages serves these assets with `max-age=600`, so a phone can sit on
// stale bytes for ten minutes. That's how you get the failure mode this
// guards against — index.html and a js/ file change in the same deploy, one
// revalidates and the other doesn't, and the new script runs against the old
// markup (missing element -> TypeError -> the page renders nothing at all).
// The cost is a round trip per asset, but a 304 is empty, and the saved
// copy still answers when the network is genuinely gone.
//
// Once a newer version waits, this one's saved copy stays as it is, so what
// opens offline is all from one version. The newer one has its own copy.
function fromNetwork(request) {
  return fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.ok && !(self.registration.installing || self.registration.waiting)) {
      const copy = response.clone();
      caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  });
}

function fromCache(request) {
  return caches.open(STATIC_CACHE).then((cache) => cache.match(request, { ignoreSearch: true }));
}

function openPage(event) {
  const network = fromNetwork(event.request);
  const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS, 'timeout'));
  return Promise.race([network.catch(() => 'failed'), timeout]).then(async (first) => {
    if (first !== 'timeout' && first !== 'failed') return first;
    const saved = await fromCache(event.request);
    if (saved) {
      if (event.resultingClientId) savedCopyClients.add(event.resultingClientId);
      network.catch(() => null); // the slow answer still refreshes the saved copy
      return saved;
    }
    if (first === 'timeout') {
      // Nothing saved: keep waiting for the network, and only then give up.
      try { return await network; } catch (err) { /* fall through */ }
    }
    return (await fromCache(new Request(OFFLINE_PAGE))) || Response.error();
  });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(openPage(event));
    return;
  }

  if (event.clientId && savedCopyClients.has(event.clientId)) {
    event.respondWith(fromCache(event.request).then((saved) => saved || fromNetwork(event.request)));
    return;
  }

  event.respondWith(fromNetwork(event.request).catch(() => fromCache(event.request)));
});

// ---------- Notifications (Phase 18d) ----------
// The league backend sends { title, body, url, tag } (supabase/functions/
// league/push.js). Tapping one opens that page, or brings an open one forward.
self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (err) { msg = { body: event.data ? event.data.text() : '' }; }
  // Phase 18i: the same words also come as a Declarative Web Push notice
  // (msg.notification), which an iPhone (iOS 18.4+) shows by itself. If it
  // does ask this file first, the notice is on the event and event.data is
  // empty (Phase 22).
  const n = (msg && typeof msg.notification === 'object' && msg.notification) || event.notification || event.proposedNotification || {};
  const title = msg.title || n.title || 'League Night';
  const options = {
    body: msg.body || n.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: msg.tag || n.tag || undefined,
    data: { url: msg.url || n.navigate || 'index.html' },
  };
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    // A dot on the app icon where the phone supports it; cleared when the app opens.
    self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => {}) : null,
  ]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let target = new URL((event.notification.data && event.notification.data.url) || 'index.html', self.registration.scope).href;
  if (!target.startsWith(self.registration.scope)) target = new URL('index.html', self.registration.scope).href; // only ever open this app
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const page = (u) => u.split('#')[0].split('?')[0];
    const open = list.find((c) => page(c.url) === page(target));
    if (!open) return self.clients.openWindow(target);
    // Phase 22: that page may show another league, or not this poll yet.
    const there = open.navigate ? open.navigate(target).catch(() => null) : Promise.resolve(null);
    return there.then((c) => (c || open).focus());
  }));
});
