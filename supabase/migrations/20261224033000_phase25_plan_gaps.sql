-- Phase 25: the gaps left in plan phases 1 to 4. Backups that hold every
-- table (and a way to put one league back), an end date on a league's free
-- plan, leagues their owner can archive or delete, trial reminders, news for
-- one person, invites that turn off, and the activity log.
-- Order: this first, then the league function (it reads these columns). The
-- function that runs today works with this in place.
-- Nothing here changes a league, a game or a plan that's already there.

------------------------------------------------------------------
-- Leagues: an end date for a free plan, closing, and invites
------------------------------------------------------------------
alter table league.leagues
  add column comp_until timestamptz,                   -- when the operator's free plan ends (null: never)
  add column archived_at timestamptz,                  -- the owner archived it: read-only, uses no spot of a plan
  add column deleted_at timestamptz,                   -- the owner deleted it: hidden, can come back for 30 days
  add column invite_on boolean not null default true,  -- the invite code works
  add column tv_invite boolean not null default false; -- the live TV screen shows the invite's QR code

-- FreightWise, the founding league, can't be closed by any path.
alter table league.leagues
  add constraint leagues_founding_stays_open check (slug <> 'freightwise' or (archived_at is null and deleted_at is null));

-- And no league row can be removed for good unless its owner deleted it at
-- least 30 days ago. (Repair work by hand: set_config('league.allow_delete', 'on', true).)
create function league.leagues_check_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('league.allow_delete', true), '') = 'on' then return old; end if;
  if old.slug = 'freightwise' or old.deleted_at is null or old.deleted_at > now() - interval '30 days' then
    raise exception 'Only a league its owner deleted 30 days ago can be removed for good.';
  end if;
  return old;
end;
$$;
create trigger leagues_check_delete
  before delete on league.leagues
  for each row execute function league.leagues_check_delete();

