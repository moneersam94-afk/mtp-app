begin;

create extension if not exists pgtap with schema extensions;

select plan(39);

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
  select ('00000000-0000-4000-8000-000000000d' || name)::uuid
$$;

create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

-- An adjustment by the owner with a fresh code; the error's state and hint, or "no error".
create function pg_temp.adjust(p_user uuid, p_direction text, p_amount text, p_counter text,
  p_reason text default 'Fixing a wrong trade result', p_request uuid default gen_random_uuid())
returns text language plpgsql as $$
begin
  perform pg_temp.owner();
  return pg_temp.hint(format('select public.admin_adjust_balance(%L, %L, %L, %L, %L, %L)',
    p_user, p_direction, p_amount, p_counter, p_reason, p_request));
end;
$$;

create function pg_temp.balance(p_code text, p_user uuid default null) returns text language sql as
  $$ select balance::text from public.ledger_accounts where id = private.ledger_account(p_code, p_user) $$;

insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a1'), 'a@example.test', now()),
  (pg_temp.u('b1'), 'b@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
select pg_temp.fund(pg_temp.u('a1'), '500');

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions
          where role_key = 'owner' and permission_key = 'balances.adjust'),
  'the owner holds balances.adjust'
);
select ok(
  not has_function_privilege('anon', 'public.admin_adjust_balance(uuid, text, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_list_balance_adjustments(uuid)', 'EXECUTE'),
  'visitors cannot call them'
);
select is((select category from public.ledger_transaction_types where key = 'balance_adjustment'),
  'correction', 'subscribers see an adjustment as a correction');

-- Who may act -----------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok(format('select public.admin_adjust_balance(%L, ''credit'', ''10'', ''owner_capital'', ''Because'', gen_random_uuid())',
  pg_temp.u('b1')), '42501', 'Permission required: balances.adjust', 'a subscriber cannot adjust a balance');
select throws_ok(format('select * from public.admin_list_balance_adjustments(%L)', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.read', 'nor read the adjustments');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3600);
select throws_ok(format('select public.admin_adjust_balance(%L, ''credit'', ''10'', ''owner_capital'', ''Because'', gen_random_uuid())',
  pg_temp.u('a1')), '42501', 'A fresh two-factor code is required', 'the owner needs a fresh code');

-- What is refused -------------------------------------------------------------------------------

select is(pg_temp.adjust(pg_temp.u('a1'), 'gift', '10', 'owner_capital'), '22023:direction', 'an unknown direction');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '10', 'house_reserve'), '22023:counter',
  'a counter account outside the list');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '0', 'owner_capital'), '22023:amount', 'a zero amount');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '-5', 'owner_capital'), '22023:amount', 'a negative amount');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '1.1234567', 'owner_capital'), '22023:amount',
  'more than six decimals');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '100000000000000', 'owner_capital'), '22023:amount',
  'more than the ledger holds');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '10', 'owner_capital', '  '), '22023:reason', 'no reason');
select is(pg_temp.adjust('00000000-0000-4000-8000-0000000000f0', 'credit', '10', 'owner_capital'), 'PT409:self',
  'not on the admin''s own account');
select is(pg_temp.adjust('00000000-0000-4000-8000-0000000000ff', 'credit', '10', 'owner_capital'), 'P0002:',
  'not on an account that does not exist');
select is(pg_temp.adjust(pg_temp.u('a1'), 'debit', '500.000001', 'owner_capital'), '23514:balance',
  'never below zero');
select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '1', 'marketing_budget'), '23514:budget',
  'not from a marketing budget that is empty');
select is((select count(*)::integer from public.ledger_transactions where type = 'balance_adjustment'), 0,
  'nothing refused was posted');

-- Adding --------------------------------------------------------------------------------------

select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '100.5', 'owner_capital', 'Missed trade profit',
  '00000000-0000-4000-8000-00000000d001'), 'no error', 'the owner adds 100.5 from owner capital');
