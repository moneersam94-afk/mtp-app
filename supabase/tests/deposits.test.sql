begin;

create extension if not exists pgtap with schema extensions;

select plan(56);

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

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.bal(p_code text, p_owner uuid default null) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.dep(p_payment_id text) returns public.deposits language sql as
  $$ select * from public.deposits where provider = 'nowpayments' and provider_payment_id = p_payment_id $$;

create function pg_temp.record(payment_id text, address text, currency text, amount text, fee text)
returns bigint language sql as
  $$ select public.record_deposit('nowpayments', payment_id, address, currency, amount, fee) $$;

create function pg_temp.record_sql(payment_id text, address text, currency text, amount text, fee text)
returns text language sql as
  $$ select format('select public.record_deposit(%L, %L, %L, %L, %L, %L)',
       'nowpayments', payment_id, address, currency, amount, fee) $$;

create function pg_temp.release_sql(payment_id text, reason text, amount text default null, user_id uuid default null)
returns text language sql as
  $$ select format('select public.release_held_deposit(%s, %L, %L, %L, %L)',
       (pg_temp.dep(payment_id)).id, reason, gen_random_uuid(), amount, user_id) $$;

-- a: a subscriber with an address. b: another subscriber. o: the owner.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-0000000000f0');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Addresses.

select isnt(
  public.register_deposit_address('00000000-0000-4000-8000-00000000000a', 'nowpayments', 'usdtbsc',
    '0xa000000000000000000000000000000000000001', 'np-1'),
  null, 'the server links an address to its user'
);
select is(
  public.register_deposit_address('00000000-0000-4000-8000-00000000000a', 'nowpayments', 'usdtbsc',
    '0xa000000000000000000000000000000000000001', 'np-1'),
  (select id from public.deposit_addresses where address = '0xa000000000000000000000000000000000000001'),
  'linking the same address again changes nothing'
);
select throws_ok(
  $$ select public.register_deposit_address('00000000-0000-4000-8000-00000000000b', 'nowpayments', 'usdtbsc',
       '0xa000000000000000000000000000000000000001') $$,
  'PT409', null, 'an address never moves to another user'
);

-- While deposits are closed (settings still missing), money that arrives is held.

select lives_ok(
  pg_temp.record_sql('p-closed', '0xa000000000000000000000000000000000000001', 'usdtbsc', '50', '0.25'),
  'a deposit is recorded while deposits are closed'
);
select is((pg_temp.dep('p-closed')).status, 'held', 'it is held');
select is((pg_temp.dep('p-closed')).hold_reason, 'deposits_closed', 'because deposits are not open yet');
select is(pg_temp.bal('pending_deposits'), 50.000000, 'it is booked to the suspense account');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 0.000000,
  'the user is not credited yet'
);
select is(pg_temp.bal('custody:nowpayments'), 49.750000, 'custody holds the amount after the gateway fee');
select is(pg_temp.bal('gateway_fees'), 0.250000, 'the gateway fee is the platform''s expense');

-- Deposits open: every setting they need gets a value. The review threshold is 1000.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select s.key,
  case s.value_type
    when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
    when 'integer' then to_jsonb(greatest(coalesce(s.min_value, 1), least(coalesce(s.max_value, 5), 5))::text)
    when 'duration' then '"P1D"'::jsonb
    when 'boolean' then 'false'::jsonb
    when 'country_list' then '[]'::jsonb
  end,
  now(), 'Test values', gen_random_uuid()
from public.settings s
where s.key in (select private.missing_settings('deposits'));
select is_empty($$ select private.missing_settings('deposits') $$, 'deposits are open for these tests');
select is(private.setting_numeric('aml.review_threshold'), 1000::numeric, 'the review threshold is 1000');
select is(private.setting_numeric('deposits.min_amount'), 10::numeric, 'the minimum is the approved 10');

