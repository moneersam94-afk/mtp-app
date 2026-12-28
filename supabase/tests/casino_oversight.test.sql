begin;

create extension if not exists pgtap with schema extensions;

select plan(57);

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
  select ('00000000-0000-4000-8000-0000000c0b' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10)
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

-- The result (0 to 9999) of the person's next real Crown Roll, read from their active pair.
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

-- A 50% Crown Roll bet (1.9x) that wins or loses for sure. Returns the round.
create function pg_temp.roll(p_user uuid, p_bet text, p_win boolean) returns bigint language plpgsql as $$
declare
  r integer := pg_temp.next_result(p_user);
  over boolean := (r >= 5000) = p_win;
begin
  perform pg_temp.as_user(p_user);
  return (select g.round_id from public.play_casino_real_roll(p_bet, case when over then 4999 else 5000 end, over,
    gen_random_uuid()) g);
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-oversight-owner@example.test'),
  (pg_temp.u('a1'), 'casino-oversight-a1@example.test'),
  (pg_temp.u('a2'), 'casino-oversight-a2@example.test'),
  (pg_temp.u('a3'), 'casino-oversight-a3@example.test'),
  (pg_temp.u('a4'), 'casino-oversight-a4@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

insert into public.kyc_status (user_id, status) values
  (pg_temp.u('a1'), 'approved'), (pg_temp.u('a2'), 'approved'), (pg_temp.u('a4'), 'approved');
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
select pg_temp.u(n), gen_random_uuid(), gen_random_uuid(), 'passport', 'Player ' || n, '1990-01-01', 'JO',
  'CD' || upper(right(n, 2)), sha256(convert_to('oversight-' || n, 'UTF8')), 'approved', now(), pg_temp.u('f0')
from unnest(array['a1', 'a2', 'a4']) n;

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.user_daily_bet_limit', '"unlimited"', now(), 'Test values', gen_random_uuid()),
  ('casino.user_daily_loss_limit', '"unlimited"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.rtp_alert_drift_percent', '"1"', now(), 'Test values', gen_random_uuid()),
  ('casino.limit_raise_wait', '"P1D"', now(), 'Test values', gen_random_uuid()),
  ('casino.reality_check_interval', '"PT1H"', now(), 'Test values', gen_random_uuid()),
  ('casino.correction_window', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('casino.break_periods', '["P1D"]', now(), 'Test values', gen_random_uuid()),
  ('casino.exclusion_periods', '["permanent"]', now(), 'Test values', gen_random_uuid()),
  ('casino.session_gap', '"PT30M"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_chips', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_reset_period', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('casino.real_age_min', '"18"', now(), 'Test values', gen_random_uuid()),
  ('casino.real_allowed_countries', '["JO"]', now(), 'Test values', gen_random_uuid());

select pg_temp.owner();
select public.admin_set_casino_game('roll', true, 'Opening Crown Roll', gen_random_uuid());
select public.admin_publish_casino_disclosure('نص المخاطر للكازينو بالمال الحقيقي للاختبار',
  'The real-money casino risk text for the test.', 'Publishing the text', gen_random_uuid());
select public.admin_fund_casino_reserve('100000', 'Funding the reserve', gen_random_uuid());
select public.admin_set_casino_real(true, 'Opening real money', gen_random_uuid());

select pg_temp.fund(pg_temp.u('a1'), '200');
select pg_temp.fund(pg_temp.u('a2'), '50');
select pg_temp.as_user(pg_temp.u('a1'));
select public.accept_casino_disclosure(1);
select public.transfer_to_casino('100', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a2'));
select public.accept_casino_disclosure(1);
select public.transfer_to_casino('50', gen_random_uuid());

create temporary table played (name text primary key, round_id bigint);
insert into played values
  ('a1_win', pg_temp.roll(pg_temp.u('a1'), '10', true)),
  ('a1_loss', pg_temp.roll(pg_temp.u('a1'), '10', false)),
  ('a2_win', pg_temp.roll(pg_temp.u('a2'), '40', true));
create function pg_temp.round(p_name text) returns bigint language sql as
  $$ select round_id from played where name = p_name $$;
-- a1: casino 100 + 9 - 10 = 99. a2: casino 50 + 36 = 86, available 0.

-- Monitoring -----------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select * from public.admin_get_casino_real_stats() $$,
  '42501', null, 'a player cannot read the casino figures');

select pg_temp.owner();
select results_eq(
  $$ select rounds, players, bet_total, paid_total, house_net, rtp_percent
     from public.admin_get_casino_real_stats() where game = 'roll' and period = 'today' $$,
  $$ values (3::bigint, 2::bigint, '60.000000', '95.000000', '-35.000000', '158.3333') $$,
  'Crown Roll today: three rounds by two players'
);
select is(
  (select rounds from public.admin_get_casino_real_stats() where game = 'wheel' and period = 'all'), 0::bigint,
  'a game not played shows zero'
);
select is((select count(*)::integer from public.admin_get_casino_real_stats()), 9, 'three games, three periods');

select results_eq(
  $$ select real_on, paused_at, missing, reserve, max_payout, funded_total, withdrawn_total, players_today,
            casino_balances, corrections_shortfall
     from public.admin_get_casino_real_overview() $$,
  $$ values (true, null::timestamptz, '{}'::text[], '99965.000000', '999.650000', '100000.000000', '0.000000',
             2::bigint, '185.000000', '0.000000') $$,
  'the overview: the reserve after the rounds, 1% of it, the funding, the players and their balances'
);
select is((select drop_today_percent from public.admin_get_casino_real_overview()), '0.04',
  'today''s drop is 35 of 100000');

select results_eq(
  $$ select round_id, game, bet, payout, net from public.admin_get_casino_top_wins(10) $$,
  $$ values (pg_temp.round('a2_win'), 'roll', '40.000000', '76.000000', '36.000000'),
            (pg_temp.round('a1_win'), 'roll', '10.000000', '19.000000', '9.000000') $$,
  'the biggest wins today, largest first; losses are not wins'
);
select throws_ok($$ select * from public.admin_get_casino_top_wins(0) $$,
  '22023', 'The limit is 1 to 100', 'the limit is checked');

select results_eq(
  $$ select user_id = pg_temp.u('a1'), game, bet, won, payout, server_seed is null, correction_id,
            correctable_until = created_at + interval '7 days'
     from public.admin_get_casino_round(pg_temp.round('a1_loss')) $$,
  $$ values (true, 'roll', '10.000000', false, '0.000000', true, null::bigint, true) $$,
  'one round in full: the seed stays hidden while the pair is active, and the correction deadline is V11'
);

-- Corrections ----------------------------------------------------------------------------------

select pg_temp.owner();
select throws_ok(
  $$ select public.admin_correct_casino_round(pg_temp.round('a1_loss'), '19', 'Wrong result', 'short', gen_random_uuid()) $$,
  '22023', 'The evidence needs 10 to 4000 characters', 'evidence is required'
);
select throws_ok(
  $$ select public.admin_correct_casino_round(pg_temp.round('a1_loss'), '0', 'Wrong result',
       'The log shows this result was right.', gen_random_uuid()) $$,
  'PT409', 'This payout is the one already paid: nothing to correct', 'the same payout is no correction'
);
select throws_ok(
  $$ select public.admin_correct_casino_round(pg_temp.round('a1_loss'), '501', 'Wrong result',
       'The log shows a different number.', gen_random_uuid()) $$,
  '22023', 'No round can pay more than the bet times the largest multiplier', 'not above 50x (C3)'
);
select throws_ok(
  $$ select public.admin_correct_casino_round(pg_temp.round('a1_loss'), '1.0000001', 'Wrong result',
       'The log shows a different number.', gen_random_uuid()) $$,
  '22023', 'The true payout is a number with up to 6 decimals', 'up to 6 decimals'
);
select throws_ok(
  $$ select public.admin_correct_casino_round(999999999, '1', 'Wrong result',
       'The log shows a different number.', gen_random_uuid()) $$,
  'PT409', 'No round with this id', 'an unknown round'
);

-- In the player's favour: the lost round should have paid 19.
select isnt(public.admin_correct_casino_round(pg_temp.round('a1_loss'), '19', 'The draw was read wrong',
  'Ticket 42: the server log shows result 7310 for this nonce.', '7b000000-0000-4000-8000-0000000c0b01'), null,
  'a correction in the player''s favour');
select is(pg_temp.bal('casino', pg_temp.u('a1')), 118::numeric, 'the 19 is added to the casino balance');
select is(pg_temp.bal('casino_reserve'), 99946::numeric, 'from the casino reserve');
select is(
  public.admin_correct_casino_round(pg_temp.round('a1_loss'), '19', 'The draw was read wrong',
    'Ticket 42: the server log shows result 7310 for this nonce.', '7b000000-0000-4000-8000-0000000c0b01'),
  (select id from public.casino_corrections where round_id = pg_temp.round('a1_loss')),
  'the same request returns the same correction'
);
select is(pg_temp.bal('casino', pg_temp.u('a1')), 118::numeric, 'and moves nothing twice');
select throws_ok(
  $$ select public.admin_correct_casino_round(pg_temp.round('a1_loss'), '10', 'Again',
       'Trying to correct a second time.', gen_random_uuid()) $$,
  'PT409', 'This round was already corrected', 'one correction per round'
);
select results_eq(
  $$ select event, payload ->> 'difference', payload ->> 'moved' from public.notification_outbox
     where user_id = pg_temp.u('a1') and event = 'casino.correction' $$,
  $$ values ('casino.correction', '19.000000', '19.000000') $$,
  'the player is told'
);

-- Against the player, symmetric: the won round of a1 should have paid nothing (−19).
select isnt(public.admin_correct_casino_round(pg_temp.round('a1_win'), '0', 'The draw was read wrong',
  'Ticket 42: the same error, this round the other way.', gen_random_uuid()), null,
  'a correction against the player, from the same error');
select is(pg_temp.bal('casino', pg_temp.u('a1')), 99::numeric, 'the 19 comes off the casino balance');
select is(pg_temp.bal('casino_reserve'), 99965::numeric, 'back to the reserve');

-- a2 won 36 net, then moved everything but 6 out and spent 50 of available elsewhere.
select pg_temp.as_user(pg_temp.u('a2'));
select public.transfer_from_casino('80', gen_random_uuid());
select private.post_transaction('deposit', 'test-spend:a2', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a2')), 'amount', '50'),
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '-50')));
-- a2: casino 6, available 30.
select pg_temp.owner();
select isnt(public.admin_correct_casino_round(pg_temp.round('a2_win'), '0', 'The draw was read wrong',
  'Ticket 42: the same error, this round the other way.', gen_random_uuid()), null,
  'a correction larger than what the player holds');
select results_eq(
  $$ select difference, moved, shortfall from public.casino_corrections where round_id = pg_temp.round('a2_win') $$,
  $$ values (-76.000000::numeric(20, 6), 36.000000::numeric(20, 6), 40.000000::numeric(20, 6)) $$,
  'takes the 6 in the casino and the 30 available, and records 40 it could not take'
);
select is(pg_temp.bal('casino', pg_temp.u('a2')), 0::numeric, 'the casino balance is zero, not below');
select is(pg_temp.bal('available', pg_temp.u('a2')), 0::numeric, 'and so is available');
select is((select corrections_shortfall from public.admin_get_casino_real_overview()), '40.000000',
  'the overview shows the shortfall');
select is((select count(*)::integer from public.admin_get_casino_corrections(10)), 3, 'three corrections listed');
select is((select count(*)::integer from public.casino_actions where action = 'round_corrected'), 3,
  'each correction is in the casino actions log');
select is((select correction_id is not null from public.admin_get_casino_round(pg_temp.round('a2_win'))), true,
  'the round shows its correction');

-- The daily check ------------------------------------------------------------------------------

select throws_ok($$ select private.casino_daily_check((now() at time zone 'UTC')::date) $$,
  '22023', 'Only a finished day can be checked', 'only a finished day');

-- A round from yesterday that paid far above the expected return, with its ledger transaction.
select private.post_transaction('casino_round', 'test-yesterday-round', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('casino', pg_temp.u('a1')), 'amount', '-9'),
  jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', '9')));
insert into public.casino_rounds (user_id, game, seed_id, nonce, bet, threshold, roll_over, win_chance, multiplier,
  result, won, payout, ledger_transaction_id, request_id, created_at)
select pg_temp.u('a1'), 'roll', r.seed_id, 999999, 10, 4999, true, 50, 1.9, 6000, true, 19,
  (select id from public.ledger_transactions where idempotency_key = 'test-yesterday-round'), gen_random_uuid(),
  now() - interval '1 day'
from public.casino_rounds r where r.id = pg_temp.round('a1_win');

select private.casino_daily_check();
select results_eq(
  $$ select games -> 'roll' ->> 'rounds', games -> 'roll' ->> 'rtp', games -> 'rise' ->> 'rounds', expected_rtp,
            problems
     from public.casino_daily_checks where day = (now() at time zone 'UTC')::date - 1 $$,
  $$ values ('1', '190.0000', '0', 95::numeric(20, 6), array['rtp_drift:roll']) $$,
  'yesterday: one round at 190%, far from 95%, so Crown Roll is flagged'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'admin.casino_check' and user_id = pg_temp.u('f0')),
  1, 'the owner is alerted'
);
select is(
  (select created_at from public.casino_daily_checks where day = (now() at time zone 'UTC')::date - 1),
  (select (private.casino_daily_check()).created_at), 'a second run returns the first result'
);
select throws_ok($$ update public.casino_daily_checks set problems = '{}' $$,
  null, null, 'a daily check is never changed');

