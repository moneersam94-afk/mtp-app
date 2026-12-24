begin;

create extension if not exists pgtap with schema extensions;

select plan(14);

create function pg_temp.sign_in(user_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', 'aal2',
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp',
      'timestamp', extract(epoch from now())::bigint - 10))
  )::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000b' || name)::uuid
$$;

insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a1'), 'held@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Held as the chain watcher holds them: a small one waits in pending deposits, an unknown
-- address has no amount or account yet.
insert into public.deposits (provider, provider_payment_id, address, user_id, currency, amount, fee,
  reported_amount, status, hold_reason, ledger_transaction_id)
values ('self', 'held-b1', '0x' || repeat('b1', 20), pg_temp.u('a1'), 'usdt_bep20', 4, 0, '4', 'held',
  'below_minimum', private.post_transaction('deposit_held', 'screens-held-b1', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '4'),
    jsonb_build_object('account', private.ledger_account('pending_deposits'), 'amount', '-4'))));
insert into public.deposits (provider, provider_payment_id, address, currency, reported_amount, status, hold_reason)
values ('self', 'held-b2', '0x' || repeat('b2', 20), 'usdt_bep20', '12', 'held', 'unknown_address');

-- Who may read ---------------------------------------------------------------------------

select pg_temp.sign_in(pg_temp.u('a1'));
select throws_ok('select * from public.admin_list_audit()', '42501', 'Permission required: audit.read',
  'a subscriber cannot read the audit log');
select throws_ok('select * from public.admin_list_held_deposits()', '42501',
  'Permission required: deposits.review', 'nor the held deposits');
select is(public.get_platform_notice(), '{"maintenance": false}'::jsonb,
  'a subscriber reads whether the platform is in maintenance');
select ok(
  not has_function_privilege('anon', 'public.admin_list_audit(text, bigint)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_list_held_deposits()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_platform_notice()', 'EXECUTE'),
  'visitors call none of them'
);

-- Held deposits ----------------------------------------------------------------------------

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0');
select is(
  (select string_agg(provider_payment_id, ',' order by d.id) from public.deposits d
   where d.id in (select id from public.admin_list_held_deposits())),
  'held-b1,held-b2', 'the owner sees both held deposits'
);
select is(
  (select row(user_email, amount, hold_reason)::text from public.admin_list_held_deposits()
   where address = '0x' || repeat('b1', 20)),
  row('held@example.test', '4.000000', 'below_minimum')::text,
  'with its account, amount and why it is held'
);
select is(
  (select user_id from public.admin_list_held_deposits() where hold_reason = 'unknown_address'), null,
  'an unknown address has no account'
);

-- Released, it leaves the list.
select public.release_held_deposit(
  (select id from public.deposits where provider_payment_id = 'held-b1'), 'Small but real', gen_random_uuid());
select is((select count(*)::integer from public.admin_list_held_deposits()), 1,
  'a released deposit leaves the list');

-- The audit log ------------------------------------------------------------------------------

select ok((select count(*) from public.admin_list_audit()) > 0, 'the owner reads the audit log');
select is(
  (select action from public.admin_list_audit('deposit.') limit 1), 'deposit.release',
  'narrowed by the start of an action'
);
select is(
  (select actor_email || ' ' || reason from public.admin_list_audit('deposit.release') limit 1),
  'owner@example.test Small but real', 'with who did it and why'
);
select ok(
  not exists (select 1 from public.admin_list_audit(null, (select min(id) from public.admin_list_audit()))
              where id >= (select min(id) from public.admin_list_audit())),
  'the next page holds only older entries'
);

-- Maintenance --------------------------------------------------------------------------------

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('platform.maintenance_mode', 'true', now(), 'Planned upgrade', gen_random_uuid());
select pg_temp.sign_in(pg_temp.u('a1'));
select is(public.get_platform_notice(), '{"maintenance": true}'::jsonb, 'the banner shows when it is on');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');

select * from finish();
rollback;
