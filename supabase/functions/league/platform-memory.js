// In-memory accounts, leagues and memberships for tests (Phase 19): the same
// interface as platform-pg.js. Each league's own data (players, games, ...)
// lives in a store-memory.js store, reached through storeFor(slug).
//
// createMemoryPlatformStore({ storeFor, users, now })
//   storeFor(slug)  the league's store-memory.js store (made on first use)
//   users()         the made-up accounts: [{ id, email }]

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function createMemoryPlatformStore({ storeFor, users = () => [], now = () => new Date() }) {
  const db = {
    leagues: [], // { id, slug, name, ownerUserId, compPlan, ratingSystem, isPublic, inviteCode, timeZone, status }
    memberships: [], // { leagueId, userId, role, joinedAt }
    accounts: {}, // userId -> account
    bracketLog: [], // { ownerUserId, leagueId, month }
    flags: {},
    polls: [], // Phase 20: { id, leagueId, createdBy, date, startTime, minutes, note, closesAt, cancelledAt, createdAt }
    pollVotes: [], // { pollId, userId, answer, answeredAt }
  };
  let n = 0;

  const league = (id) => db.leagues.find((l) => l.id === id);

  async function players(leagueId) {
    return storeFor(league(leagueId).slug).read((t) => t.players());
  }

  function nextLegacyId(ids) {
    let max = 0;
    ids.forEach((id) => { const m = /^p(\d+)$/.exec(String(id)); if (m) max = Math.max(max, Number(m[1])); });
    return 'p' + (max + 1);
  }

  return {
    // For tests: add a league that already exists (like FreightWise).
    seedLeague(row) {
      const l = { id: 'L' + (n += 1), ownerUserId: null, compPlan: null, ratingSystem: 'elo', isPublic: false, inviteCode: null, timeZone: 'America/Chicago', status: 'active', ...row };
      db.leagues.push(l);
      return clone(l);
    },
    setFlag(key, value) { db.flags[key] = value; },
    db,

    async leagueBySlug(slug) { return clone(db.leagues.find((l) => l.slug === slug) || null); },
    async leagueByInvite(code) { return clone(db.leagues.find((l) => l.inviteCode === code) || null); },
    async allLeagues() { return clone(db.leagues); },

    async createLeague(row) {
      const l = this.seedLeague({ ...row, compPlan: null });
      db.memberships.push({ leagueId: l.id, userId: row.ownerUserId, role: 'owner', joinedAt: now().toISOString() });
      const s = storeFor(l.slug); // the league's own (empty) store
      await s.write((t) => t.setSettings({ name: row.name }));
      return clone(l);
    },

    async updateLeague(id, patch) {
      const l = league(id);
      ['isPublic', 'ratingSystem', 'inviteCode', 'compPlan', 'name', 'status'].forEach((k) => { if (k in patch) l[k] = patch[k]; });
    },

    async account(userId) { return clone(db.accounts[userId] || null); },
    async saveAccount(userId, patch) {
      const a = db.accounts[userId] || (db.accounts[userId] = { userId, compPlan: null, compUntil: null, compReason: null, trialStartedAt: null, trialEndsAt: null, isOperator: false, isTest: false, label: '' });
      Object.assign(a, clone(patch));
      return clone(a);
    },
    async allAccounts() {
      return users().map((u) => ({ ...(db.accounts[u.id] || { userId: u.id }), userId: u.id, email: u.email }));
    },
    async userExists(userId) { return users().some((u) => u.id === userId); },
    async emailOf(userId) { const u = users().find((x) => x.id === userId); return u ? u.email : ''; },

    async membership(leagueId, userId) {
      const m = db.memberships.find((x) => x.leagueId === leagueId && x.userId === userId);
      return m ? { role: m.role, joinedAt: m.joinedAt } : null;
    },
    async leaguesOfUser(userId) {
      return db.memberships.filter((m) => m.userId === userId).map((m) => ({ ...clone(league(m.leagueId)), role: m.role }));
    },
    async addMembership(leagueId, userId, role) {
      if (db.memberships.some((m) => m.leagueId === leagueId && m.userId === userId)) throw new Error('Already a member');
      db.memberships.push({ leagueId, userId, role, joinedAt: now().toISOString() });
    },
    async setRole(leagueId, userId, role) {
      db.memberships.forEach((m) => { if (m.leagueId === leagueId && m.userId === userId) m.role = role; });
    },
    async removeMembership(leagueId, userId) {
      db.memberships = db.memberships.filter((m) => !(m.leagueId === leagueId && m.userId === userId));
    },
    async transferOwnership(leagueId, userId) {
      db.memberships.forEach((m) => { if (m.leagueId === leagueId && m.role === 'owner') m.role = 'admin'; });
      const m = db.memberships.find((x) => x.leagueId === leagueId && x.userId === userId);
      if (m) m.role = 'owner';
      else db.memberships.push({ leagueId, userId, role: 'owner', joinedAt: now().toISOString() });
      league(leagueId).ownerUserId = userId;
    },
    async members(leagueId) {
      const s = storeFor(league(leagueId).slug);
      const out = [];
      for (const m of db.memberships.filter((x) => x.leagueId === leagueId)) {
        const u = users().find((x) => x.id === m.userId) || {};
        const p = await s.read((t) => t.playerOfUser(m.userId));
        const a = db.accounts[m.userId] || {};
        out.push({ userId: m.userId, role: m.role, joinedAt: m.joinedAt, email: u.email || '', label: a.label || '', playerName: p ? p.Name : '' });
      }
      return out;
    },

    async activePlayerCount(leagueId) {
      return (await players(leagueId)).filter((p) => p.Archived !== true).length;
    },
    async addLinkedPlayer(leagueId, name, userId) {
      const s = storeFor(league(leagueId).slug);
      const ps = await s.read((t) => t.players());
      if (ps.some((p) => p.Name.toLowerCase() === name.toLowerCase())) throw new Error('A player named ' + name + ' already exists in this league. Pick that player instead, or use another name.');
      const id = nextLegacyId(ps.map((p) => p.PlayerId));
      await s.write(async (t) => {
        await t.addPlayer({ PlayerId: id, Name: name, Elo: 1000, GamesPlayed: 0, Wins: 0, Losses: 0, Archived: false });
        await t.linkPlayer(id, userId);
      });
      return { PlayerId: id, Name: name };
    },
    async claimPlayer(leagueId, playerId, userId) {
      const s = storeFor(league(leagueId).slug);
      const p = (await s.read((t) => t.players())).find((x) => x.PlayerId === playerId && x.Archived !== true);
      if (!p) throw new Error('That player isn’t in this league.');
      if (await s.read((t) => t.playerUser(playerId))) throw new Error(p.Name + ' is already linked to another account.');
      await s.write((t) => t.linkPlayer(playerId, userId));
    },
    async unclaimedPlayers(leagueId) {
      const s = storeFor(league(leagueId).slug);
      const linked = await s.read((t) => t.linkedPlayerIds());
      return (await s.read((t) => t.players())).filter((p) => p.Archived !== true && linked.indexOf(p.PlayerId) === -1).map((p) => ({ PlayerId: p.PlayerId, Name: p.Name }));
    },
    async unlinkPlayerOfUser(leagueId, userId) {
      await storeFor(league(leagueId).slug).write((t) => t.unlinkUser(userId));
    },

    async bracketCount(ownerUserId, month) {
      return db.bracketLog.filter((b) => b.ownerUserId === ownerUserId && b.month === month).length;
    },
    async logBracket(ownerUserId, leagueId, month) { db.bracketLog.push({ ownerUserId, leagueId, month }); },

    async flag(key) { return Boolean(db.flags[key]); },

    // ---- Phase 20: "Who's playing?" polls ----
    async linkedPlayerName(leagueId, userId) {
      const p = await storeFor(league(leagueId).slug).read((t) => t.playerOfUser(userId));
      return p ? p.Name : '';
    },
    async displayNames(leagueId, userIds) {
      const s = storeFor(league(leagueId).slug);
      const out = {};
      for (const id of userIds) {
        const p = await s.read((t) => t.playerOfUser(id));
        const prof = await s.read((t) => t.profile(id));
        out[id] = (p && p.Name) || (db.accounts[id] && db.accounts[id].label) || (prof && prof.displayName) || '';
      }
      return out;
    },
    async createPoll(row) {
      const poll = { id: 'poll-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), leagueId: row.leagueId, createdBy: row.createdBy, date: row.date, startTime: row.startTime, minutes: row.minutes, note: row.note || '', closesAt: row.closesAt, cancelledAt: null, createdAt: now().toISOString() };
      db.polls.push(poll);
      return clone(poll);
    },
    async poll(leagueId, id) { return clone(db.polls.find((p) => p.leagueId === leagueId && p.id === id) || null); },
    async pollsOfLeague(leagueId, sinceIso) {
      return clone(db.polls.filter((p) => p.leagueId === leagueId && p.closesAt >= sinceIso).slice(-30));
    },
    async openPollCount(leagueId, nowIso) {
      return db.polls.filter((p) => p.leagueId === leagueId && !p.cancelledAt && p.closesAt > nowIso).length;
    },
    async pollVotes(pollIds) { return clone(db.pollVotes.filter((v) => pollIds.indexOf(v.pollId) !== -1)); },
    async setPollVote(pollId, userId, answer, at) {
      const v = db.pollVotes.find((x) => x.pollId === pollId && x.userId === userId);
      if (v) { if (v.answer !== answer) { v.answer = answer; v.answeredAt = at; } } else db.pollVotes.push({ pollId, userId, answer, answeredAt: at });
    },
    async cancelPoll(id, at) { db.polls.forEach((p) => { if (p.id === id && !p.cancelledAt) p.cancelledAt = at; }); },
  };
}
