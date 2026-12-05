-- Shared devices (task 1.9d): which accounts use the same browser, and from where. In-house
-- signals only, recorded when someone signs in and at most once a day after that:
--   - a random device id the app keeps in an httpOnly cookie for 2 years (kept here hashed);
--   - a light fingerprint of the browser, computed in the app (screen, time zone, language…);
--   - the IP address and its country, as the app's host saw them.
--
-- The signals raise flags for the admin to look at, never more: a flag blocks nothing on its
-- own. Families and offices share devices and networks; a person can change browser. The
-- admin marks a flag reviewed, with a reason, and that is recorded.
--
-- A full IP address is kept 12 months (setting devices.ip_retention; the final period comes
-- from the owner's lawyer). After that only the fact that the account was seen remains.

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('devices.shared_device_accounts', 'devices', 'integer', 'count', 2, 100, false, false,
    'A device used by this many accounts or more raises a flag.'),
  ('devices.account_devices', 'devices', 'integer', 'count', 1, 100, false, false,
    'An account seen on more devices than this within devices.window raises a flag.'),
  ('devices.network_accounts', 'devices', 'integer', 'count', 2, 1000, false, false,
    'This many accounts or more on one IP address within devices.window raise a (weak) flag.'),
  ('devices.window', 'devices', 'duration', null, null, null, false, false,
    'The period the device and network counts look back over.'),
  ('devices.ip_retention', 'devices', 'duration', null, null, null, false, false,
    'How long a full IP address is kept before it is cleared.');

insert into public.feature_requirements (feature, setting_key) values
  ('device_signals', 'devices.shared_device_accounts'),
  ('device_signals', 'devices.account_devices'),
  ('device_signals', 'devices.network_accounts'),
  ('device_signals', 'devices.window'),
  ('device_signals', 'devices.ip_retention');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('devices.shared_device_accounts', '"2"', pg_catalog.now(),
    'Approved by the owner with the task 1.9d plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000028'),
  ('devices.account_devices', '"5"', pg_catalog.now(),
    'Approved by the owner with the task 1.9d plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000029'),
  ('devices.network_accounts', '"5"', pg_catalog.now(),
    'Approved by the owner (2026-12-05): 5 accounts on one IP in 30 days', '3a0e5f0c-0000-4000-8000-000000000030'),
  ('devices.window', '"P30D"', pg_catalog.now(),
    'Approved by the owner with the task 1.9d plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000031'),
  ('devices.ip_retention', '"P12M"', pg_catalog.now(),
    'Approved by the owner with the task 1.9d plan (2026-12-05); final value from the lawyer',
    '3a0e5f0c-0000-4000-8000-000000000032');

-- Tables -----------------------------------------------------------------------------------

-- A browser, known by the hash of the id in its cookie: the id itself is never stored, so
-- reading this table does not let anyone pose as that browser.
create table public.devices (
  id bigint generated always as identity primary key,
  device_hash bytea not null unique check (octet_length(device_hash) = 32),
  first_seen_at timestamptz not null default pg_catalog.now()
);
alter table public.devices enable row level security;

-- An account seen on a device, once per UTC day.
create table public.device_sightings (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  device_id bigint not null references public.devices (id),
  fingerprint_hash bytea check (octet_length(fingerprint_hash) = 32),
  ip inet,
  country text check (country ~ '^[A-Z]{2}$'),
  seen_on date not null,
  seen_at timestamptz not null default pg_catalog.now(),
  ip_cleared_at timestamptz,
  unique (user_id, device_id, seen_on),
  check (ip_cleared_at is null or ip is null)
);
alter table public.device_sightings enable row level security;
create index device_sightings_device on public.device_sightings (device_id, user_id);
create index device_sightings_user on public.device_sightings (user_id, seen_at);
create index device_sightings_ip on public.device_sightings (ip, seen_at) where ip is not null;

-- The admin's review of a flag: what was looked at, by whom, and the conclusion.
create table public.device_flag_reviews (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null
    check (kind in ('shared_device', 'many_devices', 'referral_same_device', 'shared_network')),
  -- The device id or the IP address the flag is about; empty for many_devices.
  subject text not null check (char_length(subject) <= 100),
  request_id uuid not null unique,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  reviewed_by uuid not null references public.profiles (id),
  reviewed_at timestamptz not null default pg_catalog.now()
);
alter table public.device_flag_reviews enable row level security;
create index device_flag_reviews_user on public.device_flag_reviews (user_id, reviewed_at);

-- Kept as recorded: a sighting changes once, when its IP address is cleared after the
-- retention period; reviews and devices never change. Nothing is deleted.
create function private.guard_device_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'device_sightings' then
    if old.ip is not null and new.ip is null and old.ip_cleared_at is null
      and new.ip_cleared_at is not null
      and (new.id, new.user_id, new.device_id, new.fingerprint_hash, new.country, new.seen_on,
           new.seen_at)
        is not distinct from
          (old.id, old.user_id, old.device_id, old.fingerprint_hash, old.country, old.seen_on,
           old.seen_at)
    then
      return new;
    end if;
  end if;
  raise exception 'Device records are kept as recorded' using errcode = 'restrict_violation';
end;
$$;

create trigger guard before update or delete on public.devices
  for each row execute function private.guard_device_records();
create trigger guard_truncate before truncate on public.devices
  for each statement execute function private.guard_device_records();
create trigger guard before update or delete on public.device_sightings
  for each row execute function private.guard_device_records();
create trigger guard_truncate before truncate on public.device_sightings
  for each statement execute function private.guard_device_records();
create trigger guard before update or delete on public.device_flag_reviews
  for each row execute function private.guard_device_records();
create trigger guard_truncate before truncate on public.device_flag_reviews
  for each statement execute function private.guard_device_records();

-- Recording ----------------------------------------------------------------------------------

-- The device id and the fingerprint arrive as the app made them: a UUID and 64 hex digits.
-- Anything else is refused rather than stored.
create function private.record_device_sighting(
  p_user uuid,
  p_device text,
  p_fingerprint text,
  p_ip inet,
  p_country text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  device bigint;
  hash bytea;
  sighting bigint;
begin
  if p_user is null or coalesce(p_device, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'A user and a device id are required' using errcode = 'invalid_parameter_value',
      hint = 'device';
  end if;
  if p_fingerprint is not null and p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'A fingerprint is 64 hex digits' using errcode = 'invalid_parameter_value',
      hint = 'fingerprint';
  end if;
  if p_country is not null and p_country !~ '^[A-Z]{2}$' then
    raise exception 'A country is two capital letters' using errcode = 'invalid_parameter_value',
      hint = 'country';
  end if;

  hash := pg_catalog.sha256(pg_catalog.convert_to(p_device, 'UTF8'));
  insert into public.devices (device_hash) values (hash)
    on conflict (device_hash) do nothing
    returning id into device;
  if device is null then
    select d.id into device from public.devices d where d.device_hash = hash;
  end if;

  -- The first sighting of the UTC day is the one kept.
  insert into public.device_sightings (user_id, device_id, fingerprint_hash, ip, country, seen_on)
  values (p_user, device,
    case when p_fingerprint is null then null else pg_catalog.decode(p_fingerprint, 'hex') end,
    p_ip, p_country, (pg_catalog.now() at time zone 'utc')::date)
  on conflict (user_id, device_id, seen_on) do nothing
  returning id into sighting;
  return sighting;
end;
$$;

-- Signed by the app's server ----------------------------------------------------------------------
--
-- The app's server signs what it saw (the device id and fingerprint from the cookies, the IP
-- address and country from its host) with a key only it and this database know. A signed-in
-- user then hands the signature over with their own session: they can record for no one
-- else, and cannot make up an address or a country. The key is in Vault, stored by the
-- owner in each project (docs/DEVICE_SIGNALS_SETUP.md):
--   device_signing_key   the same 64 hex digits as the app's DEVICE_SIGNING_SECRET
-- Until it exists, recording is refused with hint "not_configured", and nothing else changes.

-- HMAC-SHA256 (RFC 2104) on PostgreSQL's own sha256, so no extension is needed.
create function private.hmac_sha256(p_key bytea, p_message bytea)
returns bytea
language plpgsql
immutable
set search_path = ''
as $$
declare
  k bytea := p_key;
  inner_pad bytea;
  outer_pad bytea;
begin
  if pg_catalog.length(k) > 64 then
    k := pg_catalog.sha256(k);
  end if;
  k := k || pg_catalog.decode(pg_catalog.repeat('00', 64 - pg_catalog.length(k)), 'hex');
  inner_pad := k;
  outer_pad := k;
  for i in 0..63 loop
    inner_pad := pg_catalog.set_byte(inner_pad, i, pg_catalog.get_byte(k, i) # 54);
    outer_pad := pg_catalog.set_byte(outer_pad, i, pg_catalog.get_byte(k, i) # 92);
  end loop;
  return pg_catalog.sha256(outer_pad || pg_catalog.sha256(inner_pad || p_message));
end;
$$;

-- The signing key from Vault, or null where there is none (or it is not 64 hex digits).
create function private.device_signing_key()
returns bytea
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  key text;
begin
  -- Dynamic, so this function exists even where Vault does not.
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into key using 'device_signing_key';
  exception when undefined_table or invalid_schema_name then
    return null;
  end;
  if key is null or key !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  return pg_catalog.convert_to(key, 'UTF8');
end;
$$;

-- What the app signs, in this order, joined by "|"; a missing value is empty.
--   v1 | user id | device id | fingerprint | IP address | country | issued at (Unix seconds)
-- A signature is good for 5 minutes either side of the database's clock.
create function public.record_device_signal(
  p_device text,
  p_fingerprint text,
  p_ip text,
  p_country text,
  p_issued_at bigint,
  p_signature text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  key bytea;
  expected text;
  address inet;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  key := private.device_signing_key();
  if key is null then
    raise exception 'Device signals are not set up' using errcode = 'object_not_in_prerequisite_state',
      hint = 'not_configured';
  end if;
  if p_issued_at is null
    or pg_catalog.abs(extract(epoch from pg_catalog.now()) - p_issued_at) > 300 then
    raise exception 'The signature is too old or from the future' using errcode = 'invalid_parameter_value',
      hint = 'stale';
  end if;
  expected := pg_catalog.encode(private.hmac_sha256(key, pg_catalog.convert_to(pg_catalog.concat_ws('|',
    'v1', me::text, coalesce(p_device, ''), coalesce(p_fingerprint, ''), coalesce(p_ip, ''),
    coalesce(p_country, ''), p_issued_at::text), 'UTF8')), 'hex');
  if p_signature is distinct from expected then
    raise exception 'The signature does not match' using errcode = 'insufficient_privilege',
      hint = 'signature';
  end if;
  if nullif(p_ip, '') is not null then
    begin
      address := p_ip::inet;
    exception when invalid_text_representation then
      raise exception 'Not an IP address' using errcode = 'invalid_parameter_value', hint = 'ip';
    end;
  end if;
  -- An empty value is a missing one: the signed text cannot tell them apart.
  return private.record_device_sighting(me, p_device, nullif(p_fingerprint, ''), address, nullif(p_country, ''));
end;
$$;

-- Clears full IP addresses older than the retention period. Run every day.
create function private.clear_old_addresses()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleared integer;
begin
  update public.device_sightings s
    set ip = null, ip_cleared_at = pg_catalog.now()
  where s.ip is not null
    and s.seen_at < pg_catalog.now() - private.setting_duration('devices.ip_retention');
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

-- Flags -------------------------------------------------------------------------------------

-- Everything about one account's devices and the flags they raise, for the subscriber
-- profile. Each flag names what it is about, the other accounts, and its latest review.
create function private.device_report(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := pg_catalog.now() - private.setting_duration('devices.window');
  shared_limit integer := private.setting_numeric('devices.shared_device_accounts')::integer;
  devices_limit integer := private.setting_numeric('devices.account_devices')::integer;
  network_limit integer := private.setting_numeric('devices.network_accounts')::integer;
  devices jsonb;
  networks jsonb;
  flags jsonb := '[]'::jsonb;
  recent_devices integer;
  referrer uuid;
begin
  -- Each device this account used, newest first, with every account seen on it.
  select coalesce(pg_catalog.jsonb_agg(x order by x.last_seen_at desc), '[]'::jsonb) into devices
  from (
    select d.id, d.first_seen_at,
      max(mine.seen_at) as last_seen_at,
      (array_agg(mine.country order by mine.seen_at desc))[1] as country,
      (array_agg(host(mine.ip) order by mine.seen_at desc) filter (where mine.ip is not null))[1] as ip,
      (array_agg(pg_catalog.encode(mine.fingerprint_hash, 'hex') order by mine.seen_at desc)
        filter (where mine.fingerprint_hash is not null))[1] as fingerprint,
      (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', o.user_id, 'username', p.username, 'email', u.email, 'last_seen_at', o.last_seen)
          order by o.last_seen desc), '[]'::jsonb)
       from (select s.user_id, max(s.seen_at) as last_seen from public.device_sightings s
             where s.device_id = d.id and s.user_id <> p_user group by s.user_id) o
       join public.profiles p on p.id = o.user_id
       join auth.users u on u.id = o.user_id) as others
    from public.device_sightings mine
    join public.devices d on d.id = mine.device_id
    where mine.user_id = p_user
    group by d.id, d.first_seen_at
    limit 100
  ) x;

  -- The IP addresses this account used within the window, with the accounts seen on each.
  select coalesce(pg_catalog.jsonb_agg(x order by x.accounts desc, x.ip), '[]'::jsonb) into networks
  from (
    select host(mine.ip) as ip,
      (select count(distinct s.user_id) from public.device_sightings s
       where s.ip = mine.ip and s.seen_at >= since) as accounts
    from public.device_sightings mine
    where mine.user_id = p_user and mine.ip is not null and mine.seen_at >= since
    group by mine.ip
    limit 100
  ) x;

  -- A device shared with enough other accounts.
  select flags || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'shared_device', 'subject', (x ->> 'id'), 'accounts', x -> 'others')), '[]'::jsonb)
  into flags
  from pg_catalog.jsonb_array_elements(devices) x
  where pg_catalog.jsonb_array_length(x -> 'others') + 1 >= shared_limit;

  -- Too many devices in the window.
  select count(distinct s.device_id) into recent_devices
  from public.device_sightings s where s.user_id = p_user and s.seen_at >= since;
  if recent_devices > devices_limit then
    flags := flags || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'many_devices', 'subject', '', 'count', recent_devices, 'accounts', '[]'::jsonb));
  end if;

  -- The referrer, or a referee, on one of this account's devices.
  select p.referrer_id into referrer from public.profiles p where p.id = p_user;
  select flags || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'referral_same_device', 'subject', y.device_id::text,
      'accounts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', y.user_id, 'username', p.username, 'email', u.email)))), '[]'::jsonb)
  into flags
  from (
    select distinct s.device_id, s.user_id
    from public.device_sightings mine
    join public.device_sightings s on s.device_id = mine.device_id and s.user_id <> p_user
    where mine.user_id = p_user
      and (s.user_id = referrer
        or exists (select 1 from public.profiles r
                   where r.id = s.user_id and r.referrer_id = p_user))
  ) y
  join public.profiles p on p.id = y.user_id
  join auth.users u on u.id = y.user_id;

  -- Many accounts on one IP address: a weak signal (a shared office or a mobile network).
  select flags || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'shared_network', 'subject', n ->> 'ip', 'count', (n ->> 'accounts')::integer,
      'accounts', '[]'::jsonb)), '[]'::jsonb)
  into flags
  from pg_catalog.jsonb_array_elements(networks) n
  where (n ->> 'accounts')::integer >= network_limit;

  -- Each flag with its latest review, if any.
  select coalesce(pg_catalog.jsonb_agg(f || pg_catalog.jsonb_build_object('review', (
      select pg_catalog.jsonb_build_object('reason', r.reason, 'reviewed_at', r.reviewed_at,
        'reviewed_by', u.email)
      from public.device_flag_reviews r
      join auth.users u on u.id = r.reviewed_by
      where r.user_id = p_user and r.kind = f ->> 'kind' and r.subject = f ->> 'subject'
      order by r.reviewed_at desc, r.id desc limit 1))), '[]'::jsonb)
  into flags
  from pg_catalog.jsonb_array_elements(flags) f;

  return pg_catalog.jsonb_build_object('devices', devices, 'networks', networks, 'flags', flags);
