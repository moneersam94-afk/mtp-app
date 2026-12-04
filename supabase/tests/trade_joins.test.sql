begin;

create extension if not exists pgtap with schema extensions;

select plan(79);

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

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000001' || name)::uuid
$$;

create function pg_temp.bal(p_code text, p_owner uuid) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;
create function pg_temp.code(p_name text) returns text language sql as
  $$ select code from public.trades where id = pg_temp.id(p_name) $$;

-- The admin creates a trade (auto-participation off unless asked).
create function pg_temp.new_trade(p_name text, o jsonb default '{}') returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
  new_id := public.create_trade(
    coalesce(o ->> 'instrument', 'XAU/USD'), null,
    coalesce((o ->> 'opens')::timestamptz, now() - interval '1 minute'),
    coalesce((o ->> 'closes')::timestamptz, now() + interval '1 day'),
    coalesce(o ->> 'cap', '1000'), coalesce(o ->> 'min', '10'), coalesce(o ->> 'max', '500'),
    '1950.5', coalesce(o ->> 'loss', '5'),
    coalesce((o ->> 'auto')::boolean, false), coalesce((o ->> 'exempt')::boolean, false),
    null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;

-- A user joins a trade by its code.
create function pg_temp.join(p_user uuid, p_name text, p_amount text, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.sign_in(p_user, 'aal1', null);
  return public.join_trade(pg_temp.code(p_name), p_amount, p_request);
end;
$$;

create function pg_temp.auto(p_user uuid, p_percent text, p_instruments text[] default null) returns void
language plpgsql as $$
begin
  perform pg_temp.sign_in(p_user, 'aal1', null);
  perform public.set_my_auto_participation(true, p_percent, p_instruments);
end;
$$;

insert into auth.users (id) values
  (pg_temp.u('a1')), (pg_temp.u('b1')), (pg_temp.u('c1')), (pg_temp.u('d1')), (pg_temp.u('e1')),
  (pg_temp.u('21')), (pg_temp.u('22')), (pg_temp.u('23')),
  (pg_temp.u('31')), (pg_temp.u('32')), (pg_temp.u('33')),
  ('00000000-0000-4000-8000-0000000000f0');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '100');
select pg_temp.fund(pg_temp.u('d1'), '1000');
select pg_temp.fund(pg_temp.u('e1'), '100');
select pg_temp.fund(pg_temp.u('21'), '1000');
select pg_temp.fund(pg_temp.u('22'), '1000');
select pg_temp.fund(pg_temp.u('23'), '50');
select pg_temp.fund(pg_temp.u('31'), '100');
select pg_temp.fund(pg_temp.u('32'), '100');
select pg_temp.fund(pg_temp.u('33'), '100');

-- d1 came through a1's referral link: the welcome fee applies.
select pg_temp.sign_in(pg_temp.u('d1'), 'aal1', null);
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('a1')));

-- Trades open: every setting they need gets a value. Five wrong codes per 15 minutes.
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

-- What exists.

select is(
  (select category from public.ledger_transaction_types where key = 'trade_join'), 'trade',
  'joining moves money between a user''s own balances'
);
select ok(
  has_function_privilege('authenticated', 'public.join_trade(text, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_trade_cards()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_my_auto_participation(boolean, text, text[])', 'EXECUTE')
    and not has_function_privilege('anon', 'public.join_trade(text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_trade_cards()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.run_auto_participation()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.join_trade_as(bigint, uuid, numeric, text, uuid)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.auto_participation', 'SELECT')
    and not has_table_privilege('authenticated', 'public.trade_code_attempts', 'SELECT'),
  'signed-in users call the functions for themselves; nobody reads the tables or runs the job'
);
select pg_temp.sign_out();
select throws_ok($$ select * from public.get_trade_cards() $$, '42501', 'Sign in first', 'a visitor sees no trades');

-- The card and the limits.

