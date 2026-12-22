-- Phase 20: "Who's playing?" polls.
-- A league's owner or an admin asks who can play on a day, at a start time,
-- for a play window; members answer yes ("I'll be there") or no ("Can't make
-- it"). A poll closes when play starts (closes_at, worked out by the league
-- function from the league's time zone).
-- Like the rest of the league schema, only the league function (service
-- role) reads or writes these tables; the Data API can't reach them.

create table league.polls (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references league.leagues (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  play_date date not null,
  start_time time not null,
  minutes smallint not null check (minutes between 30 and 360 and minutes % 15 = 0),
  note text check (char_length(note) <= 120),
  closes_at timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index polls_league_closes_idx on league.polls (league_id, closes_at desc);

create table league.poll_votes (
  poll_id uuid not null references league.polls (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  answer text not null check (answer in ('yes', 'no')),
  answered_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);
create index poll_votes_user_idx on league.poll_votes (user_id);

alter table league.polls enable row level security;
alter table league.poll_votes enable row level security;
revoke all on league.polls, league.poll_votes from public, anon, authenticated;
