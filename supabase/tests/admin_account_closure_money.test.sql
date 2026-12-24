begin;

create extension if not exists pgtap with schema extensions;

select plan(31);

-- What still reaches a closed account (owner's decisions of 2026-12-24): a deposit is held
-- with its own reason and never released to it, and as a referrer it earns nothing.

create function pg_temp.owner() returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', '00000000-0000-4000-8000-0000000000f0', 'role', 'authenticated', 'aal', 'aal2',
    'amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10),
      jsonb_build_object('method', 'otp', 'timestamp', 1)))::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000f' || name)::uuid
$$;

create function pg_temp.bal(p_code text, p_user uuid default null) returns numeric language sql as $$
  select -coalesce(sum(e.amount), 0) from public.ledger_entries e
  where e.account_id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  perform pg_temp.owner();
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

create function pg_temp.refer(p_user uuid, p_referrer uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform public.settle_referral((select referral_code from public.profiles where id = p_referrer));
end;
$$;

-- A deposit as the chain watcher reports it.
create function pg_temp.arrive(p_payment text, p_address text, p_amount text) returns bigint language sql as $$
  select public.record_deposit('self', p_payment, p_address, 'usdt_bep20', p_amount, '0')
$$;
create function pg_temp.dep(p_payment text) returns public.deposits language sql as $$
  select * from public.deposits where provider_payment_id = p_payment
$$;

-- x invited r, r invited e1, e1 invited e2.
insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('01'), 'x@example.test', now()), (pg_temp.u('02'), 'r@example.test', now()),
  (pg_temp.u('11'), 'e1@example.test', now()), (pg_temp.u('12'), 'e2@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('risk.max_trade_size', '"100000"', now(), 'Test values', gen_random_uuid()),
  ('referral.enabled', 'true', now(), 'Test values', gen_random_uuid());
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select s.key,
  case s.value_type
    when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
    when 'integer' then '"5"'::jsonb
    when 'duration' then '"PT15M"'::jsonb
  end,
  now(), 'Test values', gen_random_uuid()
from public.settings s
where s.key in (select private.missing_settings('trades'));
select pg_temp.owner();
select public.admin_set_marketing_budget('12', gen_random_uuid());

select pg_temp.refer(pg_temp.u('02'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('11'), pg_temp.u('02'));
select pg_temp.refer(pg_temp.u('12'), pg_temp.u('11'));

-- r has a permanent deposit address, and closes its account.
insert into public.deposit_addresses (provider, currency, derivation_index, address, user_id, assigned_at)
values ('self', 'usdt_bep20', 900, '0x' || repeat('02', 20), pg_temp.u('02'), now());
insert into public.support_tickets (user_id, request_id, category, subject)
values (pg_temp.u('02'), gen_random_uuid(), 'account', 'Please close my account');

select is(private.referral_share(pg_temp.u('02'), 1), private.setting_numeric('ranks.member.gen1_share'),
  'r earns a first-generation share before closing');
select ok(private.referral_share(pg_temp.u('02'), 1) > 0 and private.referral_share(pg_temp.u('02'), 2) > 0,
  'above zero, like its second-generation share');
select is(pg_temp.hint(format('select public.admin_close_account(%L, %L, ''Asked in their ticket'', gen_random_uuid())',
  pg_temp.u('02'), (select id from public.support_tickets where user_id = pg_temp.u('02')))), 'no error', 'r''s account is closed');

-- A deposit after the closure ------------------------------------------------------------------

select lives_ok($$ select pg_temp.arrive('0xlate:0', '0x' || repeat('02', 20), '25') $$, 'a late deposit is recorded');
select is((pg_temp.dep('0xlate:0')).status || ':' || (pg_temp.dep('0xlate:0')).hold_reason, 'held:account_closed',
  'held, because the account is closed');
select is(pg_temp.bal('available', pg_temp.u('02')), 0::numeric, 'nothing is credited to the closed account');
select is(pg_temp.bal('pending_deposits'), 25::numeric, 'the money waits in the suspense account');
select is(pg_temp.arrive('0xlate:0', '0x' || repeat('02', 20), '25'), (pg_temp.dep('0xlate:0')).id,
  'the same notice again returns the same deposit');
select is(pg_temp.bal('pending_deposits'), 25::numeric, 'and books nothing more');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.release_held_deposit(%s, ''Release it'', gen_random_uuid())',
  (pg_temp.dep('0xlate:0')).id)), 'PT409:account_closed', 'it cannot be released to the closed account');