-- Suspicion flags ------------------------------------------------------------------------------

-- A round written directly, at a chosen time, settled by its own ledger transaction (bet 1 at 50%).
create function pg_temp.round_at(p_user uuid, p_won boolean, p_at timestamptz) returns void language plpgsql as $$
declare
  key text := 'test-round:' || gen_random_uuid();
  tx bigint;
begin
  tx := private.post_transaction('casino_round', key, case when p_won then jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', '0.9'),
      jsonb_build_object('account', private.ledger_account('casino', p_user), 'amount', '-0.9'))
    else jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('casino', p_user), 'amount', '1'),
      jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', '-1')) end);
  insert into public.casino_rounds (user_id, game, seed_id, nonce, bet, threshold, roll_over, win_chance, multiplier,
    result, won, payout, ledger_transaction_id, request_id, created_at)
  select p_user, 'roll', r.seed_id, 1000000 + (select count(*) from public.casino_rounds), 1, 4999, true, 50, 1.9,
    case when p_won then 6000 else 1000 end, p_won, case when p_won then 1.9 else 0 end, tx, gen_random_uuid(), p_at
  from public.casino_rounds r where r.id = pg_temp.round('a1_win');
end;
$$;

-- a1: 30 losing bets exactly 2 seconds apart (machine-like).
select pg_temp.round_at(pg_temp.u('a1'), false, now() - interval '30 minutes' + i * interval '2 seconds')
from generate_series(1, 30) i;
-- a3: 200 wins in 200 bets at 50%, at uneven times.
select pg_temp.round_at(pg_temp.u('a3'), true,
  now() - interval '3 hours' + i * interval '1 second' + (i % 5) * interval '137 milliseconds')
