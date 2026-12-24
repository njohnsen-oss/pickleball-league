-- Phase 24: leagues past a plan's limit wait read-only, and owners can hand
-- a league to someone else.
-- Order: this first, then the league function (it reads these columns). The
-- function that runs today works with this in place.
-- Nothing is deleted and nothing changes for anyone inside their limits.

------------------------------------------------------------------
-- Which leagues stay open after a downgrade or a trial that ended
------------------------------------------------------------------
-- settled_plan: the plan this account's leagues were last sorted out for.
-- When the plan now is another one, the league function sorts them again on
-- the next visit, so a trial that ends needs no job to notice it.
alter table league.accounts
  add column settled_plan text references league.plan_limits (plan),
  add column run_picked_at timestamptz,   -- when they last changed which leagues they run stay open
  add column play_picked_at timestamptz;  -- the same for the leagues they play in
update league.accounts set settled_plan = league.account_plan(user_id);

-- kept_at: the owner picked this league to stay open.
alter table league.leagues add column kept_at timestamptz;
-- A league the operator comped (FreightWise: Club for life) is never frozen.
alter table league.leagues
  add constraint leagues_comped_stay_open check (status = 'active' or comp_plan is null);

-- view_only: past "leagues you can be in", the person still sees the league
-- but can't log games there. kept_at: they picked it to keep playing in.
alter table league.memberships
  add column view_only boolean not null default false,
  add column kept_at timestamptz;

------------------------------------------------------------------
-- Handing a league over: the owner offers it to a member, who accepts
------------------------------------------------------------------
create table league.handovers (
  id bigint generated always as identity primary key,
  league_id uuid not null references league.leagues (id) on delete cascade,
  from_user_id uuid not null references auth.users (id) on delete cascade,
  to_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at timestamptz,                 -- accepted, declined, taken back or replaced
  accepted boolean not null default false,
  check (from_user_id <> to_user_id)
);
create unique index handovers_one_open_key on league.handovers (league_id) where closed_at is null;
create index handovers_to_idx on league.handovers (to_user_id) where closed_at is null;
create index handovers_from_idx on league.handovers (from_user_id);

alter table league.handovers enable row level security;
revoke all on league.handovers from public, anon, authenticated;
