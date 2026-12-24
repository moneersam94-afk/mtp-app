begin;

create extension if not exists pgtap with schema extensions;

select plan(106);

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
  $$ select * from public.deposits where provider = 'self' and provider_payment_id = p_payment_id $$;

-- Pool address number n: 0x followed by 40 hex digits ending in n.
create function pg_temp.addr(n integer) returns text language sql as
  $$ select '0x' || lpad(to_hex(n), 40, 'a') $$;

create function pg_temp.record(payment_id text, address text, amount text, fee text default '0')
returns bigint language sql as
  $$ select public.record_deposit('self', payment_id, address, 'usdt_bep20', amount, fee) $$;

create function pg_temp.record_sql(payment_id text, address text, amount text, fee text default '0', currency text default 'usdt_bep20')
returns text language sql as
  $$ select format('select public.record_deposit(%L, %L, %L, %L, %L, %L)',
       'self', payment_id, address, currency, amount, fee) $$;

create function pg_temp.release_sql(payment_id text, reason text, amount text default null, user_id uuid default null)
returns text language sql as
  $$ select format('select public.release_held_deposit(%s, %L, %L, %L, %L)',
       (pg_temp.dep(payment_id)).id, reason, gen_random_uuid(), amount, user_id) $$;

create function pg_temp.import_sql(addresses jsonb, reason text default 'Pool from the wallet tool')
returns text language sql as
  $$ select format('select private.import_deposit_addresses(%L::jsonb, %L)', addresses, reason) $$;

-- a, b, c: subscribers. o: the owner.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-00000000000c'),
  ('00000000-0000-4000-8000-0000000000f0');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- The address pool.

select throws_ok(
  pg_temp.import_sql('[{"index": 0, "address": "0x123"}]'),
  '22023', null, 'an address that is not 40 hex digits is refused'
);
select throws_ok(
  pg_temp.import_sql('[{"index": -1, "address": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"}]'),
  '22023', null, 'a negative index is refused'
);
select throws_ok(
  pg_temp.import_sql('[{"index": 0, "address": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"}]', ' '),
  '22023', 'A reason is required', 'an import needs a reason'
);
select is(
  private.import_deposit_addresses(
    (select jsonb_agg(jsonb_build_object('index', n, 'address', '0x' || upper(substr(pg_temp.addr(n), 3))))
     from generate_series(0, 2) as n),
    'Pool from the wallet tool'),
  3, 'three addresses are imported'
);
select is(
  (select array_agg(address order by derivation_index) from public.deposit_addresses),
  array[pg_temp.addr(0), pg_temp.addr(1), pg_temp.addr(2)],
  'addresses are stored in lowercase, by index'
);
select throws_ok(
  pg_temp.import_sql(jsonb_build_array(jsonb_build_object('index', 0, 'address', pg_temp.addr(9)))),
  '23505', null, 'an index already in the pool is refused'
);
select throws_ok(
  pg_temp.import_sql(jsonb_build_array(jsonb_build_object('index', 9, 'address', pg_temp.addr(0)))),
  '23505', null, 'an address already in the pool is refused'
);
select ok(
  exists (select 1 from public.audit_log where action = 'deposit_addresses.import'),
  'imports are in the audit log'
);

-- Getting an address.

select throws_ok(
  $$ select * from public.get_my_deposit_address() $$,
  '42501', 'Sign in first', 'an address needs a signed-in account'
);
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal1', null);
select throws_ok(
  $$ select * from public.get_my_deposit_address() $$,
  'PT503', 'This feature is not available yet', 'no address is given while deposits are closed'
);
select pg_temp.sign_out();

-- While deposits are closed, money that arrives anyway is held. a's address is given by
-- hand here, as no one can get one through the API yet.
update public.deposit_addresses set user_id = '00000000-0000-4000-8000-00000000000a', assigned_at = now()
where derivation_index = 0;

