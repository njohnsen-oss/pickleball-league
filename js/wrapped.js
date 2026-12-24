// Pickleballers Wrapped page (Phase 13, rebuilt in Phase 21).
// A home screen of player tiles for one year, one league night, or a weekly or
// monthly recap (Phase 27); tapping a tile opens that player's story full
// screen. The first time, it starts as a
// ball on the court: three taps and it bursts open.
//
// Numbers: js/wrapped-core.js. Drawing: js/wrapped-cards.js. This file loads
// the games, moves between screens and runs the taps and swipes. No writes.
// Years and nights are worked out here from the league's games. A week or a
// month comes from the league's server already built (getRecap), because it
// belongs to the Pro and Club plans.
// Links: ?year=2026, ?month=2026-12, ?week=2026-12-14 (its Monday) or
// ?night=2026-12-22, plus &player=Name or &view=league.

const wr = {
  games: null, sig: '', span: null, stats: null, nicks: {}, tones: {}, league: '',
  who: undefined, cards: [], index: 0, observer: null, tapBall: null, loading: 0, returnTo: null,
  recaps: [], recap: null,
};
const WR_ALL = '__league__'; // stands in for "the whole league" where a name goes
const wrReduced = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const wrEl = (id) => document.getElementById(id);
const WR_SPANS = { year: (k) => wrappedYearSpan(Number(k)), month: wrappedMonthSpan, week: wrappedWeekSpan, night: wrappedNightSpan };
const wrIsRecap = (span) => span.kind === 'week' || span.kind === 'month';
const wrSameSpan = (a, b) => a.kind === b.kind && a.key === b.key; // a week and its Monday night share a date

// ---------- Address bar ----------

function wrParams() {
  const q = new URLSearchParams(window.location.search);
  const year = Number(q.get('year'));
  const span = wrappedNightSpan(q.get('night')) || wrappedWeekSpan(q.get('week')) || wrappedMonthSpan(q.get('month'))
    || (Number.isInteger(year) && year > 2000 ? wrappedYearSpan(year) : null);
  const who = q.get('player') || (q.get('view') === 'league' ? WR_ALL : null);
  return { span, who };
}

function wrAddress(span, who) {
  const q = new URLSearchParams(window.location.search);
  ['year', 'month', 'week', 'night', 'player', 'view'].forEach((k) => q.delete(k));
  q.set(span.kind, span.key);
  if (who === WR_ALL) q.set('view', 'league');
  else if (who) q.set('player', who);
  return `${window.location.pathname}?${q}`;
}

function wrGoTo(span, who, push) {
  try {
    if (push) window.history.pushState({ wrStory: true }, '', wrAddress(span, who));
    else window.history.replaceState(null, '', wrAddress(span, who));
  } catch (e) { /* file:// or sandboxed */ }
}

// ---------- Rally logs ----------
// Only live-scored games have one. Asked for a few at a time and kept on the
// phone in a short form; the key names the score, so an edited game is asked
// for again.

function wrRallyKey(row) {
  return ['wrappedRallies', { id: row.id, score: `${row.score.A}-${row.score.B}` }];
}

async function wrLoadRallies(stats, ids, patienceMs) {
  const rows = stats.rows.filter((r) => ids.includes(r.id));
  const out = {};
  const waiting = rows.filter((row) => {
    const saved = readCache(...wrRallyKey(row));
    if (saved) out[row.id] = saved;
    return !saved;
  });
  const worker = async () => {
    for (let row = waiting.shift(); row; row = waiting.shift()) {
      try {
        const data = await apiGet('getGameRallies', { gameId: row.id });
        out[row.id] = wrappedSqueeze(data.rallies);
        writeCache(...wrRallyKey(row), out[row.id]);
      } catch (err) { /* that game just tells its story without the rallies */ }
    }
  };
  const all = Promise.all(Array.from({ length: 5 }, worker));
  // A slow connection gets the recap without rally cards instead of a wait.
  await Promise.race([all, new Promise((done) => { setTimeout(done, patienceMs); })]);
  return out;
}

