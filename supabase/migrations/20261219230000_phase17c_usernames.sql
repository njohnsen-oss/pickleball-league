-- Phase 17c: usernames for password sign-in.
-- One username per account, lower case. Supabase Auth keeps the password;
-- this table only maps a username to the account. Deleting the account
-- removes its username. Only the league function (service role) reads it.

create table league.usernames (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table league.usernames enable row level security;
revoke all on league.usernames from public, anon, authenticated;
