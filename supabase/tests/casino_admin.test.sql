begin;

create extension if not exists pgtap with schema extensions;

select plan(25);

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
  select ('00000000-0000-4000-8000-0000000c09' || name)::uuid
$$;
create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', case when fresh then 10 else 3600 end)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-admin-owner@example.test'),
  (pg_temp.u('a1'), 'casino-admin-a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may read and act ------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select * from public.admin_get_casino_state() $$, '42501', null, 'a player cannot read the casino admin');
select throws_ok($$ select * from public.admin_get_casino_demo_stats() $$, '42501', null, 'nor its numbers');
select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{2.375, 0, 2.375, 0, 0}', 'A second wheel', gen_random_uuid()) $$,
  '42501', null, 'nor add a wheel'
);
select pg_temp.owner(false);
select lives_ok($$ select * from public.admin_get_casino_state() $$, 'the owner reads without a fresh code');
select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{2.375, 0, 2.375, 0, 0}', 'A second wheel', gen_random_uuid()) $$,
  null, null, 'but a wheel needs a fresh code'
);

-- State and games ------------------------------------------------------------------------------

select pg_temp.owner();
select results_eq(
  $$ select kill_on, global_kill_on, 'casino.demo_chips' = any (missing_demo) from public.admin_get_casino_state() $$,
  $$ values (false, false, true) $$, 'the state shows the switches and what the demo still lacks'
);
select results_eq(
  $$ select key, enabled from public.admin_get_casino_games() $$,
  $$ values ('roll', false), ('rise', false), ('wheel', false) $$, 'the three games, in order, all off'
);

-- Wheel tables ---------------------------------------------------------------------------------

select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{3, 0, 0}', 'A wheel paying too much', gen_random_uuid()) $$,
  '22023', null, 'a wheel that does not return 95% is refused'
);
select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{1, 0.9}', 'A wheel with no winner', gen_random_uuid()) $$,
  '22023', null, 'a wheel with no segment above 1x is refused'
);
select throws_ok(
  $$ select public.admin_add_casino_wheel_table(array['95'] || array_fill('0'::text, array[99]), 'Too big', gen_random_uuid()) $$,
  '22023', null, 'a segment above the max multiplier is refused'
);
select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{2.375, abc, 2.375, 0, 0}', 'Not a number', gen_random_uuid()) $$,
  '22023', null, 'a segment must be a number'
);
select throws_ok(
  $$ select public.admin_add_casino_wheel_table('{1.9}', 'One segment', gen_random_uuid()) $$,
  '22023', null, 'a wheel has at least two segments'
);

create temp table added (id bigint);
insert into added
  select public.admin_add_casino_wheel_table('{4.75, 0, 0, 0, 2.375, 0, 0, 0, 2.375, 0}', 'Ten segments', '3a0e5f0c-0000-4000-8000-0000000c0901');
select ok((select id from added) > 1, 'a valid ten-segment wheel is added');
select is(
  public.admin_add_casino_wheel_table('{4.75, 0, 0, 0, 2.375, 0, 0, 0, 2.375, 0}', 'Ten segments', '3a0e5f0c-0000-4000-8000-0000000c0901'),
  (select id from added), 'the same request again returns the same table'
);
select is((select count(*)::integer from public.casino_wheel_tables), 2, 'and adds nothing');
select results_eq(
  $$ select segments, active, usable, win_chance from public.admin_get_casino_wheel_tables() where id = (select id from added) $$,
  $$ values (array['4.75', '0', '0', '0', '2.375', '0', '0', '0', '2.375', '0'], true, true, '30') $$,
  'the admin sees its segments, that it is on and usable, and its 30% win chance'
);
select is(
  (select count(*)::integer from public.audit_log where target_type = 'casino_wheel_tables'), 1,
  'adding a wheel is in the audit log'
);

select lives_ok(
  $$ select public.admin_set_casino_wheel_table((select id from added), false, 'Too many wheels', gen_random_uuid()) $$,
  'a wheel is switched off'
);
select is((select active from public.casino_wheel_tables where id = (select id from added)), false, 'and is off');
select throws_ok(
  $$ select public.admin_set_casino_wheel_table(999999, true, 'No such wheel', gen_random_uuid()) $$,
  '22023', null, 'an unknown wheel is refused'
);

-- A wheel that no longer matches the edge cannot come back on.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('casino.house_edge_percent', '"4"', now(), 'Test', gen_random_uuid());
select throws_ok(
  $$ select public.admin_set_casino_wheel_table((select id from added), true, 'Back on', gen_random_uuid()) $$,
  '22023', 'This wheel does not match the current house edge or max multiplier',
  'a wheel that no longer returns 100 - edge cannot come back on'
);

select results_eq(
  $$ select action, game, reason from public.admin_get_casino_actions(2) $$,
  $$ values ('wheel_off', null::text, 'Too many wheels'), ('wheel_add', null::text, 'Ten segments') $$,
  'the actions log shows the newest first, with the reason'
);
select is((select actor_username from public.admin_get_casino_actions(1)), (select username from public.profiles where id = pg_temp.u('f0')),
  'and who did it');

-- Demo numbers ---------------------------------------------------------------------------------

insert into public.casino_demo_accounts (user_id, chips, period_started_at) values (pg_temp.u('a1'), 1000, now());
select results_eq(
  $$ select game, period, rounds, bet_total, rtp_percent from public.admin_get_casino_demo_stats() where game = 'roll' $$,
  $$ values ('roll', 'today', 0::bigint, '0.000000', null::text), ('roll', 'month', 0::bigint, '0.000000', null::text),
            ('roll', 'all', 0::bigint, '0.000000', null::text) $$,
  'every game has today, this month and all time, even with no rounds'
);
select is((select count(*)::integer from public.admin_get_casino_demo_stats()), 9, 'three games, three periods');

select * from finish();
rollback;
