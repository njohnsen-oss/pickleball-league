let currentLeaderboard = [];
let currentGames = [];
let currentGamesLoaded = false;
let currentCalibration = null;

/* Which method the podium and cards rank by (js/rankings.js: League rating,
   DUPR est., Win %, +/−). The desktop table always shows every number.
   Remembered per browser. */
const RATING_VIEW_KEY = 'pickleballRatingView';
let ratingView = (() => {
  try {
    const v = localStorage.getItem(RATING_VIEW_KEY);
    return typeof RANKING_METHODS !== 'undefined' && RANKING_METHODS[v] ? v : 'league';
  } catch (e) { return 'league'; }
})();
let currentRanking = null; // rankingContext(...) once the games are in
let currentAnchor = null;  // the league's DUPR anchor ({ player, rating }) from getLeagueName

function splitRecordForPlayer(player, format) {
  if (currentGamesLoaded) {
    const normalizedFormat = format.toLowerCase();
    let wins = 0;
    let losses = 0;
    currentGames.forEach((game) => {
      if (String(game.Format || '').trim().toLowerCase() !== normalizedFormat) return;
      const onA = [game.SideA_Player1, game.SideA_Player2].includes(player.Name);
      const onB = [game.SideB_Player1, game.SideB_Player2].includes(player.Name);
      if (!onA && !onB) return;
      const winner = String(game.Winner || '').trim().toUpperCase();
      if (winner !== 'A' && winner !== 'B') return;
      if ((onA && winner === 'A') || (onB && winner === 'B')) wins += 1;
      else losses += 1;
    });
    return { wins, losses };
  }

  const prefix = format === 'Singles' ? 'Singles' : 'Doubles';
  const wins = Number(player[`${prefix}Wins`]);
  const losses = Number(player[`${prefix}Losses`]);
  if (Number.isFinite(wins) && Number.isFinite(losses)) return { wins, losses };

  const games = Number(player[`${prefix}Games`]);
  return games === 0 ? { wins: 0, losses: 0 } : null;
}

function splitRecordText(record) {
  return record ? `${record.wins}-${record.losses}` : '—';
}

function exportLeaderboardCsv() {
  const headers = ['Rank', 'Name', 'Rating', 'Confidence', 'Provisional', 'Wins', 'Losses', 'WinPct', 'Games', 'SinglesWins', 'SinglesLosses', 'DoublesWins', 'DoublesLosses', 'Streak'];
  const rows = currentLeaderboard.map((p) => {
    const singles = splitRecordForPlayer(p, 'Singles');
    const doubles = splitRecordForPlayer(p, 'Doubles');
    return [
      p.IsProvisional ? '' : displayRankFor(p),
      p.Name,
      Math.round(p.Elo),
      p.Confidence || 0,
      p.IsProvisional ? 'Yes' : 'No',
      p.Wins,
      p.Losses,
      Math.round((p.WinPct || 0) * 100),
      p.GamesPlayed || 0,
      singles ? singles.wins : '',
      singles ? singles.losses : '',
      doubles ? doubles.wins : '',
      doubles ? doubles.losses : '',
      p.Streak || 0,
    ];
  });
  downloadCsv('leaderboard.csv', rowsToCsv(headers, rows));
}

function displayRankFor(player) {
  let rank = 0;
  for (const p of currentLeaderboard) {
    if (p.IsProvisional) continue;
    rank += 1;
    if (p.Name === player.Name) return rank;
  }
  return '';
}

function streakBadgeHtml(streak) {
  if (streak >= 3) return `<span class="streak-badge win">🔥${streak}</span>`;
  if (streak <= -3) return `<span class="streak-badge loss">🥶${Math.abs(streak)}</span>`;
  return '';
}

function provisionalBadgeHtml(p) {
  return p.IsProvisional ? '<span class="provisional-badge">PROVISIONAL</span>' : '';
}

function confidencePct(p) {
  return Math.max(0, Math.min(100, Number(p.Confidence) || 0));
}

function confidenceCellHtml(p) {
  const value = confidencePct(p);
  return `<div class="confidence-cell" title="${value}% confidence">
    <span>${value}%</span>
    <span class="confidence-meter" aria-hidden="true"><span style="width:${value}%"></span></span>
  </div>`;
}