-- The league's plan, now with an end date (same rule as plans.js leaguePlan).
create or replace function league.league_plan(p_league uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select pl.plan from league.plan_limits pl
  where pl.plan in (
    select l.comp_plan from league.leagues l
    where l.id = p_league and l.comp_plan is not null and (l.comp_until is null or l.comp_until > now())
    union all
    select league.account_plan(l.owner_user_id) from league.leagues l where l.id = p_league and l.owner_user_id is not null
    union all
    select 'free'
  )
  order by pl.rank desc limit 1;
$$;

------------------------------------------------------------------
-- The plan limits, checked again in the database. An archived or deleted
-- league uses no spot, and putting a league back from a backup
-- (restore_league, below) isn't held up by them.
------------------------------------------------------------------
create or replace function league.players_check_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cap integer;
  active integer;
begin
  if coalesce(current_setting('league.restoring', true), '') = 'on' then return new; end if;
  if new.archived then return new; end if;
  if tg_op = 'UPDATE' and not old.archived then return new; end if;
  select max_players into cap from league.plan_limits where plan = league.league_plan(new.league_id);
  if cap is null then return new; end if;
  select count(*) into active from league.players where league_id = new.league_id and not archived and id <> new.id;
  if active >= cap then
    raise exception 'This league is at its plan''s limit of % players.', cap;
  end if;
  return new;
end;
$$;

create or replace function league.memberships_check_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  lim record;
  owned integer;
  joined integer;
begin
  if coalesce(current_setting('league.restoring', true), '') = 'on' then return new; end if;
  select * into lim from league.plan_limits where plan = league.account_plan(new.user_id);
  if tg_op = 'INSERT' and lim.max_joined is not null then
    select count(*) into joined from league.memberships m join league.leagues l on l.id = m.league_id
      where m.user_id = new.user_id and l.archived_at is null and l.deleted_at is null;
    if joined >= lim.max_joined then
      raise exception 'Your % plan lets you be in % league(s). Upgrade to Pro to join more.', lim.label, lim.max_joined;
    end if;
  end if;
  if new.role = 'owner' and (tg_op = 'INSERT' or old.role <> 'owner') and lim.max_owned is not null then
    select count(*) into owned from league.memberships m join league.leagues l on l.id = m.league_id
      where m.user_id = new.user_id and m.role = 'owner' and l.archived_at is null and l.deleted_at is null;
    if owned >= lim.max_owned then
      raise exception 'Your % plan lets you run % league(s).', lim.label, lim.max_owned;
    end if;
  end if;
  return new;
end;
$$;

create or replace function league.bracket_log_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  per_month integer;
  used integer;
begin
  if coalesce(current_setting('league.restoring', true), '') = 'on' then return new; end if;
  select brackets_per_month into per_month from league.plan_limits where plan = league.league_plan(new.league_id);
  if per_month is null then return new; end if;
  select count(*) into used from league.bracket_log where owner_user_id = new.owner_user_id and month = new.month;
  if used >= per_month then
    raise exception 'This plan allows % bracket(s) a month.', per_month;
  end if;
  return new;
end;
$$;

------------------------------------------------------------------
-- Who changed what: the activity log. Names, never emails. The league
-- function shows it to the league's owner and admins only.
------------------------------------------------------------------
create table league.activity (
  id bigint generated always as identity primary key,
  league_id uuid not null references league.leagues (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now(),
  actor text not null check (char_length(actor) between 1 and 80), -- their name at the time, or which passcode
  kind text not null check (kind ~ '^[a-z_]{2,30}$'),
  text text not null check (char_length(text) between 1 and 300)
);
create index activity_league_idx on league.activity (league_id, id desc);
create index activity_user_idx on league.activity (user_id);

------------------------------------------------------------------
-- News for one person: whose phone it is, and a kind of its own ('mine':
-- your trial is about to end, someone offers you a league). Phones that
-- already have notices on get it too, and can turn it off in Settings.
------------------------------------------------------------------
alter table league.push_subscriptions
  add column user_id uuid references auth.users (id) on delete set null;
create index push_subscriptions_user_idx on league.push_subscriptions (user_id);
alter table league.push_subscriptions drop constraint push_subscriptions_kinds_check;
alter table league.push_subscriptions add constraint push_subscriptions_kinds_check
  check (kinds <@ array['polls', 'live', 'results', 'mine']::text[] and cardinality(kinds) > 0);
update league.push_subscriptions set kinds = array_append(kinds, 'mine')
  where not ('mine' = any(kinds));

-- The last trial reminder sent: 3 or 1 (days before the end).
alter table league.accounts add column trial_reminded smallint check (trial_reminded in (3, 1));

------------------------------------------------------------------
-- The hourly job. Every hour the database looks for a trial that's due a
-- reminder, and only then calls the league function, with a token made that
-- moment that works once. No key is kept anywhere.
------------------------------------------------------------------
create extension if not exists pg_net with schema extensions;

create table league.job_tokens (
  token uuid primary key default gen_random_uuid(),
  job text not null check (job ~ '^[a-z_]{2,30}$'),
  created_at timestamptz not null default now(),
  used_at timestamptz
);
-- function_url: where this project's league function is. The function writes
-- it here itself when it starts.
create table league.app_text (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value text not null check (char_length(value) <= 500)
);

create function league.run_reminders()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  address text;
  one_time uuid;
begin
  if not exists (
    select 1 from league.accounts
    where trial_ends_at > now() and trial_ends_at <= now() + interval '3 days'
      and (trial_reminded is null or (trial_reminded = 3 and trial_ends_at <= now() + interval '1 day'))
  ) then
    return null;
  end if;
  select value into address from league.app_text where key = 'function_url';
  if address is null then return null; end if;
  insert into league.job_tokens (job) values ('reminders') returning token into one_time;
  return net.http_post(
    url := address,
    body := jsonb_build_object('action', 'runJob', 'token', one_time),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 20000
  );
end;
$$;

-- Every night: leagues deleted 30 days ago go for good, activity older than a
-- year goes, and yesterday's tokens go.
create function league.tidy_up()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  gone integer;
begin
  delete from league.leagues where deleted_at <= now() - interval '30 days' and slug <> 'freightwise';
  get diagnostics gone = row_count;
  delete from league.activity where at < now() - interval '1 year';
  delete from league.job_tokens where created_at < now() - interval '1 day';
  return gone;
end;
$$;

------------------------------------------------------------------
-- Backups: every table a league would miss. Left out on purpose (a test
-- checks that every table is in one list or the other, tests/unit/
-- backups.test.js):
--   live_games, request_results, passcode_tries, job_tokens  gone in hours or days
--   plan_limits, app_text   made by the migrations and the function itself
--   snapshots               the backups themselves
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
    'usernames',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.usernames t),
    'app_flags',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.app_flags t),
    'profiles',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.profiles t)
  )
  returning id into new_id;
  delete from league.snapshots where taken_at < now() - interval '30 days';
  return new_id;
end;
$$;

-- Puts back one league that is gone, from a backup, with everything in it:
--   select id, taken_at from league.snapshots order by id desc;
--   select league.restore_league(<id>, '<web address>');
-- It refuses when a league has that address now, so it can't write over one.
-- People who have deleted their account since stay out, their players stay.
-- It comes back archived, so nobody is pushed past their plan; its owner opens
-- it on the Leagues page. FreightWise comes back open.
create function league.restore_league(p_snapshot bigint, p_slug text)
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

  perform set_config('league.restoring', '', true);
  return (one ->> 'name') || ' is back: ' || n_players || ' players, ' || n_games || ' games, ' || n_polls || ' polls.';
end;
$$;

------------------------------------------------------------------
-- Locked down like the rest: only the league function gets in
------------------------------------------------------------------
alter table league.activity enable row level security;
alter table league.job_tokens enable row level security;
alter table league.app_text enable row level security;
revoke all on league.activity, league.job_tokens, league.app_text from public, anon, authenticated;
revoke execute on function league.leagues_check_delete(), league.run_reminders(), league.tidy_up(), league.take_snapshot(),
  league.restore_league(bigint, text), league.league_plan(uuid), league.players_check_cap(), league.memberships_check_limits(),
  league.bracket_log_check() from public, anon, authenticated;

-- Reminders at 5 past every hour; the tidy-up at 3:30 am Central, after the backup.
select cron.schedule('league-hourly-reminders', '5 * * * *', $$select league.run_reminders()$$);
select cron.schedule('league-nightly-tidy', '30 9 * * *', $$select league.tidy_up()$$);
