-- Task 1.9c: a unique username and a profile picture. Decisions approved by the owner
-- (2026-12-05):
--  1. Lowercase Latin letters, digits, "_" and ".", 3 to 20 characters, starting with a
--     letter, no two dots in a row and no dot at the end. What is typed in capitals is
--     kept in lowercase.
--  2. Reserved: admin, support, help, owner, root, system, staff, team, official, security,
--     abuse, api, www, demo, real, and every name containing admin, support or official.
--     The platform's name is added when it is chosen.
--  3. A change may follow the last one after profile.username_change_period (30 days),
--     editable by the admin. Choosing the first name is not a change, and neither is the
--     first change after it.
--  4. A name once held stays its holder's for good: nobody else can take it, and its holder
--     can go back to it.
--  5. Accounts without a name are asked for one before they go on (the app, src/proxy.ts).
--  6. The picture is cut square and re-encoded by the browser (512 px, WebP or JPEG), which
--     drops its hidden data (EXIF, with the place it was taken). It lives in a public
--     bucket under a random name, because others will see it. Removing a picture as the
--     admin comes with task 1.9b.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('profile.username_change_period', 'profile', 'duration', null, null, null, false, false,
    'How long a user waits after changing the username before changing it again.');

insert into public.feature_requirements (feature, setting_key) values
  ('username_change', 'profile.username_change_period');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('profile.username_change_period', '"P30D"', pg_catalog.now(),
    'Approved by the owner with the task 1.9c plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000027');

-- Names ---------------------------------------------------------------------------------

