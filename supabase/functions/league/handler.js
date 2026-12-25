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
// createHandler({ store, env, now, sleep, auth }) returns handle({ method, params, body }).
// store: store-pg.js (Supabase) or store-memory.js (tests).
// auth (Phase 17, player sign-in): Supabase Auth, called from index.ts; tests
// pass a fake. Players sign in with a 6-digit email code, and a request can
// carry their sign-in (`session`) instead of a passcode. The passcodes keep
// working exactly as before.

import * as C from './core.js';
import * as P from './push.js';

// Phase 19: a signed-in member's role in a league (owner/admin -> 'admin',
// scorer -> 'scorer'), set on the request body by platform.js after it has
// checked the member and the league's plan. Works like the passcodes.
export const ACTOR = Symbol.for('pickleballers.actorRole');

const LIVE_WAIT_MAX_MS = 5000;
const LIVE_WAIT_STEP_MS = 100;
const LIVE_EXPIRY_MS = 6 * 60 * 60 * 1000; // the old cache's 6 hours
// Phase 31: a phone whose Save never got an answer can send it again a week
// later (it keeps the game until then), so its receipt number stays known for
// 30 days. It was 10 minutes, and after that the same game counted twice.
const REQUEST_RESULT_MS = 30 * 24 * 60 * 60 * 1000;
// Passcode try limit (Phase 9b): 5 wrong passcodes from one network address
// within 10 minutes refuses every passcode from that address for 2 minutes.
// The right passcode clears the count. Addresses are kept only as a hash.
const TRY_LIMIT = 5;
const TRY_WINDOW_MS = 10 * 60 * 1000;
const TRY_LOCK_MS = 2 * 60 * 1000;
const TRY_DAY_MS = 24 * 60 * 60 * 1000;
const TOO_MANY_CODE_TRIES = 'Too many wrong tries. Wait 2 minutes, then try again.';
const TOO_MANY_TRIES = 'Too many wrong passcode tries. Wait 2 minutes, then try again.';
// Player accounts (Phase 17).
const INVITE_DAYS = 7;
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const PLAYER_UNDO_MS = 15 * 60 * 1000; // a player can undo their own game for 15 minutes
const PLAYER_GAMES_DAYS = 30; // how far back the admin's "Added by players" list goes
const LEAGUE_TIME_ZONE = 'America/Chicago'; // check-ins count for the league's day (platform.js sends the league's own zone)
const SIGN_IN_AGAIN = 'Your sign-in has run out. Sign in again.';
// Same words as auth-supabase.js, so an unknown username and a wrong
// password look alike.
const LOGIN_DIDNT_WORK = 'That username or password didn’t work. Check them, or sign in with an email code instead.';

