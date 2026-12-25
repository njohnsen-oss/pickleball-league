// Live Game page: rally-by-rally scoring on a phone.
//
// The in-progress game lives in localStorage (LIVE_STORAGE_KEY, one per
// server and league, so it never follows the phone to another one), not the
// Sheet, so a phone that locks or reloads mid-game resumes exactly where it
// was and per-rally taps never wait on Apps Script. Nothing is sent until the
// game ends; Save makes one logGame call with an extra `rallies` array. The
// game's requestId is fixed when it starts, so a retried save hits logGame's
// CacheService guard instead of saving twice.
//
// All scoring rules live in js/live-score.js and the shared drawing helpers in
// js/live-render.js. This file stores the event list, replays it, draws the
// result, and broadcasts it to the TV view (live-view.html).
//
// Watch scoring (Phase 7): a watch can add Point / Fault / Undo, save the game
// or start a rematch on the backend (liveTap / liveSave / liveRematch), so the
// backend's live record is the shared truth. This phone follows it (followLive)
// and sends its own taps with the version it last saw; if the record moved on,
// pushLive answers conflict and the phone replays its unsent taps on top of
// the backend's list (adoptServerLive). Nothing is ever overwritten silently.

// ?try=1: the effects try-out (js/try-effects.js). A made-up game that lives
// only on this screen: never stored, sent to the TV or saved to the league.
const LIVE_TRY = new URLSearchParams(window.location.search).get('try') === '1';

const LIVE_STORAGE_KEY = leagueStorageName('pickleballLiveGame');
const OLD_LIVE_STORAGE_KEY = 'pickleballLiveGame'; // before Phase 26: one for every league (takeInOldGame)
const TAP_GUARD_MS = 350; // taps closer together than this are a double-tap

let roster = [];
let draft = { format: 'Doubles', slots: { a1: '', a2: '', b1: '', b2: '' }, firstServingSide: 'A', target: LIVE_DEFAULT_TARGET,
  // Team colors (js/team-colors.js); each phone remembers the last pair used.
  colors: typeof loadLastTeamColors === 'function' ? loadLastTeamColors() : { A: '#C8FF2E', B: '#2EE6FF' } };
let game = null; // { setup, events, requestId, saved: null | { gameId, deltaA, deltaB }, syncVersion, pendingOps }
let lastTapAt = 0;
// After Start, Point/Fault wait for the TV's 1.2s start animation: the TV gets
// the new game about one round trip after the broadcast lands, so the hold
// ends START_HOLD_AFTER_PUSH_MS after that push succeeds (or START_HOLD_MS if
// nothing is broadcasting), never longer than START_HOLD_MAX_MS.
const START_HOLD_MS = 1300;
const START_HOLD_AFTER_PUSH_MS = 1500;
const START_HOLD_MAX_MS = 4500;
let startHold = null; // { until, startedAt, waitingForPush }
let clockTimer = null;
let wakeLock = null;

const $ = (id) => document.getElementById(id);

function newRequestId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return 'live-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

function playerRating(name) {
  const p = roster.find((x) => x.Name === name);
  return p ? Number(p.Elo) || 1000 : 1000;
}

// Same base-10/400 curve as predictedWinProbability in Code.gs and matchup.js.
function oddsForA(sideA, sideB) {
  const avg = (names) => names.reduce((sum, n) => sum + playerRating(n), 0) / names.length;
  return 1 / (1 + Math.pow(10, (avg(sideB) - avg(sideA)) / 400));
}

// ---------- storage ----------

function storeGame() {
  if (LIVE_TRY) return;
  try {
    if (game) localStorage.setItem(LIVE_STORAGE_KEY, JSON.stringify(game));
    else localStorage.removeItem(LIVE_STORAGE_KEY);
  } catch (err) {
    // Storage unavailable (private mode): the game still works, it just
    // won't survive a reload.
  }
}

function loadStoredGame(key) {
  if (LIVE_TRY) return null;
  try {
    const raw = localStorage.getItem(key || LIVE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && parsed.setup && Array.isArray(parsed.events)) return parsed;
  } catch (err) { /* ignore a corrupt entry */ }
  return null;
}

// A game left open from before Phase 26 doesn't say which league it's from,
// and must not turn up on another league's TV. It comes back only where all
// its players are (nobody else could save it), and if this phone has been in
// another league or on another server too, only once the scorer says it's from
// here. Until then it stays where it is, unsent, for its own league.
// players: this league's list, fromCache as this phone last saw it, or null
// when there's no connection to ask.
function takeInOldGame(players, fromCache) {
  const old = game ? null : loadStoredGame(OLD_LIVE_STORAGE_KEY);
  if (!old || (old.notFrom || []).indexOf(LIVE_STORAGE_KEY) !== -1) return;
  const onlyHere = onlyLeagueOnThisPhone();
  if (fromCache && !onlyHere) return; // could be the other server's list: wait for the fresh one
  const names = old.setup.sideA.concat(old.setup.sideB);
  if (players && !names.every((n) => players.some((p) => p.Name === n))) return;
  if (onlyHere) bringBackOldGame(old);
  else if (old.saved && !old.saved.bracketError) forgetOldGame(); // it's in its league already
  else askAboutOldGame(old);
}

function forgetOldGame() {
  try { localStorage.removeItem(OLD_LIVE_STORAGE_KEY); } catch (err) { /* private mode */ }
}

function bringBackOldGame(old) {
  delete old.notFrom;
  game = old;
  storeGame();
  forgetOldGame();
  if (livePrefill) {
    colorSheetQueue = [];
    if (colorSheetSide) closeColorSheet(false);
    toastFinishFirst();
  }
  render();
  broadcastGame();
  scheduleFollow(300);
}