// ---------- Home: pick a year, a month, a week or a night, then a name ----------

function wrOpenedKey() {
  const league = typeof currentLeagueSlug === 'function' ? currentLeagueSlug() : '';
  return `pickleballWrappedOpened:${league}:${wrIsRecap(wr.span) ? wr.span.kind + '-' : ''}${wr.span.key}`;
}

function wrOpened() {
  try { return JSON.parse(localStorage.getItem(wrOpenedKey()) || '[]'); } catch (e) { return []; }
}

function wrMarkOpened(name) {
  const list = wrOpened();
  if (list.includes(name)) return;
  try { localStorage.setItem(wrOpenedKey(), JSON.stringify(list.concat(name))); } catch (e) { /* private browsing */ }
}

function wrMe() {
  const me = typeof signedInMe === 'function' ? signedInMe() : null;
  return me && me.player ? me.player.Name : null;
}

// Does this league's plan have Wrapped? Without it (Free), only recaps built
// while it was on a bigger plan can be opened.
function wrHasWrapped() {
  return typeof leagueHas !== 'function' || leagueHas('wrapped');
}

// The years, then everything else newest first: each night, with the week
// and the month it belongs to right before it.
function wrFillWhen() {
  const nights = wrappedNights(wr.games).map((n) => ({
    span: wrappedNightSpan(n.key), top: n.date.toLocaleDateString('en-US', { weekday: 'short' }), main: wrappedShortDate(n.date),
  }));
  const recaps = wr.recaps.map((r) => WR_SPANS[r.kind](r.key)).filter(Boolean)
    .map((span) => ({ span, top: span.kind === 'week' ? 'Week' : 'Month', main: span.short }));
  const long = { month: 2, week: 1, night: 0 };
  const chips = wrHasWrapped()
    ? wrappedYears(wr.games).map((y) => ({ span: wrappedYearSpan(y), top: 'Year', main: String(y) }))
      .concat(nights.concat(recaps).sort((x, y) => y.span.end - x.span.end || long[y.span.kind] - long[x.span.kind]))
    : recaps.sort((x, y) => y.span.end - x.span.end || long[y.span.kind] - long[x.span.kind]);
  document.body.classList.toggle('has-recaps', recaps.length > 0);
  const box = wrEl('wr-when');
  box.innerHTML = chips.map((c) => {
    const on = wrSameSpan(c.span, wr.span);
    return `<button type="button" class="wr-chip${wrIsRecap(c.span) ? ' is-recap' : ''}" data-kind="${c.span.kind}" data-key="${wrEscape(c.span.key)}" aria-pressed="${on}"><span>${wrEscape(c.top)}</span><strong>${wrEscape(c.main)}</strong></button>`;
  }).join('');
  box.hidden = chips.length < 2;
  const on = box.querySelector('[aria-pressed="true"]');
  // (Both offsets are from the page's edge: on a computer the row starts further in.)
  if (on) box.scrollLeft = Math.max(0, on.offsetLeft - box.offsetLeft - box.clientWidth / 2 + on.offsetWidth / 2);
}

function wrTileHtml(name, opened, me) {
  const p = wr.stats.players[name];
  const nick = wr.nicks[name];
  const tone = wr.tones[name] || WR_LEAGUE_TONE;
  return `<li${name === me ? ' class="is-you"' : ''}><button type="button" class="wr-tile ${tone.flip ? 'wr-dark' : 'wr-neon'}" data-who="${wrEscape(name)}" style="--neon:${tone.neon}">`
    + `${wrIcon(nick.icon, 'wr-tile-icon')}<span class="wr-tile-name">${wrEscape(wr.stats.short[name])}</span><span class="wr-tile-nick">${name === me ? '<b class="wr-tile-you">You</b> ' : ''}${wrEscape(nick.title)}</span>`
    + `<span class="wr-tile-line">${p.wins}–${p.losses} in ${wrappedCount(p.games, 'game')}</span>`
    + `${opened.includes(name) ? '' : '<img class="wr-tile-ball" src="theme/textures/ball-3d.webp" alt="" /><span class="visually-hidden">Not opened yet</span>'}</button></li>`;
}

