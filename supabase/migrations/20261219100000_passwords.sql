-- Passwords and sign-in methods (task 1.9e). Supabase Auth keeps the password itself; this
-- migration adds what Auth does not do:
--   - which accounts still have to choose a password (email accounts made before passwords),
--     for the gate in the app, and which sign-in methods an account has;
--   - the wrong-password limit: after too many wrong passwords for one email address within
--     the window, the app asks for the email code instead. The hard limits against guessing
--     are Turnstile and Supabase Auth's own rate limits, which no client can skip; this
--     count is what the app's own screens follow;
--   - the current password and the emailed code checked before a change, counting toward
--     the same limit;
--   - unlinking Google while another way in remains;
--   - a locked security notice for every change to how the account signs in: a password set
--     or changed, Google linked or unlinked, the authenticator app turned on or off. They are
--     written by triggers on Supabase Auth's own tables, so no client can leave them out.
--
-- Owner's decisions (2026-12-05): a password of at least 12 characters, required to create
-- an account by email; after 5 wrong passwords in 15 minutes the email code is required.

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('auth.password_attempts', 'auth', 'integer', 'count', 3, 20, false, false,
    'Wrong passwords allowed for one email address within the window. After that, signing in needs the email code.'),
  ('auth.password_window', 'auth', 'duration', null, null, null, false, false,
    'How long wrong passwords are counted.');

insert into public.feature_requirements (feature, setting_key) values
  ('password_sign_in', 'auth.password_attempts'),
  ('password_sign_in', 'auth.password_window');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('auth.password_attempts', '"5"', pg_catalog.now(),
    'Approved by the owner with the task 1.9e plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000035'),
  ('auth.password_window', '"PT15M"', pg_catalog.now(),
    'Approved by the owner with the task 1.9e plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000036');

-- Notices --------------------------------------------------------------------------------------

-- The catalog changes only here, in a migration.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('security.password_set', 'security', true, true),
  ('security.password_changed', 'security', true, true),
  ('security.google_linked', 'security', true, true),
  ('security.google_unlinked', 'security', true, true),
  ('security.two_factor_on', 'security', true, true),
  ('security.two_factor_off', 'security', true, true);
alter table public.notification_events enable trigger guard;

create function private.notify_security(p_user uuid, p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_outbox (user_id, event, dedupe_key)
  values (p_user, p_event, p_event || ':' || p_user || ':' || pg_catalog.gen_random_uuid());
end;
$$;

-- A password set for the first time, or changed (also by a reset). An account that has not
-- confirmed its email yet is not told: it is still being created.
create function private.notify_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.encrypted_password, '') <> ''
    and new.encrypted_password is distinct from old.encrypted_password
    and new.email_confirmed_at is not null
  then
    perform private.notify_security(
      new.id,
      case when coalesce(old.encrypted_password, '') = '' then 'security.password_set'
        else 'security.password_changed' end
    );
  end if;
  return null;
end;
$$;

create trigger notify_password after update of encrypted_password on auth.users
  for each row execute function private.notify_password();

-- Google linked to an account that already had another way in (not a new Google account),
-- or unlinked from an account that still exists.
create function private.notify_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.provider = 'google' and exists (
      select 1 from auth.identities i where i.user_id = new.user_id and i.id <> new.id
    ) then
      perform private.notify_security(new.user_id, 'security.google_linked');
    end if;
  elsif old.provider = 'google' and exists (select 1 from auth.users u where u.id = old.user_id) then
    perform private.notify_security(old.user_id, 'security.google_unlinked');
  end if;
  return null;
end;
$$;

create trigger notify_identity after insert or delete on auth.identities
  for each row execute function private.notify_identity();

-- The authenticator app turned on (its first code checked) or removed.
create function private.notify_two_factor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.factor_type = 'totp' and new.status = 'verified' and old.status <> 'verified' then
      perform private.notify_security(new.user_id, 'security.two_factor_on');
    end if;
  elsif old.factor_type = 'totp' and old.status = 'verified'
    and exists (select 1 from auth.users u where u.id = old.user_id)
  then
    perform private.notify_security(old.user_id, 'security.two_factor_off');
  end if;
  return null;
