// League data in Postgres (the `league` schema), for the Edge Function.
// Same interface as store-memory.js. Turns rows into the Sheet-shaped records
// the handler works with (players by name, ISO dates, '' for blank cells).
//
// Writes run in one transaction holding the league's advisory lock, so they
// happen one at a time like Code.gs's script lock. Live taps use a separate
// lock per court so they never wait behind a save.

const blank = (v) => (v === null || v === undefined ? '' : v);
const iso = (d) => (d instanceof Date ? d.toISOString() : String(d || ''));

export function createPgStore(sql, leagueSlug) {
  // Looked up once per request, never kept between requests: a league that
  // is re-imported or restored gets a new id, and a warm function instance
  // must not keep reading the old (deleted) one.
  async function lookUpLeague() {
    const rows = await sql`select id from league.leagues where slug = ${leagueSlug}`;
    if (!rows.length) throw new Error('This league isn’t set up yet (' + leagueSlug + ')');
    return rows[0].id;
  }

  function txOf(q, L) {
    const league = async () => L;
    let playerIds = null; // name -> id, loaded once per request
    async function idsByName() {
      if (!playerIds) {
        const L = await league();
        const rows = await q`select id, name from league.players where league_id = ${L}`;
        playerIds = {};
        rows.forEach((r) => { playerIds[r.name] = r.id; });
      }
      return playerIds;
    }
    async function idOf(name) {
      if (!name) return null;
      const ids = await idsByName();
      if (!ids[name]) throw new Error('Player not found: ' + name);
      return ids[name];
    }

    return {
      async players() {
        const L = await league();
        const rows = await q`
          select legacy_id, name, rating, games_played, wins, losses, archived
          from league.players where league_id = ${L} order by position`;
        return rows.map((r) => ({
          PlayerId: r.legacy_id, Name: r.name, Elo: r.rating, GamesPlayed: r.games_played,
          Wins: r.wins, Losses: r.losses, Archived: r.archived,
        }));
      },

      async games() {
        const L = await league();
        const rows = await q`
          select g.legacy_id, g.played_at, g.format, a1.name a1, a2.name a2, b1.name b1, b2.name b2,
                 g.score_a, g.score_b, g.winner, g.elo_delta_a, g.elo_delta_b,
                 g.elo_delta_a1, g.elo_delta_a2, g.elo_delta_b1, g.elo_delta_b2
          from league.games g
          join league.players a1 on a1.id = g.side_a_player1
          left join league.players a2 on a2.id = g.side_a_player2
          join league.players b1 on b1.id = g.side_b_player1
          left join league.players b2 on b2.id = g.side_b_player2
          where g.league_id = ${L} order by g.seq`;
        return rows.map((r) => ({
          GameId: r.legacy_id, Date: iso(r.played_at), Format: r.format,
          SideA_Player1: r.a1, SideA_Player2: blank(r.a2), SideB_Player1: r.b1, SideB_Player2: blank(r.b2),
          ScoreA: r.score_a, ScoreB: r.score_b, Winner: r.winner,
          EloDeltaA: r.elo_delta_a, EloDeltaB: r.elo_delta_b, EloDeltaA1: r.elo_delta_a1,
          EloDeltaA2: blank(r.elo_delta_a2), EloDeltaB1: r.elo_delta_b1, EloDeltaB2: blank(r.elo_delta_b2),
        }));
      },

      async rallySummary() {
        const L = await league();
        const rows = await q`
          select g.legacy_id, count(*)::int as count, max(r.elapsed_sec)::int as duration
          from league.rallies r join league.games g on g.id = r.game_id
          where g.league_id = ${L} group by g.legacy_id`;
        const out = {};
        rows.forEach((r) => { out[r.legacy_id] = { count: r.count, durationSec: Math.max(0, r.duration || 0) }; });
        return out;
      },

      async rallyCount() {
        const L = await league();
        const rows = await q`select count(*)::int as n from league.rallies r join league.games g on g.id = r.game_id where g.league_id = ${L}`;
        return rows[0].n;
      },

      async gameRallies(gameId) {
        const L = await league();
        const rows = await q`
          select r.seq, r.elapsed_sec, r.serving_side, p.name server, r.server_number, r.result, r.score_a, r.score_b
          from league.rallies r
          join league.games g on g.id = r.game_id
          join league.players p on p.id = r.server_id
          where g.league_id = ${L} and g.legacy_id = ${String(gameId)} order by r.seq`;
        return rows.map((r) => ({
          GameId: gameId, Seq: r.seq, ElapsedSec: r.elapsed_sec, ServingSide: r.serving_side, Server: r.server,
          ServerNumber: blank(r.server_number), Result: r.result, ScoreA: r.score_a, ScoreB: r.score_b,
        }));
      },

      // Several games' rallies in one go, for the recaps (Phase 27).
      async rallyLogs(gameIds) {
        const L = await league();
        const out = {};
        if (!gameIds.length) return out;
        const rows = await q`
          select g.legacy_id, r.elapsed_sec, r.serving_side, p.name server, r.result
          from league.rallies r
          join league.games g on g.id = r.game_id
          join league.players p on p.id = r.server_id
          where g.league_id = ${L} and g.legacy_id = any(${gameIds}) order by g.legacy_id, r.seq`;
        rows.forEach((r) => {
          (out[r.legacy_id] = out[r.legacy_id] || []).push({ ElapsedSec: r.elapsed_sec, ServingSide: r.serving_side, Server: r.server, Result: r.result });
        });
        return out;
      },

      async teams() {
        const L = await league();
        const rows = await q`
          select t.legacy_id, p1.name p1, p2.name p2, t.name, t.color, t.created_at, t.archived
          from league.teams t
          join league.players p1 on p1.id = t.player1_id
          join league.players p2 on p2.id = t.player2_id
          where t.league_id = ${L} order by t.created_at, t.legacy_id`;
        return rows.map((r) => ({ TeamId: r.legacy_id, Player1: r.p1, Player2: r.p2, Name: r.name, Color: r.color, CreatedAt: iso(r.created_at), Archived: r.archived }));
      },

      async brackets() {
        const L = await league();
        const rows = await q`select legacy_id, name, status, version, updated_at, data from league.brackets where league_id = ${L} order by created_at, legacy_id`;
        return rows.map((r) => ({ BracketId: r.legacy_id, Name: r.name, Status: r.status, Version: r.version, UpdatedAt: iso(r.updated_at), Data: r.data }));
      },

      async settings() {
        const L = await league();
        const rows = await q`select name, dupr_anchor from league.leagues where id = ${L}`;
        return { name: rows[0].name || '', duprAnchor: rows[0].dupr_anchor || null };
      },

      async setSettings(patch) {
        const L = await league();
        if ('name' in patch) await q`update league.leagues set name = ${patch.name} where id = ${L}`;
        if ('duprAnchor' in patch) await q`update league.leagues set dupr_anchor = ${patch.duprAnchor ? q.json(patch.duprAnchor) : null} where id = ${L}`;
      },

      async addPlayer(row) {
        const L = await league();
        await q`
          insert into league.players (league_id, legacy_id, position, name, rating, games_played, wins, losses, archived)
          values (${L}, ${row.PlayerId},
                  (select coalesce(max(position), 0) + 1 from league.players where league_id = ${L}),
                  ${row.Name}, ${row.Elo}, 0, 0, 0, false)`;
        playerIds = null;
      },

      async setPlayerArchived(id, archived) {
        const L = await league();
        await q`update league.players set archived = ${archived} where league_id = ${L} and legacy_id = ${id}`;
      },

      async saveStats(stats) {
        const L = await league();
        const list = Object.keys(stats).map((name) => ({ name, rating: stats[name].Elo, gp: stats[name].GamesPlayed, w: stats[name].Wins, l: stats[name].Losses }));
        if (!list.length) return;
        await q`
          update league.players p
          set rating = v.rating, games_played = v.gp, wins = v.w, losses = v.l
          from jsonb_to_recordset(${q.json(list)}) as v(name text, rating int, gp int, w int, l int)
          where p.league_id = ${L} and p.name = v.name
            and (p.rating, p.games_played, p.wins, p.losses) is distinct from (v.rating, v.gp, v.w, v.l)`;
      },

      async nextGameId() {
        const L = await league();
        const rows = await q`select coalesce(max(substring(legacy_id from 2)::int), 0) + 1 as n from league.games where league_id = ${L}`;
        return 'g' + rows[0].n;
      },

      async addGame(row) {
        const L = await league();
        const [a1, a2, b1, b2] = await Promise.all([row.SideA_Player1, row.SideA_Player2, row.SideB_Player1, row.SideB_Player2].map(idOf));
        await q`
          insert into league.games (league_id, legacy_id, seq, played_at, format,
            side_a_player1, side_a_player2, side_b_player1, side_b_player2, score_a, score_b, winner)
          values (${L}, ${row.GameId},
                  (select coalesce(max(seq), 0) + 1 from league.games where league_id = ${L}),
                  ${row.Date}, ${row.Format}, ${a1}, ${a2}, ${b1}, ${b2}, ${row.ScoreA}, ${row.ScoreB}, '')`;
      },

      async updateGame(row) {
        const L = await league();
        const [a1, a2, b1, b2] = await Promise.all([row.SideA_Player1, row.SideA_Player2, row.SideB_Player1, row.SideB_Player2].map(idOf));
        await q`
          update league.games set played_at = ${row.Date}, format = ${row.Format},
            side_a_player1 = ${a1}, side_a_player2 = ${a2}, side_b_player1 = ${b1}, side_b_player2 = ${b2},
            score_a = ${row.ScoreA}, score_b = ${row.ScoreB}
          where league_id = ${L} and legacy_id = ${row.GameId}`;
      },

      async deleteGame(gameId) {
        const L = await league();
        await q`delete from league.games where league_id = ${L} and legacy_id = ${gameId}`;
      },

      async saveGameRatings(rows) {
        const L = await league();
        const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
        const list = rows.map((r) => ({
          id: r.GameId, w: r.Winner, a: num(r.EloDeltaA), b: num(r.EloDeltaB),
          a1: num(r.EloDeltaA1), a2: num(r.EloDeltaA2), b1: num(r.EloDeltaB1), b2: num(r.EloDeltaB2),
        }));
        if (!list.length) return;
        await q`
          update league.games g
          set winner = v.w, elo_delta_a = v.a, elo_delta_b = v.b,
              elo_delta_a1 = v.a1, elo_delta_a2 = v.a2, elo_delta_b1 = v.b1, elo_delta_b2 = v.b2
          from jsonb_to_recordset(${q.json(list)}) as v(id text, w text, a int, b int, a1 int, a2 int, b1 int, b2 int)
          where g.league_id = ${L} and g.legacy_id = v.id
            and (g.winner, g.elo_delta_a, g.elo_delta_b, g.elo_delta_a1, g.elo_delta_a2, g.elo_delta_b1, g.elo_delta_b2)
                is distinct from (v.w, v.a, v.b, v.a1, v.a2, v.b1, v.b2)`;
      },

      async addRallies(gameId, rows) {
        const L = await league();
        const ids = await idsByName();
        const list = rows.map((r) => {
          if (!ids[r[3]]) throw new Error('Player not found: ' + r[3]);
          return { seq: r[0], t: r[1], side: r[2], server: ids[r[3]], num: r[4] === '' ? null : r[4], result: r[5], a: r[6], b: r[7] };
        });
        await q`
          insert into league.rallies (game_id, seq, elapsed_sec, serving_side, server_id, server_number, result, score_a, score_b)
          select g.id, v.seq, v.t, v.side, v.server, v.num, v.result, v.a, v.b
          from jsonb_to_recordset(${q.json(list)}) as v(seq int, t int, side text, server uuid, num int, result text, a int, b int),
               league.games g
          where g.league_id = ${L} and g.legacy_id = ${gameId}`;
      },

      async deleteRallies(gameId) {
        const L = await league();
        const rows = await q`
          delete from league.rallies r using league.games g
          where r.game_id = g.id and g.league_id = ${L} and g.legacy_id = ${gameId}
          returning r.seq`;
        return rows.length;
      },

      async addTeam(row) {
        const L = await league();
        const [p1, p2] = await Promise.all([idOf(row.Player1), idOf(row.Player2)]);
        await q`
          insert into league.teams (league_id, legacy_id, player1_id, player2_id, name, color, created_at)
          values (${L}, ${row.TeamId}, ${p1}, ${p2}, ${row.Name}, ${row.Color}, ${row.CreatedAt})`;
      },

      async updateTeam(row) {
        const L = await league();
        await q`update league.teams set name = ${row.Name}, color = ${row.Color} where league_id = ${L} and legacy_id = ${row.TeamId}`;
      },

      async archiveTeam(id) {
        const L = await league();
        await q`update league.teams set archived = true where league_id = ${L} and legacy_id = ${id}`;
      },

      async addBracket(row) {
        const L = await league();
        await q`
          insert into league.brackets (league_id, legacy_id, name, status, version, updated_at, data)
          values (${L}, ${row.BracketId}, ${row.Name}, ${row.Status}, ${row.Version}, ${row.UpdatedAt}, ${q.json(row.Data)})`;
      },

      async updateBracket(row) {
        const L = await league();
        await q`
          update league.brackets set name = ${row.Name}, status = ${row.Status}, version = ${row.Version},
            updated_at = ${row.UpdatedAt}, data = ${q.json(row.Data)}
          where league_id = ${L} and legacy_id = ${row.BracketId}`;
      },

      async setBracketStatus(id, status) {
        const L = await league();
        await q`update league.brackets set status = ${status} where league_id = ${L} and legacy_id = ${id}`;
      },

      async requestResult(key, maxAgeMs) {
        const L = await league();
        const rows = await q`
          select result from league.request_results
          where league_id = ${L} and key = ${key} and created_at > now() - make_interval(secs => ${maxAgeMs / 1000})`;
        return rows.length ? rows[0].result : null;
      },

      async saveRequestResult(key, result) {
        const L = await league();
        await q`delete from league.request_results where league_id = ${L} and created_at < now() - interval '1 day'`;
        await q`
          insert into league.request_results (league_id, key, result) values (${L}, ${key}, ${q.json(result)})
          on conflict (league_id, key) do update set result = excluded.result, created_at = now()`;
      },

      async liveRecord(court) {
        const L = await league();
        const rows = await q`select record from league.live_games where league_id = ${L} and court = ${court}`;
        return rows.length ? rows[0].record : null;
      },

      async liveVersion(court) {
        const L = await league();
        const rows = await q`select version from league.live_games where league_id = ${L} and court = ${court}`;
        return rows.length ? rows[0].version : null;
      },

      async putLive(court, record) {
        const L = await league();
        await q`
          insert into league.live_games (league_id, court, record, version, updated_at)
          values (${L}, ${court}, ${q.json(record)}, ${record.version}, now())
          on conflict (league_id, court) do update
            set record = excluded.record, version = excluded.version, updated_at = excluded.updated_at`;
      },

      async clearLive(court) {
        const L = await league();
        await q`delete from league.live_games where league_id = ${L} and court = ${court}`;
      },

      // ---- Player accounts (Phase 17) ----

      async playerOfUser(userId) {
        const L = await league();
        const rows = await q`select legacy_id, name, archived from league.players where league_id = ${L} and user_id = ${userId}`;
        return rows.length ? { PlayerId: rows[0].legacy_id, Name: rows[0].name, Archived: rows[0].archived } : null;
      },

      async playerUser(playerId) {
        const L = await league();
        const rows = await q`select user_id from league.players where league_id = ${L} and legacy_id = ${playerId}`;
        return rows.length && rows[0].user_id ? rows[0].user_id : null;
      },

      async linkPlayer(playerId, userId) {
        const L = await league();
        await q`update league.players set user_id = ${userId} where league_id = ${L} and legacy_id = ${playerId}`;
      },

      async unlinkPlayer(playerId) {
        const L = await league();
        await q`update league.players set user_id = null where league_id = ${L} and legacy_id = ${playerId}`;
      },

      async unlinkUser(userId) {
        const L = await league();
        await q`update league.players set user_id = null where league_id = ${L} and user_id = ${userId}`;
      },

      async linkedPlayerIds() {
        const L = await league();
        const rows = await q`select legacy_id from league.players where league_id = ${L} and user_id is not null order by position`;
        return rows.map((r) => r.legacy_id);
      },

      async addInvite(playerId, hash, expiresAt) {
        const L = await league();
        const rows = await q`select id from league.players where league_id = ${L} and legacy_id = ${playerId}`;
        if (!rows.length) throw new Error('Player not found: ' + playerId);
        await q`delete from league.claim_codes where league_id = ${L} and player_id = ${rows[0].id} and used_at is null`;
        await q`
          insert into league.claim_codes (league_id, player_id, code_hash, expires_at)
          values (${L}, ${rows[0].id}, ${hash}, ${expiresAt})`;
      },

      async inviteByHash(hash) {
        const L = await league();
        const rows = await q`
          select p.legacy_id, c.code_hash, c.expires_at, c.used_at
          from league.claim_codes c join league.players p on p.id = c.player_id
          where c.league_id = ${L} and c.code_hash = ${hash}`;
        if (!rows.length) return null;
        const r = rows[0];
        return { PlayerId: r.legacy_id, Hash: r.code_hash, ExpiresAt: iso(r.expires_at), UsedAt: r.used_at ? iso(r.used_at) : null };
      },

      async useInvite(hash, userId) {
        const L = await league();
        await q`update league.claim_codes set used_at = now(), used_by = ${userId} where league_id = ${L} and code_hash = ${hash}`;
      },

      async setGameSource(gameId, userId, source) {
        const L = await league();
        await q`update league.games set created_by = ${userId}, source = ${source} where league_id = ${L} and legacy_id = ${gameId}`;
      },

      async gameSource(gameId) {
        const L = await league();
        const rows = await q`select created_by, source, created_at from league.games where league_id = ${L} and legacy_id = ${gameId}`;
        return rows.length ? { CreatedBy: rows[0].created_by, Source: rows[0].source, AddedAt: iso(rows[0].created_at) } : null;
      },

      async playerGames(sinceIso) {
        const L = await league();
        const rows = await q`
          select g.legacy_id, g.created_at, p.name as added_by
          from league.games g
          left join league.players p on p.league_id = g.league_id and p.user_id = g.created_by
          where g.league_id = ${L} and g.source = 'player' and g.created_at >= ${sinceIso}
          order by g.created_at desc limit 100`;
        return rows.map((r) => ({ GameId: r.legacy_id, AddedAt: iso(r.created_at), AddedBy: r.added_by || '' }));
      },

      async checkIns(day) {
        const L = await league();
        const rows = await q`
          select p.name from league.checkins c join league.players p on p.id = c.player_id
          where c.league_id = ${L} and c.day = ${day} and not p.archived order by p.name`;
        return rows.map((r) => r.name);
      },

      async setCheckIn(playerId, day, here) {
        const L = await league();
        if (here) {
          await q`
            insert into league.checkins (league_id, player_id, day)
            select ${L}, p.id, ${day} from league.players p where p.league_id = ${L} and p.legacy_id = ${playerId}
            on conflict (league_id, day, player_id) do update set checked_in_at = now()`;
        } else {
          await q`
            delete from league.checkins c using league.players p
            where c.player_id = p.id and p.league_id = ${L} and p.legacy_id = ${playerId}
              and c.league_id = ${L} and c.day = ${day}`;
        }
      },

      // Push notifications (Phase 18d)
      async pushSubscriptions(kind) {
        const L = await league();
        const rows = await q`
          select endpoint, p256dh, auth, kinds from league.push_subscriptions
          where league_id = ${L} and ${kind}::text = any(kinds)`;
        return rows.map((r) => ({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, kinds: r.kinds }));
      },

      async pushSubscriptionCount() {
        const L = await league();
        const rows = await q`select count(*)::int as n from league.push_subscriptions where league_id = ${L}`;
        return rows[0].n;
      },

      async hasPushSubscription(endpoint) {
        const L = await league();
        const rows = await q`select 1 from league.push_subscriptions where league_id = ${L} and endpoint = ${endpoint}`;
        return rows.length > 0;
      },

      async pushKinds(endpoint) {
        const L = await league();
        const rows = await q`select kinds from league.push_subscriptions where league_id = ${L} and endpoint = ${endpoint}`;
        return rows.length ? rows[0].kinds : null;
      },

      async savePushSubscription(sub) {
        const L = await league();
        await q`
          insert into league.push_subscriptions (league_id, endpoint, p256dh, auth, kinds, user_id)
          values (${L}, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth}, ${sub.kinds}, ${sub.userId || null})
          on conflict (league_id, endpoint) do update
            set p256dh = excluded.p256dh, auth = excluded.auth, kinds = excluded.kinds, user_id = excluded.user_id, updated_at = now()`;
      },

      // Whose phone it is (Phase 25), for notices meant for one person.
      async setPushUser(endpoint, userId) {
        const L = await league();
        await q`
          update league.push_subscriptions set user_id = ${userId}
          where league_id = ${L} and endpoint = ${endpoint} and user_id is distinct from ${userId}`;
      },

      async removePushSubscription(endpoint) {
        const L = await league();
        await q`delete from league.push_subscriptions where league_id = ${L} and endpoint = ${endpoint}`;
      },

      async profile(userId) {
        const rows = await q`select display_name from public.profiles where id = ${userId}`;
        return rows.length ? { displayName: rows[0].display_name } : null;
      },

      async setProfileName(userId, name) {
        await q`update public.profiles set display_name = ${name} where id = ${userId}`;
      },

      // Phase 17c: one username per account, kept in lower case. The email
      // comes from the account itself, so it can't drift.
      async usernameOf(userId) {
        const rows = await q`select username from league.usernames where user_id = ${userId}`;
        return rows.length ? rows[0].username : null;
      },

      async userByUsername(username) {
        const rows = await q`
          select u.user_id, a.email from league.usernames u
          join auth.users a on a.id = u.user_id
          where u.username = ${username}`;
        return rows.length ? { userId: rows[0].user_id, email: rows[0].email || '' } : null;
      },

      async setUsername(userId, username) {
        await q`
          insert into league.usernames (user_id, username) values (${userId}, ${username})
          on conflict (user_id) do update set username = excluded.username, updated_at = now()`;
      },

      async removeUsername(userId) {
        await q`delete from league.usernames where user_id = ${userId}`;
      },
    };
  }

  async function locked(key, fn) {
    const L = await lookUpLeague();
    return sql.begin(async (t) => {
      await t`select pg_advisory_xact_lock(hashtextextended(${key + ':' + L}, 0))`;
      // json() lives on the root sql object; expose it on the transaction too.
      t.json = sql.json;
      return fn(txOf(t, L));
    });
  }

  const root = sql;
  const at = (ms) => new Date(ms).toISOString();
  return {
    // Passcode try limit: wrong tries per hashed network address, newest first.
    async passcodeTries(key, sinceMs) {
      const L = await lookUpLeague();
      const rows = await sql`
        select tried_at from league.passcode_tries
        where league_id = ${L} and client_key = ${key} and not cleared and tried_at >= ${at(sinceMs)}
        order by tried_at desc limit 20`;
      return rows.map((r) => new Date(r.tried_at).getTime());
    },
    async addPasscodeTry(key, atMs, pruneBeforeMs) {
      const L = await lookUpLeague();
      await sql`delete from league.passcode_tries where league_id = ${L} and tried_at < ${at(pruneBeforeMs)}`;
      await sql`insert into league.passcode_tries (league_id, client_key, tried_at) values (${L}, ${key}, ${at(atMs)})`;
    },
    async clearPasscodeTries(key) {
      const L = await lookUpLeague();
      await sql`update league.passcode_tries set cleared = true where league_id = ${L} and client_key = ${key} and not cleared`;
    },
    async wrongPasscodeTries(sinceMs) {
      const L = await lookUpLeague();
      const rows = await sql`select count(*)::int as n from league.passcode_tries where league_id = ${L} and tried_at >= ${at(sinceMs)}`;
      return rows[0].n;
    },
    read: async (fn) => fn(txOf(root, await lookUpLeague())),
    write: (fn) => locked('league', fn),
    live: (court, fn) => locked('live:' + court, fn),
  };
}
