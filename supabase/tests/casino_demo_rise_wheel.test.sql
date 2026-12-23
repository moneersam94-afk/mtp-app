begin;

create extension if not exists pgtap with schema extensions;

select plan(38);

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
  select ('00000000-0000-4000-8000-0000000c07' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-rise-owner@example.test'),
  (pg_temp.u('a1'), 'casino-rise-a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

create temporary table ledger_before as select count(*) as n from public.ledger_transactions;

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.limit_raise_wait', '"P1D"', now(), 'Test values', gen_random_uuid()),
  ('casino.reality_check_interval', '"PT1H"', now(), 'Test values', gen_random_uuid()),
  ('casino.break_periods', '["P1D", "P7D"]', now(), 'Test values', gen_random_uuid()),
  ('casino.exclusion_periods', '["P180D", "permanent"]', now(), 'Test values', gen_random_uuid()),
  ('casino.session_gap', '"PT30M"', now(), 'Test values', gen_random_uuid()),
  ('casino.min_age', '"18"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_blocked_countries', '[]', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_chips', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_reset_period', '"P7D"', now(), 'Test values', gen_random_uuid());
-- Age confirmation and the other safety tools are tested in casino_safety.test.sql.
insert into public.casino_age_confirmations (user_id, min_age) values (pg_temp.u('a1'), 18);

-- Closed until the owner switches each game on -----------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select * from public.play_casino_demo_rise('1', '2.375', gen_random_uuid()) $$,
  'PT409', 'Crown Rise is closed', 'no Crown Rise bet while it is switched off'
);
select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', 1, gen_random_uuid()) $$,
  'PT409', 'Royal Wheel is closed', 'no Royal Wheel bet while it is switched off'
);
select is((select open from public.get_casino_demo_rise_terms()), false, 'the Rise screen is told it is closed');

select pg_temp.owner();
select public.admin_set_casino_game('rise', true, 'Opening the demo', gen_random_uuid());
select public.admin_set_casino_game('wheel', true, 'Opening the demo', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));

-- Terms --------------------------------------------------------------------------------------

select results_eq(
  $$ select open, house_edge, min_target, max_target, default_target, min_bet from public.get_casino_demo_rise_terms() $$,
  $$ values (true, '5', '1.01', '50', '2.375', '0.1') $$,
  'Crown Rise: targets 1.01 to 50, the default 2.375 is the 40% chance'
);
select results_eq(
  $$ select open, segments, win_chance from public.get_casino_demo_wheel_terms() $$,
  $$ values (true, array['2.375', '0', '2.375', '0', '0'], '40') $$,
  'the default wheel: 5 segments, two at 2.375x, a 40% chance'
);
select is(
  (select sum(m) / count(*) from public.casino_wheel_tables w, unnest(w.segments) m where w.id = 1),
  0.95::numeric, 'and it returns exactly 95%'
);

-- Crown Rise ---------------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.play_casino_demo_rise('1', '1', gen_random_uuid()) $$,
  '22023', 'The target is 1.01 to 50 with up to 6 decimals', 'a target of 1x is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_rise('1', '50.01', gen_random_uuid()) $$,
  '22023', 'The target is 1.01 to 50 with up to 6 decimals', 'a target above 50x is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_rise('1', '2.0000001', gen_random_uuid()) $$,
  '22023', 'The target is 1.01 to 50 with up to 6 decimals', 'a target with 7 decimals is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_rise('1', 'two', gen_random_uuid()) $$,
  '22023', 'The target is 1.01 to 50 with up to 6 decimals', 'a target that is not a number is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_rise('5000', '2', gen_random_uuid()) $$,
  '22023', 'Not enough chips', 'a bet above the chips is refused'
);
select is(
  (select count(*)::integer from public.casino_demo_rounds where user_id = pg_temp.u('a1')), 0,
  'no refused bet left a round'
);

create temporary table r1 as
  select * from public.play_casino_demo_rise('10', '2.375', '22222222-2222-4222-8222-222222222222');
select results_eq(
  $$ select game, bet, multiplier, rise_target, win_chance from public.casino_demo_rounds
     where id = (select round_id from r1) $$,
  $$ values ('rise', 10::numeric(20, 6), 2.375::numeric(20, 6), 2.375::numeric(20, 6), 40::numeric(20, 6)) $$,
  'a Rise round keeps its bet, target and the 40% chance'
);
select is(
  (select chips from r1),
  (1000 - 10 + (select payout::numeric from r1))::numeric(20, 6)::text,
  'the chips move by the payout less the bet'
);
select is(
  (select round_id from public.play_casino_demo_rise('99', '9', '22222222-2222-4222-8222-222222222222')),
  (select round_id from r1), 'the same request id returns the same round'
);
select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', 1, '22222222-2222-4222-8222-222222222222') $$,
  '22023', 'This request id was already used', 'a request id of another game is refused'
);

do $$
begin
  for i in 1..300 loop
    perform public.play_casino_demo_rise('1', '2.375', gen_random_uuid());
  end loop;
end;
$$;

select ok(
  (select bool_or(won) and bool_or(not won) from public.casino_demo_rounds where game = 'rise'),
  'over 300 Rise rounds there are wins and losses'
);
select is_empty(
  $$ select id from public.casino_demo_rounds
     where game = 'rise' and payout <> case when won then round(bet * rise_target, 6) else 0 end $$,
  'every Rise payout is the bet times the target, rounded to 6 decimals'
);

