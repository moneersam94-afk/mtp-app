begin;

create extension if not exists pgtap with schema extensions;

select plan(90);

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

create function pg_temp.bal(p_code text, p_owner uuid) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.e(account bigint, amount text) returns jsonb language sql as
  $$ select jsonb_build_object('account', account, 'amount', amount) $$;

-- A trade with sensible terms; any of them can be replaced.
create function pg_temp.new_trade(o jsonb default '{}') returns bigint language sql as $$
  select public.create_trade(
    coalesce(o ->> 'instrument', 'XAU/USD'),
    o ->> 'code',
    coalesce((o ->> 'opens')::timestamptz, now() - interval '1 minute'),
    coalesce((o ->> 'closes')::timestamptz, now() + interval '1 day'),
    coalesce(o ->> 'cap', '1000'),
    coalesce(o ->> 'min', '10'),
    coalesce(o ->> 'max', '500'),
    coalesce(o ->> 'level', '1950.5'),
    coalesce(o ->> 'loss', '5'),
    coalesce((o ->> 'auto')::boolean, true),
    coalesce((o ->> 'exempt')::boolean, false),
    o ->> 'note_ar',
    o ->> 'note_en',
    coalesce((o ->> 'request')::uuid, gen_random_uuid())
  );
$$;

create function pg_temp.trade(p_id bigint) returns public.trades language sql as
  $$ select * from public.trades where id = p_id $$;

create function pg_temp.phase(p_id bigint) returns text language sql as
  $$ select private.trade_phase(t) from public.trades t where t.id = p_id $$;

-- A participation written directly, so these tests do not depend on joining (task 1.6).
insert into public.ledger_transaction_types (key, description, category) values
  ('test_join', 'Test: into a trade.', 'trade');

