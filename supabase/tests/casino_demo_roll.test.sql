begin;

create extension if not exists pgtap with schema extensions;

select plan(46);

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
  select ('00000000-0000-4000-8000-0000000c06' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-demo-owner@example.test'),
  (pg_temp.u('a1'), 'casino-demo-a1@example.test'),
  (pg_temp.u('a2'), 'casino-demo-a2@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

create temporary table ledger_before as select count(*) as n from public.ledger_transactions;

-- Closed until the owner sets the values and switches the game on -------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select * from public.get_my_casino_demo_wallet() $$,
  'PT503', 'This feature is not available yet', 'the demo casino stays closed until its values are set'
);

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"310"', now(), 'Test values', gen_random_uuid()),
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
insert into public.casino_age_confirmations (user_id, min_age) values (pg_temp.u('a1'), 18), (pg_temp.u('a2'), 18);

select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 4000, false, gen_random_uuid()) $$,
  'PT409', 'Crown Roll is closed', 'no bet while Crown Roll is switched off'
);

select pg_temp.owner();
select public.admin_set_casino_game('roll', true, 'Opening the demo', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));

select results_eq(
  $$ select open, house_edge, max_multiplier, min_chance, max_chance, default_chance, min_bet
     from public.get_casino_demo_roll_terms() $$,
  $$ values (true, '5', '50', '1.9', '95', '40', '0.1') $$,
  'the screen gets the approved terms and the smallest chance, 1.9%'
);

-- Chips ------------------------------------------------------------------------------------

select results_eq(
  $$ select chips, starting_chips from public.get_my_casino_demo_wallet() $$,
  $$ values ('1000.000000', '1000.000000') $$,
  'a first visit gives the starting chips'
);
select is(
  (select count(*)::integer from public.casino_demo_transactions where user_id = pg_temp.u('a1') and kind = 'start'),
  1, 'the start is one movement'
);

-- What a bet must be ------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.play_casino_demo_roll('0.05', 4000, false, gen_random_uuid()) $$,
  '22023', null, 'a bet under the minimum is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('0.1000001', 4000, false, gen_random_uuid()) $$,
  '22023', null, 'a bet with more than 6 decimals is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('abc', 4000, false, gen_random_uuid()) $$,
  '22023', 'The bet is a number', 'a bet that is not a number is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1000.01', 4000, false, gen_random_uuid()) $$,
  '22023', 'Not enough chips', 'a bet above the chips is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 0, false, gen_random_uuid()) $$,
  '22023', 'The threshold is 0.01 to 99.98', 'a threshold of 0 is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 189, false, gen_random_uuid()) $$,
  '22023', null, 'a chance under 1.9% (above 50x) is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 9501, false, gen_random_uuid()) $$,
  '22023', null, 'a chance above the owner''s maximum is refused'
);
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 4000, false, null) $$,
  '22023', 'A request id is required', 'a bet needs a request id'
);
select lives_ok(
  $$ select * from public.play_casino_demo_roll('0.1', 190, false, gen_random_uuid()) $$,
  'the smallest chance, 1.9% at 50x, is allowed'
);

-- One round ----------------------------------------------------------------------------------

create temporary table r1 as
  select * from public.play_casino_demo_roll('10', 4000, false, '11111111-1111-4111-8111-111111111111');

select is((select win_chance from r1), '40.000000', 'under 40.00 is a 40% chance');
select is((select multiplier from r1), '2.375000', 'and pays 2.375x');
select ok((select won = (result < 4000) from r1), 'a win is a result under the threshold');
select is(
  (select payout::numeric from r1), (select case when won then 23.75 else 0 end from r1),
  'a win pays the bet times the multiplier, a loss pays nothing'
);

create temporary table r1_again as
  select * from public.play_casino_demo_roll('10', 4000, false, '11111111-1111-4111-8111-111111111111');
select is((select round_id from r1_again), (select round_id from r1), 'the same request plays once');
select is(
  (select count(*)::integer from public.casino_demo_rounds
   where user_id = pg_temp.u('a1') and request_id = '11111111-1111-4111-8111-111111111111'),
  1, 'and records one round'
);

create temporary table r2 as select * from public.play_casino_demo_roll('1', 5999, true, gen_random_uuid());
select is((select win_chance from r2), '40.000000', 'over 59.99 is a 40% chance too');
select ok((select won = (result > 5999) from r2), 'a win over is a result above the threshold');

-- Many rounds ------------------------------------------------------------------------------

do $$
begin
  for i in 1..300 loop
    perform public.play_casino_demo_roll('1', 4000, false, gen_random_uuid());
  end loop;
end;
$$;

