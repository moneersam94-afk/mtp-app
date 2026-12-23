begin;

create extension if not exists pgtap with schema extensions;

select plan(99);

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
  select ('00000000-0000-4000-8000-0000000c0a' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10)
$$;
create function pg_temp.staff() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f1'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.bal(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user || ':' || p_amount, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- The result (0 to 9999) of the person's next real Crown Roll, read from their active pair. Only
-- the test can do this: it runs as the database owner. Starts a pair when there is none.
create function pg_temp.next_result(p_user uuid) returns integer language plpgsql as $$
declare
  pair private.casino_seeds;
  seed text;
begin
  select * into pair from private.casino_seeds s where s.user_id = p_user and s.space = 'real' and s.revealed_at is null;
  if not found then
    perform pg_temp.as_user(p_user);
    perform public.rotate_my_casino_seed('real', 'test-client-seed');
    select * into pair from private.casino_seeds s where s.user_id = p_user and s.space = 'real' and s.revealed_at is null;
  end if;
  select d.decrypted_secret into seed from vault.decrypted_secrets d where d.id = pair.server_seed_secret;
  return private.casino_roll_result(private.casino_draw(seed, pair.client_seed, pair.next_nonce));
end;
$$;

-- A Crown Roll bet at a 50% chance (1.9x) that wins or loses for sure: the side is picked from
-- the next result. Runs as the person.
create function pg_temp.roll(p_user uuid, p_bet text, p_win boolean, p_request uuid default gen_random_uuid())
returns table (round_id bigint, won boolean, payout text, balance text)
language plpgsql as $$
declare
  r integer := pg_temp.next_result(p_user);
  over boolean := (r >= 5000) = p_win;
begin
  perform pg_temp.as_user(p_user);
  return query select g.round_id, g.won, g.payout, g.balance
  from public.play_casino_real_roll(p_bet, case when over then 4999 else 5000 end, over, p_request) g;
end;
$$;

-- Two wins, then a loss and a win in turn (11 wins in 20), so the player's daily loss never nears
-- V3 and the house's never nears C8. Returns how many were placed.
create function pg_temp.alternate(p_user uuid, p_bet text, p_count integer) returns integer language plpgsql as $$
begin
  for i in 1..p_count loop
    perform pg_temp.roll(p_user, p_bet, i = 1 or i % 2 = 0);
  end loop;
  return p_count;
end;
$$;

-- Accepts the risk text as the person.
create function pg_temp.accept(p_user uuid) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  perform public.accept_casino_disclosure(1);
end;
$$;

-- Winning bets until real bets pause, at most p_max. Returns how many were placed.
create function pg_temp.win_until_paused(p_user uuid, p_bet text, p_max integer) returns integer language plpgsql as $$
declare
  placed integer := 0;
begin
  while placed < p_max and (select real_paused_at from public.casino_state where id) is null loop
    perform pg_temp.roll(p_user, p_bet, true);
    placed := placed + 1;
  end loop;
  return placed;
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-real-owner@example.test'),
  (pg_temp.u('f1'), 'casino-real-staff@example.test'),
  (pg_temp.u('a1'), 'casino-real-a1@example.test'),
  (pg_temp.u('a2'), 'casino-real-a2@example.test'),
  (pg_temp.u('a3'), 'casino-real-a3@example.test'),
  (pg_temp.u('a4'), 'casino-real-a4@example.test'),
  (pg_temp.u('a5'), 'casino-real-a5@example.test'),
  (pg_temp.u('a6'), 'casino-real-a6@example.test'),
  (pg_temp.u('a7'), 'casino-real-a7@example.test'),
  (pg_temp.u('a8'), 'casino-real-a8@example.test'),
  (pg_temp.u('a9'), 'casino-real-a9@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
insert into public.roles (key, description, is_active) values ('casino_staff', 'Test staff.', true);
insert into public.role_permissions (role_key, permission_key) values ('casino_staff', 'casino.manage');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('f1'), 'casino_staff');