from generate_series(1, 200) i;
-- a4: moves 600 in and 590 out without betting.
select pg_temp.fund(pg_temp.u('a4'), '600');
select pg_temp.as_user(pg_temp.u('a4'));
select public.accept_casino_disclosure(1);
select public.transfer_to_casino('600', gen_random_uuid());
select public.transfer_from_casino('590', gen_random_uuid());
-- a2 and a3 were seen on the same browser.
insert into public.devices (device_hash) values (sha256('oversight-device'::bytea));
insert into public.device_sightings (user_id, device_id, seen_on)
select pg_temp.u(n), (select id from public.devices where device_hash = sha256('oversight-device'::bytea)), current_date
from unnest(array['a2', 'a3']) n;

select is(private.casino_flag_scan(now() - interval '1 day'), 5, 'the scan raises five flags');
select results_eq(
  $$ select f.kind, f.user_id, f.subject = '' from public.casino_flags f order by f.kind, f.user_id $$,
  $$ values ('bot', pg_temp.u('a1'), true), ('luck', pg_temp.u('a3'), true),
            ('shared_device', pg_temp.u('a2'), false), ('shared_device', pg_temp.u('a3'), false),
            ('wash', pg_temp.u('a4'), true) $$,
  'machine-like timing for a1, luck for a3, money passed through for a4, and the shared browser for a2 and a3'
);
select results_eq(
  $$ select detail ->> 'rounds', detail ->> 'wins', detail ->> 'expected' from public.casino_flags where kind = 'luck' $$,
  $$ values ('200', '200', '100.00') $$, 'the luck flag shows the rounds, the wins and what chance expects'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'admin.casino_flag' and user_id = pg_temp.u('f0')),
  5, 'the owner is told of each flag'
);
select is(private.casino_flag_scan(now() - interval '1 day'), 0, 'the next scan does not raise them again');

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select * from public.admin_get_casino_flags(false, 10) $$, '42501', null,
  'a player cannot read the flags');

