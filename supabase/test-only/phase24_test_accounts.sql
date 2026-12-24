-- Phase 24, TEST PROJECT ONLY (pickleballers-test, dyctyyfhuxmrihgarfrm).
-- Never run this on the live project. Not a migration on purpose.
--
-- Two more made-up test accounts, both back on Free after Pro:
--   Downgraded Owner   runs three small leagues, so two turn read-only
--   Downgraded Player  is in the Pro and Club test leagues, plays in one
-- settled_plan = 'pro' makes the league function sort them out on the first
-- visit, exactly as after a real downgrade. Needs phase19_test_accounts.sql
-- and the Phase 19 test leagues. Safe to run twice.

do $$
declare
  acct record;
  uid uuid;
  lg uuid;
  i integer;
  n integer;
  p uuid[];
  pid uuid;
begin
  if not coalesce((select value from league.app_flags where key = 'test_logins'), false) then
    raise exception 'test_logins is off: this is not the TEST project';
  end if;
  for acct in select * from (values
    ('downgraded.owner@example.com', 'Downgraded Owner'),
    ('downgraded.player@example.com', 'Downgraded Player')
  ) as t(email, label) loop
    select id into uid from auth.users where email = acct.email;
    if uid is null then
      uid := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', acct.email, '', now(),
        '{"provider":"email","providers":["email"]}', jsonb_build_object('display_name', acct.label), now(), now(),
        '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid, uid::text,
        jsonb_build_object('sub', uid::text, 'email', acct.email, 'email_verified', true), 'email', now(), now(), now());
    end if;
    insert into league.accounts (user_id, is_test, label, comp_plan, comp_reason, trial_started_at, trial_ends_at)
    values (uid, true, acct.label, 'pro', 'Test account', now() - interval '30 days', now() - interval '16 days')
    on conflict (user_id) do update set is_test = true, label = excluded.label, comp_plan = 'pro', comp_reason = 'Test account',
      run_picked_at = null, play_picked_at = null, updated_at = now();
    update public.profiles set display_name = acct.label where id = uid;
  end loop;

  -- Three leagues with five players and three games each; "Three" was played last.
  select id into uid from auth.users where email = 'downgraded.owner@example.com';
  for i in 1..3 loop
    if exists (select 1 from league.leagues where slug = 'downgrade-' || (array['one', 'two', 'three'])[i]) then continue; end if;
    insert into league.leagues (slug, name, owner_user_id, invite_code, created_at)
      values ('downgrade-' || (array['one', 'two', 'three'])[i], 'Downgrade ' || (array['One', 'Two', 'Three'])[i], uid, 'DOWN2' || (array['A', 'B', 'C'])[i], now() - interval '20 days')
      returning id into lg;
    insert into league.memberships (league_id, user_id, role) values (lg, uid, 'owner');
    p := '{}';
    for n in 1..5 loop
      insert into league.players (league_id, legacy_id, position, name, user_id)
        values (lg, 'p' || n, n, (array['Dana', 'Avery', 'Blake', 'Casey', 'Drew'])[n] || ' ' || (array['One', 'Two', 'Three'])[i], case when n = 1 then uid end)
        returning id into pid;
      p := p || pid;
    end loop;
    for n in 1..3 loop
      insert into league.games (league_id, legacy_id, seq, played_at, format, side_a_player1, side_a_player2, side_b_player1, side_b_player2, score_a, score_b, winner, created_at)
        values (lg, 'g' || n, n, now() - make_interval(days => 13 - i * 3 - n), 'Doubles', p[1], p[2], p[3], p[4], 11, 4 + n, 'A', now() - make_interval(days => 13 - i * 3 - n));
    end loop;
    -- What the league function would have saved with those games.
    update league.players set games_played = 3, wins = 3, rating = 1090 where id in (p[1], p[2]);
    update league.players set games_played = 3, losses = 3, rating = 910 where id in (p[3], p[4]);
  end loop;

  -- The player is in two leagues other people run.
  select id into uid from auth.users where email = 'downgraded.player@example.com';
  for lg in select id from league.leagues where slug in ('pro-test-league', 'club-test-league') order by slug desc loop
    if exists (select 1 from league.memberships where league_id = lg and user_id = uid) then continue; end if;
    insert into league.memberships (league_id, user_id, role) values (lg, uid, 'player');
    insert into league.players (league_id, legacy_id, position, name, user_id)
      select lg, 'p' || (max(substring(legacy_id from 2)::int) + 1), max(position) + 1, 'Devon Downgrade', uid from league.players where league_id = lg;
  end loop;

  -- Back to Free. settled_plan stays 'pro': their next visit sorts them out.
  update league.accounts a set comp_plan = null, comp_reason = null, settled_plan = 'pro'
    from auth.users u where u.id = a.user_id and u.email in ('downgraded.owner@example.com', 'downgraded.player@example.com');
end $$;
