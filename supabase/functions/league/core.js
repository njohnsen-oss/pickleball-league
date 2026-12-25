// League rules shared by the Supabase backend (Phase 10).
//
// This is Code.gs's logic with the Google Sheet taken out: the rating model,
// confidence, streaks, singles suggestions, game/rally/team/bracket checks and
// the live scoring engine. Everything here is plain, synchronous and works on
// the same Sheet-shaped records Code.gs used (PlayerId, Name, Elo, GameId,
// SideA_Player1, ...), so the site, watch and Shortcut see identical answers.
// The data layer (store-pg.js / store-memory.js) turns database rows into
// these records and back.
//
// Every formula and every float operation keeps Code.gs's order, so ratings
// match it to the last bit (tests/unit/supabase-parity.test.js checks this).

export const STARTING_ELO = 1000;
export const GLOBAL_MODEL_PRIOR = 0.85;
export const GLOBAL_MODEL_ITERATIONS = 220;
export const GLOBAL_MODEL_LEARNING_RATE = 0.10;
export const ELO_PER_LOGIT = 400 / Math.log(10);
export const SCORE_WEIGHT_PER_POINT = 0.04;
export const SCORE_WEIGHT_MAX = 1.28;
export const PROVISIONAL_MIN_GAMES = 8;
export const PROVISIONAL_MIN_CONFIDENCE = 55;
export const CALIBRATION_RECOMMENDATION_COUNT = 6;
export const MAX_RALLIES_PER_GAME = 400;
export const TEAM_NAME_MAX = 30;
export const BRACKET_DATA_MAX = 45000;

export function fail(message) {
  throw new Error(message);
}

// ---- Global rating model ----

export function emptyEvidence() {
  return {
    games: 0, singlesGames: 0, singlesWins: 0, singlesLosses: 0,
    doublesGames: 0, doublesWins: 0, doublesLosses: 0,
    opponents: {}, partners: {}, lastSinglesDate: null,
  };
}

export function computeRatingEvidence(players, games) {
  const evidence = {};
  players.forEach((p) => { evidence[p.Name] = emptyEvidence(); });
  games.forEach((g) => {
    const sideA = [g.SideA_Player1, g.SideA_Player2].filter(Boolean);
    const sideB = [g.SideB_Player1, g.SideB_Player2].filter(Boolean);
    const isSingles = String(g.Format || '').trim().toLowerCase() === 'singles';
    sideA.concat(sideB).forEach((name) => {
      if (!evidence[name]) evidence[name] = emptyEvidence();
      evidence[name].games += 1;
      if (isSingles) {
        evidence[name].singlesGames += 1;
        const d = new Date(g.Date);
        if (!evidence[name].lastSinglesDate || d > evidence[name].lastSinglesDate) evidence[name].lastSinglesDate = d;
      } else {
        evidence[name].doublesGames += 1;
      }
    });
    sideA.forEach((name) => {
      if (isSingles) {
        if (g.Winner === 'A') evidence[name].singlesWins += 1; else evidence[name].singlesLosses += 1;
      } else if (g.Winner === 'A') evidence[name].doublesWins += 1; else evidence[name].doublesLosses += 1;
      sideB.forEach((opp) => { evidence[name].opponents[opp] = true; });
      sideA.forEach((partner) => { if (partner !== name) evidence[name].partners[partner] = true; });
    });
    sideB.forEach((name) => {
      if (isSingles) {
        if (g.Winner === 'B') evidence[name].singlesWins += 1; else evidence[name].singlesLosses += 1;
      } else if (g.Winner === 'B') evidence[name].doublesWins += 1; else evidence[name].doublesLosses += 1;
      sideA.forEach((opp) => { evidence[name].opponents[opp] = true; });
      sideB.forEach((partner) => { if (partner !== name) evidence[name].partners[partner] = true; });
    });
  });
  return evidence;
}

export function ratingConfidence(e) {
  const opponentDiversity = Math.min(Object.keys(e.opponents || {}).length, 6);
  const partnerDiversity = Math.min(Object.keys(e.partners || {}).length, 5);
  const evidenceScore = e.doublesGames + (2.6 * e.singlesGames) + (0.75 * opponentDiversity) + (0.35 * partnerDiversity);
  return Math.max(10, Math.min(95, Math.round(100 * (1 - Math.exp(-evidenceScore / 11)))));
}

export function scoreEvidenceWeight(scoreA, scoreB) {
  const extra = Math.max(Math.abs(Number(scoreA) - Number(scoreB)) - 2, 0);
  return Math.min(SCORE_WEIGHT_MAX, 1 + extra * SCORE_WEIGHT_PER_POINT);
}

