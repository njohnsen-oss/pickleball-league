-- Pickleballers: Phase 1, events and sharing
-- Profiles, events (league / tournament / casual), players and guests,
-- share codes, join by code, preview by code, duplicate, rotate share code.

------------------------------------------------------------------
-- 1. Stop new public objects from being exposed automatically
------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

------------------------------------------------------------------
-- 2. Private schema for helpers (never exposed through the API)
------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

------------------------------------------------------------------
-- 3. Types
------------------------------------------------------------------
create type public.event_type as enum ('league', 'tournament', 'casual');
create type public.event_status as enum ('draft', 'scheduled', 'live', 'completed', 'cancelled');
create type public.event_visibility as enum ('private', 'unlisted', 'public');
create type public.player_role as enum ('owner', 'organizer', 'player');

------------------------------------------------------------------
-- 4. Tables
------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function private.generate_share_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- no I, L, O, 0, 1
  bytes bytea;
  b int;
  code text := '';
begin
  while char_length(code) < 10 loop
    bytes := extensions.gen_random_bytes(16);
    for i in 0..15 loop
      b := get_byte(bytes, i);
      -- 248 = 8 * 31, so rejecting higher bytes keeps every character equally likely
      if b < 248 and char_length(code) < 10 then
        code := code || substr(alphabet, (b % 31) + 1, 1);
      end if;
    end loop;
  end loop;
  return code;
end;
$$;

create table public.events (
  id uuid primary key default gen_random_uuid(),
  type public.event_type not null,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text check (description is null or char_length(description) <= 2000),
  location text check (location is null or char_length(location) <= 200),
  starts_at timestamptz not null,
  ends_at timestamptz,
  status public.event_status not null default 'scheduled',
  visibility public.event_visibility not null default 'unlisted',
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  share_code text not null unique default private.generate_share_code()
    check (share_code ~ '^[A-HJKMNP-Z2-9]{10}$'),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  duplicated_from uuid references public.events (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_ends_after_starts check (ends_at is null or ends_at > starts_at)
);

create table public.event_players (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete cascade,
  guest_name text check (guest_name is null or char_length(btrim(guest_name)) between 1 and 40),
  role public.player_role not null default 'player',
  added_by uuid references public.profiles (id) on delete set null,
  joined_at timestamptz not null default now(),
  constraint event_players_user_or_guest check (user_id is not null or guest_name is not null),
  constraint event_players_guest_is_player check (user_id is not null or role = 'player')
);

------------------------------------------------------------------
-- 5. Indexes
------------------------------------------------------------------
create index events_owner_id_idx on public.events (owner_id);
create index events_duplicated_from_idx on public.events (duplicated_from);
create index events_public_upcoming_idx on public.events (starts_at)
  where visibility = 'public' and status <> 'draft';
create index event_players_event_id_idx on public.event_players (event_id);
create index event_players_user_id_idx on public.event_players (user_id);
create index event_players_added_by_idx on public.event_players (added_by);
create unique index event_players_event_user_key on public.event_players (event_id, user_id)
  where user_id is not null;
create unique index event_players_one_owner_key on public.event_players (event_id)
  where role = 'owner';

------------------------------------------------------------------
-- 6. Access helpers used by policies
------------------------------------------------------------------
create function private.is_permanent_user()
returns boolean
language sql
stable
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false;
$$;

-- Definer so policies can check membership without recursive RLS.
-- Always scoped to the caller's own auth.uid().
create function private.event_role(p_event_id uuid)
returns public.player_role
language sql
stable
security definer
set search_path = ''
as $$
  select ep.role
  from public.event_players ep
  where ep.event_id = p_event_id
    and ep.user_id = (select auth.uid());
$$;

create function private.is_event_member(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.event_role(p_event_id) is not null;
$$;

create function private.is_event_organizer(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.event_role(p_event_id) in ('owner', 'organizer'), false);
$$;

------------------------------------------------------------------
-- 7. Triggers
------------------------------------------------------------------
-- New sign-up gets a profile
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      'New player'
    ), 40)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.profiles_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_before_update
  before update on public.profiles
  for each row execute function private.profiles_before_update();

-- Share codes are always random; clients can't pick their own
create function private.events_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.share_code := private.generate_share_code();
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

create trigger events_before_insert
  before insert on public.events
  for each row execute function private.events_before_insert();

