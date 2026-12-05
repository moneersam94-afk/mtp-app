begin;

create extension if not exists pgtap with schema extensions;

select plan(74);

create function pg_temp.sign_in(user_id uuid, aal text, code_seconds_ago integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id,
    'role', 'authenticated',
    'aal', aal,
    'amr', case
      when code_seconds_ago is null then '[{"method": "otp", "timestamp": 1}]'::jsonb
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - code_seconds_ago),
        jsonb_build_object('method', 'otp', 'timestamp', 1)
      )
    end
  )::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000008' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

-- A device id as the app makes it (a random UUID), by number.
create function pg_temp.dev(n integer) returns text language sql immutable as $$
  select '00000000-0000-4000-8000-' || lpad(n::text, 12, '0')
$$;

-- The row id of that device, as flags name it.
create function pg_temp.did(n integer) returns text language sql as $$
  select id::text from public.devices where device_hash = sha256(convert_to(pg_temp.dev(n), 'UTF8'))
$$;

-- A sighting some days ago, written directly (recording itself is tested on its own).
create function pg_temp.saw(p_user uuid, p_device integer, p_ip text default null,
  p_days_ago integer default 0)
returns void language plpgsql as $$
declare
  device bigint;
begin
  insert into public.devices (device_hash) values (sha256(convert_to(pg_temp.dev(p_device), 'UTF8')))
    on conflict (device_hash) do nothing;
  select id into device from public.devices
    where device_hash = sha256(convert_to(pg_temp.dev(p_device), 'UTF8'));
  insert into public.device_sightings (user_id, device_id, ip, country, seen_on, seen_at)
  values (p_user, device, p_ip::inet, 'JO', (now() - make_interval(days => p_days_ago))::date,
    now() - make_interval(days => p_days_ago))
  on conflict (user_id, device_id, seen_on) do nothing;
end;
$$;

-- An account's flags, as a sorted list of kind:subject.
create function pg_temp.flags(p_user uuid) returns text language sql as $$
  select coalesce(string_agg((f ->> 'kind') || ':' || (f ->> 'subject'), ',' order by f ->> 'kind', f ->> 'subject'), '')
  from jsonb_array_elements(private.device_report(p_user) -> 'flags') f
$$;

create function pg_temp.flag(p_user uuid, p_kind text) returns jsonb language sql as $$
  select f from jsonb_array_elements(private.device_report(p_user) -> 'flags') f
  where f ->> 'kind' = p_kind limit 1
$$;

