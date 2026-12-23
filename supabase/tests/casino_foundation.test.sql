begin;

create extension if not exists pgtap with schema extensions;

select plan(58);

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
  select ('00000000-0000-4000-8000-0000000c05' || name)::uuid
$$;

-- The owner; a staff member who holds casino.manage but is not the owner; two players.
create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', case when fresh then 10 else 3600 end)
$$;
create function pg_temp.staff() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f1'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-owner@example.test'),
  (pg_temp.u('f1'), 'casino-staff@example.test'),
  (pg_temp.u('a1'), 'casino-a1@example.test'),
  (pg_temp.u('a2'), 'casino-a2@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
insert into public.roles (key, description, is_active) values ('casino_staff', 'Test staff.', true);
insert into public.role_permissions (role_key, permission_key) values ('casino_staff', 'casino.manage');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('f1'), 'casino_staff');

-- Settings ---------------------------------------------------------------------------------

select results_eq(
  $$ select key, private.setting_value(key) from public.settings
     where category = 'casino' and private.setting_value(key) is not null order by key $$,
  $$ values ('casino.default_win_chance_percent', '"40"'::jsonb), ('casino.demo_blocked_countries', '[]'),
            ('casino.flag_bot_bets', '"30"'), ('casino.flag_bot_spread_ms', '"50"'),
            ('casino.flag_luck_min_rounds', '"200"'), ('casino.flag_luck_odds', '"30000"'),
            ('casino.flag_wash_min_in', '"500"'), ('casino.flag_wash_out_percent', '"90"'),
            ('casino.flag_wash_window', '"P7D"'),
            ('casino.house_edge_percent', '"5"'), ('casino.max_multiplier', '"50"'),
            ('casino.max_payout_reserve_percent', '"1"'), ('casino.min_age', '"16"'),
            ('casino.min_bet', '"0.1"'), ('casino.reserve_alert_drop_percent', '"10"'),
            ('casino.reserve_pause_drop_percent', '"20"') $$,
  'the casino holds exactly the values the owner set (C1–C5, C7, C8, demo age and countries)'
);
select results_eq(
  $$ select private.missing_settings('casino_demo') $$,
  $$ values ('casino.break_periods'), ('casino.demo_chips'),
            ('casino.demo_reset_period'), ('casino.exclusion_periods'), ('casino.limit_raise_wait'),
            ('casino.max_bets_per_second'), ('casino.reality_check_interval'),
            ('casino.roll_max_win_chance_percent'), ('casino.session_gap') $$,
  'demo stays closed until the owner sets the demo and safety values'
);
select is(
  (select count(*)::integer from public.feature_requirements where feature = 'casino_real'),
  (select count(*)::integer from public.settings where category = 'casino') - 4,
  'real money needs every casino value but the demo chips, the demo country list and the demo age'
);
select ok(
  exists (select 1 from public.role_permissions where role_key = 'owner' and permission_key = 'casino.manage'),
  'the owner holds casino.manage'
);

-- Switches ---------------------------------------------------------------------------------