// notify (Phase 18d): called with a push notice after a game is saved or a
// live game starts; index.ts sends it in the background (push.js). Optional.
export function createHandler({ store, env, now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), auth = null, notify = null }) {
  const getEnv = (k) => (typeof env === 'function' ? env(k) : env[k]);

  // What a finished write was about, keyed by its answer (Phase 25): the game
  // before and after, a player's or team's name, and which passcode did it.
  // platform.js reads it for the activity log; the answer itself never
  // changes. A retried Save gets its first answer back, with nothing here, so
  // it isn't logged twice.
  const facts = new WeakMap();
  const about = (result, what) => {
    facts.set(result, { ...(facts.get(result) || {}), ...what });
    return result;
  };
  const gameFacts = (g) => ({ SideA_Player1: g.SideA_Player1, SideA_Player2: g.SideA_Player2, SideB_Player1: g.SideB_Player1, SideB_Player2: g.SideB_Player2, ScoreA: g.ScoreA, ScoreB: g.ScoreB });

  // ---- Passcodes (Edge Function secrets ADMIN_PASSCODE, SCORER_PASSCODE) ----

  function sameSecret(a, b) {
    const x = String(a == null ? '' : a);
    const y = String(b == null ? '' : b);
    let diff = x.length ^ y.length;
    for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
    return diff === 0;
  }

  // `who` is the request body (or, from older callers, the passcode itself).
  // A body the platform layer (platform.js) has marked with a member's role
  // acts with that role; only server code can set it (a Symbol never comes
  // from JSON).
  function passcodeRole(who) {
    if (who && typeof who === 'object') {
      if (who[ACTOR]) return who[ACTOR];
      who = who.passcode;
    }
    const passcode = who;
    const admin = getEnv('ADMIN_PASSCODE');
    if (!admin) C.fail('Admin passcode not configured on the server (Edge Function secret ADMIN_PASSCODE)');
    if (passcode && sameSecret(passcode, admin)) return 'admin';
    const scorer = getEnv('SCORER_PASSCODE');
    if (scorer && passcode && sameSecret(passcode, scorer)) return 'scorer';
    C.fail('Incorrect passcode');
  }

  function checkPasscode(who) {
    if (passcodeRole(who) !== 'admin') C.fail('Only the league admin can do that.');
  }

  const checkScorer = (who) => passcodeRole(who);

  // ---- Passcode try limit ----

  // A hash of the network address, salted with the admin passcode so the
  // stored value can't be turned back into an address. Changing the admin
  // passcode starts every count over, which is fine.
  async function clientKeyOf(client) {
    const data = new TextEncoder().encode(String(getEnv('ADMIN_PASSCODE') || '') + '|' + C.networkOf(client));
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
    const game = saved.filter((g) => g.GameId === gameId)[0];
    return about({ game, leaderboard: C.leaderboard(players, saved) }, { game: gameFacts(game) });
  }

  async function logGameOnce(tx, requestId, run) {
    const key = requestId ? 'logGame:' + requestId : '';
    if (key) {
      const cached = await tx.requestResult(key, REQUEST_RESULT_MS);
      if (cached) return cached.leaderboard ? cached : { ...cached, leaderboard: await getLeaderboardFrom(tx) };
    }
    const result = await run();
    // Only the game is kept; the standings are read again if they're needed.
    if (key) await tx.saveRequestResult(key, { game: result.game });
    return result;
  }

  async function editGame(tx, body) {
    checkPasscode(body);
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
    const was = gameFacts(game);
    const ralliesDropped = changed ? (await tx.deleteRallies(body.gameId)) > 0 : false;
    Object.assign(game, {
      Date: C.parseGameDate(body.date, now()).toISOString(), Format: body.format,
      SideA_Player1: after[1], SideA_Player2: after[2], SideB_Player1: after[3], SideB_Player2: after[4],
      ScoreA: scores.scoreA, ScoreB: scores.scoreB,
    });
    await tx.updateGame(game);
    const saved = await recomputeAndSave(tx, players, games);
    const edited = saved.filter((g) => g.GameId === body.gameId)[0];
    return about({ game: edited, leaderboard: C.leaderboard(players, saved), ralliesDropped }, { before: was, game: gameFacts(edited) });
  }

  async function deleteGame(tx, body) {
    checkPasscode(body);
    return deleteGameById(tx, body.gameId);
  }

  async function deleteGameById(tx, gameId) {
    const [players, games] = await Promise.all([tx.players(), tx.games()]);
    const i = games.findIndex((g) => g.GameId === gameId);
    if (i === -1) C.fail('Game not found: ' + gameId);
    await tx.deleteGame(gameId); // its rallies go with it
    const gone = gameFacts(games[i]);
    games.splice(i, 1);
    const saved = await recomputeAndSave(tx, players, games);
    return about({ deleted: { GameId: gameId }, leaderboard: C.leaderboard(players, saved) }, { game: gone });
  }

  async function addPlayer(tx, rawName) {
    const name = C.cleanPlayerName(rawName);
    const players = await tx.players();
    const duplicate = players.filter((p) => String(p.Name).toLowerCase() === name.toLowerCase())[0];
    if (duplicate) C.fail('A player named ' + duplicate.Name + ' already exists');
    const newId = C.nextLegacyId('p', players.map((p) => p.PlayerId));
    const row = { PlayerId: newId, Name: name, Elo: C.STARTING_ELO, GamesPlayed: 0, Wins: 0, Losses: 0, Archived: false };
    await tx.addPlayer(row);
    return about(row, { name });
  }

  async function setPlayerArchived(tx, playerId, archived) {
    const target = (await tx.players()).filter((p) => p.PlayerId === playerId)[0];
    if (!target) C.fail('Player not found: ' + playerId);
    await tx.setPlayerArchived(playerId, archived);
    return about({ PlayerId: playerId, Archived: archived }, { name: target.Name });
  }

  function findTeam(teams, teamId) {
    const t = teams.filter((x) => String(x.TeamId) === String(teamId) && x.Archived !== true)[0];
    if (!t) C.fail('Team not found: ' + teamId);
    return t;
  }

  const teamLabel = (t) => String(t.Name || '') || t.Player1 + ' & ' + t.Player2;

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
    return about({ team: publicTeam(row) }, { name: teamLabel(row) });
  }

  async function updateTeam(tx, body) {
    const t = findTeam(await tx.teams(), body.teamId);
    t.Name = C.cleanTeamName(body.name);
    t.Color = C.cleanTeamColor(body.color);
    await tx.updateTeam(t);
    return about({ team: publicTeam(t) }, { name: teamLabel(t) });
  }

  async function removeTeam(tx, body) {
    const t = findTeam(await tx.teams(), body.teamId);
    await tx.archiveTeam(t.TeamId);
    return about({ TeamId: String(t.TeamId), Archived: true }, { name: teamLabel(t) });
  }

  async function createBracket(tx, data) {
    const clean = C.cleanBracketData(data);
    const rows = await tx.brackets();
    const id = C.nextLegacyId('b', rows.map((r) => r.BracketId));
    const at = now().toISOString();
    await tx.addBracket({ BracketId: id, Name: clean.data.name, Status: clean.data.status, Version: 1, UpdatedAt: at, Data: clean.data });
    return about({ id, version: 1, updatedAt: at, bracket: clean.data }, { name: clean.data.name });
  }

  async function updateBracket(tx, id, version, data, role) {
    const r = findBracket(await tx.brackets(), id);
    if (Number(r.Version) !== Number(version)) C.fail('This bracket changed on another phone. Reload it and try again.');
    const clean = C.cleanBracketData(data);
    if (role === 'scorer') C.assertOnlyAddsResults(r.Data, clean.data);
    const next = (Number(r.Version) || 1) + 1;
    const at = now().toISOString();
    await tx.updateBracket({ BracketId: r.BracketId, Name: clean.data.name, Status: clean.data.status, Version: next, UpdatedAt: at, Data: clean.data });
    return about({ id: r.BracketId, version: next, updatedAt: at, bracket: clean.data }, { name: clean.data.name, finished: r.Status !== 'done' && clean.data.status === 'done' });
  }

  async function removeBracket(tx, id) {
    const r = findBracket(await tx.brackets(), id);
    await tx.setBracketStatus(r.BracketId, 'removed');
    return about({ id: r.BracketId, removed: true }, { name: r.Name });
  }

  async function setDuprAnchor(tx, player, rating) {
    const name = String(player || '').trim();
    if (!name) {
      await tx.setSettings({ duprAnchor: null });
      return about({ duprAnchor: null }, { name: '' });
    }
    const value = Number(rating);
    if (!isFinite(value) || value < 2 || value > 8) C.fail('A DUPR rating is between 2.000 and 8.000');
    if (!(await tx.players()).some((p) => p.Name === name)) C.fail('Player not found: ' + name);
    const anchor = { player: name, rating: Math.round(value * 1000) / 1000 };
    await tx.setSettings({ duprAnchor: anchor });
    return about({ duprAnchor: anchor }, { name, rating: anchor.rating.toFixed(3) });
  }

  async function setLeagueName(tx, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) C.fail('League name can\'t be empty');
    if (trimmed.length > 60) C.fail('Keep the league name to 60 characters or fewer');
    await tx.setSettings({ name: trimmed });
    return about({ name: trimmed }, { name: trimmed });
  }

  // ---- Player accounts (Phase 17) ----
  // Sign-in goes through this function (not straight to Supabase Auth from
  // the page), so no key is needed in the site and the TEST link signs in to
  // TEST automatically. Nothing here changes what a passcode can do.

  function needAuth() {
    if (!auth) C.fail('Player sign-in isn’t turned on for this league yet.');
    return auth;
  }

  // A wrong sign-in code or invite code counts toward the same kind of limit
  // as a wrong passcode (5 in 10 minutes, then a 2-minute wait), kept apart
  // from the passcode count so a player's typo never locks out a scorer.
  function wrongGuess(message) {
    const err = new Error(message);
    err.wrongGuess = true;
    throw err;
  }

  // `kind` keeps the counts apart: 's' for sign-in and invite codes, 'g' for
  // league codes (platform.js, Phase 31). A passcode's key is a plain hash,
  // which never starts with either letter.
  async function withGuessLimit(client, fn, kind = 's') {
    if (!client || !store.passcodeTries) return fn();
    const key = kind + (await clientKeyOf(client)).slice(0, 31);
    const nowMs = now().getTime();
    if (lockLeftMs(await store.passcodeTries(key, nowMs - TRY_WINDOW_MS), nowMs) > 0) C.fail(TOO_MANY_CODE_TRIES);
    try {
      return await fn();
    } catch (err) {
      if (err && err.wrongGuess) await store.addPasscodeTry(key, nowMs, nowMs - 2 * TRY_DAY_MS);
      throw err;
    }
  }

  function cleanEmail(v) {
    const email = String(v || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) C.fail('Enter a valid email address.');
    return email;
  }

  // The signed-in person behind a request's `session`, or a plain message.
  async function sessionUser(token) {
    if (!token || typeof token !== 'string') C.fail('Sign in first.');
    const user = await needAuth().getUser(token);
    if (!user || !user.id) C.fail(SIGN_IN_AGAIN);
    return user;
  }

  function leagueDay(timeZone) {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || LEAGUE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
  }

  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function cleanInviteCode(v) {
    return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  }

  function newInviteCode() {
    let code = '';
    while (code.length < 10) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      for (const b of bytes) {
        // 248 = 8 * 31: dropping higher bytes keeps every letter equally likely.
        if (b < 248 && code.length < 10) code += INVITE_ALPHABET[b % 31];
      }
    }
    return code;
  }

  async function aboutMe(tx, user, tz) {
    const [player, profile] = await Promise.all([tx.playerOfUser(user.id), tx.profile(user.id)]);
    const here = player ? (await tx.checkIns(leagueDay(tz))).indexOf(player.Name) !== -1 : false;
    return {
      email: user.email || '',
      displayName: profile ? profile.displayName : '',
      username: (await tx.usernameOf(user.id)) || '',
      player: player && player.Archived !== true ? { PlayerId: player.PlayerId, Name: player.Name } : null,
      checkedIn: here,
      day: leagueDay(tz),
    };
  }

  function sessionOut(s) {
    return { accessToken: s.accessToken, refreshToken: s.refreshToken, expiresAt: s.expiresAt };
  }

  async function linkedPlayerOf(tx, user) {
    const player = await tx.playerOfUser(user.id);
    if (!player) C.fail('Your account isn’t linked to a player yet. Ask the league admin for an invite link.');
    if (player.Archived === true) C.fail(player.Name + ' is archived. Ask the league admin.');
    return player;
  }

  async function sendSignInCode(body) {
    const email = cleanEmail(body.email);
    await needAuth().sendCode(email);
    return { ok: true, email };
  }

  async function verifySignInCode(body, tz) {
    const email = cleanEmail(body.email);
    const code = String(body.code || '').replace(/\s/g, '');
    if (!/^[0-9]{6,10}$/.test(code)) C.fail('Enter the code from the email.');
    const s = await needAuth().verifyCode(email, code);
    return { session: sessionOut(s), me: await store.read((tx) => aboutMe(tx, s.user, tz)) };
  }

  // Phase 17c: usernames and passwords. A player makes a password after
  // signing in once with an email code (which proves the email is theirs),
  // then signs in with their username or email and that password. Supabase
  // Auth keeps the password; the league only keeps the username.
  function cleanUsername(v) {
    const name = String(v || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,20}$/.test(name)) {
      C.fail('Usernames are 3 to 20 letters or numbers, and may use . _ or -.');
    }
    return name;
  }

  function cleanPassword(v) {
    const password = String(v == null ? '' : v);
    if (password.length < 8) C.fail('Use at least 8 characters for your password.');
    if (password.length > 72) C.fail('Keep your password to 72 characters or fewer.');
    return password;
  }

  async function setLogin(body) {
    const user = await sessionUser(body.session);
    const username = cleanUsername(body.username);
    const password = cleanPassword(body.password);
    const holder = await store.read((tx) => tx.userByUsername(username));
    if (holder && holder.userId !== user.id) C.fail('That username is taken. Try another.');
    await needAuth().setPassword(body.session, password);
    try {
      await store.write((tx) => tx.setUsername(user.id, username, user.email || ''));
    } catch (err) {
      if (err && err.code === '23505') C.fail('That username is taken. Try another.');
      throw err;
    }
    return { ok: true, username };
  }

  async function passwordSignIn(body, tz) {
    const login = String(body.login || '').trim().toLowerCase();
    if (!login) C.fail('Enter your username or email.');
    if (body.password == null || body.password === '') C.fail('Enter your password.');
    let email = login;
    if (login.indexOf('@') === -1) {
      const found = /^[a-z0-9._-]{3,20}$/.test(login) ? await store.read((tx) => tx.userByUsername(login)) : null;
      if (!found || !found.email) wrongGuess(LOGIN_DIDNT_WORK);
      email = found.email;
    } else {
      email = cleanEmail(login);
    }
    const s = await needAuth().signInPassword(email, String(body.password));
    return { session: sessionOut(s), me: await store.read((tx) => aboutMe(tx, s.user, tz)) };
  }

  async function refreshSignIn(body) {
    if (!body.refreshToken) C.fail(SIGN_IN_AGAIN);
    const s = await needAuth().refresh(String(body.refreshToken));
    return { session: sessionOut(s) };
  }

  async function createInvite(tx, playerId) {
    const player = (await tx.players()).filter((p) => p.PlayerId === playerId)[0];
    if (!player) C.fail('Player not found: ' + playerId);
    if (player.Archived === true) C.fail(player.Name + ' is archived. Unarchive them first.');
    const code = newInviteCode();
    const expiresAt = new Date(now().getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await tx.addInvite(playerId, await sha256Hex(code), expiresAt); // older unused links for this player stop working
    return { code, player: { PlayerId: player.PlayerId, Name: player.Name }, expiresAt, alreadyLinked: Boolean(await tx.playerUser(playerId)) };
  }

  async function claimPlayer(tx, user, rawCode) {
    const code = cleanInviteCode(rawCode);
    if (code.length !== 10) wrongGuess('That invite link isn’t complete. Ask the league admin for a new one.');
    const invite = await tx.inviteByHash(await sha256Hex(code));
    if (!invite) wrongGuess('That invite link doesn’t work. Ask the league admin for a new one.');
    if (invite.UsedAt) C.fail('That invite link was already used. Ask the league admin for a new one.');
    if (Date.parse(invite.ExpiresAt) <= now().getTime()) C.fail('That invite link has expired. Ask the league admin for a new one.');
    const player = (await tx.players()).filter((p) => p.PlayerId === invite.PlayerId)[0];
    if (!player || player.Archived === true) C.fail('That player isn’t active any more. Ask the league admin.');
    const mine = await tx.playerOfUser(user.id);
    if (mine && mine.PlayerId !== player.PlayerId) C.fail('Your account is already linked to ' + mine.Name + '. Ask the league admin if that’s wrong.');
    const owner = await tx.playerUser(player.PlayerId);
    if (owner && owner !== user.id) C.fail(player.Name + ' is already linked to another account. Ask the league admin.');
    await tx.useInvite(invite.Hash, user.id);
    if (!owner) await tx.linkPlayer(player.PlayerId, user.id);
    return { ok: true, player: { PlayerId: player.PlayerId, Name: player.Name } };
  }

  async function setMyName(user, rawName) {
    const name = String(rawName || '').trim().replace(/\s+/g, ' ');
    if (!name) C.fail('Your name can’t be empty.');
    if (name.length > 40) C.fail('Keep your name to 40 characters or fewer.');
    await store.write((tx) => tx.setProfileName(user.id, name));
    return { ok: true, displayName: name };
  }

  async function checkIn(user, here, tz) {
    return store.write(async (tx) => {
      const player = await linkedPlayerOf(tx, user);
      const day = leagueDay(tz);
      await tx.setCheckIn(player.PlayerId, day, here !== false);
      return { ok: true, day, checkedIn: here !== false, player: player.Name };
    });
  }

  async function getCheckIns(tx, tz) {
    const day = leagueDay(tz);
    return { day, names: await tx.checkIns(day) };
  }

  // A signed-in player logs a game they played in. It counts right away; the
  // admin sees it under "Added by players" in Settings and can undo it.
  async function logGameAsPlayer(tx, user, body) {
    const player = await linkedPlayerOf(tx, user);
    const names = [].concat(body.sideAPlayers || [], body.sideBPlayers || []);
    if (names.indexOf(player.Name) === -1) C.fail('You can only log games you played in.');
    return logGameOnce(tx, body.requestId ? C.cleanRequestId('p' + user.id.slice(0, 8) + '-' + body.requestId) : '', async () => {
      const result = await logGame(tx, body.date, body.format, body.sideAPlayers, body.sideBPlayers, body.scoreA, body.scoreB, body.rallies);
      await tx.setGameSource(result.game.GameId, user.id, 'player');
      return result;
    });
  }

  async function undoMyGame(tx, user, gameId) {
    const meta = await tx.gameSource(String(gameId || ''));
    if (!meta || meta.Source !== 'player' || meta.CreatedBy !== user.id) C.fail('You can only undo a game you added.');
    if (now().getTime() - Date.parse(meta.AddedAt) > PLAYER_UNDO_MS) C.fail('It’s been more than 15 minutes. Ask the league admin to undo it.');
    return deleteGameById(tx, String(gameId));
  }

  async function getAccounts(tx) {
    const [linked, added, games] = await Promise.all([
      tx.linkedPlayerIds(),
      tx.playerGames(new Date(now().getTime() - PLAYER_GAMES_DAYS * 24 * 60 * 60 * 1000).toISOString()),
      tx.games(),
    ]);
    const byId = {};
    games.forEach((g) => { byId[g.GameId] = g; });
    const side = (a, b) => [a, b].filter(Boolean).join(' & ');
    const playerGames = added.filter((a) => byId[a.GameId]).map((a) => {
      const g = byId[a.GameId];
      return {
        GameId: a.GameId, Date: g.Date, AddedAt: a.AddedAt, AddedBy: a.AddedBy || 'A deleted account',
        Summary: side(g.SideA_Player1, g.SideA_Player2) + ' ' + g.ScoreA + '–' + g.ScoreB + ' ' + side(g.SideB_Player1, g.SideB_Player2),
      };
    }).sort((x, y) => (x.AddedAt < y.AddedAt ? 1 : -1));
    return { linkedPlayerIds: linked, playerGames };
  }

  // Removes the sign-in. The player stays in the league with every game
  // under their name; only the link to the account goes.
  async function deleteMyAccount(user) {
    await store.write(async (tx) => { await tx.unlinkUser(user.id); await tx.removeUsername(user.id); });
    await needAuth().deleteUser(user.id);
    return { ok: true, deleted: true };
  }

  async function doAccountPost(action, body, client, tz) {
    switch (action) {
      case 'sendSignInCode': return sendSignInCode(body);
      case 'verifySignInCode': return withGuessLimit(client, () => verifySignInCode(body, tz));
      case 'refreshSignIn': return refreshSignIn(body);
      case 'passwordSignIn': return withGuessLimit(client, () => passwordSignIn(body, tz));
      case 'setLogin': return setLogin(body);
      case 'whoAmI': { const user = await sessionUser(body.session); return store.read((tx) => aboutMe(tx, user, tz)); }
      case 'claimPlayer': {
        const user = await sessionUser(body.session);
        const res = await withGuessLimit(client, () => store.write((tx) => claimPlayer(tx, user, body.code)));
        return about({ ...res, me: await store.read((tx) => aboutMe(tx, user, tz)) }, { name: res.player.Name });
      }
      case 'setMyName': return setMyName(await sessionUser(body.session), body.name);
      case 'checkIn': return checkIn(await sessionUser(body.session), body.here, tz);
      case 'undoMyGame': { const user = await sessionUser(body.session); return store.write((tx) => undoMyGame(tx, user, body.gameId)); }
      case 'deleteMyAccount': return deleteMyAccount(await sessionUser(body.session));
      case 'createInvite': checkPasscode(body); return store.write((tx) => createInvite(tx, String(body.playerId || ''))).then((r) => about(r, { name: r.player.Name }));
      case 'unlinkPlayer': checkPasscode(body); return store.write(async (tx) => {
        const id = String(body.playerId || '');
        const target = (await tx.players()).filter((p) => p.PlayerId === id)[0];
        if (!target) C.fail('Player not found: ' + id);
        await tx.unlinkPlayer(id);
        return about({ ok: true, PlayerId: id }, { name: target.Name });
      });
      case 'getAccounts': checkPasscode(body); return store.read(getAccounts);
      default: return undefined;
    }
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
      // A game that just started (no rallies yet) and isn't the one already
      // here is announced. Taps after that skip this extra read.
      const starting = live.events.length === 0 && !live.saved;
      const before = starting ? await tx.liveRecord(court) : null;
      const isNew = starting && (!before || !before.live || before.live.requestId !== live.requestId);
      const result = { ok: true, version: await storeLive(tx, court, live) };
      if (isNew) notices.set(result, P.liveStartedMessage(live.setup));
      return result;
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
    const summary = C.liveSummary(rec, state, C.liveOverText(setup, state, saved));
    const what = facts.get(result);
    return what ? about(summary, what) : summary;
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

  // ---- Push notifications (Phase 18d) ----
  // Anyone can turn on the league's notifications from their phone: they only
  // repeat what the site shows publicly. No passcode or sign-in needed.
  const MAX_PUSH_SUBSCRIPTIONS = 1000;
  // A result's notice, keyed by the answer object, so handle() can send it
  // after the write has gone through.
  const notices = new WeakMap();

  // Null until the league's keys are saved: notifications aren't set up.
  const pushPublicKey = () => (P.vapidFrom(getEnv) || { publicKey: null }).publicKey;

  // pollsChoice (Phase 22): the page offers polls as a kind of their own. A
  // phone still on the older page was told polls come to everyone, so it
  // gets them. mineChoice (Phase 25): the same for news about your own
  // leagues, which only reaches a phone whose player was signed in (userId).
  async function pushSubscribe(body) {
    const kinds = body.kinds;
    if (!pushPublicKey()) C.fail('Notifications aren’t turned on for this league yet.');
    const sub = P.checkSubscription(body.subscription);
    const older = Array.isArray(kinds) && kinds.length ? [body.pollsChoice === true ? '' : 'polls', body.mineChoice === true ? '' : 'mine'].filter(Boolean) : [];
    const picked = P.cleanKinds(older.length ? kinds.concat(older) : kinds);
    const userId = await phoneUser(body.session);
    return store.write(async (tx) => {
      const count = await tx.pushSubscriptionCount();
      if (count >= MAX_PUSH_SUBSCRIPTIONS && !(await tx.hasPushSubscription(sub.endpoint))) C.fail('Notifications are full for this league right now.');
      await tx.savePushSubscription({ ...sub, kinds: picked, userId });
      return { ok: true, kinds: picked };
    });
  }

  async function pushUnsubscribe(endpoint) {
    const e = String(endpoint || '');
    if (!e) C.fail('Notifications: send the subscription to remove');
    return store.write(async (tx) => { await tx.removePushSubscription(e); return { ok: true }; });
  }

  // Phase 22: what this phone gets from this league (null: nothing). A phone
  // has one push address for every league, so only the league can tell.
  // Phase 25: it also notes whose phone it is, for notices that are only for
  // one person (a trial ending, a league offered to them).
  async function pushStatus(body) {
    const e = String(body.endpoint || '');
    if (!e) C.fail('Notifications: send the subscription to look up');
    const kinds = await store.read((tx) => tx.pushKinds(e));
    const userId = kinds ? await phoneUser(body.session) : null;
    if (userId) await store.write((tx) => tx.setPushUser(e, userId));
    return { kinds };
  }

  // The signed-in person behind this phone, or null. A sign-in that has run
  // out never gets in the way of turning notifications on.
  async function phoneUser(token) {
    if (!token || typeof token !== 'string' || !auth) return null;
    try {
      const user = await auth.getUser(token);
      return (user && user.id) || null;
    } catch (err) {
      return null;
    }
  }

  function noticeFor(action, body, result) {
    if (!result || result.error) return null;
    const fromMap = notices.get(result);
    if (fromMap) return fromMap;
    // Only a game this request saved has facts: a retried Save gets its first
    // answer back without them, so it doesn't announce twice (Phase 31; it
    // went by the game's number, which the next game gets after an undo).
    if (!(facts.get(result) || {}).game) return null;
    if (action === 'logGame' && result.game) return P.resultMessage(result.game);
    if ((action === 'liveSave' || (action === 'liveTap' && body.tap === 'Save')) && result.saved && result.saved.gameId) {
      const g = { GameId: result.saved.gameId, ScoreA: result.scores.A, ScoreB: result.scores.B };
      ['A', 'B'].forEach((s) => { (result.players[s] || []).forEach((n, i) => { g['Side' + s + '_Player' + (i + 1)] = n; }); });
      return P.resultMessage(g);
    }
    return null;
  }

  // ---- Routing ----

  function courtOf(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 1;
  }

  async function doGet(params, tz) {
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
      case 'signInStatus': return { available: Boolean(auth), passwords: Boolean(auth && auth.signInPassword) }; // the site shows sign-in (and passwords) only when this says so
      case 'getCheckIns': return store.read((tx) => getCheckIns(tx, tz));
      case 'pushKey': return { publicKey: pushPublicKey(), kinds: P.PUSH_KINDS, keys: await P.vapidCheck(getEnv) }; // null: notifications aren't set up
      default: return { error: 'Unknown action: ' + action };
    }
  }

  async function doPost(body, client, tz) {
    const action = body.action;
    await gatePasscode(body.passcode, client);
    const court = courtOf(body.court);
    if (action === 'pushSubscribe') return pushSubscribe(body);
    if (action === 'pushStatus') return pushStatus(body);
    if (action === 'pushUnsubscribe') return pushUnsubscribe(body.endpoint);
    const account = await doAccountPost(action, body, client, tz);
    if (account !== undefined) return account;
    // Live actions skip the league write lock, so a watch tap never queues
    // behind a slow save (Code.gs: live lock vs script lock).
    if (action === 'pushLive') {
      checkScorer(body);
      return pushLive(body.live, body.baseVersion, body.fresh, court);
    }
    const watchSave = action === 'liveTap' && body.tap === 'Save';
    if (!watchSave && (action === 'liveTap' || action === 'liveRematch')) {
      checkScorer(body);
      const rematch = action === 'liveRematch' || body.tap === 'Rematch';
      return rematch ? liveRematch(court) : liveTap(body.tap, body.tapId, court);
    }
    if (action === 'liveSave' || watchSave) {
      checkScorer(body);
      return liveSave(court);
    }
    switch (action) {
      case 'verifyAdmin': {
        const role = passcodeRole(body);
        if (role !== 'admin' || !client || !store.wrongPasscodeTries) return { ok: true, role };
        // Only the admin sees how many wrong tries came in over the last day.
        return { ok: true, role, wrongTriesToday: await store.wrongPasscodeTries(now().getTime() - TRY_DAY_MS) };
      }
      case 'setDuprAnchor': checkPasscode(body); return store.write((tx) => setDuprAnchor(tx, body.player, body.rating));
      case 'createBracket': checkPasscode(body); return store.write((tx) => createBracket(tx, body.bracket));
      case 'updateBracket': {
        const role = checkScorer(body);
        return store.write((tx) => updateBracket(tx, body.id, body.version, body.bracket, role));
      }
      case 'removeBracket': checkPasscode(body); return store.write((tx) => removeBracket(tx, body.id));
      case 'addTeam': checkPasscode(body); return store.write((tx) => addTeam(tx, body));
      case 'updateTeam': checkPasscode(body); return store.write((tx) => updateTeam(tx, body));
      case 'removeTeam': checkPasscode(body); return store.write((tx) => removeTeam(tx, body));
      case 'addPlayer': checkPasscode(body); return store.write((tx) => addPlayer(tx, body.name));
      case 'archivePlayer': checkPasscode(body); return store.write((tx) => setPlayerArchived(tx, body.playerId, true));
      case 'unarchivePlayer': checkPasscode(body); return store.write((tx) => setPlayerArchived(tx, body.playerId, false));
      case 'logGame':
        if (!body.passcode && !body[ACTOR] && body.session) {
          const user = await sessionUser(body.session);
          return store.write((tx) => logGameAsPlayer(tx, user, body));
        }
        checkScorer(body);
        return store.write((tx) => logGameOnce(tx, C.cleanRequestId(body.requestId), () => logGame(tx, body.date, body.format, body.sideAPlayers, body.sideBPlayers, body.scoreA, body.scoreB, body.rallies)));
      case 'editGame': return store.write((tx) => editGame(tx, body));
      case 'deleteGame': return store.write((tx) => deleteGame(tx, body));
      case 'setLeagueName': checkPasscode(body); return store.write((tx) => setLeagueName(tx, body.name));
      case 'setupSheet':
        if (getEnv('ADMIN_PASSCODE')) checkPasscode(body);
        C.fail('Nothing to fix — all tabs already look correct.');
        break;
      case 'recomputeRatings':
        checkPasscode(body);
        return store.write(async (tx) => {
          const [players, games] = await Promise.all([tx.players(), tx.games()]);
          const saved = await recomputeAndSave(tx, players, games);
          return about({ ok: true, leaderboard: C.leaderboard(players, saved), calibration: C.calibrationRecommendations(players, saved, now()) }, {});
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

  // timeZone (Phase 25): the league's own, for its check-in day.
  async function handle({ method, params = {}, body = '', client = '', timeZone = '' }) {
    if (method === 'GET') {
      try {
        return await doGet(params, timeZone);
      } catch (err) {
        return { error: messageOf(err) };
      }
    }
    let parsed = null;
    try { parsed = typeof body === 'string' ? JSON.parse(body) : body; } catch (e) { parsed = null; }
    if (!parsed || typeof parsed !== 'object') return { error: 'Send the request as JSON' };
    try {
      const result = await doPost(parsed, client, timeZone);
      if (result && typeof result === 'object' && parsed.passcode) about(result, { passcode: passcodeRole(parsed) });
      if (notify) {
        const message = noticeFor(parsed.action, parsed, result);
        if (message) {
          try { notify(message); } catch (err) { /* a notice never breaks a save */ }
        }
      }
      return result;
    } catch (err) {
      const message = messageOf(err);
      if (parsed.action === 'liveSave' || (parsed.action === 'liveTap' && parsed.tap === 'Save')) return { error: message, text: 'Not saved: ' + message };
      if (WATCH_ACTIONS.indexOf(parsed.action) !== -1) return { error: message, text: message };
      return { error: message };
    }
  }
  handle.guessLimit = withGuessLimit; // platform.js: league codes
  handle.about = (result) => (result && typeof result === 'object' ? facts.get(result) || null : null);
  return handle;
}
