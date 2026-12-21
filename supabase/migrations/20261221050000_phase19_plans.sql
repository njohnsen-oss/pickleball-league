-- Phase 19: many leagues, accounts with roles, and plans (Free, Lite, Pro,
-- Club) with no payments yet. Comp plans, set by the operator, stand in for
-- paid plans until Stripe (Phase 5 of the plan doc).
-- Nothing here changes FreightWise for its players: it stays public, keeps
-- its passcodes, and is comped Club for life.
-- Like the rest of the league schema, none of this is reachable from the
-- Data API; only the league function (and these triggers) touch it.

------------------------------------------------------------------
-- What each plan allows (null = unlimited). platform/plans.js keeps the
-- same numbers for the function; these rows are what the triggers read.
------------------------------------------------------------------
create table league.plan_limits (
  plan text primary key check (plan in ('free', 'lite', 'pro', 'club')),
  rank smallint not null unique,
  label text not null,
  max_players integer,
  max_owned integer,
  max_joined integer,
  live_scoring boolean not null,
  rating_choice boolean not null,
  wrapped boolean not null,
  recaps boolean not null,
  roles boolean not null,
  brackets_per_month integer
);
insert into league.plan_limits values
  ('free', 0, 'Free', 12, 1, 1,    false, false, false, false, false, 0),
  ('lite', 1, 'Lite', 30, 1, 1,    true,  true,  true,  false, false, 0),
  ('pro',  2, 'Pro',  60, 3, null, true,  true,  true,  true,  true,  2),
  ('club', 3, 'Club', null, null, null, true, true, true, true, true, null);

------------------------------------------------------------------
-- An account's plan: a comp plan (the operator's stand-in for a paid plan)
-- and the one-time 14-day Pro trial a new league owner gets.
------------------------------------------------------------------
create table league.accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  comp_plan text references league.plan_limits (plan),
  comp_reason text check (char_length(comp_reason) <= 120),
  comp_until timestamptz,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  is_operator boolean not null default false,
  is_test boolean not null default false, -- a made-up account for trying the app on TEST
  label text check (char_length(label) <= 40),
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------
-- Leagues get an owner, a comp plan, settings and an invite code
------------------------------------------------------------------
alter table league.leagues
  add column owner_user_id uuid references auth.users (id) on delete set null,
  add column comp_plan text references league.plan_limits (plan),
  add column comp_reason text check (char_length(comp_reason) <= 120),
  add column rating_system text not null default 'elo' check (rating_system in ('elo', 'pickle', 'both')),
  add column is_public boolean not null default false,
  add column invite_code text unique check (invite_code ~ '^[A-Z0-9]{6}$'),
  add column time_zone text not null default 'America/Chicago',
  add column status text not null default 'active' check (status in ('active', 'read_only'));
create index leagues_owner_idx on league.leagues (owner_user_id);

-- FreightWise: public as today, Club for life, and today's leaderboard
-- (league rating plus the 2.0 to 8.0 estimate) stays as it is.
update league.leagues
  set is_public = true, comp_plan = 'club', comp_reason = 'Founding league', rating_system = 'both'
  where slug = 'freightwise';

------------------------------------------------------------------
-- Who is in which league, and as what
------------------------------------------------------------------
create table league.memberships (
  league_id uuid not null references league.leagues (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'scorer', 'player')),
  joined_at timestamptz not null default now(),
  primary key (league_id, user_id)
);
create index memberships_user_idx on league.memberships (user_id);
create unique index memberships_one_owner_key on league.memberships (league_id) where role = 'owner';