-- Its maximum per user is above Bronze's 500, so the level cap is what limits.
select pg_temp.new_trade('gold', '{"max": "1000"}');
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select results_eq(
  $$ select level, weekly_trades, used_this_week, performance_fee, level_trade_cap, available, kill_switch, trades_open
     from public.get_my_trading_limits() $$,
  $$ values ('bronze', 5, 0, '15', '500', '1000.000000', false, true) $$,
  'everyone is Bronze for now: 5 trades a week, 15% fee, 500 per trade'
);
select results_eq(
  $$ select code, phase, cap, remaining, my_amount, my_allowed from public.get_trade_cards() where id = pg_temp.id('gold') $$,
  $$ select pg_temp.code('gold'), 'accepting', '1000.000000', '1000.000000', null::text, '500.000000' $$,
  'the card shows the code, the cap, what is left and the most this user can put in'
);
select is(
  (select stop_loss_level || ' / ' || max_loss_percent from public.get_trade_cards() where id = pg_temp.id('gold')),
  '1950.5 / 5.00', 'and the stop-loss before joining'
);

-- What a join must be.

select throws_ok($$ select pg_temp.join(pg_temp.u('a1'), 'gold', '5') $$, '22023', null, 'below the trade''s minimum is refused');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'gold', '600') $$,
  'PT409', 'The most you can put into this trade now is 500.000000', 'above the level cap is refused'
);
select throws_ok($$ select pg_temp.join(pg_temp.u('a1'), 'gold', '1e2') $$, '22023', null, 'an amount must be a plain decimal');
select throws_ok($$ select pg_temp.join(pg_temp.u('a1'), 'gold', '10.1234567') $$, '22023', null, 'with at most six decimals');
select throws_ok(
  $$ select public.join_trade(pg_temp.code('gold'), '10', null) $$,
  '22023', 'A request id is required', 'a join needs a request id'
);
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(public.join_trade('NOSUCHCODE', '10', gen_random_uuid()), null, 'a code no open trade has joins nothing');
select is(
  (select count(*)::integer from public.trade_code_attempts where user_id = pg_temp.u('a1') and code = 'NOSUCHCODE'),
  1, 'and counts as a wrong attempt'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), 1000.000000, 'refused joins move nothing');

-- A join.

select set_config('test.request', gen_random_uuid()::text, true);
select set_config('test.joined', pg_temp.join(pg_temp.u('a1'), 'gold', '200', current_setting('test.request')::uuid)::text, true);
select isnt(current_setting('test.joined'), '', 'a user joins with 200');
select is(pg_temp.bal('available', pg_temp.u('a1')), 800.000000, 'it leaves the available balance');
select is(pg_temp.bal('in_trades', pg_temp.u('a1')), 200.000000, 'and goes into trades');
select results_eq(
  $$ select source, level, fee_percent, counts_in_quota, quota_week, status, amount
     from public.trade_participations where id = current_setting('test.joined')::bigint $$,
  $$ select 'code', 'bronze', 15.00::numeric(5, 2), true, date_trunc('week', now() at time zone 'UTC')::date, 'active', 200::numeric(20, 6) $$,
  'the participation fixes the level, the fee and the week (from Monday, UTC)'
);
select is(
  (select x.type from public.ledger_transactions x
   where x.id = (select join_transaction_id from public.trade_participations where id = current_setting('test.joined')::bigint)),
  'trade_join', 'through one ledger transaction'
);
select is(
  pg_temp.join(pg_temp.u('a1'), 'gold', '200', current_setting('test.request')::uuid)::text,
  current_setting('test.joined'), 'the same request again returns the same participation'
);
select is(pg_temp.bal('in_trades', pg_temp.u('a1')), 200.000000, 'and moves nothing more');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'gold', '50') $$,
  'PT409', 'You already joined this trade', 'one participation per trade: no adding to it'
);
select results_eq(
  $$ select remaining, my_amount, my_allowed from public.get_trade_cards() where id = pg_temp.id('gold') $$,
  $$ values ('800.000000', '200.000000', null::text) $$,
  'the card shows what is left and what this user put in'
);
select results_eq(
  $$ select trade_id, amount, status, source, fee_percent from public.get_my_trades() $$,
  $$ select pg_temp.id('gold'), '200.000000', 'active', 'code', '15.00' $$,
  'the user sees their trade'
);
select throws_ok(
  $$ update public.trade_participations
     set status = 'refunded', refund_transaction_id = join_transaction_id, fee_percent = 1
     where id = current_setting('test.joined')::bigint $$,
  '23001', 'The terms of a participation never change', 'the fixed fee never changes, not even with a refund'
);
select throws_ok(
  $$ update public.trade_participations set amount = 1 where id = current_setting('test.joined')::bigint $$,
  '23001', null, 'nor the amount'
);
select pg_temp.sign_in(pg_temp.u('b1'), 'aal1', null);
select is(
  (select count(*)::integer from public.get_my_trades()), 0, 'another user does not see it'
);

