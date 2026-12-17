// Live scoreboard for a TV or a spectator's phone (live-view.html).
//
// Public and read-only: it polls the backend's getLive slot, which the
// scorer's phone fills on every tap (broadcastGame in live-game.js), replays
// the event list with js/live-score.js and draws it big. Nothing is stored or
// sent from here, so anyone with the link can watch.
//
// Speed: the page long-polls:
// getLive?since=<version> is held open by the backend until the scorer's
// next push lands (or ~5s pass), so a tap reaches the TV about one Apps
// Script round trip after it reaches the backend, instead of also waiting
// for the next poll. One request at a time, never overlapping; the page only
// re-renders when the game actually changed, and it stops while hidden. An
// older backend without long polling still works: it falls back to polling
// every VIEW_POLL_LIVE_MS during a game and VIEW_POLL_IDLE_MS otherwise.

const VIEW_POLL_LIVE_MS = 300; // gap between polls if the backend can't long-poll
const VIEW_POLL_IDLE_MS = 1500;
const VIEW_TIMEOUT_MS = 12000;
const VIEW_FINAL_HOLD_MS = 30 * 60 * 1000; // a finished, unsaved game stays up this long
const VIEW_SAVED_HOLD_MS = 15 * 1000; // once it's saved, the winner screen stays up this long, then standby
const VIEW_FEED_SIZE = 7;

const $ = (id) => document.getElementById(id);
const tv = $('tv');

let snapshot = null; // { live, updatedAt (ms) } from the last good poll
let lastKey = null;
let screen = 'loading';
let shown = null; // { requestId, events } of what's on screen now
let model = null; // live win-chance model for the current game
let celebrated = null;
let failures = 0;
let lastError = '';
let lastOkAt = 0;
let lastChangeAt = 0;
let pollTimer = null;
let longPollWorks = true; // false if the backend answers `since` polls instantly (older Code.gs)
let wakeLock = null;

// Read by the speed test (and handy in the console): recent round trips and
// when each change was drawn.
window.liveViewStats = { roundTrips: [], applied: [], renderMs: [] };

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('The league data took too long to answer.')), ms))]);
}

function finalHoldMs(live) {
  return live && live.saved ? VIEW_SAVED_HOLD_MS : VIEW_FINAL_HOLD_MS;
}

function gameKey(live) {
  if (!live) return 'none';
  const last = live.events[live.events.length - 1];
  return [live.requestId, live.events.length, last ? last.at : 0, live.saved ? live.saved.gameId : ''].join('|');
}

// ---------- polling ----------

async function poll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  const started = performance.now();
  const since = snapshot && snapshot.version && !failures ? snapshot.version : '';
  try {
    const data = await withTimeout(apiGet('getLive', since ? { since } : null), VIEW_TIMEOUT_MS);
    if (since) longPollWorks = !((data && data.version) === since && performance.now() - started < 1500);
    const rt = window.liveViewStats.roundTrips;
    rt.push(Math.round(performance.now() - started));
    if (rt.length > 60) rt.shift();
    failures = 0;
    lastError = '';
    lastOkAt = Date.now();
    apply(data || {});
  } catch (err) {
    failures += 1;
    lastError = /Unknown action/i.test(err.message)
      ? 'The live display isn’t switched on in the league backend yet.'
      : err.message;
    if (screen === 'loading') { screen = 'waiting'; tv.dataset.screen = 'waiting'; renderWaiting(null, null); }
  }
  renderSync();
  schedule();
}

function schedule() {
  clearTimeout(pollTimer);
  if (document.visibilityState === 'hidden') { pollTimer = null; return; }
  let delay;
  if (failures) delay = Math.min(15000, 1000 * 2 ** Math.min(failures, 4));
  else if (longPollWorks && snapshot && snapshot.version) delay = 20;
  else delay = screen === 'live' || screen === 'final' ? VIEW_POLL_LIVE_MS : VIEW_POLL_IDLE_MS;
  pollTimer = setTimeout(poll, delay);
}

function apply(data) {
  const live = data.live && data.live.setup && Array.isArray(data.live.events) ? data.live : null;
  snapshot = { live, updatedAt: data.updatedAt ? Date.parse(data.updatedAt) : 0, version: data.version || '' };
  const key = gameKey(live);
  const finalExpired = screen === 'final' && snapshot.updatedAt && Date.now() - snapshot.updatedAt > finalHoldMs(snapshot.live);
  if (key === lastKey && !finalExpired) return;
  lastKey = key;
  lastChangeAt = Date.now();
  render();
  window.liveViewStats.applied.push({ key, at: Date.now() });
  if (window.liveViewStats.applied.length > 200) window.liveViewStats.applied.shift();
}