function wrHero(span) {
  const night = span.kind === 'night';
  document.title = `${night ? span.title : span.title + ' Wrapped'} — Pickleball`;
  if (wrIsRecap(span)) { wrEl('wr-hero').textContent = `Your ${span.kind === 'week' ? 'week' : span.short} wrapped`; return; }
  wrEl('wr-hero').textContent = night ? `${span.start.toLocaleDateString('en-US', { weekday: 'long' })}${span.noun === 'night' ? ' night' : ''} wrapped` : 'Your year wrapped';
}

function wrRenderHome() {
  const s = wr.stats;
  const { kind } = wr.span;
  const night = kind === 'night';
  const tiles = wrEl('wr-tiles');
  if (!s.games) {
    wrEl('wr-lede').textContent = night ? `No games on ${s.span.title}\nPick another date above` : `No games in ${wr.span.title} yet\nLog a game and the recap fills in`;
    tiles.innerHTML = '';
    return;
  }
  const when = night ? `on ${wrappedShortDate(s.span.start)}` : kind === 'week' ? `from ${s.span.title}` : `in ${s.span.title}`;
  wrEl('wr-lede').textContent = `${wrappedCount(s.games, 'game')} and ${wrappedCount(s.roster.length, 'player')} ${when}\nTap your name`;
  const me = wrMe();
  const opened = wrOpened();
  const names = s.roster.slice().sort((x, y) => (y.name === me) - (x.name === me) || y.games - x.games || y.wins - x.wins || x.name.localeCompare(y.name)).map((p) => p.name);
  tiles.innerHTML = names.map((n) => wrTileHtml(n, opened, me)).join('')
    + `<li class="is-wide"><button type="button" class="wr-tile wr-tile-league" data-who="${WR_ALL}"><img src="theme/logos/crest-transparent.svg" alt="" /><span><span class="wr-tile-name">The whole ${kind === 'year' ? 'league' : s.span.noun}</span>`
    + `<span class="wr-tile-line">${wrappedCount(s.games, 'game')} and ${wrappedCount(s.points, 'point')}</span></span></button></li>`;
}

function wrMessage(text) {
  wrEl('wr-lede').textContent = text;
  wrEl('wr-tiles').innerHTML = '';
}

// Works out one span and shows its home screen (and a story, if the link
// names one).
async function wrLoadSpan(span, who) {
  const turn = wr.loading += 1;
  wr.span = span;
  if (wrIsRecap(span)) { await wrLoadRecap(span, who, turn); return; }
  const stats = wrappedStats(wr.games, span);
  wr.recap = null;
  wrFillWhen();
  wrHero(stats.span);
  // A night is told rally by rally, so its logs come first. A year fetches
  // the one game it features when a story opens.
  const ids = span.kind === 'night' ? wrappedRallyIds(stats) : [];
  if (ids.length) {
    if (!ids.every((id) => readCache(...wrRallyKey(stats.rows.find((r) => r.id === id))))) wrMessage(`Adding up the ${stats.span.noun}`);
    const rallies = await wrLoadRallies(stats, ids, 7000);
    if (turn !== wr.loading) return; // they picked something else meanwhile
    wrappedAddRallies(stats, rallies);
  }
  wr.stats = stats;
  wr.nicks = wrappedNicknames(stats);
  wrRenderHome();
  if (who) wrOpenStory(who);
  else wrCloseStory();
}

// Each saved recap is up to 70 KB. This keeps a few, so opening a year of them
// can't fill the storage the phone also needs for a game being scored.
function wrKeepFewRecaps(span) {
  try {
    const saved = Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX) && k.includes(':getRecap:') && !k.includes(`"${span.key}"`));
    if (saved.length > 3) saved.forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* private browsing */ }
}