-- The code is read without case or spaces; the available balance limits the amount.
select throws_ok(
  $$ select public.join_trade(' ' || lower(pg_temp.code('gold')) || ' ', '100.000001', gen_random_uuid()) $$,
  'PT409', 'The most you can put into this trade now is 100.000000', 'no more than the available balance'
);
select isnt(
  public.join_trade(' ' || lower(pg_temp.code('gold')) || ' ', '100', gen_random_uuid()), null,
  'a code in small letters with spaces still names the trade'
);
select is(pg_temp.bal('available', pg_temp.u('b1')), 0.000000, 'and the whole balance went in');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('c1'), 'gold', '10') $$,
  'PT409', 'The most you can put into this trade now is 0.000000', 'a user without balance cannot join'
);

-- The welcome fee.

select pg_temp.join(pg_temp.u('d1'), 'gold', '100');
select is(
  (select fee_percent from public.trade_participations where user_id = pg_temp.u('d1')), 10.00::numeric(5, 2),
  'a referred user inside the welcome period fixes the lower welcome fee'
);

-- The cap.

select pg_temp.new_trade('small', '{"cap": "100", "max": "100"}');
select pg_temp.join(pg_temp.u('a1'), 'small', '60');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('e1'), 'small', '50') $$,
  'PT409', 'The most you can put into this trade now is 40.000000', 'nobody passes what is left of the cap'
);
select isnt(pg_temp.join(pg_temp.u('e1'), 'small', '40'), null, 'what is left can be taken');
select is(
  (select remaining from public.get_trade_cards() where id = pg_temp.id('small')), '0.000000', 'the cap is full'
);

-- The window.

select pg_temp.new_trade('later', '{"opens": "2999-01-01T00:00:00Z", "closes": "2999-01-02T00:00:00Z"}');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'later', '10') $$,
  'PT409', 'Entry to this trade has not opened yet', 'no joining before entry opens'
);
select is(
  (select phase from public.get_trade_cards() where id = pg_temp.id('later')), 'scheduled',
  'it is listed as coming'
);
select pg_temp.new_trade('closing');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select public.close_trade_entry(pg_temp.id('closing'), 'Enough', gen_random_uuid());
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'closing', '10') $$,
  'PT409', 'Entry to this trade is closed', 'no joining after entry closes'
);
select is(
  (select count(*)::integer from public.get_trade_cards() where id = pg_temp.id('closing')), 0,
  'and it leaves the list'
);
select pg_temp.new_trade('placed');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select set_config('test.placed_code', pg_temp.code('placed'), true);
select public.mark_trade_executed(pg_temp.id('placed'), gen_random_uuid());
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(
  public.join_trade(current_setting('test.placed_code'), '10', gen_random_uuid()), null,
  'an executed trade''s code no longer names an open trade'
);

-- The weekly quota: a1 is in gold and small; three more make five.