-- Brackets made, per owner per calendar month (Pro: 2 a month across all
-- the owner's leagues). Deleting a bracket doesn't give the slot back.
create table league.bracket_log (
  id bigint generated always as identity primary key,
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  league_id uuid not null references league.leagues (id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  created_at timestamptz not null default now()
);
create index bracket_log_owner_month_idx on league.bracket_log (owner_user_id, month);

-- Switches kept in the database. test_logins: made-up test accounts can be
-- signed into with no email or password. Turned on by hand on TEST only,
-- never on live.
create table league.app_flags (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value boolean not null default false
);

alter table league.plan_limits enable row level security;
alter table league.accounts enable row level security;
alter table league.memberships enable row level security;
alter table league.bracket_log enable row level security;
alter table league.app_flags enable row level security;
revoke all on league.plan_limits, league.accounts, league.memberships, league.bracket_log, league.app_flags from public, anon, authenticated;

------------------------------------------------------------------
-- Plans, worked out in the database (same rules as plans.js)
------------------------------------------------------------------
create function league.account_plan(p_user uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select pl.plan from league.plan_limits pl
    where pl.plan in (
      select a.comp_plan from league.accounts a
      where a.user_id = p_user and a.comp_plan is not null and (a.comp_until is null or a.comp_until > now())
      union all
      select 'pro' from league.accounts a where a.user_id = p_user and a.trial_ends_at > now()
    )
    order by pl.rank desc limit 1
  ), 'free');
$$;

create function league.league_plan(p_league uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select pl.plan from league.plan_limits pl
  where pl.plan in (
    select l.comp_plan from league.leagues l where l.id = p_league and l.comp_plan is not null
    union all
    select league.account_plan(l.owner_user_id) from league.leagues l where l.id = p_league and l.owner_user_id is not null
    union all
    select 'free'
  )
  order by pl.rank desc limit 1;
$$;

------------------------------------------------------------------
-- Backstops: the function checks these first, with friendlier words
------------------------------------------------------------------

-- No more active players than the league's plan allows.
create function league.players_check_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cap integer;
  active integer;
begin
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
create trigger players_check_cap
  before insert or update of archived on league.players
  for each row execute function league.players_check_cap();

-- No more leagues run or joined than the person's own plan allows.
create function league.memberships_check_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  lim record;
  owned integer;
  joined integer;
begin
  select * into lim from league.plan_limits where plan = league.account_plan(new.user_id);
  if tg_op = 'INSERT' and lim.max_joined is not null then
    select count(*) into joined from league.memberships where user_id = new.user_id;
    if joined >= lim.max_joined then
      raise exception 'Your % plan lets you be in % league(s). Upgrade to Pro to join more.', lim.label, lim.max_joined;
    end if;
  end if;
  if new.role = 'owner' and (tg_op = 'INSERT' or old.role <> 'owner') and lim.max_owned is not null then
    select count(*) into owned from league.memberships where user_id = new.user_id and role = 'owner';
    if owned >= lim.max_owned then
      raise exception 'Your % plan lets you run % league(s).', lim.label, lim.max_owned;
    end if;
  end if;
  return new;
end;
$$;
create trigger memberships_check_limits
  before insert or update of role on league.memberships
  for each row execute function league.memberships_check_limits();

-- No more brackets a month than the owner's league plan allows.
create function league.bracket_log_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  per_month integer;
  used integer;
begin
  select brackets_per_month into per_month from league.plan_limits where plan = league.league_plan(new.league_id);
  if per_month is null then return new; end if;
  select count(*) into used from league.bracket_log where owner_user_id = new.owner_user_id and month = new.month;
  if used >= per_month then
    raise exception 'This plan allows % bracket(s) a month.', per_month;
  end if;
  return new;
end;
$$;
create trigger bracket_log_check
  before insert on league.bracket_log
  for each row execute function league.bracket_log_check();

revoke execute on function league.account_plan(uuid), league.league_plan(uuid), league.players_check_cap(),
  league.memberships_check_limits(), league.bracket_log_check() from public, anon, authenticated;

------------------------------------------------------------------
-- Nightly snapshots also keep memberships and accounts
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
    'accounts',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.accounts t)
  )
  returning id into new_id;
  delete from league.snapshots where taken_at < now() - interval '30 days';
  return new_id;
end;
$$;
revoke execute on function league.take_snapshot() from public, anon, authenticated;