// ---------- rendering ----------

function setScreen(next) {
  if (next === screen) return;
  screen = next;
  tv.dataset.screen = next;
}

function render() {
  const t0 = performance.now();
  const live = snapshot && snapshot.live;
  if (!live) {
    setScreen('waiting');
    renderWaiting(null, null);
  } else {
    if (typeof applyTeamColors === 'function') applyTeamColors(document.body, live.setup.colors);
    const state = replayLiveGame(live.setup, live.events);
    if (!state.over) {
      const fromIdle = screen === 'waiting' || screen === 'final';
      const isNewGame = !shown || shown.requestId !== live.requestId;
      setScreen('live');
      renderLive(live, state);
      if (fromIdle && isNewGame) playStartTransition();
    } else if (!snapshot.updatedAt || Date.now() - snapshot.updatedAt < finalHoldMs(live)) {
      setScreen('final');
      renderFinal(live, state);
    } else {
      setScreen('waiting');
      renderWaiting(live, state);
    }
  }
  updatePill();
  updateClock();
  const ms = window.liveViewStats.renderMs;
  ms.push(Math.round((performance.now() - t0) * 10) / 10);
  if (ms.length > 60) ms.shift();
}

function updatePill() {
  const pill = $('tv-pill');
  pill.className = 'tv-pill ' + (screen === 'live' ? 'live' : screen === 'final' ? 'final' : 'waiting');
  $('tv-pill-text').textContent = screen === 'live' ? 'LIVE' : screen === 'final' ? 'FINAL' : 'STANDBY';
  const live = snapshot && snapshot.live;
  $('tv-meta').textContent = live && screen !== 'waiting'
    ? (live.setup.bracket && live.setup.bracket.label ? `${live.setup.bracket.label} · ` : '') + `${live.setup.format} · Game to ${live.setup.target || LIVE_DEFAULT_TARGET}`
    : '';
}

function teamPlayersHtml(names) {
  return names.map((n) => `<span class="tv-team-player"><span class="tv-av">${escapeHtml(initials(n))}</span><span class="tv-team-player-name">${escapeHtml(n)}</span></span>`).join('');
}

// TVs differ in screen size and in how wide they draw the display font, so the
// CSS sizes are a best guess. This shrinks the middle call and each big score
// just enough to stay inside their own space (never into the team cards).
function fitWidth(el, room) {
  el.style.removeProperty('--fit');
  const range = document.createRange();
  range.selectNodeContents(el);
  const scale = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1; // mid "bump" animation
  const need = range.getBoundingClientRect().width / (scale || 1);
  if (room > 0 && need > room) el.style.setProperty('--fit', String(Math.floor((room / need) * 1000) / 1000));
}

function fitBoard() {
  if (screen !== 'live') return;
  fitWidth($('tv-call'), document.querySelector('.tv-center').clientWidth);
  ['a', 'b'].forEach((side) => {
    const team = $('tv-team-' + side);
    const cs = getComputedStyle(team);
    const room = team.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    fitWidth(team.querySelector('.tv-score'), room * 0.92);
  });
}
window.addEventListener('resize', fitBoard);
if (document.fonts) {
  document.fonts.ready.then(fitBoard);
  document.fonts.addEventListener('loadingdone', fitBoard);
}

function bump(el, cls, ms) {
  el.classList.remove(cls);
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
  clearTimeout(el['_' + cls]);
  el['_' + cls] = setTimeout(() => el.classList.remove(cls), ms);
}

function flash(text, side) {
  const el = $('tv-flash');
  el.textContent = text;
  el.className = 'tv-flash side-' + side.toLowerCase();
  bump(el, 'show', 1600);
}

