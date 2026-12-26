// The app moved to its own web name. At the old address this file runs first
// on every page (old-address/README.txt says how it gets there):
//   - In a browser it opens the same page at the new address and keeps the
//     rest of the link, so old invites, brackets, QR codes and TV links land.
//   - The app on a home screen keeps working where it is and shows how to add
//     the new one, because a home screen icon can't move by itself.
//   - A phone with a game being scored, or tonight's matchmaking, stays put:
//     both are kept on the phone under the old address.
// Later, when the old address only forwards (data-app-gone on the page), every
// browser goes on, and a home screen icon shows the steps in place of the app.
(function () {
  const OLD = 'https://njohnsen-oss.github.io/pickleball-league/';
  const NEW = 'https://leaguenightpickleball.com/app/';
  const LIVE_SERVER = 'https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league';
  const LATER_KEY = 'pickleballMovedLaterAt';
  const LATER_MS = 3 * 24 * 60 * 60 * 1000;
  const GAME_OPEN_MS = 12 * 60 * 60 * 1000;
  const CARD_PAGES = ['', 'index.html', 'leagues.html', 'settings.html'];

  const here = window.location;
  if ((here.origin + here.pathname).indexOf(OLD) !== 0) return; // a test or a preview
  if (/PickleballersApp/.test(window.navigator.userAgent)) return; // the test phone apps know only this address
  const page = here.pathname.slice(new URL(OLD).pathname.length);
  const appGone = document.documentElement.hasAttribute('data-app-gone');

  function installed() {
    try {
      if (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches) return true;
    } catch (err) { /* old browser */ }
    return window.navigator.standalone === true;
  }

  function saved(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (err) { return {}; }
  }

  // An open game from the last 12 hours, or rounds planned today. An older one
  // was forgotten, and mustn't keep the phone here for good.
  function leagueNightOnThisPhone() {
    let keys = [];
    try { keys = Object.keys(localStorage); } catch (err) { return false; }
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return keys.some((key) => {
      if (key.indexOf('pickleballLiveGame') === 0) {
        const game = saved(key);
        // One that's in the league already stays on the phone only for its winner screen.
        if (game.saved && !game.saved.bracketError) return false;
        const last = [].concat(game.events || []).pop() || {};
        const at = Math.max(Number(last.at) || 0, Number((game.setup || {}).startedAt) || 0);
        return Date.now() - at < GAME_OPEN_MS;
      }
      if (key.indexOf('pickleballMatchmaking') === 0) {
        const night = saved(key);
        return night.day === today && (night.rounds || []).length > 0;
      }
      return false;
    });
  }

  // The league this browser was looking at goes along, unless the link picks one.
  function newAddress() {
    const to = new URL(page, NEW);
    const params = new URLSearchParams(here.search);
    let extra = '';
    try {
      const other = params.get('api') || localStorage.getItem('pickleballApiUrl');
      const league = localStorage.getItem('pickleballLeague:' + LIVE_SERVER);
      if (!other && league && !params.has('league')) extra = 'league=' + encodeURIComponent(league);
    } catch (err) { /* private browsing: the link as it is */ }
    to.search = here.search + (extra ? (here.search ? '&' : '?') + extra : '');
    to.hash = here.hash;
    return to.href;
  }

  if (!installed()) {
    if (appGone || (window.navigator.onLine !== false && !leagueNightOnThisPhone())) here.replace(newAddress());
    return;
  }

  // ---------- On a home screen ----------
  function isApple() {
    const ua = window.navigator.userAgent;
    return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1);
  }
  const typed = '<strong>' + NEW.replace('https://', '').replace(/\/$/, '') + '</strong>';
  const STEPS = (isApple()
    ? [`Open <strong>Safari</strong> and go to ${typed}`,
      'Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>']
    : [`Open <strong>Chrome</strong> and go to ${typed}`,
      'Tap <strong>Install</strong>'])
    .concat(['Open the new icon, sign in there and turn notifications on',
      'Delete this old icon, or every notification comes twice']);

  function putOff() {
    try { return Date.now() - (Number(localStorage.getItem(LATER_KEY)) || 0) < LATER_MS; } catch (err) { return false; }
  }

  function showCard() {
    const main = document.querySelector('main');
    if (!main) return;
    if (!appGone && (CARD_PAGES.indexOf(page) === -1 || (page !== 'settings.html' && putOff()))) return;
    const card = document.createElement('div');
    card.className = 'install-card moved-card';
    card.innerHTML = '<strong class="install-title">League Night has a new address</strong>'
      + (appGone ? '<p class="install-intro">This old icon can’t open it. Put the new one on your home screen.</p>'
        : '<p class="install-intro">Put the new one on your home screen when you have a minute. This one still works until then.</p>'
          + '<div class="button-row"><button type="button" class="btn moved-how" aria-expanded="false">Show me how</button>'
          + '<button type="button" class="btn secondary moved-later">Not now</button></div>')
      + `<ol class="install-steps"${appGone ? '' : ' hidden'}>` + STEPS.map((s) => '<li>' + s + '</li>').join('') + '</ol>';
    main.insertBefore(card, main.firstChild);
    if (appGone) return;
    const steps = card.querySelector('.install-steps');
    card.querySelector('.moved-how').addEventListener('click', (e) => {
      steps.hidden = !steps.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!steps.hidden));
    });
    card.querySelector('.moved-later').addEventListener('click', () => {
      try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch (err) { /* private browsing */ }
      card.remove();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showCard);
  else showCard();
}());