create function pg_temp.join_trade(p_trade bigint, p_user uuid, p_amount text) returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (p_trade, p_user, p_amount::numeric, private.post_transaction(
    'test_join', 'test-join:' || p_trade || ':' || p_user,
    jsonb_build_array(
      pg_temp.e(private.ledger_account('available', p_user), p_amount),
      pg_temp.e(private.ledger_account('in_trades', p_user), '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week());
$$;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-00000000000c'),
  ('00000000-0000-4000-8000-0000000000f0');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

select ok(
  exists (select 1 from public.role_permissions where role_key = 'owner' and permission_key = 'trades.manage'),
  'the owner can manage trades'
);
select is(
  (select category from public.ledger_transaction_types where key = 'trade_cancel_refund'), 'trade',
  'a refund moves money between a user''s own balances'
);

-- Instruments.

select is((select count(*)::integer from public.instruments where is_enabled), 14, 'the spec''s fourteen instruments, all on');
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal1', null);
select is(
  (select array_agg(key) from public.get_instruments()),
  array['XAU/USD', 'XAG/USD', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'AUD/USD', 'USD/CAD',
        'NAS100', 'US30', 'SPX500', 'WTI', 'BTC/USDT', 'ETH/USDT'],
  'every signed-in user reads them, in order'
);
select pg_temp.sign_out();
select is((select count(*)::integer from public.get_instruments()), 0, 'a visitor reads none');

-- Who may act.

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c', 'aal2', 10);
select throws_ok(
  $$ select pg_temp.new_trade() $$,
  '42501', 'Permission required: trades.manage', 'a user without the permission cannot create a trade'
);
select throws_ok(
  $$ select * from public.admin_list_trades() $$,
  '42501', 'Permission required: trades.manage', 'nor read the admin list'
);
select throws_ok(
  $$ select public.set_instrument_enabled('WTI', false, 'Not traded') $$,
  '42501', 'Permission required: trades.manage', 'nor switch instruments'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal1', null);
select throws_ok(
  $$ select pg_temp.new_trade() $$,
  '42501', 'Permission required: trades.manage', 'the owner needs a two-factor session'
);

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select throws_ok(
  $$ select pg_temp.new_trade() $$,
  'PT503', 'This feature is not available yet', 'no trade while a setting trades need is empty'
);

-- Trades open: every setting they need gets a value. The largest trade is 1000.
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
select is_empty($$ select private.missing_settings('trades') $$, 'trades are open for these tests');

-- What a trade must be.

select throws_ok($$ select pg_temp.new_trade('{"instrument": "DOGE/USD"}') $$, '22023', null, 'an unknown instrument is refused');
select lives_ok(
  $$ select public.set_instrument_enabled('WTI', false, 'Not traded for now') $$,
  'the admin switches an instrument off'
);
select ok(
  exists (select 1 from public.audit_log where action = 'instruments.update' and reason = 'Not traded for now'),
  'with its reason in the audit log'
);
select throws_ok($$ select pg_temp.new_trade('{"instrument": "WTI"}') $$, '22023', null, 'a disabled instrument is refused');
select throws_ok(
  $$ select public.set_instrument_enabled('WTI', true, ' ') $$,
  '22023', 'A reason is required', 'switching an instrument needs a reason'
);
select throws_ok($$ select pg_temp.new_trade('{"closes": "2020-01-01T00:00:00Z"}') $$,
  '22023', 'Entry must close in the future', 'entry must close in the future');
select throws_ok(
  $$ select pg_temp.new_trade(jsonb_build_object('opens', now() + interval '2 hours', 'closes', now() + interval '1 hour')) $$,
  '22023', 'Entry must close after it opens', 'entry must close after it opens'
);
select throws_ok($$ select pg_temp.new_trade('{"cap": "1000.000001"}') $$, '22023', null, 'a cap above the largest trade is refused');
select throws_ok($$ select pg_temp.new_trade('{"max": "600", "cap": "500"}') $$,
  '22023', 'The maximum per user is above the cap', 'the maximum per user fits in the cap');
select throws_ok($$ select pg_temp.new_trade('{"min": "20", "max": "10"}') $$,
  '22023', 'The maximum per user is below the minimum', 'the maximum is not below the minimum');
select throws_ok($$ select pg_temp.new_trade('{"cap": "100.1234567"}') $$, '22023', null, 'amounts have at most six decimals');
select throws_ok($$ select pg_temp.new_trade('{"min": "0"}') $$, '22023', null, 'amounts are above zero');
select throws_ok($$ select pg_temp.new_trade('{"loss": "100.01"}') $$,
  '22023', 'The max-loss % is at most 100', 'the max-loss is at most 100%');
select throws_ok($$ select pg_temp.new_trade('{"loss": "0"}') $$, '22023', null, 'the max-loss is above 0%');
select throws_ok($$ select pg_temp.new_trade('{"level": "-1"}') $$, '22023', null, 'the stop-loss level is a positive price');
select throws_ok($$ select pg_temp.new_trade('{"code": "AB"}') $$,
  '22023', 'A code is 4 to 16 letters and digits', 'a code too short is refused');
select throws_ok($$ select pg_temp.new_trade('{"code": "GO-LD"}') $$, '22023', null, 'a code is letters and digits only');

-- A trade.

create temporary table ids (name text primary key, id bigint);
insert into ids values ('gold', pg_temp.new_trade(jsonb_build_object(
  'code', ' gold1 ', 'request', '00000000-0000-4000-8000-000000000101',
  'note_ar', 'صفقة ذهب', 'note_en', 'Gold trade')));

select is((pg_temp.trade((select id from ids where name = 'gold'))).code, 'GOLD1', 'the code is kept in capitals');
select results_eq(
  $$ select phase, cap, min_per_user, max_per_user, stop_loss_level, max_loss_percent, joined, participants
     from public.admin_list_trades((select id from ids where name = 'gold')) $$,
  $$ values ('accepting', '1000.000000', '10.000000', '500.000000', '1950.5', '5.00', '0.000000', 0) $$,
  'the admin list shows the terms exactly, and the trade accepts entries'
);
select is(
  pg_temp.new_trade('{"code": "OTHER", "request": "00000000-0000-4000-8000-000000000101"}'),
  (select id from ids where name = 'gold'),
  'the same request creates nothing new'
);
select is((select count(*)::integer from public.trades), 1, 'one trade so far');
select throws_ok($$ select pg_temp.new_trade('{"code": "gold1"}') $$,
  '23505', 'Another open trade uses this code', 'a code names one open trade');
select throws_ok(
  $$ select public.close_trade_entry((select id from ids where name = 'gold'), 'Reused', '00000000-0000-4000-8000-000000000101') $$,
  '22023', 'This request id was already used for another action', 'a request id belongs to one action'
);
select ok(
  exists (select 1 from public.audit_log where action = 'trade.create' and target_id = (select id::text from ids where name = 'gold')),
  'creating is in the audit log'
);

insert into ids values ('drawn', pg_temp.new_trade());
select matches(
  (pg_temp.trade((select id from ids where name = 'drawn'))).code, '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$',
  'without a code, one is drawn'
);
insert into ids values ('later', pg_temp.new_trade(jsonb_build_object(
  'opens', now() + interval '1 hour', 'closes', now() + interval '2 hours')));
select is(pg_temp.phase((select id from ids where name = 'later')), 'scheduled', 'a trade whose entry has not opened is scheduled');

-- Two participants join the gold trade (task 1.6 brings the real joining).

select private.post_transaction('deposit', 'trades-dep-a', jsonb_build_array(
  pg_temp.e(private.ledger_account('custody:self'), '200'),
  pg_temp.e(private.ledger_account('available', '00000000-0000-4000-8000-00000000000a'), '-200')));
select private.post_transaction('deposit', 'trades-dep-b', jsonb_build_array(
  pg_temp.e(private.ledger_account('custody:self'), '80'),
  pg_temp.e(private.ledger_account('available', '00000000-0000-4000-8000-00000000000b'), '-80')));
select pg_temp.join_trade((select id from ids where name = 'gold'), '00000000-0000-4000-8000-00000000000a', '100');
select pg_temp.join_trade((select id from ids where name = 'gold'), '00000000-0000-4000-8000-00000000000b', '50.5');

-- Changing the cap and the stop-loss.

select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), '150', null, null, 'Smaller', gen_random_uuid()) $$,
  '22023', null, 'the cap never drops below what has joined (150.5)'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), '1001', null, null, 'Bigger', gen_random_uuid()) $$,
  '22023', null, 'nor rises above the largest trade'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), '800', null, null, ' ', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'a change needs a reason'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), null, null, null, 'Nothing', gen_random_uuid()) $$,
  '22023', 'Nothing to change', 'a change changes something'
);
select lives_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), '150.5', null, null, 'Fewer seats', '00000000-0000-4000-8000-000000000201') $$,
  'the cap can drop to exactly what has joined'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), null, null, '6', 'Wider', gen_random_uuid()) $$,
  '22023', null, 'after joins the max-loss never rises'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), null, '1940', null, 'Moved', gen_random_uuid()) $$,
  '22023', null, 'a new level after joins comes with a max-loss no higher than before'
);
select lives_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), null, '1960', '4', 'Tighter', gen_random_uuid()) $$,
  'the stop-loss is tightened'
);
select results_eq(
  $$ select cap, stop_loss_level, max_loss_percent from public.admin_list_trades((select id from ids where name = 'gold')) $$,
  $$ values ('150.500000', '1960', '4.00') $$,
  'the new terms are kept'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'trade.limits_changed'),
  4, 'each change tells both participants'
);
select is(
  (select payload ->> 'max_loss_percent' from public.notification_outbox
   where event = 'trade.limits_changed' and user_id = '00000000-0000-4000-8000-00000000000a'
   order by id desc limit 1),
  '4.00', 'with the new terms'
);
select lives_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), '150.5', null, null, 'Fewer seats', '00000000-0000-4000-8000-000000000201') $$,
  'a repeated request is accepted'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'trade.limits_changed'),
  4, 'and tells nobody twice'
);
select lives_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'later'), null, null, '10', 'Before anyone joins', gen_random_uuid()) $$,
  'before anyone joins, the stop-loss can change freely'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'trade.update_limits'), 3,
  'every change is in the audit log'
);

