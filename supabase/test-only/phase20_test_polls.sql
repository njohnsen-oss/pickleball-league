-- TEST project only (Phase 20): sample "Who's playing?" polls in the test
-- leagues, so the poll page has something to show. Never run on live.
-- Dates are fixed for the first round of testing (Dec 24 to 27, 2026);
-- start a new poll from the page to test later dates.
do $$
declare
  pro uuid := (select id from league.leagues where slug = 'pro-test-league');
  pro_owner uuid := (select user_id from league.memberships where league_id = pro and role = 'owner');
  pro_admin uuid := (select m.user_id from league.memberships m join league.accounts a on a.user_id = m.user_id where m.league_id = pro and a.label = 'Pro Admin');
  pro_scorer uuid := (select m.user_id from league.memberships m join league.accounts a on a.user_id = m.user_id where m.league_id = pro and a.label = 'Pro Scorer');
  p1 uuid;
  l record;
begin
  if not exists (select 1 from league.app_flags where key = 'test_logins' and value) then
    raise exception 'test_logins is off: this is not the TEST project';
  end if;
  insert into league.polls (league_id, created_by, play_date, start_time, minutes, note, closes_at)
    values (pro, pro_owner, '2026-12-24', '17:30', 90, 'Test poll: courts 3 and 4', timestamp '2026-12-24 17:30' at time zone 'America/Chicago')
    returning id into p1;
  insert into league.poll_votes (poll_id, user_id, answer) values (p1, pro_admin, 'yes'), (p1, pro_scorer, 'no');
  insert into league.polls (league_id, created_by, play_date, start_time, minutes, note, closes_at)
    values (pro, pro_admin, '2026-12-27', '12:00', 60, null, timestamp '2026-12-27 12:00' at time zone 'America/Chicago');
  for l in select lg.id, m.user_id from league.leagues lg join league.memberships m on m.league_id = lg.id and m.role = 'owner'
           where lg.slug in ('free-test-league', 'lite-test-league', 'club-test-league', 'freightwise') loop
    insert into league.polls (league_id, created_by, play_date, start_time, minutes, note, closes_at)
      values (l.id, l.user_id, '2026-12-26', '18:00', 120, 'Test poll', timestamp '2026-12-26 18:00' at time zone 'America/Chicago');
  end loop;
end $$;
