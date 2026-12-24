-- Phase 25, TEST PROJECT ONLY (pickleballers-test, dyctyyfhuxmrihgarfrm).
-- Never run this on the live project. Not a migration on purpose.
--
-- One more made-up test account: Trial Owner, who runs one league and whose
-- 14 days of Pro end in two days, for the trial card and strip. Run it again
-- to start those two days over.
-- Reminders are marked as sent, so the hourly job leaves the account alone
-- and no phone that happens to be signed in as Trial Owner gets a notice by
-- surprise. To try the notice itself: sign in as Trial Owner on a phone with
-- notifications on, set trial_reminded to null for the account, and run
--   select league.run_reminders();   (sends from 9 AM to 8 PM only)
-- Needs phase19_test_accounts.sql and the migration phase25_plan_gaps.

do $$
declare
  uid uuid;
  lg uuid;
  n integer;
begin
  if not coalesce((select value from league.app_flags where key = 'test_logins'), false) then
    raise exception 'test_logins is off: this is not the TEST project';
  end if;
  select id into uid from auth.users where email = 'trial.owner@example.com';
  if uid is null then
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', 'trial.owner@example.com', '', now(),
      '{"provider":"email","providers":["email"]}', '{"display_name":"Trial Owner"}', now(), now(),
      '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', 'trial.owner@example.com', 'email_verified', true), 'email', now(), now(), now());
  end if;
  insert into league.accounts (user_id, is_test, label, trial_started_at, trial_ends_at, trial_reminded)
  values (uid, true, 'Trial Owner', now() - interval '12 days', now() + interval '2 days', 1)
  on conflict (user_id) do update set is_test = true, label = 'Trial Owner', comp_plan = null, comp_until = null, comp_reason = null,
    trial_started_at = excluded.trial_started_at, trial_ends_at = excluded.trial_ends_at, trial_reminded = 1, updated_at = now();
  update public.profiles set display_name = 'Trial Owner' where id = uid;

  if not exists (select 1 from league.leagues where slug = 'trial-test-league') then
    insert into league.leagues (slug, name, owner_user_id, invite_code, created_at)
      values ('trial-test-league', 'Trial Test League', uid, 'TR7AQ2', now() - interval '12 days') returning id into lg;
    insert into league.memberships (league_id, user_id, role) values (lg, uid, 'owner');
    for n in 1..6 loop
      insert into league.players (league_id, legacy_id, position, name, user_id)
        values (lg, 'p' || n, n, (array['Terry', 'Avery', 'Blake', 'Casey', 'Drew', 'Emery'])[n] || ' Trial', case when n = 1 then uid end);
    end loop;
  end if;
end $$;
