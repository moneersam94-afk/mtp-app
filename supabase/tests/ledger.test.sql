begin;

create extension if not exists pgtap with schema extensions;

select plan(53);

create function pg_temp.sign_in(user_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', 'aal1'
  )::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.acct(code text, owner uuid default null) returns bigint language sql as
  $$ select private.ledger_account(code, owner) $$;

create function pg_temp.bal(p_code text, p_owner uuid default null) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

-- One entry: positive is a debit, negative a credit.
create function pg_temp.e(account bigint, amount text) returns jsonb language sql as
  $$ select jsonb_build_object('account', account, 'amount', amount) $$;

create function pg_temp.post(type text, key text, entries jsonb) returns bigint language sql as
  $$ select private.post_transaction(type, key, entries) $$;

-- A posting written as SQL text, for throws_ok and lives_ok.
create function pg_temp.post_sql(type text, key text, entries jsonb) returns text language sql as
  $$ select format('select private.post_transaction(%L, %L, %L::jsonb)', type, key, entries) $$;

create function pg_temp.transactions() returns bigint language sql as
  $$ select count(*) from public.ledger_transactions $$;

-- A type for moving user money in these tests; real ones come with their tasks.
insert into public.ledger_transaction_types (key, description, category) values ('test_move', 'Test only.', 'platform');

insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b');

-- The chart of accounts.

select is(
  (select count(*)::integer from public.ledger_accounts where owner_id is null), 13,
  'the platform has its thirteen accounts (task 1.3 added pending_deposits and custody:self, task 1.7 correction_losses, step 5b-1 house_reserve, step 5c-5 casino_reserve)'
);
select results_eq(
  $$ select code, kind, non_negative from public.ledger_accounts
     where owner_id = '00000000-0000-4000-8000-00000000000a' order by code $$,
  $$ values ('available', 'liability', true), ('casino', 'liability', true), ('in_positions', 'liability', true),
            ('in_trades', 'liability', true), ('pending_rewards', 'liability', true),
            ('pending_withdrawal', 'liability', true) $$,
  'a new account gets its six balances (step 5b-1 added in_positions, step 5c-5 casino), none of which can go below zero'
);
select throws_ok(
  $$ insert into public.ledger_accounts (code, kind, non_negative) values ('bonus_pool', 'equity', false) $$,
  '23514', null, 'an account outside the chart is refused'
);
select throws_ok(
  $$ insert into public.ledger_accounts (code, kind, non_negative) values ('available', 'liability', true) $$,
  '23514', null, 'a user account needs its user'
);
select throws_ok(
  $$ insert into public.ledger_accounts (code, kind, non_negative) values ('platform_revenue', 'revenue', false) $$,
  '23505', null, 'each platform account exists once'
);

-- Posting.

select isnt(
  pg_temp.post('capital_injection', 'test-capital-1', jsonb_build_array(
    pg_temp.e(pg_temp.acct('custody:nowpayments'), '1000'),
    pg_temp.e(pg_temp.acct('owner_capital'), '-1000'))),
  null, 'a balanced transaction is posted'
);
select is(pg_temp.bal('custody:nowpayments'), 1000.000000, 'an asset grows with a debit');
select is(pg_temp.bal('owner_capital'), 1000.000000, 'equity grows with a credit');

select lives_ok(
  pg_temp.post_sql('marketing_funding', 'test-marketing-1', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '200'),
    pg_temp.e(pg_temp.acct('marketing_budget'), '-200'))),
  'owner capital can fund the marketing budget'
);
select is(pg_temp.bal('marketing_budget'), 200.000000, 'the marketing budget holds 200');
select is(pg_temp.bal('owner_capital'), 800.000000, 'owner capital holds the rest');

select lives_ok(
  pg_temp.post_sql('test_move', 'test-credit-a', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '100.25'),
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-100.25'))),
  'a user balance can be credited'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.250000,
  'a user balance grows with a credit, to the last decimal'
);
select lives_ok(
  pg_temp.post_sql('test_move', 'test-rounding-1', jsonb_build_array(
    pg_temp.e(pg_temp.acct('rounding'), '0.000001'),
    pg_temp.e(pg_temp.acct('platform_revenue'), '-0.000001'))),
  'a platform account may go below zero'
);
select is(pg_temp.bal('rounding'), -0.000001, 'the rounding account is one millionth below zero');
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after posting');

-- What is refused. Nothing of a refused transaction is written.