-- Closing entry early.

select lives_ok(
  $$ select public.close_trade_entry((select id from ids where name = 'gold'), 'Enough', gen_random_uuid()) $$,
  'the admin closes entry early'
);
select is(pg_temp.phase((select id from ids where name = 'gold')), 'entry_closed', 'entry is closed');
select throws_ok(
  $$ select public.close_trade_entry((select id from ids where name = 'gold'), 'Again', gen_random_uuid()) $$,
  'PT409', 'Entry to this trade is already closed', 'entry closes once'
);
select lives_ok(
  $$ select public.close_trade_entry((select id from ids where name = 'later'), 'Not needed', gen_random_uuid()) $$,
  'entry that has not opened yet can be closed too'
);
select ok(
  (select entry_closes_at > entry_opens_at and entry_opens_at > now() from public.trades where id = (select id from ids where name = 'later')),
  'its window stays valid'
);

-- Cancelling returns every amount.

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  $$ select public.cancel_trade((select id from ids where name = 'gold'), 'Market closed', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'cancelling needs a fresh code'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select throws_ok(
  $$ select public.cancel_trade((select id from ids where name = 'gold'), '', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'and a reason'
);
select is(
  public.cancel_trade((select id from ids where name = 'gold'), 'Market closed', '00000000-0000-4000-8000-000000000301'),
  2, 'both participations are refunded'
);
select results_eq(
  $$ select pg_temp.bal('available', u), pg_temp.bal('in_trades', u)
     from unnest(array['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b']::uuid[]) with ordinality as x(u, n)
     order by n $$,
  $$ values (200.000000::numeric, 0.000000::numeric), (80.000000::numeric, 0.000000::numeric) $$,
  'every amount is back in full'
);
select is(pg_temp.phase((select id from ids where name = 'gold')), 'cancelled', 'the trade is cancelled');
select is(
  (select array_agg(payload ->> 'amount' order by user_id) from public.notification_outbox where event = 'trade.cancelled'),
  array['100.000000', '50.500000'], 'each participant is told, with their amount'
);
select is(
  public.cancel_trade((select id from ids where name = 'gold'), 'Market closed', '00000000-0000-4000-8000-000000000301'),
  2, 'a repeated cancel changes nothing'
);
select is(
  (select count(*)::integer from public.ledger_transactions where type = 'trade_cancel_refund'), 2,
  'and refunds nobody twice'
);
select throws_ok(
  $$ select public.cancel_trade((select id from ids where name = 'gold'), 'Again', gen_random_uuid()) $$,
  'PT409', null, 'a cancelled trade cannot be cancelled again'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'gold'), null, '1970', '3', 'Late', gen_random_uuid()) $$,
  'PT409', null, 'nor changed'
);
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger still balances');
select ok(
  exists (select 1 from public.audit_log where action = 'trade.cancel' and reason = 'Market closed'),
  'cancelling is in the audit log'
);
select ok(
  (select pg_temp.trade((select id from ids where name = 'gold'))).code = 'GOLD1'
    and pg_temp.new_trade('{"code": "GOLD1"}') is not null,
  'a finished trade frees its code'
);