-- Royal Wheel --------------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', 999, gen_random_uuid()) $$,
  '22023', 'This wheel is not available', 'a table that does not exist is refused'
);
insert into public.casino_wheel_tables (segments) values ('{2, 0}');
select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', (select id from public.casino_wheel_tables where segments = '{2, 0}'), gen_random_uuid()) $$,
  '22023', 'This wheel is not available', 'a table returning 100% does not match the 5% edge and is refused'
);
-- 100 segments returning exactly 95%, one of them at 60x.
insert into public.casino_wheel_tables (segments)
  select array[60, 35]::numeric[] || array_fill(0::numeric, array[98]);
select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', (select max(id) from public.casino_wheel_tables), gen_random_uuid()) $$,
  '22023', 'This wheel is not available', 'a segment above 50x is refused even at the right return'
);
select is(
  (select array_agg(table_id) from public.get_casino_demo_wheel_terms()), array[1::bigint],
  'the screen lists only tables that match the terms'
);
select throws_ok(
  $$ update public.casino_wheel_tables set segments = '{4.75, 0, 0, 0, 0}' where id = 1 $$,
  '42501', 'A wheel table never changes; add a new one', 'a table''s segments never change'
);
select throws_ok(
  $$ delete from public.casino_wheel_tables where segments = '{2, 0}' $$,
  '42501', 'A wheel table never changes; add a new one', 'a table is never deleted'
);

create temporary table w1 as
  select * from public.play_casino_demo_wheel('10', 1, '33333333-3333-4333-8333-333333333333');
select ok(
  (select segment between 0 and 4 and multiplier in ('2.375000', '0.000000') from w1),
  'a Wheel round lands on one of the 5 segments'
);
select is(
  (select round_id from public.play_casino_demo_wheel('1', 1, '33333333-3333-4333-8333-333333333333')),
  (select round_id from w1), 'the same request id returns the same Wheel round'
);

do $$
begin
  for i in 1..300 loop
    perform public.play_casino_demo_wheel('1', 1, gen_random_uuid());
  end loop;
end;
$$;

select ok(
  (select bool_or(won) and bool_or(not won) from public.casino_demo_rounds where game = 'wheel'),
  'over 300 Wheel rounds there are wins and losses'
);
select is_empty(
  $$ select r.id from public.casino_demo_rounds r join public.casino_wheel_tables w on w.id = r.wheel_table_id
     where r.game = 'wheel'
       and (r.multiplier <> w.segments[r.wheel_segment + 1] or r.payout <> round(r.bet * r.multiplier, 6)) $$,
  'every Wheel payout is the bet times the segment it landed on'
);

-- The whole history --------------------------------------------------------------------------

select is(
  (select chips::numeric from public.get_my_casino_demo_wallet()),
  1000 + (select sum(payout - bet) from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  'the chips are the start plus every round of both games'
);
select is_empty($$ select private.casino_demo_problems() $$, 'the chips match their history, one movement per round');
select is(
  (select count(*) from public.ledger_transactions), (select n from ledger_before),
  'no real ledger movement'
);
select is(
  (select count(*)::bigint from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  (select max(nonce) + 1 from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  'both games share the pair: each round took the next nonce'
);

-- Checking rounds against the revealed seed --------------------------------------------------

select public.rotate_my_casino_seed('demo', 'second seed');

select is_empty(
  $$ select r.id from public.casino_demo_rounds r join private.casino_seeds s on s.id = r.seed_id
     where r.game = 'rise'
       and (r.rise_stop <> private.casino_rise_stop(
              private.casino_draw(s.revealed_server_seed, s.client_seed, r.nonce), r.rise_edge)
         or r.won <> private.casino_rise_wins(
              private.casino_draw(s.revealed_server_seed, s.client_seed, r.nonce), r.rise_edge,
                                              r.rise_target)) $$,
  'every Rise round checks out against the revealed server seed'
);
select is_empty(
  $$ select r.id from public.casino_demo_rounds r join private.casino_seeds s on s.id = r.seed_id
     where r.game = 'wheel'
       and r.wheel_segment <> private.casino_wheel_segment(
             private.casino_draw(s.revealed_server_seed, s.client_seed, r.nonce), 5) $$,
  'every Wheel round checks out against the revealed server seed'
);
select results_eq(
  $$ select game, rise_target, rise_stop is not null, rise_edge, wheel_segments
     from public.get_my_casino_demo_rounds(1, (select round_id from r1) + 1)
     union all
     select game, rise_target, rise_stop is not null, rise_edge, wheel_segments
     from public.get_my_casino_demo_rounds(1, (select round_id from w1) + 1) $$,
  $$ values ('rise', '2.375000', true, '5', null::text[]),
            ('wheel', null, false, null, array['2.375', '0', '2.375', '0', '0']) $$,
  'the history carries what each game needs for checking'
);

-- Switches and history -----------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_casino_game('wheel', false, 'Closing the wheel', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select * from public.play_casino_demo_wheel('1', 1, gen_random_uuid()) $$,
  'PT409', 'Royal Wheel is closed', 'switching the Wheel off stops its bets'
);
select lives_ok(
  $$ select * from public.play_casino_demo_rise('1', '2', gen_random_uuid()) $$,
  'and Crown Rise goes on'
);
select throws_ok(
  $$ update public.casino_demo_rounds set rise_stop = 0 where game = 'rise' $$,
  '42501', 'casino_demo_rounds is append-only', 'a Rise round cannot be changed'
);

select * from finish();
rollback;
