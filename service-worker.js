const STATIC_CACHE = 'pickleball-static-v34-install';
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
  './wrapped.html',
  './css/style.css',
  './css/night.css',
  './css/arena.css',
  './css/wrapped.css',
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
  './theme/logos/crest-transparent.svg',
  './js/config.js',
  './js/api.js',
  './js/admin.js',
  './js/auth.js',
  './js/signin.js',
  './js/leaderboard.js',
  './js/wrapped-core.js',
  './js/wrapped.js',
  './js/log-game.js',
  './js/live-score.js',
  './js/team-colors.js',
  './js/live-render.js',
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
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-maskable-512.png',
  './icons/favicon.ico',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // `cache: 'no-cache'` forces a conditional request (If-None-Match /
  // If-Modified-Since) instead of letting the browser's own HTTP cache answer
  // from its copy. Without it, network-first isn't actually network-first:
  // fetch() here goes through the same HTTP cache as any other request, and
  // GitHub Pages serves these assets with `max-age=600`, so a phone can sit on
  // stale bytes for ten minutes. That's how you get the failure mode this
  // guards against — index.html and a js/ file change in the same deploy, one
  // revalidates and the other doesn't, and the new script runs against the old
  // markup (missing element -> TypeError -> the page renders nothing at all).
  // The cost is a round trip per asset, but a 304 is empty, and the .catch()
  // below still falls back to the cache when the network is genuinely gone.
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
