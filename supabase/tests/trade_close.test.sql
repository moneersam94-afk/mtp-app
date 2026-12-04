begin;

create extension if not exists pgtap with schema extensions;

select plan(96);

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
  select ('00000000-0000-4000-8000-0000000002' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

create function pg_temp.bal(p_code text, p_owner uuid default null) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;

create function pg_temp.new_trade(p_name text, p_loss text default '5') returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
    '10000', '1', '5000', '1950.5', p_loss, false, false, null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;

-- A participation with a chosen amount and fee, written directly: joining and its limits
-- are task 1.6's tests; these amounts are the spec's.
create function pg_temp.put(p_user uuid, p_name text, p_amount text, p_fee numeric default 15)
returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (pg_temp.id(p_name), p_user, p_amount::numeric, private.post_transaction(
    'trade_join', 'test-join:' || pg_temp.id(p_name) || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', p_fee, true, private.quota_week());
$$;

create function pg_temp.execute(p_name text) returns void language sql as $$
  select pg_temp.owner();
  select public.mark_trade_executed(pg_temp.id(p_name), gen_random_uuid());
$$;

create function pg_temp.close(p_name text, p_percent text, p_reason text default null,
  p_request uuid default gen_random_uuid()) returns integer language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.close_trade(pg_temp.id(p_name), p_percent, p_reason, null, null, null, p_request);
end;
$$;

create function pg_temp.correct(p_name text, p_percent text, p_reason text default 'Wrong figure typed')
returns integer language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.correct_trade_result(pg_temp.id(p_name), p_percent, p_reason, gen_random_uuid());
end;
$$;

create function pg_temp.line(p_user uuid, p_name text) returns public.trade_settlement_lines language sql as $$
  select * from public.trade_settlement_lines
  where user_id = p_user and trade_id = pg_temp.id(p_name) order by version desc limit 1
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'), (pg_temp.u('d1'), 'd@example.test'),
  (pg_temp.u('e1'), 'e@example.test'),
  (pg_temp.u('21'), 'r1@example.test'), (pg_temp.u('22'), 'r2@example.test'),
  (pg_temp.u('23'), 'p@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Trades open: every setting they need gets a value, the trade size limit a large one.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.max_trade_size', '"100000"', now(), 'Test values', gen_random_uuid());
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

select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '500');
select pg_temp.fund(pg_temp.u('c1'), '2500');
select pg_temp.fund(pg_temp.u('d1'), '1200');
select pg_temp.fund(pg_temp.u('e1'), '100');
select pg_temp.fund(pg_temp.u('23'), '1000');

-- 22 came through 21's link, and 23 through 22's.
select pg_temp.sign_in(pg_temp.u('22'), 'aal1', null);
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('21')));
select pg_temp.sign_in(pg_temp.u('23'), 'aal1', null);
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('22')));

-- What exists and who may call it.

select ok(
  has_function_privilege('authenticated', 'public.close_trade(bigint, text, text, text, text, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.correct_trade_result(bigint, text, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.preview_trade_result(bigint, text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.attach_trade_proof(bigint, text, uuid)', 'EXECUTE'),
  'signed-in users may call the closing functions, which check the permission themselves'
);
select ok(
  not has_function_privilege('anon', 'public.close_trade(bigint, text, text, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.preview_trade_result(bigint, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.i_have_permission(text)', 'EXECUTE'),
  'visitors may not'
);
select is(
  (select array_agg(key || ':' || category order by key) from public.ledger_transaction_types
   where key in ('trade_return', 'trade_profit', 'trade_loss', 'performance_fee',
     'referral_share_first', 'referral_share_second')),
  array['performance_fee:performance_fee', 'referral_share_first:referral_reward_gen1',
    'referral_share_second:referral_reward_gen2', 'trade_loss:trade_result',
    'trade_profit:trade_result', 'trade_return:trade'],
  'each part of a closing is its own kind of movement'
);
select is(
  (select kind || ':' || non_negative from public.ledger_accounts where code = 'correction_losses'),
  'expense:false', 'what a correction cannot take back is the platform''s recorded loss'
);
select is(
  (select file_size_limit::text || ' ' || public::text || ' ' || array_to_string(allowed_mime_types, ',')
   from storage.buckets where id = 'trade-proofs'),
  '10485760 false image/png,image/jpeg,image/webp,application/pdf',
  'proofs: a private bucket, 10 MB, pictures and PDFs'
);
select is(
  (select array_agg(cmd::text order by cmd::text) from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname like 'trade_proofs%'),
  array['INSERT', 'SELECT'], 'admins upload and read proofs; nobody replaces or deletes one'
);
select ok(
  (select bool_and(coalesce(qual, with_check) like '%i_have_permission(''trades.manage''::text)%')
   from pg_policies where schemaname = 'storage' and policyname like 'trade_proofs%'),
  'and only those who manage trades'
);
select pg_temp.owner();
select ok(public.i_have_permission('trades.manage'), 'the owner manages trades');
select pg_temp.sign_in(pg_temp.u('a1'), 'aal2', 10);
select ok(not public.i_have_permission('trades.manage'), 'a subscriber does not');