end;
$$;

create trigger notify_two_factor after update of status or delete on auth.mfa_factors
  for each row execute function private.notify_two_factor();

-- The account's sign-in methods ------------------------------------------------------------

-- Whether the caller has a password, an email sign-in, and Google (with Google's address).
create function public.get_my_sign_in_methods()
returns table (has_password boolean, has_email boolean, google_email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select
    coalesce(u.encrypted_password, '') <> '',
    exists (select 1 from auth.identities i where i.user_id = me and i.provider = 'email'),
    (select coalesce(i.identity_data ->> 'email', i.email) from auth.identities i
      where i.user_id = me and i.provider = 'google' limit 1)
  from auth.users u
  where u.id = me;
end;
$$;

-- What the account still has to set up before the app opens: a password for an email
-- account made before passwords, then a username (task 1.9c). Google accounts may add a
-- password later; they are only reminded.
create function public.get_my_account_setup()
returns table (username text, needs_password boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select
    p.username,
    coalesce(u.encrypted_password, '') = ''
      and exists (select 1 from auth.identities i where i.user_id = me and i.provider = 'email')
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = me;
end;
$$;

-- Unlinks Google from the caller's account while another way in remains: the email sign-in
-- or a password. Supabase Auth's own unlinking needs its manual linking (beta), which stays
-- off; the trigger above sends the notice.
create function public.unlink_my_google()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from auth.identities i where i.user_id = me and i.provider = 'google') then
    raise exception 'Google is not linked to this account' using errcode = 'PT404', hint = 'not_linked';
  end if;
  if not exists (select 1 from auth.identities i where i.user_id = me and i.provider = 'email')
    and not exists (select 1 from auth.users u where u.id = me and coalesce(u.encrypted_password, '') <> '')
  then
    raise exception 'Set a password first: Google is the only way into this account'
      using errcode = 'PT409', hint = 'last_method';
  end if;
  delete from auth.identities i where i.user_id = me and i.provider = 'google';
end;
$$;

-- Wrong passwords ------------------------------------------------------------------------------

-- One row per wrong password, kept only by address hash: the list never holds an address.
create table public.password_failures (
  id bigint generated always as identity primary key,
  email_hash bytea not null check (pg_catalog.octet_length(email_hash) = 32),
  failed_at timestamptz not null default pg_catalog.now()
);
alter table public.password_failures enable row level security;
create index password_failures_recent on public.password_failures (email_hash, failed_at);

create function private.email_hash(p_email text)
returns bytea
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_email is null or pg_catalog.length(pg_catalog.btrim(p_email)) not between 3 and 320 then
    raise exception 'An email address is needed' using errcode = 'invalid_parameter_value', hint = 'email';
  end if;
  return pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.lower(pg_catalog.btrim(p_email)), 'UTF8'));
end;
$$;

-- How many wrong passwords this address may still have within the window.
create function private.password_tries_left(p_hash bytea)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  recent integer;
begin
  perform private.require_feature('password_sign_in');
  select pg_catalog.count(*)::integer into recent
  from public.password_failures f
  where f.email_hash = p_hash
    and f.failed_at > pg_catalog.now() - private.setting_duration('auth.password_window');
  return greatest(0, private.setting_numeric('auth.password_attempts')::integer - recent);
end;
$$;