-- Execution.

select throws_ok(
  $$ select public.mark_trade_executed((select id from ids where name = 'later'), gen_random_uuid()) $$,
  'PT409', 'Entry to this trade has not opened yet', 'a trade is not executed before entry opens'
);
select lives_ok(
  $$ select public.mark_trade_executed((select id from ids where name = 'drawn'), '00000000-0000-4000-8000-000000000401') $$,
  'the admin marks a trade executed'
);
select ok(
  (select status = 'executed' and executed_at is not null and entry_closes_at <= now()
   from public.trades where id = (select id from ids where name = 'drawn')),
  'execution closes entry'
);
select throws_ok(
  $$ select public.cancel_trade((select id from ids where name = 'drawn'), 'Too late', gen_random_uuid()) $$,
  'PT409', null, 'an executed trade cannot be cancelled'
);
select throws_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'drawn'), '900', null, null, 'More', gen_random_uuid()) $$,
  'PT409', null, 'nor take a new cap'
);
select lives_ok(
  $$ select public.update_trade_limits((select id from ids where name = 'drawn'), null, '1955', '4.5', 'Protect', gen_random_uuid()) $$,
  'its stop-loss can still be tightened'
);

-- The records protect themselves.

select throws_ok(
  $$ update public.trades set code = 'CHANGED' where id = (select id from ids where name = 'drawn') $$,
  '23001', null, 'a trade''s code never changes'
);
select throws_ok(
  $$ update public.trades set entry_closes_at = now() + interval '1 day' where id = (select id from ids where name = 'drawn') $$,
  '23001', null, 'entry is never reopened'
);
select throws_ok(
  $$ update public.trades set status = 'open', executed_at = null where id = (select id from ids where name = 'drawn') $$,
  '23001', null, 'an executed trade never goes back'
);
select throws_ok(
  $$ update public.trades set cap = 1 where id = (select id from ids where name = 'gold') $$,
  '23001', null, 'a cancelled trade never changes'
);
select throws_ok($$ delete from public.trades $$, '23001', null, 'trades are never deleted');
select throws_ok($$ delete from public.trade_participations $$, '23001', null, 'nor participations');
select throws_ok(
  $$ update public.trade_participations set amount = 1 $$,
  '23001', null, 'a participation''s amount never changes'
);
select throws_ok($$ update public.trade_actions set action = 'create' $$, '23001', null, 'nor an action');
select throws_ok($$ delete from public.notification_outbox $$, '23001', null, 'nor a notification');

