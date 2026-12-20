-- Phase 18d: web push notifications.
-- One row per phone (browser) that turned on the league's notifications in
-- Settings, with the kinds it picked ('live', 'results'). The endpoint and
-- keys come from the browser's push service; they identify no person.
-- Only the league function (service role) reads or writes this table.

create table league.push_subscriptions (
  id bigint generated always as identity primary key,
  league_id uuid not null references league.leagues (id) on delete cascade,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  kinds text[] not null check (kinds <@ array['live', 'results']::text[] and cardinality(kinds) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (league_id, endpoint)
);

alter table league.push_subscriptions enable row level security;
revoke all on league.push_subscriptions from public, anon, authenticated;