function rallyFeedHtml(setup, state, isNew) {
  const rallies = state.rallies;
  const items = [];
  for (let i = rallies.length - 1; i >= Math.max(0, rallies.length - VIEW_FEED_SIZE); i -= 1) {
    const r = rallies[i];
    const next = rallies[i + 1];
    const nextSide = next ? next.servingSide : state.servingSide;
    const nextServer = next ? next.server : state.server;
    const kind = liveRallyKind(r, nextSide, state.doubles);
    let title, detail, side;
    if (kind === 'point') { title = `Point · ${sideNames(setup, r.servingSide)}`; detail = `${firstName(r.server)} serving`; side = r.servingSide; }
    else if (kind === 'second') { title = '2nd server'; detail = `${firstName(nextServer)} up`; side = r.servingSide; }
    else { title = `Side out · ${sideNames(setup, nextSide)}`; detail = `${firstName(nextServer)} to serve`; side = nextSide; }
    items.push(`<li class="kind-${kind} side-${side.toLowerCase()}${i === rallies.length - 1 && isNew ? ' new' : ''}">`
      + '<span class="dot"></span>'
      + `<span class="what"><b>${escapeHtml(title)}</b><small>${escapeHtml(detail)}</small></span>`
      + `<span class="score">${r.scoreA}–${r.scoreB}</span>`
      + `<span class="time">${formatLiveClock(r.elapsedSec)}</span></li>`);
  }
  return items.join('') || '<li class="kind-start"><span class="dot"></span><span class="what"><b>Game on</b><small>First serve coming up</small></span><span></span><span></span></li>';
}

function renderLive(live, state) {
  const { setup } = live;
  const fresh = !shown || shown.requestId !== live.requestId;
  const oneMore = !fresh && live.events.length === shown.events + 1;
  if (fresh) {
    model = liveWinModel(setup);
    ['A', 'B'].forEach((side) => {
      const team = setup.teams && setup.teams[side];
      const nameHtml = team && team.name ? `<span class="tv-team-name">${escapeHtml(team.name)}</span>` : '';
      $('tv-team-' + side.toLowerCase()).querySelector('.tv-team-players').innerHTML = nameHtml + teamPlayersHtml(side === 'A' ? setup.sideA : setup.sideB);
    });
  }

  ['A', 'B'].forEach((side) => {
    const team = $('tv-team-' + side.toLowerCase());
    const serving = state.servingSide === side;
    team.classList.toggle('serving', serving);
    const scoreEl = team.querySelector('.tv-score');
    const score = String(state.scores[side]);
    if (scoreEl.textContent !== score) {
      scoreEl.textContent = score;
      if (!fresh) { bump(scoreEl, 'bump', 700); bump(team, 'scored', 1000); }
    }
    team.querySelector('.tv-serving-text').textContent = serving
      ? (state.doubles ? `${firstName(state.server)} · ${state.serverNumber === 1 ? '1st' : '2nd'} server` : `${firstName(state.server)} serving`)
      : '';
  });

  $('tv-call').textContent = state.call.replace(/-/g, ' – ');
  $('tv-call').classList.toggle('long', state.call.length >= 7);
  fitBoard();
  $('tv-caption').textContent = `${firstName(state.server)} serving from the ${state.serveCourt}`;
  const gp = $('tv-gamepoint');
  const winBy2 = !state.gamePoint && Math.min(state.scores.A, state.scores.B) >= state.target - 1;
  gp.hidden = !state.gamePoint && !winBy2;
  if (state.gamePoint) {
    gp.textContent = `Game point · ${sideNames(setup, state.servingSide)}`;
    gp.className = 'tv-gamepoint side-' + state.servingSide.toLowerCase();
  } else if (winBy2) {
    gp.textContent = 'Win by 2';
    gp.className = 'tv-gamepoint tv-winby2';
  }

  const pA = Math.round(model.chanceA(state) * 100);
  $('tv-chance-fill').style.width = pA + '%';
  $('tv-chance-a').textContent = pA + '%';
  $('tv-chance-b').textContent = (100 - pA) + '%';

  $('tv-court').innerHTML = courtSvg(state);

  const run = liveCurrentRun(state);
  $('tv-run').innerHTML = run.run >= 3
    ? `<span class="tv-run-chip side-${run.side.toLowerCase()}">🔥 ${escapeHtml(sideNames(setup, run.side))} · ${run.run}–0 run</span>`
    : '';
  $('tv-feed').innerHTML = rallyFeedHtml(setup, state, oneMore);
  $('tv-foot-right').textContent = `Rally ${state.rallies.length + 1}`;

  if (oneMore) {
    const r = state.rallies[state.rallies.length - 1];
    const kind = liveRallyKind(r, state.servingSide, state.doubles);
    if (kind !== 'point') {
      playFaultAnimation($('tv-court'), replayLiveGame(setup, live.events.slice(0, -1)), state, { shake: 3 });
      setTimeout(() => flash(kind === 'sideout' ? 'Side out' : '2nd server', state.servingSide), 650);
    } else {
      animateCourtMoves($('tv-court'), replayLiveGame(setup, live.events.slice(0, -1)), state);
    }
  }
  shown = { requestId: live.requestId, events: live.events.length };
}