select throws_ok(
  pg_temp.post_sql('test_move', 'test-unbalanced', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '10'),
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-9'))),
  '22023', 'The entries must sum to zero (they sum to 1.000000)', 'an unbalanced transaction is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-one-entry', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '10'))),
  '22023', 'A transaction needs at least two entries', 'a single entry is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-zero', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '0'),
    pg_temp.e(pg_temp.acct('platform_revenue'), '0'))),
  '22023', 'An entry cannot be zero', 'a zero entry is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-seven', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '1.0000001'),
    pg_temp.e(pg_temp.acct('platform_revenue'), '-1.0000001'))),
  '22023', 'Each entry needs an account id and an amount written as a decimal string with at most six decimals',
  'a seventh decimal is refused, never rounded'
);
select throws_ok(
  format('select private.post_transaction(%L, %L, %L::jsonb)', 'test_move', 'test-number',
    jsonb_build_array(
      jsonb_build_object('account', pg_temp.acct('owner_capital'), 'amount', 10),
      jsonb_build_object('account', pg_temp.acct('platform_revenue'), 'amount', -10))),
  '22023', null, 'an amount written as a number instead of a string is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-unknown', jsonb_build_array(
    pg_temp.e(999999999, '10'),
    pg_temp.e(pg_temp.acct('platform_revenue'), '-10'))),
  '22023', 'Unknown ledger account: 999999999', 'an unknown account is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-twice', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '10'),
    pg_temp.e(pg_temp.acct('owner_capital'), '-10'))),
  '22023', null, 'the same account twice is refused'
);
select throws_ok(
  pg_temp.post_sql('free_money', 'test-type', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '10'),
    pg_temp.e(pg_temp.acct('platform_revenue'), '-10'))),
  '23503', null, 'an unknown type is refused'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-overdraw', jsonb_build_array(
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '100.250001'),
    pg_temp.e(pg_temp.acct('owner_capital'), '-100.250001'))),
  '23514', format('Not enough balance in account %s', pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a')),
  'a user balance never goes below zero, not even by one millionth'
);
select throws_ok(
  pg_temp.post_sql('marketing_funding', 'test-overspend', jsonb_build_array(
    pg_temp.e(pg_temp.acct('marketing_budget'), '200.000001'),
    pg_temp.e(pg_temp.acct('owner_capital'), '-200.000001'))),
  '23514', null, 'the marketing budget never goes below zero'
);
select is(pg_temp.transactions(), 4::bigint, 'refused transactions leave nothing behind');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.250000,
  'a refused withdrawal leaves the balance as it was'
);

-- The same request twice is posted once.

select is(
  pg_temp.post('test_move', 'test-credit-a', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '100.25'),
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-100.25'))),
  (select id from public.ledger_transactions where idempotency_key = 'test-credit-a'),
  'a repeated request returns the first transaction'
);
select is(
  pg_temp.post('test_move', 'test-credit-a', jsonb_build_array(
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-100.250000'),
    pg_temp.e(pg_temp.acct('owner_capital'), '100.2500'))),
  (select id from public.ledger_transactions where idempotency_key = 'test-credit-a'),
  'the same request written in another order or with other zeros is still a repeat'
);
select is(pg_temp.transactions(), 4::bigint, 'a repeat posts nothing');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.250000,
  'a repeat credits nothing'
);
select throws_ok(
  pg_temp.post_sql('test_move', 'test-credit-a', jsonb_build_array(
    pg_temp.e(pg_temp.acct('owner_capital'), '500'),
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '-500'))),
  'PT409', 'Idempotency key test-credit-a was already used for a different request',
  'a key reused for a different request is refused'
);

-- Corrections are new transactions.

select throws_ok(
  pg_temp.post_sql('correction', 'test-correction-bare', jsonb_build_array(
    pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '0.25'),
    pg_temp.e(pg_temp.acct('owner_capital'), '-0.25'))),
  '23514', null, 'a correction must name what it corrects'
);
select throws_ok(
  format('select private.post_transaction(%L, %L, %L::jsonb, null, null, null, %s)',
    'correction', 'test-correction-no-reason', jsonb_build_array(
      pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '0.25'),
      pg_temp.e(pg_temp.acct('owner_capital'), '-0.25')),
    (select id from public.ledger_transactions where idempotency_key = 'test-credit-a')),
  '23514', null, 'a correction must give a reason'
);
select lives_ok(
  format('select private.post_transaction(%L, %L, %L::jsonb, %L, null, null, %s)',
    'correction', 'test-correction-1', jsonb_build_array(
      pg_temp.e(pg_temp.acct('available', '00000000-0000-4000-8000-00000000000a'), '0.25'),
      pg_temp.e(pg_temp.acct('owner_capital'), '-0.25')),
    'The credit should have been 100, not 100.25',
    (select id from public.ledger_transactions where idempotency_key = 'test-credit-a')),
  'a correction with a reason is posted'
);
select results_eq(
  $$ select amount from public.ledger_entries
     where transaction_id = (select id from public.ledger_transactions where idempotency_key = 'test-credit-a')
     order by amount $$,
  $$ values (-100.25::numeric(20, 6)), (100.25::numeric(20, 6)) $$,
  'the corrected transaction keeps its original entries'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.000000,
  'the correction fixes the balance'
);