-- Creator is added as the owner
create function private.events_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.event_players (event_id, user_id, role, added_by)
  values (new.id, new.owner_id, 'owner', new.owner_id);
  return null;
end;
$$;

create trigger events_after_insert
  after insert on public.events
  for each row execute function private.events_after_insert();

-- Protects fixed fields, owner-only share code rotation and ownership handoff
create function private.events_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  new.id := old.id;
  new.created_at := old.created_at;
  new.duplicated_from := old.duplicated_from;
  new.updated_at := now();

  if new.share_code is distinct from old.share_code then
    if caller is not null and caller <> old.owner_id then
      raise exception 'Only the event owner can change the share code' using errcode = '42501';
    end if;
    new.share_code := private.generate_share_code();
  end if;

  if new.owner_id is distinct from old.owner_id then
    if caller is not null and caller <> old.owner_id then
      raise exception 'Only the event owner can hand off ownership' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.event_players ep
      where ep.event_id = old.id and ep.user_id = new.owner_id
    ) then
      raise exception 'The new owner must already be in the event' using errcode = '22023';
    end if;
    update public.event_players set role = 'organizer'
      where event_id = old.id and user_id = old.owner_id;
    update public.event_players set role = 'owner'
      where event_id = old.id and user_id = new.owner_id;
  end if;

  return new;
end;
$$;

create trigger events_before_update
  before update on public.events
  for each row execute function private.events_before_update();

create function private.event_players_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.joined_at := now();
  new.added_by := coalesce((select auth.uid()), new.added_by);
  return new;
end;
$$;

create trigger event_players_before_insert
  before insert on public.event_players
  for each row execute function private.event_players_before_insert();

create function private.event_players_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  new.event_id := old.event_id;
  -- A guest row can be linked to a real account once; a linked row stays linked
  if old.user_id is not null then
    new.user_id := old.user_id;
  end if;
  new.added_by := old.added_by;
  new.joined_at := old.joined_at;
  return new;
end;
$$;

create trigger event_players_before_update
  before update on public.event_players
  for each row execute function private.event_players_before_update();

------------------------------------------------------------------
-- 8. Row Level Security
------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.event_players enable row level security;

-- profiles
create policy "Signed-in users can view profiles"
  on public.profiles for select to authenticated
  using (true);

create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- events
create policy "Signed-out visitors can view public events"
  on public.events for select to anon
  using (visibility = 'public' and status <> 'draft');

create policy "Signed-in users can view public events and their own"
  on public.events for select to authenticated
  using (
    (visibility = 'public' and status <> 'draft')
    or owner_id = (select auth.uid())
    or private.is_event_member(id)
  );

create policy "Signed-in users can create events"
  on public.events for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.is_permanent_user());

create policy "Organizers can update events"
  on public.events for update to authenticated
  using (private.is_event_organizer(id))
  with check (private.is_event_organizer(id));

create policy "Owners can delete events"
  on public.events for delete to authenticated
  using (owner_id = (select auth.uid()));

-- event_players
create policy "Members can view the roster"
  on public.event_players for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_event_member(event_id)
    or exists (
      select 1 from public.events e
      where e.id = event_id and e.visibility = 'public' and e.status <> 'draft'
    )
  );

create policy "Organizers can add players"
  on public.event_players for insert to authenticated
  with check (
    role <> 'owner'
    and private.is_permanent_user()
    and private.is_event_organizer(event_id)
  );

create policy "Organizers can update players"
  on public.event_players for update to authenticated
  using (role <> 'owner' and private.is_event_organizer(event_id))
  with check (role <> 'owner' and private.is_event_organizer(event_id));

create policy "Organizers remove players and players can leave"
  on public.event_players for delete to authenticated
  using (
    role <> 'owner'
    and (user_id = (select auth.uid()) or private.is_event_organizer(event_id))
  );