export function logistic(x) {
  if (x > 35) return 1;
  if (x < -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

// Code.gs walks name-keyed objects; this walks index arrays instead, which
// is ~60x faster (an Edge Function gets 2 s of CPU per request) with the
// exact same floating-point operations in the exact same order.
export function prepareFit(players, games) {
  const names = players.map((p) => p.Name);
  const index = {};
  names.forEach((n, i) => { if (!(n in index)) index[n] = i; });
  const prepared = [];
  games.forEach((g) => {
    const inGame = [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].filter(Boolean);
    if (!(inGame.length >= 2 && inGame.every((n) => n in index))) return;
    prepared.push({
      a: [g.SideA_Player1, g.SideA_Player2].filter(Boolean).map((n) => index[n]),
      b: [g.SideB_Player1, g.SideB_Player2].filter(Boolean).map((n) => index[n]),
      weight: scoreEvidenceWeight(g.ScoreA, g.ScoreB),
      actualA: Number(g.ScoreA) > Number(g.ScoreB) ? 1 : 0,
      source: g,
    });
  });
  return { names, index, games: prepared };
}

// Fits the first `count` prepared games. seed: a Float64Array (or null).
export function fitPrepared(prep, count, seed, iterations) {
  const n = prep.names.length;
  const skills = new Float64Array(n);
  const gradient = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = seed ? seed[i] : undefined;
    skills[i] = v !== undefined ? v : 0;
  }
  const total = iterations || GLOBAL_MODEL_ITERATIONS;
  for (let iter = 0; iter < total; iter++) {
    for (let i = 0; i < n; i++) gradient[i] = -GLOBAL_MODEL_PRIOR * skills[i];
    for (let k = 0; k < count; k++) {
      const g = prep.games[k];
      let skillA = 0;
      for (let j = 0; j < g.a.length; j++) skillA = skillA + skills[g.a[j]];
      skillA = skillA / g.a.length;
      let skillB = 0;
      for (let j = 0; j < g.b.length; j++) skillB = skillB + skills[g.b[j]];
      skillB = skillB / g.b.length;
      const err = g.weight * (g.actualA - logistic(skillA - skillB));
      for (let j = 0; j < g.a.length; j++) gradient[g.a[j]] += err / g.a.length;
      for (let j = 0; j < g.b.length; j++) gradient[g.b[j]] -= err / g.b.length;
    }
    const lr = GLOBAL_MODEL_LEARNING_RATE / Math.sqrt(1 + iter / 70);
    for (let i = 0; i < n; i++) skills[i] += lr * gradient[i];
    let mean = 0;
    for (let i = 0; i < n; i++) mean = mean + skills[i];
    mean = n ? mean / n : 0;
    for (let i = 0; i < n; i++) skills[i] -= mean;
  }
  return skills;
}

export function ratingsOf(prep, skills) {
  const ratings = {};
  prep.names.forEach((n, i) => { ratings[n] = Math.round(STARTING_ELO + skills[prep.index[n]] * ELO_PER_LOGIT); });
  return ratings;
}

// Same answer as Code.gs fitGlobalRatings(players, games, seed, iterations).
export function fitGlobalRatings(players, games, seedSkills, iterations) {
  const prep = prepareFit(players, games);
  let seed = null;
  if (seedSkills) {
    seed = new Float64Array(prep.names.length);
    prep.names.forEach((n, i) => { seed[i] = seedSkills[n] !== undefined ? seedSkills[n] : 0; });
  }
  const s = fitPrepared(prep, prep.games.length, seed, iterations);
  const skills = {};
  prep.names.forEach((n) => { skills[n] = s[prep.index[n]]; });
  return { skills, ratings: ratingsOf(prep, s) };
}

export function predictedWinProbability(ratingA, ratingB) {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

// Code.gs's computePlayerRatingHistory and recomputeAllStats both walk the
// same chain: after each game, a 90-iteration fit of every game so far,
// warm-started from the previous fit. A game the model can't use (an unknown
// player) still adds a step: 90 more iterations over the same games.
// Calls visit(game, ratings) after each game, in order.
export function walkRatingChain(players, games, visit) {
  const prep = prepareFit(players, games);
  const usable = new Set(prep.games.map((g) => g.source));
  let seed = null;
  let used = 0;
  games.forEach((g) => {
    if (usable.has(g)) used += 1;
    seed = fitPrepared(prep, used, seed, 90);
    visit(g, ratingsOf(prep, seed));
  });
}

export function computePlayerRatingHistory(playerName, players, games) {
  const history = [];
  walkRatingChain(players, games, (g, ratings) => {
    history.push({ GameId: g.GameId, Date: g.Date, Elo: ratings[playerName] || STARTING_ELO });
  });
  return history;
}

// recomputeAllStats() without the Sheet: returns the new player stats (by
// name) and, per game in order, Winner + the six EloDelta columns.
export function recomputeAllStats(players, games) {
  const statsByName = {};
  players.forEach((p) => { statsByName[p.Name] = { Elo: STARTING_ELO, GamesPlayed: 0, Wins: 0, Losses: 0 }; });
  const rows = games.map((g) => ({
    GameId: g.GameId, Date: g.Date, Format: g.Format,
    SideA_Player1: g.SideA_Player1, SideA_Player2: g.SideA_Player2,
    SideB_Player1: g.SideB_Player1, SideB_Player2: g.SideB_Player2,
    ScoreA: g.ScoreA, ScoreB: g.ScoreB, Winner: g.Winner,
    EloDeltaA: 0, EloDeltaB: 0, EloDeltaA1: 0, EloDeltaA2: '', EloDeltaB1: 0, EloDeltaB2: '',
  }));
  rows.forEach((row) => {
    const sideA = [row.SideA_Player1, row.SideA_Player2].filter(Boolean);
    const sideB = [row.SideB_Player1, row.SideB_Player2].filter(Boolean);
    const aWon = Number(row.ScoreA) > Number(row.ScoreB);
    sideA.forEach((n) => {
      if (!statsByName[n]) return;
      statsByName[n].GamesPlayed += 1;
      if (aWon) statsByName[n].Wins += 1; else statsByName[n].Losses += 1;
    });
    sideB.forEach((n) => {
      if (!statsByName[n]) return;
      statsByName[n].GamesPlayed += 1;
      if (!aWon) statsByName[n].Wins += 1; else statsByName[n].Losses += 1;
    });
    row.Winner = aWon ? 'A' : 'B';
  });
  if (rows.length) {
    const finalFit = fitGlobalRatings(players, rows);
    players.forEach((p) => { statsByName[p.Name].Elo = finalFit.ratings[p.Name] || STARTING_ELO; });

    // Per-game deltas: the change in the chain's fit when this game joined.
    // Explanatory impacts, not a ledger that sums to today's rating.
    const priorRatings = {};
    players.forEach((p) => { priorRatings[p.Name] = STARTING_ELO; });
    walkRatingChain(players, rows, (row, ratings) => {
      const sideA = [row.SideA_Player1, row.SideA_Player2].filter(Boolean);
      const sideB = [row.SideB_Player1, row.SideB_Player2].filter(Boolean);
      const deltasA = sideA.map((n) => Math.round(ratings[n] - priorRatings[n]));
      const deltasB = sideB.map((n) => Math.round(ratings[n] - priorRatings[n]));
      row.EloDeltaA = deltasA.length ? Math.round(deltasA.reduce((s, d) => s + d, 0) / deltasA.length) : 0;
      row.EloDeltaB = deltasB.length ? Math.round(deltasB.reduce((s, d) => s + d, 0) / deltasB.length) : 0;
      row.EloDeltaA1 = deltasA[0] || 0;
      row.EloDeltaA2 = deltasA.length > 1 ? deltasA[1] : '';
      row.EloDeltaB1 = deltasB[0] || 0;
      row.EloDeltaB2 = deltasB.length > 1 ? deltasB[1] : '';
      players.forEach((p) => { priorRatings[p.Name] = ratings[p.Name] || STARTING_ELO; });
    });
  }
  return { stats: statsByName, games: rows };
}

// ---- Leaderboard, streaks, profiles, suggestions ----

export function computeStreaks(gamesMostRecentFirst) {
  const streaks = {};
  const broken = {};
  function tally(name, won) {
    if (broken[name]) return;
    const current = streaks[name] || 0;
    if (current === 0) streaks[name] = won ? 1 : -1;
    else if (current > 0 === won) streaks[name] = current + (won ? 1 : -1);
    else broken[name] = true;
  }
  gamesMostRecentFirst.forEach((g) => {
    const aWon = g.Winner === 'A';
    [g.SideA_Player1, g.SideA_Player2].filter(Boolean).forEach((n) => tally(n, aWon));
    [g.SideB_Player1, g.SideB_Player2].filter(Boolean).forEach((n) => tally(n, !aWon));
  });
  return streaks;
}

export function leaderboard(allPlayers, games) {
  const players = allPlayers.filter((p) => p.Archived !== true).map((p) => ({ ...p }));
  const streaks = computeStreaks(games.slice().reverse());
  const evidence = computeRatingEvidence(players, games);
  players.forEach((p) => {
    const e = evidence[p.Name] || emptyEvidence();
    p.WinPct = p.GamesPlayed > 0 ? p.Wins / p.GamesPlayed : 0;
    p.Streak = streaks[p.Name] || 0;
    p.SinglesGames = e.singlesGames;
    p.DoublesGames = e.doublesGames;
    p.SinglesWins = e.singlesWins;
    p.SinglesLosses = e.singlesLosses;
    p.DoublesWins = e.doublesWins;
    p.DoublesLosses = e.doublesLosses;
    p.UniqueOpponents = Object.keys(e.opponents).length;
    p.UniquePartners = Object.keys(e.partners).length;
    p.Confidence = ratingConfidence(e);
    p.IsProvisional = p.GamesPlayed < PROVISIONAL_MIN_GAMES || p.Confidence < PROVISIONAL_MIN_CONFIDENCE;
  });
  players.sort((a, b) => {
    if (a.IsProvisional !== b.IsProvisional) return a.IsProvisional ? 1 : -1;
    return b.Elo - a.Elo;
  });
  return players;
}

export function playerStats(name, players, games) {
  const player = players.filter((p) => p.Name === name)[0];
  if (!player) fail('Player not found: ' + name);
  const board = leaderboard(players, games);
  const ranked = board.filter((p) => !p.IsProvisional);
  let rankIndex = -1;
  ranked.forEach((p, i) => { if (p.Name === name) rankIndex = i; });
  const rank = rankIndex >= 0 ? rankIndex + 1 : null;
  const lp = board.filter((p) => p.Name === name)[0] || player;
  const winPct = player.GamesPlayed > 0 ? player.Wins / player.GamesPlayed : 0;
  const ratingHistory = computePlayerRatingHistory(name, players, games);
  const myGames = [];
  const headToHeadMap = {};
  games.slice().reverse().forEach((g) => {
    const sideANames = [g.SideA_Player1, g.SideA_Player2].filter(Boolean);
    const sideBNames = [g.SideB_Player1, g.SideB_Player2].filter(Boolean);
    const onA = sideANames.indexOf(name) !== -1;
    const onB = sideBNames.indexOf(name) !== -1;
    if (!onA && !onB) return;
    const won = (onA && g.Winner === 'A') || (onB && g.Winner === 'B');
    const opponents = onA ? sideBNames : sideANames;
    const mySide = onA ? sideANames : sideBNames;
    const partner = mySide.filter((n) => n !== name)[0] || '';
    let myDelta;
    if (onA) myDelta = g.SideA_Player1 === name ? g.EloDeltaA1 : g.EloDeltaA2;
    else myDelta = g.SideB_Player1 === name ? g.EloDeltaB1 : g.EloDeltaB2;
    myGames.push({
      GameId: g.GameId, Date: g.Date, Format: g.Format, Opponents: opponents, Partner: partner,
      MyScore: onA ? g.ScoreA : g.ScoreB, OppScore: onA ? g.ScoreB : g.ScoreA, Won: won, EloDelta: myDelta,
    });
    opponents.forEach((opp) => {
      if (!headToHeadMap[opp]) headToHeadMap[opp] = { Opponent: opp, Wins: 0, Losses: 0 };
      if (won) headToHeadMap[opp].Wins += 1; else headToHeadMap[opp].Losses += 1;
    });
  });
  const headToHead = Object.keys(headToHeadMap).map((k) => headToHeadMap[k]);
  headToHead.sort((a, b) => (b.Wins + b.Losses) - (a.Wins + a.Losses));
  return {
    player: {
      Name: player.Name, Elo: player.Elo, Wins: player.Wins, Losses: player.Losses,
      GamesPlayed: player.GamesPlayed, Archived: player.Archived, WinPct: winPct, Rank: rank,
      Confidence: lp.Confidence || 0, IsProvisional: lp.IsProvisional === true,
      SinglesGames: lp.SinglesGames || 0, DoublesGames: lp.DoublesGames || 0,
      SinglesWins: lp.SinglesWins || 0, SinglesLosses: lp.SinglesLosses || 0,
      DoublesWins: lp.DoublesWins || 0, DoublesLosses: lp.DoublesLosses || 0,
    },
    games: myGames,
    headToHead,
    ratingHistory,
  };
}

export function calibrationRecommendations(allPlayers, games, now) {
  const players = allPlayers.filter((p) => p.Archived !== true);
  const evidence = computeRatingEvidence(players, games);
  const pairSingles = {};
  games.forEach((g) => {
    if (g.Format !== 'Singles') return;
    const a = g.SideA_Player1;
    const b = g.SideB_Player1;
    if (!a || !b) return;
    const key = [a, b].sort().join('||');
    if (!pairSingles[key]) pairSingles[key] = { count: 0, lastDate: null };
    pairSingles[key].count += 1;
    const d = new Date(g.Date);
    if (!pairSingles[key].lastDate || d > pairSingles[key].lastDate) pairSingles[key].lastDate = d;
  });
  const enriched = players.map((p) => {
    const e = evidence[p.Name] || emptyEvidence();
    return { name: p.Name, rating: Number(p.Elo) || STARTING_ELO, confidence: ratingConfidence(e), evidence: e };
  });
  const recommendations = [];
  const today = now || new Date();
  for (let i = 0; i < enriched.length; i++) {
    for (let j = i + 1; j < enriched.length; j++) {
      const a = enriched[i];
      const b = enriched[j];
      const key = [a.name, b.name].sort().join('||');
      const direct = pairSingles[key] || { count: 0, lastDate: null };
      const pA = predictedWinProbability(a.rating, b.rating);
      const balance = 4 * pA * (1 - pA);
      const uncertainty = ((100 - a.confidence) + (100 - b.confidence)) / 200;
      let novelty = 1 / (1 + direct.count * 1.4);
      if (direct.lastDate) {
        const days = (today.getTime() - direct.lastDate.getTime()) / 86400000;
        if (days < 14) novelty *= 0.35;
        else if (days < 35) novelty *= 0.65;
      }
      const singlesNeed = Math.min(1, ((Math.max(0, 4 - a.evidence.singlesGames)) + Math.max(0, 4 - b.evidence.singlesGames)) / 8);
      const score = 100 * (0.42 * uncertainty + 0.25 * balance + 0.21 * novelty + 0.12 * singlesNeed);
      const reasons = [];
      if (a.confidence < 55 || b.confidence < 55) reasons.push('low rating confidence');
      if (a.evidence.singlesGames < 2 || b.evidence.singlesGames < 2) reasons.push('limited singles evidence');
      if (direct.count === 0) reasons.push('no direct singles result yet');
      else if (direct.lastDate && (today.getTime() - direct.lastDate.getTime()) / 86400000 > 35) reasons.push('direct matchup needs a refresh');
      if (balance > 0.85) reasons.push('close ratings make this highly informative');
      recommendations.push({
        PlayerA: a.name, PlayerB: b.name, PriorityScore: Math.round(score),
        ExpectedA: Math.round(pA * 100), ExpectedB: Math.round((1 - pA) * 100),
        Reason: reasons.slice(0, 2).join(' · ') || 'useful cross-check of the standings',
      });
    }
  }
  recommendations.sort((a, b) => b.PriorityScore - a.PriorityScore);
  const avgConfidence = enriched.length ? Math.round(enriched.reduce((sum, p) => sum + p.confidence, 0) / enriched.length) : 0;
  return { LeagueConfidence: avgConfidence, recommendations: recommendations.slice(0, CALIBRATION_RECOMMENDATION_COUNT) };
}

// ---- Checks on what the site sends ----

export function cleanPlayerName(name) {
  const trimmed = (name || '').trim().replace(/\s+/g, ' ');
  if (trimmed.split(' ').length < 2) fail('Enter both a first and last name');
  return trimmed;
}

export function findPlayerByName(players, name) {
  const match = players.filter((p) => p.Name === name)[0];
  if (!match) fail('Player not found: ' + name);
  return match;
}

export function validateGameInput(format, sideAPlayers, sideBPlayers, scoreA, scoreB) {
  if (format !== 'Singles' && format !== 'Doubles') fail('Format must be Singles or Doubles');
  if (!Array.isArray(sideAPlayers) || !Array.isArray(sideBPlayers)) fail('Pick the players for both sides');
  const expectedCount = format === 'Singles' ? 1 : 2;
  if (sideAPlayers.length !== expectedCount || sideBPlayers.length !== expectedCount) {
    fail('Expected ' + expectedCount + ' player(s) per side for ' + format);
  }
  const numScoreA = Number(scoreA);
  const numScoreB = Number(scoreB);
  if (isNaN(numScoreA) || isNaN(numScoreB) || numScoreA === numScoreB) fail('Scores must be numbers and cannot be tied');
  if (!Number.isInteger(numScoreA) || !Number.isInteger(numScoreB) || numScoreA < 0 || numScoreB < 0 || numScoreA > 99 || numScoreB > 99) {
    fail('Scores must be whole numbers from 0 to 99');
  }
  const allNames = sideAPlayers.concat(sideBPlayers);
  const unique = {};
  allNames.forEach((n) => { unique[n] = true; });
  if (Object.keys(unique).length !== allNames.length) fail('A player can\'t play against (or alongside) themselves in the same game');
  return { scoreA: numScoreA, scoreB: numScoreB };
}

export function parseGameDate(date, now) {
  const today = now || new Date();
  const d = date ? new Date(date) : today;
  if (isNaN(d.getTime())) fail('That date isn\'t valid');
  // Phase 31: a slip of the finger in the date box, like 0202 or 2126. A day
  // ahead is fine: the server's day and the player's can differ.
  if (d.getUTCFullYear() < 2000) fail('That date is too far back. Check the year.');
  if (d.getTime() - today.getTime() > 36 * 60 * 60 * 1000) fail('That date hasn\'t happened yet. Check the date.');
  return d;
}

// Phase 31: who a wrong try counts against. An IPv6 connection comes with
// billions of addresses of its own, so its network (the first four groups)
// counts as one. An IPv4 address counts as itself.
export function networkOf(client) {
  const ip = String(client || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return mapped[1];
  if (ip.indexOf(':') === -1) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.indexOf('::') === -1 ? left : left.concat(Array(Math.max(0, 8 - left.length - right.length)).fill('0'), right);
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

// Returns normalized rows [Seq, ElapsedSec, ServingSide, Server, ServerNumber, Result, ScoreA, ScoreB].
export function validateRallies(rallies, format, sideAPlayers, sideBPlayers, scores) {
  if (rallies === undefined || rallies === null) return null;
  if (!Array.isArray(rallies) || !rallies.length) fail('The rally log is empty');
  if (rallies.length > MAX_RALLIES_PER_GAME) fail('The rally log has more than ' + MAX_RALLIES_PER_GAME + ' rallies');
  const doubles = format === 'Doubles';
  const isCount = (n) => Math.floor(n) === n && n >= 0;
  const rows = rallies.map((r, i) => {
    const label = 'Rally ' + (i + 1) + ': ';
    if (r.servingSide !== 'A' && r.servingSide !== 'B') fail(label + 'serving side must be A or B');
    const team = r.servingSide === 'A' ? sideAPlayers : sideBPlayers;
    if (team.indexOf(r.server) === -1) fail(label + r.server + ' isn\'t on the serving side');
    if (r.result !== 'Point' && r.result !== 'Fault') fail(label + 'result must be Point or Fault');
    const serverNumber = doubles ? Number(r.serverNumber) : '';
    if (doubles && serverNumber !== 1 && serverNumber !== 2) fail(label + 'server number must be 1 or 2');
    const scoreA = Number(r.scoreA);
    const scoreB = Number(r.scoreB);
    const elapsed = Number(r.elapsedSec);
    if (!isCount(scoreA) || !isCount(scoreB) || !isCount(elapsed)) fail(label + 'score and time must be whole numbers');
    return [i + 1, elapsed, r.servingSide, r.server, serverNumber, r.result, scoreA, scoreB];
  });
  const last = rows[rows.length - 1];
  if (last[6] !== scores.scoreA || last[7] !== scores.scoreB) {
    fail('The rally log ends at ' + last[6] + '-' + last[7] + ' but the game score is ' + scores.scoreA + '-' + scores.scoreB);
  }
  return rows;
}

export function teamPairKey(a, b) {
  return [String(a), String(b)].sort().join('|');
}

export function cleanTeamName(name) {
  const n = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  if (n.length > TEAM_NAME_MAX) fail('Keep the team name to ' + TEAM_NAME_MAX + ' characters or fewer');
  if (/^[=+\-@]/.test(n)) fail('A team name can’t start with = + - or @');
  return n;
}

export function cleanTeamColor(color) {
  const c = String(color == null ? '' : color).trim();
  if (!c) return '';
  if (!/^#[0-9A-Fa-f]{6}$/.test(c)) fail('Team color should look like #F25C43');
  return c.toUpperCase();
}

// Phase 31: every part of a bracket is what the pages expect it to be. A
// request can be made by hand, and what's in here is drawn on other people's
// screens. A part that's left out is fine (older brackets have fewer).
function checkBracketParts(data) {
  const none = (v) => v === undefined || v === null;
  const count = (v) => none(v) || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 9999);
  const number = (v) => none(v) || (typeof v === 'number' && Number.isFinite(v));
  const code = (v) => none(v) || (typeof v === 'string' && /^[A-Za-z0-9_.:-]{0,80}$/.test(v));
  const words = (v) => none(v) || (typeof v === 'string' && v.length <= 80);
  const flag = (v) => none(v) || typeof v === 'boolean';
  const side = (v) => none(v) || v === 'a' || v === 'b' || v === '';
  const color = (v) => none(v) || v === '' || /^#[0-9A-Fa-f]{6}$/.test(v);
  const all = (x, rules) => x && typeof x === 'object' && Object.keys(rules).every((k) => rules[k](x[k]));
  const ok = all(data, { v: count, target: count, bestOf: count, finalBestOf: count, counts: flag, seeding: code, createdAt: code })
    && data.entrants.every((e) => all(e, { id: code, seed: count, teamId: code, name: words, color, rating: number }) && !none(e.id)
      && Array.isArray(e.players) && e.players.length <= 2 && e.players.every((n) => typeof n === 'string' && n.length <= 80))
    && data.matches.every((m) => all(m, { id: code, round: count, slot: count, a: code, b: code, bestOf: count, winner: side, next: code, nextSide: side, bye: flag }) && !none(m.id)
      && Array.isArray(m.games) && m.games.every((g) => all(g, { a: count, b: count, gameId: code, requestId: code, at: code })));
  if (!ok) fail('This bracket has something in it that can’t be saved. Start it again from the Brackets page.');
}

export function cleanBracketData(data) {
  if (!data || typeof data !== 'object') fail('Missing bracket');
  if (data.format !== 'single' && data.format !== 'roundrobin') fail('Unknown bracket format');
  if (!Array.isArray(data.entrants) || data.entrants.length < 2) fail('A bracket needs at least 2 teams');
  if (!Array.isArray(data.matches) || !data.matches.length) fail('This bracket has no matches');
  const name = String(data.name || '').trim().replace(/\s+/g, ' ');
  if (!name) fail('Give the bracket a name');
  if (name.length > 40) fail('Keep the bracket name to 40 characters or fewer');
  if (/^[=+\-@]/.test(name)) fail('A bracket name can’t start with = + - or @');
  data.name = name;
  data.status = data.status === 'done' ? 'done' : 'active';
  checkBracketParts(data);
  const json = JSON.stringify(data);
  if (json.length > BRACKET_DATA_MAX) fail('This bracket is too big to save');
  return { data, json };
}

// A scorekeeper's save may only add games (and move winners on).
export function assertOnlyAddsResults(before, after) {
  const refuse = () => fail('Only the league admin can change or undo bracket results.');
  if (!before) refuse();
  ['name', 'format', 'target', 'bestOf', 'finalBestOf', 'counts', 'entrants'].forEach((k) => {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) refuse();
  });
  if (before.matches.length !== after.matches.length) refuse();
  before.matches.forEach((m, i) => {
    const n = after.matches[i];
    if (!n || n.id !== m.id || n.games.length < m.games.length) refuse();
    if ((m.a && n.a !== m.a) || (m.b && n.b !== m.b) || (m.winner && n.winner !== m.winner)) refuse();
    m.games.forEach((g, j) => {
      if (n.games[j].a !== g.a || n.games[j].b !== g.b || String(n.games[j].gameId || '') !== String(g.gameId || '')) refuse();
    });
  });
}

export function nextLegacyId(prefix, ids) {
  let max = 0;
  ids.forEach((id) => {
    const m = new RegExp('^' + prefix + '(\\d+)$').exec(String(id));
    if (m) max = Math.max(max, Number(m[1]));
  });
  return prefix + (max + 1);
}

export function cleanRequestId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
}

// ---- Live scoring engine (same as js/live-score.js and Code.gs liveReplay) ----

export const LIVE_TAPS = ['Point', 'Fault', 'Undo', 'Score'];
export const LIVE_MAX_CHARS = 90000;

function liveTeamOf(setup, side) {
  return side === 'A' ? setup.sideA : setup.sideB;
}

function liveCourtsOf(setup, scores, servingSide) {
  if (setup.format !== 'Doubles') {
    const right = scores[servingSide] % 2 === 0;
    return {
      A: right ? { right: setup.sideA[0], left: null } : { right: null, left: setup.sideA[0] },
      B: right ? { right: setup.sideB[0], left: null } : { right: null, left: setup.sideB[0] },
    };
  }
  const courts = {};
  ['A', 'B'].forEach((side) => {
    const team = liveTeamOf(setup, side);
    const even = scores[side] % 2 === 0;
    courts[side] = even ? { right: team[0], left: team[1] } : { right: team[1], left: team[0] };
  });
  return courts;
}

function liveGameIsOver(scores, target) {
  const high = Math.max(scores.A, scores.B);
  return high >= target && Math.abs(scores.A - scores.B) >= 2;
}

export function liveReplay(setup, events) {
  const doubles = setup.format === 'Doubles';
  const target = Number(setup.target) || 11;
  const scores = { A: 0, B: 0 };
  let servingSide = setup.firstServingSide === 'B' ? 'B' : 'A';
  let serverNumber = doubles ? 2 : null;
  let server = liveTeamOf(setup, servingSide)[0];
  let lastElapsed = 0;
  const rallies = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (liveGameIsOver(scores, target)) break;
    const elapsedSec = Math.max(lastElapsed, Math.round(((Number(ev.at) || 0) - (Number(setup.startedAt) || 0)) / 1000));
    lastElapsed = elapsedSec;
    const rally = { servingSide, server, serverNumber, result: ev.result === 'Point' ? 'Point' : 'Fault', elapsedSec };
    if (rally.result === 'Point') {
      scores[servingSide] += 1;
    } else if (doubles && serverNumber === 1) {
      serverNumber = 2;
      const team = liveTeamOf(setup, servingSide);
      server = team[0] === server ? team[1] : team[0];
    } else {
      servingSide = servingSide === 'A' ? 'B' : 'A';
      serverNumber = doubles ? 1 : null;
      server = doubles ? liveCourtsOf(setup, scores, servingSide)[servingSide].right : liveTeamOf(setup, servingSide)[0];
    }
    rally.scoreA = scores.A;
    rally.scoreB = scores.B;
    rallies.push(rally);
  }
  const over = liveGameIsOver(scores, target);
  const receivingSide = servingSide === 'A' ? 'B' : 'A';
  const parts = [scores[servingSide], scores[receivingSide]];
  if (doubles) parts.push(serverNumber);
  return {
    target, doubles, scores, servingSide, receivingSide, server, serverNumber, rallies, over,
    winner: over ? (scores.A > scores.B ? 'A' : 'B') : null,
    call: parts.join('-'),
    gamePoint: !over && scores[servingSide] + 1 >= target && scores[servingSide] + 1 - scores[receivingSide] >= 2,
    elapsedSec: lastElapsed,
  };
}

function liveFirstName(name) {
  return String(name || '').split(' ')[0];
}

export function liveSideLabel(setup, side) {
  const team = setup.teams && setup.teams[side];
  if (team && team.name) return team.name;
  return liveTeamOf(setup, side).map(liveFirstName).join(' & ');
}

function liveScoreLine(setup, state) {
  return liveSideLabel(setup, 'A') + ' ' + state.scores.A + ' · ' + liveSideLabel(setup, 'B') + ' ' + state.scores.B;
}

export function liveOverText(setup, state, saved) {
  const w = state.winner;
  const l = w === 'A' ? 'B' : 'A';
  const line = liveSideLabel(setup, w) + ' win ' + state.scores[w] + '-' + state.scores[l];
  return saved ? 'Saved · ' + line : 'Game over · ' + line + '\nRun Save to put it in the league.';
}

export function liveTapText(kind, setup, before, after, saved) {
  if (after.over) return liveOverText(setup, after, saved);
  const serves = liveFirstName(after.server) + ' serves';
  if (kind === 'Point') return (after.gamePoint ? 'Game point · ' : 'Point · ') + after.call + '\n' + serves;
  if (kind === 'Fault') {
    if (after.servingSide !== before.servingSide) return 'Side out · ' + after.call + '\n' + serves;
    return '2nd server · ' + after.call + '\n' + serves;
  }
  if (kind === 'Undo') return 'Undone · ' + after.call + '\n' + serves;
  return (after.gamePoint ? 'Game point · ' : '') + after.call + '\n' + serves + '\n' + liveScoreLine(setup, after);
}

export function liveSummary(rec, state, text) {
  const live = rec.live;
  const setup = live.setup;
  return {
    ok: true, text, version: rec.version, requestId: live.requestId, format: setup.format,
    sides: { A: liveSideLabel(setup, 'A'), B: liveSideLabel(setup, 'B') },
    players: { A: setup.sideA, B: setup.sideB },
    colors: setup.colors || null,
    scores: state.scores, call: state.call, servingSide: state.servingSide, server: state.server,
    serverNumber: state.serverNumber, gamePoint: state.gamePoint, over: state.over, winner: state.winner,
    rallies: live.events.length, saved: live.saved || null,
  };
}

export function liveFirstServer(state) {
  return liveFirstName(state.server);
}