let askingAboutOldGame = false;
async function askAboutOldGame(old) {
  if (askingAboutOldGame) return;
  askingAboutOldGame = true;
  let league = 'this league';
  try { league = (await apiGet('getLeagueName')).name || league; } catch (err) { /* offline: ask without the name */ }
  if (!game) {
    const { scores } = replayLiveGame(old.setup, old.events);
    const when = new Date(Number(old.setup.startedAt) || Date.now()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const server = APPS_SCRIPT_URL === DEFAULT_API_URL ? 'the live league' : IS_DEMO ? 'the practice copy' : 'not the live league';
    const here = window.confirm(`This phone has a game that isn’t saved yet: ${sideNames(old.setup, 'A')} vs ${sideNames(old.setup, 'B')}, ${scores.A}–${scores.B}, started ${when}.\n\n`
      + `Was it started in ${league} (${server})?\n\nOK brings it back here. Cancel leaves it for the league it came from.`);
    if (here) bringBackOldGame(old);
    else {
      old.notFrom = (old.notFrom || []).concat(LIVE_STORAGE_KEY);
      try { localStorage.setItem(OLD_LIVE_STORAGE_KEY, JSON.stringify(old)); } catch (err) { /* private mode: asks again next time */ }
    }
  }
  askingAboutOldGame = false;
}

// ---------- setup screen ----------

function slotIds() {
  return draft.format === 'Doubles' ? ['a1', 'a2', 'b1', 'b2'] : ['a1', 'b1'];
}

function lineupFull() {
  return slotIds().every((id) => draft.slots[id]);
}

function draftSides() {
  const d = draft.format === 'Doubles';
  return {
    sideA: d ? [draft.slots.a1, draft.slots.a2] : [draft.slots.a1],
    sideB: d ? [draft.slots.b1, draft.slots.b2] : [draft.slots.b1],
  };
}

function slotHtml(id, courtLabel) {
  const name = draft.slots[id];
  const court = courtLabel ? `<span class="live-slot-court">${courtLabel}</span>` : '';
  if (!name) return `<span class="slot-name empty"><span class="live-slot-text"><span class="live-slot-empty">Tap a player</span>${court}</span></span>`;
  return `<button type="button" class="slot-name filled" data-clear-slot="${id}" aria-label="Remove ${escapeHtml(name)}">`
    + `<span class="live-avatar">${escapeHtml(initials(name))}</span>`
    + `<span class="live-slot-text"><span class="live-slot-name">${escapeHtml(firstName(name))}</span>${court}</span>`
    + '<span class="slot-remove" aria-hidden="true">×</span></button>';
}

function renderSetup() {
  const doubles = draft.format === 'Doubles';
  if (!doubles) { draft.slots.a2 = ''; draft.slots.b2 = ''; }

  document.querySelectorAll('#live-format button').forEach((b) => b.classList.toggle('active', b.dataset.format === draft.format));
  document.querySelectorAll('#live-target button').forEach((b) => b.classList.toggle('active', Number(b.dataset.target) === draft.target));

  $('live-slots-a').innerHTML = doubles ? slotHtml('a1', 'Right') + slotHtml('a2', 'Left') : slotHtml('a1');
  $('live-slots-b').innerHTML = doubles ? slotHtml('b1', 'Right') + slotHtml('b2', 'Left') : slotHtml('b1');
  document.querySelectorAll('.live-swap-court').forEach((btn) => {
    const side = btn.dataset.side;
    btn.style.display = doubles ? 'inline-flex' : 'none';
    btn.disabled = !(draft.slots[side + '1'] && draft.slots[side + '2']);
  });

  const full = lineupFull();
  $('live-player-grid').innerHTML = roster.map((p) => {
    const slotId = slotIds().find((id) => draft.slots[id] === p.Name);
    const disabled = !slotId && full;
    const cls = ['player-chip'];
    if (slotId) cls.push('picked', 'side-' + slotId[0]);
    if (disabled) cls.push('is-disabled');
    return `<button type="button" class="${cls.join(' ')}" data-player="${escapeHtml(p.Name)}" aria-pressed="${Boolean(slotId)}"${disabled ? ' disabled' : ''}>`
      + `<span class="live-avatar">${escapeHtml(initials(p.Name))}</span>`
      + `<span class="chip-name">${escapeHtml(p.Name)}</span>`
      + `<span class="chip-elo">${slotId ? slotId.toUpperCase() : Math.round(Number(p.Elo) || 0)}</span></button>`;
  }).join('');

  const remaining = slotIds().filter((id) => !draft.slots[id]).length;
  $('live-picker-hint').textContent = remaining === 0
    ? (doubles ? 'Lineup set. First pick on each side starts in the right court.' : 'Lineup set.')
    : `Tap ${remaining} more player${remaining === 1 ? '' : 's'}`;

  const { sideA, sideB } = draftSides();
  const label = (names) => (names.filter(Boolean).length ? teamLabel(names, '') : '—');
  document.querySelector('#live-first-server [data-side="A"]').innerHTML = `<span class="live-dot side-a"></span>${escapeHtml(label(sideA))}`;
  document.querySelector('#live-first-server [data-side="B"]').innerHTML = `<span class="live-dot side-b"></span>${escapeHtml(label(sideB))}`;
  document.querySelectorAll('#live-first-server button').forEach((b) => b.classList.toggle('active', b.dataset.side === draft.firstServingSide));

  const oddsEl = $('live-odds');
  if (full && roster.length) {
    const pA = Math.round(oddsForA(sideA, sideB) * 100);
    oddsEl.innerHTML = `<span class="live-odds-title">Pregame odds</span><div class="live-odds-bar"><i class="side-a" style="width:${pA}%"></i><i class="side-b" style="width:${100 - pA}%"></i></div>`
      + `<div class="live-odds-labels"><b class="side-a">${escapeHtml(label(sideA))} · ${pA}%</b><b class="side-b">${100 - pA}% · ${escapeHtml(label(sideB))}</b></div>`;
    oddsEl.style.display = 'block';
  } else {
    oddsEl.style.display = 'none';
  }

  $('live-start').disabled = !full;
  renderBracketBanner();
  renderTeamPicks();
  renderColorChips();
}

// ---------- team colors ----------

function teamLabel(names, side) {
  const team = names.length === 2 ? setTeamOf(names[0], names[1]) : null;
  if (team && team.Name) return team.Name;
  return names.filter(Boolean).map(firstName).join(' & ') || `Side ${side}`;
}

// ---------- set teams (Teams page) ----------
// A doubles side that is a set team starts in the team's own color (the
// color sheet still comes up to confirm) and goes by the team's name.

let setTeams = [];
let setTeamApplied = { A: '', B: '' }; // team id whose color was last put on each side

function setTeamOf(a, b) {
  return typeof findSetTeam === 'function' ? findSetTeam(setTeams, a, b) : null;
}

function setTeamForSide(side) {
  if (draft.format !== 'Doubles' || !sideFull(side)) return null;
  const k = side.toLowerCase();
  return setTeamOf(draft.slots[k + '1'], draft.slots[k + '2']);
}

// Only when a side has just become a set team: a color picked by hand
// afterwards stays put.
function applySetTeamColors() {
  if (typeof TEAM_COLOR_PRESETS === 'undefined') return;
  ['A', 'B'].forEach((side) => {
    const team = setTeamForSide(side);
    const id = team ? team.TeamId : '';
    if (id === setTeamApplied[side]) return;
    setTeamApplied[side] = id;
    if (!team || !team.Color) return;
    const otherSide = side === 'A' ? 'B' : 'A';
    if (checkTeamColor(team.Color, sideFull(otherSide) ? draft.colors[otherSide] : null).ok) pickTeamColor(side, team.Color, true);
  });
}

/* Set teams as one-tap picks above the player grid: a tap puts both
   players on a side (switching to Doubles if needed), a second tap takes
   them off. */
function teamSideNow(team) {
  if (draft.format !== 'Doubles') return '';
  const key = teamKey(team.Player1, team.Player2);
  return ['A', 'B'].find((side) => {
    const k = side.toLowerCase();
    return draft.slots[k + '1'] && draft.slots[k + '2'] && teamKey(draft.slots[k + '1'], draft.slots[k + '2']) === key;
  }) || '';
}

// The side a team would go on: one that holds only (some of) its players,
// else the first empty side. '' when there's no room.
function teamTargetSide(team) {
  const mine = new Set([team.Player1, team.Player2]);
  const sideOf = (side) => {
    const k = side.toLowerCase();
    return [draft.slots[k + '1'], draft.format === 'Doubles' ? draft.slots[k + '2'] : ''].filter(Boolean);
  };
  const usable = (side) => {
    const other = side === 'A' ? 'B' : 'A';
    return sideOf(side).every((n) => mine.has(n)) && !sideOf(other).some((n) => mine.has(n));
  };
  const partial = ['A', 'B'].find((side) => sideOf(side).length && usable(side));
  if (partial) return partial;
  return ['A', 'B'].find((side) => !sideOf(side).length && usable(side)) || '';
}

function rosterTeams() {
  const names = new Set(roster.map((p) => p.Name));
  return setTeams.filter((t) => names.has(t.Player1) && names.has(t.Player2));
}

function renderTeamPicks() {
  const host = $('live-team-picks');
  if (!host) return;
  const teams = rosterTeams();
  host.hidden = !teams.length;
  if (!teams.length) return;
  $('live-team-pick-row').innerHTML = teams.map((t) => {
    const on = teamSideNow(t);
    const target = on || teamTargetSide(t);
    const cls = ['team-pick'];
    if (on) cls.push('picked', 'side-' + on.toLowerCase());
    const style = t.Color ? ` style="--tm:${escapeHtml(t.Color)};--tm-ink:${teamInkFor(t.Color)}"` : '';
    const label = teamLabel([t.Player1, t.Player2], '');
    return `<button type="button" class="${cls.join(' ')}" data-team="${escapeHtml(t.TeamId)}" aria-pressed="${Boolean(on)}"${!target ? ' disabled' : ''}${style}>`
      + `<span class="team-avs" aria-hidden="true"><span>${escapeHtml(initials(t.Player1))}</span><span>${escapeHtml(initials(t.Player2))}</span></span>`
      + `<span class="team-pick-name">${escapeHtml(label)}</span>${on ? `<span class="team-pick-side">${on}</span>` : ''}</button>`;
  }).join('');
}

function toggleTeam(teamId) {
  const team = setTeams.find((t) => t.TeamId === teamId);
  if (!team) return;
  const on = teamSideNow(team);
  if (on) {
    const k = on.toLowerCase();
    draft.slots[k + '1'] = '';
    draft.slots[k + '2'] = '';
    renderSetup();
    return;
  }
  if (draft.format !== 'Doubles') draft.format = 'Doubles';
  const wasFull = { A: sideFull('A'), B: sideFull('B') };
  const side = teamTargetSide(team);
  if (!side) return;
  const k = side.toLowerCase();
  // Whoever is already on that side keeps their court; the partner fills the other.
  const first = draft.slots[k + '2'] === team.Player1 || draft.slots[k + '1'] === team.Player2 ? team.Player2 : team.Player1;
  const second = first === team.Player1 ? team.Player2 : team.Player1;
  draft.slots[k + '1'] = first;
  draft.slots[k + '2'] = second;
  applySetTeamColors();
  renderSetup();
  if (!wasFull[side] && sideFull(side)) openColorSheet(side);
}

function loadSetTeams() {
  if (typeof findSetTeam !== 'function') return;
  apiGetCached('getTeams', null, (data) => {
    setTeams = (data && data.teams) || [];
    if (!game) { applySetTeamColors(); renderSetup(); }
  }).catch(() => { /* an older backend without teams: lineups just use names */ });
}

/* Each lineup card shows its team's color; tapping it opens the sheet. */
function renderColorChips() {
  if (typeof TEAM_COLOR_PRESETS === 'undefined') return;
  draft.colors = normalizeTeamColors(draft.colors);
  applyTeamColors(document.body, draft.colors);
  ['A', 'B'].forEach((side) => {
    const chip = $('live-color-chip-' + side.toLowerCase());
    if (chip) chip.innerHTML = `<span class="live-dot side-${side.toLowerCase()}"></span>${escapeHtml(teamColorName(draft.colors[side]))}<span class="live-color-chip-edit">Color ▾</span>`;
  });
  if (colorSheetSide) renderColorSheet();
}

let colorSheetSide = null;
let colorSheetCloseTimer = null;
let colorSheetBefore = null; // both colors as they were when the sheet opened
let colorSheetQueue = [];     // a lineup that arrives whole (Matchmaking) asks A, then B

function renderColorSheet() {
  const side = colorSheetSide;
  if (!side) return;
  const mine = draft.colors[side];
  // Only a team that's already picked can block a color; an unpicked team's
  // default just moves out of the way (see pickTeamColor).
  const otherSide = side === 'A' ? 'B' : 'A';
  const other = sideFull(otherSide) ? draft.colors[otherSide] : null;
  const { sideA, sideB } = draftSides();
  const label = teamLabel(side === 'A' ? sideA : sideB, side);
  $('live-color-title').textContent = `Pick a color for ${label}`;
  $('live-color-preview-one').innerHTML = `<span class="side-${side.toLowerCase()}">${escapeHtml(label)} · ${escapeHtml(teamColorName(mine))}</span>`;
  const isPreset = TEAM_COLOR_PRESETS.some((p) => p.hex === mine);
  const swatches = TEAM_COLOR_PRESETS.map((p) => {
    const blocked = p.hex !== mine && !checkTeamColor(p.hex, other).ok;
    const cls = ['live-swatch'];
    if (p.hex === mine) cls.push('selected');
    if (blocked) cls.push('blocked');
    return `<button type="button" class="${cls.join(' ')}" data-hex="${p.hex}" style="--sw:${p.hex};--sw-ink:${teamInkFor(p.hex)}"`
      + ` aria-pressed="${p.hex === mine}" aria-label="${p.name}${blocked ? ', too close to the other team' : ''}">${p.name}</button>`;
  }).join('');
  const custom = `<label class="live-swatch custom${isPreset ? '' : ' selected'}"${isPreset ? '' : ` style="--sw:${mine};--sw-ink:${teamInkFor(mine)}"`}>`
    + `<span>Custom</span><input type="color" value="${mine.toLowerCase()}" aria-label="Custom color"></label>`;
  $('live-color-swatches').innerHTML = swatches + custom;
}

function openColorSheet(side) {
  if (typeof TEAM_COLOR_PRESETS === 'undefined') return;
  clearTimeout(colorSheetCloseTimer);
  colorSheetSide = side;
  colorSheetBefore = { ...draft.colors };
  $('live-color-msg').hidden = true;
  renderColorSheet();
  $('live-color-sheet').hidden = false;
  requestAnimationFrame(() => $('live-color-sheet').classList.add('open'));
}

// save=true keeps the picked color; false (tap outside, Escape) restores both
// colors, including any the other team was slid off.
function closeColorSheet(save) {
  if (save) saveLastTeamColors(draft.colors);
  else if (colorSheetBefore) { draft.colors = colorSheetBefore; renderColorChips(); }
  colorSheetBefore = null;
  colorSheetSide = null;
  $('live-color-sheet').classList.remove('open');
  colorSheetCloseTimer = setTimeout(() => {
    $('live-color-sheet').hidden = true;
    if (colorSheetQueue.length && !game) openColorSheet(colorSheetQueue.shift());
  }, 220);
}

let colorMsgTimer = null;
function showColorMsg(text) {
  const el = $('live-color-msg');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(colorMsgTimer);
  colorMsgTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// rerender=false while a custom color is being dragged: rebuilding the
// swatches would close the phone's color picker mid-drag.
function pickTeamColor(side, hex, rerender) {
  const otherSide = side === 'A' ? 'B' : 'A';
  const otherPicked = sideFull(otherSide);
  const check = checkTeamColor(hex, otherPicked ? draft.colors[otherSide] : null);
  if (!check.ok) {
    showColorMsg(check.reason);
    if (rerender) renderColorSheet();
    return false;
  }
  $('live-color-msg').hidden = true;
  const next = { ...draft.colors, [side]: teamNormalizeHex(hex) };
  // The other team hasn't been picked yet: if its default now clashes, slide
  // it to the first preset that doesn't.
  if (!otherPicked && !checkTeamColor(next[otherSide], next[side]).ok) {
    const free = TEAM_COLOR_PRESETS.find((p) => checkTeamColor(p.hex, next[side]).ok);
    if (free) next[otherSide] = free.hex;
  }
  draft.colors = next;
  if (rerender) renderColorChips();
  else applyTeamColors(document.body, draft.colors);
  return true;
}

function sideFull(side) {
  return slotIds().filter((id) => id[0] === side.toLowerCase()).every((id) => draft.slots[id]);
}

function togglePlayer(name) {
  const wasFull = { A: sideFull('A'), B: sideFull('B') };
  const held = slotIds().find((id) => draft.slots[id] === name);
  if (held) draft.slots[held] = '';
  else {
    const empty = slotIds().find((id) => !draft.slots[id]);
    if (!empty) return;
    draft.slots[empty] = name;
  }
  applySetTeamColors();
  renderSetup();
  // The tap that completes a team brings up that team's color sheet.
  const justFilled = ['A', 'B'].find((side) => !wasFull[side] && sideFull(side));
  if (justFilled) openColorSheet(justFilled);
}

function sortByRecency(players, games) {
  const lastPlayedAt = {};
  games.forEach((g) => {
    [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].filter(Boolean).forEach((n) => {
      if (!(n in lastPlayedAt)) lastPlayedAt[n] = g.Date; // games arrive most-recent-first
    });
  });
  return [...players].sort((a, b) => {
    const aTime = a.Name in lastPlayedAt ? new Date(lastPlayedAt[a.Name]).getTime() : -Infinity;
    const bTime = b.Name in lastPlayedAt ? new Date(lastPlayedAt[b.Name]).getTime() : -Infinity;
    if (aTime !== bTime) return bTime - aTime;
    return a.Name.localeCompare(b.Name);
  });
}

async function loadRoster() {
  try {
    await apiGetCached('getLogGameData', null, ({ players, games }, fromCache) => {
      roster = sortByRecency(players.filter((p) => !p.Archived), games);
      const names = new Set(roster.map((p) => p.Name));
      Object.keys(draft.slots).forEach((id) => { if (draft.slots[id] && !names.has(draft.slots[id])) draft.slots[id] = ''; });
      takeInOldGame(players, fromCache);
      if (!game) renderSetup();
    });
  } catch (err) {
    takeInOldGame(null);
    showStatus('live-setup-status', 'error', 'Could not load players: ' + err.message);
  }
}

// ---------- bracket games (Brackets page) ----------
// A game opened from a bracket match carries { id, match } here; once the
// bracket loads it also knows the match's label and whether it counts toward
// ratings. On save the result goes to the bracket (and to the league unless
// the bracket has ratings off).

async function loadBracketLink() {
  const link = draft.bracket;
  if (!link) return;
  try {
    const data = await apiGet('getBracket', { id: link.id });
    if (draft.bracket !== link) return;
    const br = data.bracket;
    const m = bracketMatch(br, link.match);
    const name = `${br.name} · ${bracketRoundName(br, m.round)}`;
    const gameNo = m.games.length + 1;
    const teams = [m.a, m.b].map((id) => { const e = bracketEntrant(br, id); return e ? e.players.slice() : []; });
    draft.bracket = { id: link.id, match: link.match, counts: br.counts !== false, label: m.bestOf > 1 ? `${name} · Game ${gameNo}` : name, ready: matchReady(m), teams };
  } catch (err) {
    draft.bracket = { ...link, loading: false, error: err.message };
  }
  if (!game) renderSetup();
}

function renderBracketBanner() {
  const el = $('live-bk-banner');
  if (!el) return;
  const link = draft.bracket;
  el.hidden = !link;
  if (!link) return;
  let text;
  if (link.loading) text = 'Loading the bracket…';
  else if (link.error) text = `Couldn’t load the bracket: ${escapeHtml(link.error)}`;
  else if (!link.ready) text = `${escapeHtml(link.label)} · this match is already decided or still waiting, so this game won’t go to the bracket`;
  else if (lineupMatchesBracket(link) === false && sideFull('A') && sideFull('B')) text = `${escapeHtml(link.label)} · the lineup isn’t this match’s two teams, so this game won’t go to the bracket`;
  else text = `<b>${escapeHtml(link.label)}</b><span>${link.counts ? 'Counts toward ratings' : 'Ratings off: saves to the bracket only'}</span>`;
  el.innerHTML = `<span class="live-bk-text">${text}</span><button type="button" class="live-bk-off" id="live-bk-off" aria-label="Not a bracket game">×</button>`;
}

// The lineup on court must be the bracket match's two teams (either side).
function lineupMatchesBracket(link) {
  if (!link || !link.teams || draft.format !== 'Doubles') return false;
  const key = (ps) => ps.filter(Boolean).slice().sort().join('|');
  const { sideA, sideB } = draftSides();
  const want = link.teams.map(key).sort().join('/');
  return [key(sideA), key(sideB)].sort().join('/') === want;
}

function bracketForGame() {
  const link = draft.bracket;
  if (!link || link.loading || link.error || !link.ready || !lineupMatchesBracket(link)) return undefined;
  return { id: link.id, match: link.match, counts: link.counts, label: link.label };
}

// Rides inside the game (setup.teams) so the TV can show team names.
function setTeamsForGame(sideA, sideB) {
  if (draft.format !== 'Doubles') return undefined;
  const pick = (names) => { const t = setTeamOf(names[0], names[1]); return t ? { id: t.TeamId, name: t.Name || '' } : null; };
  const teams = { A: pick(sideA), B: pick(sideB) };
  return teams.A || teams.B ? teams : undefined;
}

function startGame() {
  if (!lineupFull()) return;
  const { sideA, sideB } = draftSides();
  if (new Set(sideA.concat(sideB)).size !== sideA.length + sideB.length) return;
  game = {
    setup: {
      format: draft.format,
      sideA,
      sideB,
      firstServingSide: draft.firstServingSide,
      target: draft.target,
      colors: typeof normalizeTeamColors === 'function' ? normalizeTeamColors(draft.colors) : undefined,
      teams: setTeamsForGame(sideA, sideB),
      bracket: bracketForGame(),
      from: draft.from || undefined,
      startedAt: Date.now(),
      oddsA: roster.length ? oddsForA(sideA, sideB) : null,
    },
    events: [],
    requestId: newRequestId(),
    saved: null,
    syncVersion: null, // the backend live version this phone last matched
    pendingOps: [], // taps/undos not yet accepted by the backend, oldest first
  };
  storeGame();
  broadcast.freshNext = true; // a new game replaces whatever the TV showed
  const now = Date.now();
  startHold = { startedAt: now, until: now + (broadcastEnabled() ? START_HOLD_MAX_MS : START_HOLD_MS), waitingForPush: broadcastEnabled() };
  render();
  broadcastGame();
  tickStartHold();
  playScorerStart();
}

// The TV's paddle hit, on the phone too, while Point and Fault say "Get ready"
// anyway. It's over before they can be tapped (START_HOLD_MS).
function playScorerStart() {
  fxPaddleStart({ stage: true });
}

function startHoldActive() {
  return Boolean(startHold && Date.now() < startHold.until && game && !game.events.length);
}

// Shows "Get ready" with a fill bar on Point/Fault while the TV animation plays.
function tickStartHold() {
  const active = startHoldActive();
  ['live-point', 'live-fault'].forEach((id) => $(id).classList.toggle('on-hold', active));
  const total = startHold ? startHold.until - startHold.startedAt : 1;
  const left = startHold ? Math.max(0, startHold.until - Date.now()) : 0;
  document.querySelectorAll('.live-hold-fill').forEach((el) => { el.style.width = (100 - (left / total) * 100).toFixed(1) + '%'; });
  if (active) requestAnimationFrame(tickStartHold);
  else { startHold = null; ['live-point', 'live-fault'].forEach((id) => $(id).classList.remove('on-hold')); }
}

// ---------- scoring screen ----------

function undo() {
  if (!game || game.saved || !game.events.length) return;
  game.events.pop();
  stopWaitingToSave(); // it isn't over any more
  queueOp({ op: 'undo' });
  storeGame();
  render();
  broadcastGame();
}

function showToast(text, side) {
  const el = $('live-toast');
  el.textContent = text;
  el.className = 'live-toast show ' + (side === 'A' ? 'side-a' : 'side-b');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { el.className = 'live-toast'; }, 1400);
}

function tap(result) {
  const now = Date.now();
  if (now - lastTapAt < TAP_GUARD_MS) return;
  if (startHoldActive()) return;
  lastTapAt = now;
  if (!game || game.saved) return;
  const before = replayLiveGame(game.setup, game.events);
  if (before.over) return;
  const id = newRequestId().slice(0, 12);
  game.events.push({ result, at: now, id });
  queueOp({ op: 'tap', result, at: now, id });
  storeGame();
  broadcastGame();
  try { if (navigator.vibrate) navigator.vibrate(result === 'Point' ? 12 : [8, 40, 8]); } catch (err) { /* no haptics */ }
  render();
  const after = replayLiveGame(game.setup, game.events);
  if (after.over) return;
  fxClear(); // anything still moving gives way to this tap
  const tile = (side) => $('live-team-' + side.toLowerCase());
  if (result === 'Fault') {
    playFaultAnimation($('live-court'), before, after, { shakeEl: document.querySelector('.live-court-wrap'), speed: 0.85, shake: 4, onImpact: () => fxFault([document.querySelector('.live-scoreboard'), document.querySelector('.live-court-wrap')], 6) });
    if (after.servingSide !== before.servingSide) {
      fxLater(() => fxServeSwitch(document.querySelector('.live-tiles'), tile(before.servingSide).querySelector('.live-tile-serving'), tile(after.servingSide).querySelector('.live-tile-serving')), 380);
    }
  } else {
    const won = before.servingSide;
    fxPointWon(tile(won), tile(won).querySelector('.live-tile-score'), `var(--team-${won.toLowerCase()})`);
    animateCourtMoves($('live-court'), before, after, { speed: 0.85 });
  }
  // The toast waits for the ball to reach the net, so it doesn't cover the fault animation.
  const toastDelay = result === 'Fault' ? 650 : 0;
  if (after.servingSide !== before.servingSide) setTimeout(() => showToast(`Side out · ${firstName(after.server)} serves`, after.servingSide), toastDelay);
  else if (after.server !== before.server) setTimeout(() => showToast(`2nd server · ${firstName(after.server)}`, after.servingSide), toastDelay);
}

let shownScores = null;

function renderScoring(state) {
  const { setup } = game;
  const s = state.servingSide;

  $('live-call').textContent = state.call.replace(/-/g, ' – ');
  $('live-call-caption').textContent = state.doubles
    ? `${firstName(state.server)} serving · ${state.serverNumber === 1 ? '1st' : '2nd'} server · ${state.serveCourt} court`
    : `${firstName(state.server)} serving · ${state.serveCourt} court`;
  const winBy2 = !state.gamePoint && Math.min(state.scores.A, state.scores.B) >= state.target - 1;
  const gpEl = $('live-game-point');
  gpEl.textContent = state.gamePoint ? 'Game point' : 'Win by 2';
  gpEl.classList.toggle('winby2', winBy2);
  gpEl.style.display = state.gamePoint || winBy2 ? 'inline-flex' : 'none';

  ['A', 'B'].forEach((side) => {
    const tile = $('live-team-' + side.toLowerCase());
    tile.classList.toggle('serving', side === s);
    tile.querySelector('.live-tile-names').textContent = sideNames(setup, side);
    const scoreEl = tile.querySelector('.live-tile-score');
    scoreEl.textContent = state.scores[side];
    if (shownScores && shownScores[side] !== state.scores[side]) {
      scoreEl.classList.remove('pop');
      void scoreEl.offsetWidth; // restart the animation
      scoreEl.classList.add('pop');
    }
  });
  shownScores = { ...state.scores };

  $('live-court').innerHTML = courtSvg(state);

  const next = liveNextOutcomes(setup, game.events);
  const pointBtn = $('live-point');
  pointBtn.classList.toggle('side-a', s === 'A');
  pointBtn.classList.toggle('side-b', s === 'B');
  $('live-point-label').textContent = sideNames(setup, s);
  $('live-point-sub').textContent = next.point.over ? 'Wins the game 🏆' : `Call → ${next.point.call.replace(/-/g, '–')}`;
  $('live-fault-label').textContent = next.fault.sideOut ? 'Side out' : '2nd server';
  $('live-fault-sub').textContent = `${firstName(next.fault.server)} serves next`;

  const last = state.rallies[state.rallies.length - 1];
  $('live-undo').disabled = !game.events.length;
  $('live-undo-sub').textContent = last ? `${last.result} · ${firstName(last.server)}` : 'Nothing yet';
  $('live-rally-count').textContent = `${state.rallies.length} rall${state.rallies.length === 1 ? 'y' : 'ies'}`;
  $('live-edit-lineup').style.display = game.events.length ? 'none' : 'inline-flex';
  updateClock();
}

function updateClock() {
  if (!game) return;
  const started = Number(game.setup.startedAt) || Date.now();
  $('live-clock').textContent = '⏱ ' + formatLiveClock((Date.now() - started) / 1000);
}

// ---------- final screen ----------

let celebratedGame = null;

function renderFinal(state) {
  const { setup } = game;
  const w = state.winner;
  const l = w === 'A' ? 'B' : 'A';
  const summary = summarizeLiveGame(setup, state);

  const hero = $('live-hero');
  hero.classList.toggle('side-a', w === 'A');
  hero.classList.toggle('side-b', w === 'B');
  $('live-final-title').textContent = `${sideNames(setup, w)} win`;
  $('live-final-score').textContent = `${state.scores[w]} – ${state.scores[l]}`;
  let badge = '';
  if (typeof setup.oddsA === 'number') {
    const pW = Math.round((w === 'A' ? setup.oddsA : 1 - setup.oddsA) * 100);
    badge = pW < 50 ? `Upset! Only ${pW}% to win before the game` : `${pW}% favorite before the game`;
  }
  $('live-final-badge').textContent = badge;
  $('live-final-badge').style.display = badge ? 'inline-flex' : 'none';

  const best = Math.max(summary.longestRun.A, summary.longestRun.B);
  const tiles = [
    ['Game time', formatLiveClock(summary.durationSec)],
    ['Rallies', summary.rallyCount],
    ['Side outs', summary.sideOuts],
    ['Best run', `${best} pts`],
  ];
  $('live-final-sub').innerHTML = tiles.map(([k, v]) => `<div class="live-stat"><span>${k}</span><b>${escapeHtml(v)}</b></div>`).join('');

  const names = setup.sideA.concat(setup.sideB);
  const maxPts = Math.max(1, ...names.map((n) => summary.players[n].servePoints));
  $('live-final-stats').innerHTML = names.map((name) => {
    const p = summary.players[name];
    const pct = Math.round((p.servePoints / maxPts) * 100);
    return `<div class="live-serve-row side-${p.side.toLowerCase()}${p.side === w ? ' won' : ''}">`
      + `<span class="live-avatar">${escapeHtml(initials(name))}</span>`
      + `<span class="live-serve-name">${escapeHtml(name)}</span>`
      + `<span class="live-serve-bar"><i style="width:${pct}%"></i></span>`
      + `<span class="live-serve-num"><b>${p.servePoints}</b> / ${p.serves}</span></div>`;
  }).join('');
  $('live-final-runs').textContent = `Serve points / serves · Longest run: ${sideNames(setup, 'A')} ${summary.longestRun.A}, ${sideNames(setup, 'B')} ${summary.longestRun.B}`;

  const saved = Boolean(game.saved);
  $('live-save').style.display = saved ? 'none' : 'block';
  $('live-final-undo').style.display = saved ? 'none' : 'inline-flex';
  $('live-after-save').style.display = saved ? 'grid' : 'none';
  $('live-back-mm').hidden = !(saved && setup.from === 'mm');
  $('live-back-bk').hidden = !(saved && setup.bracket);
  if (saved && setup.bracket) {
    $('live-back-bk-link').href = 'brackets.html?id=' + encodeURIComponent(setup.bracket.id);
    $('live-back-bk-link').textContent = game.saved.bracket && !game.saved.bracket.decided ? '← Back to the bracket (next game in this match)' : '← Back to the bracket';
  }
  if (saved) {
    const fmt = (d) => `<span class="${d >= 0 ? 'delta-pos' : 'delta-neg'}">${d >= 0 ? '+' : ''}${d}</span>`;
    const byWatch = game.saved.by === 'watch' ? ' from the watch' : '';
    const impact = typeof game.saved.deltaA === 'number' ? ` Immediate model impact: Side A ${fmt(game.saved.deltaA)}, Side B ${fmt(game.saved.deltaB)}.` : '';
    let msg = game.saved.bracketOnly
      ? 'Saved to the bracket. Ratings are off for this bracket, so the league doesn’t count it.'
      : `Saved as ${escapeHtml(game.saved.gameId)}${byWatch}.${impact}`;
    if (game.saved.first) msg += ` The league already had this game as ${escapeHtml(game.saved.first)}, from your first try. Correct the score in History.`;
    if (setup.bracket && game.saved.bracket && !game.saved.bracketOnly) msg += ' Bracket updated.';
    if (game.saved.bracketError) {
      showStatus('live-save-status', 'error', `${msg} But the bracket didn’t update: ${escapeHtml(game.saved.bracketError)} <button type="button" class="small" id="live-bk-retry">Try again</button>`, true);
    } else {
      showStatus('live-save-status', 'success', msg, true);
    }
  }
  if (celebratedGame !== game.requestId) {
    celebratedGame = game.requestId;
    const palette = typeof teamConfettiPalette === 'function' ? teamConfettiPalette(setup.colors, w) : null;
    requestAnimationFrame(() => fireConfetti($('live-confetti'), 90, palette));
  }
}

// Set when Save failed for lack of a connection: the game then saves by
// itself, but only with the passcode already on this phone. A phone on Wi-Fi
// with no internet behind it never hears that it's "back online", so it also
// tries every so often, when you come back to the page, and after a reload
// (Phase 31). The same receipt number goes along, so it can't count twice.
const NOT_SAVED_YET = 'Not saved yet: no connection. Your game is still here and saves by itself when you’re back online, or tap Save to try again.';
let saveAgainTimer = null;
let saveAgainTries = 0;

// The wait belongs to this game and to this many taps. Another game on this
// phone, or a tap or an Undo since Save (here or on a watch), needs its own Save.
function waitingToSave() {
  return Boolean(game && !game.saved && game.saveWaiting && game.saveWaiting === game.events.length);
}

function saveByItself() {
  clearTimeout(saveAgainTimer);
  if (!waitingToSave() || !storedCredential()) return;
  if (navigator.onLine === false || document.visibilityState === 'hidden') return; // the events below carry on
  saveGame(true);
}

function waitToSave() {
  game.saveWaiting = game.events.length;
  storeGame();
  showStatus('live-save-status', 'error', NOT_SAVED_YET);
  clearTimeout(saveAgainTimer);
  saveAgainTimer = setTimeout(saveByItself, Math.min(60000, 5000 * 2 ** saveAgainTries));
  saveAgainTries += 1;
}

function stopWaitingToSave() {
  clearTimeout(saveAgainTimer);
  if (game) delete game.saveWaiting;
}

window.addEventListener('online', saveByItself);

// byItself: a retry nobody tapped, so the message on screen stays put.
async function saveGame(byItself) {
  if (LIVE_TRY) return;
  if (!game) return;
  const state = replayLiveGame(game.setup, game.events);
  if (!state.over || game.saved) return;
  const btn = $('live-save');
  if (btn.disabled) return; // a save is on its way
  if (byItself !== true) saveAgainTries = 0;
  stopWaitingToSave();
  const passcode = await getOrPromptPasscode();
  if (!passcode) return;

  btn.disabled = true;
  if (byItself !== true) showStatus('live-save-status', '', 'Saving…');
  const bk = game.setup.bracket;
  const sent = { game, taps: game.events.length };
  const movedOn = () => game !== sent.game || game.events.length !== sent.taps; // Undo, while this was on its way
  try {
    if (bk && !bk.counts) {
      game.saved = { gameId: '', bracketOnly: true };
      await saveToBracket(passcode, state);
      return;
    }
    const result = await apiPost('logGame', {
      passcode,
      requestId: game.requestId,
      date: new Date(game.setup.startedAt).toISOString(),
      format: game.setup.format,
      sideAPlayers: game.setup.sideA,
      sideBPlayers: game.setup.sideB,
      scoreA: state.scores.A,
      scoreB: state.scores.B,
      rallies: state.rallies.map((r) => ({
        servingSide: r.servingSide,
        server: r.server,
        serverNumber: r.serverNumber,
        result: r.result,
        scoreA: r.scoreA,
        scoreB: r.scoreB,
        elapsedSec: r.elapsedSec,
      })),
    });
    if (movedOn()) return;
    game.saved = { gameId: result.game.GameId, deltaA: result.game.EloDeltaA, deltaB: result.game.EloDeltaB };
    // An earlier try got through after all, and the score was changed since
    // (Undo): the league has the first one. Say so, it can't be seen here.
    const kept = [Number(result.game.ScoreA), Number(result.game.ScoreB)];
    if (kept.every(Number.isFinite) && (kept[0] !== state.scores.A || kept[1] !== state.scores.B)) game.saved.first = kept.join('–');
    if (bk) await saveToBracket(passcode, state);
    else finishSave();
  } catch (err) {
    if (passcodeRefused(err.message)) clearStoredPasscode();
    if (movedOn()) return;
    if (game.saved && !game.saved.bracketOnly) finishSave(); // the league has it; only the bracket step failed
    else if (/Could not reach/.test(err.message)) {
      // No signal (Phase 18c): the game stays here and saves itself once the
      // phone is back online (same requestId, so it can't count twice).
      game.saved = null;
      waitToSave();
    } else { game.saved = null; showStatus('live-save-status', 'error', 'Not saved: ' + err.message + ' Your game is still here, so you can try again.'); }
  } finally {
    btn.disabled = false;
  }
}

function finishSave() {
  storeGame();
  broadcastGame();
  invalidateAllCache();
  releaseWakeLock();
  render();
}

// The bracket step: a failure here keeps the league save and offers a retry.
async function saveToBracket(passcode, state) {
  const bk = game.setup.bracket;
  try {
    const res = await recordBracketGame({ id: bk.id, matchId: bk.match, passcode, sideAPlayers: game.setup.sideA, scoreA: state.scores.A, scoreB: state.scores.B, gameId: game.saved.gameId, requestId: game.requestId });
    game.saved.bracket = { decided: Boolean(res.result && res.result.match && res.result.match.winner), done: res.bracket.status === 'done' };
    delete game.saved.bracketError;
  } catch (err) {
    if (game.saved.bracketOnly) throw err; // nothing saved anywhere yet
    game.saved.bracketError = err.message;
  }
  finishSave();
}

async function retryBracketSave() {
  if (!game || !game.saved || !game.setup.bracket) return;
  const passcode = await getOrPromptPasscode();
  if (!passcode) return;
  showStatus('live-save-status', '', 'Saving to the bracket…');
  await saveToBracket(passcode, replayLiveGame(game.setup, game.events));
}

function backToSetup(keepLineup, swapSides) {
  // A saved game stays up on the TV for its winner screen, then the TV goes
  // back to standby by itself; anything left unsaved (unfinished or a
  // finished game that's discarded) is cleared from the TV right away.
  const keepOnTv = Boolean(game && game.saved);
  const prevBracket = game && game.setup.bracket;
  const matchGoesOn = prevBracket && game.saved && game.saved.bracket && !game.saved.bracket.decided;
  draft.bracket = keepLineup && !swapSides && prevBracket && (matchGoesOn || !game.saved)
    ? { id: prevBracket.id, match: prevBracket.match, loading: true } : null;
  if (draft.bracket) setTimeout(loadBracketLink, 0);
  if (game && keepLineup) {
    const { setup } = game;
    const a = swapSides ? setup.sideB : setup.sideA;
    const b = swapSides ? setup.sideA : setup.sideB;
    draft.format = setup.format;
    draft.target = setup.target;
    draft.slots = { a1: a[0] || '', a2: a[1] || '', b1: b[0] || '', b2: b[1] || '' };
    // Colors stay with the people: a swapped rematch swaps them too.
    if (setup.colors) draft.colors = swapSides ? { A: setup.colors.B, B: setup.colors.A } : { ...setup.colors };
    const teamId = (names) => { const t = names.length === 2 ? setTeamOf(names[0], names[1]) : null; return t ? t.TeamId : ''; };
    setTeamApplied = { A: teamId(a), B: teamId(b) };
  } else if (!keepLineup) {
    draft.slots = { a1: '', a2: '', b1: '', b2: '' };
    draft.from = '';
  }
  game = null;
  storeGame();
  releaseWakeLock();
  render();
  loadRoster();
  if (!keepOnTv) broadcastGame();
}

// ---------- TV / spectator broadcast ----------
//
// Every change to the game (start, tap, undo, save, discard) sends the whole
// game to the backend's pushLive slot; live-view.html polls getLive and
// replays it with the same engine, so the TV shows exactly this screen.
// Sends are serialized: one request in flight, and taps made meanwhile are
// folded into the next send, so the TV never goes backwards and quick taps
// don't pile up requests. Scoring never waits on this: it's fire-and-forget,
// uses the stored admin passcode only (never a prompt mid-game), and failures
// just retry in the background.

const LIVE_BROADCAST_KEY = 'pickleballLiveBroadcast'; // 'off' turns it off on this phone
const broadcast = { inFlight: false, pending: false, freshNext: false, status: 'idle', okAt: 0, ms: 0, error: '', failures: 0, retryTimer: null };

function queueOp(op) {
  if (!game) return;
  if (!Array.isArray(game.pendingOps)) game.pendingOps = [];
  game.pendingOps.push(op);
}

// The backend's live record moved on (a watch tap, save or rematch). Take its
// event list and replay this phone's unsent taps on top. Returns what changed
// so the caller can say so: { changed, watchTaps, rematch, savedByWatch }.
function adoptServerLive(current) {
  const srv = current && current.live;
  const out = { changed: false, watchTaps: [], rematch: false, savedByWatch: false };
  if (!srv) {
    // Cleared somewhere else: keep this game; the next push puts it back.
    if (game) game.syncVersion = null;
    return out;
  }
  if (!game || srv.requestId !== game.requestId) {
    if (game && !game.saved && game.events.length) {
      // Another game went live while this one is still going: this phone keeps
      // its game and its next push takes the TV back (the old behavior).
      broadcast.freshNext = true;
      return out;
    }
    game = {
      setup: srv.setup,
      events: (srv.events || []).slice(),
      requestId: srv.requestId,
      saved: srv.saved ? { ...srv.saved, onTv: true } : null,
      syncVersion: current.version,
      pendingOps: [],
    };
    storeGame();
    return { ...out, changed: true, rematch: srv.setup && srv.setup.from === 'watch' };
  }
  const events = (srv.events || []).slice();
  const seen = new Set(events.map((e) => e.id).filter(Boolean));
  (game.pendingOps || []).forEach((op) => {
    if (op.op === 'undo') events.pop();
    else if (!op.id || !seen.has(op.id)) events.push({ result: op.result, at: op.at, id: op.id });
  });
  const known = new Set(game.events.map((e) => e.at + ':' + e.result));
  out.watchTaps = events.filter((e) => e.by === 'watch' && !known.has(e.at + ':' + e.result)).map((e) => e.result);
  out.changed = JSON.stringify(events) !== JSON.stringify(game.events) || Boolean(srv.saved) !== Boolean(game.saved);
  game.events = events;
  if (srv.saved && !game.saved) {
    game.saved = { ...srv.saved, onTv: true };
    out.savedByWatch = srv.saved.by === 'watch';
  }
  game.syncVersion = current.version;
  storeGame();
  return out;
}

function announceRemote(res) {
  if (!res.changed) return;
  render();
  if (res.rematch) showToast('⌚ Rematch started from the watch', null);
  else if (res.savedByWatch) showToast('⌚ Saved from the watch', null);
  else if (res.watchTaps.length) {
    const s = replayLiveGame(game.setup, game.events);
    showToast(`⌚ ${res.watchTaps[res.watchTaps.length - 1]} · ${s.call}`, s.servingSide);
  }
}

function broadcastEnabled() {
  if (LIVE_TRY) return false;
  try { return localStorage.getItem(LIVE_BROADCAST_KEY) !== 'off'; } catch (err) { return true; }
}

function liveSnapshot() {
  if (!game) return null;
  return {
    requestId: game.requestId,
    setup: game.setup,
    events: game.events,
    saved: game.saved ? { gameId: game.saved.gameId, bracketOnly: Boolean(game.saved.bracketOnly) } : null,
  };
}

// A resumed game: bring the TV up to date. Not with a saved game the TV
// already had: sending that again would put its winner screen back up
// (Phase 28).
function catchTvUp() {
  if (game && !(game.saved && game.saved.onTv)) broadcastGame();
}

function setBroadcastStatus(status) {
  broadcast.status = status;
  renderBroadcastStatus();
}

async function broadcastGame() {
  if (!broadcastEnabled()) { setBroadcastStatus('off'); return; }
  if (broadcast.inFlight) { broadcast.pending = true; return; }
  let passcode = '';
  passcode = storedCredential();
  if (!passcode) { setBroadcastStatus('locked'); return; }

  clearTimeout(broadcast.retryTimer);
  broadcast.inFlight = true;
  broadcast.pending = false;
  setBroadcastStatus('sending');
  const started = performance.now();
  const sentFor = game ? game.requestId : null;
  const sentOps = game && Array.isArray(game.pendingOps) ? game.pendingOps.length : 0;
  const body = { passcode, live: liveSnapshot() };
  if (!game || broadcast.freshNext) body.fresh = true;
  else if (game.syncVersion) body.baseVersion = game.syncVersion;
  broadcast.freshNext = false;
  try {
    const res = await apiPost('pushLive', body);
    if (res && res.conflict) {
      // The backend has newer taps (a watch): replay ours on top, then send again.
      const adopted = adoptServerLive(res.current);
      announceRemote(adopted);
      if (game && (game.pendingOps || []).length) broadcast.pending = true;
    } else if (game && game.requestId === sentFor && res && res.version) {
      game.syncVersion = res.version;
      if (Array.isArray(game.pendingOps)) game.pendingOps.splice(0, sentOps);
      if (game.saved && body.live && body.live.saved) game.saved.onTv = true;
      storeGame();
    }
    broadcast.ms = Math.round(performance.now() - started);
    broadcast.okAt = Date.now();
    broadcast.failures = 0;
    if (startHold && startHold.waitingForPush) {
      startHold.waitingForPush = false;
      startHold.until = Math.min(startHold.startedAt + START_HOLD_MAX_MS, Math.max(startHold.startedAt + START_HOLD_MS, broadcast.okAt + START_HOLD_AFTER_PUSH_MS));
    }
    broadcast.error = '';
    setBroadcastStatus('ok');
  } catch (err) {
    broadcast.failures += 1;
    broadcast.error = /Unknown action/i.test(err.message) ? 'The backend doesn’t have the live display yet (deploy the new Code.gs).' : err.message;
    setBroadcastStatus('error');
    // Retry the latest state with backoff, unless a newer change is already queued.
    if (!broadcast.pending && !passcodeRefused(err.message) && !/Unknown action/i.test(err.message)) {
      broadcast.retryTimer = setTimeout(broadcastGame, Math.min(30000, 2000 * 2 ** (broadcast.failures - 1)));
    }
  } finally {
    broadcast.inFlight = false;
    if (broadcast.pending) broadcastGame();
  }
}

// Follow the backend's live record while a game is on this phone, so watch
// taps, saves and rematches show up here within about a second. Long-polls
// getLive like the TV; pauses while hidden or while this phone is sending.
const follow = { running: false, timer: null, failures: 0 };

function scheduleFollow(delay) {
  clearTimeout(follow.timer);
  follow.timer = setTimeout(followLive, delay);
}

async function followLive() {
  let passcode = '';
  passcode = storedCredential();
  if (!game || !passcode || !broadcastEnabled() || document.visibilityState === 'hidden') { scheduleFollow(2000); return; }
  if (follow.running) return;
  follow.running = true;
  const since = game.syncVersion || '';
  let delay = 40;
  const started = Date.now();
  try {
    const data = await apiGet('getLive', since ? { since } : null);
    follow.failures = 0;
    // A backend that answers straight away (no long poll) gets a gentler pace.
    if (since && data && data.version === since && Date.now() - started < 1500) delay = 1500;
    const busy = broadcast.inFlight || broadcast.pending || (game && (game.pendingOps || []).length);
    if (game && data && data.version && data.version !== game.syncVersion && !busy) announceRemote(adoptServerLive(data));
    if (!since || (data && data.version === 'none')) delay = 1500;
  } catch (err) {
    follow.failures += 1;
    delay = Math.min(15000, 1000 * 2 ** Math.min(follow.failures, 4));
  } finally {
    follow.running = false;
    scheduleFollow(delay);
  }
}

function broadcastLabel() {
  switch (broadcast.status) {
    case 'ok': return { cls: 'ok', short: 'TV', text: `Live on the TV link · last update reached it in ${(broadcast.ms / 1000).toFixed(1)}s` };
    case 'sending': return { cls: 'sending', short: 'TV', text: 'Sending the latest score…' };
    case 'error': return { cls: 'error', short: 'TV', text: `Not reaching the TV link: ${broadcast.error} Scoring still works and it keeps retrying.` };
    case 'locked': return { cls: 'off', short: 'TV', text: 'Unlock Admin Mode on this phone to broadcast.' };
    case 'off': return { cls: 'off', short: 'TV', text: 'Broadcast is off for this phone.' };
    default: return { cls: 'idle', short: 'TV', text: 'The TV link follows the game as soon as you start it.' };
  }
}

function renderBroadcastStatus() {
  const label = broadcastLabel();
  // A refused TV link used to show only as a red dot. Say why where the scorer can see it.
  const alert = $('live-tv-alert');
  if (alert) {
    const refused = broadcast.status === 'error' && passcodeRefused(broadcast.error);
    alert.hidden = !refused;
    if (refused) {
      alert.textContent = /not configured/i.test(broadcast.error)
        ? 'TV link refused: this league has no admin passcode set yet. Scoring still works.'
        : 'TV link refused: the passcode on this phone doesn’t match this league. Scoring still works; lock and unlock again with the right one.';
    }
  }
  document.querySelectorAll('.live-sync-dot').forEach((dot) => { dot.className = 'live-sync-dot ' + label.cls; });
  const status = $('live-share-status');
  if (status) { status.textContent = label.text; status.className = 'live-share-status ' + label.cls; }
}

function openShareSheet() {
  const url = liveViewUrl();
  $('live-share-url').value = url;
  $('live-share-open').href = url;
  const qr = qrSvg(url);
  $('live-share-qr').innerHTML = qr;
  $('live-share-qr').style.display = qr ? 'block' : 'none';
  $('live-share-native').style.display = navigator.share ? 'inline-flex' : 'none';
  $('live-broadcast-toggle').checked = broadcastEnabled();
  $('live-share-copy').textContent = 'Copy';
  renderBroadcastStatus();
  $('live-share').hidden = false;
  requestAnimationFrame(() => $('live-share').classList.add('open'));
}

function closeShareSheet() {
  $('live-share').classList.remove('open');
  setTimeout(() => { $('live-share').hidden = true; }, 200);
}

async function copyShareLink() {
  const input = $('live-share-url');
  let copied = false;
  try { await navigator.clipboard.writeText(input.value); copied = true; } catch (err) {
    input.select();
    try { copied = document.execCommand('copy'); } catch (e) { copied = false; }
  }
  $('live-share-copy').textContent = copied ? 'Copied ✓' : 'Select & copy';
}

// ---------- shared ----------

function showStatus(id, kind, html, isHtml) {
  const el = $(id);
  el.className = 'status' + (kind ? ' ' + kind : '');
  if (isHtml) el.innerHTML = html; else el.textContent = html;
  el.style.display = html ? 'block' : 'none';
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (err) { wakeLock = null; /* best effort */ }
}

function releaseWakeLock() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

function render() {
  const state = game ? replayLiveGame(game.setup, game.events) : null;
  const screen = !game ? 'setup' : state.over ? 'final' : 'scoring';
  if (screen !== render.lastScreen) { render.lastScreen = screen; window.scrollTo(0, 0); }
  $('live-setup').style.display = screen === 'setup' ? 'block' : 'none';
  $('live-scoring').style.display = screen === 'scoring' ? 'block' : 'none';
  $('live-final').style.display = screen === 'final' ? 'block' : 'none';
  document.body.classList.toggle('live-in-progress', screen === 'scoring');
  if (typeof applyTeamColors === 'function') applyTeamColors(document.body, game ? game.setup.colors : draft.colors);

  clearInterval(clockTimer);
  clockTimer = null;
  if (screen !== 'scoring') shownScores = null; // no score 'pop' on a fresh or resumed game
  if (screen === 'setup') renderSetup();
  if (screen === 'scoring') {
    renderScoring(state);
    clockTimer = setInterval(updateClock, 1000);
    requestWakeLock();
  }
  if (screen === 'final') {
    showStatus('live-save-status', '', '');
    renderFinal(state);
  }
}

// ---------- wiring ----------

$('live-format').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-format]');
  if (!btn) return;
  draft.format = btn.dataset.format;
  renderSetup();
});