function renderFinal(live, state) {
  const { setup } = live;
  const w = state.winner;
  const l = w === 'A' ? 'B' : 'A';
  const summary = summarizeLiveGame(setup, state);
  const fin = $('tv-final');
  fin.classList.toggle('side-a', w === 'A');
  fin.classList.toggle('side-b', w === 'B');
  $('tv-final-names').textContent = `${sideNames(setup, w)} win ${state.scores[w]} to ${state.scores[l]}`;
  $('tv-final-score').textContent = `${state.scores[w]} – ${state.scores[l]}`;
  // The winners' circles (photos later) and the losers' line are built once
  // per game, so a later re-render (e.g. when it's saved) doesn't replay them.
  if (celebrated !== live.requestId) {
    celebrated = live.requestId;
    const winners = w === 'A' ? setup.sideA : setup.sideB;
    const losers = w === 'A' ? setup.sideB : setup.sideA;
    const team = setup.teams && setup.teams[w];
    $('tv-final-team').textContent = team && team.name ? team.name : '';
    $('tv-final-team').hidden = !(team && team.name);
    $('tv-final-avs').innerHTML = winners.map((n, i) => `<div class="tv-fav" style="--dl:${(2.9 + i * 0.35).toFixed(2)}s"><span class="tv-fav-ring">${escapeHtml(initials(n))}</span><b>${escapeHtml(firstName(n))}</b></div>`).join('');
    $('tv-final-over').innerHTML = `<span class="tv-over-avs" aria-hidden="true">${losers.map((n) => `<i>${escapeHtml(initials(n))}</i>`).join('')}</span><span>over ${escapeHtml(sideNames(setup, l))}</span>`;
    playNeonSign(fin);
  }

  let badge = '';
  if (typeof setup.oddsA === 'number') {
    const pW = Math.round((w === 'A' ? setup.oddsA : 1 - setup.oddsA) * 100);
    badge = pW < 50 ? `Upset! ${pW}% to win before the game` : `${pW}% favorite before the game`;
  }
  $('tv-final-badge').textContent = badge;
  $('tv-final-badge').hidden = !badge;

  const names = setup.sideA.concat(setup.sideB);
  const top = names.reduce((best, n) => (summary.players[n].servePoints > summary.players[best].servePoints ? n : best), names[0]);
  const tiles = [
    ['Game time', formatLiveClock(summary.durationSec)],
    ['Rallies', summary.rallyCount],
    ['Side outs', summary.sideOuts],
    ['Best run', `${Math.max(summary.longestRun.A, summary.longestRun.B)} pts`],
    ['Top server', `${firstName(top)} · ${summary.players[top].servePoints}`],
  ];
  $('tv-final-stats').innerHTML = tiles.map(([k, v]) => `<div class="tv-stat"><span>${escapeHtml(k)}</span><b>${escapeHtml(v)}</b></div>`).join('');
  $('tv-final-foot').textContent = live.saved
    ? (live.saved.bracketOnly ? 'Saved to the bracket ✓' : `Saved to the league as ${live.saved.gameId} ✓`)
    : `${sideNames(setup, l)} · ${state.scores[l]}   ·   Waiting for the scorer to save it to the league`;
  $('tv-foot-right').textContent = '';

  shown = { requestId: live.requestId, events: live.events.length };
}

// Winning animation: the "WINNERS" neon sign flickers on letter by letter in
// the winning team's color, then the winners' circles light up, then the
// score. Restarting the class replays it for each new game's final.
function playNeonSign(fin) {
  fin.classList.remove('play');
  void fin.offsetWidth;
  fin.classList.add('play');
}

// ---------- a bracket on standby ----------
// Between games the TV shows the bracket that's in progress (or one that
// finished in the last 3 hours, with its champion), refreshed every 30 s
// and right after each game.
const TV_BRACKET_REFRESH_MS = 30000;
const TV_BRACKET_RECENT_MS = 3 * 60 * 60 * 1000;
let tvBracket = null;
let tvBracketAt = 0;