// A week or a month, built by the league's server: who played and every card.
// Shown at once when this phone has opened it before, then checked for changes.
async function wrLoadRecap(span, who, turn) {
  wr.stats = null;
  wr.recap = null;
  wrFillWhen();
  wrHero(span);
  wrCloseStory();
  wrMessage(`Opening the ${span.noun}`);
  let shown = '';
  const show = (res) => {
    const sig = JSON.stringify(res && res.recap);
    if (turn !== wr.loading || sig === shown) return;
    if (shown && wr.who !== undefined) return; // halfway through a story: it can wait
    const again = Boolean(shown);
    shown = sig;
    const r = res && res.recap;
    if (!r) { wrMessage(wr.recaps.length ? `No recap for ${span.title}\nPick another date above` : `No recap for ${span.title}\nWeekly and monthly recaps come with Pro and Club`); return; }
    const players = {};
    const short = {};
    wr.nicks = {};
    r.players.forEach((p) => { players[p.name] = p; short[p.name] = p.short; wr.nicks[p.name] = p.nick; });
    wr.recap = r;
    wr.stats = { span, games: r.games, points: r.points, players, roster: r.players, short };
    wrRenderHome();
    if (who && !again) wrOpenStory(who);
  };
  wrKeepFewRecaps(span);
  try {
    await apiGetCached('getRecap', { kind: span.kind, key: span.key }, show);
  } catch (err) {
    if (turn === wr.loading && !wr.recap) wrMessage(`Couldn’t open this recap\n${String(err.message).replace(/\.$/, '')}`);
  }
}

// The cards of one story. A recap's come from the server; the rating ones
// stay out of leagues that don't show that rating.
function wrStoryCards(name) {
  const rating = !document.body.classList.contains('rating-pickle');
  if (!wr.recap) return wrappedStory(wr.stats, name, { league: wr.league, rating });
  const cards = name ? wr.recap.stories[name] || [] : wr.recap.league;
  return rating ? cards : cards.filter((c) => c.key !== 'rating' && c.key !== 'climber');
}

// ---------- Story ----------

async function wrOpenStory(who) {
  const s = wr.stats;
  const name = who === WR_ALL ? null : who;
  if (!s || !s.games || (name && !s.players[name])) { wrCloseStory(); return; }
  wr.who = who;
  const turn = wr.loading;
  const tone = name ? wr.tones[name] || WR_LEAGUE_TONE : WR_LEAGUE_TONE;
  const wrapped = Boolean(name) && !wrOpened().includes(name);

  // A year's story features one live-scored game: fetch that rally log while
  // the ball is still being tapped.
  const ids = s.span.kind === 'year' ? wrappedRallyIds(s, name) : [];
  const rallies = ids.length ? wrLoadRallies(s, ids, 2500) : null;

  const story = wrEl('wr-story');
  story.hidden = false;
  document.body.classList.add('wr-open');
  ['.league-banner', 'header.top-bar', 'main', 'nav.tab-bar', '.league-switch', '.offline-strip'].forEach((q) => document.querySelectorAll(q).forEach((el) => { el.inert = true; }));
  story.classList.toggle('is-recap', Boolean(wr.recap));
  story.setAttribute('aria-label', name ? `${name}: ${s.span.title}` : `The whole league: ${s.span.title}`);

  const draw = (keepFirst) => {
    wr.cards = wrStoryCards(name);
    const colors = wr.cards.map((c) => (c.star && wr.tones[c.star] ? { neon: wr.tones[c.star].neon, flip: tone.flip } : tone));
    const html = wr.cards.map((c, i) => wrCard(c, i, wr.cards.length, colors[i], c.kind === 'end' ? wrActions(name) : ''));
    const deck = wrEl('wr-deck');
    if (keepFirst && deck.firstElementChild) {
      while (deck.children.length > 1) deck.lastElementChild.remove();
      deck.insertAdjacentHTML('beforeend', html.slice(1).join(''));
    } else {
      deck.innerHTML = html.join('');
      deck.scrollLeft = 0;
    }
    wrEl('wr-segments').innerHTML = wr.cards.map((c, i) => `<i${i === 0 ? ' class="on"' : ''}></i>`).join('');
    wrWatchCards();
  };

  if (rallies && !wrapped) {
    wrEl('wr-deck').innerHTML = '';
    wrappedAddRallies(s, await rallies);
    if (turn !== wr.loading || wr.who !== who) return;
  }
  if (wrapped) wrLock(); else wrUnlock();
  draw(false);
  wrShow(0, true);
  if (wrapped) wrArmBall(wrEl('wr-deck').firstElementChild, name, tone);
  wrEl('wr-deck').focus({ preventScroll: true });
  if (rallies && wrapped) {
    wrappedAddRallies(s, await rallies);
    if (turn === wr.loading && wr.who === who && wr.index === 0) draw(true);
  }
}

