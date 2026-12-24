-- Phase 27: weekly and monthly recaps for Pro and Club (plan Phase 6).
-- Order: this first, then the league function (it reads this table and the
-- new notice kind). The function that runs today works with this in place.
-- Nothing here changes a league, a game or a plan that's already there.

------------------------------------------------------------------
-- One row per recap that came out. A row stays when the league's plan
-- changes ("existing ones stay, new ones stop"). `data` is the built page:
-- who played, and every card. It's built again when a game in it changes
-- (mark no longer matches) or when it's missing (put back from a backup).
------------------------------------------------------------------
create table league.recaps (
  league_id uuid not null references league.leagues (id) on delete cascade,
  kind text not null check (kind in ('week', 'month')),
  key text not null check (case kind when 'week' then key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' else key ~ '^[0-9]{4}-[0-9]{2}$' end), -- the week's Monday, or the month
  games integer not null check (games >= 0),
  players integer not null check (players >= 0),
  mark text not null check (char_length(mark) <= 40),
  data jsonb,
  built_at timestamptz not null default now(),
  primary key (league_id, kind, key)
);

------------------------------------------------------------------
-- A notice kind of its own. Phones that already have notices on get it too
-- (as with news for one person in Phase 25), and can turn it off in Settings.
------------------------------------------------------------------
alter table league.push_subscriptions drop constraint push_subscriptions_kinds_check;
alter table league.push_subscriptions add constraint push_subscriptions_kinds_check
  check (kinds <@ array['polls', 'live', 'results', 'recaps', 'mine']::text[] and cardinality(kinds) > 0);
update league.push_subscriptions set kinds = array_append(kinds, 'recaps')
  where not ('recaps' = any(kinds));

------------------------------------------------------------------
-- The hourly job. From 9 AM to 8 PM by each league's own clock, it looks for
-- a finished week or month with 3 games or more and no recap yet, on Pro and
-- Club leagues that are open. Only then does it call the league function,
-- once per league, with a token made that moment that works once. So a week
-- comes out Monday at 9 AM and a month on the 1st at 9 AM. The function
-- checks all of it again (recaps.js, platform.js buildRecaps).
------------------------------------------------------------------
create function league.recaps_due(p_now timestamptz default now())
returns table (slug text, kind text, key text)
language sql
stable
set search_path = ''
as $$
  with open_leagues as (
    select l.id, l.slug, l.time_zone as tz, p_now at time zone l.time_zone as here
    from league.leagues l
    join league.plan_limits pl on pl.plan = league.league_plan(l.id) and pl.recaps
    where l.deleted_at is null and l.archived_at is null and l.status = 'active'
  ),
  spans as (
    select o.*, 'week'::text as kind, date_trunc('week', o.here) - interval '7 days' as starts, date_trunc('week', o.here) as ends from open_leagues o
    union all
    select o.*, 'month'::text, date_trunc('month', o.here) - interval '1 month', date_trunc('month', o.here) from open_leagues o
  ),
  named as (
    select s.*, to_char(s.starts, case s.kind when 'week' then 'YYYY-MM-DD' else 'YYYY-MM' end) as key from spans s
  )
  select n.slug, n.kind, n.key
  from named n
  where extract(hour from n.here) >= 9 and extract(hour from n.here) < 20
    and not exists (select 1 from league.recaps r where r.league_id = n.id and r.kind = n.kind and r.key = n.key)
    and (select count(*) from league.games g
         where g.league_id = n.id and g.played_at >= n.starts at time zone n.tz and g.played_at < n.ends at time zone n.tz) >= 3;
$$;

create function league.run_recaps()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  address text;
  one text;
  one_time uuid;
  asked integer := 0;
begin
  select value into address from league.app_text where app_text.key = 'function_url';
  if address is null then return 0; end if;
  for one in select distinct d.slug from league.recaps_due() d order by d.slug limit 100 loop
    insert into league.job_tokens (job) values ('recaps') returning token into one_time;
    perform net.http_post(
      url := address,
      body := jsonb_build_object('action', 'runJob', 'token', one_time, 'league', one),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 20000
    );
    asked := asked + 1;
  end loop;
  return asked;
end;
$$;

------------------------------------------------------------------
-- Backups: the list of recaps, without the built pages (they would be in
-- every night's copy, and the games they come from are there). The rest of
-- these two is as in Phase 25.
------------------------------------------------------------------
create or replace function league.take_snapshot()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  new_id bigint;
begin
  insert into league.snapshots (data)
  select jsonb_build_object(
    'leagues',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.leagues t),
    'players',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.league_id, t.position), '[]'::jsonb) from league.players t),
    'games',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.league_id, t.seq), '[]'::jsonb) from league.games t),
    'rallies',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.game_id, t.seq), '[]'::jsonb) from league.rallies t),
    'teams',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.teams t),
    'brackets',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.brackets t),
    'memberships', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.memberships t),
    'accounts',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.accounts t),
    'polls',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at), '[]'::jsonb) from league.polls t),
    'poll_votes',  (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.poll_votes t),
    'handovers',   (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from league.handovers t),
    'checkins',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.checkins t),
    'claim_codes', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from league.claim_codes t),
    'bracket_log', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from league.bracket_log t),
    'push_subscriptions', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from league.push_subscriptions t),
    'activity',    (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from league.activity t),
    'recaps',      (select coalesce(jsonb_agg(to_jsonb(t) - 'data' order by t.league_id, t.kind, t.key), '[]'::jsonb) from league.recaps t),
    'usernames',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.usernames t),
    'app_flags',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.app_flags t),
    'profiles',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.profiles t)
  )
  returning id into new_id;
  delete from league.snapshots where taken_at < now() - interval '30 days';
  return new_id;
