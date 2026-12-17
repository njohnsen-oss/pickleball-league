-- Phase 10: the league moves off the Google Sheet.
-- The Sheet's tabs become tables in a private `league` schema. Nothing here
-- is exposed through the Data API: the `league` Edge Function is the only way
-- in, and it checks the admin and scorekeeper passcodes like Code.gs did.

create schema if not exists league;
revoke all on schema league from public, anon, authenticated;

------------------------------------------------------------------
-- A league (the FreightWise league is one row; more can follow)
------------------------------------------------------------------
create table league.leagues (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null default '' check (char_length(name) <= 60),
  dupr_anchor jsonb check (dupr_anchor is null or jsonb_typeof(dupr_anchor) = 'object'),
  event_id uuid references public.events (id) on delete set null, -- linked once accounts are on
  created_at timestamptz not null default now()
);

------------------------------------------------------------------
-- Players tab. position keeps the Sheet's row order, which the rating
-- model's math depends on.
------------------------------------------------------------------
create table league.players (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  legacy_id text not null check (legacy_id ~ '^p[0-9]+$'),
  position integer not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  rating integer not null default 1000,
  games_played integer not null default 0 check (games_played >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  archived boolean not null default false,
  user_id uuid references auth.users (id) on delete set null, -- the player's account, once linked
  created_at timestamptz not null default now(),
  unique (league_id, legacy_id),
  unique (league_id, position)
);
create unique index players_league_name_key on league.players (league_id, lower(name));
create index players_user_id_idx on league.players (user_id);

------------------------------------------------------------------
-- Games tab. seq keeps the Sheet's row order (the order games were logged).
------------------------------------------------------------------
create table league.games (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  legacy_id text not null check (legacy_id ~ '^g[0-9]+$'),
  seq integer not null,
  played_at timestamptz not null,
  format text not null check (format in ('Singles', 'Doubles')),
  side_a_player1 uuid not null references league.players (id),
  side_a_player2 uuid references league.players (id),
  side_b_player1 uuid not null references league.players (id),
  side_b_player2 uuid references league.players (id),
  score_a integer not null check (score_a >= 0),
  score_b integer not null check (score_b >= 0),
  winner text not null default '' check (winner in ('A', 'B', '')),
  elo_delta_a integer not null default 0,
  elo_delta_b integer not null default 0,
  elo_delta_a1 integer not null default 0,
  elo_delta_a2 integer,
  elo_delta_b1 integer not null default 0,
  elo_delta_b2 integer,
  created_at timestamptz not null default now(),
  unique (league_id, legacy_id),
  unique (league_id, seq),
  constraint games_doubles_has_partners check (
    (format = 'Doubles') = (side_a_player2 is not null and side_b_player2 is not null)
    and (format = 'Singles') = (side_a_player2 is null and side_b_player2 is null)
  )
);
create index games_a1_idx on league.games (side_a_player1);
create index games_a2_idx on league.games (side_a_player2);
create index games_b1_idx on league.games (side_b_player1);
create index games_b2_idx on league.games (side_b_player2);

------------------------------------------------------------------
-- Rallies tab (live-scored games): one row per rally
------------------------------------------------------------------
create table league.rallies (
  game_id uuid not null references league.games (id) on delete cascade,
  seq integer not null check (seq >= 1),
  elapsed_sec integer not null check (elapsed_sec >= 0),
  serving_side text not null check (serving_side in ('A', 'B')),
  server_id uuid not null references league.players (id),
  server_number smallint check (server_number in (1, 2)),
  result text not null check (result in ('Point', 'Fault')),
  score_a integer not null check (score_a >= 0),
  score_b integer not null check (score_b >= 0),
  primary key (game_id, seq)
);
create index rallies_server_idx on league.rallies (server_id);

------------------------------------------------------------------
-- Teams tab (set teams)
------------------------------------------------------------------
create table league.teams (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  legacy_id text not null check (legacy_id ~ '^t[0-9]+$'),
  player1_id uuid not null references league.players (id),
  player2_id uuid not null references league.players (id),
  name text not null default '' check (char_length(name) <= 30),
  color text not null default '' check (color = '' or color ~ '^#[0-9A-F]{6}$'),
  created_at timestamptz not null default now(),
  archived boolean not null default false,
  unique (league_id, legacy_id),
  check (player1_id <> player2_id)
);
create index teams_p1_idx on league.teams (player1_id);
create index teams_p2_idx on league.teams (player2_id);

------------------------------------------------------------------
-- Brackets tab: the bracket itself stays one JSON document
------------------------------------------------------------------
create table league.brackets (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  legacy_id text not null check (legacy_id ~ '^b[0-9]+$'),
  name text not null check (char_length(name) between 1 and 40),
  status text not null check (status in ('active', 'done', 'removed')),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(),
  unique (league_id, legacy_id)
);

------------------------------------------------------------------
-- The game being scored right now, one per court (was a 6-hour cache)
------------------------------------------------------------------
create table league.live_games (
  league_id uuid not null references league.leagues (id) on delete cascade,
  court smallint not null check (court between 1 and 20),
  record jsonb not null,
  version text not null,
  updated_at timestamptz not null default now(),
  primary key (league_id, court)
);

------------------------------------------------------------------
-- Saved answers for retried saves (a phone that taps Save twice gets the
-- same game back, not a second copy). Kept about a day.
------------------------------------------------------------------
create table league.request_results (
  league_id uuid not null references league.leagues (id) on delete cascade,
  key text not null check (char_length(key) <= 100),
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (league_id, key)
);

------------------------------------------------------------------
-- Locked down: no Data API access at all. RLS on as a second wall.
------------------------------------------------------------------
alter table league.leagues enable row level security;
alter table league.players enable row level security;
alter table league.games enable row level security;
alter table league.rallies enable row level security;
alter table league.teams enable row level security;
alter table league.brackets enable row level security;
alter table league.live_games enable row level security;
alter table league.request_results enable row level security;
revoke all on all tables in schema league from public, anon, authenticated;
