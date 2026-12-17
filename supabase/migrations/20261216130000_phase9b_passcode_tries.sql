-- Phase 9b: passcode try limit.
-- One row per wrong passcode, keyed by a hash of the caller's network
-- address (never the address itself). 5 wrong tries from one address within
-- 10 minutes refuses every passcode from it for 2 minutes; the right passcode
-- marks that address's tries cleared. Rows older than 2 days are deleted as
-- new ones come in. Like every league table, only the Edge Function gets in.

create table league.passcode_tries (
  id bigint generated always as identity primary key,
  league_id uuid not null references league.leagues (id) on delete cascade,
  client_key text not null check (char_length(client_key) <= 64),
  tried_at timestamptz not null default now(),
  cleared boolean not null default false
);

create index passcode_tries_lookup on league.passcode_tries (league_id, client_key, tried_at desc);
create index passcode_tries_by_time on league.passcode_tries (league_id, tried_at);

alter table league.passcode_tries enable row level security;
revoke all on league.passcode_tries from public, anon, authenticated;