function wrActions(name) {
  const s = wr.stats;
  if (!name) return '<button type="button" class="wr-btn is-solid" data-close="1">Pick a player</button>';
  const order = Array.from(wrEl('wr-tiles').querySelectorAll('[data-who]')).map((b) => b.dataset.who).filter((w) => w !== WR_ALL);
  const next = order.length > 1 ? order[(order.indexOf(name) + 1) % order.length] : null;
  return `<button type="button" class="wr-btn is-solid" data-who="${WR_ALL}">The whole ${s.span.kind === 'year' ? 'league' : s.span.noun}</button>`
    + (next ? `<button type="button" class="wr-btn" data-who="${wrEscape(next)}">Next up is ${wrEscape(s.short[next])}</button>` : '')
    + '<button type="button" class="wr-btn" data-close="1">All players</button>';
}

function wrCloseStory() {
  if (wr.observer) wr.observer.disconnect();
  const story = wrEl('wr-story');
  const was = !story.hidden;
  story.hidden = true;
  wr.who = undefined;
  wr.tapBall = null;
  wrEl('wr-deck').innerHTML = '';
  document.body.classList.remove('wr-open');
  document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; });
  if (was && wr.returnTo) {
    if (wr.stats && wr.stats.games) wrRenderHome(); // the tile has been opened now
    const back = Array.from(document.querySelectorAll('.wr-tile')).find((t) => t.dataset.who === wr.returnTo);
    if (back) back.focus({ preventScroll: true });
    wr.returnTo = null;
  }
}

// Closing goes "back" when opening the story added a step, so the phone's
// back button and the X do the same thing.
function wrLeave() {
  if (window.history.state && window.history.state.wrStory) window.history.back();
  else { wrGoTo(wr.span, null, false); wrCloseStory(); }
}

function wrWatchCards() {
  if (wr.observer) wr.observer.disconnect();
  const deck = wrEl('wr-deck');
  const cards = Array.from(deck.children);
  if (!('IntersectionObserver' in window)) { cards.forEach((c) => c.classList.add('is-in')); return; }
  wr.observer = new IntersectionObserver((seen) => {
    seen.forEach((e) => {
      if (e.intersectionRatio >= 0.6) wrShow(cards.indexOf(e.target));
      else if (e.intersectionRatio >= 0.3) wrPlay(e.target); // already moving by the time it lands
    });
  }, { root: deck, threshold: [0.3, 0.6] });
  cards.forEach((c) => wr.observer.observe(c));
}

// Plays a card in, once: its picture draws and its number counts up.
function wrPlay(card) {
  if (card.classList.contains('is-in') || wrEl('wr-story').classList.contains('is-locked')) return;
  card.classList.add('is-in');
  wrCountUp(card.querySelector('.wr-big'));
}