select pg_temp.owner();
create temporary table bot_flag as select id from public.casino_flags where kind = 'bot';
grant select on bot_flag to authenticated;
select throws_ok(
  $$ select public.admin_review_casino_flag((select id from bot_flag), 'ignored', 'Looked at it', gen_random_uuid()) $$,
  '22023', 'The decision is cleared or confirmed', 'the decision is cleared or confirmed'
);
select lives_ok(
  $$ select public.admin_review_casino_flag((select id from bot_flag), 'cleared', 'Test rounds, not a bot',
       '5c5b0000-0000-4000-8000-0000000000f1') $$,
  'the admin records a conclusion'
);
select lives_ok(
  $$ select public.admin_review_casino_flag((select id from bot_flag), 'cleared', 'Test rounds, not a bot',
       '5c5b0000-0000-4000-8000-0000000000f1') $$,
  'the same request again changes nothing'
);
select throws_ok(
  $$ select public.admin_review_casino_flag((select id from bot_flag), 'confirmed', 'Second look', gen_random_uuid()) $$,
  'PT409', 'This flag was already reviewed', 'one conclusion per flag'
);
select results_eq(
  $$ select count(*)::integer, count(*) filter (where kind = 'bot')::integer
     from public.admin_get_casino_flags(true, 50) $$,
  $$ values (4, 0) $$, 'the reviewed flag leaves the open list'
);
select is(
  (select count(*)::integer from public.casino_actions where action = 'flag_reviewed'), 1,
  'the review is in the casino actions log'
);
select throws_ok($$ delete from public.casino_flags $$, null, null, 'a flag is never deleted');