async function refreshTvBracket() {
  if (typeof upNext !== 'function') return;
  tvBracketAt = Date.now();
  try {
    const list = ((await apiGet('getBrackets')) || {}).brackets || [];
    const recent = (x) => Date.now() - Date.parse(x.updatedAt) < TV_BRACKET_RECENT_MS;
    const pick = list.find((x) => x.status === 'active') || list.find((x) => x.status === 'done' && recent(x));
    tvBracket = pick ? await apiGet('getBracket', { id: pick.id }) : null;
  } catch (err) {
    tvBracket = null; // an older backend or offline: plain standby
  }
  if (screen === 'waiting') renderTvBracket();
}

function tvBracketMatchHtml(br, m) {
  const label = (e) => entrantLabel(e, firstName);
  const row = (side) => {
    const e = m[side] ? bracketEntrant(br, m[side]) : null;
    const cls = ['tv-bk-r'];
    if (m.winner === side) cls.push('win');
    else if (m.winner) cls.push('lose');
    if (!e) cls.push('tbd');
    const score = !m.games.length ? '' : m.bestOf > 1 ? seriesScore(m)[side] : m.games[m.games.length - 1][side];
    const dot = e && e.color ? `<i style="--c:${escapeHtml(e.color)}"></i>` : '<i></i>';
    return `<div class="${cls.join(' ')}">${dot}<span>${escapeHtml(e ? label(e) : (m.bye ? 'Bye' : 'TBD'))}</span><b>${score}</b></div>`;
  };
  return `<div class="tv-bk-m${matchReady(m) ? ' ready' : ''}">${row('a')}${row('b')}</div>`;
}

function renderTvBracket() {
  const host = $('tv-bk');
  const br = tvBracket && tvBracket.bracket;
  $('tv-waiting').classList.toggle('with-bracket', Boolean(br));
  host.hidden = !br;
  if (!br) return;
  const label = (e) => entrantLabel(e, firstName);
  const champ = champion(br);
  const next = upNext(br);
  const line = champ
    ? `Champion: ${label(champ)}`
    : next.length ? `Up next: ${label(bracketEntrant(br, next[0].a))} vs ${label(bracketEntrant(br, next[0].b))}` : '';
  let body;
  if (br.format === 'roundrobin') {
    const table = roundRobinStandings(br);
    body = '<div class="tv-bk-rr"><table class="tv-bk-table"><thead><tr><th>#</th><th>Team</th><th>W-L</th><th>+/−</th></tr></thead><tbody>'
      + table.map((r, i) => { const e = bracketEntrant(br, r.id); return `<tr><td>${i + 1}</td><td><i style="--c:${escapeHtml(e.color || 'transparent')}"></i>${escapeHtml(label(e))}</td><td>${r.wins}-${r.losses}</td><td>${r.diff > 0 ? '+' : r.diff < 0 ? '−' : ''}${Math.abs(r.diff)}</td></tr>`; }).join('')
      + '</tbody></table>'
      + `<div class="tv-bk-col"><span>${next.length ? 'Up next' : 'All matches played'}</span><div class="tv-bk-list">${next.slice(0, 6).map((m) => tvBracketMatchHtml(br, m)).join('')}</div></div></div>`;
  } else {
    const rounds = Math.max(...br.matches.map((m) => m.round));
    const rows = br.matches.filter((m) => m.round === 1).length;
    let cols = '';
    for (let r = 1; r <= rounds; r += 1) {
      cols += `<div class="tv-bk-col"><span>${escapeHtml(bracketRoundName(br, r))}</span><div class="tv-bk-col-matches">${br.matches.filter((m) => m.round === r).map((m) => tvBracketMatchHtml(br, m)).join('')}</div></div>`;
    }
    body = `<div class="tv-bk-tree" style="--rows:${rows}">${cols}</div>`;
  }
  host.innerHTML = `<div class="tv-bk-head"><b>${escapeHtml(br.name)}</b><span>${escapeHtml(line)}</span></div>${body}`;
}

setInterval(() => {
  if (screen === 'waiting' && document.visibilityState === 'visible') refreshTvBracket();
}, TV_BRACKET_REFRESH_MS);
refreshTvBracket();