// A card has come up: play it in and move the ball along.
function wrShow(i, force) {
  const cards = wrEl('wr-deck').children;
  const card = cards[i];
  const locked = wrEl('wr-story').classList.contains('is-locked');
  if (!card || (!force && (locked || (i === wr.index && card.classList.contains('is-in'))))) return;
  const moved = i !== wr.index;
  wr.index = i;
  const n = cards.length;
  Array.from(wrEl('wr-segments').children).forEach((seg, k) => seg.classList.toggle('on', k <= i));
  const ball = wrEl('wr-ball');
  ball.style.left = `${((i + 1) / n) * 100}%`; // at the front of the lit line, never on top of it
  if (moved) { ball.classList.remove('hop'); void ball.offsetWidth; ball.classList.add('hop'); }
  wrEl('wr-count').textContent = `${i + 1} of ${n}`;
  wrPlay(card);
  wrEl('wr-story').dataset.tone = card.classList.contains('wr-dark') ? 'dark' : 'neon';
  wrEl('wr-prev').disabled = i === 0;
  wrEl('wr-next').disabled = i === n - 1;
  if (card.dataset.party && !card.dataset.partied) {
    card.dataset.partied = '1';
    setTimeout(() => wrConfetti(card, 0.5, 0.42, 70), 450);
  }
}

function wrGo(i) {
  const deck = wrEl('wr-deck');
  if (wrEl('wr-story').classList.contains('is-locked')) return;
  const to = Math.max(0, Math.min(deck.children.length - 1, i));
  deck.scrollTo({ left: to * deck.clientWidth, behavior: wrReduced() ? 'auto' : 'smooth' });
}

function wrCountUp(el) {
  if (!el || el.dataset.done || wrReduced()) return;
  el.dataset.done = '1';
  const n = Number(el.dataset.n);
  const pre = el.dataset.pre;
  const final = el.textContent;
  const start = performance.now();
  let ended = false;
  (function step(t) {
    if (ended) return;
    const p = Math.min(1, Math.max(0, (t - start) / 900));
    el.textContent = p < 1 ? pre + Math.round(n * (1 - Math.pow(1 - p, 3))).toLocaleString('en-US') : final;
    if (p < 1) requestAnimationFrame(step);
  }(start));
  setTimeout(() => { ended = true; el.textContent = final; }, 1300); // whatever the phone was doing, end on the right number
}

// ---------- The ball: one tap squashes it, two spin it, three burst it ----------

function wrLock() { wrEl('wr-story').classList.add('is-locked'); }
function wrUnlock() { wrEl('wr-story').classList.remove('is-locked'); wr.tapBall = null; }
function wrBuzz(pattern) { try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* no vibration here */ } }

function wrArmBall(card, name, tone) {
  wrLock();
  const reduced = wrReduced();
  const cover = document.createElement('div');
  cover.className = 'wr-unwrap';
  cover.style.setProperty('--neon', tone.neon);
  cover.innerHTML = `<p class="wr-unwrap-name">${wrEscape(wr.stats.short[name])}\nThis one’s yours</p>`
    + '<div class="wr-floor" aria-hidden="true"></div><div class="wr-shadow" aria-hidden="true"></div>'
    + '<div class="wr-tap"><p class="wr-unwrap-hint" aria-live="polite">Tap the ball</p></div>'
    + '<div class="wr-flood" aria-hidden="true"></div><div class="wr-flash" aria-hidden="true"></div>'
    + '<button type="button" class="wr-bigball" aria-label="Tap the ball to open your Wrapped"><span><img src="theme/textures/ball-3d.webp" alt="" draggable="false" /></span></button>';
  card.appendChild(cover);
  const ball = cover.querySelector('.wr-bigball');
  const face = ball.querySelector('span');
  const hint = cover.querySelector('.wr-unwrap-hint');
  const need = reduced ? 1 : 3;
  let taps = 0;

  const open = () => {
    wrMarkOpened(name);
    const done = () => { cover.remove(); wrUnlock(); card.classList.add('is-in'); wrEl('wr-deck').focus({ preventScroll: true }); };
    if (reduced) { done(); return; }
    cover.classList.add('is-bursting');
    wrBuzz([30, 40, 70]);
    setTimeout(() => wrConfetti(wrEl('wr-phone'), 0.5, 0.5, 130), 260);
    setTimeout(() => { cover.classList.add('is-gone'); card.classList.add('is-in'); }, 620);
    setTimeout(done, 1000);
  };

  wr.tapBall = () => {
    if (taps >= need) return;
    taps += 1;
    cover.classList.add('is-touched');
    face.className = '';
    void face.offsetWidth;
    if (taps >= need) { face.className = 'burst'; open(); return; }
    hint.textContent = taps === 1 ? 'Again' : 'One more';
    face.className = taps === 1 ? 'squash' : 'spin';
    wrBuzz(taps === 1 ? 15 : 25);
  };
  // The sign counts as the ball: people tap the words too.
  [ball, cover.querySelector('.wr-tap')].forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); if (wr.tapBall) wr.tapBall(); }));
}