-- The amounts: the spec's examples, exactly, and the rounding rule.

select results_eq(
  $$ select profit, fee, profit - fee, 1000 + profit - fee
     from private.settle_amounts(1000, 15, 5, 0, 0) $$,
  $$ values (50::numeric(20, 6), 7.5::numeric(20, 6), 42.5::numeric(20, 6), 1042.5::numeric(20, 6)) $$,
  'spec: 1000 at +5% with a 15% fee gives 50, 7.50, 42.50 and 1042.50'
);
select results_eq(
  $$ select profit, fee, 500 + profit - fee from private.settle_amounts(500, 15, 5, 0, 0) $$,
  $$ values (25::numeric(20, 6), 3.75::numeric(20, 6), 521.25::numeric(20, 6)) $$, 'spec: 500 gives 25, 3.75 and 521.25'
);
select results_eq(
  $$ select profit, fee, 2500 + profit - fee from private.settle_amounts(2500, 15, 5, 0, 0) $$,
  $$ values (125::numeric(20, 6), 18.75::numeric(20, 6), 2606.25::numeric(20, 6)) $$, 'spec: 2500 gives 125, 18.75 and 2606.25'
);
select results_eq(
  $$ select loss, fee, 1000 - loss from private.settle_amounts(1000, 15, -3, 0, 0) $$,
  $$ values (30::numeric(20, 6), 0::numeric(20, 6), 970::numeric(20, 6)) $$, 'spec: at -3% the 1000 returns 970, with no fee'
);
select results_eq(
  $$ select fee, first_amount, second_amount from private.settle_amounts(10000, 15, 1, 10, 5) $$,
  $$ values (15::numeric(20, 6), 1.5::numeric(20, 6), 0.75::numeric(20, 6)) $$,
  'spec: a profit of 100 pays a fee of 15, 1.5 to the first generation and 0.75 to the second'
);
select results_eq(
  $$ select fee, first_amount, second_amount, fee - first_amount - second_amount
     from private.settle_amounts(10000, 13, 10, 15, 5) $$,
  $$ values (130::numeric(20, 6), 19.5::numeric(20, 6), 6.5::numeric(20, 6), 104::numeric(20, 6)) $$,
  'spec: Gold, a profit of 1000: fee 130, an Ambassador 19.5, a Member 6.5, the platform 104'
);
select results_eq(
  $$ select profit, fee from private.settle_amounts(10, 15, 0.3333, 0, 0) $$,
  $$ values (0.03333::numeric(20, 6), 0.004999::numeric(20, 6)) $$,
  'every amount is cut at six decimals: the fee 0.0049995 is 0.004999, never rounded up'
);
select is((select loss from private.settle_amounts(0.000003, 15, -33.3333, 0, 0)), 0::numeric,
  'a loss is cut toward zero too: never rounded up against the participant');
select is((select loss from private.settle_amounts(250, 15, -100, 0, 0)), 250::numeric,
  'at -100% the whole amount is lost, never more');
select is((select profit + loss + fee from private.settle_amounts(250, 15, 0, 0, 0)), 0::numeric,
  'a zero result moves nothing');