select is((select kill_on from public.casino_state), false, 'the casino kill switch starts off');
select results_eq(
  $$ select key, enabled from public.casino_games order by key $$,
  $$ values ('rise', false), ('roll', false), ('wheel', false) $$,
  'every game starts switched off'
);
select is(private.casino_game_open('roll'), false, 'a game that is off takes no bets');

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.admin_set_casino_kill(true, 'Testing the switch', gen_random_uuid()) $$,
  '42501', null, 'a player cannot use the kill switch'
);
select pg_temp.owner(false);
select throws_ok(
  $$ select public.admin_set_casino_kill(true, 'Testing the switch', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'the kill switch needs a fresh code'
);
select pg_temp.staff();
select throws_ok(
  $$ select public.admin_set_casino_kill(true, 'no', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'the kill switch needs a reason'
);
select throws_ok(
  $$ select public.admin_set_casino_kill(true, 'Testing the switch', null) $$,
  '22023', 'A request id is required', 'the kill switch needs a request id'
);
select lives_ok(
  $$ select public.admin_set_casino_kill(true, 'Testing the switch', '00000000-0000-4000-8000-0000000c0a01') $$,
  'staff with casino.manage and a fresh code turn the kill switch on'
);
select is((select kill_on from public.casino_state), true, 'the kill switch is on');
select ok(
  exists (select 1 from public.audit_log where action = 'casino_state.update' and reason = 'Testing the switch'),
  'the change is in audit_log, with its reason'
);
select pg_temp.owner();
select lives_ok(
  $$ select public.admin_set_casino_kill(false, 'Restarting', gen_random_uuid()) $$,
  'the owner turns it off'
);
select pg_temp.staff();
select lives_ok(
  $$ select public.admin_set_casino_kill(true, 'Testing the switch', '00000000-0000-4000-8000-0000000c0a01') $$,
  'repeating a request does nothing'
);
select is((select kill_on from public.casino_state), false, 'so the switch stays off');
select throws_ok(
  $$ select public.admin_set_casino_kill(false, 'Testing the switch', '00000000-0000-4000-8000-0000000c0a01') $$,
  'PT409', null, 'a request id used for something else is refused'
);
select results_eq(
  $$ select action, actor from public.casino_actions order by id $$,
  $$ values ('kill_on', pg_temp.u('f1')), ('kill_off', pg_temp.u('f0')) $$,
  'casino_actions records each action once, with who did it'
);
select throws_ok(
  $$ update public.casino_actions set reason = 'Changed' $$,
  '42501', 'casino_actions is append-only', 'casino_actions cannot be changed'
);
select throws_ok(
  $$ delete from public.casino_actions $$,
  '42501', 'casino_actions is append-only', 'casino_actions cannot be deleted'
);

select throws_ok(
  $$ select public.admin_set_casino_game('roll', true, 'Opening the demo', gen_random_uuid()) $$,
  'PT503', 'This game cannot be switched on yet', 'a game stays off while a demo value is missing'
);
select throws_ok(
  $$ select public.admin_set_casino_game('poker', true, 'Opening the demo', gen_random_uuid()) $$,
  '22023', null, 'an unknown game is refused'
);

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"5"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_chips', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_reset_period', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('casino.limit_raise_wait', '"P1D"', now(), 'Test values', gen_random_uuid()),
  ('casino.reality_check_interval', '"PT1H"', now(), 'Test values', gen_random_uuid()),
  ('casino.break_periods', '["P1D"]', now(), 'Test values', gen_random_uuid()),
  ('casino.exclusion_periods', '["permanent"]', now(), 'Test values', gen_random_uuid()),
  ('casino.session_gap', '"PT30M"', now(), 'Test values', gen_random_uuid()),
  ('casino.min_age', '"18"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_blocked_countries', '[]', now(), 'Test values', gen_random_uuid());

select lives_ok(
  $$ select public.admin_set_casino_game('roll', true, 'Opening the demo', gen_random_uuid()) $$,
  'with every demo value, a game can be switched on'
);
select is(private.casino_game_open('roll'), true, 'and it takes bets');
select is(private.casino_game_open('rise'), false, 'the other games stay off');
select public.admin_set_casino_kill(true, 'Stopping everything', gen_random_uuid());
select is(private.casino_game_open('roll'), false, 'the casino kill switch stops every game');
select public.admin_set_casino_kill(false, 'Restarting', gen_random_uuid());
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.kill_switch', 'true', now(), 'Test', gen_random_uuid());
select is(private.casino_game_open('roll'), false, 'the global kill switch also stops the casino');

-- Seeds ------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select is_empty($$ select * from public.get_my_casino_seeds('demo') $$, 'no seed pair before the first');
select throws_ok(
  $$ select * from public.rotate_my_casino_seed('casino', 'abc') $$,
  '22023', null, 'the space is demo or real'
);
select throws_ok(
  $$ select * from public.rotate_my_casino_seed('demo', '') $$,
  '22023', null, 'an empty client seed is refused'
);
select throws_ok(
  $$ select * from public.rotate_my_casino_seed('demo', repeat('a', 65)) $$,
  '22023', null, 'a client seed above 64 characters is refused'
);
select throws_ok(
  $$ select * from public.rotate_my_casino_seed('demo', E'a\nb') $$,
  '22023', null, 'a client seed with a control character is refused'
);
select throws_ok(
  $$ select * from private.casino_take_draw(pg_temp.u('a1'), 'demo') $$,
  'PT409', 'Start a seed pair first', 'no round without a seed pair'
);

create temporary table first_pair as select * from public.rotate_my_casino_seed('demo', 'my first seed');

select is((select revealed_id from first_pair), null, 'the first pair reveals nothing');
select matches((select new_server_seed_hash from first_pair), '^[0-9a-f]{64}$', 'its hash is shown');
select results_eq(
  $$ select server_seed_hash, client_seed, next_nonce, server_seed from public.get_my_casino_seeds('demo') $$,
  $$ select new_server_seed_hash, 'my first seed', 0::bigint, null::text from first_pair $$,
  'the active pair shows its hash, client seed and nonce, never its server seed'
);
select is_empty($$ select * from public.get_my_casino_seeds('real') $$, 'demo and real seeds are apart');

create temporary table rounds as select * from private.casino_take_draw(pg_temp.u('a1'), 'demo');
insert into rounds select * from private.casino_take_draw(pg_temp.u('a1'), 'demo');
insert into rounds select * from private.casino_take_draw(pg_temp.u('a1'), 'demo');
select results_eq(
  $$ select nonce from rounds order by nonce $$,
  $$ values (0::bigint), (1::bigint), (2::bigint) $$,
  'each round takes the next nonce'
);
select is(
  (select next_nonce from public.get_my_casino_seeds('demo')), 3::bigint, 'the nonce moved forward'
);

create temporary table second_pair as select * from public.rotate_my_casino_seed('demo', 'تاج');
select is(
  (select revealed_id from second_pair), (select new_id from first_pair), 'rotating reveals the active pair'
);
select is(
  encode(sha256(convert_to((select revealed_server_seed from second_pair), 'UTF8')), 'hex'),
  (select new_server_seed_hash from first_pair),
  'the revealed seed matches the hash shown before any round'
);
select results_eq(
  $$ select r.draw from rounds r order by r.nonce $$,
  $$ select private.casino_draw((select revealed_server_seed from second_pair), 'my first seed', n)
     from generate_series(0, 2) n order by n $$,
  'every round played can be recomputed from the revealed seed'
);
select results_eq(
  $$ select server_seed is null, client_seed from public.get_my_casino_seeds('demo') order by id $$,
  $$ values (false, 'my first seed'), (true, 'تاج') $$,
  'the person sees the revealed seed of the old pair, and still not the new one'
);
select is(
  (select count(*)::integer from vault.secrets where description = 'casino server seed'),
  1, 'only the active pair''s seed is kept in Vault'
);
select is(
  (select count(*)::integer from private.casino_seeds where user_id = pg_temp.u('a1') and revealed_at is null),
  1, 'one active pair per person and space'
);
-- One round on the new pair, so its nonce is 1 and setting it to 0 is a step back.
create temporary table new_pair_round as select * from private.casino_take_draw(pg_temp.u('a1'), 'demo');
select throws_ok(
  $$ update private.casino_seeds set next_nonce = 0 where user_id = pg_temp.u('a1') and revealed_at is null $$,
  '23001', 'A seed pair only moves forward', 'a nonce never goes back'
);
select throws_ok(
  $$ update private.casino_seeds set client_seed = 'other' where user_id = pg_temp.u('a1') and revealed_at is not null $$,
  '23001', 'A seed pair only moves forward', 'a revealed pair never changes'
);
select throws_ok(
  $$ delete from private.casino_seeds where user_id = pg_temp.u('a1') $$,
  '23001', 'Seeds are never deleted', 'seeds are never deleted'
);

select pg_temp.as_user(pg_temp.u('a2'));
select is_empty($$ select * from public.get_my_casino_seeds('demo') $$, 'a person never sees another''s seeds');
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select throws_ok(
  $$ select * from public.get_my_casino_seeds('demo') $$,
  '42501', 'Sign in first', 'reading seeds needs a signed-in person'
);

set local role authenticated;
select throws_ok(
  $$ select * from private.casino_seeds $$,
  '42501', null, 'no API role can read the seeds table'
);
select throws_ok(
  $$ select * from private.casino_take_draw(gen_random_uuid(), 'demo') $$,
  '42501', null, 'no API role can take a round'
);
reset role;

-- Outcomes: the same vectors as src/lib/casino/fair.test.ts ----------------------------------

select results_eq(
  $$ select private.casino_draw(s, c, n) from (values
       ('0000000000000000000000000000000000000000000000000000000000000000', 'king4trade', 0::bigint, 1),
       ('5f2b6c1a9e8d7c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d0c1b2a3f4e5d6c7b', 'player-seed', 1, 2),
       ('a3c1e5f7092b4d6f8a0c2e4f6a8b0d2e4f6a8c0e2a4c6e8f0b2d4f6a8c0e2a4c', 'تاج', 42, 3)
     ) v(s, c, n, o) order by o $$,
  $$ values (4396979952959540::bigint), (399075200648794), (2045684273888837) $$,
  'the draw matches the browser verifier'
);
select results_eq(
  $$ select private.casino_roll_result(d), private.casino_wheel_segment(d, 5),
            private.casino_rise_stop(d, 5), private.casino_rise_wins(d, 5, 2.375)
     from (values (4396979952959540::bigint, 1), (399075200648794, 2), (2045684273888837, 3)) v(d, o) order by o $$,
  $$ values (9763, 4, 40.12, true), (886, 0, 1.04, false), (4542, 2, 1.74, false) $$,
  'the outcomes match the browser verifier'
);
select results_eq(
  $$ select private.casino_roll_result(0), private.casino_roll_result(4503599627370495),
            private.casino_wheel_segment(4503599627370495, 5), private.casino_rise_stop(0, 5) $$,
  $$ values (0, 9999, 4, 0.95) $$,
  'the smallest and largest draws stay in range'
);
select results_eq(
  $$ select private.casino_rise_wins(2702159776422297, 5, 2.375), private.casino_rise_wins(2702159776422298, 5, 2.375) $$,
  $$ values (false, true) $$,
  'a 2.375× rise target wins from 60% of the draw range up: a 40% chance, and 95% returned'
);
select throws_ok(
  $$ select private.casino_wheel_segment(1, 1) $$,
  '22023', null, 'a wheel needs at least two segments'
);

select * from finish();
rollback;