select pg_temp.new_trade('q3');
select pg_temp.new_trade('q4');
select pg_temp.new_trade('q5');
select pg_temp.new_trade('q6');
select pg_temp.new_trade('exempt', '{"exempt": true}');
select pg_temp.join(pg_temp.u('a1'), 'q3', '10');
select pg_temp.join(pg_temp.u('a1'), 'q4', '10');
select pg_temp.join(pg_temp.u('a1'), 'q5', '10');
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is((select used_this_week from public.get_my_trading_limits()), 5, 'five trades used this week');
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'q6', '10') $$,
  'PT409', 'No trades left this week', 'a sixth is refused'
);
select isnt(pg_temp.join(pg_temp.u('a1'), 'exempt', '10'), null, 'a trade outside the quota can still be joined');
select is(
  (select counts_in_quota from public.trade_participations where trade_id = pg_temp.id('exempt')), false,
  'and does not count'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select public.cancel_trade(pg_temp.id('q5'), 'Market closed', gen_random_uuid());
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is((select used_this_week from public.get_my_trading_limits()), 4, 'a cancelled trade gives its slot back');
select isnt(pg_temp.join(pg_temp.u('a1'), 'q6', '10'), null, 'so another can be joined');

-- Wrong codes: a1 already typed two (an unknown one and an executed trade's); three more
-- reach the limit of five.

select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(
  (select count(*)::integer from public.trade_code_attempts where user_id = pg_temp.u('a1')), 2,
  'two wrong codes so far'
);
select is_empty($$ select * from public.find_trade_by_code('WRONG1') $$, 'a wrong code finds nothing');
select is(public.join_trade('WRONG2', '10', gen_random_uuid()), null, 'a wrong code to join counts too');
select results_eq(
  $$ select * from public.find_trade_by_code(lower(pg_temp.code('q4'))) $$,
  $$ select pg_temp.id('q4') $$,
  'a right code finds its trade and does not count'
);
select is_empty($$ select * from public.find_trade_by_code('WRONG3') $$, 'the fifth wrong code');
select throws_ok(
  $$ select * from public.find_trade_by_code(pg_temp.code('q4')) $$,
  'PT429', 'Too many wrong codes. Try again later.', 'after five wrong codes even a right one waits'
);
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('a1'), 'later', '10') $$,
  'PT429', null, 'and joining waits too'
);
select pg_temp.sign_in(pg_temp.u('e1'), 'aal1', null);
select results_eq(
  $$ select * from public.find_trade_by_code(pg_temp.code('q4')) $$,
  $$ select pg_temp.id('q4') $$,
  'other users are not held back'
);
update public.trade_code_attempts set attempted_at = now() - interval '16 minutes' where user_id = pg_temp.u('a1');
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select results_eq(
  $$ select * from public.find_trade_by_code(pg_temp.code('q4')) $$,
  $$ select pg_temp.id('q4') $$,
  'after the window the user may try again'
);

-- Auto-participation settings.

select pg_temp.sign_in(pg_temp.u('21'), 'aal1', null);
select is_empty($$ select * from public.get_my_auto_participation() $$, 'off until the user sets it up');
select throws_ok($$ select public.set_my_auto_participation(true, '0', null) $$, '22023', null, 'the share is above zero');
select throws_ok($$ select public.set_my_auto_participation(true, '100.01', null) $$, '22023', null, 'and at most 100');
select throws_ok($$ select public.set_my_auto_participation(true, '10', '{}') $$, '22023', null, 'at least one instrument, or all');
select throws_ok(
  $$ select public.set_my_auto_participation(true, '10', '{DOGE/USD}') $$,
  '22023', 'Unknown instrument: DOGE/USD', 'only known instruments'
);
select pg_temp.auto(pg_temp.u('21'), '10');
select pg_temp.auto(pg_temp.u('22'), '50', '{XAG/USD}');
select pg_temp.auto(pg_temp.u('23'), '10');
select pg_temp.sign_in(pg_temp.u('22'), 'aal1', null);
select results_eq(
  $$ select enabled, percent, instruments from public.get_my_auto_participation() $$,
  $$ values (true, '50.00', '{XAG/USD}'::text[]) $$,
  'the user reads their settings back'
);

-- Auto-participation runs once per trade, when entry opens.

