// offline.html (Phase 18b): the service worker shows this page when a page
// was never saved on this device and there's no connection. It lists the
// pages that are saved, so there's always somewhere to go.

const OFFLINE_PAGES = [
  ['index.html', 'Leaderboard'],
  ['history.html', 'History'],
  ['players.html', 'Players'],
  ['teams.html', 'Teams'],
  ['brackets.html', 'Brackets'],
  ['live-game.html', 'Live scorer'],
  ['live-view.html', 'Live score (TV)'],
  ['matchmaking.html', 'Matchmaking'],
  ['log-game.html', 'Log a game'],
  ['rules.html', 'Rules'],
];

async function savedPages() {
  if (!('caches' in window)) return [];
  const found = [];
  for (const [href, label] of OFFLINE_PAGES) {
    try {
      if (await caches.match(href, { ignoreSearch: true })) found.push([href, label]);
    } catch (err) { /* storage blocked: list nothing */ }
  }
  return found;
}

async function renderOfflinePages() {
  const list = document.getElementById('offline-pages');
  const pages = await savedPages();
  if (!pages.length) {
    document.getElementById('offline-saved-help').textContent = 'Nothing is saved on this device yet. Open the site once with a connection and the main pages will work offline after that.';
    list.hidden = true;
    return;
  }
  list.innerHTML = pages.map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join('');
}

document.getElementById('offline-retry').addEventListener('click', () => window.location.reload());
window.addEventListener('online', () => window.location.reload());
renderOfflinePages();