$('live-target').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-target]');
  if (!btn) return;
  draft.target = Number(btn.dataset.target);
  renderSetup();
});

$('live-first-server').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-side]');
  if (!btn) return;
  draft.firstServingSide = btn.dataset.side;
  renderSetup();
});

$('live-bk-banner').addEventListener('click', (e) => {
  if (e.target.closest('#live-bk-off')) { draft.bracket = null; renderSetup(); }
});
$('live-save-status').addEventListener('click', (e) => {
  if (e.target.closest('#live-bk-retry')) retryBracketSave();
});

$('live-team-pick-row').addEventListener('click', (e) => {
  const btn = e.target.closest('.team-pick');
  if (btn && !btn.disabled) toggleTeam(btn.dataset.team);
});

$('live-player-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.player-chip');
  if (btn && !btn.disabled) togglePlayer(btn.dataset.player);
});

$('live-team-slots').addEventListener('click', (e) => {
  const clear = e.target.closest('[data-clear-slot]');
  if (clear) { draft.slots[clear.dataset.clearSlot] = ''; renderSetup(); return; }
  const swap = e.target.closest('.live-swap-court');
  if (swap) {
    const side = swap.dataset.side;
    [draft.slots[side + '1'], draft.slots[side + '2']] = [draft.slots[side + '2'], draft.slots[side + '1']];
    renderSetup();
  }
});