-- Approved identities: a2 has none; a3 turns 18 tomorrow; a4 lives in a country not offered.
insert into public.kyc_status (user_id, status)
select pg_temp.u(n), 'approved' from unnest(array['a1', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']) n;
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
select pg_temp.u(n), gen_random_uuid(), gen_random_uuid(), 'passport', 'Player ' || n,
  case when n = 'a3' then (now() at time zone 'UTC')::date - interval '18 years' + interval '1 day' else '1990-01-01' end,
  case when n = 'a4' then 'XX' else 'JO' end, 'AB' || upper(right(n, 2)), sha256(convert_to(n, 'UTF8')), 'approved', now(),
  pg_temp.u('f0')
from unnest(array['a1', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']) n;

-- The ledger --------------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.ledger_accounts where code = 'casino'),
  (select count(*)::integer from public.profiles),
  'every account has a casino balance'
);
select results_eq(
  $$ select kind, non_negative, balance from public.ledger_accounts where code = 'casino_reserve' $$,
  $$ values ('equity'::text, true, 0::numeric(20, 6)) $$,
  'the casino reserve is equity that can never go below zero, and starts empty'
);

-- Closed until every value exists ----------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select open, closed_reason from public.get_my_casino_real_status() $$,
  $$ values (false, 'real_off'::text) $$, 'real money starts closed'
);
select throws_ok($$ select public.transfer_to_casino('1', gen_random_uuid()) $$,
  'PT503', 'This feature is not available yet', 'nothing moves in before the values exist');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.user_daily_bet_limit', '"20000"', now(), 'Test values', gen_random_uuid()),
  ('casino.user_daily_loss_limit', '"1500"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.rtp_alert_drift_percent', '"1"', now(), 'Test values', gen_random_uuid()),
  ('casino.limit_raise_wait', '"P1D"', now(), 'Test values', gen_random_uuid()),
  ('casino.reality_check_interval', '"PT1H"', now(), 'Test values', gen_random_uuid()),
  ('casino.correction_window', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('casino.break_periods', '["P1D", "P7D"]', now(), 'Test values', gen_random_uuid()),
  ('casino.exclusion_periods', '["P180D", "permanent"]', now(), 'Test values', gen_random_uuid()),
  ('casino.session_gap', '"PT30M"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_chips', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_reset_period', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('casino.real_age_min', '"18"', now(), 'Test values', gen_random_uuid()),
  ('casino.real_allowed_countries', '["JO"]', now(), 'Test values', gen_random_uuid()),
  -- Low thresholds, so a few rounds reach them: alert at 0.5%, pause at 1% (C7, C8).
  ('casino.reserve_alert_drop_percent', '"0.5"', now(), 'Test values', gen_random_uuid()),
  ('casino.reserve_pause_drop_percent', '"1"', now(), 'Test values', gen_random_uuid());

-- The owner's switch -------------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_casino_game('roll', true, 'Opening Crown Roll', gen_random_uuid());
select public.admin_set_casino_game('rise', true, 'Opening Crown Rise', gen_random_uuid());
select public.admin_set_casino_game('wheel', true, 'Opening the Royal Wheel', gen_random_uuid());

select throws_ok($$ select public.admin_set_casino_real(true, 'Opening real money', gen_random_uuid()) $$,
  'PT503', 'Real money cannot be switched on yet', 'not without a risk text and a funded reserve');
select is(array(select private.casino_real_missing() order by 1), array['disclosure', 'reserve'],
  'what is missing is the risk text and the reserve');

select pg_temp.staff();
select throws_ok($$ select public.admin_set_casino_real(true, 'Opening real money', gen_random_uuid()) $$,
  '42501', 'Only the owner can do this', 'casino.manage alone cannot switch real money on');

select pg_temp.owner();
select is(public.admin_publish_casino_disclosure(
  'نص المخاطر للكازينو بالمال الحقيقي للاختبار', 'The real-money casino risk text for the test.',
  'Publishing the lawyer''s text', gen_random_uuid()), 1, 'the risk text is published as version 1');

select is(public.admin_fund_casino_reserve('200000', 'Funding the reserve', '7a000000-0000-4000-8000-0000000c0a01'),
  public.admin_fund_casino_reserve('200000', 'Funding the reserve', '7a000000-0000-4000-8000-0000000c0a01'),
  'funding twice with one request id posts once');
select is(pg_temp.bal('casino_reserve'), 200000::numeric, 'the reserve holds 200000');
select is((select count(*)::integer from public.casino_actions where action = 'reserve_funded'), 1,
  'and the funding is recorded once');

select lives_ok($$ select public.admin_set_casino_real(true, 'Opening real money', gen_random_uuid()) $$,
  'the owner switches real money on');
select is((select real_on from public.casino_state where id), true, 'real money is on');

-- Eligibility --------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a2'));
select is((select blockers from public.get_my_casino_real_status()), array['kyc', 'country', 'age', 'acknowledgement'],
  'without KYC nothing else can be checked');
select pg_temp.as_user(pg_temp.u('a3'));
select is((select blockers from public.get_my_casino_real_status()), array['age', 'acknowledgement'],
  'under the minimum age by one day');
select pg_temp.as_user(pg_temp.u('a4'));
select is((select blockers from public.get_my_casino_real_status()), array['country', 'acknowledgement'],
  'a country of residence not offered');
select pg_temp.as_user(pg_temp.u('a1'));
select is((select blockers from public.get_my_casino_real_status()), array['acknowledgement'],
  'only the risk text is left');
select throws_ok($$ select public.accept_casino_disclosure(2) $$,
  'PT409', 'Only the latest text can be accepted', 'only the latest text can be accepted');
select isnt(public.accept_casino_disclosure(1), null, 'the person accepts the risk text');
select results_eq(
  $$ select open, closed_reason, open_games, blockers from public.get_my_casino_real_status() $$,
  $$ values (true, null::text, array['rise', 'roll', 'wheel'], '{}'::text[]) $$, 'and may play'
);
select set_config('request.headers', '{"cf-ipcountry": "xx"}', true);
select is((select blockers from public.get_my_casino_real_status()), array['connection'],
  'a known country of connection must be offered too');
select set_config('request.headers', '', true);

select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(u, '10000'), pg_temp.accept(u)
from unnest(array[pg_temp.u('a6'), pg_temp.u('a7'), pg_temp.u('a8'), pg_temp.u('a9')]) u;

select pg_temp.as_user(pg_temp.u('a2'));
select pg_temp.fund(pg_temp.u('a2'), '100');
select throws_ok($$ select public.transfer_to_casino('10', gen_random_uuid()) $$,
  'PT409', 'You cannot use the real-money casino yet', 'a person who is not eligible moves nothing in');

-- Moving money -------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select casino, available from public.transfer_to_casino('300', '7a000000-0000-4000-8000-0000000c0a02') $$,
  $$ values ('300.000000'::text, '700.000000'::text) $$, 'available -> casino'
);
select is(
  (select transaction_id from public.transfer_to_casino('300', '7a000000-0000-4000-8000-0000000c0a02')),
  (select id from public.ledger_transactions where idempotency_key = 'casino-in:' || pg_temp.u('a1') || ':7a000000-0000-4000-8000-0000000c0a02'),
  'the same request returns the same transaction'
);
select is(pg_temp.bal('casino', pg_temp.u('a1')), 300::numeric, 'and moves nothing twice');
select throws_ok($$ select public.transfer_to_casino('800', gen_random_uuid()) $$,
  '22023', 'Not enough available balance', 'not more than what is available');
select results_eq(
  $$ select casino, available from public.transfer_from_casino('50', gen_random_uuid()) $$,
  $$ values ('250.000000'::text, '750.000000'::text) $$, 'casino -> available'
);
select throws_ok($$ select public.transfer_from_casino('1000', gen_random_uuid()) $$,
  '22023', 'Not enough in the casino', 'not more than what is in the casino');

-- Transfer limits ----------------------------------------------------------------------------

select is(public.set_my_casino_money_limit('transfer_day', '400', gen_random_uuid()), now(),
  'a first transfer limit applies at once');
select throws_ok($$ select public.transfer_to_casino('150', gen_random_uuid()) $$,
  'PT409', 'This is above your day transfer limit', '300 today plus 150 is above 400');
select lives_ok($$ select public.transfer_to_casino('100', gen_random_uuid()) $$, '300 plus 100 is exactly 400');
select is(public.set_my_casino_money_limit('transfer_day', '1000', gen_random_uuid()), now() + interval '1 day',
  'a higher limit waits one day (V7)');
select throws_ok($$ select public.transfer_to_casino('1', gen_random_uuid()) $$,
  'PT409', 'This is above your day transfer limit', 'so 400 still holds today');
select results_eq(
  $$ select amount, pending_amount, pending_removal, used from public.get_my_casino_money_limits() where kind = 'transfer_day' $$,
  $$ values ('400.000000'::text, '1000.000000'::text, false, '400.000000'::text) $$,
  'the screen shows the limit, the raise waiting and what is used'
);
select throws_ok($$ select public.set_my_casino_money_limit('transfer_year', '1', gen_random_uuid()) $$,
  '22023', 'Unknown limit', 'only the known limits');

-- Real bets ----------------------------------------------------------------------------------

select results_eq(
  $$ select won, payout, balance from pg_temp.roll(pg_temp.u('a1'), '10', true, '7a000000-0000-4000-8000-0000000c0a03') $$,
  $$ values (true, '19.000000'::text, '359.000000'::text) $$, 'a win pays 10 x 1.9 from the reserve'
);
select is(pg_temp.bal('casino_reserve'), 199991::numeric, 'the reserve paid the net 9');
select results_eq(
  $$ select won, payout, balance from pg_temp.roll(pg_temp.u('a1'), '10', false) $$,
  $$ values (false, '0.000000'::text, '349.000000'::text) $$, 'a loss goes to the reserve'
);
select is(pg_temp.bal('casino_reserve'), 200001::numeric, 'the reserve took the 10');
select is(
  (select round_id from public.play_casino_real_roll('10', 5000, false, '7a000000-0000-4000-8000-0000000c0a03')),
  (select id from public.casino_rounds where request_id = '7a000000-0000-4000-8000-0000000c0a03'),
  'the same request id returns the same round'
);
select is(pg_temp.bal('casino', pg_temp.u('a1')), 349::numeric, 'and plays nothing twice');
select is((select count(*)::integer from public.casino_rounds where user_id = pg_temp.u('a1')), 2, 'two rounds');
select is(
  (select count(*)::integer from public.casino_rounds r join public.ledger_transactions t on t.id = r.ledger_transaction_id
   where r.user_id = pg_temp.u('a1') and t.type = 'casino_round'),
  2, 'each settled by one ledger transaction'
);
select throws_ok($$ select public.play_casino_real_roll('0.05', 5000, false, gen_random_uuid()) $$,
  '22023', 'The bet is at least 0.1 with up to 6 decimals', 'the smallest bet is C5');
select throws_ok($$ select public.play_casino_real_roll('500', 5000, false, gen_random_uuid()) $$,
  '22023', 'Not enough in the casino', 'not more than the casino balance');

select lives_ok($$ select public.play_casino_real_rise('1', '2', gen_random_uuid()) $$, 'Crown Rise takes a real bet');
select lives_ok($$ select public.play_casino_real_wheel('1',
  (select id from public.casino_wheel_tables where segments = '{2.375, 0, 2.375, 0, 0}'), gen_random_uuid()) $$,
  'the Royal Wheel takes a real bet');
select is(
  pg_temp.bal('casino', pg_temp.u('a1')),
  349 + (select sum(payout - bet) from public.casino_rounds where user_id = pg_temp.u('a1') and game <> 'roll'),
  'each result is in the casino balance'
);
select is((select count(*)::integer from public.casino_demo_rounds), 0, 'and nothing is written to the demo');

-- What the reserve can pay (C4, C6) ----------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a6'));
select lives_ok($$ select public.transfer_to_casino('3000', gen_random_uuid()) $$, 'a6 moves 3000 in');
select throws_ok($$ select public.play_casino_real_roll('1100', 5000, false, gen_random_uuid()) $$,
  'PT409', 'This bet could pay more than the casino can pay now', '1100 x 1.9 = 2090 is above 1% of the reserve');
select results_eq(
  $$ select won, balance from pg_temp.roll(pg_temp.u('a6'), '1000', true) $$,
  $$ values (true, '3900.000000'::text) $$, '1000 x 1.9 = 1900 is within it'
);

-- Switches -----------------------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_casino_game('rise', false, 'Closing Crown Rise', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select public.play_casino_real_rise('1', '2', gen_random_uuid()) $$,
  'PT409', 'Real bets are closed', 'a game switched off takes no real bet');
select pg_temp.owner();
select public.admin_set_casino_kill(true, 'Stopping the casino', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select public.play_casino_real_roll('1', 5000, false, gen_random_uuid()) $$,
  'PT409', 'Real bets are closed', 'the kill switch stops real bets');
select throws_ok($$ select public.transfer_to_casino('1', gen_random_uuid()) $$,
  'PT409', 'The casino is closed', 'and moving money in');
select lives_ok($$ select public.transfer_from_casino('1', gen_random_uuid()) $$, 'but never moving money out');
select pg_temp.owner();
select public.admin_set_casino_kill(false, 'Restarting the casino', gen_random_uuid());

-- The platform's daily caps (V2, V3) ---------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a8'));
select public.transfer_to_casino('2000', gen_random_uuid());
select pg_temp.roll(pg_temp.u('a8'), '500', false) from generate_series(1, 3);
select pg_temp.as_user(pg_temp.u('a8'));
select throws_ok($$ select public.play_casino_real_roll('500', 5000, false, gen_random_uuid()) $$,
  'PT409', 'This is above the daily loss limit', 'after losing 1500 today, a bet that could lose 500 more is refused (V3)');

