// Accounts, leagues and memberships in Postgres (Phase 19), for the Edge
// Function. Same interface as platform-memory.js. The database repeats the
// most important limits with triggers (migration phase19_plans), so a bug
// here can't push a league past its plan.

const pad2 = (v) => String(v).padStart(2, '0');
const isoDate = (d) => (d instanceof Date ? d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) : String(d).slice(0, 10));

function pollOut(r) {
  if (!r) return null;
  return {
    id: r.id, leagueId: r.league_id, createdBy: r.created_by || null, date: isoDate(r.play_date), startTime: String(r.start_time).slice(0, 5),
    minutes: Number(r.minutes), note: r.note || '', closesAt: iso(r.closes_at), cancelledAt: iso(r.cancelled_at), createdAt: iso(r.created_at),
  };
}

const iso = (d) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

function leagueOut(r) {
  if (!r) return null;
  return {
    id: r.id, slug: r.slug, name: r.name, ownerUserId: r.owner_user_id || null, compPlan: r.comp_plan || null,
    ratingSystem: r.rating_system || 'elo', isPublic: r.is_public === true, inviteCode: r.invite_code || null,
    timeZone: r.time_zone || 'America/Chicago', status: r.status || 'active',
    compUntil: iso(r.comp_until), compReason: r.comp_reason || null, archivedAt: iso(r.archived_at), deletedAt: iso(r.deleted_at),
    inviteOn: r.invite_on !== false, tvInvite: r.tv_invite === true,
  };
}

function accountOut(r) {
  if (!r) return null;
  return {
    userId: r.user_id, compPlan: r.comp_plan || null, compUntil: iso(r.comp_until), compReason: r.comp_reason || null,
    trialStartedAt: iso(r.trial_started_at), trialEndsAt: iso(r.trial_ends_at),
    isOperator: r.is_operator === true, isTest: r.is_test === true, label: r.label || '',
    trialReminded: r.trial_reminded || null,
    settledPlan: r.settled_plan || null, runPickedAt: iso(r.run_picked_at), playPickedAt: iso(r.play_picked_at),
  };
}

function offerOut(r) {
  if (!r) return null;
  return { id: String(r.id), leagueId: r.league_id, fromUserId: r.from_user_id, toUserId: r.to_user_id, createdAt: iso(r.created_at), expiresAt: iso(r.expires_at) };
}