select is((pg_temp.dep('0xlate:0')).status, 'held', 'it stays held');
select pg_temp.arrive('0xstray:0', '0x' || repeat('ee', 20), '30');
select is((pg_temp.dep('0xstray:0')).hold_reason, 'unknown_address', 'a deposit to an address nobody has');
select is(pg_temp.hint(format('select public.release_held_deposit(%s, ''Release it'', gen_random_uuid(), ''30'', %L)',
  (pg_temp.dep('0xstray:0')).id, pg_temp.u('02'))), 'PT409:account_closed', 'is not given to the closed account either');
select is(pg_temp.hint(format('select public.release_held_deposit(%s, ''Release it'', gen_random_uuid(), ''30'', %L)',
  (pg_temp.dep('0xstray:0')).id, pg_temp.u('01'))), 'no error', 'but still is to an open one');
select is(pg_temp.bal('available', pg_temp.u('01')), 30::numeric, 'which gets the money');

-- A closed referrer ----------------------------------------------------------------------------

select is(private.referral_share(pg_temp.u('02'), 1) + private.referral_share(pg_temp.u('02'), 2), 0::numeric,
  'both of r''s shares are 0 now');

-- e1 and e2 each put 1000 in a trade at a 10% fee, and it makes 10%: a fee of 10 from each.
create temporary table t (id bigint);
select pg_temp.owner();
insert into t select public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
  '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid());
select private.post_transaction('deposit', 'fund:' || u, jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '1000'),
  jsonb_build_object('account', private.ledger_account('available', u), 'amount', '-1000')))
from unnest(array[pg_temp.u('11'), pg_temp.u('12')]) as u;
insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
  source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
select (select id from t), u, 1000, private.post_transaction('trade_join', 'test-join:' || u, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('available', u), 'amount', '1000'),
    jsonb_build_object('account', private.ledger_account('in_trades', u), 'amount', '-1000'))),
  'code', gen_random_uuid(), 'bronze', 10, true, private.quota_week()
from unnest(array[pg_temp.u('11'), pg_temp.u('12')]) as u;
select pg_temp.owner();
select public.mark_trade_executed((select id from t), gen_random_uuid());
select public.close_trade((select id from t), '10', null, null, null, null, gen_random_uuid());

select is(pg_temp.bal('available', pg_temp.u('02')), 0::numeric, 'r gets no share of either fee');
select is(pg_temp.bal('available', pg_temp.u('01')),
  30 + 10 * private.setting_numeric('ranks.member.gen2_share') / 100, 'x, open, keeps its share of e1''s fee');
select is(pg_temp.bal('available', pg_temp.u('11')),
  1090 + 10 * private.setting_numeric('ranks.member.gen1_share') / 100, 'and e1 its share of e2''s');
select is(pg_temp.bal('platform_revenue'),
  20 - 10 * private.setting_numeric('ranks.member.gen2_share') / 100
    - 10 * private.setting_numeric('ranks.member.gen1_share') / 100,
  'what r would have earned stays with the platform');

insert into public.kyc_status (user_id, status) values (pg_temp.u('11'), 'approved');
select private.record_referral_qualifications();
select is(
  (select status || ':' || unpaid_reason || ':' || coalesce(transaction_id::text, 'nothing moved')
   from public.joining_rewards where referee_id = pg_temp.u('11')),
  'unpaid:account_closed:nothing moved', 'no joining reward for a closed referrer, with the reason written');
select is(pg_temp.bal('marketing_budget'), 12::numeric, 'the marketing budget keeps it');

select is((select coalesce(sum(abs(a.balance)), 0) from public.ledger_accounts a where a.owner_id = pg_temp.u('02')),
  0::numeric, 'every balance of the closed account is still zero');

-- Reopened: the held money can be given to its owner --------------------------------------------

select is(pg_temp.hint(format('select public.admin_reopen_account(%L, ''r-again@example.test'', ''Asked to come back'', gen_random_uuid())',
  pg_temp.u('02'))), 'no error', 'r''s account is reopened');
select is((pg_temp.dep('0xlate:0')).status, 'held', 'the late deposit is still held: reopening releases nothing');
select is(pg_temp.hint(format('select public.release_held_deposit(%s, ''Account reopened'', gen_random_uuid())',
  (pg_temp.dep('0xlate:0')).id)), 'no error', 'the admin releases it with the usual action');
select is(pg_temp.bal('available', pg_temp.u('02')), 25::numeric, 'and r has the money');
select is(pg_temp.bal('pending_deposits'), 0::numeric, 'which left the suspense account');
select pg_temp.arrive('0xnew:0', '0x' || repeat('02', 20), '5');
select isnt((pg_temp.dep('0xnew:0')).hold_reason, 'account_closed', 'a new deposit follows the usual rules again');
select is(private.referral_share(pg_temp.u('02'), 1), private.setting_numeric('ranks.member.gen1_share'),
  'r earns its referral share again');
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');

select * from finish();
rollback;