-- Access.

select ok(
  has_function_privilege('authenticated', 'public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.cancel_trade(bigint, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_instruments()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_list_trades(bigint)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_instruments()', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.trades', 'SELECT')
    and not has_table_privilege('authenticated', 'public.notification_outbox', 'SELECT'),
  'signed-in users call the functions, which check permissions; nobody reads the tables directly'
);

-- Through the API role, as the app calls it. The balance check of each ledger transaction
-- waits for the commit, when the caller (who may not read the ledger) is back in charge;
-- firing the waiting checks while still that role is what a commit does.
select set_config('test.api_trade', pg_temp.new_trade()::text, true);
select pg_temp.join_trade(current_setting('test.api_trade')::bigint, '00000000-0000-4000-8000-00000000000a', '10');
set local role authenticated;
select is(
  public.cancel_trade(current_setting('test.api_trade')::bigint, 'Through the API', gen_random_uuid()),
  1, 'a cancel through the API role refunds the participant'
);
select lives_ok(
  $$ set constraints all immediate $$,
  'and its ledger transaction passes the balance check at commit, whoever called'
);
reset role;
set constraints all deferred;
select is(pg_temp.bal('in_trades', '00000000-0000-4000-8000-00000000000a'), 0.000000, 'nothing is left in the trade');

-- The kill switch stops new trades at once. Last: a setting changes once per moment.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.kill_switch', 'true', now(), 'Test', gen_random_uuid());
select throws_ok(
  $$ select pg_temp.new_trade() $$,
  'PT503', 'The kill switch is on: no new trades', 'the kill switch stops new trades'
);

select * from finish();
rollback;