select pg_temp.as_user(pg_temp.u('a7'));
select public.transfer_to_casino('3000', gen_random_uuid());
select is(pg_temp.alternate(pg_temp.u('a7'), '1000', 20), 20, '20 bets of 1000 reach the daily bet limit of 20000');
select pg_temp.as_user(pg_temp.u('a7'));
select throws_ok($$ select public.play_casino_real_roll('1000', 5000, false, gen_random_uuid()) $$,
  'PT409', 'This is above the daily bet limit', 'the next bet is refused (V2)');

-- The person's own loss limit ----------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a9'));
select public.transfer_to_casino('100', gen_random_uuid());
select is(public.set_my_casino_money_limit('loss_day', '25', gen_random_uuid()), now(), 'a loss limit applies at once');
select pg_temp.roll(pg_temp.u('a9'), '10', false) from generate_series(1, 2);
select pg_temp.as_user(pg_temp.u('a9'));
select throws_ok($$ select public.play_casino_real_roll('10', 5000, false, gen_random_uuid()) $$,
  'PT409', 'This is above your day loss limit', 'after losing 20, a bet that could lose 10 more is above 25');
select lives_ok($$ select pg_temp.roll(pg_temp.u('a9'), '5', false) $$, 'a bet of 5 fits exactly');
select is(public.set_my_casino_money_limit('loss_day', null, gen_random_uuid()), now() + interval '1 day',
  'removing it waits one day');

