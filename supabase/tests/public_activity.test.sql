begin;

create extension if not exists pgtap with schema extensions;

select plan(21);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000007' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'amr', '[{"method": "otp", "timestamp": 1}]'::jsonb
  )::text, true);
$$;

create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '{"role": "anon"}', true) $$;

create function pg_temp.show(p_user uuid, p_show boolean) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.set_my_activity_visibility(p_show);
end;
$$;

create function pg_temp.list() returns text language plpgsql as $$
declare
  result text;
begin
  perform pg_temp.nobody();
  select string_agg(kind || ':' || username, ',' order by happened_at desc, kind, username)
  into result from public.get_recent_activity();
  return coalesce(result, '');
end;
$$;

-- Pool address number n.
create function pg_temp.addr(n integer) returns text language sql as
  $$ select '0x' || lpad(to_hex(n), 40, 'b') $$;

-- a: shown, with a name and a deposit. b: shown, with a name, no deposit. c: shown but no
-- name. d: a name, not shown. e: shown, then suspended. f0: the owner.
insert into auth.users (id) values
  (pg_temp.u('a1')), (pg_temp.u('b1')), (pg_temp.u('c1')), (pg_temp.u('d1')), (pg_temp.u('e1')),
  (pg_temp.u('f0'));
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Sign-up times a few days apart. The creation time never changes in real life, so the
-- guard is lifted for these lines only, inside this rolled-back test.
alter table public.profiles disable trigger protect_profile;
update public.profiles set created_at = now() - interval '5 days' where id = pg_temp.u('a1');
update public.profiles set created_at = now() - interval '4 days' where id = pg_temp.u('b1');
update public.profiles set created_at = now() - interval '3 days' where id = pg_temp.u('c1');
update public.profiles set created_at = now() - interval '2 days' where id = pg_temp.u('d1');
update public.profiles set created_at = now() - interval '1 day' where id = pg_temp.u('e1');
alter table public.profiles enable trigger protect_profile;

select pg_temp.as_user(pg_temp.u('a1'));
select public.set_my_username('alice', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('b1'));
select public.set_my_username('bob_b', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('d1'));
select public.set_my_username('dana', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('e1'));
select public.set_my_username('eve_e', gen_random_uuid());

-- The choice ------------------------------------------------------------------------------

select is(
  (select show_in_activity from public.profiles where id = pg_temp.u('a1')), false,
  'nobody is shown until they choose it'
);
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_activity_visibility(), false, 'a person reads their own choice: off');
select is(pg_temp.show(pg_temp.u('a1'), true), true, 'a person turns it on');
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_activity_visibility(), true, 'and reads it back: on');
select is(
  (select show_in_activity from public.profiles where id = pg_temp.u('d1')), false,
  'turning it on changes nobody else'
);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.set_my_activity_visibility(null) $$, '22023', null,
  'the choice is yes or no'
);
select pg_temp.nobody();
select throws_ok(
  $$ select public.set_my_activity_visibility(true) $$, '42501', null,
  'signed out, nobody can set a choice'
);

select pg_temp.show(pg_temp.u('b1'), true);
select pg_temp.show(pg_temp.u('c1'), true);
select pg_temp.show(pg_temp.u('e1'), true);

-- The list --------------------------------------------------------------------------------

select is(pg_temp.list(), 'joined:eve_e,joined:bob_b,joined:alice',
  'newest first; a person without a chosen name and a person who did not choose it are left out');

insert into public.user_suspensions (user_id, request_id, reason, created_by)
values (pg_temp.u('e1'), gen_random_uuid(), 'Test suspension', pg_temp.u('f0'));
select is(pg_temp.list(), 'joined:bob_b,joined:alice', 'a suspended account is left out');

-- A deposit held below the minimum does not count; one that reaches the balance does.
select set_config('request.jwt.claims', '', true);
select private.import_deposit_addresses(
  (select jsonb_agg(jsonb_build_object('index', n, 'address', pg_temp.addr(n))) from generate_series(0, 1) as n),
  'Pool from the wallet tool');