select ok(
  (select bool_or(won) and bool_or(not won) from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  'over 300 rounds there are wins and losses'
);
select is_empty(
  $$ select id from public.casino_demo_rounds
     where payout <> case when won then round(bet * (95 / win_chance), 6) else 0 end $$,
  'every payout is the bet times 95 / chance, rounded to 6 decimals'
);
select is(
  (select chips::numeric from public.get_my_casino_demo_wallet()),
  1000 + (select sum(payout - bet) from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  'the chips are the start plus every round result'
);
select is_empty($$ select private.casino_demo_problems() $$, 'the chips match their history, one movement per round');
select is(
  (select count(*) from public.ledger_transactions), (select n from ledger_before),
  'no real ledger movement'
);
select is(
  (select count(*)::bigint from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  (select max(nonce) + 1 from public.casino_demo_rounds where user_id = pg_temp.u('a1')),
  'each round took the next nonce, none skipped or used twice'
);

-- Checking rounds against the revealed seed --------------------------------------------------

create temporary table rot as select * from public.rotate_my_casino_seed('demo', 'second seed');

select ok(
  (select bool_and(s.revealed_server_seed is not null) from public.casino_demo_rounds r
   join private.casino_seeds s on s.id = r.seed_id where r.user_id = pg_temp.u('a1')),
  'rotating reveals the server seed of every round played'
);
select is_empty(
  $$ select r.id from public.casino_demo_rounds r join private.casino_seeds s on s.id = r.seed_id
     where r.user_id = pg_temp.u('a1')
       and r.result <> private.casino_roll_result(private.casino_draw(s.revealed_server_seed, s.client_seed, r.nonce)) $$,
  'every round checks out against the revealed server seed'
);
select is(
  (select count(*)::integer from public.get_my_casino_demo_rounds(5) where server_seed is not null),
  5, 'the history shows the revealed seed for checking'
);

create temporary table r3 as select * from public.play_casino_demo_roll('1', 4000, false, gen_random_uuid());
select is((select seed_id from r3), (select new_id from rot), 'the next bet uses the new pair');
select is((select nonce from r3), 0::bigint, 'starting at nonce 0');

-- Another player -----------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a2'));
create temporary table r4 as select * from public.play_casino_demo_roll('1', 4000, false, gen_random_uuid());
select is(
  (select count(*)::integer from private.casino_seeds
   where user_id = pg_temp.u('a2') and space = 'demo' and revealed_at is null),
  1, 'a first bet starts a seed pair'
);
create temporary table r5 as
  select * from public.play_casino_demo_roll('1', 4000, false, '11111111-1111-4111-8111-111111111111');
select isnt((select round_id from r5), (select round_id from r1), 'another player''s request id is their own');
select is((select count(*)::integer from public.get_my_casino_demo_rounds(100)), 2, 'a player sees only their own rounds');

-- Switches -----------------------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_casino_kill(true, 'Stopping everything', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select * from public.play_casino_demo_roll('1', 4000, false, gen_random_uuid()) $$,
  'PT409', 'Crown Roll is closed', 'the kill switch stops bets'
);
select is(
  (select round_id from public.play_casino_demo_roll('10', 4000, false, '11111111-1111-4111-8111-111111111111')),
  (select round_id from r1), 'a request already played still answers while closed'
);
select is((select open from public.get_casino_demo_roll_terms()), false, 'and the screen is told the game is closed');
select pg_temp.owner();
select public.admin_set_casino_kill(false, 'Restarting', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));

-- Too fast: every round of this test shares the transaction time, so the limit of 310 a second
-- (304 rounds so far) is passed within the next few bets.
select throws_ok(
  $$ do $d$ begin
       for i in 1..20 loop perform public.play_casino_demo_roll('1', 4000, false, gen_random_uuid()); end loop;
     end $d$ $$,
  'PT429', 'Too many bets in one second', 'more bets a second than allowed are refused'
);

-- Reset --------------------------------------------------------------------------------------

select throws_ok(
  $$ select public.reset_my_casino_demo(gen_random_uuid()) $$,
  'PT409', null, 'no reset before the period ends'
);
update public.casino_demo_accounts set created_at = now() - interval '8 days' where user_id = pg_temp.u('a1');
select lives_ok($$ select public.reset_my_casino_demo(gen_random_uuid()) $$, 'a reset once the period has passed');
select is((select chips from public.get_my_casino_demo_wallet()), '1000.000000', 'puts the chips back to the start');
select is_empty($$ select private.casino_demo_problems() $$, 'and the chips still match their history');

-- History cannot change ----------------------------------------------------------------------

select throws_ok(
  $$ update public.casino_demo_rounds set payout = 0 $$,
  '42501', 'casino_demo_rounds is append-only', 'a round cannot be changed'
);
select throws_ok(
  $$ delete from public.casino_demo_transactions $$,
  '42501', 'casino_demo_transactions is append-only', 'a chips movement cannot be deleted'
);

select * from finish();
rollback;