select lives_ok(
  pg_temp.record_sql('p-100', '0xa000000000000000000000000000000000000001', 'usdtbsc', '100', '0.5'),
  'a normal deposit is recorded'
);
select is((pg_temp.dep('p-100')).status, 'credited', 'it is credited at once');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.000000,
  'the user gets the full amount: the platform pays the fee'
);
select is(pg_temp.bal('custody:nowpayments'), 149.250000, 'custody grows by the amount after the fee');
select is(pg_temp.bal('gateway_fees'), 0.750000, 'the fee is booked as an expense');
select is(
  (select type from public.ledger_transactions where id = (pg_temp.dep('p-100')).ledger_transaction_id),
  'deposit', 'the deposit is one ledger transaction'
);

-- The same notification twice is recorded once.
select is(
  pg_temp.record('p-100', '0xa000000000000000000000000000000000000001', 'usdtbsc', '100', '0.5'),
  (pg_temp.dep('p-100')).id, 'a repeated notification returns the same deposit'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.000000,
  'a repeated notification credits nothing'
);
select throws_ok(
  pg_temp.record_sql('p-100', '0xa000000000000000000000000000000000000001', 'usdtbsc', '1000', '0.5'),
  'PT409', 'Payment p-100 was already recorded with other details',
  'the same payment with another amount is refused'
);

-- The boundaries.
select lives_ok(
  pg_temp.record_sql('p-10', '0xa000000000000000000000000000000000000001', 'usdtbsc', '10', '0'),
  'exactly the minimum is recorded'
);
select is((pg_temp.dep('p-10')).status, 'credited', 'exactly the minimum is credited, with no fee entry');
select lives_ok(
  pg_temp.record_sql('p-9.99', '0xa000000000000000000000000000000000000001', 'usdtbsc', '9.999999', '0.05'),
  'an amount under the minimum is recorded'
);
select is((pg_temp.dep('p-9.99')).hold_reason, 'below_minimum', 'it is held as below the minimum');
select lives_ok(
  pg_temp.record_sql('p-1000', '0xa000000000000000000000000000000000000001', 'usdtbsc', '1000', '5'),
  'exactly the review threshold is recorded'
);
select is((pg_temp.dep('p-1000')).status, 'credited', 'exactly the threshold is credited');
select lives_ok(
  pg_temp.record_sql('p-1000.01', '0xa000000000000000000000000000000000000001', 'usdtbsc', '1000.000001', '5'),
  'an amount above the review threshold is recorded'
);
select is((pg_temp.dep('p-1000.01')).hold_reason, 'review_threshold', 'it is held for review');

-- A wrong coin or an unknown address: recorded, nothing booked.
select lives_ok(
  pg_temp.record_sql('p-wrong', '0xa000000000000000000000000000000000000001', 'usdterc20', '75.5', '0.3'),
  'a wrong coin is recorded'
);
select ok(
  (pg_temp.dep('p-wrong')).hold_reason = 'wrong_asset'
    and (pg_temp.dep('p-wrong')).amount is null
    and (pg_temp.dep('p-wrong')).ledger_transaction_id is null
    and (pg_temp.dep('p-wrong')).reported_amount = '75.5',
  'a wrong coin is held with nothing booked, its reported amount kept as text'
);
select lives_ok(
  pg_temp.record_sql('p-unknown', '0xb000000000000000000000000000000000000009', 'usdtbsc', '30', '0.15'),
  'a deposit to an unknown address is recorded'
);
select ok(
  (pg_temp.dep('p-unknown')).hold_reason = 'unknown_address' and (pg_temp.dep('p-unknown')).user_id is null,
  'an unknown address is held with no user'
);

-- Malformed amounts are refused, never rounded.
select throws_ok(
  pg_temp.record_sql('p-seven', '0xa000000000000000000000000000000000000001', 'usdtbsc', '20.1234567', '0'),
  '22023', 'The amount must be a decimal string with at most six decimals', 'a seventh decimal is refused'
);
select throws_ok(
  pg_temp.record_sql('p-fee', '0xa000000000000000000000000000000000000001', 'usdtbsc', '20', '20.000001'),
  '22023', null, 'a fee above the amount is refused'
);
select throws_ok(
  pg_temp.record_sql('p-zero', '0xa000000000000000000000000000000000000001', 'usdtbsc', '0', '0'),
  '22023', null, 'a zero deposit is refused'
);