select is(private.parse_result_percent(' -3.1234 '), -3.1234::numeric, 'a result has up to four decimals');
select throws_ok($$ select private.parse_result_percent('1.23456') $$, '22023', null, 'not five');
select throws_ok($$ select private.parse_result_percent('-100.0001') $$, '22023', null, 'never below -100');
select throws_ok($$ select private.parse_result_percent('5%') $$, '22023', null, 'a number only');

-- The spec's trade: 1000, 500 and 2500 at a 15% fee.

select pg_temp.new_trade('x');
select pg_temp.put(pg_temp.u('a1'), 'x', '1000');
select pg_temp.put(pg_temp.u('b1'), 'x', '500');
select pg_temp.put(pg_temp.u('c1'), 'x', '2500');

select throws_ok($$ select pg_temp.close('x', '5') $$, 'PT409', null, 'a trade that was not executed cannot close');
select pg_temp.execute('x');

select pg_temp.sign_in(pg_temp.u('a1'), 'aal2', 10);
select throws_ok($$ select * from public.preview_trade_result(pg_temp.id('x'), '5') $$, '42501', null,
  'a subscriber cannot see a preview');
select pg_temp.owner();
select results_eq(
  $$ select email, amount, profit, fee, net, returned, change
     from public.preview_trade_result(pg_temp.id('x'), '5') $$,
  $$ values
    ('a@example.test', '1000.000000', '50.000000', '7.500000', '42.500000', '1042.500000', '42.500000'),
    ('b@example.test', '500.000000', '25.000000', '3.750000', '21.250000', '521.250000', '21.250000'),
    ('c@example.test', '2500.000000', '125.000000', '18.750000', '106.250000', '2606.250000', '106.250000') $$,
  'the preview shows the spec''s numbers'
);
select is(pg_temp.bal('in_trades', pg_temp.u('a1')), 1000::numeric, 'a preview moves nothing');

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 100000);
select throws_ok(
  $$ select public.close_trade(pg_temp.id('x'), '5', null, null, null, null, gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'closing needs a fresh two-factor code'
);

select set_config('test.close_x', gen_random_uuid()::text, true);
select is(pg_temp.close('x', '5', null, current_setting('test.close_x')::uuid), 3, 'the trade closes for three');
select results_eq(
  $$ select pg_temp.bal('available', u), pg_temp.bal('in_trades', u)
     from unnest(array[pg_temp.u('a1'), pg_temp.u('b1'), pg_temp.u('c1')]) with ordinality as x(u, n) order by n $$,
  $$ values (1042.5::numeric(20, 6), 0::numeric(20, 6)), (521.25::numeric(20, 6), 0::numeric(20, 6)), (2606.25::numeric(20, 6), 0::numeric(20, 6)) $$,
  'each gets the amount back with the profit, less the fee'
);
select is(pg_temp.bal('platform_revenue'), 30::numeric, 'the fees, 7.50 + 3.75 + 18.75, are platform revenue');
select is(pg_temp.bal('trading_account'), 200::numeric, 'the profit came from the trading account');
select is(
  (select status || ' ' || result_percent from public.trades where id = pg_temp.id('x')),
  'closed 5.0000', 'the trade is closed with its result'
);
select is(
  (select count(*)::integer from public.trade_participations where trade_id = pg_temp.id('x') and status = 'closed'),
  3, 'every participation is closed'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'trade.closed'
   and (payload ->> 'trade_id')::bigint = pg_temp.id('x')),
  3, 'every participant is told'
);
select is(
  (select payload ->> 'returned' from public.notification_outbox
   where event = 'trade.closed' and user_id = pg_temp.u('a1')),
  '1042.500000', 'with what came back'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'trade.close' and target_id = pg_temp.id('x')::text),
  1, 'the closing is in the audit log'
);
select is(pg_temp.close('x', '5', null, current_setting('test.close_x')::uuid), 3,
  'the same request again changes nothing');