-- Whether the password may still be tried for this address, or the email code is needed.
-- The same answer for every address, known or not.
create function public.password_sign_in_open(p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return private.password_tries_left(private.email_hash(p_email)) > 0;
end;
$$;

-- Counts a wrong password for this address and says whether another try is allowed. Rows
-- stop at the limit, so calling it again and again adds nothing.
create function public.note_password_failure(p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash bytea := private.email_hash(p_email);
  tries_left integer := private.password_tries_left(hash);
begin
  if tries_left > 0 then
    insert into public.password_failures (email_hash) values (hash);
  end if;
  return tries_left > 1;
end;
$$;

-- Checks the caller's current password before a change. A wrong one counts toward the same
-- limit as at sign-in; once it is reached, no more checks until the window passes.
create function public.check_my_password(p_password text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  account auth.users;
  hash bytea;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into account from auth.users u where u.id = me;
  if coalesce(account.encrypted_password, '') = '' then
    raise exception 'The account has no password yet' using errcode = 'invalid_parameter_value', hint = 'no_password';
  end if;
  hash := private.email_hash(account.email);
  if private.password_tries_left(hash) = 0 then
    raise exception 'Too many wrong passwords. Try again later.' using errcode = 'PT429', hint = 'too_many_passwords';
  end if;
  if p_password is not null
    and extensions.crypt(p_password, account.encrypted_password) = account.encrypted_password
  then
    return true;
  end if;
  insert into public.password_failures (email_hash) values (hash);
  return false;
end;
$$;

-- Checks the code Supabase Auth emailed for a password change (reauthenticate). Supabase
-- Auth itself asks for it only when the session is older than 24 hours; the app asks for
-- it every time, so it checks the code here first, the way Supabase Auth stores it (a
-- SHA-224 of the address and the code), within the 10 minutes a code is valid
-- (otp_expiry). A wrong code counts toward the same limit as a wrong password.
create function public.check_my_security_code(p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  account auth.users;
  hash bytea;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into account from auth.users u where u.id = me;
  hash := private.email_hash(account.email);
  if private.password_tries_left(hash) = 0 then
    raise exception 'Too many wrong tries. Try again later.' using errcode = 'PT429', hint = 'too_many_passwords';
  end if;
  if p_code ~ '^[0-9]{6}$'
    and coalesce(account.reauthentication_token, '') <> ''
    and account.reauthentication_sent_at > pg_catalog.now() - interval '10 minutes'
    and pg_catalog.encode(
      pg_catalog.sha224(pg_catalog.convert_to(account.email || p_code, 'UTF8')), 'hex'
    ) = account.reauthentication_token
  then
    return true;
  end if;
  insert into public.password_failures (email_hash) values (hash);
  return false;
end;
$$;

-- Clears counts older than the window. Run every hour.
create function private.clear_old_password_failures()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.password_failures f
  where f.failed_at < pg_catalog.now() - private.setting_duration('auth.password_window');
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- Grants ---------------------------------------------------------------------------------------

revoke all on table public.password_failures from public, anon, authenticated, service_role;
revoke all on function private.notify_security(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.notify_password() from public, anon, authenticated, service_role;
revoke all on function private.notify_identity() from public, anon, authenticated, service_role;
revoke all on function private.notify_two_factor() from public, anon, authenticated, service_role;
revoke all on function private.email_hash(text) from public, anon, authenticated, service_role;
revoke all on function private.password_tries_left(bytea) from public, anon, authenticated, service_role;
revoke all on function private.clear_old_password_failures() from public, anon, authenticated, service_role;
revoke all on function public.get_my_sign_in_methods() from public, anon, authenticated, service_role;
revoke all on function public.get_my_account_setup() from public, anon, authenticated, service_role;
revoke all on function public.password_sign_in_open(text) from public, anon, authenticated, service_role;
revoke all on function public.note_password_failure(text) from public, anon, authenticated, service_role;
revoke all on function public.check_my_password(text) from public, anon, authenticated, service_role;
revoke all on function public.unlink_my_google() from public, anon, authenticated, service_role;
revoke all on function public.check_my_security_code(text) from public, anon, authenticated, service_role;
grant execute on function public.get_my_sign_in_methods() to authenticated;
grant execute on function public.get_my_account_setup() to authenticated;
grant execute on function public.password_sign_in_open(text) to anon, authenticated;
grant execute on function public.note_password_failure(text) to anon, authenticated;
grant execute on function public.check_my_password(text) to authenticated;
grant execute on function public.unlink_my_google() to authenticated;
grant execute on function public.check_my_security_code(text) to authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('password-failures', '17 * * * *', 'select private.clear_old_password_failures()');
  end if;
end;
$$;
