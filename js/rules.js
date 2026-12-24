// Rules page (Phase 27). The words are all in rules.html, so the page works
// offline and without this file. This lights up the jump link of the section
// on screen, and offers the way back to a live game left open on this phone.

const RULES_OPEN_GAME = leagueStorageName('pickleballLiveGame'); // js/live-game.js keeps it

function showBackToGame() {
  let open = false;
  try {
    const game = JSON.parse(localStorage.getItem(RULES_OPEN_GAME) || 'null');
    open = Boolean(game && game.setup && Array.isArray(game.events) && !game.saved);
  } catch (err) { /* private browsing or a broken entry: no link */ }
  document.getElementById('rules-back').hidden = !open;
}

const rulesJump = document.getElementById('rules-jump');
const rulesLinks = Array.from(rulesJump.querySelectorAll('a'));
const rulesSections = rulesLinks.map((a) => document.getElementById(a.hash.slice(1)));

function sectionOnScreen() {
  const line = rulesJump.getBoundingClientRect().bottom + 24;
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  // Near the end of the page the last sections can't reach the top, so the
  // one just tapped counts once it's in view.
  const tapped = rulesSections.findIndex((s) => '#' + s.id === window.location.hash);
  if (atEnd && tapped !== -1 && rulesSections[tapped].getBoundingClientRect().bottom > line) return tapped;
  if (atEnd && window.scrollY > 0) return rulesSections.length - 1;
  let current = -1;
  rulesSections.forEach((s, i) => { if (s.getBoundingClientRect().top <= line) current = i; });
  return current;
}

let shownSection = -2;
function markSection() {
  const now = sectionOnScreen();
  if (now === shownSection) return;
  shownSection = now;
  rulesLinks.forEach((a, i) => { if (i === now) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  const link = rulesLinks[Math.max(now, 0)];
  // Only the row of links scrolls, never the page.
  rulesJump.scrollLeft = now < 0 ? 0 : link.offsetLeft - (rulesJump.clientWidth - link.offsetWidth) / 2;
}

let markWaiting = false;
function markSoon() {
  if (markWaiting) return;
  markWaiting = true;
  requestAnimationFrame(() => { markWaiting = false; markSection(); });
}

window.addEventListener('scroll', markSoon, { passive: true });
window.addEventListener('resize', markSoon);
window.addEventListener('hashchange', markSoon);
window.addEventListener('pageshow', showBackToGame);
showBackToGame();
markSection();