select is(
  (select count(*)::integer from public.ledger_transactions
   where reference_type = 'trade' and reference_id = pg_temp.id('x')::text and type = 'trade_profit'),
  3, 'and pays nobody twice'
);
select throws_ok(
  $$ select pg_temp.close('x', '6') $$,
  'PT409', 'Only an executed trade can be closed; this one is closed', 'a closed trade cannot close again'
);
select is(private.quota_used(pg_temp.u('a1')), 1, 'a closed trade still used its slot in the week');
select throws_ok(
  $$ update public.trades set result_percent = 6 where id = pg_temp.id('x') $$,
  '23001', 'A finished trade never changes', 'a closed trade never changes'
);
select throws_ok(
  $$ update public.trade_settlement_lines set profit = 0 where trade_id = pg_temp.id('x') $$,
  '23001', null, 'a line is never changed'
);
select throws_ok(
  $$ delete from public.trade_settlement_lines where trade_id = pg_temp.id('x') $$,
  '23001', null, 'or removed'
);

-- A loss: no fee, the trading account pays nothing out.

select pg_temp.new_trade('y');
select pg_temp.put(pg_temp.u('d1'), 'y', '1000');
select pg_temp.execute('y');
select is(pg_temp.close('y', '-3'), 1, 'a losing trade closes');
select is(pg_temp.bal('available', pg_temp.u('d1')), 1170::numeric, 'the 1000 returns as 970');
select is(
  (select count(*)::integer from public.ledger_transactions
   where reference_id = pg_temp.id('y')::text and type = 'performance_fee'),
  0, 'a loss charges no fee'
);
select is(pg_temp.bal('trading_account'), 170::numeric, 'the loss came out of the trading account');

-- Past the declared max-loss: only with a reason.

select pg_temp.new_trade('z', '5');
select pg_temp.put(pg_temp.u('d1'), 'z', '100');
select pg_temp.execute('z');
select throws_like($$ select pg_temp.close('z', '-6') $$, '%above the declared max-loss%',
  'a loss past the declared max-loss needs a reason');
select is(pg_temp.close('z', '-6', 'Price gap at the open'), 1, 'with one, it closes');
select is((select over_limit_reason from public.trades where id = pg_temp.id('z')), 'Price gap at the open',
  'and the reason stays with the trade');
select is(pg_temp.bal('available', pg_temp.u('d1')), 1164::numeric, 'the loss is what the result says');

-- Zero, and nobody in.

select pg_temp.new_trade('w');
select pg_temp.put(pg_temp.u('e1'), 'w', '50');
select pg_temp.execute('w');
select is(pg_temp.close('w', '0'), 1, 'a zero result closes');
select is(pg_temp.bal('available', pg_temp.u('e1')), 100::numeric, 'the amount comes back exactly');
select pg_temp.new_trade('empty');
select pg_temp.execute('empty');
select is(pg_temp.close('empty', '2.5'), 0, 'a trade nobody joined closes with its result');
select is(
  (select count(*)::integer from public.ledger_transactions where reference_id = pg_temp.id('empty')::text),
  0, 'and moves no money'
);

-- Proofs: optional at closing, attached later.

select pg_temp.owner();
insert into storage.objects (bucket_id, name) values ('trade-proofs', pg_temp.id('x') || '/statement.png');
select throws_ok(
  $$ select public.attach_trade_proof(pg_temp.id('x'), pg_temp.id('y') || '/statement.png', gen_random_uuid()) $$,
  '22023', null, 'a proof must be in the trade''s own folder'
);
select throws_ok(
  $$ select public.attach_trade_proof(pg_temp.id('x'), pg_temp.id('x') || '/other.png', gen_random_uuid()) $$,
  'P0002', null, 'and uploaded first'
);
select lives_ok(
  $$ select public.attach_trade_proof(pg_temp.id('x'), pg_temp.id('x') || '/statement.png', gen_random_uuid()) $$,
  'a closed trade gets its proof later'
);
select results_eq(
  $$ select id, proofs from public.admin_list_trades() where id in (pg_temp.id('x'), pg_temp.id('y')) order by id $$,
  $$ values (pg_temp.id('x'), 1), (pg_temp.id('y'), 0) $$,
  'the admin sees which closed trades still wait for a proof'
);

-- A correction: +5% was a typo for +3%.

