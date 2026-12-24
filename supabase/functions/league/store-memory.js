// In-memory league data for tests: the same interface as store-pg.js.
// Records are kept in the Sheet shape the handler works with.

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function createMemoryStore(seed = {}) {
  const db = {
    players: clone(seed.players || []),
    games: clone(seed.games || []),
    rallies: clone(seed.rallies || []),
    teams: clone(seed.teams || []),
    brackets: clone(seed.brackets || []),
    settings: clone(seed.settings || { name: '', duprAnchor: null }),
    requests: {},
    live: {},
    passcodeTries: [], // { key, at (ms), cleared }
    // Player accounts (Phase 17)
    links: clone(seed.links || {}), // PlayerId -> user id
    invites: [], // { PlayerId, Hash, ExpiresAt, UsedAt, UsedBy }
    gameMeta: {}, // GameId -> { CreatedBy, Source, AddedAt }
    checkins: [], // { PlayerId, Day }
    profiles: clone(seed.profiles || {}), // user id -> { displayName }
    pushSubscriptions: [], // Phase 18d: { endpoint, p256dh, auth, kinds, userId }
    usernames: clone(seed.usernames || {}), // user id -> { username, email }
  };
  const nowMs = seed.now || (() => Date.now());

  const tx = {
    async players() { return clone(db.players); },
    async games() { return clone(db.games); },
    async rallySummary() {
      const summary = {};
      db.rallies.forEach((r) => {
        const s = summary[r.GameId] || (summary[r.GameId] = { count: 0, durationSec: 0 });
        s.count += 1;
        s.durationSec = Math.max(s.durationSec, Number(r.ElapsedSec) || 0);
      });
      return summary;
    },
    async rallyCount() { return db.rallies.length; },
    async gameRallies(gameId) { return clone(db.rallies.filter((r) => r.GameId === gameId).sort((a, b) => a.Seq - b.Seq)); },
    async rallyLogs(gameIds) {
      const out = {};
      db.rallies.forEach((r) => { if (gameIds.indexOf(r.GameId) !== -1) (out[r.GameId] = out[r.GameId] || []).push(clone(r)); });
      Object.values(out).forEach((rows) => rows.sort((a, b) => a.Seq - b.Seq));
      return out;
    },
    async teams() { return clone(db.teams); },
    async brackets() { return clone(db.brackets); },
    async settings() { return clone(db.settings); },
    async setSettings(patch) { Object.assign(db.settings, clone(patch)); },
    async addPlayer(row) { db.players.push(clone(row)); },
    async setPlayerArchived(id, archived) { db.players.forEach((p) => { if (p.PlayerId === id) p.Archived = archived; }); },
    async saveStats(stats) {
      db.players.forEach((p) => {
        const s = stats[p.Name];
        if (s) Object.assign(p, { Elo: s.Elo, GamesPlayed: s.GamesPlayed, Wins: s.Wins, Losses: s.Losses });
      });
    },
    async nextGameId() {
      let max = 0;
      db.games.concat(db.rallies).forEach((g) => {
        const m = /^g(\d+)$/.exec(String(g.GameId));
        if (m) max = Math.max(max, Number(m[1]));
      });
      return 'g' + (max + 1);
    },
    async addGame(row) { db.games.push(clone(row)); },
    async updateGame(row) {
      const g = db.games.find((x) => x.GameId === row.GameId);
      ['Date', 'Format', 'SideA_Player1', 'SideA_Player2', 'SideB_Player1', 'SideB_Player2', 'ScoreA', 'ScoreB'].forEach((k) => { g[k] = row[k]; });
    },
    async deleteGame(gameId) {
      db.games = db.games.filter((g) => g.GameId !== gameId);
      db.rallies = db.rallies.filter((r) => r.GameId !== gameId);
      delete db.gameMeta[gameId];
    },
    async saveGameRatings(rows) {
      const byId = {};
      rows.forEach((r) => { byId[r.GameId] = r; });
      db.games.forEach((g) => {
        const r = byId[g.GameId];
        if (!r) return;
        ['Winner', 'EloDeltaA', 'EloDeltaB', 'EloDeltaA1', 'EloDeltaA2', 'EloDeltaB1', 'EloDeltaB2'].forEach((k) => { g[k] = r[k]; });
      });
    },
    async addRallies(gameId, rows) {
      rows.forEach((r) => db.rallies.push({
        GameId: gameId, Seq: r[0], ElapsedSec: r[1], ServingSide: r[2], Server: r[3],
        ServerNumber: r[4], Result: r[5], ScoreA: r[6], ScoreB: r[7],
      }));
    },
    async deleteRallies(gameId) {
      const before = db.rallies.length;
      db.rallies = db.rallies.filter((r) => r.GameId !== gameId);
      return before - db.rallies.length;
    },
    async addTeam(row) { db.teams.push(clone(row)); },
    async updateTeam(row) { const t = db.teams.find((x) => x.TeamId === row.TeamId); t.Name = row.Name; t.Color = row.Color; },
    async archiveTeam(id) { db.teams.forEach((t) => { if (t.TeamId === id) t.Archived = true; }); },
    async addBracket(row) { db.brackets.push(clone(row)); },
    async updateBracket(row) { const i = db.brackets.findIndex((b) => b.BracketId === row.BracketId); db.brackets[i] = clone(row); },
    async setBracketStatus(id, status) { db.brackets.forEach((b) => { if (b.BracketId === id) b.Status = status; }); },
    async requestResult(key, maxAgeMs) {
      const r = db.requests[key];
      return r && nowMs() - r.at < maxAgeMs ? clone(r.result) : null;
    },
    async saveRequestResult(key, result) { db.requests[key] = { at: nowMs(), result: clone(result) }; },
    async liveRecord(court) { return clone(db.live[court] || null); },
    async liveVersion(court) { return db.live[court] ? db.live[court].version : null; },
    async putLive(court, record) { db.live[court] = clone(record); },
    async clearLive(court) { delete db.live[court]; },

    // ---- Player accounts (Phase 17) ----
    async playerOfUser(userId) {
      const id = Object.keys(db.links).filter((k) => db.links[k] === userId)[0];
      const p = id && db.players.find((x) => x.PlayerId === id);
      return p ? { PlayerId: p.PlayerId, Name: p.Name, Archived: p.Archived } : null;
    },
    async playerUser(playerId) { return db.links[playerId] || null; },
    async linkPlayer(playerId, userId) { db.links[playerId] = userId; },
    async unlinkPlayer(playerId) { delete db.links[playerId]; },
    async unlinkUser(userId) { Object.keys(db.links).forEach((k) => { if (db.links[k] === userId) delete db.links[k]; }); },
    async linkedPlayerIds() { return Object.keys(db.links).filter((k) => db.players.some((p) => p.PlayerId === k)); },
    async addInvite(playerId, hash, expiresAt) {
      db.invites = db.invites.filter((i) => !(i.PlayerId === playerId && !i.UsedAt));
      db.invites.push({ PlayerId: playerId, Hash: hash, ExpiresAt: expiresAt, UsedAt: null, UsedBy: null });
    },
    async inviteByHash(hash) { return clone(db.invites.find((i) => i.Hash === hash) || null); },
    async useInvite(hash, userId) {
      db.invites.forEach((i) => { if (i.Hash === hash) { i.UsedAt = new Date(nowMs()).toISOString(); i.UsedBy = userId; } });
    },
    async setGameSource(gameId, userId, source) { db.gameMeta[gameId] = { CreatedBy: userId, Source: source, AddedAt: new Date(nowMs()).toISOString() }; },
    async gameSource(gameId) {
      if (!db.games.some((g) => g.GameId === gameId)) return null;
      return clone(db.gameMeta[gameId] || { CreatedBy: null, Source: null, AddedAt: null });
    },
    async playerGames(sinceIso) {
      return Object.keys(db.gameMeta)
        .filter((id) => db.gameMeta[id].Source === 'player' && db.gameMeta[id].AddedAt >= sinceIso && db.games.some((g) => g.GameId === id))
        .map((id) => {
          const m = db.gameMeta[id];
          const pid = Object.keys(db.links).filter((k) => db.links[k] === m.CreatedBy)[0];
          const p = pid && db.players.find((x) => x.PlayerId === pid);
          return { GameId: id, AddedAt: m.AddedAt, AddedBy: p ? p.Name : '' };
        });
    },
    async checkIns(day) {
      return db.checkins.filter((c) => c.Day === day)
        .map((c) => db.players.find((p) => p.PlayerId === c.PlayerId))
        .filter((p) => p && p.Archived !== true)
        .map((p) => p.Name)
        .sort();
    },
    async setCheckIn(playerId, day, here) {
      db.checkins = db.checkins.filter((c) => !(c.PlayerId === playerId && c.Day === day));
      if (here) db.checkins.push({ PlayerId: playerId, Day: day });
    },
    async profile(userId) { return clone(db.profiles[userId] || null); },
    async setProfileName(userId, name) { db.profiles[userId] = { ...(db.profiles[userId] || {}), displayName: name }; },
    async usernameOf(userId) { return db.usernames[userId] ? db.usernames[userId].username : null; },
    async userByUsername(username) {
      const id = Object.keys(db.usernames).find((k) => db.usernames[k].username === username);
      return id ? { userId: id, email: db.usernames[id].email } : null;
    },
    async setUsername(userId, username, email) {
      const other = Object.keys(db.usernames).find((k) => k !== userId && db.usernames[k].username === username);
      if (other) { const err = new Error('username taken'); err.code = '23505'; throw err; }
      db.usernames[userId] = { username, email };
    },
    async removeUsername(userId) { delete db.usernames[userId]; },
    // Push notifications (Phase 18d)
    async pushSubscriptions(kind) { return clone(db.pushSubscriptions.filter((s) => s.kinds.indexOf(kind) !== -1)); },
    async pushSubscriptionCount() { return db.pushSubscriptions.length; },
    async hasPushSubscription(endpoint) { return db.pushSubscriptions.some((s) => s.endpoint === endpoint); },
    async pushKinds(endpoint) { const s = db.pushSubscriptions.find((x) => x.endpoint === endpoint); return s ? clone(s.kinds) : null; },
    async savePushSubscription(sub) {
      db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== sub.endpoint).concat([clone(sub)]);
    },
    async setPushUser(endpoint, userId) { db.pushSubscriptions.forEach((s) => { if (s.endpoint === endpoint) s.userId = userId; }); },
    async removePushSubscription(endpoint) { db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== endpoint); },
  };

  // One write at a time, like the database's league lock.
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(() => fn(tx));
    queue = run.catch(() => {});
    return run;
  };
  // A failed write leaves nothing behind (the database rolls back).
  const transactional = (fn) => serial(async () => {
    const snapshot = clone({ ...db, live: db.live });
    try {
      return await fn(tx);
    } catch (err) {
      Object.assign(db, snapshot);
      throw err;
    }
  });

  // Passcode try limit: wrong tries per hashed network address.
  const passcodeTries = async (key, sinceMs) => db.passcodeTries
    .filter((t) => t.key === key && !t.cleared && t.at >= sinceMs)
    .map((t) => t.at)
    .sort((a, b) => b - a);
  const addPasscodeTry = async (key, atMs, pruneBeforeMs) => {
    db.passcodeTries = db.passcodeTries.filter((t) => t.at >= pruneBeforeMs);
    db.passcodeTries.push({ key, at: atMs, cleared: false });
  };
  const clearPasscodeTries = async (key) => { db.passcodeTries.forEach((t) => { if (t.key === key) t.cleared = true; }); };
  const wrongPasscodeTries = async (sinceMs) => db.passcodeTries.filter((t) => t.at >= sinceMs).length;

  return {
    db,
    passcodeTries,
    addPasscodeTry,
    clearPasscodeTries,
    wrongPasscodeTries,
    read: (fn) => fn(tx),
    write: transactional,
    live: (court, fn) => transactional(fn),
  };
}