$('live-team-slots').addEventListener('click', (e) => {
  const chip = e.target.closest('.live-color-chip');
  if (chip) openColorSheet(chip.dataset.side);
});
$('live-color-sheet').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) { closeColorSheet(false); return; }
  const btn = e.target.closest('button.live-swatch');
  if (btn && colorSheetSide) pickTeamColor(colorSheetSide, btn.dataset.hex, true);
});
$('live-color-sheet').addEventListener('input', (e) => {
  if (e.target.type === 'color' && colorSheetSide) pickTeamColor(colorSheetSide, e.target.value, false);
});
$('live-color-sheet').addEventListener('change', (e) => {
  if (e.target.type === 'color' && colorSheetSide) pickTeamColor(colorSheetSide, e.target.value, true);
});
$('live-color-done').addEventListener('click', () => closeColorSheet(true));

$('live-clear').addEventListener('click', () => { draft.slots = { a1: '', a2: '', b1: '', b2: '' }; renderSetup(); });
$('live-start').addEventListener('click', startGame);
$('live-point').addEventListener('click', () => tap('Point'));
$('live-fault').addEventListener('click', () => tap('Fault'));
$('live-undo').addEventListener('click', undo);
$('live-final-undo').addEventListener('click', undo);
$('live-save').addEventListener('click', () => saveGame());
$('live-edit-lineup').addEventListener('click', () => backToSetup(true, false));
$('live-discard').addEventListener('click', () => {
  if (window.confirm('Discard this game? The score so far will be lost.')) backToSetup(true, false);
});
$('live-rematch').addEventListener('click', () => backToSetup(true, false));
$('live-swap-rematch').addEventListener('click', () => backToSetup(true, true));
$('live-new-game').addEventListener('click', () => backToSetup(false, false));
$('unlock-live').addEventListener('click', unlockAdminMode);
$('live-tv').addEventListener('click', openShareSheet);
$('live-tv-setup').addEventListener('click', openShareSheet);
$('live-tv-final').addEventListener('click', openShareSheet);
$('live-share').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeShareSheet(); });
$('live-share-copy').addEventListener('click', copyShareLink);
$('live-share-native').addEventListener('click', () => {
  navigator.share({ title: 'Live pickleball', text: 'Follow the game live', url: $('live-share-url').value }).catch(() => {});
});
$('live-broadcast-toggle').addEventListener('change', (e) => {
  try { localStorage.setItem(LIVE_BROADCAST_KEY, e.target.checked ? 'on' : 'off'); } catch (err) { /* ignore */ }
  if (e.target.checked) broadcastGame(); else setBroadcastStatus('off');
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('live-share').hidden) closeShareSheet();
  if (!$('live-color-sheet').hidden) closeColorSheet(false);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !game) return;
  if (!game.saved && !replayLiveGame(game.setup, game.events).over) requestWakeLock();
  saveByItself();
  if (broadcast.status === 'error' || broadcast.status === 'idle') catchTvUp(); // after the phone slept
  scheduleFollow(0); // and pick up anything a watch did meanwhile
});