select is(pg_temp.balance('available', pg_temp.u('a1')), '600.500000', 'the subscriber has 600.5');
select is(pg_temp.balance('owner_capital'), '-100.500000', 'owner capital paid it');
select is(
  (select payload - 'transaction_id' from public.notification_outbox
   where user_id = pg_temp.u('a1') and event = 'account.balance_adjusted'),
  '{"amount": "100.500000", "reason": "Missed trade profit", "direction": "credit"}'::jsonb,
  'the subscriber is told the amount and the reason'
);
select is(
  (select count(*)::integer from private.notification_email_deliveries d
   join public.notification_outbox o on o.id = d.outbox_id where o.event = 'account.balance_adjusted'),
  1, 'and gets it by email'
);
select is(
  (select after - 'transaction_id' from public.audit_log where action = 'subscriber.balance_adjusted'),
  '{"amount": "100.500000", "counter": "owner_capital", "direction": "credit"}'::jsonb,
  'the audit log keeps the adjustment'
);
select is((select reason from public.audit_log where action = 'subscriber.balance_adjusted'),
  'Missed trade profit', 'with its reason');

select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(
  (select type || ' ' || category || ' ' || amount from public.get_my_wallet_history() order by entry_id desc limit 1),
  'balance_adjustment correction 100.500000', 'the subscriber sees it in the wallet'
);

-- The same request --------------------------------------------------------------------------

select is(pg_temp.adjust(pg_temp.u('a1'), 'credit', '100.5', 'owner_capital', 'Missed trade profit',
  '00000000-0000-4000-8000-00000000d001'), 'no error', 'sending the same request again');
select is(pg_temp.balance('available', pg_temp.u('a1')), '600.500000', 'adds nothing more');
select is((select count(*)::integer from public.notification_outbox where event = 'account.balance_adjusted'), 1,
  'tells the subscriber once');
select is((select count(*)::integer from public.audit_log where action = 'subscriber.balance_adjusted'), 1,
  'and is recorded once');
select is(pg_temp.adjust(pg_temp.u('b1'), 'credit', '100.5', 'owner_capital', 'Missed trade profit',
  '00000000-0000-4000-8000-00000000d001'), 'PT409:', 'the same request id for another account is refused');

-- Taking ---------------------------------------------------------------------------------------

select is(pg_temp.adjust(pg_temp.u('a1'), 'debit', '50', 'platform_revenue', 'Duplicate deposit credit'),
  'no error', 'the owner takes 50 into platform revenue');
select is(pg_temp.balance('available', pg_temp.u('a1')), '550.500000', 'the subscriber has 550.5');
select is(pg_temp.balance('platform_revenue'), '50.000000', 'platform revenue received it');
select is(pg_temp.adjust(pg_temp.u('a1'), 'debit', '550.5', 'owner_capital', 'Everything back'),
  'no error', 'the whole balance may be taken, down to zero');

-- From the marketing budget ---------------------------------------------------------------------

select private.post_transaction('marketing_funding', 'test-budget-d', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '20'),
  jsonb_build_object('account', private.ledger_account('marketing_budget'), 'amount', '-20')));
select is(pg_temp.adjust(pg_temp.u('b1'), 'credit', '15', 'marketing_budget', 'Goodwill after an outage'),
  'no error', 'a credit from the marketing budget');
select is(pg_temp.balance('marketing_budget'), '5.000000', 'leaves 5 in the budget');

-- The list and the ledger ----------------------------------------------------------------------

select pg_temp.owner();
select is(
  (select string_agg(direction || ' ' || amount || ' ' || counter || ' ' || actor_email, ', ')
   from public.admin_list_balance_adjustments(pg_temp.u('a1'))),
  'debit 550.500000 owner_capital owner@example.test, debit 50.000000 platform_revenue owner@example.test, '
    || 'credit 100.500000 owner_capital owner@example.test',
  'the adjustments of one subscriber, newest first'
);
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every adjustment');

select * from finish();
rollback;
