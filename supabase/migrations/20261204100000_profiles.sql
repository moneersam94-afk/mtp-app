-- One profile per account, with the account's own referral code and the referrer bound at
-- sign-up (task 1.1).
--
-- The referrer is decided once, right after the first sign-in, and never changes after
-- that: "bound" with a referrer, or settled without one. The profile is created by the
-- database itself when Supabase Auth creates the account, so no account can exist without
-- one.

create table public.profiles (
  -- No cascade: an account with a profile cannot be deleted by accident. Closed accounts
  -- are anonymized, never deleted, so the referral tree stays whole.
  id uuid primary key references auth.users (id),
  -- Eight characters from an alphabet without look-alikes (no 0, 1, I, L or O).
  referral_code text not null unique
    check (referral_code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$'),
  referrer_id uuid references public.profiles (id),
  -- When the referrer question was settled, with or without a referrer. Null only during
  -- the sign-up itself.
  referral_settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  check (referrer_id is distinct from id),
  check (referrer_id is null or referral_settled_at is not null)
);

alter table public.profiles enable row level security;

create index profiles_referrer_id on public.profiles (referrer_id);

-- How long after the account is created the referrer can still be settled. The app settles
-- it right after the first sign-in; this only covers a first session that broke off before.
-- A constant on purpose: a setting could reopen old accounts to a new referrer.
create function private.referral_binding_window()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '1 hour';
$$;

-- Eight random characters. Each comes from one random byte; bytes from 248 up are skipped,
-- so every character of the 31 is equally likely. The bytes come from gen_random_uuid(),
-- skipping the two bytes that carry its version and variant bits.
create function private.new_referral_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  code text := '';
  random_bytes bytea;
  byte_index integer;
  random_value integer;
begin
  while pg_catalog.length(code) < 8 loop
    random_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    foreach byte_index in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15] loop
      random_value := pg_catalog.get_byte(random_bytes, byte_index);
      if random_value < 248 and pg_catalog.length(code) < 8 then
        code := code || pg_catalog.substr(alphabet, random_value % 31 + 1, 1);
      end if;
    end loop;
  end loop;
  return code;
end;
$$;

-- Runs when Supabase Auth creates an account. A code that is already taken is drawn again.
create function private.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempts integer := 0;
begin
  loop
    begin
      insert into public.profiles (id, referral_code)
      values (new.id, private.new_referral_code());
      return null;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 5 then
        raise;
      end if;
    end;
  end loop;
end;
$$;

create trigger create_profile after insert on auth.users
  for each row execute function private.create_profile();

-- The code, the owner and the creation time never change. The referrer is written once,
-- when the question is settled. Profiles are never deleted.
create function private.protect_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Profiles are never deleted; closed accounts are anonymized'
      using errcode = 'restrict_violation';
  end if;
  if new.id <> old.id
    or new.referral_code <> old.referral_code
    or new.created_at <> old.created_at
  then
    raise exception 'A profile''s account, code and creation time never change'
      using errcode = 'restrict_violation';
  end if;
  if old.referral_settled_at is not null and (
    new.referrer_id is distinct from old.referrer_id
    or new.referral_settled_at is distinct from old.referral_settled_at
  ) then
    raise exception 'The referrer is settled once, at sign-up'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger protect_profile before update or delete on public.profiles
  for each row execute function private.protect_profile();

create trigger protect_profile_truncate before truncate on public.profiles
  for each statement execute function private.protect_profile();

-- Accounts that existed before this migration get a profile, settled without a referrer.
insert into public.profiles (id, referral_code, referral_settled_at)
select id, private.new_referral_code(), pg_catalog.now() from auth.users;

-- Settles the caller's referrer. The app calls it right after every sign-in; only the
-- first call within the window decides. Returns what happened:
--   bound            the referrer is now bound
--   none             no code was given, so there is no referrer
--   invalid          no account has this code, or binding it would form a loop
--   self             the code is the caller's own
--   too_late         the window has passed, so there is no referrer
--   already_settled  decided earlier; nothing changed
create function public.settle_referral(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  referrer public.profiles;
  code text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  outcome text;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  -- Two calls at the same time must not both decide.
  select * into me from public.profiles where id = auth.uid() for update;
  if not found then
    raise exception 'This account has no profile' using errcode = 'no_data_found';
  end if;
  if me.referral_settled_at is not null then
    return 'already_settled';
  end if;

  if pg_catalog.now() - me.created_at > private.referral_binding_window() then
    outcome := 'too_late';
  elsif code = '' then
    outcome := 'none';
  else
    select * into referrer from public.profiles where referral_code = code;
    if not found then
      outcome := 'invalid';
    elsif referrer.id = me.id then
      outcome := 'self';
    elsif exists (
      -- The caller must not already be above the referrer in the tree.
      with recursive above (id) as (
        select referrer.referrer_id
        union
        select p.referrer_id from public.profiles p join above a on p.id = a.id
        where p.referrer_id is not null
      )
      select 1 from above where id = me.id
    ) then
      outcome := 'invalid';
    else
      outcome := 'bound';
    end if;
  end if;

  update public.profiles
  set referrer_id = case when outcome = 'bound' then referrer.id end,
    referral_settled_at = pg_catalog.now()
  where id = me.id;
  return outcome;
end;
$$;

revoke all on function private.referral_binding_window() from public, anon, authenticated, service_role;
revoke all on function private.new_referral_code() from public, anon, authenticated, service_role;
revoke all on function private.create_profile() from public, anon, authenticated, service_role;
revoke all on function private.protect_profile() from public, anon, authenticated, service_role;
revoke all on function public.settle_referral(text) from public, anon, authenticated, service_role;
grant execute on function public.settle_referral(text) to authenticated;