-- The reserve watch (C7, C8) -----------------------------------------------------------------

select pg_temp.owner();
select throws_like($$ select public.admin_withdraw_casino_reserve('10000000', 'Too much', gen_random_uuid()) $$,
  'The casino reserve holds %', 'the reserve never goes below zero');
select lives_ok($$ select public.admin_withdraw_casino_reserve('100', 'Taking some back', gen_random_uuid()) $$,
  'part of the reserve goes back to owner capital');
select is((select real_paused_at from public.casino_state where id), null, 'a withdrawal is not a drop');

select cmp_ok(pg_temp.win_until_paused(pg_temp.u('a6'), '1000', 12), '<', 12,
  'enough house losses in a day pause real bets');
select isnt((select real_paused_at from public.casino_state where id), null, 'real bets are paused');
select is(
  (select count(*)::integer from public.casino_actions where action = 'real_paused' and actor is null), 1,
  'the pause is recorded, by nobody'
);
select is(
  (select array_agg(distinct split_part(dedupe_key, ':', 3) order by split_part(dedupe_key, ':', 3))
   from public.notification_outbox where event = 'admin.casino_reserve' and user_id = pg_temp.u('f0')),
  array['alert', 'pause'], 'the owner was alerted at C7 and at the pause'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'admin.casino_reserve' and user_id = pg_temp.u('f1')),
  2, 'and so was the staff with casino.manage'
);
select pg_temp.as_user(pg_temp.u('a6'));
select throws_ok($$ select public.play_casino_real_roll('1', 5000, false, gen_random_uuid()) $$,
  'PT409', 'Real bets are closed', 'no real bet while paused');
