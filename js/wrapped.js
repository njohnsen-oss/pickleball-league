// Pickleballers Wrapped page (Phase 13). The numbers come from
// js/wrapped-core.js; this file draws the cards and handles swiping.
// One request (getGames, shared cache with the other pages), no writes.

const wr = { games: null, sig: '', year: null, player: '', cards: [], index: 0 };

function wrEscape(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function wrParams() {
  const q = new URLSearchParams(window.location.search);
  const year = Number(q.get('year'));
  return { year: Number.isInteger(year) && year > 2000 ? year : null, player: q.get('player') || '' };
}

function wrSaveParams() {
  const q = new URLSearchParams();
  if (wr.year) q.set('year', wr.year);
  if (wr.player) q.set('player', wr.player);
  const next = window.location.pathname + (q.toString() ? '?' + q : '');
  try { window.history.replaceState(null, '', next); } catch (e) { /* file:// or sandboxed */ }
}

function wrCardHtml(card, i, total) {
  return `<article class="wr-card wr-${card.kind}" data-key="${wrEscape(card.key)}" aria-roledescription="slide" aria-label="${i + 1} of ${total}">`
    + `<p class="wr-lead">${wrEscape(card.lead)}</p>`
    + `<p class="wr-big">${wrEscape(card.big)}</p>`
    + `<p class="wr-line">${wrEscape(card.line)}</p>`
    + '</article>';
}

function wrMessage(text) {
  document.getElementById('wr-deck').innerHTML = `<article class="wr-card wr-empty" role="status"><p class="wr-lead">${wrEscape(text)}</p></article>`;
  document.getElementById('wr-nav').hidden = true;
  document.getElementById('wr-progress').hidden = true;
}

function wrRender() {
  const result = computeWrapped(wr.games, { year: wr.year, player: wr.player });
  wr.year = result.year;
  wr.player = result.player || '';
  wr.cards = result.cards;
  document.getElementById('wr-title').textContent = `${wr.year} Wrapped`;
  document.title = `${wr.year} Wrapped — Pickleball`;
  wrFillPickers(result.names);
  wrSaveParams();

  if (!wr.cards.length) {
    wrMessage(`No games in ${wr.year} yet. Log a game and the year in review fills in.`);
    return;
  }
  const deck = document.getElementById('wr-deck');
  deck.innerHTML = wr.cards.map((c, i) => wrCardHtml(c, i, wr.cards.length)).join('');
  deck.setAttribute('aria-label', wr.player ? `${wr.player}'s ${wr.year}` : `The league's ${wr.year}`);
  document.getElementById('wr-nav').hidden = false;
  document.getElementById('wr-progress').hidden = false;
  wr.index = 0;
  deck.scrollLeft = 0;
  wrShow(0, false);
}

function wrFillPickers(names) {
  const pick = document.getElementById('wr-player');
  pick.innerHTML = '<option value="">The whole league</option>'
    + names.map((n) => `<option value="${wrEscape(n)}">${wrEscape(n)}</option>`).join('');
  pick.value = wr.player;

  const years = wrappedYears(wr.games);
  const yearSel = document.getElementById('wr-year');
  const showYears = years.length > 1;
  yearSel.hidden = !showYears;
  document.querySelector('.wr-year-label').hidden = !showYears;
  yearSel.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
  yearSel.value = String(wr.year);
  document.getElementById('wr-pick').hidden = false;
}

// Moves the ball along the baseline and updates the buttons. Scrolls the
// deck too unless the move came from the person swiping it.
function wrShow(i, scroll) {
  const n = wr.cards.length;
  wr.index = Math.max(0, Math.min(n - 1, i));
  const deck = document.getElementById('wr-deck');
  if (scroll) {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    deck.scrollTo({ left: wr.index * deck.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  }
  const pct = n > 1 ? (wr.index / (n - 1)) * 100 : 0;
  document.getElementById('wr-ball').style.left = `${pct}%`;
  document.getElementById('wr-count').textContent = `${wr.index + 1} of ${n}`;
  document.getElementById('wr-prev').disabled = wr.index === 0;
  const next = document.getElementById('wr-next');
  const last = wr.index === n - 1;
  next.textContent = last ? 'Start over' : 'Next';
  deck.querySelectorAll('.wr-card').forEach((c, j) => c.classList.toggle('is-current', j === wr.index));
}

function wrNext() {
  wrShow(wr.index === wr.cards.length - 1 ? 0 : wr.index + 1, true);
}

function wrPrev() {
  wrShow(wr.index - 1, true);
}

function wrWire() {
  const deck = document.getElementById('wr-deck');
  let settle = null;
  deck.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (!deck.clientWidth || !wr.cards.length) return;
      const i = Math.round(deck.scrollLeft / deck.clientWidth);
      if (i !== wr.index) wrShow(i, false);
    }, 80);
  }, { passive: true });
  // A tap on the right of a card goes forward, on the left goes back.
  deck.addEventListener('click', (e) => {
    if (!wr.cards.length || e.target.closest('a, button, select')) return;
    const box = deck.getBoundingClientRect();
    if (e.clientX - box.left > box.width * 0.4) wrNext(); else wrPrev();
  });
  deck.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); wrNext(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); wrPrev(); }
  });
  document.getElementById('wr-next').addEventListener('click', wrNext);
  document.getElementById('wr-prev').addEventListener('click', wrPrev);
  document.getElementById('wr-player').addEventListener('change', (e) => {
    wr.player = e.target.value;
    wrRender();
    deck.focus({ preventScroll: true });
  });
  document.getElementById('wr-year').addEventListener('change', (e) => {
    wr.year = Number(e.target.value);
    wrRender();
  });
  window.addEventListener('resize', () => { if (wr.cards.length) deck.scrollLeft = wr.index * deck.clientWidth; });
}

function wrLoad() {
  const start = wrParams();
  wr.year = start.year;
  wr.player = start.player;
  wrWire();
  apiGetCached('getGames', null, (games) => {
    // Called twice when cached: skip the second draw if nothing changed, so
    // someone halfway through the cards isn't sent back to the start.
    const sig = JSON.stringify(games);
    if (sig === wr.sig) return;
    wr.sig = sig;
    wr.games = Array.isArray(games) ? games : [];
    if (!wr.year) wr.year = wrappedDefaultYear(wr.games, new Date());
    wrRender();
  }).catch((err) => {
    if (!wr.games) wrMessage(`Couldn't load the games: ${err.message}`);
  });
}

wrLoad();