create function pg_temp.review(p_user uuid, p_kind text, p_subject text,
  p_reason text default 'A family, checked with support', p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.review_device_flag(p_user, p_kind, p_subject, p_reason, p_request);
end;
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a1@example.test'), (pg_temp.u('b1'), 'b1@example.test'),
  (pg_temp.u('c1'), 'c1@example.test'), (pg_temp.u('d1'), 'd1@example.test'),
  (pg_temp.u('e1'), 'e1@example.test'), (pg_temp.u('f1'), 'f1@example.test'),
  (pg_temp.u('a2'), 'a2@example.test'), (pg_temp.u('b2'), 'b2@example.test'),
  (pg_temp.u('c2'), 'c2@example.test'), (pg_temp.u('d2'), 'd2@example.test'),
  (pg_temp.u('e2'), 'e2@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- b1 came through a1's link.
select pg_temp.as_user(pg_temp.u('b1'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('a1')));
reset role;

-- What exists ----------------------------------------------------------------------------------

select is(
  (select string_agg(setting_key || '=' || (value #>> '{}'), ',' order by setting_key)
   from public.setting_versions where setting_key like 'devices.%'),
  'devices.account_devices=5,devices.ip_retention=P12M,devices.network_accounts=5,'
    || 'devices.shared_device_accounts=2,devices.window=P30D',
  'the thresholds the owner approved'
);
select is(private.setting_duration('devices.ip_retention'), interval '12 months', 'a full IP address is kept 12 months');
select ok(
  (select bool_and(c.relrowsecurity) from pg_class c
   where c.oid in ('public.devices'::regclass, 'public.device_sightings'::regclass,
                   'public.device_flag_reviews'::regclass))
    and not has_table_privilege('authenticated', 'public.devices', 'SELECT')
    and not has_table_privilege('authenticated', 'public.device_sightings', 'SELECT')
    and not has_table_privilege('authenticated', 'public.device_flag_reviews', 'SELECT'),
  'devices, sightings and reviews are read only through the functions'
);
select ok(
  has_function_privilege('authenticated', 'public.admin_subscriber_devices(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.review_device_flag(uuid, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_subscriber_devices(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.review_device_flag(uuid, text, text, text, uuid)', 'EXECUTE'),
  'signed-in callers reach the admin functions; visitors do not'
);
select ok(
  not has_function_privilege('authenticated', 'private.record_device_sighting(uuid, text, text, inet, text)', 'EXECUTE')
    and not has_function_privilege('service_role', 'private.record_device_sighting(uuid, text, text, inet, text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.device_report(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.clear_old_addresses()', 'EXECUTE'),
  'no caller records a sighting or reads a report directly'
);

-- Recording -------------------------------------------------------------------------------------

select isnt(
  private.record_device_sighting(pg_temp.u('d2'), pg_temp.dev(900), repeat('ab', 32), '198.51.100.9', 'SA'),
  null, 'a sighting is recorded'
);
select is(
  private.record_device_sighting(pg_temp.u('d2'), pg_temp.dev(900), repeat('cd', 32), '198.51.100.10', 'JO'),
  null, 'once a day: a second sighting the same day is not kept'
);
select is(
  (select encode(fingerprint_hash, 'hex') || '|' || host(ip) || '|' || country || '|' || seen_on::text
   from public.device_sightings where user_id = pg_temp.u('d2')),
  repeat('ab', 32) || '|198.51.100.9|SA|' || (now() at time zone 'utc')::date::text,
  'the first of the day is the one kept, with its UTC day'
);
select ok(
  exists (select 1 from public.devices where device_hash = sha256(convert_to(pg_temp.dev(900), 'UTF8')))
    and not exists (select 1 from public.devices where encode(device_hash, 'escape') like '%' || pg_temp.dev(900) || '%'),
  'the device is kept by its hash, never by its id'
);
select isnt(
  private.record_device_sighting(pg_temp.u('c2'), pg_temp.dev(900), null, null, null),
  null, 'another account on the same device; the fingerprint, IP and country may be missing'
);
select is((select count(*)::integer from public.devices where device_hash = sha256(convert_to(pg_temp.dev(900), 'UTF8'))),
  1, 'the device is one row for both accounts');
select is(pg_temp.hint(format('select private.record_device_sighting(%L, ''not-a-uuid'', null, null, null)', pg_temp.u('d2'))),
  '22023:device', 'a device id must be a UUID');
select is(pg_temp.hint(format('select private.record_device_sighting(%L, %L, null, null, null)', pg_temp.u('d2'),
  'ABCDEF00-0000-4000-8000-000000000001')), '22023:device', 'in lowercase, as the app makes it');
select is(pg_temp.hint('select private.record_device_sighting(null, ''' || pg_temp.dev(901) || ''', null, null, null)'),
  '22023:device', 'and for a user');
select is(pg_temp.hint(format('select private.record_device_sighting(%L, %L, ''xyz'', null, null)', pg_temp.u('d2'),
  pg_temp.dev(901))), '22023:fingerprint', 'a fingerprint is 64 hex digits');
select is(pg_temp.hint(format('select private.record_device_sighting(%L, %L, null, null, ''jo'')', pg_temp.u('d2'),
  pg_temp.dev(901))), '22023:country', 'a country is two capital letters');

-- Kept as recorded --------------------------------------------------------------------------------

select throws_ok(format('update public.device_sightings set country = ''JO'' where user_id = %L', pg_temp.u('d2')),
  '23001', 'Device records are kept as recorded', 'a sighting does not change');
select throws_ok(format('update public.device_sightings set ip = null where user_id = %L', pg_temp.u('d2')),
  '23001', 'Device records are kept as recorded', 'not even its address, without the clearing time');
select throws_ok(format('update public.device_sightings set ip = null, ip_cleared_at = now(), country = ''JO''
  where user_id = %L', pg_temp.u('d2')), '23001', 'Device records are kept as recorded',
  'clearing the address changes nothing else');
select throws_ok(format('delete from public.device_sightings where user_id = %L', pg_temp.u('d2')),
  '23001', 'Device records are kept as recorded', 'nor is it deleted');
select throws_ok('truncate public.device_sightings cascade', '23001', 'Device records are kept as recorded',
  'nor emptied');
select throws_ok('update public.devices set first_seen_at = now()', '23001', 'Device records are kept as recorded',
  'a device does not change');
select throws_ok('delete from public.devices', '23001', 'Device records are kept as recorded',
  'nor is it deleted');

-- Retention ---------------------------------------------------------------------------------------

insert into public.devices (device_hash) values (sha256('old device'));
insert into public.device_sightings (user_id, device_id, ip, country, seen_on, seen_at)
select pg_temp.u('b2'), id, '192.0.2.1', 'JO', (now() - interval '13 months')::date, now() - interval '13 months'
from public.devices where device_hash = sha256('old device');
select is(private.clear_old_addresses(), 1, 'one address is older than 12 months');
select is(
  (select coalesce(host(ip), '-') || '|' || (ip_cleared_at is not null)::text || '|' || country
   from public.device_sightings where user_id = pg_temp.u('b2')),
  '-|true|JO', 'its address is cleared; the sighting and its country stay'
);
select is((select count(*)::integer from public.device_sightings where user_id = pg_temp.u('d2') and ip is not null),
  1, 'a recent address stays');
select is(private.clear_old_addresses(), 0, 'running again clears nothing more');

-- Flags -------------------------------------------------------------------------------------------

-- a1 and c1 share device 1. b1 (a1's referee) uses device 2, which a1 used too.
select pg_temp.saw(pg_temp.u('a1'), 1);
select pg_temp.saw(pg_temp.u('c1'), 1, null, 3);
select pg_temp.saw(pg_temp.u('a1'), 2, null, 60);
select pg_temp.saw(pg_temp.u('b1'), 2);
-- d1: alone on its own device.
select pg_temp.saw(pg_temp.u('d1'), 3);

select is(pg_temp.flags(pg_temp.u('d1')), '', 'an account alone on its device raises nothing');
select is(pg_temp.flags(pg_temp.u('c1')), 'shared_device:' || pg_temp.did(1), 'two accounts on one device: a flag');
select is(
  (select string_agg(coalesce(a ->> 'username', '-') || '/' || (a ->> 'email'), ',')
   from jsonb_array_elements(pg_temp.flag(pg_temp.u('c1'), 'shared_device') -> 'accounts') a),
  '-/a1@example.test', 'naming the other account'
);
select is(pg_temp.flags(pg_temp.u('a1')),
  'referral_same_device:' || pg_temp.did(2) || ',shared_device:' || pg_temp.did(1) || ',shared_device:' || pg_temp.did(2),
  'the referrer shares a device with a referee: a flag of its own, at any time');
select is(pg_temp.flags(pg_temp.u('b1')),
  'referral_same_device:' || pg_temp.did(2) || ',shared_device:' || pg_temp.did(2),
  'seen from the referee too');

-- e1 on six devices this month; f1 on five; a2 on six, but two of them long ago.
select pg_temp.saw(pg_temp.u('e1'), 100 + n, null, n) from generate_series(1, 6) n;
select pg_temp.saw(pg_temp.u('f1'), 200 + n, null, n) from generate_series(1, 5) n;
select pg_temp.saw(pg_temp.u('a2'), 300 + n, null, case when n <= 2 then 40 else n end) from generate_series(1, 6) n;
select is(pg_temp.flags(pg_temp.u('e1')), 'many_devices:', 'more than 5 devices in 30 days: a flag');
select is((pg_temp.flag(pg_temp.u('e1'), 'many_devices') ->> 'count')::integer, 6, 'with the count');
select is(pg_temp.flags(pg_temp.u('f1')), '', 'exactly 5 is not more than 5');
select is(pg_temp.flags(pg_temp.u('a2')), '', 'devices from before the window are not counted');

-- Five accounts on one address this month; four on another; five on a third, one long ago.
select pg_temp.saw(pg_temp.u(x), 1000 + row_number() over ()::integer, '203.0.113.7', 1)
from unnest(array['a1', 'b1', 'c1', 'd1', 'e1']) x;
select pg_temp.saw(pg_temp.u(x), 1100 + row_number() over ()::integer, '203.0.113.8', 1)
from unnest(array['a1', 'b1', 'c1', 'd1']) x;
select pg_temp.saw(pg_temp.u(x), 1200 + row_number() over ()::integer, '203.0.113.9',
  case x when 'b2' then 45 else 1 end)
from unnest(array['f1', 'a2', 'b2', 'c2', 'd2']) x;
select is(pg_temp.flags(pg_temp.u('d1')), 'shared_network:203.0.113.7',
  '5 accounts on one address within 30 days: a weak flag');
select is((pg_temp.flag(pg_temp.u('d1'), 'shared_network') ->> 'count')::integer, 5, 'with the count');
select is(pg_temp.flags(pg_temp.u('c2')), 'shared_device:' || pg_temp.did(900),
  'four within the window are not enough: one of the five was long ago');

-- The admin's view ---------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(format('select public.admin_subscriber_devices(%L)', pg_temp.u('c1')), '42501',
  'Permission required: subscribers.read', 'a user cannot read another account''s devices');
select throws_ok(format('select public.admin_subscriber_devices(%L)', pg_temp.u('a1')), '42501',
  'Permission required: subscribers.read', 'nor their own through the admin''s function');
select pg_temp.owner();
select throws_ok('select public.admin_subscriber_devices(''00000000-0000-4000-8000-0000000008ff'')', 'P0002',
  'No such account', 'an unknown account');
select is(
  (select string_agg((d ->> 'id') || ':' || jsonb_array_length(d -> 'others')::text, ',' order by (d ->> 'id')::bigint)
   from jsonb_array_elements(public.admin_subscriber_devices(pg_temp.u('d2')) -> 'devices') d),
  pg_temp.did(900) || ':1,' || pg_temp.did(1205) || ':0',
  'each device, with the accounts seen on it'
);
select is(
  (select (d ->> 'fingerprint') || '|' || (d ->> 'ip') || '|' || (d ->> 'country')
   from jsonb_array_elements(public.admin_subscriber_devices(pg_temp.u('d2')) -> 'devices') d
   where d ->> 'id' = pg_temp.did(900)),
  repeat('ab', 32) || '|198.51.100.9|SA', 'its latest fingerprint, address and country'
);
select is(
  (select string_agg((n ->> 'ip') || '=' || (n ->> 'accounts'), ',' order by n ->> 'ip')
   from jsonb_array_elements(public.admin_subscriber_devices(pg_temp.u('d1')) -> 'networks') n),
  '203.0.113.7=5,203.0.113.8=4', 'the addresses within the window, with how many accounts used each'
);

-- Reviews ------------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(format('select public.review_device_flag(%L, ''shared_device'', %L, ''fine'', gen_random_uuid())',
  pg_temp.u('c1'), pg_temp.did(1)), '42501', 'Permission required: subscribers.manage', 'a user cannot review a flag');
select is(pg_temp.hint(format('select pg_temp.review(%L, ''shared_device'', %L, ''  ok '')', pg_temp.u('c1'), pg_temp.did(1))),
  '22023:reason', 'a review needs a reason');
select is(pg_temp.hint(format('select pg_temp.review(%L, ''shared_device'', %L)', pg_temp.u('d1'), pg_temp.did(3))),
  'PT409:no_flag', 'only a flag the account raises can be reviewed');
select is(pg_temp.hint(format('select pg_temp.review(%L, ''many_devices'', '''')', pg_temp.u('d1'))),
  'PT409:no_flag', 'not one it would raise under another threshold');

create temporary table r (id bigint, request uuid);
insert into r select pg_temp.review(pg_temp.u('c1'), 'shared_device', pg_temp.did(1), 'A family, checked with support',
  '00000000-0000-4000-8000-0000000008aa'), '00000000-0000-4000-8000-0000000008aa';
select is(
  (select (f -> 'review' ->> 'reason') || '|' || (f -> 'review' ->> 'reviewed_by')
   from jsonb_array_elements(private.device_report(pg_temp.u('c1')) -> 'flags') f
   where f ->> 'kind' = 'shared_device'),
  'A family, checked with support|owner@example.test', 'the flag stays listed, with its review'
);
select is(pg_temp.review(pg_temp.u('c1'), 'shared_device', pg_temp.did(1), 'again',
  '00000000-0000-4000-8000-0000000008aa'), (select id from r), 'the same request is done once');
select is(pg_temp.hint(format('select pg_temp.review(%L, ''shared_device'', %L, ''x reason'', %L)', pg_temp.u('a1'),
  pg_temp.did(1), '00000000-0000-4000-8000-0000000008aa')), '22023:', 'a request id serves one account');
select is((select count(*)::integer from public.audit_log
  where action = 'subscriber.review_device_flag' and target_id = pg_temp.u('c1')::text), 1, 'the review is audited');
select is(pg_temp.flag(pg_temp.u('a1'), 'shared_device') -> 'review', 'null'::jsonb,
  'a review is of one account''s flag only');
select throws_ok('update public.device_flag_reviews set reason = ''changed''', '23001',
  'Device records are kept as recorded', 'a review does not change');
select throws_ok('delete from public.device_flag_reviews', '23001', 'Device records are kept as recorded',
  'nor is it deleted');

-- Signed by the app's server ----------------------------------------------------------------------

select is(encode(private.hmac_sha256(convert_to('Jefe', 'UTF8'), convert_to('what do ya want for nothing?', 'UTF8')), 'hex'),
  '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843', 'HMAC-SHA256 as RFC 4231 gives it');
select is(encode(private.hmac_sha256(decode(repeat('aa', 131), 'hex'),
  convert_to('Test Using Larger Than Block-Size Key - Hash Key First', 'UTF8')), 'hex'),
  '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54', 'a key longer than a block is hashed first');
-- The same text and key as src/lib/device-signal.test.ts: both sides sign alike.
select is(encode(private.hmac_sha256(convert_to(repeat('0123456789abcdef', 4), 'UTF8'), convert_to(
  'v1|00000000-0000-4000-8000-0000000008e2|00000000-0000-4000-8000-000000000950|' || repeat('ab', 32)
    || '|203.0.113.7|JO|1700000000', 'UTF8')), 'hex'),
  'cd711edab09fd02dfac116637fb141b545454cd09d84caf06ae75324a7be84ae', 'the database signs as the app does');

-- A signature as the app's server makes it, for an account (by default the one signed in).
create function pg_temp.sig(p_for uuid, p_device text, p_fingerprint text, p_ip text, p_country text,
  p_issued bigint) returns text language sql as $$
  select encode(private.hmac_sha256(convert_to(repeat('0123456789abcdef', 4), 'UTF8'), convert_to(
    concat_ws('|', 'v1', p_for::text, coalesce(p_device, ''), coalesce(p_fingerprint, ''), coalesce(p_ip, ''),
      coalesce(p_country, ''), p_issued::text), 'UTF8')), 'hex')
$$;
create function pg_temp.now_s() returns bigint language sql as $$ select extract(epoch from now())::bigint $$;
-- A call to record a signal, as SQL text for pg_temp.hint.
create function pg_temp.send(p_device text, p_ip text, p_issued bigint, p_signature text) returns text
language sql as $$
  select format('select public.record_device_signal(%L, %L, %L, ''JO'', %s, %L)', p_device, repeat('ab', 32),
    p_ip, p_issued, p_signature)
$$;

-- A key a developer stored locally does not count here (all of this is rolled back).
delete from vault.secrets where name = 'device_signing_key';
select pg_temp.as_user(pg_temp.u('e2'));
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(950), '203.0.113.7', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(950), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s()))),
  '55000:not_configured', 'without the key in Vault nothing is recorded');