update public.deposit_addresses set user_id = pg_temp.u('a1'), assigned_at = now() where derivation_index = 0;
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select s.key,
  case s.value_type
    when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
    when 'integer' then to_jsonb(greatest(coalesce(s.min_value, 1), least(coalesce(s.max_value, 5), 5))::text)
    when 'duration' then '"P1D"'::jsonb
    when 'boolean' then 'false'::jsonb
    when 'country_list' then '[]'::jsonb
  end,
  now() - interval '1 minute', 'Test values', gen_random_uuid()
from public.settings s
where s.key in (select private.missing_settings('deposits'));
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('deposits.min_amount', '"10"', now() - interval '30 seconds', 'Test values', gen_random_uuid());

select public.record_deposit('self', '0xa1:0', pg_temp.addr(0), 'usdt_bep20', '5', '0');
select is(
  (select status || ' ' || hold_reason from public.deposits where provider_payment_id = '0xa1:0'),
  'held below_minimum', 'the small deposit is held'
);
select is(pg_temp.list(), 'joined:bob_b,joined:alice', 'a held deposit is not a start with real money');

select public.record_deposit('self', '0xa1:1', pg_temp.addr(0), 'usdt_bep20', '50', '0');
select is(
  (select status from public.deposits where provider_payment_id = '0xa1:1'), 'credited',
  'the second deposit reaches the balance'
);
select is(pg_temp.list(), 'went_real:alice,joined:bob_b,joined:alice',
  'a deposit that reaches the balance shows as a start with real money');
select public.record_deposit('self', '0xa1:2', pg_temp.addr(0), 'usdt_bep20', '60', '0');
select is(pg_temp.list(), 'went_real:alice,joined:bob_b,joined:alice',
  'only the first deposit counts, never each one');

-- What leaves the database: kind, name, picture, minute. Never an amount or an id.
select results_eq(
  $$ select string_agg(a.parameter_name::text, ',' order by a.ordinal_position)
     from information_schema.parameters a
     join information_schema.routines r on r.specific_name = a.specific_name
     where r.routine_schema = 'public' and r.routine_name = 'get_recent_activity' and a.parameter_mode = 'OUT' $$,
  $$ values ('kind,username,avatar_path,happened_at') $$,
  'the list returns only the kind, the username, the picture and the time'
);
select pg_temp.nobody();
select is(
  (select bool_and(happened_at = date_trunc('minute', happened_at)) from public.get_recent_activity()),
  true, 'times are given to the minute'
);

-- Turning it off hides everything at once.
select pg_temp.show(pg_temp.u('a1'), false);
select is(pg_temp.list(), 'joined:bob_b', 'turning it off removes every entry of that person');

-- At most eight entries.
insert into auth.users (id)
select ('00000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid from generate_series(10, 19) as n;
do $$
declare
  n integer;
begin
  for n in 10..19 loop
    perform pg_temp.as_user(('00000000-0000-4000-8000-0000000008' || lpad(n::text, 2, '0'))::uuid);
    perform public.set_my_username('member' || n, gen_random_uuid());
    perform public.set_my_activity_visibility(true);
  end loop;
end;
$$;
select pg_temp.nobody();
select is((select count(*)::integer from public.get_recent_activity()), 8, 'the list has at most eight entries');

-- Who may call what.
select ok(
  has_function_privilege('anon', 'public.get_recent_activity()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_recent_activity()', 'EXECUTE'),
  'anyone may read the list, signed in or not'
);
select ok(
  not has_function_privilege('anon', 'public.set_my_activity_visibility(boolean)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_activity_visibility()', 'EXECUTE'),
  'the choice is for signed-in people only'
);
select ok(
  not has_column_privilege('anon', 'public.profiles', 'show_in_activity', 'SELECT')
    and not has_column_privilege('authenticated', 'public.profiles', 'show_in_activity', 'UPDATE'),
  'nobody reads or writes the choice directly'
);

select * from finish();
rollback;
