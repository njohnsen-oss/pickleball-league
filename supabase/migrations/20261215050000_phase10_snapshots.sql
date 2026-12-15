-- Phase 10: nightly snapshots of the league.
-- The free plan keeps no database backups, so a copy of every league table
-- is saved inside the database each night (and kept 30 days). That covers a
-- bad edit or delete; restoring is a few lines of SQL from the snapshot.

create extension if not exists pg_cron with schema pg_catalog;

create table league.snapshots (
  id bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  data jsonb not null
);
alter table league.snapshots enable row level security;
revoke all on league.snapshots from public, anon, authenticated;

create function league.take_snapshot()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  new_id bigint;
begin
  insert into league.snapshots (data)
  select jsonb_build_object(
    'leagues',  (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.leagues t),
    'players',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.league_id, t.position), '[]'::jsonb) from league.players t),
    'games',    (select coalesce(jsonb_agg(to_jsonb(t) order by t.league_id, t.seq), '[]'::jsonb) from league.games t),
    'rallies',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.game_id, t.seq), '[]'::jsonb) from league.rallies t),
    'teams',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.teams t),
    'brackets', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from league.brackets t)
  )
  returning id into new_id;
  delete from league.snapshots where taken_at < now() - interval '30 days';
  return new_id;
end;
$$;
revoke execute on function league.take_snapshot() from public, anon, authenticated;

-- 09:15 UTC = 3:15 am Central.
select cron.schedule('league-nightly-snapshot', '15 9 * * *', $$select league.take_snapshot()$$);