function wrConfetti(host, fx, fy, count) {
  if (wrReduced() || !host || !host.isConnected) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'wr-confetti';
  host.appendChild(canvas);
  const box = canvas.getBoundingClientRect();
  const ctx = canvas.getContext('2d');
  if (!ctx || !box.width) { canvas.remove(); return; }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = box.width * dpr; canvas.height = box.height * dpr;
  ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const colors = WR_NEONS.slice(0, 6).map((v) => css.getPropertyValue(v).trim() || '#C8FF2E').concat('#FFFFFF');
  const bits = Array.from({ length: count }, (_, i) => {
    const a = Math.random() * Math.PI * 2;
    const v = 5 + Math.random() * 12;
    return { x: box.width * fx, y: box.height * fy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      w: 6 + Math.random() * 8, h: 4 + Math.random() * 6, round: i % 4 === 0, c: colors[i % colors.length], life: 70 + Math.random() * 45 };
  });
  let frame = 0;
  (function tick() {
    ctx.clearRect(0, 0, box.width, box.height);
    let alive = 0;
    bits.forEach((b) => {
      if (frame > b.life) return;
      alive += 1;
      b.vy += 0.32; b.vx *= 0.985; b.vy *= 0.985; b.x += b.vx; b.y += b.vy; b.r += b.vr;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r);
      ctx.globalAlpha = Math.max(0, 1 - frame / b.life);
      ctx.fillStyle = b.c;
      if (b.round) { ctx.beginPath(); ctx.arc(0, 0, b.w / 2, 0, 7); ctx.fill(); } else ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    });
    frame += 1;
    if (alive && canvas.isConnected) requestAnimationFrame(tick); else canvas.remove();
  }());
}

// ---------- Taps, swipes, keys ----------

function wrPick(who) {
  wr.returnTo = who;
  if (wr.who === undefined) wrGoTo(wr.span, who, true);
  else {
    // From one story straight to another: swap the address, keep one step back.
    const story = window.history.state && window.history.state.wrStory;
    try { window.history.replaceState(story ? { wrStory: true } : null, '', wrAddress(wr.span, who)); } catch (e) { /* sandboxed */ }
  }
  wrOpenStory(who);
}

