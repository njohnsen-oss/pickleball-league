-- Phase 19, TEST PROJECT ONLY (pickleballers-test, dyctyyfhuxmrihgarfrm).
-- Never run this on the live project. Not a migration on purpose.
--
-- Made-up test accounts, one for each kind of user, that the Leagues page
-- can sign into with no email and no password (platform.js testSignIn),
-- plus the switch that turns that on. example.com addresses never get mail.
-- After this, tests/tools/seed-test-leagues.js makes their leagues.
-- Safe to run twice.

do $$
declare
  acct record;
  uid uuid;
begin
  for acct in select * from (values
    ('operator@example.com',    'Test Operator', 'club', true),
    ('free.owner@example.com',  'Free Owner',    null,   false),
    ('lite.owner@example.com',  'Lite Owner',    'lite', false),
    ('pro.owner@example.com',   'Pro Owner',     'pro',  false),
    ('club.owner@example.com',  'Club Owner',    'club', false),
    ('pro.admin@example.com',   'Pro Admin',     null,   false),
    ('pro.scorer@example.com',  'Pro Scorer',    null,   false),
    ('pat.player@example.com',  'Pat Player',    null,   false),
    ('new.person@example.com',  'New Person',    null,   false)
  ) as t(email, label, comp, op) loop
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
    insert into league.accounts (user_id, is_test, label, comp_plan, comp_reason, is_operator)
    values (uid, true, acct.label, acct.comp, case when acct.comp is not null then 'Test account' end, acct.op)
    on conflict (user_id) do update
      set is_test = true, label = excluded.label, comp_plan = excluded.comp_plan,
          comp_reason = excluded.comp_reason, is_operator = excluded.is_operator, updated_at = now();
    update public.profiles set display_name = acct.label where id = uid;
  end loop;
end $$;

-- The TEST copy of the founding league is owned by the test operator.
update league.leagues l
  set owner_user_id = u.id
  from auth.users u
  where l.slug = 'freightwise' and u.email = 'operator@example.com';
insert into league.memberships (league_id, user_id, role)
  select l.id, u.id, 'owner' from league.leagues l, auth.users u
  where l.slug = 'freightwise' and u.email = 'operator@example.com'
  on conflict (league_id, user_id) do update set role = 'owner';

-- Turn on test sign-in (TEST only).
insert into league.app_flags (key, value) values ('test_logins', true)
  on conflict (key) do update set value = true;