function recentForm(games, name, limit) {
  const results = [];
  for (const g of games) {
    const onA = [g.SideA_Player1, g.SideA_Player2].includes(name);
    const onB = [g.SideB_Player1, g.SideB_Player2].includes(name);
    if (!onA && !onB) continue;
    results.push((onA && g.Winner === 'A') || (onB && g.Winner === 'B'));
    if (results.length >= limit) break;
  }
  return results.reverse();
}

function formDotsHtml(games, name, extraClass = '') {
  if (!games.length) return '';
  const form = recentForm(games, name, 5);
  if (!form.length) return '';
  const label = form.map((won) => won ? 'Win' : 'Loss').join(', ');
  return `<div class="form-dots ${extraClass}" aria-label="Recent form: ${label}" title="${label}">${form.map((won) => `<span class="form-dot ${won ? 'win' : 'loss'}" aria-hidden="true"></span>`).join('')}</div>`;
}

function priorityLabel(score) {
  if (score >= 70) return 'Very high value';
  if (score >= 55) return 'High value';
  return 'Useful calibration';
}

function renderCalibration() {
  const section = document.getElementById('calibration-section');
  const list = document.getElementById('calibration-list');
  const confidence = document.getElementById('league-confidence');
  if (!currentCalibration || !currentCalibration.recommendations || !currentCalibration.recommendations.length) {
    section.style.display = 'none';
    return;
  }
  confidence.textContent = `${currentCalibration.LeagueConfidence || 0}% league confidence`;
  list.innerHTML = currentCalibration.recommendations.map((r, i) => {
    const url = `log-game.html?format=Singles&a=${encodeURIComponent(r.PlayerA)}&b=${encodeURIComponent(r.PlayerB)}`;
    return `<a class="calibration-card" href="${url}">
      <div class="calibration-rank">${i + 1}</div>
      <div class="calibration-main">
        <div class="calibration-match">${escapeAttr(r.PlayerA)} <span>vs</span> ${escapeAttr(r.PlayerB)}</div>
        <div class="calibration-reason">${escapeAttr(r.Reason)}</div>
        <div class="calibration-odds">Model: ${r.ExpectedA}% / ${r.ExpectedB}%</div>
      </div>
      <div class="calibration-priority">${priorityLabel(r.PriorityScore)}</div>
    </a>`;
  }).join('');
  section.style.display = 'block';
}

/* One computed shape per player, so the table row and the mobile card stay in
   sync and the per-format record scan only runs once per player. */
function playerView(p, rankedPosition) {
  // Guarded: a phone can briefly run this against a cached index.html that
  // doesn't load js/rankings.js yet.
  const methods = typeof RANKING_METHODS !== 'undefined' ? RANKING_METHODS : null;
  const ctx = currentRanking;
  const show = (key) => {
    if (!methods || !ctx) return '–';
    const v = methods[key].value(p, ctx);
    return Number.isFinite(v) ? methods[key].format(v) : '–';
  };
  const method = methods && ctx ? methods[ratingView] : null;
  const mv = method ? method.value(p, ctx) : NaN;
  const useMethod = ratingView !== 'league' && Number.isFinite(mv);
  return {
    player: p,
    duprText: show('dupr'),
    diffText: show('pointdiff'),
    metricText: useMethod ? method.format(mv) : String(Math.round(p.Elo)),
    metricLabel: useMethod ? method.unit : 'rating',
    rank: p.IsProvisional ? 'P' : rankedPosition,
    isTop: !p.IsProvisional && rankedPosition === 1,
    elo: Math.round(p.Elo),
    record: `${p.Wins}-${p.Losses}`,
    winPct: Math.round((p.WinPct || 0) * 100),
    games: p.GamesPlayed || 0,
    confidence: confidencePct(p),
    singles: splitRecordText(splitRecordForPlayer(p, 'Singles')),
    doubles: splitRecordText(splitRecordForPlayer(p, 'Doubles')),
    profileUrl: `player.html?name=${encodeURIComponent(p.Name)}`,
  };
}

