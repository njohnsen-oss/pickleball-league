// The Supabase backend (supabase/functions/league) must answer every request
// exactly like Code.gs. This runs both side by side on the same 95 games and
// the same sequence of reads, writes and live taps, and compares every answer.
process.env.FULL_GAMES = '1';
process.env.FAKE_TEAMS = '1';
const assert = require('assert');
const path = require('path');
const { loadBackend, FAKE_PROPS } = require('../helpers/fake-backend');
const E = require('../../js/bracket-engine.js');

const ROOT = path.join(__dirname, '../../supabase/functions/league');

// Values the two can't share: clocks, random versions and ids.
const VOLATILE = new Set(['CreatedAt', 'updatedAt', 'version', 'requestId', 'startedAt', 'createdAt', 'at', '_rowIndex', 'oddsA']);
function normalize(v) {
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === 'object') {
    const out = {};
    Object.keys(v).sort().forEach((k) => {
      if (VOLATILE.has(k)) return;
      out[k] = k === 'Archived' ? v[k] === true : normalize(v[k]);
    });
    return out;
  }
  return v;
}

(async () => {
  const { createHandler } = await import(path.join(ROOT, 'handler.js'));
  const { createMemoryStore } = await import(path.join(ROOT, 'store-memory.js'));

  const old = loadBackend();
  const gamesTab = old.ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Games');
  gamesTab.deleteRow = (r) => gamesTab.deleteRows(r, 1); // the fake sheet lacks it
  const sheet = (name) => old.ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name).getDataRange().getValues();
  const rows = (name) => { const [h, ...r] = sheet(name); return r.map((row) => Object.fromEntries(h.map((k, i) => [k, row[i] instanceof Date ? row[i].toISOString() : row[i]]))); };
  const store = createMemoryStore({
    players: rows('Players').map((p) => ({ ...p, Archived: p.Archived === true })),
    games: rows('Games'),
    teams: rows('Teams').map((t) => ({ ...t, Archived: t.Archived === true })),
    settings: { name: FAKE_PROPS.LEAGUE_NAME, duprAnchor: null },
  });
  const env = { ADMIN_PASSCODE: 'mock-only', SCORER_PASSCODE: 'scorer-only' };
  const handle = createHandler({ store, env, sleep: async () => {} });

  let checks = 0;
  async function same(label, params, body) {
    const a = JSON.parse(params ? old.get(params) : old.post(JSON.stringify(body)));
    const b = JSON.parse(JSON.stringify(await (params ? handle({ method: 'GET', params }) : handle({ method: 'POST', body: JSON.stringify(body) }))));
    try {
      assert.deepStrictEqual(normalize(b), normalize(a));
    } catch (err) {
      const show = (v) => JSON.stringify(normalize(v)).slice(0, 700);
      throw new Error('"' + label + '" differs\n  Code.gs:  ' + show(a) + '\n  Supabase: ' + show(b));
    }
    checks += 1;
    return b;
  }
  const A = 'mock-only';
  const S = 'scorer-only';

  // Reads on the starting data.
  for (const action of ['getPlayers', 'getLeaderboard', 'getGames', 'getLogGameData', 'getSetupStatus', 'getLeagueName', 'getCalibrationRecommendations', 'getTeams', 'getBrackets', 'getLive']) {
    await same(action, { action });
  }
  await same('getGames limit', { action: 'getGames', limit: '5' });
  for (const name of ['Jamie Cole', 'Jody Jarvis', 'Sam Price', 'Nobody Here']) await same('profile ' + name, { action: 'getPlayerStats', name });
  await same('unknown get', { action: 'nope' });

  // Passcodes.
  await same('verify admin', null, { action: 'verifyAdmin', passcode: A });
  await same('verify scorer', null, { action: 'verifyAdmin', passcode: S });
  await same('verify wrong', null, { action: 'verifyAdmin', passcode: 'nope' });
  await same('scorer refused admin action', null, { action: 'addPlayer', passcode: S, name: 'New Person' });

  // Players.
  await same('add player one name', null, { action: 'addPlayer', passcode: A, name: 'Solo' });
  await same('add player', null, { action: 'addPlayer', passcode: A, name: '  New   Person ' });
  await same('add duplicate', null, { action: 'addPlayer', passcode: A, name: 'new person' });
  await same('archive', null, { action: 'archivePlayer', passcode: A, playerId: 'p14' });
  await same('archive missing', null, { action: 'archivePlayer', passcode: A, playerId: 'p99' });
  await same('archived cannot play', null, { action: 'logGame', passcode: A, format: 'Singles', sideAPlayers: ['Jesse Hart'], sideBPlayers: ['Jamie Cole'], scoreA: 11, scoreB: 3, date: '2026-12-01T18:00:00.000Z' });
  await same('unarchive', null, { action: 'unarchivePlayer', passcode: A, playerId: 'p14' });

  // Games: a quick doubles game, then a live-scored singles game with its rallies.
  await same('log doubles', null, { action: 'logGame', passcode: S, requestId: 'r1', format: 'Doubles', sideAPlayers: ['Jamie Cole', 'Max Arden'], sideBPlayers: ['Nate Jordan', 'Jody Jarvis'], scoreA: 9, scoreB: 11, date: '2026-12-01T18:00:00.000Z' });
  await same('log doubles again (same request)', null, { action: 'logGame', passcode: S, requestId: 'r1', format: 'Doubles', sideAPlayers: ['Jamie Cole', 'Max Arden'], sideBPlayers: ['Nate Jordan', 'Jody Jarvis'], scoreA: 9, scoreB: 11, date: '2026-12-01T18:00:00.000Z' });
  const live = (setup, results) => ({ setup, events: results.map((r, i) => ({ result: r, at: setup.startedAt + (i + 1) * 20000 })) });
  const singles = { format: 'Singles', sideA: ['Sam Price'], sideB: ['Leah Hale'], firstServingSide: 'A', target: 11, startedAt: Date.parse('2026-12-02T18:00:00Z') };
  const results = [];
  for (let i = 0; i < 11; i++) results.push('Point', 'Fault', 'Fault');
  const played = old.ctx.liveReplay(singles, live(singles, results).events);
  const rallies = played.rallies.map((r) => ({ servingSide: r.servingSide, server: r.server, serverNumber: r.serverNumber, result: r.result, scoreA: r.scoreA, scoreB: r.scoreB, elapsedSec: r.elapsedSec }));
  const logged = await same('log live-scored singles', null, { action: 'logGame', passcode: S, format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: played.scores.A, scoreB: played.scores.B, rallies, date: '2026-12-02T18:00:00.000Z' });
  await same('bad rallies', null, { action: 'logGame', passcode: S, format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: 11, scoreB: 2, rallies, date: '2026-12-02T19:00:00.000Z' });
  await same('tied score', null, { action: 'logGame', passcode: S, format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: 5, scoreB: 5 });
  await same('same player twice', null, { action: 'logGame', passcode: S, format: 'Doubles', sideAPlayers: ['Sam Price', 'Leah Hale'], sideBPlayers: ['Sam Price', 'Max Arden'], scoreA: 11, scoreB: 5 });
  const gid = logged.game.GameId;
  await same('rallies', { action: 'getGameRallies', gameId: gid });
  await same('games with rallies', { action: 'getGames', limit: '3' });

  // Edits: new date keeps the rallies; a new score drops them.
  await same('scorer cannot edit', null, { action: 'editGame', passcode: S, gameId: gid, date: '2026-12-03', format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: played.scores.A, scoreB: played.scores.B });
  await same('edit date', null, { action: 'editGame', passcode: A, gameId: gid, date: '2026-12-03', format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: played.scores.A, scoreB: played.scores.B });
  await same('rallies kept', { action: 'getGameRallies', gameId: gid });
  await same('edit score', null, { action: 'editGame', passcode: A, gameId: gid, date: '2026-12-03', format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: 11, scoreB: 7 });
  await same('rallies dropped', { action: 'getGameRallies', gameId: gid });
  await same('edit missing game', null, { action: 'editGame', passcode: A, gameId: 'g999', date: '2026-12-03', format: 'Singles', sideAPlayers: ['Sam Price'], sideBPlayers: ['Leah Hale'], scoreA: 11, scoreB: 7 });
  await same('delete game', null, { action: 'deleteGame', passcode: A, gameId: 'g40' });
  await same('delete missing', null, { action: 'deleteGame', passcode: A, gameId: 'g40' });
  await same('leaderboard after edits', { action: 'getLeaderboard' });
  for (const name of ['Jamie Cole', 'Sam Price', 'New Person']) await same('profile after edits ' + name, { action: 'getPlayerStats', name });
  await same('recompute', null, { action: 'recomputeRatings', passcode: A });

  // Teams.
  await same('add team', null, { action: 'addTeam', passcode: A, player1: 'Sam Price', player2: 'Leah Hale', name: 'Net Gains', color: '#f25c43' });
  await same('duplicate team', null, { action: 'addTeam', passcode: A, player1: 'Leah Hale', player2: 'Sam Price' });
  await same('bad color', null, { action: 'addTeam', passcode: A, player1: 'Alex Ford', player2: 'Max Arden', color: 'red' });
  await same('update team', null, { action: 'updateTeam', passcode: A, teamId: 't3', name: 'Net Profit', color: '' });
  await same('remove team', null, { action: 'removeTeam', passcode: A, teamId: 't1' });
  await same('teams', { action: 'getTeams' });

  // Brackets, including what a scorekeeper may and may not change.
  const team = (i) => ({ players: ['P' + i + 'a', 'P' + i + 'b'], name: 'T' + i });
  const b = E.createSingleElimination({ name: 'Cup', bestOf: 1 }, [team(1), team(2), team(3), team(4)]);
  await same('scorer cannot create bracket', null, { action: 'createBracket', passcode: S, bracket: b });
  await same('create bracket', null, { action: 'createBracket', passcode: A, bracket: b });
  let cur = JSON.parse(old.get({ action: 'getBracket', id: 'b1' }));
  let br = cur.bracket;
  E.applyBracketGame(br, E.upNext(br)[0].id, { a: 11, b: 6 });
  await same('scorer adds result', null, { action: 'updateBracket', passcode: S, id: 'b1', version: cur.version, bracket: br });
  await same('stale version', null, { action: 'updateBracket', passcode: S, id: 'b1', version: cur.version, bracket: br });
  cur = JSON.parse(old.get({ action: 'getBracket', id: 'b1' }));
  br = cur.bracket; br.name = 'Renamed';
  await same('scorer cannot rename', null, { action: 'updateBracket', passcode: S, id: 'b1', version: cur.version, bracket: br });
  await same('admin renames', null, { action: 'updateBracket', passcode: A, id: 'b1', version: cur.version, bracket: br });
  await same('get bracket', { action: 'getBracket', id: 'b1' });
  await same('brackets', { action: 'getBrackets' });
  await same('remove bracket', null, { action: 'removeBracket', passcode: A, id: 'b1' });
  await same('removed bracket', { action: 'getBracket', id: 'b1' });

  // Settings.
  await same('dupr anchor', null, { action: 'setDuprAnchor', passcode: A, player: 'Jamie Cole', rating: 3.8754 });
  await same('dupr out of range', null, { action: 'setDuprAnchor', passcode: A, player: 'Jamie Cole', rating: 9 });
  await same('league name', null, { action: 'setLeagueName', passcode: A, name: '  Court Kings ' });
  await same('league settings', { action: 'getLeagueName' });
  await same('setup check', null, { action: 'setupSheet', passcode: A });

  // Live: phone push, watch taps, save, rematch.
  const doubles = { format: 'Doubles', sideA: ['Jamie Cole', 'Max Arden'], sideB: ['Nate Jordan', 'Jody Jarvis'], firstServingSide: 'A', target: 11, startedAt: Date.now(), colors: { A: '#111111', B: '#222222' } };
  await same('tap with no game', null, { action: 'liveTap', passcode: S, tap: 'Point' });
  await same('push fresh', null, { action: 'pushLive', passcode: S, fresh: true, live: { requestId: 'live-1', setup: doubles, events: [], saved: null } });
  await same('get live', { action: 'getLive' });
  for (const tap of ['Point', 'Fault', 'Fault', 'Point', 'Undo', 'Score', 'Bogus']) await same('tap ' + tap, null, { action: 'liveTap', passcode: S, tap, tapId: 'x' + checks });
  await same('repeat tap id', null, { action: 'liveTap', passcode: S, tap: 'Point', tapId: 'x' + (checks - 1) });
  await same('save too early', null, { action: 'liveTap', passcode: S, tap: 'Save' });
  await same('rematch too early', null, { action: 'liveRematch', passcode: S });
  for (let i = 0; i < 30; i++) await same('point ' + i, null, { action: 'liveTap', passcode: S, tap: i % 3 === 2 ? 'Fault' : 'Point' });
  await same('save', null, { action: 'liveSave', passcode: S });
  await same('save twice', null, { action: 'liveTap', passcode: S, tap: 'Save' });
  await same('tap after save', null, { action: 'liveTap', passcode: S, tap: 'Point' });
  await same('rematch', null, { action: 'liveTap', passcode: S, tap: 'Rematch' });
  await same('live after rematch', { action: 'getLive' });
  await same('stale phone push', null, { action: 'pushLive', passcode: S, baseVersion: 'old', live: { requestId: 'live-2', setup: doubles, events: [], saved: null } });
  await same('clear live', null, { action: 'pushLive', passcode: S, fresh: true, live: null });
  await same('live cleared', { action: 'getLive' });
  await same('wrong passcode live', null, { action: 'liveTap', passcode: 'nope', tap: 'Point' });

  // The scoring engine: 2,000 random games through both copies.
  const C = await import(path.join(ROOT, 'core.js'));
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let n = 0; n < 2000; n++) {
    const dbl = rand() < 0.7;
    const setup = { format: dbl ? 'Doubles' : 'Singles', sideA: dbl ? ['A one', 'A two'] : ['A one'], sideB: dbl ? ['B one', 'B two'] : ['B one'], firstServingSide: rand() < 0.5 ? 'A' : 'B', target: [11, 15, 21][Math.floor(rand() * 3)], startedAt: 1000 };
    const events = [];
    for (let i = 0, len = Math.floor(rand() * 80); i < len; i++) events.push({ result: rand() < 0.55 ? 'Point' : 'Fault', at: 1000 + i * 15000 + Math.floor(rand() * 9000) });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(C.liveReplay(setup, events))), JSON.parse(JSON.stringify(old.ctx.liveReplay(setup, events))), 'engine game ' + n);
  }
  checks += 1;

  // The end state of the league matches too.
  for (const action of ['getPlayers', 'getLeaderboard', 'getGames', 'getCalibrationRecommendations', 'getSetupStatus']) await same('final ' + action, { action });

  console.log('supabase-parity: ' + checks + ' answers identical to Code.gs');
})().catch((err) => {
  console.error(err.message.slice(0, 3000));
  process.exit(1);
});