/* Matchmaking opens this page with the lineup in the link
   (?from=mm&format=Doubles&target=11&a=..&a2=..&b=..&b2=..). The link is
   cleared straight away so a reload doesn't re-apply it. */
function readLivePrefill() {
  const p = new URLSearchParams(window.location.search);
  const a = p.get('a');
  const b = p.get('b');
  if (!a || !b) return null;
  const format = p.get('format') === 'Singles' ? 'Singles' : 'Doubles';
  const pre = { format, a1: a, a2: p.get('a2') || '', b1: b, b2: p.get('b2') || '', target: Number(p.get('target')), from: p.get('from') || '' };
  if (pre.from === 'bracket' && p.get('bracket') && p.get('match')) pre.bracket = { id: p.get('bracket'), match: p.get('match') };
  history.replaceState(null, '', window.location.pathname);
  if (format === 'Doubles' && (!pre.a2 || !pre.b2)) return null;
  return pre;
}

function toastFinishFirst() {
  const next = livePrefill && livePrefill.from === 'bracket' ? 'bracket' : 'Matchmaking';
  setTimeout(() => showToast(`Finish or discard this game first, then start the ${next} game`, null), 400);
}

const livePrefill = readLivePrefill();
game = loadStoredGame();
// The last game is saved, so the next match takes its place, the way New game
// does (Phase 28). It used to stay up and ask to be finished first. The TV
// keeps the winner until the next game starts.
if (livePrefill && game && game.saved && !game.saved.bracketError) {
  game = null;
  storeGame();
}
if (livePrefill && !game) {
  draft.format = livePrefill.format;
  draft.slots = { a1: livePrefill.a1, a2: livePrefill.a2, b1: livePrefill.b1, b2: livePrefill.b2 };
  if ([11, 15, 21].includes(livePrefill.target)) draft.target = livePrefill.target;
  draft.from = livePrefill.from;
  draft.bracket = livePrefill.bracket ? { ...livePrefill.bracket, loading: true } : null;
}
render();
if (waitingToSave()) { // Save was tapped before the page was closed
  showStatus('live-save-status', 'error', NOT_SAVED_YET);
  saveAgainTimer = setTimeout(saveByItself, 1000);
}
loadSetTeams();
if (draft.bracket && !game) loadBracketLink();
if (livePrefill && !game) {
  // Both teams arrived filled: ask for Side A's color, then Side B's.
  colorSheetQueue = ['B'];
  openColorSheet('A');
} else if (livePrefill && game) {
  toastFinishFirst();
}
catchTvUp();
scheduleFollow(game ? 300 : 2000);
loadRoster();
if (LIVE_TRY) document.body.appendChild(Object.assign(document.createElement('script'), { src: 'js/try-effects.js' }));