function leaderboardRow(v) {
  const p = v.player;
  const tr = document.createElement('tr');
  if (v.isTop) tr.className = 'rank-1';
  if (p.IsProvisional) tr.classList.add('provisional-row');
  tr.innerHTML = `
    <td class="rank">${v.rank}</td>
    <td class="player-column">
      <a class="player-link" href="${v.profileUrl}">${escapeAttr(p.Name)}</a>${streakBadgeHtml(p.Streak || 0)}
      ${provisionalBadgeHtml(p)}
    </td>
    <td class="numeric-column elo-only"><strong>${v.elo}</strong></td>
    <td class="numeric-column dupr-only">${v.duprText}</td>
    <td class="record-column">${v.record}</td>
    <td class="numeric-column">${v.winPct}%</td>
    <td class="numeric-column">${v.diffText}</td>
    <td>${confidenceCellHtml(p)}</td>
    <td class="numeric-column">${v.games}</td>
    <td class="record-column">${v.singles}</td>
    <td class="record-column">${v.doubles}</td>
    <td>${formDotsHtml(currentGames, p.Name, 'desktop-form')}</td>
  `;
  return tr;
}

/* The mobile view. <details> carries the expand/collapse for free — keyboard,
   screen-reader state and all — so there is no toggle handler to wire up. The
   player's name is plain text inside <summary> (a link there would fight the
   toggle for the tap); the profile link lives in the expanded panel instead. */
function playerCardHtml(v, isOpen) {
  const p = v.player;
  const classes = ['player-card'];
  if (v.isTop) classes.push('rank-1');
  if (p.IsProvisional) classes.push('provisional-row');
  return `<details class="${classes.join(' ')}" data-player="${escapeAttr(p.Name)}"${isOpen ? ' open' : ''}>
    <summary class="pc-head">
      <span class="pc-rank">${v.rank}</span>
      <span class="pc-avatar" aria-hidden="true">${initialsFor(p.Name)}</span>
      <span class="pc-identity">
        <span class="pc-name">${escapeAttr(p.Name)}${streakBadgeHtml(p.Streak || 0)}${provisionalBadgeHtml(p)}</span>
        <span class="pc-line">
          <span class="pc-record">${v.record}</span>
          <span class="pc-sep" aria-hidden="true">·</span>
          <span>${v.winPct}% won</span>
          ${formDotsHtml(currentGames, p.Name, 'pc-form')}
        </span>
      </span>
      <span class="pc-rating">
        <span class="pc-rating-value">${v.metricText}</span>
        <span class="pc-rating-label">${v.metricLabel}</span>
      </span>
      <svg class="pc-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </summary>
    <div class="pc-body">
      <div class="pc-stats">
        <div class="pc-stat"><span class="pc-stat-label">Games</span><span class="pc-stat-value">${v.games}</span></div>
        <div class="pc-stat"><span class="pc-stat-label">Singles</span><span class="pc-stat-value">${v.singles}</span></div>
        <div class="pc-stat"><span class="pc-stat-label">Doubles</span><span class="pc-stat-value">${v.doubles}</span></div>
      </div>
      <div class="pc-confidence">
        <span class="pc-stat-label">Confidence</span>
        <span class="confidence-meter" aria-hidden="true"><span style="width:${v.confidence}%"></span></span>
        <span class="pc-confidence-value">${v.confidence}%</span>
      </div>
      <a class="pc-profile" href="${v.profileUrl}">View profile <span aria-hidden="true">→</span></a>
    </div>
  </details>`;
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function initialsFor(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || '?').slice(0, 2);
  return escapeAttr(letters.toUpperCase());
}

// "Lauren Herr" -> "Lauren H." so names fit the narrow podium spots.
function shortNameFor(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const short = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : (parts[0] || '');
  return escapeAttr(short);
}

/* Top three ranked players, drawn 2-1-3 like a podium. Returns '' when there
   aren't three ranked players yet, and the card list then shows everyone. */
function podiumHtml(views) {
  const top = views.filter((v) => !v.player.IsProvisional).slice(0, 3);
  if (top.length < 3) return '';
  const spot = (v, place) => `
    <a class="podium-spot place-${place}" href="${v.profileUrl}">
      ${place === 1 ? '<span class="podium-crown">Champ</span>' : ''}
      <span class="podium-avatar" aria-hidden="true">${initialsFor(v.player.Name)}</span>
      <span class="podium-name">${shortNameFor(v.player.Name)}</span>
      <span class="podium-rating">${v.metricText}</span>
      <span class="podium-meta">#${place} · ${v.record}</span>
    </a>`;
  return `<div class="podium" aria-label="Top three">${spot(top[1], 2)}${spot(top[0], 1)}${spot(top[2], 3)}</div>`;
}

