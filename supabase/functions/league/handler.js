// The league backend's actions (Phase 10): the same requests and the same
// answers as Code.gs's doGet/doPost, so the site, the watch app and the
// Shortcut only change the URL they call.
//
//   GET  ?action=getLeaderboard ...           reads, no passcode
//   POST {"action":"logGame", "passcode":...} writes
//
// Errors come back as { error } (with `text` for watch actions), never as an
// HTTP error, exactly like the Apps Script web app.
//
// createHandler({ store, env, now, sleep }) returns handle({ method, params, body }).
// store: store-pg.js (Supabase) or store-memory.js (tests).

import * as C from './core.js';

const LIVE_WAIT_MAX_MS = 5000;
const LIVE_WAIT_STEP_MS = 100;
const LIVE_EXPIRY_MS = 6 * 60 * 60 * 1000; // the old cache's 6 hours
const REQUEST_RESULT_MS = 10 * 60 * 1000;
// Passcode try limit (Phase 9b): 5 wrong passcodes from one network address
// within 10 minutes refuses every passcode from that address for 2 minutes.
// The right passcode clears the count. Addresses are kept only as a hash.
const TRY_LIMIT = 5;
const TRY_WINDOW_MS = 10 * 60 * 1000;
const TRY_LOCK_MS = 2 * 60 * 1000;
const TRY_DAY_MS = 24 * 60 * 60 * 1000;
const TOO_MANY_TRIES = 'Too many wrong passcode tries. Wait 2 minutes, then try again.';

