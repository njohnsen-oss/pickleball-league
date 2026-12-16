-- Phase 17: player sign-in.
-- Adds invite codes (an admin links a player to their account), records who
-- added a game from a phone, and keeps today's phone check-ins.
-- Only the league function (service role) reads or writes these tables.

create table league.claim_codes (
  id bigint generated always as identity primary key,
  league_id uuid not null references league.leagues (id) on delete cascade,
  player_id uuid not null references league.players (id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index claim_codes_player_idx on league.claim_codes (player_id);
create index claim_codes_used_by_idx on league.claim_codes (used_by);

alter table league.games
  add column created_by uuid references auth.users (id) on delete set null,
  add column source text check (source in ('staff', 'player'));
create index games_created_by_idx on league.games (created_by);

-- One account per player in a league.
create unique index players_league_user_key on league.players (league_id, user_id)
  where user_id is not null;

create table league.checkins (
  league_id uuid not null references league.leagues (id) on delete cascade,
  player_id uuid not null references league.players (id) on delete cascade,
  day date not null,
  checked_in_at timestamptz not null default now(),
  primary key (league_id, day, player_id)
);
create index checkins_player_idx on league.checkins (player_id);

alter table league.claim_codes enable row level security;
alter table league.checkins enable row level security;
revoke all on league.claim_codes, league.checkins from public, anon, authenticated;
