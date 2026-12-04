begin;

create extension if not exists pgtap with schema extensions;

select plan(29);

create function pg_temp.sign_in(user_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', 'aal1'
  )::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.acct(code text, owner uuid default null) returns bigint language sql as
  $$ select private.ledger_account(code, owner) $$;

create function pg_temp.e(account bigint, amount text) returns jsonb language sql as
  $$ select jsonb_build_object('account', account, 'amount', amount) $$;

-- Types for the movements later tasks will bring (trades), for this test only.
insert into public.ledger_transaction_types (key, description, category) values
  ('test_join', 'Test: into a trade.', 'trade'),
  ('test_result', 'Test: a trade result.', 'trade_result');

select throws_ok(
  $$ insert into public.ledger_transaction_types (key, description) values ('no_category', 'Test.') $$,
  '23502', null, 'every transaction type must say what it means to a user'
);
select throws_ok(
  $$ insert into public.ledger_transaction_types (key, description, category) values ('bonus_type', 'Test.', 'bonus') $$,
  '23514', null, 'a category outside the list is refused'
);

insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b');

-- a: a deposit, a correction, a held deposit released, a trade and its result.
select private.post_transaction('deposit', 'wallet-dep-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '100'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-100')),
  null, 'deposit', 'self:0x' || repeat('ab', 32) || ':0');
select private.post_transaction('correction', 'wallet-cor-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '0.5'),
  pg_temp.e(pg_temp.acct('custody:self'), '-0.5')),
  'Credited 0.5 too much', null, null,
  (select id from public.ledger_transactions where idempotency_key = 'wallet-dep-a'));
select private.post_transaction('deposit_held', 'wallet-held-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '20'),
  pg_temp.e(pg_temp.acct('pending_deposits'), '-20')));
select private.post_transaction('deposit_release', 'wallet-rel-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('pending_deposits'), '20'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-20')),
  'Released by the admin');
select private.post_transaction('test_join', 'wallet-join-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '30'),
  pg_temp.e(pg_temp.acct('in_trades', '00000000-0000-4000-8000-00000000000a'), '-30')));
select private.post_transaction('test_result', 'wallet-res-a', jsonb_build_array(
  pg_temp.e(pg_temp.acct('owner_capital'), '5.123456'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-5.123456')));
-- The platform's own money, which no user sees.
select private.post_transaction('capital_injection', 'wallet-cap', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '1000'),
  pg_temp.e(pg_temp.acct('owner_capital'), '-1000')));
-- b: one deposit.
select private.post_transaction('deposit', 'wallet-dep-b', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '7'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000b'), '-7')),
  null, 'deposit', 'self:0x' || repeat('cd', 32) || ':4');

-- History.

select throws_ok(
  $$ select * from public.get_my_wallet_history() $$,
  '42501', 'Sign in first', 'the history needs a signed-in account'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a');
select is(
  (select count(*)::integer from public.get_my_wallet_history()), 6,
  'a sees six movements: the deposit, the correction, the release, both sides of the trade, the result'
);
select results_eq(
  $$ select type, account, amount from public.get_my_wallet_history() $$,
  $$ values
       ('test_result', 'available', '5.123456'),
       ('test_join', 'in_trades', '30.000000'),
       ('test_join', 'available', '-30.000000'),
       ('deposit_release', 'available', '20.000000'),
       ('correction', 'available', '-0.500000'),
       ('deposit', 'available', '100.000000') $$,
  'newest first, each amount exact and from the user''s side'
);
select is(
  (select tx_hash from public.get_my_wallet_history() where type = 'deposit'),
  '0x' || repeat('ab', 32),
  'a deposit shows its chain transaction'
);
select is(
  (select tx_hash from public.get_my_wallet_history() where type = 'deposit_release'),
  null, 'a movement without a chain transaction shows none'
);
select ok(
  not exists (select 1 from public.get_my_wallet_history() where type in ('capital_injection', 'deposit_held')),
  'the platform''s own movements and held deposits are not in anyone''s history'
);

select is(
  (select count(*)::integer from public.get_my_wallet_history('deposit')), 2,
  'the deposit filter shows the deposit and the released one'
);
select is(
  (select count(*)::integer from public.get_my_wallet_history('correction')), 1,
  'corrections can be shown on their own'
);
select is(
  (select count(*)::integer from public.get_my_wallet_history(null, now() + interval '1 day')), 0,
  'a period in the future shows nothing'
);
select is(
  (select count(*)::integer from public.get_my_wallet_history(null, now() - interval '1 day', now() + interval '1 day')), 6,
  'a period around now shows everything'
);

select is(
  (select array_agg(type order by entry_id desc) from public.get_my_wallet_history(null, null, null, null, 2)),
  array['test_result', 'test_join'],
  'a page holds as many rows as asked'
);
select is(
  (select array_agg(type order by entry_id desc)
   from public.get_my_wallet_history(null, null, null,
     (select min(entry_id) from public.get_my_wallet_history(null, null, null, null, 2)), 10)),
  array['test_join', 'deposit_release', 'correction', 'deposit'],
  'the next page starts right after the last row shown'
);
select throws_ok(
  $$ select * from public.get_my_wallet_history('platform') $$,
  '22023', 'Unknown category: platform', 'the platform''s movements cannot be asked for'
);
select throws_ok(
  $$ select * from public.get_my_wallet_history(null, null, null, null, 0) $$,
  '22023', 'A page holds 1 to 1000 rows', 'an empty page is refused'
);
select throws_ok(
  $$ select * from public.get_my_wallet_history(null, null, null, null, 1001) $$,
  '22023', 'A page holds 1 to 1000 rows', 'a page over 1000 rows is refused'
);

-- Statistics.

select is(
  (select deposits from public.get_my_wallet_stats()), '120.000000',
  'deposits: 100 plus the released 20; the correction is not a deposit'
);
select is(
  (select trade_result from public.get_my_wallet_stats()), '5.123456',
  'the trade result keeps every decimal'
);
select is(
  (select trade_result_this_month from public.get_my_wallet_stats()), '5.123456',
  'this month''s result counts this month (UTC)'
);
select is(
  (select array[withdrawals, performance_fees, withdrawal_fees, referral_rewards_gen1, referral_rewards_gen2, joining_rewards, challenge_rewards]
   from public.get_my_wallet_stats()),
  array['0.000000', '0.000000', '0.000000', '0.000000', '0.000000', '0.000000', '0.000000'],
  'everything that has not happened yet is an exact zero'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b');
select is(
  (select array_agg(amount) from public.get_my_wallet_history()), array['7.000000'],
  'b sees only b''s own movement'
);
select is((select tx_hash from public.get_my_wallet_history()), '0x' || repeat('cd', 32), 'with its own transaction');
select is((select deposits from public.get_my_wallet_stats()), '7.000000', 'and only b''s own totals');
set local role authenticated;
select is(
  (select count(*)::integer from public.get_my_wallet_history()), 1,
  'the history works through the API role'
);
select is((select deposits from public.get_my_wallet_stats()), '7.000000', 'so do the totals');
reset role;
select pg_temp.sign_out();
select throws_ok(
  $$ select * from public.get_my_wallet_stats() $$,
  '42501', 'Sign in first', 'the totals need a signed-in account'
);

select ok(
  has_function_privilege('authenticated', 'public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_wallet_stats()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_wallet_stats()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.get_my_wallet_stats()', 'EXECUTE'),
  'only signed-in users read their own wallet'
);

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');

select * from finish();
rollback;