select throws_ok($$ select pg_temp.correct('x', '3', ' ') $$, '22023', null, 'a correction needs a reason');
select throws_ok($$ select pg_temp.correct('x', '5') $$, 'PT409', null, 'and a different result');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 100000);
select throws_ok(
  $$ select public.correct_trade_result(pg_temp.id('x'), '3', 'Typo', gen_random_uuid()) $$,
  '42501', null, 'and a fresh two-factor code'
);
select pg_temp.owner();
select results_eq(
  $$ select email, net, change, shortfall from public.preview_trade_result(pg_temp.id('x'), '3') $$,
  $$ values
    ('a@example.test', '25.500000', '-17.000000', '0.000000'),
    ('b@example.test', '12.750000', '-8.500000', '0.000000'),
    ('c@example.test', '63.750000', '-42.500000', '0.000000') $$,
  'the preview shows what the correction changes for each'
);
select is(pg_temp.correct('x', '3'), 3, 'the correction changes three participants');
select results_eq(
  $$ select pg_temp.bal('available', u)
     from unnest(array[pg_temp.u('a1'), pg_temp.u('b1'), pg_temp.u('c1')]) with ordinality as x(u, n) order by n $$,
  $$ values (1025.5::numeric(20, 6)), (512.75::numeric(20, 6)), (2563.75::numeric(20, 6)) $$,
  'each balance is what +3% would have given'
);
select is(pg_temp.bal('platform_revenue'), 18::numeric, 'the fees are what +3% gives: 4.50 + 2.25 + 11.25');
select is(pg_temp.bal('trading_account'), 84::numeric, 'and the trading account shows +120 on this trade, not +200');
select is(
  (select count(*)::integer from public.ledger_transactions
   where reference_id = pg_temp.id('x')::text and type = 'trade_profit'),
  3, 'the original movements are still there'
);
select is(
  (select count(*)::integer from public.ledger_transactions
   where reference_id = pg_temp.id('x')::text and type = 'trade_result_correction'
     and reason = 'Wrong figure typed'),
  3, 'the correction is new movements with the reason'
);
select is((select result_percent from public.trades where id = pg_temp.id('x')), 5.0000::numeric(9, 4),
  'the result first entered stays on the trade');
select results_eq(
  $$ select version, result_percent, reason from public.admin_trade_corrections(pg_temp.id('x')) $$,
  $$ values (1, '3.0000', 'Wrong figure typed') $$, 'and the correction is listed after it'
);
select is((select payload ->> 'change' from public.notification_outbox
   where event = 'trade.corrected' and user_id = pg_temp.u('a1')), '-17.000000', 'each participant is told');

select pg_temp.sign_in(pg_temp.u('c1'), 'aal1', null);
select results_eq(
  $$ select trade_result, performance_fees from public.get_my_wallet_stats() $$,
  $$ values ('75.000000', '11.250000') $$, 'the wallet totals count the correction'
);
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select results_eq(
  $$ select result_percent, net, returned, corrected from public.get_my_trades() where trade_id = pg_temp.id('x') $$,
  $$ values ('3.0000', '25.500000', '1025.500000', true) $$, 'a participant sees the corrected result'
);

-- A correction that takes more than is left: b withdrew all but 5.

select private.post_transaction('deposit', 'test-out:b1', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('b1')), 'amount', '507.75'),
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '-507.75')));
select pg_temp.owner();
select is(
  (select change || ' ' || shortfall from public.preview_trade_result(pg_temp.id('x'), '-10')
   where email = 'b@example.test'),
  '-62.750000 57.750000', 'the preview warns that b''s balance will not cover the correction'
);
select is(pg_temp.correct('x', '-10', 'The trade actually lost'), 3, 'the trade was a loss after all');
select is(pg_temp.bal('available', pg_temp.u('b1')), 0::numeric(20, 6), 'b gives what is left');
select is(pg_temp.bal('correction_losses'), 57.75::numeric(20, 6), 'and the platform carries the rest as a recorded loss');
select is((pg_temp.line(pg_temp.u('b1'), 'x')).user_shortfall, 57.75::numeric(20, 6), 'which the line records');
select is(pg_temp.bal('available', pg_temp.u('a1')), 900::numeric(20, 6), 'a, who could pay, ends at what -10% gives');
select is(pg_temp.bal('platform_revenue'), 0::numeric(20, 6), 'no fees on a loss: every fee went back');
select is(pg_temp.bal('trading_account'), -436::numeric(20, 6), 'and the trading account shows the 400 lost on this trade');
select results_eq(
  $$ select email, returned, shortfall from public.admin_trade_result(pg_temp.id('x')) $$,
  $$ values ('a@example.test', '900.000000', '0.000000'), ('b@example.test', '450.000000', '57.750000'),
    ('c@example.test', '2250.000000', '0.000000') $$,
  'the admin sees the result as it stands and what could not be taken'
);