async function loadLeaderboard() {
  const loading = document.getElementById('loading');
  const views = document.getElementById('leaderboard-views');
  const body = document.getElementById('leaderboard-body');
  const cards = document.getElementById('leaderboard-cards');
  const exportBtn = document.getElementById('export-btn');

  // Leave #loading's markup alone — it holds the skeleton from index.html.
  // The error/empty branches below overwrite it, which is what clears it.
  loading.style.display = 'block';
  views.hidden = true;

  function render() {
    if (!currentLeaderboard.length) return;
    exportBtn.style.display = 'block';
    // A re-render (cache paint -> fresh data) rebuilds every card, which would
    // otherwise snap open cards shut under the reader's finger.
    const expanded = new Set(
      Array.from(cards.querySelectorAll('details[open]')).map((d) => d.dataset.player)
    );
    body.innerHTML = '';
    cards.innerHTML = '';
    if (currentGamesLoaded && typeof rankingContext === 'function') {
      currentRanking = rankingContext(currentLeaderboard, currentGames, currentAnchor);
      const anchorEl = document.getElementById('dupr-anchor-text');
      if (anchorEl && currentRanking.dupr) anchorEl.textContent = currentRanking.dupr.anchorText;
    }
    // Any view other than the league rating re-sorts the list by its own
    // number; provisional players keep their "P" either way.
    const ordered = ratingView !== 'league' && currentRanking && typeof sortByRanking === 'function'
      ? sortByRanking(ratingView, currentLeaderboard, currentRanking)
      : currentLeaderboard;
    let rankedPosition = 0;
    const rows = ordered.map((p) => {
      if (!p.IsProvisional) rankedPosition += 1;
      return playerView(p, rankedPosition);
    });
    // The podium (when there is one) stands in for the top three cards; the
    // desktop table still lists everyone.
    const podium = podiumHtml(rows);
    const podiumHost = document.getElementById('leaderboard-podium');
    if (podiumHost) podiumHost.innerHTML = podium;
    const onPodium = new Set(
      podium ? rows.filter((v) => !v.player.IsProvisional).slice(0, 3).map((v) => v.player.Name) : []
    );
    rows.forEach((view) => {
      body.appendChild(leaderboardRow(view));
      if (!onPodium.has(view.player.Name)) {
        cards.insertAdjacentHTML('beforeend', playerCardHtml(view, expanded.has(view.player.Name)));
      }
    });
    loading.style.display = 'none';
    views.hidden = false;
    renderCalibration();
  }

  const viewToggle = document.getElementById('rating-view');
  if (viewToggle) {
    const paintToggle = () => {
      viewToggle.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.view === ratingView));
      const help = document.getElementById('rating-view-help');
      if (help && typeof RANKING_METHODS !== 'undefined') help.textContent = RANKING_METHODS[ratingView].explain;
    };
    paintToggle();
    // Phase 19: the league's rating display (js/league.js). A league showing
    // only one rating ranks by it; outside FreightWise the 2.0 to 8.0 scale
    // is called Pickle Rating.
    const fitRatingDisplay = () => {
      const body = document.body;
      const duprBtn = viewToggle.querySelector('[data-view="dupr"]');
      if (duprBtn) duprBtn.textContent = body.classList.contains('other-league') ? 'Pickle Rating' : 'DUPR est.';
      let next = ratingView;
      if (body.classList.contains('rating-elo') && ratingView === 'dupr') next = 'league';
      if (body.classList.contains('rating-pickle') && ratingView === 'league') next = 'dupr';
      if (next !== ratingView) {
        ratingView = next;
        paintToggle();
        if (currentLeaderboard.length) render();
      }
    };
    fitRatingDisplay();
    document.addEventListener('leagueinfochange', fitRatingDisplay);
    viewToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-view]');
      if (!btn || btn.dataset.view === ratingView) return;
      ratingView = btn.dataset.view;
      try { localStorage.setItem(RATING_VIEW_KEY, ratingView); } catch (err) { /* private mode: just don't remember */ }
      paintToggle();
      render();
    });
  }

  let renderedFromCache = false;
  const leaderboardPromise = apiGetCached('getLeaderboard', null, (players, isCache) => {
    renderedFromCache = renderedFromCache || isCache;
    currentLeaderboard = players;
    if (players.length) render();
    else {
      loading.className = 'empty-state';
      loading.textContent = 'No players yet — add some on the Players tab.';
      exportBtn.style.display = 'none';
    }
  }).catch((err) => {
    if (!renderedFromCache) {
      loading.className = 'status error';
      loading.textContent = 'Error loading leaderboard: ' + err.message;
    }
  });

  const gamesPromise = apiGetCached('getGames', null, (games) => {
    currentGames = games;
    currentGamesLoaded = true;
    render();
    showNightTeaser(games, new Date());
  }).catch(() => {});

  const calibrationPromise = apiGetCached('getCalibrationRecommendations', null, (data) => {
    currentCalibration = data;
    renderCalibration();
  }).catch(() => {});

  // The league's DUPR anchor (Settings) lines the estimate up to a real DUPR.
  const settingsPromise = apiGetCached('getLeagueName', null, (data) => {
    currentAnchor = data && data.duprAnchor ? data.duprAnchor : null;
    render();
  }).catch(() => {});

  await Promise.all([leaderboardPromise, gamesPromise, calibrationPromise, settingsPromise]);
}