function wrWire() {
  wrEl('wr-when').addEventListener('click', (e) => {
    const chip = e.target.closest('.wr-chip');
    if (!chip || chip.getAttribute('aria-pressed') === 'true') return;
    const span = WR_SPANS[chip.dataset.kind](chip.dataset.key);
    wrGoTo(span, null, false);
    wrLoadSpan(span, null).then(() => {
      const on = wrEl('wr-when').querySelector('[aria-pressed="true"]');
      if (on) on.focus({ preventScroll: true });
    });
  });
  wrEl('wr-tiles').addEventListener('click', (e) => {
    const tile = e.target.closest('.wr-tile');
    if (tile) wrPick(tile.dataset.who);
  });

  const deck = wrEl('wr-deck');
  let from = { x: 0, y: 0 };
  deck.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; });
  deck.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) {
      if (btn.dataset.who) wrPick(btn.dataset.who);
      else if (btn.dataset.close) wrLeave();
      return;
    }
    if (wrEl('wr-story').classList.contains('is-locked')) return;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 12) return; // a drag, not a tap
    const box = deck.getBoundingClientRect();
    wrGo((e.clientX - box.left) / box.width < 0.33 ? wr.index - 1 : wr.index + 1);
  });
  wrEl('wr-close').addEventListener('click', wrLeave);
  wrEl('wr-prev').addEventListener('click', () => wrGo(wr.index - 1));
  wrEl('wr-next').addEventListener('click', () => wrGo(wr.index + 1));
  document.addEventListener('keydown', (e) => {
    if (wrEl('wr-story').hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); wrLeave(); return; }
    const onButton = e.target.closest && e.target.closest('button');
    const go = e.key === 'ArrowRight' || (!onButton && (e.key === ' ' || e.key === 'Enter'));
    if (wrEl('wr-story').classList.contains('is-locked')) { if (go && wr.tapBall) { e.preventDefault(); wr.tapBall(); } return; }
    if (go) { e.preventDefault(); wrGo(wr.index + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); wrGo(wr.index - 1); }
  });
  window.addEventListener('resize', () => { if (!wrEl('wr-story').hidden) deck.scrollLeft = wr.index * deck.clientWidth; });
  window.addEventListener('popstate', () => {
    if (!wr.games) return;
    const { span, who } = wrParams();
    if (span && !wrSameSpan(span, wr.span)) wrLoadSpan(span, who);
    else if (who) wrOpenStory(who);
    else wrCloseStory();
  });
}

// Where a league without Wrapped opens: its newest recap, if it has one.
function wrLatestRecap() {
  const newest = wr.recaps[0];
  return !wrHasWrapped() && newest ? WR_SPANS[newest.kind](newest.key) : null;
}

// The weeks and months that can be opened. A league that has none, or a
// server that doesn't know about them yet, just shows no chips for them.
function wrLoadRecapList() {
  return apiGetCached('getRecaps', null, (d) => {
    wr.recaps = (d && d.recaps) || [];
    wrRecapsChanged();
  }).catch(() => {});
}

function wrRecapsChanged() {
  if (!wr.games || !wr.span) return;
  const latest = wrLatestRecap();
  if (latest && !wrIsRecap(wr.span)) {
    wrGoTo(latest, null, false);
    wrLoadSpan(latest, null);
  } else wrFillWhen();
}
// The league's plan can arrive after its games did.
document.addEventListener('leagueinfochange', wrRecapsChanged);

function wrLoad() {
  wrWire();
  wrLoadRecapList();
  apiGetCached('getLeagueName', null, (d) => { wr.league = (d && d.name) || ''; }).catch(() => {});
  apiGetCached('getGames', null, (games) => {
    // Called twice when cached: skip the second draw if nothing changed, so
    // someone halfway through a story isn't sent back to the start.
    const sig = JSON.stringify(games);
    if (sig === wr.sig) return;
    const again = Boolean(wr.sig);
    wr.sig = sig;
    const info = typeof cachedLeagueInfo === 'function' ? cachedLeagueInfo() : null;
    wr.games = wrappedWallClock(Array.isArray(games) ? games : [], info && info.timeZone);
    wr.tones = wrappedTones(wr.games);
    if (again && wr.who !== undefined) return; // new games show once the story is closed and reopened
    const start = wrParams();
    const span = start.span || wrLatestRecap() || wrappedYearSpan(wrappedDefaultYear(wr.games, new Date(wrappedWallClock([{ Date: new Date() }])[0].Date)));
    if (!start.span) wrGoTo(span, start.who, false);
    wrLoadSpan(span, start.who);
  }).catch((err) => {
    if (!wr.games) wrMessage(`Couldn’t load the games\n${String(err.message).replace(/\.$/, '')}`);
  });
}

wrLoad();