select is((select closed_reason from public.get_my_casino_real_status()), 'paused', 'the screen says why');
select lives_ok($$ select public.transfer_from_casino('1', gen_random_uuid()) $$, 'money still moves out');

select pg_temp.staff();
select throws_ok($$ select public.admin_resume_casino_real('Reviewed', gen_random_uuid()) $$,
  '42501', 'Only the owner can do this', 'only the owner resumes');
select pg_temp.owner();
select lives_ok($$ select public.admin_resume_casino_real('Reviewed the day', gen_random_uuid()) $$, 'the owner resumes');
select is((select real_paused_at from public.casino_state where id), null, 'real bets are open again');
select lives_ok($$ select pg_temp.roll(pg_temp.u('a6'), '1000', false) $$, 'and taken');

-- Locks --------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select public.start_my_casino_block('break', 'P1D', gen_random_uuid());
select throws_ok($$ select public.play_casino_real_roll('1', 5000, false, gen_random_uuid()) $$,
  'PT409', 'The casino is locked for you', 'a break stops real bets');
select is((select blockers from public.get_my_casino_real_status()), array['locked'], 'the screen says why');
select lives_ok($$ select public.transfer_from_casino('1', gen_random_uuid()) $$, 'money still moves out');

-- Off ----------------------------------------------------------------------------------------