export function createPgPlatformStore(sql) {
  async function nextPlayer(q, leagueId) {
    const rows = await q`
      select coalesce(max(substring(legacy_id from 2)::int), 0) + 1 as n, coalesce(max(position), 0) + 1 as pos
      from league.players where league_id = ${leagueId}`;
    return { legacyId: 'p' + rows[0].n, position: rows[0].pos };
  }

  // Phase 31: things that count against one person's plan wait for each other,
  // for as long as transaction `t` lasts.
  const oneAtATime = (t, userId) => t`select pg_advisory_xact_lock(hashtextextended(${'standing:' + userId}, 0))`;

  return {
    // A deleted league (Phase 25) is gone from everything here except
    // deletedLeagues() and slugTaken().
    async leagueBySlug(slug) {
      const rows = await sql`select * from league.leagues where slug = ${slug} and deleted_at is null`;
      return leagueOut(rows[0]);
    },
    async leagueByInvite(code) {
      const rows = await sql`select * from league.leagues where invite_code = ${code} and deleted_at is null`;
      return leagueOut(rows[0]);
    },
    async leagueById(id) {
      const rows = await sql`select * from league.leagues where id = ${id} and deleted_at is null`;
      return leagueOut(rows[0]);
    },
    async allLeagues() {
      const rows = await sql`select * from league.leagues where deleted_at is null order by created_at`;
      return rows.map(leagueOut);
    },
    async slugTaken(slug) {
      const rows = await sql`select 1 from league.leagues where slug = ${slug}`;
      return rows.length > 0;
    },
    // Leagues that can still be brought back: one owner's, or everyone's.
    async deletedLeagues(userId) {
      const rows = userId
        ? await sql`select * from league.leagues where deleted_at is not null and owner_user_id = ${userId} order by deleted_at desc`
        : await sql`select * from league.leagues where deleted_at is not null order by deleted_at desc`;
      return rows.map(leagueOut);
    },

    // One transaction: the league, then its owner (the owner trigger checks
    // the owner's "leagues you can run" limit).
    // Phase 31: one at a time per person, so the database's check on how many
    // leagues they can run or be in sees the one before it.
    async createLeague(row) {
      return sql.begin(async (t) => {
        await oneAtATime(t, row.ownerUserId);
        if (row.trial) {
          await t`insert into league.accounts (user_id) values (${row.ownerUserId}) on conflict (user_id) do nothing`;
          await t`update league.accounts set trial_started_at = ${row.trial.trialStartedAt}, trial_ends_at = ${row.trial.trialEndsAt}, updated_at = now() where user_id = ${row.ownerUserId} and trial_started_at is null`;
        }
        const rows = await t`
          insert into league.leagues (slug, name, owner_user_id, is_public, invite_code, time_zone)
          values (${row.slug}, ${row.name}, ${row.ownerUserId}, ${row.isPublic}, ${row.inviteCode}, ${row.timeZone})
          returning *`;
        await t`insert into league.memberships (league_id, user_id, role) values (${rows[0].id}, ${row.ownerUserId}, 'owner')`;
        return leagueOut(rows[0]);
      });
    },

    async updateLeague(id, patch) {
      if ('isPublic' in patch) await sql`update league.leagues set is_public = ${patch.isPublic} where id = ${id}`;
      if ('ratingSystem' in patch) await sql`update league.leagues set rating_system = ${patch.ratingSystem} where id = ${id}`;
      if ('inviteCode' in patch) await sql`update league.leagues set invite_code = ${patch.inviteCode} where id = ${id}`;
      // A comped league is never read-only (Phase 24; the table checks it too).
      if ('compPlan' in patch) await sql`update league.leagues set comp_plan = ${patch.compPlan}, comp_reason = ${patch.compPlan ? patch.compReason || 'Set by the operator' : null}, comp_until = ${patch.compPlan ? patch.compUntil || null : null}, status = case when ${patch.compPlan}::text is null then status else 'active' end where id = ${id}`;
      if ('name' in patch) await sql`update league.leagues set name = ${patch.name} where id = ${id}`;
      if ('status' in patch) await sql`update league.leagues set status = ${patch.status} where id = ${id}`;
      // Phase 25
      if ('timeZone' in patch) await sql`update league.leagues set time_zone = ${patch.timeZone} where id = ${id}`;
      if ('inviteOn' in patch) await sql`update league.leagues set invite_on = ${patch.inviteOn} where id = ${id}`;
      if ('tvInvite' in patch) await sql`update league.leagues set tv_invite = ${patch.tvInvite} where id = ${id}`;
      if ('archivedAt' in patch || 'deletedAt' in patch) {
        // One statement, so a league never shows half closed.
        await sql`
          update league.leagues set
            archived_at = case when ${'archivedAt' in patch} then ${patch.archivedAt || null}::timestamptz else archived_at end,
            deleted_at = case when ${'deletedAt' in patch} then ${patch.deletedAt || null}::timestamptz else deleted_at end
          where id = ${id}`;
      }
    },

    async account(userId) {
      const rows = await sql`select * from league.accounts where user_id = ${userId}`;
      return accountOut(rows[0]);
    },
    async saveAccount(userId, patch) {
      await sql`insert into league.accounts (user_id) values (${userId}) on conflict (user_id) do nothing`;
      const map = { compPlan: 'comp_plan', compUntil: 'comp_until', compReason: 'comp_reason', trialStartedAt: 'trial_started_at', trialEndsAt: 'trial_ends_at', trialReminded: 'trial_reminded', label: 'label', settledPlan: 'settled_plan', runPickedAt: 'run_picked_at', playPickedAt: 'play_picked_at' };
      for (const k of Object.keys(map)) {
        if (k in patch) await sql`update league.accounts set ${sql(map[k])} = ${patch[k]}, updated_at = now() where user_id = ${userId}`;
      }
      return this.account(userId);
    },
    async allAccounts() {
      const rows = await sql`
        select u.id as uid, u.email, a.* from auth.users u
        left join league.accounts a on a.user_id = u.id
        order by a.is_test desc nulls last, u.created_at`;
      return rows.map((r) => ({ ...(accountOut({ ...r, user_id: r.uid })), email: r.email || '' }));
    },
    async userExists(userId) {
      if (!/^[0-9a-f-]{36}$/i.test(String(userId))) return false;
      const rows = await sql`select 1 from auth.users where id = ${userId}`;
      return rows.length > 0;
    },
    async emailOf(userId) {
      const rows = await sql`select email from auth.users where id = ${userId}`;
      return rows.length ? rows[0].email || '' : '';
    },

    async membership(leagueId, userId) {
      const rows = await sql`select role, joined_at, view_only from league.memberships where league_id = ${leagueId} and user_id = ${userId}`;
      return rows.length ? { role: rows[0].role, joinedAt: iso(rows[0].joined_at), viewOnly: rows[0].view_only === true } : null;
    },
    async leaguesOfUser(userId) {
      const rows = await sql`
        select l.*, m.role, m.view_only
        from league.memberships m join league.leagues l on l.id = m.league_id
        where m.user_id = ${userId} and l.deleted_at is null order by m.joined_at`;
      return rows.map((r) => ({ ...leagueOut(r), role: r.role, viewOnly: r.view_only === true }));
    },
    async addMembership(leagueId, userId, role) {
      await sql.begin(async (t) => {
        await oneAtATime(t, userId);
        await t`insert into league.memberships (league_id, user_id, role) values (${leagueId}, ${userId}, ${role})`;
      });
    },
    async setRole(leagueId, userId, role) {
      await sql`update league.memberships set role = ${role} where league_id = ${leagueId} and user_id = ${userId}`;
    },
    async removeMembership(leagueId, userId) {
      await sql`delete from league.memberships where league_id = ${leagueId} and user_id = ${userId} and role <> 'owner'`;
    },
    // The old owner stays on as an admin. A member's row is updated, not
    // inserted over: an insert would run the "leagues you can be in" check
    // against a league they're already in. The owner's pick of what stays
    // open (kept_at) was theirs, so it doesn't move with the league.
    async transferOwnership(leagueId, userId) {
      await sql.begin(async (t) => {
        await oneAtATime(t, userId);
        await t`update league.memberships set role = 'admin' where league_id = ${leagueId} and role = 'owner'`;
        const moved = await t`update league.memberships set role = 'owner' where league_id = ${leagueId} and user_id = ${userId} returning user_id`;
        if (!moved.length) await t`insert into league.memberships (league_id, user_id, role) values (${leagueId}, ${userId}, 'owner')`;
        await t`update league.leagues set owner_user_id = ${userId}, kept_at = null where id = ${leagueId}`;
      });
    },

    // ---- Phase 24: what stays open past a plan's limits (plans.js shareOut) ----
    // An archived or deleted league (Phase 25) needs no spot, so it isn't here.
    async standing(userId) {
      const rows = await sql`
        select l.id, l.slug, l.name, l.comp_plan is not null and (l.comp_until is null or l.comp_until > now()) as comped, l.status, l.kept_at as keep_run, l.created_at,
          m.role, m.view_only, m.kept_at as keep_play, m.joined_at,
          (select max(g.created_at) from league.games g where g.league_id = l.id) as last_game,
          (select max(g.created_at) from league.games g join league.players p
             on p.league_id = l.id and p.user_id = m.user_id
             and p.id in (g.side_a_player1, g.side_a_player2, g.side_b_player1, g.side_b_player2)
           where g.league_id = l.id) as my_last_game
        from league.memberships m join league.leagues l on l.id = m.league_id
        where m.user_id = ${userId} and l.archived_at is null and l.deleted_at is null order by m.joined_at, l.slug`;
      return rows.map((r) => ({
        leagueId: r.id, slug: r.slug, name: r.name, role: r.role, comped: r.comped === true, open: r.status !== 'read_only',
        viewOnly: r.view_only === true, keepRun: Boolean(r.keep_run), keepPlay: Boolean(r.keep_play),
        lastGameAt: iso(r.last_game), myLastGameAt: iso(r.my_last_game), createdAt: iso(r.created_at), joinedAt: iso(r.joined_at),
      }));
    },
    async applyStanding(userId, { plan, leagues, members, clearRun, clearPlay }) {
      await sql.begin(async (t) => {
        await oneAtATime(t, userId);
        for (const l of leagues) await t`update league.leagues set status = ${l.open ? 'active' : 'read_only'} where id = ${l.leagueId} and owner_user_id = ${userId}`;
        for (const m of members) await t`update league.memberships set view_only = ${m.viewOnly} where league_id = ${m.leagueId} and user_id = ${userId}`;
        if (clearRun) await t`update league.leagues set kept_at = null where owner_user_id = ${userId} and kept_at is not null`;
        if (clearPlay) await t`update league.memberships set kept_at = null where user_id = ${userId} and kept_at is not null`;
        await t`
          update league.accounts set settled_plan = ${plan}, updated_at = now(),
            run_picked_at = case when ${clearRun} then null else run_picked_at end,
            play_picked_at = case when ${clearPlay} then null else play_picked_at end
          where user_id = ${userId}`;
      });
    },
    async setKeeps(userId, kind, leagueIds) {
      if (kind === 'run') {
        await sql`update league.leagues set kept_at = case when id = any(${leagueIds}::uuid[]) then now() end where owner_user_id = ${userId}`;
      } else {
        await sql`update league.memberships set kept_at = case when league_id = any(${leagueIds}::uuid[]) then now() end where user_id = ${userId}`;
      }
    },
    // Members of this league who are in another open one too (Phase 25).
    async peopleElsewhere(leagueId) {
      const rows = await sql`
        select m.user_id from league.memberships m
        where m.league_id = ${leagueId} and exists (
          select 1 from league.memberships o join league.leagues l on l.id = o.league_id
          where o.user_id = m.user_id and o.league_id <> m.league_id and l.archived_at is null and l.deleted_at is null)`;
      return rows.map((r) => r.user_id);
    },
    // Members of these leagues who can only look in some league of theirs.
    async viewOnlyPeople(leagueIds) {
      const rows = await sql`
        select distinct m.user_id from league.memberships m
        where m.league_id = any(${leagueIds}::uuid[])
          and exists (select 1 from league.memberships v where v.user_id = m.user_id and v.view_only)`;
      return rows.map((r) => r.user_id);
    },

    // ---- Phase 24: handing a league to someone else ----
    // Every member's own plan and how many leagues they run.
    async memberAccounts(leagueId) {
      const rows = await sql`
        select m.user_id as uid, m.role, m.joined_at, a.*,
          (select count(*)::int from league.memberships o join league.leagues ol on ol.id = o.league_id
           where o.user_id = m.user_id and o.role = 'owner' and ol.archived_at is null and ol.deleted_at is null) as owned
        from league.memberships m left join league.accounts a on a.user_id = m.user_id
        where m.league_id = ${leagueId} order by m.joined_at`;
      return rows.map((r) => ({ userId: r.uid, role: r.role, joinedAt: iso(r.joined_at), owned: r.owned, account: r.user_id ? accountOut(r) : null }));
    },
    async openOffer(leagueId, nowIso) {
      const rows = await sql`select * from league.handovers where league_id = ${leagueId} and closed_at is null and expires_at > ${nowIso}`;
      return offerOut(rows[0]);
    },
    async offersTo(userId, nowIso) {
      const rows = await sql`select * from league.handovers where to_user_id = ${userId} and closed_at is null and expires_at > ${nowIso} order by created_at`;
      return rows.map(offerOut);
    },
    async createOffer(row) {
      await sql.begin(async (t) => {
        await t`update league.handovers set closed_at = now() where league_id = ${row.leagueId} and closed_at is null`;
        await t`
          insert into league.handovers (league_id, from_user_id, to_user_id, expires_at)
          values (${row.leagueId}, ${row.fromUserId}, ${row.toUserId}, ${row.expiresAt})`;
      });
    },
    async closeOffer(id, accepted) {
      await sql`update league.handovers set closed_at = now(), accepted = ${accepted} where id = ${id} and closed_at is null`;
    },
    // The account is already gone: the database removed its memberships.
    async dropUser() {},
    async members(leagueId) {
      const rows = await sql`
        select m.user_id, m.role, m.joined_at, u.email, a.label, p.name as player_name
        from league.memberships m
        join auth.users u on u.id = m.user_id
        left join league.accounts a on a.user_id = m.user_id
        left join league.players p on p.league_id = m.league_id and p.user_id = m.user_id
        where m.league_id = ${leagueId}
        order by case m.role when 'owner' then 0 when 'admin' then 1 when 'scorer' then 2 else 3 end, m.joined_at`;
      return rows.map((r) => ({ userId: r.user_id, role: r.role, joinedAt: iso(r.joined_at), email: r.email || '', label: r.label || '', playerName: r.player_name || '' }));
    },

    async activePlayerCount(leagueId) {
      const rows = await sql`select count(*)::int as n from league.players where league_id = ${leagueId} and not archived`;
      return rows[0].n;
    },
    async addLinkedPlayer(leagueId, name, userId) {
      return sql.begin(async (t) => {
        await t`select pg_advisory_xact_lock(hashtextextended(${'league:' + leagueId}, 0))`;
        const dup = await t`select 1 from league.players where league_id = ${leagueId} and lower(name) = lower(${name})`;
        if (dup.length) throw new Error('A player named ' + name + ' already exists in this league. Pick that player instead, or use another name.');
        const next = await nextPlayer(t, leagueId);
        await t`
          insert into league.players (league_id, legacy_id, position, name, user_id)
          values (${leagueId}, ${next.legacyId}, ${next.position}, ${name}, ${userId})`;
        return { PlayerId: next.legacyId, Name: name };
      });
    },
    async claimPlayer(leagueId, playerId, userId) {
      const rows = await sql`
        update league.players set user_id = ${userId}
        where league_id = ${leagueId} and legacy_id = ${playerId} and user_id is null and not archived
        returning name`;
      if (!rows.length) throw new Error('That player can’t be picked. They may already be linked to another account.');
    },
    async unclaimedPlayers(leagueId) {
      const rows = await sql`select legacy_id, name from league.players where league_id = ${leagueId} and user_id is null and not archived order by position`;
      return rows.map((r) => ({ PlayerId: r.legacy_id, Name: r.name }));
    },
    // Phase 31: a player who was only just added for someone who then couldn't
    // join. One who has played stays, without the link.
    async dropNewPlayer(leagueId, playerId, userId) {
      await sql`
        delete from league.players p where p.league_id = ${leagueId} and p.legacy_id = ${playerId} and p.user_id = ${userId}
          and not exists (select 1 from league.games g where g.league_id = p.league_id and p.id in (g.side_a_player1, g.side_a_player2, g.side_b_player1, g.side_b_player2))`;
    },
    async unlinkPlayerOfUser(leagueId, userId) {
      await sql`update league.players set user_id = null where league_id = ${leagueId} and user_id = ${userId}`;
    },

    async bracketCount(ownerUserId, month) {
      const rows = await sql`select count(*)::int as n from league.bracket_log where owner_user_id = ${ownerUserId} and month = ${month}`;
      return rows[0].n;
    },
    // Phase 31: the spot is taken before the bracket is made (and given back
    // if it can't be), one at a time per owner, so brackets started at the
    // same moment can't all get the last one. `limit` null: no limit. Answers
    // the spot's id, or null when the month is full.
    async takeBracketSpot(ownerUserId, leagueId, month, limit) {
      return sql.begin(async (t) => {
        await oneAtATime(t, ownerUserId);
        const used = await t`select count(*)::int as n from league.bracket_log where owner_user_id = ${ownerUserId} and month = ${month}`;
        if (limit !== null && used[0].n >= limit) return null;
        const rows = await t`insert into league.bracket_log (owner_user_id, league_id, month) values (${ownerUserId}, ${leagueId}, ${month}) returning id`;
        return String(rows[0].id);
      });
    },
    async giveBackBracketSpot(id) {
      await sql`delete from league.bracket_log where id = ${id}::bigint`;
    },

    async flag(key) {
      const rows = await sql`select value from league.app_flags where key = ${key}`;
      return rows.length ? rows[0].value === true : false;
    },

    // ---- Phase 25: the activity log ----
    async addActivity(leagueId, row) {
      await sql`insert into league.activity (league_id, user_id, actor, kind, text) values (${leagueId}, ${row.userId}, ${row.actor}, ${row.kind}, ${row.text})`;
    },
    // Newest first; `before` is the id of the last line already shown.
    async activity(leagueId, before, limit) {
      const from = /^\d{1,18}$/.test(String(before || '')) ? String(before) : null;
      const rows = await sql`
        select id, at, actor, kind, text from league.activity
        where league_id = ${leagueId} and (${from}::bigint is null or id < ${from}::bigint)
        order by id desc limit ${limit}`;
      return rows.map((r) => ({ id: String(r.id), at: iso(r.at), actor: r.actor, kind: r.kind, text: r.text }));
    },

    // ---- Phase 25: notices for one person, and the hourly job ----
    // Every phone where they were signed in with "your leagues" notices on;
    // a phone that follows several leagues is there once.
    async personPhones(userId) {
      const rows = await sql`
        select distinct on (endpoint) endpoint, p256dh, auth, kinds from league.push_subscriptions
        where user_id = ${userId} and 'mine' = any(kinds) order by endpoint, updated_at desc`;
      return rows.map((r) => ({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, kinds: r.kinds }));
    },
    async forgetPhones(endpoints) {
      await sql`delete from league.push_subscriptions where endpoint = any(${endpoints})`;
    },
    // Phase 28: they're out of a private league, so its notices stop on their phones.
    async forgetPhonesIn(leagueId, userId) {
      await sql`delete from league.push_subscriptions where league_id = ${leagueId} and user_id = ${userId}`;
    },
    async trialsEnding(nowIso, soonIso) {
      const rows = await sql`select * from league.accounts where trial_ends_at > ${nowIso} and trial_ends_at <= ${soonIso}`;
      return rows.map(accountOut);
    },
    // True for the one run that gets to send this step (3 or 1 days).
    async markTrialReminded(userId, step) {
      const rows = await sql`
        update league.accounts set trial_reminded = ${step}
        where user_id = ${userId} and (trial_reminded is null or trial_reminded > ${step}) returning user_id`;
      return rows.length > 0;
    },
    // Each token works once, within 10 minutes of the database making it.
    async useJobToken(token) {
      if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
      const rows = await sql`
        update league.job_tokens set used_at = now()
        where token = ${token} and used_at is null and created_at > now() - interval '10 minutes' returning job`;
      return rows.length ? rows[0].job : null;
    },
    // Where the database finds this function (index.ts calls it at start).
    async rememberAddress(url) {
      await sql`
        insert into league.app_text (key, value) values ('function_url', ${url})
        on conflict (key) do update set value = excluded.value where league.app_text.value <> excluded.value`;
    },

    // ---- Phase 20: "Who's playing?" polls ----
    async linkedPlayerName(leagueId, userId) {
      const rows = await sql`select name from league.players where league_id = ${leagueId} and user_id = ${userId} limit 1`;
      return rows.length ? rows[0].name : '';
    },
    async displayNames(leagueId, userIds) {
      const out = {};
      if (!userIds.length) return out;
      const rows = await sql`
        select u.id, p.name as player_name, a.label, pr.display_name
        from auth.users u
        left join league.players p on p.league_id = ${leagueId} and p.user_id = u.id
        left join league.accounts a on a.user_id = u.id
        left join public.profiles pr on pr.id = u.id
        where u.id = any(${userIds}::uuid[])`;
      rows.forEach((r) => { out[r.id] = r.player_name || r.label || r.display_name || ''; });
      return out;
    },
    async createPoll(row) {
      const rows = await sql`
        insert into league.polls (league_id, created_by, play_date, start_time, minutes, note, closes_at)
        values (${row.leagueId}, ${row.createdBy}, ${row.date}, ${row.startTime}, ${row.minutes}, ${row.note || null}, ${row.closesAt})
        returning *`;
      return pollOut(rows[0]);
    },
    async poll(leagueId, id) {
      if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
      const rows = await sql`select * from league.polls where league_id = ${leagueId} and id = ${id}`;
      return pollOut(rows[0]);
    },
    async pollsOfLeague(leagueId, sinceIso) {
      const rows = await sql`
        select * from league.polls where league_id = ${leagueId} and closes_at >= ${sinceIso}
        order by closes_at desc limit 30`;
      return rows.map(pollOut);
    },
    async openPollCount(leagueId, nowIso) {
      const rows = await sql`select count(*)::int as n from league.polls where league_id = ${leagueId} and cancelled_at is null and closes_at > ${nowIso}`;
      return rows[0].n;
    },
    async pollVotes(pollIds) {
      if (!pollIds.length) return [];
      const rows = await sql`select poll_id, user_id, answer, answered_at from league.poll_votes where poll_id = any(${pollIds}::uuid[])`;
      return rows.map((r) => ({ pollId: r.poll_id, userId: r.user_id, answer: r.answer, answeredAt: iso(r.answered_at) }));
    },
    async setPollVote(pollId, userId, answer, at) {
      await sql`
        insert into league.poll_votes (poll_id, user_id, answer, answered_at) values (${pollId}, ${userId}, ${answer}, ${at})
        on conflict (poll_id, user_id) do update set answer = excluded.answer, answered_at = excluded.answered_at
        where league.poll_votes.answer <> excluded.answer`;
    },
    async cancelPoll(id, at) {
      await sql`update league.polls set cancelled_at = ${at} where id = ${id} and cancelled_at is null`;
    },
  };
}