end;
$$;

create or replace function league.restore_league(p_snapshot bigint, p_slug text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  d jsonb;
  one jsonb;
  lid uuid;
  n_players integer;
  n_games integer;
  n_polls integer;
begin
  select data into d from league.snapshots where id = p_snapshot;
  if d is null then raise exception 'There is no backup with number %.', p_snapshot; end if;
  select x into one from jsonb_array_elements(d -> 'leagues') x where x ->> 'slug' = p_slug;
  if one is null then raise exception 'That backup has no league at %.', p_slug; end if;
  lid := (one ->> 'id')::uuid;
  if exists (select 1 from league.leagues where id = lid or slug = p_slug) then
    raise exception 'There is a league at % already. Only one that is gone can be put back.', p_slug;
  end if;
  perform set_config('league.restoring', 'on', true);

  -- Columns newer than the backup get their usual value.
  insert into league.leagues
  select r.* from jsonb_populate_record(null::league.leagues,
    '{"invite_on": true, "tv_invite": false, "is_public": false, "status": "active", "rating_system": "elo", "time_zone": "America/Chicago"}'::jsonb || one || jsonb_build_object(
      'event_id', null,
      'owner_user_id', (select u.id from auth.users u where u.id = (one ->> 'owner_user_id')::uuid),
      'invite_code', case when exists (select 1 from league.leagues where invite_code = one ->> 'invite_code') then null else one ->> 'invite_code' end,
      'deleted_at', null,
      'archived_at', case when p_slug = 'freightwise' then null else coalesce((one ->> 'archived_at')::timestamptz, now()) end
    )) r;

  insert into league.memberships
  select r.* from jsonb_array_elements(coalesce(d -> 'memberships', '[]')) x
    cross join lateral jsonb_populate_record(null::league.memberships, '{"view_only": false}'::jsonb || x) r
  where r.league_id = lid and exists (select 1 from auth.users u where u.id = r.user_id);

  insert into league.players
  select r.* from jsonb_array_elements(d -> 'players') x
    cross join lateral jsonb_populate_record(null::league.players, x || jsonb_build_object('user_id', (select u.id from auth.users u where u.id = (x ->> 'user_id')::uuid))) r
  where x ->> 'league_id' = lid::text;
  get diagnostics n_players = row_count;

  insert into league.games
  select r.* from jsonb_array_elements(d -> 'games') x
    cross join lateral jsonb_populate_record(null::league.games, x || jsonb_build_object('created_by', (select u.id from auth.users u where u.id = (x ->> 'created_by')::uuid))) r
  where x ->> 'league_id' = lid::text;
  get diagnostics n_games = row_count;

  insert into league.rallies
  select r.* from jsonb_populate_recordset(null::league.rallies, d -> 'rallies') r
  where r.game_id in (select id from league.games where league_id = lid);

  insert into league.teams
  select r.* from jsonb_populate_recordset(null::league.teams, d -> 'teams') r where r.league_id = lid;
  insert into league.brackets
  select r.* from jsonb_populate_recordset(null::league.brackets, d -> 'brackets') r where r.league_id = lid;

  insert into league.polls
  select r.* from jsonb_array_elements(coalesce(d -> 'polls', '[]')) x
    cross join lateral jsonb_populate_record(null::league.polls, x || jsonb_build_object('created_by', (select u.id from auth.users u where u.id = (x ->> 'created_by')::uuid))) r
  where x ->> 'league_id' = lid::text;
  get diagnostics n_polls = row_count;
  insert into league.poll_votes
  select r.* from jsonb_populate_recordset(null::league.poll_votes, coalesce(d -> 'poll_votes', '[]')) r
  where r.poll_id in (select id from league.polls where league_id = lid) and exists (select 1 from auth.users u where u.id = r.user_id);

  insert into league.checkins
  select r.* from jsonb_populate_recordset(null::league.checkins, coalesce(d -> 'checkins', '[]')) r where r.league_id = lid;

  -- These number their own rows, so they get new numbers. An offer to hand
  -- the league over that was open then is closed now.
  insert into league.handovers (league_id, from_user_id, to_user_id, created_at, expires_at, closed_at, accepted)
  select r.league_id, r.from_user_id, r.to_user_id, r.created_at, r.expires_at, coalesce(r.closed_at, now()), coalesce(r.accepted, false)
  from jsonb_populate_recordset(null::league.handovers, coalesce(d -> 'handovers', '[]')) r
  where r.league_id = lid and exists (select 1 from auth.users u where u.id = r.from_user_id) and exists (select 1 from auth.users u where u.id = r.to_user_id)
  order by r.id;
  insert into league.claim_codes (league_id, player_id, code_hash, expires_at, used_at, used_by, created_at)
  select r.league_id, r.player_id, r.code_hash, r.expires_at, r.used_at, (select u.id from auth.users u where u.id = r.used_by), r.created_at
  from jsonb_populate_recordset(null::league.claim_codes, coalesce(d -> 'claim_codes', '[]')) r where r.league_id = lid order by r.id;
  insert into league.bracket_log (owner_user_id, league_id, month, created_at)
  select r.owner_user_id, r.league_id, r.month, r.created_at
  from jsonb_populate_recordset(null::league.bracket_log, coalesce(d -> 'bracket_log', '[]')) r
  where r.league_id = lid and exists (select 1 from auth.users u where u.id = r.owner_user_id) order by r.id;
  insert into league.push_subscriptions (league_id, endpoint, p256dh, auth, kinds, created_at, updated_at, user_id)
  select r.league_id, r.endpoint, r.p256dh, r.auth, r.kinds, r.created_at, r.updated_at, (select u.id from auth.users u where u.id = r.user_id)
  from jsonb_populate_recordset(null::league.push_subscriptions, coalesce(d -> 'push_subscriptions', '[]')) r where r.league_id = lid order by r.id;
  insert into league.activity (league_id, user_id, at, actor, kind, text)
  select r.league_id, (select u.id from auth.users u where u.id = r.user_id), r.at, r.actor, r.kind, r.text
  from jsonb_populate_recordset(null::league.activity, coalesce(d -> 'activity', '[]')) r where r.league_id = lid order by r.id;

  -- The built pages aren't in a backup; each is built again when it's opened.
  insert into league.recaps (league_id, kind, key, games, players, mark, built_at)
  select r.league_id, r.kind, r.key, r.games, r.players, r.mark, r.built_at
  from jsonb_populate_recordset(null::league.recaps, coalesce(d -> 'recaps', '[]')) r where r.league_id = lid;

  perform set_config('league.restoring', '', true);
  return (one ->> 'name') || ' is back: ' || n_players || ' players, ' || n_games || ' games, ' || n_polls || ' polls.';
end;
$$;

------------------------------------------------------------------
-- A fix to Phase 25's nightly tidy-up: a league with live-scored games
-- couldn't be removed for good, because its rallies still pointed at its
-- players, and the error stopped the rest of the tidy-up too. The rallies
-- go first now. Nothing else in it changes.
------------------------------------------------------------------
create or replace function league.tidy_up()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  gone integer;
begin
  delete from league.rallies where game_id in (
    select g.id from league.games g join league.leagues l on l.id = g.league_id
    where l.deleted_at <= now() - interval '30 days' and l.slug <> 'freightwise');
  delete from league.leagues where deleted_at <= now() - interval '30 days' and slug <> 'freightwise';
  get diagnostics gone = row_count;
  delete from league.activity where at < now() - interval '1 year';
  delete from league.job_tokens where created_at < now() - interval '1 day';
  return gone;
end;
$$;

------------------------------------------------------------------
-- Locked down like the rest: only the league function gets in
------------------------------------------------------------------
alter table league.recaps enable row level security;
revoke all on league.recaps from public, anon, authenticated;
revoke execute on function league.recaps_due(timestamptz), league.run_recaps(), league.take_snapshot(), league.restore_league(bigint, text),
  league.tidy_up()
  from public, anon, authenticated;

-- At 2 minutes past every hour, so the notice lands right after 9 AM.
select cron.schedule('league-hourly-recaps', '2 * * * *', $$select league.run_recaps()$$);