select pg_temp.owner();
select lives_ok($$ select public.admin_set_casino_real(false, 'Closing real money', gen_random_uuid()) $$,
  'the owner switches real money off');
select pg_temp.as_user(pg_temp.u('a6'));
select is((select closed_reason from public.get_my_casino_real_status()), 'real_off', 'real money is closed');
select lives_ok($$ select public.transfer_from_casino('1', gen_random_uuid()) $$, 'money still moves out');

-- What must always be true -------------------------------------------------------------------

select is_empty($$ select private.casino_real_problems() $$, 'every round agrees with the ledger');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');
select is(
  (select sum(bet - payout) from public.casino_rounds),
  (select -sum(e.amount) from public.ledger_entries e join public.ledger_transactions t on t.id = e.transaction_id
   where t.type = 'casino_round' and e.account_id = private.ledger_account('casino_reserve')),
  'the bets less the payouts are exactly what the reserve kept'
);
select cmp_ok(pg_temp.bal('casino_reserve'), '>=', 0::numeric, 'the reserve is not below zero');
select is(
  pg_temp.bal('casino_reserve'),
  200000 - 100 + (select sum(bet - payout) from public.casino_rounds),
  'the reserve is the funding, less the withdrawal, plus the house result'
);
select is((select min(balance) from public.ledger_accounts where code = 'casino'), 0::numeric(20, 6),
  'no casino balance is below zero');
select pg_temp.as_user(pg_temp.u('a1'));
select is((select casino from public.get_my_balances()), pg_temp.bal('casino', pg_temp.u('a1'))::text,
  'the wallet shows the casino balance');
select is((select total from public.get_my_balances()),
  (select sum(balance)::numeric(20, 6)::text from public.ledger_accounts
   where owner_id = pg_temp.u('a1') and code in ('available', 'in_trades', 'in_positions', 'casino', 'pending_withdrawal')),
  'and counts it in the total');
select is((private.house_daily_check()).user_balances,
  (select sum(balance) from public.ledger_accounts where owner_id is not null
     and code in ('available', 'in_trades', 'in_positions', 'casino', 'pending_withdrawal', 'pending_rewards')),
  'the daily segregation check counts the casino balances');

select ok(not has_function_privilege('anon', 'public.play_casino_real_roll(text, integer, boolean, uuid)', 'execute'),
  'a visitor cannot bet');
select ok(not has_function_privilege('authenticated', 'private.casino_real_settle(uuid, uuid, numeric, numeric)', 'execute'),
  'nobody calls the settling step directly');

-- 5c-5c: what the real casino screens read.
select pg_temp.as_user(pg_temp.u('a1'));
select is((select session_result_real from public.get_my_casino_safety()),
  (select coalesce(sum(r.payout - r.bet), 0)::numeric(20, 6)::text from public.casino_rounds r
   where r.user_id = pg_temp.u('a1') and r.created_at >= (select max(s.started_at) from public.casino_sessions s
                                                          where s.user_id = pg_temp.u('a1'))),
  'the reminder shows the real session result in USDT');
select is((select session_result from public.get_my_casino_safety()), '0.000000',
  'and the demo result stays apart: real rounds are not counted as chips');
-- A demo-only value goes missing: the real casino still reads its terms.
insert into public.settings (key, category, value_type, description)
values ('casino.zz_demo_only', 'casino', 'boolean', 'test value');
insert into public.feature_requirements (feature, setting_key) values ('casino_demo', 'casino.zz_demo_only');
select lives_ok($$ select * from public.get_casino_demo_roll_terms() $$,
  'the game terms open when only real money has all its values');
insert into public.feature_requirements (feature, setting_key) values ('casino_real', 'casino.zz_demo_only');
select throws_ok($$ select * from public.get_my_casino_safety() $$, 'PT503', null,
  'and stay closed when neither space has them');

select * from finish();
rollback;