select vault.create_secret('Not-64-hex-digits', 'device_signing_key');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(950), '203.0.113.7', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(950), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s()))),
  '55000:not_configured', 'a key that is not 64 hex digits counts as none');
select vault.update_secret((select id from vault.decrypted_secrets where name = 'device_signing_key'),
  repeat('0123456789abcdef', 4));
select isnt(public.record_device_signal(pg_temp.dev(950), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(950), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s())),
  null, 'a signed signal is recorded for the account signed in');
select is((select host(ip) || ' ' || country || ' ' || encode(fingerprint_hash, 'hex') from public.device_sightings
   where user_id = pg_temp.u('e2')), '203.0.113.7 JO ' || repeat('ab', 32), 'as the server saw it');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.8', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(951), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s()))),
  '42501:signature', 'a changed address breaks the signature');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.7', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('d2'), pg_temp.dev(951), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s()))),
  '42501:signature', 'a signature made for another account does not serve this one');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.7', pg_temp.now_s(), repeat('0', 64))),
  '42501:signature', 'a made-up signature is refused');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.7', pg_temp.now_s() - 301,
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(951), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s() - 301))),
  '22023:stale', 'a signature older than 5 minutes is refused');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.7', pg_temp.now_s() + 301,
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(951), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s() + 301))),
  '22023:stale', 'and so is one from the future');
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), 'not-an-ip', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(951), repeat('ab', 32), 'not-an-ip', 'JO', pg_temp.now_s()))),
  '22023:ip', 'a signed value that is no IP address is refused');