document.getElementById('export-btn').addEventListener('click', exportLeaderboardCsv);
loadLeaderboard();

// December and January: a link to the year in review (wrapped.html).
function showWrappedTeaser(now) {
  const link = document.getElementById('wrapped-teaser');
  if (!link) return;
  const month = now.getMonth();
  if (month !== 11 && month !== 0) return;
  const year = month === 11 ? now.getFullYear() : now.getFullYear() - 1;
  document.getElementById('wrapped-teaser-title').textContent = `${year} Wrapped`;
  link.href = `wrapped.html?year=${year}`;
  link.hidden = false;
}
showWrappedTeaser(new Date());

// For three days after a league night (3 games or more on one date), a link
// to that night's recap. Dates go by the league's clock, like wrapped.html.
function showNightTeaser(games, now) {
  const link = document.getElementById('wrapped-night');
  if (!link) return;
  const league = typeof cachedLeagueInfo === 'function' ? cachedLeagueInfo() : null;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: (league && league.timeZone) || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });
  const counts = {};
  (games || []).forEach((g) => { const d = new Date(g.Date); if (!isNaN(d) && now - d >= 0) { const k = day.format(d); counts[k] = (counts[k] || 0) + 1; } });
  const last = Object.keys(counts).filter((k) => counts[k] >= 3).sort().pop();
  const daysAgo = last ? Math.round((Date.parse(day.format(now)) - Date.parse(last)) / 86400000) : 99;
  link.hidden = daysAgo > 3;
  if (link.hidden) return;
  const name = new Date(last + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
  document.getElementById('wrapped-night-title').textContent = `${name} wrapped`;
  document.getElementById('wrapped-night-line').textContent = `${counts[last]} games\nTap your name and open the ball`;
  link.href = `wrapped.html?night=${last}`;
}

// Phase 27: from Monday to Wednesday a link to last week's recap, and from
// the 1st to the 3rd one to last month's (when both are out, the month's:
// the week is right next to it there). Pro and Club leagues only.
function showRecapTeaser(now) {
  const link = document.getElementById('wrapped-recap');
  if (!link || (typeof leagueHas === 'function' && !leagueHas('recaps'))) return;
  const league = typeof cachedLeagueInfo === 'function' ? cachedLeagueInfo() : null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: (league && league.timeZone) || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = today.split('-').map(Number);
  const sinceMonday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const month = d <= 3 ? new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7) : null;
  const week = sinceMonday <= 2 ? new Date(Date.UTC(y, m - 1, d - sinceMonday - 7)).toISOString().slice(0, 10) : null;
  if (!month && !week) return;
  apiGetCached('getRecaps', null, (data) => {
    const list = (data && data.recaps) || [];
    const out = list.find((r) => r.kind === 'month' && r.key === month) || list.find((r) => r.kind === 'week' && r.key === week);
    link.hidden = !out;
    if (!out) return;
    const name = out.kind === 'week' ? 'Last week' : new Date(out.key + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long' });
    document.getElementById('wrapped-recap-title').textContent = `${name} wrapped`;
    document.getElementById('wrapped-recap-line').textContent = `${out.games} games\nTap your name and open the ball`;
    link.href = `wrapped.html?${out.kind}=${out.key}`;
  }).catch(() => {}); // a server that doesn't have recaps yet
}
showRecapTeaser(new Date());