-- Whether a name has the allowed form. Kept in one place for the tables and the functions.
create function private.username_form(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_name ~ '^[a-z][a-z0-9_.]{2,19}$' and p_name !~ '\.\.' and p_name !~ '\.$';
$$;

create function private.username_reserved(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_name in ('admin', 'support', 'help', 'owner', 'root', 'system', 'staff', 'team',
      'official', 'security', 'abuse', 'api', 'www', 'demo', 'real')
    or p_name ~ '(admin|support|official)';
$$;

-- Every name ever held, and whose it is for good.
create table public.username_claims (
  username text primary key check (private.username_form(username)),
  user_id uuid not null references public.profiles (id),
  claimed_at timestamptz not null default pg_catalog.now(),
  unique (username, user_id)
);
alter table public.username_claims enable row level security;
create index username_claims_user on public.username_claims (user_id);

-- Every choice and change of a name, in order.
create table public.username_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  request_id uuid not null unique,
  old_username text,
  new_username text not null,
  changed_at timestamptz not null default pg_catalog.now(),
  foreign key (new_username, user_id) references public.username_claims (username, user_id)
);
alter table public.username_changes enable row level security;
create index username_changes_user on public.username_changes (user_id, changed_at);

-- The name in use is always one the account holds.
alter table public.profiles
  add column username text,
  add column username_changed_at timestamptz,
  add column avatar_path text unique,
  add constraint profiles_username_claimed
    foreign key (username, id) references public.username_claims (username, user_id),
  add constraint profiles_username_unique unique (username),
  add constraint profiles_username_changed check (username_changed_at is null or username is not null),
  add constraint profiles_avatar_path check (
    avatar_path is null
    or avatar_path ~ ('^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$')
  );

-- Claims and changes are never edited or removed; a name, once chosen, is never taken away
-- by an update (only by the functions below, which change it to another).
create function private.guard_username_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% rows never change', tg_table_name using errcode = 'restrict_violation';
end;
$$;

create trigger guard_username_claims before update or delete on public.username_claims
  for each row execute function private.guard_username_records();
create trigger guard_username_claims_truncate before truncate on public.username_claims
  for each statement execute function private.guard_username_records();
create trigger guard_username_changes before update or delete on public.username_changes
  for each row execute function private.guard_username_records();
create trigger guard_username_changes_truncate before truncate on public.username_changes
  for each statement execute function private.guard_username_records();

create function private.keep_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.username is not null and new.username is null then
    raise exception 'A chosen username is never removed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger keep_username before update of username on public.profiles
  for each row execute function private.keep_username();

-- What a typed name is: invalid, reserved, taken, the caller's own (in use or held before),
-- or available. Lowercased first.
create function private.username_status(p_user uuid, p_name text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  owner uuid;
begin
  if p_name is null or not private.username_form(p_name) then
    return 'invalid';
  end if;
  select c.user_id into owner from public.username_claims c where c.username = p_name;
  if owner = p_user then
    return 'yours';
  end if;
  if owner is not null then
    return 'taken';
  end if;
  if private.username_reserved(p_name) then
    return 'reserved';
  end if;
  return 'available';
end;
$$;

-- The user's side -------------------------------------------------------------------------

-- Answers while the name is typed. The final word is set_my_username's.
create function public.check_username(p_username text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return private.username_status(me, pg_catalog.lower(pg_catalog.btrim(p_username)));
end;
$$;

-- Chooses or changes the caller's name; returns the name now in use. The same request id
-- returns the same answer.
create function public.set_my_username(p_username text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  wanted text := pg_catalog.lower(pg_catalog.btrim(p_username));
  current_name text;
  changed_at timestamptz;
  status text;
  done text;
begin
  if p_request_id is null then
    raise exception 'A request id is needed' using errcode = '22023';
  end if;
  select p.username, p.username_changed_at into current_name, changed_at
  from public.profiles p where p.id = me for update;

  select c.new_username into done from public.username_changes c
  where c.request_id = p_request_id and c.user_id = me;
  if found then
    return done;
  end if;
  if exists (select 1 from public.username_changes c where c.request_id = p_request_id) then
    raise exception 'This request id was used by another account' using errcode = '22023';
  end if;

  status := private.username_status(me, wanted);
  if status = 'invalid' then
    raise exception 'A username has 3 to 20 lowercase letters, digits, _ or .'
      using errcode = '22023', hint = 'invalid';
  elsif status in ('taken', 'reserved') then
    raise exception 'This username cannot be used' using errcode = 'PT409', hint = status;
  end if;
  if wanted = current_name then
    return current_name;
  end if;

  if current_name is not null then
    if exists (select private.missing_settings('username_change')) then
      raise exception 'Changing the username is not open yet' using errcode = 'PT409', hint = 'closed';
    end if;
    if changed_at is not null
      and pg_catalog.now() < changed_at + private.setting_duration('profile.username_change_period')
    then
      raise exception 'The username was changed recently'
        using errcode = 'PT429', hint = 'too_soon',
          detail = (changed_at + private.setting_duration('profile.username_change_period'))::text;
    end if;
  end if;

  -- Two accounts asking for the same new name at once: the first one holds it.
  insert into public.username_claims (username, user_id) values (wanted, me)
  on conflict (username) do nothing;
  if not exists (select 1 from public.username_claims c where c.username = wanted and c.user_id = me) then
    raise exception 'This username cannot be used' using errcode = 'PT409', hint = 'taken';
  end if;

  update public.profiles p
  set username = wanted,
      username_changed_at = case
        when current_name is null then null
        -- The first change after choosing is free: the period starts from it.
        else pg_catalog.now()
      end
  where p.id = me;
  insert into public.username_changes (user_id, request_id, old_username, new_username)
  values (me, p_request_id, current_name, wanted);
  return wanted;
end;
$$;

-- The caller's name, when it may change next (null: now) and picture.
create function public.get_my_profile()
returns table (
  username text,
  username_changed_at timestamptz,
  next_change_at timestamptz,
  avatar_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  period interval;
begin
  if not exists (select private.missing_settings('username_change')) then
    period := private.setting_duration('profile.username_change_period');
  end if;
  return query
    select p.username, p.username_changed_at,
      case when p.username_changed_at is not null then p.username_changed_at + period end,
      p.avatar_path
    from public.profiles p where p.id = me;
end;
$$;

-- Pictures ------------------------------------------------------------------------------

-- Public: others will see the picture. The user writes and removes only in their own folder,
-- and at most 20 files a day.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/webp', 'image/jpeg']);

create function public.avatar_can_upload(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or p_name is null
    or p_name !~ ('^' || me::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$')
  then
    return false;
  end if;
  return (
    select count(*) from storage.objects o
    where o.bucket_id = 'avatars'
      and pg_catalog.split_part(o.name, '/', 1) = me::text
      and o.created_at > pg_catalog.now() - interval '1 day'
  ) < 20;
end;
$$;

-- The user removes their old pictures, never the one in use.
create function public.avatar_can_remove(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and pg_catalog.split_part(p_name, '/', 1) = auth.uid()::text
    and not exists (select 1 from public.profiles p where p.avatar_path = p_name);
$$;

create policy avatars_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.avatar_can_upload(name));
-- Removing goes through the storage API, which reads the row it removes.
create policy avatars_read_own on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and pg_catalog.split_part(name, '/', 1) = auth.uid()::text);
create policy avatars_remove on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.avatar_can_remove(name));

-- Puts an uploaded picture on the profile, or takes it off (null).
create function public.set_my_avatar(p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_path is not null and (
    p_path !~ ('^' || me::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$')
    or not exists (
      select 1 from storage.objects o where o.bucket_id = 'avatars' and o.name = p_path
    )
  ) then
    raise exception 'The picture was not found' using errcode = '22023', hint = 'picture';
  end if;
  update public.profiles p set avatar_path = p_path where p.id = me;
end;
$$;

-- Privileges ----------------------------------------------------------------------------

revoke all on function private.username_form(text) from public, anon, authenticated, service_role;
revoke all on function private.username_reserved(text) from public, anon, authenticated, service_role;
revoke all on function private.guard_username_records() from public, anon, authenticated, service_role;
revoke all on function private.keep_username() from public, anon, authenticated, service_role;
revoke all on function private.username_status(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.check_username(text) from public, anon, authenticated, service_role;
revoke all on function public.set_my_username(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_profile() from public, anon, authenticated, service_role;
revoke all on function public.avatar_can_upload(text) from public, anon, authenticated, service_role;
revoke all on function public.avatar_can_remove(text) from public, anon, authenticated, service_role;
revoke all on function public.set_my_avatar(text) from public, anon, authenticated, service_role;

grant execute on function public.check_username(text) to authenticated;
grant execute on function public.set_my_username(text, uuid) to authenticated;
grant execute on function public.get_my_profile() to authenticated;
grant execute on function public.avatar_can_upload(text) to authenticated;
grant execute on function public.avatar_can_remove(text) to authenticated;
grant execute on function public.set_my_avatar(text) to authenticated;