select lives_ok(
  pg_temp.record_sql('0xt1:0', pg_temp.addr(0), '50'),
  'a deposit is recorded while deposits are closed'
);
select is((pg_temp.dep('0xt1:0')).status, 'held', 'it is held');
select is((pg_temp.dep('0xt1:0')).hold_reason, 'deposits_closed', 'because deposits are not open yet');
select is(pg_temp.bal('pending_deposits'), 50.000000, 'it is booked to the suspense account');
select is(pg_temp.bal('custody:self'), 50.000000, 'custody holds it: there is no gateway fee');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 0.000000,
  'the user is not credited yet'
);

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
select ok(
  not exists (select 1 from public.feature_requirements where feature = 'deposits' and setting_key = 'deposits.confirmations'),
  'finalized blocks replace a number of confirmations'
);
select is(private.setting_numeric('deposits.gateway_fee'), 0::numeric, 'there is no gateway fee');
select is(private.setting_numeric('aml.review_threshold'), 1000::numeric, 'the review threshold is 1000');
select is(private.setting_numeric('deposits.min_amount'), 10::numeric, 'the minimum is the approved 10');

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b', 'aal1', null);
select is(
  (select address from public.get_my_deposit_address()), pg_temp.addr(1),
  'a user gets the next free address in the pool'
);
select is(
  (select address from public.get_my_deposit_address()), pg_temp.addr(1),
  'and keeps it'
);
select is(
  (select currency from public.get_my_deposit_address()), 'usdt_bep20',
  'the address is for USDT on BNB Chain'
);
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal1', null);
select is(
  (select address from public.get_my_deposit_address()), pg_temp.addr(0),
  'a user who already has an address gets the same one'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal1', null);
select is(
  (select address from public.get_my_deposit_address()), pg_temp.addr(2),
  'the last free address goes to the next user'
);
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c', 'aal1', null);
select throws_ok(
  $$ select * from public.get_my_deposit_address() $$,
  'PT503', 'No deposit address is available right now', 'an empty pool says so'
);
select pg_temp.sign_out();
select throws_ok(
  $$ update public.deposit_addresses set user_id = '00000000-0000-4000-8000-00000000000c' where derivation_index = 1 $$,
  '23001', 'A deposit address never changes owner or value', 'an address never moves to another user'
);
select throws_ok(
  $$ update public.deposit_addresses set address = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' where derivation_index = 0 $$,
  '23001', 'A deposit address never changes owner or value', 'an address never changes'
);

-- Credited deposits.

select lives_ok(
  pg_temp.record_sql('0xt2:0', pg_temp.addr(0), '100'),
  'a normal deposit is recorded'
);
select is((pg_temp.dep('0xt2:0')).status, 'credited', 'it is credited at once');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 100.000000,
  'the user gets the full amount'
);
select is(pg_temp.bal('custody:self'), 150.000000, 'custody grows by the full amount');
select is(
  (select type from public.ledger_transactions where id = (pg_temp.dep('0xt2:0')).ledger_transaction_id),
  'deposit', 'the deposit is one ledger transaction'
);
select lives_ok(
  pg_temp.record_sql('0xt3:4', '0x' || upper(substr(pg_temp.addr(0), 3)), '20'),
  'an address written in capitals is the same address'
);
select is((pg_temp.dep('0xt3:4')).user_id, '00000000-0000-4000-8000-00000000000a'::uuid, 'and is credited to its user');
select lives_ok(
  pg_temp.record_sql('0xt4:0', pg_temp.addr(1), '30', '0.15'),
  'a deposit with a fee (another provider, some day) is recorded'
);
select is(pg_temp.bal('gateway_fees'), 0.150000, 'a fee would be the platform''s expense');
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000b'), 30.000000,
  'and the user still gets the full amount'
);

-- The same event twice is recorded once.
select is(
  pg_temp.record('0xt2:0', pg_temp.addr(0), '100'),
  (pg_temp.dep('0xt2:0')).id, 'a repeated event returns the same deposit'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 120.000000,
  'a repeated event credits nothing'
);
select throws_ok(
  pg_temp.record_sql('0xt2:0', pg_temp.addr(0), '1000'),
  'PT409', 'Payment 0xt2:0 was already recorded with other details',
  'the same event with another amount is refused'
);

-- The boundaries.
select lives_ok(pg_temp.record_sql('0xt5:0', pg_temp.addr(0), '10'), 'exactly the minimum is recorded');
select is((pg_temp.dep('0xt5:0')).status, 'credited', 'exactly the minimum is credited');
select lives_ok(pg_temp.record_sql('0xt6:0', pg_temp.addr(0), '9.999999'), 'an amount under the minimum is recorded');
select is((pg_temp.dep('0xt6:0')).hold_reason, 'below_minimum', 'it is held as below the minimum');
select lives_ok(pg_temp.record_sql('0xt7:0', pg_temp.addr(0), '1000'), 'exactly the review threshold is recorded');
select is((pg_temp.dep('0xt7:0')).status, 'credited', 'exactly the threshold is credited');
select lives_ok(pg_temp.record_sql('0xt8:0', pg_temp.addr(0), '1000.000001'), 'an amount above the threshold is recorded');
select is((pg_temp.dep('0xt8:0')).hold_reason, 'review_threshold', 'it is held for review');

