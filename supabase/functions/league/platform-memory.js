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
    leagues: [], // { id, slug, name, ownerUserId, compPlan, ratingSystem, isPublic, inviteCode, timeZone, status, compUntil, compReason, archivedAt, deletedAt, inviteOn, tvInvite }
    memberships: [], // { leagueId, userId, role, joinedAt }
    accounts: {}, // userId -> account
    bracketLog: [], // { ownerUserId, leagueId, month }
    flags: {},
    polls: [], // Phase 20: { id, leagueId, createdBy, date, startTime, minutes, note, closesAt, cancelledAt, createdAt }
    pollVotes: [], // { pollId, userId, answer, answeredAt }
    handovers: [], // Phase 24: { id, leagueId, fromUserId, toUserId, createdAt, expiresAt, closedAt, accepted }
    activity: [], // Phase 25: { id, leagueId, userId, actor, kind, text, at }
    jobTokens: {}, // Phase 25: token -> job
  };

  const league = (id) => db.leagues.find((l) => l.id === id);
  // Numbered on from what's there: the practice copy comes back from storage.
  const nextLeagueId = () => 'L' + (Math.max(0, ...db.leagues.map((l) => Number(String(l.id).slice(1)) || 0)) + 1);
  const here = (l) => Boolean(l && !l.deletedAt); // a deleted league (Phase 25) is gone from almost everything
  const open = (l) => here(l) && !l.archivedAt;

  async function players(leagueId) {
    return storeFor(league(leagueId).slug).read((t) => t.players());
  }

  function nextLegacyId(ids) {
    let max = 0;
    ids.forEach((id) => { const m = /^p(\d+)$/.exec(String(id)); if (m) max = Math.max(max, Number(m[1])); });
    return 'p' + (max + 1);
  }

  return {
    // For tests: add a league that already exists (like the founding league).
    seedLeague(row) {
      const l = { id: nextLeagueId(), ownerUserId: null, compPlan: null, ratingSystem: 'elo', isPublic: false, inviteCode: null, timeZone: 'America/Chicago', status: 'active', compUntil: null, compReason: null, archivedAt: null, deletedAt: null, inviteOn: true, tvInvite: false, createdAt: now().toISOString(), ...row };
      db.leagues.push(l);
      return clone(l);
    },
    setFlag(key, value) { db.flags[key] = value; },
    db,

    async leagueBySlug(slug) { return clone(db.leagues.find((l) => l.slug === slug && here(l)) || null); },
    async leagueByInvite(code) { return clone(db.leagues.find((l) => l.inviteCode === code && here(l)) || null); },
    async leagueById(id) { return clone(here(league(id)) ? league(id) : null); },
    async allLeagues() { return clone(db.leagues.filter(here)); },
    async slugTaken(slug) { return db.leagues.some((l) => l.slug === slug); },
    async deletedLeagues(userId) { return clone(db.leagues.filter((l) => l.deletedAt && (!userId || l.ownerUserId === userId)).sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1))); },

    async createLeague({ trial, ...row }) {
      if (db.leagues.some((l) => l.slug === row.slug)) throw new Error('That web address is taken.');
      if (trial && !(db.accounts[row.ownerUserId] || {}).trialStartedAt) await this.saveAccount(row.ownerUserId, trial);
      const l = this.seedLeague({ ...row, compPlan: null });
      db.memberships.push({ leagueId: l.id, userId: row.ownerUserId, role: 'owner', joinedAt: now().toISOString() });
      const s = storeFor(l.slug); // the league's own (empty) store
      await s.write((t) => t.setSettings({ name: row.name }));
      return clone(l);
    },

    async updateLeague(id, patch) {
      const l = league(id);
      ['isPublic', 'ratingSystem', 'inviteCode', 'compPlan', 'name', 'status', 'timeZone', 'inviteOn', 'tvInvite', 'archivedAt', 'deletedAt'].forEach((k) => { if (k in patch) l[k] = patch[k]; });
      if (patch.compPlan) l.status = 'active'; // a comped league is never read-only
      if ('compPlan' in patch) Object.assign(l, patch.compPlan ? { compUntil: patch.compUntil || null, compReason: patch.compReason || 'Set by the operator' } : { compUntil: null, compReason: null });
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
      return m ? { role: m.role, joinedAt: m.joinedAt, viewOnly: m.viewOnly === true } : null;
    },
    async leaguesOfUser(userId) {
      return db.memberships.filter((m) => m.userId === userId && here(league(m.leagueId))).map((m) => ({ ...clone(league(m.leagueId)), role: m.role, viewOnly: m.viewOnly === true }));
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
      league(leagueId).keptAt = null;
    },

    // ---- Phase 24: what stays open past a plan's limits (plans.js shareOut) ----
    async standing(userId) {
      const out = [];
      for (const m of db.memberships.filter((x) => x.userId === userId && open(league(x.leagueId)))) {
        const l = league(m.leagueId);
        const [games, me] = await storeFor(l.slug).read(async (t) => [await t.games(), await t.playerOfUser(userId)]);
        const last = (list) => list.map((g) => new Date(g.Date).toISOString()).sort().pop() || null;
        const mine = me ? games.filter((g) => [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].indexOf(me.Name) !== -1) : [];
        out.push({
          leagueId: l.id, slug: l.slug, name: l.name, role: m.role, comped: Boolean(l.compPlan && (!l.compUntil || Date.parse(l.compUntil) > now().getTime())), open: l.status !== 'read_only',
          viewOnly: m.viewOnly === true, keepRun: Boolean(l.keptAt), keepPlay: Boolean(m.keptAt),
          lastGameAt: last(games), myLastGameAt: last(mine), createdAt: l.createdAt || null, joinedAt: m.joinedAt,
        });
      }
      return out;
    },
    async applyStanding(userId, { plan, leagues, members, clearRun, clearPlay }) {
      leagues.forEach((x) => { league(x.leagueId).status = x.open ? 'active' : 'read_only'; });
      members.forEach((x) => { db.memberships.forEach((m) => { if (m.leagueId === x.leagueId && m.userId === userId) m.viewOnly = x.viewOnly; }); });
      if (clearRun) db.leagues.forEach((l) => { if (l.ownerUserId === userId) l.keptAt = null; });
      if (clearPlay) db.memberships.forEach((m) => { if (m.userId === userId) m.keptAt = null; });
      const a = db.accounts[userId];
      if (a) Object.assign(a, { settledPlan: plan }, clearRun ? { runPickedAt: null } : {}, clearPlay ? { playPickedAt: null } : {});
    },
    async setKeeps(userId, kind, leagueIds) {
      const at = (id) => (leagueIds.indexOf(id) !== -1 ? now().toISOString() : null);
      if (kind === 'run') db.leagues.forEach((l) => { if (l.ownerUserId === userId) l.keptAt = at(l.id); });
      else db.memberships.forEach((m) => { if (m.userId === userId) m.keptAt = at(m.leagueId); });
    },
    async peopleElsewhere(leagueId) {
      return db.memberships.filter((m) => m.leagueId === leagueId && db.memberships.some((o) => o.userId === m.userId && o.leagueId !== leagueId && open(league(o.leagueId)))).map((m) => m.userId);
    },
    async viewOnlyPeople(leagueIds) {
      const ids = db.memberships.filter((m) => leagueIds.indexOf(m.leagueId) !== -1).map((m) => m.userId);
      return [...new Set(ids)].filter((id) => db.memberships.some((m) => m.userId === id && m.viewOnly));
    },

    // ---- Phase 24: handing a league to someone else ----
    async memberAccounts(leagueId) {
      return db.memberships.filter((m) => m.leagueId === leagueId)
        .map((m) => ({ userId: m.userId, role: m.role, joinedAt: m.joinedAt, owned: db.memberships.filter((o) => o.userId === m.userId && o.role === 'owner' && open(league(o.leagueId))).length, account: clone(db.accounts[m.userId] || null) }));
    },
    async openOffer(leagueId, nowIso) { return clone(db.handovers.find((h) => h.leagueId === leagueId && !h.closedAt && h.expiresAt > nowIso) || null); },
    async offersTo(userId, nowIso) { return clone(db.handovers.filter((h) => h.toUserId === userId && !h.closedAt && h.expiresAt > nowIso)); },
    async createOffer(row) {
      const at = now().toISOString();
      db.handovers.forEach((h) => { if (h.leagueId === row.leagueId && !h.closedAt) h.closedAt = at; });
      db.handovers.push({ id: 'h' + (db.handovers.length + 1), createdAt: at, closedAt: null, accepted: false, ...row });
    },
    async closeOffer(id, accepted) { db.handovers.forEach((h) => { if (h.id === id && !h.closedAt) Object.assign(h, { closedAt: now().toISOString(), accepted }); }); },
    // The database does this by itself when an account is deleted.
    async dropUser(userId) {
      db.memberships = db.memberships.filter((m) => m.userId !== userId);
      db.leagues.forEach((l) => { if (l.ownerUserId === userId) l.ownerUserId = null; });
      delete db.accounts[userId];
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
    async dropNewPlayer(leagueId, playerId, userId) {
      const d = storeFor(league(leagueId).slug).db;
      const p = d.players.find((x) => x.PlayerId === playerId);
      if (!p || d.links[playerId] !== userId || d.games.some((g) => [g.SideA_Player1, g.SideA_Player2, g.SideB_Player1, g.SideB_Player2].indexOf(p.Name) !== -1)) return;
      d.players = d.players.filter((x) => x !== p);
      delete d.links[playerId];
    },
    async unlinkPlayerOfUser(leagueId, userId) {
      await storeFor(league(leagueId).slug).write((t) => t.unlinkUser(userId));
    },

    async bracketCount(ownerUserId, month) {
      return db.bracketLog.filter((b) => b.ownerUserId === ownerUserId && b.month === month).length;
    },
    async takeBracketSpot(ownerUserId, leagueId, month, limit) {
      if (limit !== null && db.bracketLog.filter((b) => b.ownerUserId === ownerUserId && b.month === month).length >= limit) return null;
      const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      db.bracketLog.push({ id, ownerUserId, leagueId, month });
      return id;
    },
    async giveBackBracketSpot(id) { db.bracketLog = db.bracketLog.filter((b) => b.id !== id); },

    async flag(key) { return Boolean(db.flags[key]); },

    // ---- Phase 25: the activity log, notices for one person, the hourly job ----
    async addActivity(leagueId, row) {
      db.activity.push({ id: String(db.activity.length + 1), leagueId, at: now().toISOString(), ...clone(row) });
    },
    async activity(leagueId, before, limit) {
      return db.activity.filter((a) => a.leagueId === leagueId && (!before || Number(a.id) < Number(before))).reverse().slice(0, limit)
        .map((a) => ({ id: a.id, at: a.at, actor: a.actor, kind: a.kind, text: a.text }));
    },
    async personPhones(userId) {
      const phones = {};
      db.leagues.forEach((l) => storeFor(l.slug).db.pushSubscriptions.forEach((s) => { if (s.userId === userId && s.kinds.indexOf('mine') !== -1) phones[s.endpoint] = clone(s); }));
      return Object.values(phones);
    },
    async forgetPhones(endpoints) {
      db.leagues.forEach((l) => { const s = storeFor(l.slug).db; s.pushSubscriptions = s.pushSubscriptions.filter((x) => endpoints.indexOf(x.endpoint) === -1); });
    },
    async forgetPhonesIn(leagueId, userId) {
      const s = storeFor(league(leagueId).slug).db;
      s.pushSubscriptions = s.pushSubscriptions.filter((x) => x.userId !== userId);
    },
    async trialsEnding(nowIso, soonIso) {
      return clone(Object.values(db.accounts).filter((a) => a.trialEndsAt && a.trialEndsAt > nowIso && a.trialEndsAt <= soonIso));
    },
    async markTrialReminded(userId, step) {
      const a = db.accounts[userId];
      if (!a || (a.trialReminded && a.trialReminded <= step)) return false;
      a.trialReminded = step;
      return true;
    },
    async useJobToken(token) {
      const job = db.jobTokens[token] || null;
      delete db.jobTokens[token];
      return job;
    },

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
