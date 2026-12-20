// "Get the app" card (Phase 18): tells visitors the site installs on their
// home screen like an app.
//   - Android, and Chrome or Edge on a computer: an Install button that opens
//     the browser's own install prompt (the beforeinstallprompt event).
//   - iPhone and iPad: the Add to Home Screen steps.
// It stays hidden when the site already runs as an installed app, inside the
// native iPhone and Android apps (they add the in-app class, and the Android
// app adds PickleballersApp to its user agent), and for 30 days after
// "Not now". The card on the leaderboard can be put off; the "Get the app"
// section in Settings always shows, so the steps are never lost.
//
// Markup: an empty <div id="install-card" hidden> (leaderboard) and/or
// <section id="install-section" hidden><div id="install-section-body">
// (Settings). This file fills them in; nothing else depends on it.

const INSTALL_DISMISS_KEY = 'pickleballInstallDismissedAt';
const INSTALL_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
let deferredInstallPrompt = null;
let installedFromHere = false; // set when the browser says this tab just installed the app

function isInstalledApp() {
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch (err) { /* very old browser: fall through */ }
  return window.navigator.standalone === true; // iPhone home-screen apps
}

function isNativeApp() {
  return document.documentElement.classList.contains('in-app') || /PickleballersApp/.test(navigator.userAgent);
}

function isAppleMobile() {
  const ua = navigator.userAgent;
  // iPadOS asks for the desktop site, so an iPad says "Macintosh" with a touch screen.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function installSnoozed() {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISS_KEY)) || 0;
    return at > 0 && Date.now() - at < INSTALL_SNOOZE_MS;
  } catch (err) {
    return false;
  }
}

// 'native' | 'installed' | 'added' | 'prompt' (Install button) | 'ios' (steps) | 'none'
function installMode() {
  if (isNativeApp()) return 'native';
  if (isInstalledApp()) return 'installed';
  if (installedFromHere) return 'added';
  if (deferredInstallPrompt) return 'prompt';
  if (isAppleMobile()) return 'ios';
  return 'none';
}

const SHARE_ICON = '<svg class="install-share-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const IOS_STEPS = `
  <ol class="install-steps" hidden>
    <li>Tap the <strong>Share</strong> button ${SHARE_ICON}. In Safari it’s at the bottom of the screen, or behind the <strong>…</strong> button.</li>
    <li>Tap <strong>Add to Home Screen</strong>. Scroll down the list if you don’t see it.</li>
    <li>If you see <strong>Open as Web App</strong>, leave it on. Then tap <strong>Add</strong>.</li>
  </ol>`;

function installCardHtml(mode) {
  const intro = '<p class="install-intro">Put Pickleballers on your home screen. It opens full screen like any other app, and it’s free.</p>';
  const notNow = '<button type="button" class="btn secondary install-later">Not now</button>';
  if (mode === 'prompt') {
    return `<strong class="install-title">Get the Pickleballers app</strong>${intro}
      <div class="button-row"><button type="button" class="btn install-go">Install</button>${notNow}</div>`;
  }
  return `<strong class="install-title">Get the Pickleballers app</strong>${intro}
    <div class="button-row"><button type="button" class="btn install-how" aria-expanded="false">How to install</button>${notNow}</div>${IOS_STEPS}`;
}

function installSectionHtml(mode) {
  if (mode === 'installed') return '<p class="field-help install-done">You’re using the installed app.</p>';
  if (mode === 'added') return '<p class="field-help install-done">Pickleballers is on your home screen now. Open it from there.</p>';
  if (mode === 'prompt') {
    return `<p class="field-help">Put Pickleballers on your home screen. It opens full screen like any other app, and it’s free.</p>
      <button type="button" class="btn install-go">Install</button>`;
  }
  if (mode === 'ios') {
    return `<p class="field-help">Put Pickleballers on your home screen. It opens full screen like any other app, and it’s free.</p>
      <button type="button" class="btn secondary install-how" aria-expanded="false">How to install</button>${IOS_STEPS}`;
  }
  return '<p class="field-help install-other">To install Pickleballers, open this site in Chrome on Android, or in Safari on iPhone and iPad, then come back to this page.</p>';
}

function renderInstallCard() {
  const card = document.getElementById('install-card');
  if (!card) return;
  const mode = installMode();
  if ((mode !== 'prompt' && mode !== 'ios') || installSnoozed()) {
    card.hidden = true;
    card.innerHTML = '';
    return;
  }
  if (card.dataset.mode === mode && !card.hidden) return; // keep the steps open if they are
  card.dataset.mode = mode;
  card.innerHTML = installCardHtml(mode);
  card.hidden = false;
}

function renderInstallSection() {
  const section = document.getElementById('install-section');
  const body = document.getElementById('install-section-body');
  if (!section || !body) return;
  const mode = installMode();
  if (mode === 'native') { section.hidden = true; return; }
  if (body.dataset.mode === mode && !section.hidden) return;
  body.dataset.mode = mode;
  body.innerHTML = installSectionHtml(mode);
  section.hidden = false;
}

function renderInstall() {
  renderInstallCard();
  renderInstallSection();
}

async function runInstallPrompt() {
  const prompt = deferredInstallPrompt;
  if (!prompt) return;
  deferredInstallPrompt = null; // the browser allows one prompt() per event
  try {
    prompt.prompt();
    await prompt.userChoice;
  } catch (err) { /* the browser said no; nothing to do */ }
  renderInstall();
}

function toggleInstallSteps(button) {
  const steps = button.closest('#install-card, #install-section-body').querySelector('.install-steps');
  if (!steps) return;
  steps.hidden = !steps.hidden;
  button.setAttribute('aria-expanded', String(!steps.hidden));
}

document.addEventListener('click', (e) => {
  const target = e.target.closest('.install-go, .install-how, .install-later');
  if (!target || !target.closest('#install-card, #install-section')) return;
  if (target.classList.contains('install-go')) runInstallPrompt();
  else if (target.classList.contains('install-how')) toggleInstallSteps(target);
  else {
    try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch (err) { /* private browsing */ }
    renderInstallCard();
  }
});

// Chrome fires this when the site can be installed. Keep it for our own
// button instead of letting the browser show its own banner.
window.addEventListener('beforeinstallprompt', (e) => {
  if (isNativeApp()) return;
  e.preventDefault();
  deferredInstallPrompt = e;
  renderInstall();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installedFromHere = true;
  renderInstall();
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', renderInstall);
} else {
  renderInstall();
}