-- A closed account -----------------------------------------------------------------------------

-- Owner's decision of 2026-12-24: a correction in the player's favour still reaches it.
select private.post_transaction('deposit', 'test-empty:' || a.id, jsonb_build_array(
  jsonb_build_object('account', a.id, 'amount', a.balance::text),
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', (-a.balance)::text)))
from public.ledger_accounts a where a.owner_id = pg_temp.u('a1') and a.balance > 0;
select pg_temp.owner();
insert into public.support_tickets (user_id, request_id, category, subject)
values (pg_temp.u('a1'), gen_random_uuid(), 'account', 'Please close my account');
select lives_ok($$ select public.admin_close_account(pg_temp.u('a1'),
  (select max(id) from public.support_tickets where user_id = pg_temp.u('a1')), 'Asked in their ticket', gen_random_uuid()) $$,
  'a1 takes everything out and closes the account');
select isnt(public.admin_correct_casino_round((select id from public.casino_rounds where nonce = 999999), '29',
  'The draw was read wrong', 'Ticket 43: the server log shows a larger win.', gen_random_uuid()), null,
  'its round that paid 19 is corrected to 29');
select is(pg_temp.bal('casino', pg_temp.u('a1')), 10::numeric, 'and the closed account gets the 10');

-- What must always be true ---------------------------------------------------------------------

select is_empty($$ select private.casino_correction_problems() $$, 'every correction agrees with the ledger');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');
select cmp_ok((select min(balance) from public.ledger_accounts where code in ('casino', 'available')), '>=', 0::numeric,
  'no balance is below zero');
select throws_ok($$ delete from public.casino_corrections $$, null, null, 'a correction is never deleted');

select * from finish();
rollback;