-- History never changes, and nothing writes around post_transaction().

-- Runs the pending balance checks now; TRUNCATE refuses to run while any are waiting.
set constraints public.balanced immediate;

select throws_ok(
  $$ update public.ledger_entries set amount = amount * 2 $$,
  '23001', 'The ledger is append-only; correct a transaction with a new one', 'entries cannot be edited'
);
select throws_ok(
  $$ delete from public.ledger_transactions $$,
  '23001', 'The ledger is append-only; correct a transaction with a new one', 'transactions cannot be deleted'
);
select throws_ok(
  $$ truncate public.ledger_entries $$,
  '23001', 'The ledger is append-only; correct a transaction with a new one', 'entries cannot be truncated'
);
select throws_ok(
  $$ insert into public.ledger_transactions (type, idempotency_key, fingerprint)
     values ('test_move', 'test-direct', '\x00') $$,
  '42501', 'The ledger is written only through post_transaction()', 'a transaction cannot be written directly'
);
select throws_ok(
  $$ update public.ledger_accounts set balance = 1000000 where code = 'available'
     and owner_id = '00000000-0000-4000-8000-00000000000b' $$,
  '42501', 'A balance changes only with posted entries', 'a balance cannot be set directly'
);
select throws_ok(
  $$ update public.ledger_accounts set non_negative = false where code = 'marketing_budget' $$,
  '23001', 'A ledger account never changes what it is', 'an account cannot lose its protection'
);
select throws_ok(
  $$ delete from public.ledger_accounts where code = 'rounding' $$,
  '23001', 'Ledger accounts are never deleted', 'an account cannot be deleted'
);

-- Even someone who sets the posting flag by hand cannot commit an unbalanced transaction.
create function pg_temp.write_unbalanced() returns void language plpgsql as $$
declare
  id bigint;
begin
  perform set_config('app.ledger_posting', 'on', true);
  insert into public.ledger_transactions (type, idempotency_key, fingerprint)
  values ('test_move', 'test-by-hand', '\x00') returning ledger_transactions.id into id;
  insert into public.ledger_entries (transaction_id, account_id, amount)
  values (id, private.ledger_account('owner_capital'), 5);
  perform set_config('app.ledger_posting', 'off', true);
  set constraints public.balanced immediate;
end;
$$;
select throws_ok(
  'select pg_temp.write_unbalanced()', '23514', null,
  'an unbalanced transaction written by hand fails when it is checked'
);

-- Reading balances.

select throws_ok(
  $$ select * from public.get_my_balances() $$,
  '42501', 'Sign in first', 'balances need a signed-in account'
);
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a');
set local role authenticated;
select is(
  (select array[available, in_trades, pending_withdrawal, pending_rewards, total] from public.get_my_balances()),
  array['100.000000', '0.000000', '0.000000', '0.000000', '100.000000'],
  'a user reads their own balances as exact text, through the API role'
);
reset role;
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b');
select is(
  (select array[available, total] from public.get_my_balances()),
  array['0.000000', '0.000000'],
  'another user sees only their own balances'
);
select pg_temp.sign_out();

select ok(
  has_function_privilege('authenticated', 'public.get_my_balances()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_balances()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.get_my_balances()', 'EXECUTE'),
  'only signed-in users can read balances'
);
select is_empty(
  $$ select api_role from unnest(array['anon', 'authenticated', 'service_role']) as api_role
     where has_function_privilege(api_role, 'private.post_transaction(text, text, jsonb, text, text, text, bigint)', 'EXECUTE')
        or has_table_privilege(api_role, 'public.ledger_entries', 'SELECT,INSERT,UPDATE,DELETE')
        or has_table_privilege(api_role, 'public.ledger_transactions', 'SELECT,INSERT,UPDATE,DELETE')
        or has_table_privilege(api_role, 'public.ledger_accounts', 'SELECT,INSERT,UPDATE,DELETE') $$,
  'no API role can post or touch the ledger tables'
);

-- The invariants, after everything above, and their own check.

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy at the end');

alter table public.ledger_accounts disable trigger guard;
update public.ledger_accounts set balance = balance + 1 where code = 'payout_wallet';
alter table public.ledger_accounts enable trigger guard;
select isnt_empty(
  $$ select * from private.ledger_problems() $$,
  'a balance that no longer matches its entries is reported'
);

select * from finish();
rollback;
