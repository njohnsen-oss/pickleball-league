-- Phase 31: the nightly clean-up stopped at the first deleted league with a
-- live-scored game. Its point-by-point record holds on to its players, so the
-- database refused to delete the league, and nothing else was cleaned that
-- night either. The record goes first now. Nothing on any page changes.
--
-- The recaps' migration (20261224060000, still on its own branch) carries the
-- same function word for word, so the two can go in either order.
create or replace function league.tidy_up()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  gone integer;
begin
  delete from league.rallies where game_id in (
    select g.id from league.games g join league.leagues l on l.id = g.league_id
    where l.deleted_at <= now() - interval '30 days' and l.slug <> 'freightwise');
  delete from league.leagues where deleted_at <= now() - interval '30 days' and slug <> 'freightwise';
  get diagnostics gone = row_count;
  delete from league.activity where at < now() - interval '1 year';
  delete from league.job_tokens where created_at < now() - interval '1 day';
  return gone;
end;
$$;

revoke execute on function league.tidy_up() from public, anon, authenticated;