select is((select count(*)::integer from public.device_sightings where user_id = pg_temp.u('e2')), 1,
  'nothing refused was recorded');
select isnt(public.record_device_signal(pg_temp.dev(952), '', '', '', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(952), '', '', '', pg_temp.now_s())), null, 'a browser seen without a fingerprint or an address');
select is((select count(*)::integer from public.device_sightings s join public.devices d on d.id = s.device_id
   where s.user_id = pg_temp.u('e2') and d.device_hash = sha256(convert_to(pg_temp.dev(952), 'UTF8'))
     and s.fingerprint_hash is null and s.ip is null and s.country is null), 1, 'keeps them empty, not as empty text');
select set_config('request.jwt.claims', '', true);
select is(pg_temp.hint(pg_temp.send(pg_temp.dev(951), '203.0.113.7', pg_temp.now_s(),
  pg_temp.sig(pg_temp.u('e2'), pg_temp.dev(951), repeat('ab', 32), '203.0.113.7', 'JO', pg_temp.now_s()))),
  '42501:', 'a visitor records nothing');
select ok(
  has_function_privilege('authenticated', 'public.record_device_signal(text, text, text, text, bigint, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.record_device_signal(text, text, text, text, bigint, text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.device_signing_key()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.hmac_sha256(bytea, bytea)', 'EXECUTE'),
  'signed-in callers send signals; nobody reads the key'
);

select * from finish();
rollback;