select pg_temp.new_trade('auto', '{"auto": true}');
select pg_temp.new_trade('auto-later', '{"auto": true, "opens": "2999-01-01T00:00:00Z", "closes": "2999-01-02T00:00:00Z"}');
select is(private.run_auto_participation(), 1, 'the job runs for the one trade whose entry is open and allows it');
select results_eq(
  $$ select amount, source, counts_in_quota from public.trade_participations
     where trade_id = pg_temp.id('auto') and user_id = pg_temp.u('21') $$,
  $$ values (100::numeric(20, 6), 'auto', true) $$,
  'a user who chose 10% of 1000 joins with 100'
);
select is(
  (select payload ->> 'amount' from public.notification_outbox
   where user_id = pg_temp.u('21') and event = 'trade.auto_joined'),
  '100.000000', 'and is told'
);
select is(
  (select count(*)::integer from public.trade_participations
   where trade_id = pg_temp.id('auto') and user_id = pg_temp.u('22')),
  0, 'a user who chose another instrument is left out'
);
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where user_id = pg_temp.u('23') and event = 'trade.auto_skipped'),
  'below_min', 'a share below the trade''s minimum is skipped, with a notice'
);
select is(private.run_auto_participation(), 0, 'a second run does nothing');
select is((select count(*)::integer from public.trade_auto_runs where trade_id = pg_temp.id('auto-later')), 0,
  'a trade whose entry has not opened waits');

-- When the cap runs out, the earliest switched on goes first; no quota, no join.

select pg_temp.sign_in(pg_temp.u('21'), 'aal1', null);
select public.set_my_auto_participation(false, '10', null);
select is(
  (select enabled_at from public.auto_participation where user_id = pg_temp.u('21')), null,
  'switching off leaves the queue'
);
select pg_temp.auto(pg_temp.u('31'), '100');
select pg_temp.auto(pg_temp.u('32'), '100');
select pg_temp.auto(pg_temp.u('33'), '100');
select pg_temp.auto(pg_temp.u('a1'), '10');
update public.auto_participation set enabled_at = now() - interval '4 minutes' where user_id = pg_temp.u('a1');
update public.auto_participation set enabled_at = now() - interval '3 minutes' where user_id = pg_temp.u('33');
update public.auto_participation set enabled_at = now() - interval '2 minutes' where user_id = pg_temp.u('31');
update public.auto_participation set enabled_at = now() - interval '1 minutes' where user_id = pg_temp.u('32');
select pg_temp.new_trade('crowded', '{"auto": true, "instrument": "EUR/USD", "cap": "150", "max": "150"}');
select is(private.run_auto_participation(), 1, 'the job runs for the crowded trade');
select results_eq(
  $$ select user_id, amount from public.trade_participations where trade_id = pg_temp.id('crowded') order by id $$,
  $$ values (pg_temp.u('33'), 100::numeric(20, 6)), (pg_temp.u('31'), 50::numeric(20, 6)) $$,
  'in queue order: the first gets its share, the next what is left'
);
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where user_id = pg_temp.u('32') and event = 'trade.auto_skipped'),
  'cap_full', 'the last is told the cap was full'
);
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where user_id = pg_temp.u('a1') and event = 'trade.auto_skipped'),
  'quota', 'a user with no trades left this week is skipped'
);

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is balanced and every balance matches its entries');

-- Through the API role, as the app calls it: the join's ledger transaction passes the
-- balance check at commit.
select pg_temp.new_trade('api');
select pg_temp.sign_in(pg_temp.u('e1'), 'aal1', null);
select set_config('test.api_code', pg_temp.code('api'), true);
set local role authenticated;
select isnt(public.join_trade(current_setting('test.api_code'), '10', gen_random_uuid()), null, 'a join through the API role');
select lives_ok($$ set constraints all immediate $$, 'passes the balance check at commit');
reset role;
set constraints all deferred;

-- The kill switch stops joining and auto-participation at once. Last: a setting changes
-- once per moment.
select pg_temp.new_trade('stopped', '{"auto": true}');
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.kill_switch', 'true', now(), 'Test', gen_random_uuid());
select throws_ok(
  $$ select pg_temp.join(pg_temp.u('d1'), 'stopped', '10') $$,
  'PT503', 'Joining trades is paused', 'the kill switch stops joining'
);
select is(private.run_auto_participation(), 0, 'and auto-participation');
select is((select count(*)::integer from public.trade_auto_runs where trade_id = pg_temp.id('stopped')), 0,
  'which runs once the switch is off, if entry is still open');

select * from finish();
rollback;