function renderWaiting(live, state) {
  $('tv-waiting-title').textContent = lastError && !lastOkAt ? 'Can’t reach the league yet' : 'No game on right now';
  let sub = 'This screen switches on by itself when the next game starts.';
  if (lastError && !lastOkAt) sub = lastError + ' This screen keeps trying on its own.';
  else if (live && state && state.over) {
    const w = state.winner, l = w === 'A' ? 'B' : 'A';
    sub = `Last game: ${sideNames(live.setup, w)} beat ${sideNames(live.setup, l)} ${state.scores[w]}–${state.scores[l]}. ` + sub;
  }
  $('tv-waiting-sub').textContent = sub;
  $('tv-foot-right').textContent = '';
  shown = null;
  renderTvBracket();
  if (Date.now() - tvBracketAt > 5000) refreshTvBracket(); // pick up the result just saved
}

function updateClock() {
  const live = snapshot && snapshot.live;
  if (!live || screen === 'waiting') { $('tv-clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); return; }
  const state = screen === 'final' ? replayLiveGame(live.setup, live.events) : null;
  const sec = state ? state.elapsedSec : (Date.now() - Number(live.setup.startedAt || Date.now())) / 1000;
  $('tv-clock').textContent = '⏱ ' + formatLiveClock(sec);
}

function agoText(ms) {
  const s = Math.round(ms / 1000);
  if (s < 2) return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)} min ago`;
}

function renderSync() {
  const el = $('tv-sync');
  const rt = window.liveViewStats.roundTrips;
  const recent = rt.slice(-10).sort((a, b) => a - b);
  const median = recent.length ? recent[Math.floor(recent.length / 2)] : 0;
  if (failures && lastOkAt) {
    el.className = 'tv-sync error';
    $('tv-sync-text').textContent = `Reconnecting… last update ${agoText(Date.now() - lastOkAt)}`;
  } else if (failures) {
    el.className = 'tv-sync error';
    $('tv-sync-text').textContent = 'Can’t reach the league data yet';
  } else if (lastOkAt) {
    el.className = 'tv-sync ok';
    const change = screen === 'live' && lastChangeAt ? ` · last update ${agoText(Date.now() - lastChangeAt)}` : '';
    const mode = longPollWorks && snapshot && snapshot.version ? 'Live link' : `${(median / 1000).toFixed(1)}s refresh`;
    $('tv-sync-text').textContent = `Connected · ${mode}${change}`;
  }
}

// ---------- game-start transition (TV) ----------
//
// Plays when the TV goes from standby (or a finished game) to a new game, not
// when someone opens the link mid-game. 1.2s total, drawn over the already
// rendered scoreboard:
//   0-250ms    paddle sweeps in from the bottom right and strikes the ball
//   250-450ms  paddle follows through and recoils
//   250-800ms  ball flies at the camera (scale 1 -> 50) with a ghost trail
//   700-950ms  neon covers the screen
//   950-1200ms neon fades away to reveal the live game
function playStartTransition() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.tv-intro').forEach((el) => el.remove());
  // Keep the standby screen up until the neon covers everything, then swap.
  tv.classList.add('intro-hold');
  setTimeout(() => tv.classList.remove('intro-hold'), 1200 * 0.72);
  const W = window.innerWidth, H = window.innerHeight;
  const layer = document.createElement('div');
  layer.className = 'tv-intro';
  const ballHtml = pickleballSvg();
  layer.innerHTML = '<div class="tv-intro-paddle">' + paddleSvg() + '</div>'
    + [3, 2, 1].map((n) => `<div class="tv-intro-ball ghost g${n}">${ballHtml}</div>`).join('')
    + `<div class="tv-intro-ball">${ballHtml}</div>`
    + '<div class="tv-intro-flood"></div>';
  document.body.appendChild(layer);

  const T = 1200;
  const b = Math.round(Math.min(W, H) * 0.09);
  const hitX = W * 0.58, hitY = H * 0.52; // where paddle meets ball
  const pH = Math.round(H * 0.68), pW = Math.round(pH * 135 / 300);
  const paddle = layer.querySelector('.tv-intro-paddle');
  Object.assign(paddle.style, { width: pW + 'px', height: pH + 'px', left: (hitX - pW * 0.5) + 'px', top: (hitY - pH * (90 / 300)) + 'px' });
  // Pivot at the grip, like a wrist swing.
  paddle.style.transformOrigin = `50% ${(280 / 300) * 100}%`;
  paddle.animate([
    { offset: 0, transform: `translate(${W * 0.45}px, ${H * 0.7}px) rotate(-55deg)`, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
    { offset: 0.21, transform: 'translate(0, 0) rotate(6deg)', easing: 'cubic-bezier(0.3, 0, 0.3, 1)' }, // contact, slight overshoot
    { offset: 0.3, transform: `translate(${-W * 0.02}px, ${-H * 0.01}px) rotate(14deg)`, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' }, // follow-through
    { offset: 0.38, transform: 'translate(0, 0) rotate(-3deg)', easing: 'ease-out' }, // recoil
    { offset: 0.6, transform: `translate(${W * 0.2}px, ${H * 0.5}px) rotate(20deg)`, opacity: 1, easing: 'ease-in' },
    { offset: 0.75, transform: `translate(${W * 0.35}px, ${H * 0.8}px) rotate(30deg)`, opacity: 0 },
    { offset: 1, opacity: 0 },
  ], { duration: T, fill: 'forwards' });

  // Ball: waits at the contact point, then flies at the camera toward the center.
  const ballFrames = [
    { offset: 0, transform: `translate(${hitX - b / 2}px, ${hitY - b / 2}px) scale(1) rotate(0deg)`, opacity: 0 },
    { offset: 0.08, opacity: 1 },
    { offset: 0.21, transform: `translate(${hitX - b / 2}px, ${hitY - b / 2}px) scale(1) rotate(0deg)`, easing: 'cubic-bezier(0.55, 0, 1, 0.45)' },
    { offset: 0.67, transform: `translate(${W / 2 - b / 2}px, ${H / 2 - b / 2}px) scale(50) rotate(320deg)`, opacity: 1 },
    { offset: 0.8, transform: `translate(${W / 2 - b / 2}px, ${H / 2 - b / 2}px) scale(50) rotate(340deg)`, opacity: 0 },
    { offset: 1, opacity: 0 },
  ];
  layer.querySelectorAll('.tv-intro-ball').forEach((el) => {
    el.style.width = el.style.height = b + 'px';
    const ghost = el.classList.contains('ghost') ? Number(el.className.match(/g(\d)/)[1]) : 0;
    const k = [1, 0.45, 0.25, 0.12][ghost]; // ghosts trail behind, fainter, as a motion blur
    el.animate(ballFrames.map((fr) => (fr.opacity == null ? fr : { ...fr, opacity: fr.opacity * k })), { duration: T, delay: ghost * 28, fill: 'both' });
  });

  layer.querySelector('.tv-intro-flood').animate([
    { offset: 0, opacity: 0 }, { offset: 0.58, opacity: 0 },
    { offset: 0.7, opacity: 1 }, { offset: 0.79, opacity: 1, easing: 'ease-in-out' },
    { offset: 1, opacity: 0 },
  ], { duration: T, fill: 'forwards' });

  setTimeout(() => layer.remove(), T + 80);
}

// ---------- TV niceties ----------

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (err) { wakeLock = null; }
}

const canFullscreen = Boolean(document.documentElement.requestFullscreen);
$('tv-fullscreen').style.display = canFullscreen ? '' : 'none';
$('tv-fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
});

// Hide the cursor and buttons when nobody's touching the TV.
let idleTimer = null;
function wake() {
  tv.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => tv.classList.add('idle'), 3000);
}
['mousemove', 'touchstart', 'keydown'].forEach((evt) => document.addEventListener(evt, wake, { passive: true }));
wake();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { requestWakeLock(); poll(); }
  else { clearTimeout(pollTimer); pollTimer = null; }
});

document.querySelector('.tv-ball').innerHTML = pickleballSvg();

// QR codes point at this same page (with ?api= so a fresh phone lands here).
const qr = qrSvg(liveViewUrl());
$('tv-qr-wait').innerHTML = qr;
$('tv-qr-live').innerHTML = qr;
if (!qr) document.querySelectorAll('.tv-qr-card, .tv-qr-mini').forEach((el) => { el.style.display = 'none'; });

setInterval(() => { updateClock(); renderSync(); }, 1000);
updateClock();
requestWakeLock();
if (typeof APPS_SCRIPT_URL !== 'undefined' && APPS_SCRIPT_URL) poll();