------------------------------------------------------------------
-- 9. Actions (API functions)
------------------------------------------------------------------
create function private.preview_event(p_code text)
returns table (
  share_code text, type public.event_type, title text,
  starts_at timestamptz, ends_at timestamptz, location text,
  status public.event_status, host_name text, player_count bigint, is_member boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.share_code, e.type, e.title, e.starts_at, e.ends_at, e.location, e.status,
         p.display_name,
         (select count(*) from public.event_players ep where ep.event_id = e.id),
         exists (
           select 1 from public.event_players ep
           where ep.event_id = e.id and ep.user_id = (select auth.uid())
         )
  from public.events e
  join public.profiles p on p.id = e.owner_id
  where e.share_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
    and e.visibility in ('unlisted', 'public')
    and e.status <> 'draft';
$$;

create function public.preview_event(p_code text)
returns table (
  share_code text, type public.event_type, title text,
  starts_at timestamptz, ends_at timestamptz, location text,
  status public.event_status, host_name text, player_count bigint, is_member boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.preview_event(p_code);
$$;

create function private.join_event(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  v_event_id uuid;
  v_status public.event_status;
begin
  if caller is null or not private.is_permanent_user() then
    raise exception 'Sign in to join an event' using errcode = '42501';
  end if;

  select e.id, e.status into v_event_id, v_status
  from public.events e
  where e.share_code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
    and e.visibility in ('unlisted', 'public')
    and e.status <> 'draft';

  if v_event_id is null then
    raise exception 'No event found for that code' using errcode = 'P0002';
  end if;
  if v_status in ('completed', 'cancelled') then
    raise exception 'This event is no longer open to join' using errcode = '22023';
  end if;

  insert into public.event_players (event_id, user_id, role)
  values (v_event_id, caller, 'player')
  on conflict (event_id, user_id) where user_id is not null do nothing;

  return v_event_id;
end;
$$;

create function public.join_event(p_code text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.join_event(p_code);
$$;

create function public.duplicate_event(
  p_event_id uuid,
  p_starts_at timestamptz,
  p_copy_players boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  src public.events%rowtype;
  new_id uuid;
begin
  if not private.is_permanent_user() then
    raise exception 'Sign in to duplicate an event' using errcode = '42501';
  end if;
  if p_starts_at is null then
    raise exception 'A start time is required' using errcode = '22023';
  end if;

  select * into src from public.events where id = p_event_id;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if p_copy_players and not private.is_event_organizer(src.id) then
    raise exception 'Only organizers can copy the player list' using errcode = '42501';
  end if;

  insert into public.events (
    type, title, description, location, starts_at, ends_at,
    status, visibility, owner_id, settings, duplicated_from
  )
  values (
    src.type, src.title, src.description, src.location, p_starts_at,
    case when src.ends_at is null then null else p_starts_at + (src.ends_at - src.starts_at) end,
    'scheduled', src.visibility, caller, src.settings, src.id
  )
  returning id into new_id;

  if p_copy_players then
    insert into public.event_players (event_id, user_id, guest_name, role)
    select new_id, ep.user_id, ep.guest_name,
           case when ep.role = 'player' then 'player'::public.player_role
                else 'organizer'::public.player_role end
    from public.event_players ep
    where ep.event_id = src.id
      and ep.user_id is distinct from caller;
  end if;

  return new_id;
end;
$$;

create function public.regenerate_share_code(p_event_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_code text;
begin
  update public.events
  set share_code = private.generate_share_code()
  where id = p_event_id
  returning share_code into v_code;

  if v_code is null then
    raise exception 'Event not found, or you are not allowed to change it' using errcode = '42501';
  end if;
  return v_code;
end;
$$;

------------------------------------------------------------------
-- 10. Grants (who can reach what through the API)
------------------------------------------------------------------
revoke all on public.profiles, public.events, public.event_players from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;
grant select on public.events to anon;
grant select, insert, update, delete on public.events to authenticated;
grant select, insert, update, delete on public.event_players to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.generate_share_code() to authenticated;
grant execute on function private.is_permanent_user() to authenticated;
grant execute on function private.event_role(uuid) to authenticated;
grant execute on function private.is_event_member(uuid) to authenticated;
grant execute on function private.is_event_organizer(uuid) to authenticated;
grant execute on function private.join_event(text) to authenticated;
grant execute on function private.preview_event(text) to anon, authenticated;

revoke execute on function public.preview_event(text) from public, anon, authenticated;
revoke execute on function public.join_event(text) from public, anon, authenticated;
revoke execute on function public.duplicate_event(uuid, timestamptz, boolean) from public, anon, authenticated;
revoke execute on function public.regenerate_share_code(uuid) from public, anon, authenticated;
grant execute on function public.preview_event(text) to anon, authenticated;
grant execute on function public.join_event(text) to authenticated;
grant execute on function public.duplicate_event(uuid, timestamptz, boolean) to authenticated;
grant execute on function public.regenerate_share_code(uuid) to authenticated;