-- Referral shares: none while they are switched off. 23 came through 22, who came
-- through 21.
select pg_temp.new_trade('q');
select pg_temp.put(pg_temp.u('23'), 'q', '100', 10);
select pg_temp.execute('q');
select is(pg_temp.close('q', '10'), 1, 'a referred participant''s trade closes while shares are off');
select is(pg_temp.bal('available', pg_temp.u('22')) + pg_temp.bal('available', pg_temp.u('21')), 0::numeric,
  'and the referrers get nothing: the whole fee is the platform''s');

-- Once phase 2 switches them on.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('referral.enabled', 'true', now(), 'Test', gen_random_uuid());
select pg_temp.new_trade('r');
select pg_temp.put(pg_temp.u('23'), 'r', '1000', 10);
select pg_temp.execute('r');
select is(pg_temp.close('r', '10'), 1, 'a referred participant''s trade closes');
select results_eq(
  $$ select profit, fee, first_user, first_amount, second_user, second_amount from pg_temp.line(pg_temp.u('23'), 'r') $$,
  $$ values (100::numeric(20, 6), 10::numeric(20, 6), pg_temp.u('22'), 1::numeric(20, 6), pg_temp.u('21'), 0.5::numeric(20, 6)) $$,
  'the welcome fee of 10% on 100, and Member shares of 10% and 5% of it'
);
select results_eq(
  $$ select pg_temp.bal('available', pg_temp.u('23')), pg_temp.bal('available', pg_temp.u('22')),
       pg_temp.bal('available', pg_temp.u('21')), pg_temp.bal('platform_revenue') $$,
  $$ values (1099::numeric(20, 6), 1::numeric(20, 6), 0.5::numeric(20, 6), 9.5::numeric(20, 6)) $$,
  'the referee keeps the whole net profit; the shares come out of the platform''s fee'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'referral.share'),
  2, 'both referrers are told'
);
select is(pg_temp.correct('r', '5'), 1, 'a correction recomputes the shares too');
select results_eq(
  $$ select pg_temp.bal('available', pg_temp.u('22')), pg_temp.bal('available', pg_temp.u('21')),
       pg_temp.bal('platform_revenue') $$,
  $$ values (0.5::numeric(20, 6), 0.25::numeric(20, 6), 5.25::numeric(20, 6)) $$,
  'with the referral shares fixed when the trade closed'
);

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is balanced and every balance matches its entries');

-- Through the API role, as the app calls it: every transaction passes the check at commit.
select pg_temp.new_trade('api');
select pg_temp.put(pg_temp.u('e1'), 'api', '20');
select pg_temp.execute('api');
select pg_temp.owner();
select set_config('test.api_trade', pg_temp.id('api')::text, true);
set local role authenticated;
select is(public.close_trade(current_setting('test.api_trade')::bigint, '1', null, null, null, null, gen_random_uuid()),
  1, 'a closing through the API role');
select lives_ok($$ set constraints all immediate $$, 'passes the balance check at commit');
reset role;
set constraints all deferred;

-- The kill switch stops new trades, not the closing of running ones. Last: a setting
-- changes once per moment.
select pg_temp.new_trade('late');
select pg_temp.put(pg_temp.u('e1'), 'late', '10');
select pg_temp.execute('late');
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.kill_switch', 'true', now(), 'Test', gen_random_uuid());
select is(pg_temp.close('late', '1'), 1, 'a running trade still closes with the kill switch on');

select * from finish();
rollback;