-- Releasing held deposits.

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b', 'aal2', 10);
select throws_ok(
  pg_temp.release_sql('p-9.99', 'Small first deposit, approved'),
  '42501', 'Permission required: deposits.review', 'a user without the permission cannot release'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  pg_temp.release_sql('p-9.99', 'Small first deposit, approved'),
  '42501', 'A fresh two-factor code is required', 'releasing needs a fresh code'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select throws_ok(
  pg_temp.release_sql('p-9.99', ' '),
  '22023', 'A reason is required', 'releasing needs a reason'
);
select lives_ok(
  pg_temp.release_sql('p-9.99', 'Small first deposit, approved'),
  'the owner releases a held deposit'
);
select ok(
  (pg_temp.dep('p-9.99')).status = 'released'
    and (pg_temp.dep('p-9.99')).released_by = '00000000-0000-4000-8000-0000000000f0'
    and (pg_temp.dep('p-9.99')).release_transaction_id is not null,
  'the deposit records who released it and the ledger transaction'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 1119.999999,
  'the user now has 100 + 10 + 1000 + 9.999999'
);
select ok(
  exists (select 1 from public.audit_log where action = 'deposit.release' and target_id = (pg_temp.dep('p-9.99')).id::text),
  'the release is in the audit log'
);
select throws_ok(
  pg_temp.release_sql('p-9.99', 'Again'),
  'PT409', null, 'a deposit is released once'
);
select throws_ok(
  pg_temp.release_sql('p-wrong', 'Converted by NOWPayments support'),
  '22023', null, 'a wrong coin needs its value in USDT'
);
select lives_ok(
  pg_temp.release_sql('p-wrong', 'Converted by NOWPayments support', '74.9'),
  'a wrong coin is released with the value that reached custody'
);
select throws_ok(
  pg_temp.release_sql('p-unknown', 'Sent from the user''s exchange'),
  '22023', 'Name the user this deposit belongs to', 'an unknown address needs its user'
);
select lives_ok(
  pg_temp.release_sql('p-unknown', 'Sent from the user''s exchange', '29.85', '00000000-0000-4000-8000-00000000000b'),
  'an unknown address is released to the user the admin names, with the value confirmed'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000b'), 29.850000,
  'that user is credited the confirmed value'
);
select pg_temp.sign_out();

-- Records never change except by a release.

select throws_ok(
  $$ update public.deposits set reported_amount = '1' where provider_payment_id = 'p-100' $$,
  '23001', null, 'a deposit cannot be edited'
);
select throws_ok(
  $$ update public.deposits
     set status = 'released', reported_amount = '1', release_transaction_id = ledger_transaction_id,
       released_at = now(), release_reason = 'Edited by hand'
     where provider_payment_id = 'p-1000.01' $$,
  '23001', null, 'a release cannot change what the provider reported'
);
select throws_ok(
  $$ delete from public.deposit_addresses $$,
  '23001', 'Deposit records are never deleted', 'an address cannot be deleted'
);

-- Who may call what.

select ok(
  has_function_privilege('service_role', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.register_deposit_address(uuid, text, text, text, text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.register_deposit_address(uuid, text, text, text, text)', 'EXECUTE'),
  'only the server can record deposits and link addresses'
);
select ok(
  has_function_privilege('authenticated', 'public.release_held_deposit(bigint, text, uuid, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.release_held_deposit(bigint, text, uuid, text, uuid)', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.release_held_deposit(bigint, text, uuid, text, uuid)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.deposits', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'public.deposits', 'SELECT,INSERT,UPDATE,DELETE'),
  'releasing is for signed-in admins only, and nobody touches the tables directly'
);

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every deposit');

select * from finish();
rollback;