export function createHandler({ store, env, now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const getEnv = (k) => (typeof env === 'function' ? env(k) : env[k]);

  // ---- Passcodes (Edge Function secrets ADMIN_PASSCODE, SCORER_PASSCODE) ----

  function sameSecret(a, b) {
    const x = String(a == null ? '' : a);
    const y = String(b == null ? '' : b);
    let diff = x.length ^ y.length;
    for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
    return diff === 0;
  }

  function passcodeRole(passcode) {
    const admin = getEnv('ADMIN_PASSCODE');
    if (!admin) C.fail('Admin passcode not configured on the server (Edge Function secret ADMIN_PASSCODE)');
    if (passcode && sameSecret(passcode, admin)) return 'admin';
    const scorer = getEnv('SCORER_PASSCODE');
    if (scorer && passcode && sameSecret(passcode, scorer)) return 'scorer';
    C.fail('Incorrect passcode');
  }

  function checkPasscode(passcode) {
    if (passcodeRole(passcode) !== 'admin') C.fail('Only the league admin can do that.');
  }

  const checkScorer = (passcode) => passcodeRole(passcode);

  // ---- Passcode try limit ----

  // A hash of the network address, salted with the admin passcode so the
  // stored value can't be turned back into an address. Changing the admin
  // passcode starts every count over, which is fine.
  async function clientKeyOf(client) {
    const data = new TextEncoder().encode(String(getEnv('ADMIN_PASSCODE') || '') + '|' + String(client));
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  }

  // Milliseconds left on this address's lock, or 0. `tries` is newest first.
  function lockLeftMs(tries, nowMs) {
    const recent = tries.filter((t) => nowMs - t < TRY_WINDOW_MS);
    if (recent.length < TRY_LIMIT) return 0;
    return Math.max(0, TRY_LOCK_MS - (nowMs - recent[0]));
  }

  function matchesAnyPasscode(passcode) {
    const admin = getEnv('ADMIN_PASSCODE');
    const scorer = getEnv('SCORER_PASSCODE');
    return Boolean(passcode && ((admin && sameSecret(passcode, admin)) || (scorer && sameSecret(passcode, scorer))));
  }

  // Runs before every write. Only a passcode that was sent and matches
  // neither passcode counts as a wrong try; leaving it out doesn't.
  // Without a client (tests that don't ask for it) there's no limit.
  async function gatePasscode(passcode, client) {
    if (!client || !store.passcodeTries) return;
    const key = await clientKeyOf(client);
    const nowMs = now().getTime();
    const tries = await store.passcodeTries(key, nowMs - TRY_WINDOW_MS);
    if (lockLeftMs(tries, nowMs) > 0) C.fail(TOO_MANY_TRIES);
    if (!passcode) return;
    if (matchesAnyPasscode(passcode)) {
      if (tries.length) await store.clearPasscodeTries(key);
      return;
    }
    await store.addPasscodeTry(key, nowMs, nowMs - 2 * TRY_DAY_MS);
    // Read again after saving this try, so wrong tries sent all at once see
    // each other and can't slip past the limit together.
    const after = await store.passcodeTries(key, nowMs - TRY_WINDOW_MS);
    if (lockLeftMs(after.length ? after : [nowMs].concat(tries), nowMs) > 0) C.fail(TOO_MANY_TRIES);
  }

  // ---- Reads ----

  async function getLeaderboardFrom(tx) {
    const [players, games] = await Promise.all([tx.players(), tx.games()]);
    return C.leaderboard(players, games);
  }

  async function getGames(tx, limit) {
    const [games, summary] = await Promise.all([tx.games(), tx.rallySummary()]);
    let list = games.slice().reverse();
    if (limit) list = list.slice(0, limit);
    list.forEach((g) => {
      const s = summary[g.GameId];
      g.RallyCount = s ? s.count : 0;
      g.DurationSec = s ? s.durationSec : '';
    });
    return list;
  }

  async function getLeagueName(tx) {
    const s = await tx.settings();
    return { name: s.name || '', duprAnchor: s.duprAnchor || null };
  }

  async function getBrackets(tx) {
    const list = (await tx.brackets()).filter((r) => r.Status !== 'removed').map((r) => {
      const data = r.Data || {};
      return {
        id: r.BracketId, name: r.Name, status: r.Status, version: Number(r.Version) || 1,
        updatedAt: r.UpdatedAt, format: data.format || '', entrants: (data.entrants || []).length,
        createdAt: data.createdAt || '', counts: data.counts !== false,
      };
    });
    list.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return { brackets: list };
  }

  function findBracket(rows, id) {
    const r = rows.filter((x) => String(x.BracketId) === String(id) && x.Status !== 'removed')[0];
    if (!r) C.fail('Bracket not found: ' + id);
    return r;
  }

  async function getBracket(tx, id) {
    const r = findBracket(await tx.brackets(), id);
    if (!r.Data) C.fail('This bracket’s saved data can’t be read');
    return { id: r.BracketId, version: Number(r.Version) || 1, updatedAt: r.UpdatedAt, bracket: r.Data };
  }

  function publicTeam(t) {
    return { TeamId: String(t.TeamId), Player1: String(t.Player1), Player2: String(t.Player2), Name: String(t.Name || ''), Color: String(t.Color || ''), CreatedAt: String(t.CreatedAt || '') };
  }

  async function getTeams(tx) {
    return { teams: (await tx.teams()).filter((t) => t.Archived !== true).map(publicTeam) };
  }

  async function getGameRallies(tx, gameId) {
    if (!gameId) C.fail('Missing gameId');
    return { gameId, rallies: await tx.gameRallies(gameId) };
  }

  // ---- Writes (run inside store.write: one transaction, one at a time) ----

  async function recomputeAndSave(tx, players, games) {
    const result = C.recomputeAllStats(players, games);
    await tx.saveStats(result.stats);
    await tx.saveGameRatings(result.games);
    players.forEach((p) => {
      const s = result.stats[p.Name];
      if (s) Object.assign(p, s);
    });
    return result.games;
  }

  async function logGame(tx, date, format, sideAPlayers, sideBPlayers, scoreA, scoreB, rallies) {
    const scores = C.validateGameInput(format, sideAPlayers, sideBPlayers, scoreA, scoreB);
    const rallyRows = C.validateRallies(rallies, format, sideAPlayers, sideBPlayers, scores);
    const [players, games] = await Promise.all([tx.players(), tx.games()]);
    const sideAObjs = sideAPlayers.map((n) => C.findPlayerByName(players, n));
    const sideBObjs = sideBPlayers.map((n) => C.findPlayerByName(players, n));
    sideAObjs.concat(sideBObjs).forEach((p) => {
      if (p.Archived === true) C.fail(p.Name + ' is archived and can\'t be added to a new game');
    });
    const gameId = await tx.nextGameId();
    const row = {
      GameId: gameId, Date: C.parseGameDate(date, now()).toISOString(), Format: format,
      SideA_Player1: sideAPlayers[0] || '', SideA_Player2: sideAPlayers[1] || '',
      SideB_Player1: sideBPlayers[0] || '', SideB_Player2: sideBPlayers[1] || '',
      ScoreA: scores.scoreA, ScoreB: scores.scoreB, Winner: '',
      EloDeltaA: 0, EloDeltaB: 0, EloDeltaA1: 0, EloDeltaA2: '', EloDeltaB1: 0, EloDeltaB2: '',
    };
    await tx.addGame(row);
    if (rallyRows) await tx.addRallies(gameId, rallyRows);
    games.push(row);
    const saved = await recomputeAndSave(tx, players, games);
    return { game: saved.filter((g) => g.GameId === gameId)[0], leaderboard: C.leaderboard(players, saved) };
  }

  async function logGameOnce(tx, requestId, run) {
    const key = requestId ? 'logGame:' + requestId : '';
    if (key) {
      const cached = await tx.requestResult(key, REQUEST_RESULT_MS);
      if (cached) return cached;
    }
    const result = await run();
    if (key) await tx.saveRequestResult(key, result);
    return result;
  }

  async function editGame(tx, body) {
    checkPasscode(body.passcode);
    const sideAPlayers = body.sideAPlayers;
    const sideBPlayers = body.sideBPlayers;
    const scores = C.validateGameInput(body.format, sideAPlayers, sideBPlayers, body.scoreA, body.scoreB);
    const [players, games] = await Promise.all([tx.players(), tx.games()]);
    sideAPlayers.concat(sideBPlayers).forEach((n) => C.findPlayerByName(players, n));
    const game = games.filter((g) => g.GameId === body.gameId)[0];
    if (!game) C.fail('Game not found: ' + body.gameId);
    // A live-scored game's rally log only describes the game as played: a new
    // date keeps it, new players or a new score drop it.
    const before = [game.Format, game.SideA_Player1, game.SideA_Player2, game.SideB_Player1, game.SideB_Player2, game.ScoreA, game.ScoreB];
    const after = [body.format, sideAPlayers[0] || '', sideAPlayers[1] || '', sideBPlayers[0] || '', sideBPlayers[1] || '', scores.scoreA, scores.scoreB];
    const changed = before.some((v, i) => String(v) !== String(after[i]));
    const ralliesDropped = changed ? (await tx.deleteRallies(body.gameId)) > 0 : false;
    Object.assign(game, {
      Date: C.parseGameDate(body.date, now()).toISOString(), Format: body.format,
      SideA_Player1: after[1], SideA_Player2: after[2], SideB_Player1: after[3], SideB_Player2: after[4],
      ScoreA: scores.scoreA, ScoreB: scores.scoreB,
    });
    await tx.updateGame(game);
    const saved = await recomputeAndSave(tx, players, games);
    return { game: saved.filter((g) => g.GameId === body.gameId)[0], leaderboard: C.leaderboard(players, saved), ralliesDropped };
  }

  async function deleteGame(tx, body) {
    checkPasscode(body.passcode);
    const [players, games] = await Promise.all([tx.players(), tx.games()]);
    const i = games.findIndex((g) => g.GameId === body.gameId);
    if (i === -1) C.fail('Game not found: ' + body.gameId);
    await tx.deleteGame(body.gameId); // its rallies go with it
    games.splice(i, 1);
    const saved = await recomputeAndSave(tx, players, games);
    return { deleted: { GameId: body.gameId }, leaderboard: C.leaderboard(players, saved) };
  }

  async function addPlayer(tx, rawName) {
    const name = C.cleanPlayerName(rawName);
    const players = await tx.players();
    const duplicate = players.filter((p) => String(p.Name).toLowerCase() === name.toLowerCase())[0];
    if (duplicate) C.fail('A player named ' + duplicate.Name + ' already exists');
    const newId = C.nextLegacyId('p', players.map((p) => p.PlayerId));
    const row = { PlayerId: newId, Name: name, Elo: C.STARTING_ELO, GamesPlayed: 0, Wins: 0, Losses: 0, Archived: false };
    await tx.addPlayer(row);
    return row;
  }

  async function setPlayerArchived(tx, playerId, archived) {
    const target = (await tx.players()).filter((p) => p.PlayerId === playerId)[0];
    if (!target) C.fail('Player not found: ' + playerId);
    await tx.setPlayerArchived(playerId, archived);
    return { PlayerId: playerId, Archived: archived };
  }

  function findTeam(teams, teamId) {
    const t = teams.filter((x) => String(x.TeamId) === String(teamId) && x.Archived !== true)[0];
    if (!t) C.fail('Team not found: ' + teamId);
    return t;
  }

  async function addTeam(tx, body) {
    const players = (await tx.players()).filter((p) => p.Archived !== true);
    const a = C.findPlayerByName(players, body.player1);
    const b = C.findPlayerByName(players, body.player2);
    if (a.Name === b.Name) C.fail('Pick two different players');
    const name = C.cleanTeamName(body.name);
    const color = C.cleanTeamColor(body.color);
    const teams = await tx.teams();
    const key = C.teamPairKey(a.Name, b.Name);
    const dup = teams.filter((t) => t.Archived !== true && C.teamPairKey(t.Player1, t.Player2) === key)[0];
    if (dup) C.fail((dup.Name || (dup.Player1 + ' & ' + dup.Player2)) + ' is already a team');
    const pair = [a.Name, b.Name].sort();
    const row = { TeamId: C.nextLegacyId('t', teams.map((t) => t.TeamId)), Player1: pair[0], Player2: pair[1], Name: name, Color: color, CreatedAt: now().toISOString(), Archived: false };
    await tx.addTeam(row);
    return { team: publicTeam(row) };
  }

  async function updateTeam(tx, body) {
    const t = findTeam(await tx.teams(), body.teamId);
    t.Name = C.cleanTeamName(body.name);
    t.Color = C.cleanTeamColor(body.color);
    await tx.updateTeam(t);
    return { team: publicTeam(t) };
  }

  async function removeTeam(tx, body) {
    const t = findTeam(await tx.teams(), body.teamId);
    await tx.archiveTeam(t.TeamId);
    return { TeamId: String(t.TeamId), Archived: true };
  }

  async function createBracket(tx, data) {
    const clean = C.cleanBracketData(data);
    const rows = await tx.brackets();
    const id = C.nextLegacyId('b', rows.map((r) => r.BracketId));
    const at = now().toISOString();
    await tx.addBracket({ BracketId: id, Name: clean.data.name, Status: clean.data.status, Version: 1, UpdatedAt: at, Data: clean.data });
    return { id, version: 1, updatedAt: at, bracket: clean.data };
  }

  async function updateBracket(tx, id, version, data, role) {
    const r = findBracket(await tx.brackets(), id);
    if (Number(r.Version) !== Number(version)) C.fail('This bracket changed on another phone. Reload it and try again.');
    const clean = C.cleanBracketData(data);
    if (role === 'scorer') C.assertOnlyAddsResults(r.Data, clean.data);
    const next = (Number(r.Version) || 1) + 1;
    const at = now().toISOString();
    await tx.updateBracket({ BracketId: r.BracketId, Name: clean.data.name, Status: clean.data.status, Version: next, UpdatedAt: at, Data: clean.data });
    return { id: r.BracketId, version: next, updatedAt: at, bracket: clean.data };
  }

  async function removeBracket(tx, id) {
    const r = findBracket(await tx.brackets(), id);
    await tx.setBracketStatus(r.BracketId, 'removed');
    return { id: r.BracketId, removed: true };
  }

  async function setDuprAnchor(tx, player, rating) {
    const name = String(player || '').trim();
    if (!name) {
      await tx.setSettings({ duprAnchor: null });
      return { duprAnchor: null };
    }
    const value = Number(rating);
    if (!isFinite(value) || value < 2 || value > 8) C.fail('A DUPR rating is between 2.000 and 8.000');
    if (!(await tx.players()).some((p) => p.Name === name)) C.fail('Player not found: ' + name);
    const anchor = { player: name, rating: Math.round(value * 1000) / 1000 };
    await tx.setSettings({ duprAnchor: anchor });
    return { duprAnchor: anchor };
  }

  async function setLeagueName(tx, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) C.fail('League name can\'t be empty');
    if (trimmed.length > 60) C.fail('Keep the league name to 60 characters or fewer');
    await tx.setSettings({ name: trimmed });
    return { name: trimmed };
  }

  // ---- Live game (one slot per court; court 1 for now) ----

  function freshRecord(rec) {
    if (!rec || !rec.live) return null;
    const t = Date.parse(rec.updatedAt || '');
    if (t && now().getTime() - t > LIVE_EXPIRY_MS) return null;
    return rec;
  }

  async function getLive(since, court) {
    if (since) {
      const start = Date.now();
      while (Date.now() - start < LIVE_WAIT_MAX_MS) {
        const v = await store.read((tx) => tx.liveVersion(court));
        if ((v || 'none') !== since) break;
        await sleep(LIVE_WAIT_STEP_MS);
      }
    }
    const rec = freshRecord(await store.read((tx) => tx.liveRecord(court)));
    return rec || { live: null, updatedAt: null, version: 'none' };
  }

  async function storeLive(tx, court, live) {
    const at = now();
    const version = at.getTime() + '-' + Math.floor(Math.random() * 1e6);
    const record = { live, updatedAt: at.toISOString(), version };
    if (JSON.stringify(record).length > C.LIVE_MAX_CHARS) C.fail('Live update is too large to share');
    await tx.putLive(court, record);
    return version;
  }

  async function pushLive(live, baseVersion, fresh, court) {
    const checked = fresh || (baseVersion !== undefined && baseVersion !== null && baseVersion !== '');
    return store.live(court, async (tx) => {
      if (checked && !fresh) {
        const current = freshRecord(await tx.liveRecord(court));
        if (current && current.live && current.version !== String(baseVersion)) {
          return { ok: false, conflict: true, current };
        }
      }
      if (!live) {
        await tx.clearLive(court);
        return { ok: true, cleared: true };
      }
      if (!live.setup || !Array.isArray(live.events)) C.fail('Live update is missing the game setup or events');
      return { ok: true, version: await storeLive(tx, court, live) };
    });
  }

  async function liveTap(tap, tapId, court) {
    if (C.LIVE_TAPS.indexOf(tap) === -1) C.fail('Tap must be Point, Fault, Undo, Score, Save or Rematch.');
    return store.live(court, async (tx) => {
      let rec = freshRecord(await tx.liveRecord(court));
      if (!rec || !rec.live) C.fail('No live game right now. Start one on the phone.');
      const live = rec.live;
      const before = C.liveReplay(live.setup, live.events);
      const id = C.cleanRequestId(tapId);
      if (tap === 'Score' || (id && (live.tapIds || []).indexOf(id) !== -1)) {
        return C.liveSummary(rec, before, before.over ? C.liveOverText(live.setup, before, live.saved) : C.liveTapText('Score', live.setup, before, before));
      }
      if (live.saved) C.fail('This game is already saved. Run Rematch or start the next one on the phone.');
      if (tap === 'Undo') {
        if (!live.events.length) C.fail('Nothing to undo yet.');
        live.events.pop();
      } else {
        if (before.over) return C.liveSummary(rec, before, C.liveOverText(live.setup, before, null));
        live.events.push({ result: tap, at: now().getTime(), by: 'watch' });
      }
      if (id) live.tapIds = (live.tapIds || []).concat([id]).slice(-20);
      const after = C.liveReplay(live.setup, live.events);
      rec = { live, version: await storeLive(tx, court, live) };
      return C.liveSummary(rec, after, C.liveTapText(tap, live.setup, before, after, null));
    });
  }

  async function liveSave(court) {
    let rec = freshRecord(await store.read((tx) => tx.liveRecord(court)));
    if (!rec || !rec.live) C.fail('No live game to save.');
    const live = rec.live;
    const setup = live.setup;
    const state = C.liveReplay(setup, live.events);
    if (live.saved) return C.liveSummary(rec, state, C.liveOverText(setup, state, live.saved));
    if (!state.over) C.fail('The game isn\'t over yet (' + state.call + ').');
    if (setup.bracket) C.fail('Bracket games save from the phone, so the bracket updates too.');
    const result = await store.write((tx) => logGameOnce(tx, C.cleanRequestId(live.requestId), () => {
      const rallies = state.rallies.map((r) => ({ servingSide: r.servingSide, server: r.server, serverNumber: r.serverNumber, result: r.result, scoreA: r.scoreA, scoreB: r.scoreB, elapsedSec: r.elapsedSec }));
      return logGame(tx, new Date(Number(setup.startedAt) || now().getTime()).toISOString(), setup.format, setup.sideA, setup.sideB, state.scores.A, state.scores.B, rallies);
    }));
    const saved = { gameId: result.game.GameId, deltaA: result.game.EloDeltaA, deltaB: result.game.EloDeltaB, by: 'watch' };
    await store.live(court, async (tx) => {
      const current = await tx.liveRecord(court);
      if (current && current.live && current.live.requestId === live.requestId) {
        current.live.saved = saved;
        rec = { live: current.live, version: await storeLive(tx, court, current.live) };
      } else {
        live.saved = saved;
      }
    });
    return C.liveSummary(rec, state, C.liveOverText(setup, state, saved));
  }

  async function liveRematch(court) {
    const players = await store.read((tx) => tx.players()).catch(() => null);
    return store.live(court, async (tx) => {
      const rec = freshRecord(await tx.liveRecord(court));
      if (!rec || !rec.live) C.fail('No game to rematch. Start one on the phone.');
      const prev = rec.live;
      const prevState = C.liveReplay(prev.setup, prev.events);
      if (!prev.saved) C.fail(prevState.over ? 'Save this game first (run Save).' : 'This game is still going (' + prevState.call + ').');
      const s = prev.setup;
      const setup = {
        format: s.format, sideA: s.sideB.slice(), sideB: s.sideA.slice(),
        firstServingSide: prevState.winner === 'A' ? 'A' : 'B',
        target: s.target, from: 'watch', startedAt: now().getTime(),
      };
      if (s.colors) setup.colors = { A: s.colors.B, B: s.colors.A };
      if (s.teams) setup.teams = { A: s.teams.B || null, B: s.teams.A || null };
      if (players) {
        const elo = {};
        players.forEach((p) => { elo[p.Name] = Number(p.Elo) || 1000; });
        const avg = (names) => names.reduce((t, n) => t + (elo[n] || 1000), 0) / names.length;
        setup.oddsA = C.predictedWinProbability(avg(setup.sideA), avg(setup.sideB));
      } else {
        setup.oddsA = null;
      }
      const live = { requestId: crypto.randomUUID(), setup, events: [], saved: null };
      const next = { live, version: await storeLive(tx, court, live) };
      const state = C.liveReplay(setup, []);
      return C.liveSummary(next, state, 'Rematch · ' + C.liveSideLabel(setup, 'A') + ' vs ' + C.liveSideLabel(setup, 'B') + '\n' + C.liveFirstServer(state) + ' serves first · ' + state.call);
    });
  }

  // ---- Routing ----

  function courtOf(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 1;
  }

  async function doGet(params) {
    const action = params.action;
    const court = courtOf(params.court);
    switch (action) {
      case 'getPlayers': return store.read((tx) => tx.players());
      case 'getLeaderboard': return store.read(getLeaderboardFrom);
      case 'getGames': return store.read((tx) => getGames(tx, params.limit ? parseInt(params.limit, 10) : null));
      case 'getPlayerStats': return store.read(async (tx) => {
        const [players, games] = await Promise.all([tx.players(), tx.games()]);
        return C.playerStats(params.name, players, games);
      });
      case 'getLogGameData': return store.read(async (tx) => ({ players: await tx.players(), games: await getGames(tx, null) }));
      case 'getSetupStatus': return store.read(async (tx) => {
        const [players, games, rallyCount] = await Promise.all([tx.players(), tx.games(), tx.rallyCount()]);
        return { ok: true, playerCount: players.length, gameCount: games.length, rallyCount };
      });
      case 'getLeagueName': return store.read(getLeagueName);
      case 'getCalibrationRecommendations': return store.read(async (tx) => {
        const [players, games] = await Promise.all([tx.players(), tx.games()]);
        return C.calibrationRecommendations(players, games, now());
      });
      case 'getGameRallies': return store.read((tx) => getGameRallies(tx, params.gameId));
      case 'getLive': return getLive(params.since, court);
      case 'getTeams': return store.read(getTeams);
      case 'getBrackets': return store.read(getBrackets);
      case 'getBracket': return store.read((tx) => getBracket(tx, params.id));
      default: return { error: 'Unknown action: ' + action };
    }
  }

  async function doPost(body, client) {
    const action = body.action;
    await gatePasscode(body.passcode, client);
    const court = courtOf(body.court);
    // Live actions skip the league write lock, so a watch tap never queues
    // behind a slow save (Code.gs: live lock vs script lock).
    if (action === 'pushLive') {
      checkScorer(body.passcode);
      return pushLive(body.live, body.baseVersion, body.fresh, court);
    }
    const watchSave = action === 'liveTap' && body.tap === 'Save';
    if (!watchSave && (action === 'liveTap' || action === 'liveRematch')) {
      checkScorer(body.passcode);
      const rematch = action === 'liveRematch' || body.tap === 'Rematch';
      return rematch ? liveRematch(court) : liveTap(body.tap, body.tapId, court);
    }
    if (action === 'liveSave' || watchSave) {
      checkScorer(body.passcode);
      return liveSave(court);
    }
    switch (action) {
      case 'verifyAdmin': {
        const role = passcodeRole(body.passcode);
        if (role !== 'admin' || !client || !store.wrongPasscodeTries) return { ok: true, role };
        // Only the admin sees how many wrong tries came in over the last day.
        return { ok: true, role, wrongTriesToday: await store.wrongPasscodeTries(now().getTime() - TRY_DAY_MS) };
      }
      case 'setDuprAnchor': checkPasscode(body.passcode); return store.write((tx) => setDuprAnchor(tx, body.player, body.rating));
      case 'createBracket': checkPasscode(body.passcode); return store.write((tx) => createBracket(tx, body.bracket));
      case 'updateBracket': {
        const role = checkScorer(body.passcode);
        return store.write((tx) => updateBracket(tx, body.id, body.version, body.bracket, role));
      }
      case 'removeBracket': checkPasscode(body.passcode); return store.write((tx) => removeBracket(tx, body.id));
      case 'addTeam': checkPasscode(body.passcode); return store.write((tx) => addTeam(tx, body));
      case 'updateTeam': checkPasscode(body.passcode); return store.write((tx) => updateTeam(tx, body));
      case 'removeTeam': checkPasscode(body.passcode); return store.write((tx) => removeTeam(tx, body));
      case 'addPlayer': checkPasscode(body.passcode); return store.write((tx) => addPlayer(tx, body.name));
      case 'archivePlayer': checkPasscode(body.passcode); return store.write((tx) => setPlayerArchived(tx, body.playerId, true));
      case 'unarchivePlayer': checkPasscode(body.passcode); return store.write((tx) => setPlayerArchived(tx, body.playerId, false));
      case 'logGame':
        checkScorer(body.passcode);
        return store.write((tx) => logGameOnce(tx, C.cleanRequestId(body.requestId), () => logGame(tx, body.date, body.format, body.sideAPlayers, body.sideBPlayers, body.scoreA, body.scoreB, body.rallies)));
      case 'editGame': return store.write((tx) => editGame(tx, body));
      case 'deleteGame': return store.write((tx) => deleteGame(tx, body));
      case 'setLeagueName': checkPasscode(body.passcode); return store.write((tx) => setLeagueName(tx, body.name));
      case 'setupSheet':
        if (getEnv('ADMIN_PASSCODE')) checkPasscode(body.passcode);
        C.fail('Nothing to fix — all tabs already look correct.');
        break;
      case 'recomputeRatings':
        checkPasscode(body.passcode);
        return store.write(async (tx) => {
          const [players, games] = await Promise.all([tx.players(), tx.games()]);
          const saved = await recomputeAndSave(tx, players, games);
          return { ok: true, leaderboard: C.leaderboard(players, saved), calibration: C.calibrationRecommendations(players, saved, now()) };
        });
      default: return { error: 'Unknown action: ' + action };
    }
  }

  const WATCH_ACTIONS = ['liveTap', 'liveSave', 'liveRematch'];

  // Database errors (they carry a Postgres severity) stay in the logs; the
  // person gets a plain message. Every rule-check message is shown as is.
  function messageOf(err) {
    if (err && err.severity) {
      console.error(err);
      return 'The league server hit a problem. Try again in a moment.';
    }
    return (err && err.message) || String(err);
  }

  return async function handle({ method, params = {}, body = '', client = '' }) {
    if (method === 'GET') {
      try {
        return await doGet(params);
      } catch (err) {
        return { error: messageOf(err) };
      }
    }
    let parsed = null;
    try { parsed = typeof body === 'string' ? JSON.parse(body) : body; } catch (e) { parsed = null; }
    if (!parsed || typeof parsed !== 'object') return { error: 'Send the request as JSON' };
    try {
      return await doPost(parsed, client);
    } catch (err) {
      const message = messageOf(err);
      if (parsed.action === 'liveSave' || (parsed.action === 'liveTap' && parsed.tap === 'Save')) return { error: message, text: 'Not saved: ' + message };
      if (WATCH_ACTIONS.indexOf(parsed.action) !== -1) return { error: message, text: message };
      return { error: message };
    }
  };
}