-- Addresses that are not a user's: recorded, nothing booked.
insert into public.deposit_addresses (provider, currency, derivation_index, address)
values ('self', 'usdt_bep20', 3, pg_temp.addr(3));
select lives_ok(pg_temp.record_sql('0xt9:0', pg_temp.addr(3), '40'), 'a deposit to a pool address nobody has is recorded');
select ok(
  (pg_temp.dep('0xt9:0')).hold_reason = 'unknown_address'
    and (pg_temp.dep('0xt9:0')).user_id is null
    and (pg_temp.dep('0xt9:0')).ledger_transaction_id is null,
  'it is held with no user and nothing booked'
);
select lives_ok(pg_temp.record_sql('0xt10:0', '0xcccccccccccccccccccccccccccccccccccccccc', '30'), 'a deposit to an unknown address is recorded');
select is((pg_temp.dep('0xt10:0')).hold_reason, 'unknown_address', 'it is held as unknown');
select lives_ok(
  pg_temp.record_sql('0xt11:0', pg_temp.addr(0), '75.5', '0', 'usdt_erc20'),
  'a coin the address is not for is recorded'
);
select ok(
  (pg_temp.dep('0xt11:0')).hold_reason = 'wrong_asset' and (pg_temp.dep('0xt11:0')).amount is null,
  'it is held with nothing booked, its reported amount kept as text'
);

-- Malformed amounts are refused, never rounded.
select throws_ok(
  pg_temp.record_sql('0xt12:0', pg_temp.addr(0), '20.1234567'),
  '22023', 'The amount must be a decimal string with at most six decimals', 'a seventh decimal is refused'
);
select throws_ok(pg_temp.record_sql('0xt13:0', pg_temp.addr(0), '20', '20.000001'), '22023', null, 'a fee above the amount is refused');
select throws_ok(pg_temp.record_sql('0xt14:0', pg_temp.addr(0), '0'), '22023', null, 'a zero deposit is refused');

