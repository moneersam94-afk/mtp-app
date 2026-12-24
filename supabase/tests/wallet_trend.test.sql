begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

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

insert into public.ledger_transaction_types (key, description, category) values
  ('trend_join', 'Test: into a trade.', 'trade'),
  ('trend_result', 'Test: a trade result.', 'trade_result');

insert into auth.users (id) values
  ('00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-0000000000c2');

-- c1: a deposit, part of it into a trade, and the trade's result. c2: one deposit.
select private.post_transaction('deposit', 'trend-dep-c1', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '100'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-0000000000c1'), '-100')),
  null, 'deposit', 'self:0x' || repeat('c1', 32) || ':0');
select private.post_transaction('trend_join', 'trend-join-c1', jsonb_build_array(
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-0000000000c1'), '30'),
  pg_temp.e(pg_temp.acct('in_trades', '00000000-0000-4000-8000-0000000000c1'), '-30')));
select private.post_transaction('trend_result', 'trend-res-c1', jsonb_build_array(
  pg_temp.e(pg_temp.acct('owner_capital'), '2.500001'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-0000000000c1'), '-2.500001')));
-- c1 also moves 10 into the casino: it stays in the total, as get_my_balances counts it.
select private.post_transaction('trend_join', 'trend-casino-c1', jsonb_build_array(
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-0000000000c1'), '10'),
  pg_temp.e(pg_temp.acct('casino', '00000000-0000-4000-8000-0000000000c1'), '-10')));
select private.post_transaction('deposit', 'trend-dep-c2', jsonb_build_array(
  pg_temp.e(pg_temp.acct('custody:self'), '7'),
  pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-0000000000c2'), '-7')),
  null, 'deposit', 'self:0x' || repeat('c2', 32) || ':0');

-- Signed out.

select throws_ok(
  $$ select * from public.get_my_balance_trend() $$,
  '42501', 'Sign in first', 'the trend needs a signed-in account'
);
select throws_ok(
  $$ select public.get_my_trade_result_this_week() $$,
  '42501', 'Sign in first', 'so does this week''s result'
);

-- c1.

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000c1');
select throws_ok(
  $$ select * from public.get_my_balance_trend(1) $$,
  '22023', 'Days must be between 2 and 90', 'one day is not a line'
);
select throws_ok(
  $$ select * from public.get_my_balance_trend(91) $$,
  '22023', 'Days must be between 2 and 90', 'more than 90 days is refused'
);
select is(
  (select count(*)::integer from public.get_my_balance_trend()), 30,
  'thirty days by default'
);
select is(
  (select max(day) from public.get_my_balance_trend()), (now() at time zone 'UTC')::date,
  'the last day is today (UTC)'
);
select is(
  (select min(day) from public.get_my_balance_trend(7)), (now() at time zone 'UTC')::date - 6,
  'and the first is the asked number of days back'
);
select is(
  (select total from public.get_my_balance_trend() order by day desc limit 1),
  (select total from public.get_my_balances()),
  'today''s point is the total the wallet shows'
);
select is(
  (select total from public.get_my_balance_trend() order by day desc limit 1), '102.500001',
  'money moved into a trade or the casino stays in the total, every decimal kept'
);
select is(
  (select total from public.get_my_balance_trend() order by day limit 1), '0.000000',
  'before the first movement the line is an exact zero'
);
select is(
  public.get_my_trade_result_this_week(), '2.500001',
  'this week''s result counts this week''s result'
);
select is(
  public.get_my_trade_result_this_week(),
  (select trade_result_this_month from public.get_my_wallet_stats()),
  'and counts what the month figure counts'
);

-- c2 sees only c2's own money.

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000c2');
select is(
  (select total from public.get_my_balance_trend() order by day desc limit 1), '7.000000',
  'c2 sees only c2''s own total'
);
select is(public.get_my_trade_result_this_week(), '0.000000', 'and no trade result');
set local role authenticated;
select is(
  (select count(*)::integer from public.get_my_balance_trend(14)), 14,
  'the trend works through the API role'
);
reset role;
select pg_temp.sign_out();

select ok(
  has_function_privilege('authenticated', 'public.get_my_balance_trend(integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_trade_result_this_week()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_balance_trend(integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_trade_result_this_week()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.get_my_balance_trend(integer)', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.get_my_trade_result_this_week()', 'EXECUTE'),
  'only signed-in users read their own trend'
);

select * from finish();
rollback;