end;
$$;

-- The admin's side ----------------------------------------------------------------------------

-- The device section of a subscriber's profile. Opening the profile is already recorded.
create function public.admin_subscriber_devices(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  return private.device_report(p_user);
end;
$$;

-- Marks a flag reviewed, with the conclusion. It stays listed, with the review next to it.
create function public.review_device_flag(
  p_user uuid,
  p_kind text,
  p_subject text,
  p_reason text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  done public.device_flag_reviews;
  why text := pg_catalog.btrim(coalesce(p_reason, ''));
  new_id bigint;
begin
  perform private.require_permission('subscribers.manage');
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.device_flag_reviews r where r.request_id = p_request_id;
  if found then
    if done.user_id <> p_user then
      raise exception 'This request id was used for another account' using errcode = 'invalid_parameter_value';
    end if;
    return done.id;
  end if;
  if pg_catalog.char_length(why) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  -- Only a flag the account raises now can be reviewed.
  if not exists (
    select 1 from pg_catalog.jsonb_array_elements(private.device_report(p_user) -> 'flags') f
    where f ->> 'kind' = p_kind and f ->> 'subject' = coalesce(p_subject, '')
  ) then
    raise exception 'There is no such flag on this account' using errcode = 'PT409', hint = 'no_flag';
  end if;

  insert into public.device_flag_reviews (user_id, kind, subject, request_id, reason, reviewed_by)
  values (p_user, p_kind, coalesce(p_subject, ''), p_request_id, why, (select auth.uid()))
  returning id into new_id;
  perform private.audit('subscriber.review_device_flag', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('kind', p_kind, 'subject', coalesce(p_subject, ''), 'review_id', new_id),
    why);
  return new_id;
end;
$$;

-- Grants ---------------------------------------------------------------------------------------

revoke all on function private.guard_device_records() from public, anon, authenticated, service_role;
revoke all on function private.record_device_sighting(uuid, text, text, inet, text) from public, anon, authenticated, service_role;
revoke all on function private.clear_old_addresses() from public, anon, authenticated, service_role;
revoke all on function private.hmac_sha256(bytea, bytea) from public, anon, authenticated, service_role;
revoke all on function private.device_signing_key() from public, anon, authenticated, service_role;
revoke all on function public.record_device_signal(text, text, text, text, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.device_report(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_subscriber_devices(uuid) from public, anon, authenticated, service_role;
revoke all on function public.review_device_flag(uuid, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_subscriber_devices(uuid) to authenticated;
grant execute on function public.review_device_flag(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.record_device_signal(text, text, text, text, bigint, text) to authenticated;

-- Every day at 03:15 UTC, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('device-address-retention', '15 3 * * *', 'select private.clear_old_addresses()');
  end if;
end;
$$;