-- Releasing held deposits.

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b', 'aal2', 10);
select throws_ok(
  pg_temp.release_sql('0xt6:0', 'Small first deposit, approved'),
  '42501', 'Permission required: deposits.review', 'a user without the permission cannot release'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  pg_temp.release_sql('0xt6:0', 'Small first deposit, approved'),
  '42501', 'A fresh two-factor code is required', 'releasing needs a fresh code'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select throws_ok(pg_temp.release_sql('0xt6:0', ' '), '22023', 'A reason is required', 'releasing needs a reason');
select lives_ok(pg_temp.release_sql('0xt6:0', 'Small first deposit, approved'), 'the owner releases a held deposit');
select ok(
  (pg_temp.dep('0xt6:0')).status = 'released'
    and (pg_temp.dep('0xt6:0')).released_by = '00000000-0000-4000-8000-0000000000f0'
    and (pg_temp.dep('0xt6:0')).release_transaction_id is not null,
  'the deposit records who released it and the ledger transaction'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a'), 1139.999999,
  'the user now has 100 + 20 + 10 + 1000 + 9.999999'
);
select ok(
  exists (select 1 from public.audit_log where action = 'deposit.release' and target_id = (pg_temp.dep('0xt6:0')).id::text),
  'the release is in the audit log'
);
select throws_ok(pg_temp.release_sql('0xt6:0', 'Again'), 'PT409', null, 'a deposit is released once');
select throws_ok(
  pg_temp.release_sql('0xt9:0', 'Sent to an unused pool address'),
  '22023', null, 'a deposit with no booked value needs its USDT value'
);
select throws_ok(
  pg_temp.release_sql('0xt9:0', 'Sent to an unused pool address', '40'),
  '22023', 'Name the user this deposit belongs to', 'a deposit with no user needs its user'
);
select lives_ok(
  pg_temp.release_sql('0xt9:0', 'Sent to an unused pool address', '40', '00000000-0000-4000-8000-00000000000c'),
  'it is released to the user the admin names, with the value confirmed'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000c'), 40.000000,
  'that user is credited the confirmed value'
);
select pg_temp.sign_out();

-- Records never change except by a release.

select throws_ok(
  $$ update public.deposits set reported_amount = '1' where provider_payment_id = '0xt2:0' $$,
  '23001', null, 'a deposit cannot be edited'
);
select throws_ok(
  $$ update public.deposits
     set status = 'released', reported_amount = '1', release_transaction_id = ledger_transaction_id,
       released_at = now(), release_reason = 'Edited by hand'
     where provider_payment_id = '0xt8:0' $$,
  '23001', null, 'a release cannot change what the chain reported'
);
select throws_ok(
  $$ delete from public.deposit_addresses $$,
  '23001', 'Deposit records are never deleted', 'an address cannot be deleted'
);

-- The chain watcher's cursor.

select is(public.watcher_cursor(), null::bigint, 'the cursor starts empty');
select is(
  (select cardinality(public.watcher_addresses())), 4,
  'the watcher reads every pool address, given or not'
);
select is(public.watcher_advance(1001, 1000), true, 'the first run starts at the newest finalized block');
select is(public.watcher_cursor(), 1000::bigint, 'the cursor is at that block');
select is(public.watcher_advance(1001, 1100), true, 'the next run reads the next range');
select is(public.watcher_advance(1001, 1100), false, 'the same range cannot be read twice');
select is(public.watcher_advance(1150, 1200), false, 'a range that skips blocks is refused');
select throws_ok(
  $$ select public.watcher_advance(1101, 1000) $$,
  '22023', 'The cursor only moves forward', 'the cursor never goes back'
);

-- The start block: set once by the owner, before the first run.

create function pg_temp.start_sql(block bigint, reason text default 'First deposit on staging')
returns text language sql as
  $$ select format('select private.set_chain_start_block(%L, %L)', block, reason) $$;

select throws_ok(
  pg_temp.start_sql(141200000), 'PT409', 'The watcher already started: it has read up to block 1100',
  'a running watcher cannot be moved to a start block'
);
select is(public.watcher_cursor(), 1100::bigint, 'and its cursor stays');
update public.chain_scan_state set last_block = null where chain = 'bsc';
select throws_ok(pg_temp.start_sql(141200000, ' '), '22023', 'A reason is required', 'a start block needs a reason');
select throws_ok(pg_temp.start_sql(null), '22023', 'A block number is required', 'and a number');
select throws_ok(pg_temp.start_sql(14120000), '23514', null, 'a block from before the addresses existed is refused');
select is(public.watcher_cursor(), null::bigint, 'a refused start block changes nothing');
select lives_ok(pg_temp.start_sql(141300000), 'the owner sets the first block');
select lives_ok(pg_temp.start_sql(141200000), 'and may correct it before the first run');
select is(
  (select count(*)::integer from public.audit_log
   where action = 'chain_watcher.start_block' and reason = 'First deposit on staging'),
  2, 'each change is in the audit log with its reason'
);
select is(public.watcher_cursor(), 141199999::bigint, 'the first run reads from that block on');
select is(
  public.watcher_advance(141203001, 141203000), false,
  'a run that began before the start block was set cannot jump over it'
);
select is(public.watcher_advance(141200001, 141200500), false, 'the first range cannot skip the start block');
select is(public.watcher_advance(141200000, 141200500), true, 'the first range starts at it');
select is(public.watcher_advance(141200000, 141200500), false, 'and is not read twice');
select throws_ok(pg_temp.start_sql(141200000), 'PT409', null, 'after that the start block is fixed');

-- No minimum (the owner's decision of 2026-12-24): a setting of 0.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('deposits.min_amount', '"0"', now(), 'No minimum deposit', gen_random_uuid());
create temp table before_dust as
  select pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a') as available;
select lives_ok(pg_temp.record_sql('0xm0:0', pg_temp.addr(0), '1'), 'with no minimum, 1 USDT is recorded');
select is((pg_temp.dep('0xm0:0')).status, 'credited', 'and credited at once');
select lives_ok(
  pg_temp.record_sql('0xm0:1', pg_temp.addr(0), '0.000001'), 'so is the smallest amount the ledger holds'
);
select is(
  pg_temp.bal('available', '00000000-0000-4000-8000-00000000000a') - (select available from before_dust),
  1.000001, 'exactly what arrived, never rounded up'
);
select throws_ok(pg_temp.record_sql('0xm0:2', pg_temp.addr(0), '0'), '22023', null, 'zero is still refused');

-- Who may call what.

select ok(
  has_function_privilege('service_role', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.record_deposit(text, text, text, text, text, text, text, timestamptz)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.watcher_advance(bigint, bigint)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.watcher_advance(bigint, bigint)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.watcher_addresses()', 'EXECUTE'),
  'only the server records deposits and moves the cursor'
);
select ok(
  has_function_privilege('authenticated', 'public.get_my_deposit_address()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_deposit_address()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.release_held_deposit(bigint, text, uuid, text, uuid)', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.release_held_deposit(bigint, text, uuid, text, uuid)', 'EXECUTE')
    and not exists (
      select 1 from unnest(array['anon', 'authenticated', 'service_role']) as api_role
      where has_function_privilege(api_role, 'private.import_deposit_addresses(jsonb, text)', 'EXECUTE')
        or has_function_privilege(api_role, 'private.set_chain_start_block(bigint, text)', 'EXECUTE')
    ),
  'users get their own address, admins release, and only the SQL editor imports addresses or sets the start block'
);
select ok(
  not has_table_privilege('authenticated', 'public.deposits', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'public.deposit_addresses', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'public.deposits', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'public.chain_scan_state', 'SELECT,INSERT,UPDATE,DELETE'),
  'nobody touches the tables directly'
);

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every deposit');

select * from finish();
rollback;
