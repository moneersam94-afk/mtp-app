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

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000009' || name)::uuid
$$;
-- Request ids by number.
create function pg_temp.r(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10) $$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;
create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.bal(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;
create function pg_temp.notes(p_event text) returns integer language sql as $$
  select count(*)::integer from public.notification_outbox where event = p_event
$$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user || ':' || p_amount, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- Both sources at the same price, stamped a second ago; or Binance alone.
create function pg_temp.at(p_price text) returns jsonb language sql as $$
  select jsonb_build_object(
    'binance', jsonb_build_object('price', p_price, 'at', (extract(epoch from now() - interval '1 second') * 1000)::bigint),
    'okx', jsonb_build_object('price', p_price, 'at', (extract(epoch from now() - interval '1 second') * 1000)::bigint))
$$;
create function pg_temp.binance_only(p_price text) returns jsonb language sql as $$
  select pg_temp.at(p_price) - 'okx'
$$;

-- The minute that opened p_ago minutes before the current one, in ms; and a candle in it.
create function pg_temp.minute(p_ago integer) returns bigint language sql as $$
  select (extract(epoch from date_trunc('minute', now()) - make_interval(mins => p_ago)) * 1000)::bigint
$$;
create function pg_temp.k(p_ago integer, o text, h text, l text, c text) returns jsonb language sql as $$
  select jsonb_build_object('t', pg_temp.minute(p_ago), 'o', o, 'h', h, 'l', l, 'c', c)
$$;
-- house_apply_market answers "ok": a bare "ok" line would read as a TAP result.
create function pg_temp.quiet(text) returns void language sql as $$ select $$;
create function pg_temp.run(p_binance jsonb, p_okx jsonb, p_prices jsonb default null) returns text language sql as $$
  select public.house_apply_market('BTC/USDT', coalesce(p_prices, pg_temp.at('100000')),
    jsonb_build_object('binance', p_binance, 'okx', p_okx))
$$;
-- One minute both sources saw alike.
create function pg_temp.both(p_ago integer, o text, h text, l text, c text, p_prices jsonb default null)
returns text language sql as $$
  select pg_temp.run(jsonb_build_array(pg_temp.k(p_ago, o, h, l, c)), jsonb_build_array(pg_temp.k(p_ago, o, h, l, c)), p_prices)
$$;
-- After an outage passed over the past minutes, the test goes on from this one.
create function pg_temp.resume(p_ago integer) returns void language sql as $$
  update public.house_markets set candle_through = to_timestamp(pg_temp.minute(p_ago) / 1000.0) where symbol = 'BTC/USDT'
$$;

-- Opens a buy of 100 at 10x at 100000 (entry 100050), whose levels count from two hours ago.
create function pg_temp.open(p_n integer, p_stop_loss text default null, p_take_profit text default null)
returns bigint language plpgsql as $$
declare
  new_id bigint := public.house_open_position(pg_temp.u('a1'), 'BTC/USDT', 'buy', '100', 10, p_stop_loss,
    p_take_profit, null, null, pg_temp.at('100000'), pg_temp.r(p_n));
begin
  update public.house_positions set levels_at = now() - interval '2 hours' where id = new_id;
  return new_id;
end;
$$;
create function pg_temp.pos(p_n integer) returns public.house_positions language sql as $$
  select * from public.house_positions where request_id = pg_temp.r(p_n)
$$;
create function pg_temp.close_of(p_n integer) returns public.house_position_closes language sql as $$
  select c.* from public.house_position_closes c join public.house_positions q on q.id = c.position_id
  where q.request_id = pg_temp.r(p_n)
$$;

-- Places a buy order of 100 at 10x while the price is 100000 (ask 100050).
create function pg_temp.place(p_n integer, p_type text, p_level text, p_user uuid default null,
  p_stop_loss text default null, p_take_profit text default null)
returns bigint language sql as $$
  select public.house_place_order(coalesce(p_user, pg_temp.u('a1')), 'BTC/USDT', 'buy', p_type, p_level, '100', 10,
    p_stop_loss, p_take_profit, pg_temp.at('100000'), pg_temp.r(p_n))
$$;
create function pg_temp.ord(p_n integer) returns public.house_orders language sql as $$
  select * from public.house_orders where request_id = pg_temp.r(p_n)
$$;
-- An order placed two hours ago, so the past minutes of the test count for it.
create function pg_temp.backdate(p_n integer) returns void language plpgsql as $$
begin
  alter table public.house_orders disable trigger guard;
  update public.house_orders set placed_at = now() - interval '2 hours' where request_id = pg_temp.r(p_n);
  alter table public.house_orders enable trigger guard;
end;
$$;

create function pg_temp.change(p_key text, p_value jsonb) returns void language plpgsql as $$
begin
  alter table public.setting_versions disable trigger user;
  update public.setting_versions set effective_at = effective_at - interval '1 hour' where setting_key = p_key;
  alter table public.setting_versions enable trigger user;
  perform public.set_settings(jsonb_build_array(jsonb_build_object('key', p_key, 'value', p_value,
    'expected_version', (select max(id) from public.setting_versions where setting_key = p_key))),
    'Test change', gen_random_uuid());
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'owner@example.test'),
  (pg_temp.u('a1'), 'a1@example.test'),
  (pg_temp.u('b1'), 'b1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may call what ------------------------------------------------------------------------

select ok(
  has_function_privilege('service_role', 'public.house_apply_market(text, jsonb, jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.house_place_order(uuid, text, text, text, text, text, integer, text, text, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_apply_market(text, jsonb, jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_place_order(uuid, text, text, text, text, text, integer, text, text, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.house_apply_market(text, jsonb, jsonb)', 'EXECUTE'),
  'only the server runs the engine and places orders, with the prices it read'
);
select ok(
  has_function_privilege('authenticated', 'public.cancel_my_house_order(bigint)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.cancel_my_house_order(bigint)', 'EXECUTE'),
  'a signed-in person cancels their own orders'
);
select ok(
  not has_table_privilege('authenticated', 'public.house_orders', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_orders', 'INSERT')
    and not has_table_privilege('authenticated', 'public.house_candles', 'INSERT')
    and not has_table_privilege('service_role', 'public.house_candles', 'UPDATE'),
  'nobody writes orders or candles directly'
);
select is(
  (select string_agg(key || ':' || category, ',' order by key) from public.ledger_transaction_types
   where key in ('order_place', 'order_release')),
  'order_place:position,order_release:position', 'an order locks margin and gives it back'
);
select is(
  (select string_agg(event || ':' || category || ':' || locked, ',' order by event) from public.notification_events
   where event like 'house.%' and event <> 'house.correction'),
  'house.margin_call:trades:true,house.order_cancelled:trades:false,house.order_expired:trades:false,house.order_filled:trades:false,house.position_closed:trades:true',
  'the warning and an automatic close cannot be muted; order notices can'
);

-- The owner's values, the risk text, an eligible person -------------------------------------

insert into public.academy_paths (title_ar, title_en, position) values ('مسار', 'Path', 1);
insert into public.academy_courses (path_id, title_ar, title_en, position)
values ((select max(id) from public.academy_paths), 'دورة', 'Course', 1);
insert into public.academy_quizzes (course_id, question_count, published_at)
values ((select max(id) from public.academy_courses), 1, now());

select pg_temp.owner();
select public.admin_set_house_config('okx', (select max(id) from public.academy_quizzes), 'Source and test', gen_random_uuid());
select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '50000', 'Open BTC', gen_random_uuid());
select public.set_settings('[
  {"key": "house.stop_out_percent", "value": "20"},
  {"key": "house.margin_call_percent", "value": "50"},
  {"key": "house.max_open_items", "value": "10"},
  {"key": "house.pending_order_days", "value": "unlimited"},
  {"key": "house.max_user_margin", "value": "5000"},
  {"key": "house.total_exposure_cap", "value": "100000"},
  {"key": "house.warning_percent", "value": "80"},
  {"key": "house.stress_move_percent", "value": "10"},
  {"key": "house.price_tolerance_percent", "value": "0.5"},
  {"key": "house.price_max_age_seconds", "value": "5"},
  {"key": "house.correction_window", "value": "P7D"},
  {"key": "house.max_deviation_percent", "value": "unlimited"},
  {"key": "house.losing_share_period", "value": "P1M"},
  {"key": "house.allowed_countries", "value": ["XX"]},
  {"key": "house.min_age", "value": "18"},
  {"key": "house.outage_alert_minutes", "value": "5"}
]', 'Test values', gen_random_uuid());
select public.admin_publish_house_disclosure(repeat('نص المخاطر ', 5), repeat('Risk text ', 5), 'First risk text', gen_random_uuid());
select public.admin_set_house_master(true, 'Owner switches real money on', gen_random_uuid());
select public.admin_fund_house_reserve('10000', 'Starting reserve', gen_random_uuid());

select pg_temp.nobody();
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
values (pg_temp.u('a1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Adult Here', '1990-01-01', 'XX', '1111',
  sha256('a1'), 'approved', now(), pg_temp.u('f0'));
insert into public.academy_quiz_attempts (user_id, quiz_id, questions, question_ids, pass_percent, answers,
  correct_count, passed, submitted_at)
values (pg_temp.u('a1'), (select max(id) from public.academy_quizzes), '[]', '{}', 50, '[]', 1, true, now());
select pg_temp.as_user(pg_temp.u('a1'));
select public.accept_house_disclosure(1);
select pg_temp.nobody();
select pg_temp.fund(pg_temp.u('a1'), '10000');

-- Two sources, one minute (D1) ----------------------------------------------------------------

select pg_temp.open(1, '99000', '102000');
select is(
  pg_temp.run(jsonb_build_array(pg_temp.k(50, '100000', '100100', '98900', '100000')),
              jsonb_build_array(pg_temp.k(50, '100010', '100200', '99500', '100050'))),
  'ok', 'the engine runs on agreed prices'
);
select is((pg_temp.pos(1)).status, 'open', 'a stop-loss only one source reached does not fill (D1)');
select results_eq(
  $$ select joint_open, joint_high, joint_low, binance_low, second_source, second_low from public.house_candles
     where opened_at = to_timestamp(pg_temp.minute(50) / 1000.0) $$,
  $$ values (100005.0000000000::numeric, 100100.0000000000::numeric, 99500.0000000000::numeric,
             98900.0000000000::numeric, 'okx', 99500.0000000000::numeric) $$,
  'the minute keeps both candles: the mean open, the lower high, the higher low'
);
select pg_temp.quiet(pg_temp.run(jsonb_build_array(pg_temp.k(50, '100000', '100100', '98000', '100000')),
                   jsonb_build_array(pg_temp.k(50, '100000', '100100', '98000', '100000'))));
select is(
  (select count(*)::integer from public.house_candles where opened_at = to_timestamp(pg_temp.minute(50) / 1000.0)), 1,
  'a minute is checked once: a repeat of the run is harmless'
);
select is((pg_temp.pos(1)).status, 'open', 'and the repeated minute fills nothing');
select is(
  (select candle_through from public.house_markets where symbol = 'BTC/USDT'),
  to_timestamp(pg_temp.minute(50) / 1000.0), 'the engine notes the last minute it checked'
);

select pg_temp.quiet(pg_temp.both(49, '100000', '102500', '99900', '102000'));
select results_eq(
  $$ select status, close_reason from public.house_positions where request_id = pg_temp.r(1) $$,
  $$ values ('closed', 'take_profit') $$, 'both sources reached the take-profit: it fills'
);
select is((pg_temp.close_of(1)).price, 102000.0000000000::numeric, 'a take-profit fills at the level itself');
select is(
  (pg_temp.close_of(1)).pnl, floor(1950 * trunc(1000 / 100050.0, 12) * 1000000) / 1000000,
  'the profit is the move from the entry, for the size'
);
select ok(
  (pg_temp.close_of(1)).candle_id is not null and (pg_temp.close_of(1)).price_check_id is null
    and (pg_temp.close_of(1)).request_id is null,
  'the close keeps the minute''s two candles as its evidence'
);
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where dedupe_key = 'house-position-closed:' || (pg_temp.pos(1)).id), 'take_profit',
  'the person is told why the position closed'
);

select pg_temp.open(2, '99000', '102000');
select pg_temp.quiet(pg_temp.both(48, '100000', '102500', '98500', '100000'));
select results_eq(
  $$ select close_reason, (select price from public.house_position_closes c where c.position_id = q.id)
     from public.house_positions q where request_id = pg_temp.r(2) $$,
  $$ values ('stop_loss', 99000.0000000000::numeric) $$,
  'a minute that reached both levels counts the stop-loss first, filled at its level'
);

select pg_temp.open(3, '99000');
select pg_temp.quiet(pg_temp.run(jsonb_build_array(pg_temp.k(47, '98000', '98300', '97900', '98100')),
                   jsonb_build_array(pg_temp.k(47, '98200', '98300', '97950', '98100'))));
select is(
  (pg_temp.close_of(3)).price, 98050.9500000000::numeric,
  'a stop jumped past fills at the opening price: the mean of both opens, less half the spread'
);

select pg_temp.open(4);
select pg_temp.quiet(pg_temp.both(46, '95000', '95100', '90000', '91000'));
select is((pg_temp.pos(4)).close_reason, 'stop_out', 'with no stop-loss, the stop-out closes the position');
select is((pg_temp.close_of(4)).price, (pg_temp.pos(4)).stop_out_price, 'at the stop-out price fixed at opening');
select is(round((pg_temp.close_of(4)).pnl, 2), -80.00::numeric, 'what is left is 20% of the margin');

select pg_temp.open(5);
create temporary table reserve_before as select pg_temp.bal('house_reserve') as amount;
create temporary table available_before as select pg_temp.bal('available', pg_temp.u('a1')) as amount;
select pg_temp.quiet(pg_temp.both(45, '50000', '50100', '49000', '50000'));
select is((pg_temp.close_of(5)).pnl, -100.000000::numeric, 'a gap beyond the margin loses the margin, no more');
select is(
  pg_temp.bal('available', pg_temp.u('a1')), (select amount from available_before),
  'nothing comes back, and nothing more is taken'
);
select is(
  pg_temp.bal('house_reserve') - (select amount from reserve_before), 100.000000::numeric,
  'the house receives the margin only'
);

-- The margin call ---------------------------------------------------------------------------

select pg_temp.open(6);
select pg_temp.quiet(pg_temp.both(44, '99000', '99500', '95000', '99000'));
select ok((pg_temp.pos(6)).margin_called_at is not null, 'a loss past half the margin warns the person');
select is((pg_temp.pos(6)).status, 'open', 'the position stays open above the stop-out');
select is(
  (select payload ->> 'percent' from public.notification_outbox where event = 'house.margin_call'), '50',
  'the warning says the level'
);
select pg_temp.quiet(pg_temp.both(43, '95000', '95500', '94900', '95000'));
select is(pg_temp.notes('house.margin_call'), 1, 'once per position');
select public.house_close_position(pg_temp.u('a1'), (pg_temp.pos(6)).id, '100', pg_temp.at('100000'), gen_random_uuid());

-- An outage ------------------------------------------------------------------------------------

select pg_temp.open(7, '99000');
select is(
  pg_temp.both(42, '98000', '98100', '97900', '98000', pg_temp.binance_only('98000')), 'source_missing',
  'one source alone is an outage'
);
select is((pg_temp.pos(7)).status, 'open', 'nothing fills while the sources do not agree');
select is(
  (select count(*)::integer from public.house_candles where opened_at = to_timestamp(pg_temp.minute(42) / 1000.0)), 0,
  'the minutes of the outage are passed over'
);
select is(pg_temp.run('[]', '[]', pg_temp.at('98000')), 'ok', 'the agreed price returns');
select results_eq(
  $$ select close_reason, (pg_temp.close_of(7)).price from public.house_positions where request_id = pg_temp.r(7) $$,
  $$ values ('stop_loss', 97951.0000000000::numeric) $$,
  'the waiting stop fills at the first agreed price, the worse one'
);
select ok(
  (pg_temp.close_of(7)).price_check_id is not null and (pg_temp.close_of(7)).candle_id is null,
  'with the two prices kept as evidence'
);
select ok(
  (select ended_at is not null from public.house_outages where symbol = 'BTC/USDT' order by id desc limit 1),
  'the outage is logged, and ends'
);
select pg_temp.resume(42);

-- Minutes that do not count --------------------------------------------------------------------

select public.house_open_position(pg_temp.u('a1'), 'BTC/USDT', 'buy', '100', 10, '99000', null, null, null,
  pg_temp.at('100000'), pg_temp.r(8));
select pg_temp.quiet(pg_temp.both(0, '98000', '98100', '97900', '98000'));
select is((pg_temp.pos(8)).status, 'open', 'a minute still running is not a candle');
select pg_temp.quiet(pg_temp.both(41, '98000', '98100', '97900', '98000'));
select is((pg_temp.pos(8)).status, 'open', 'a minute before the levels were set never fills them');
select public.house_close_position(pg_temp.u('a1'), (pg_temp.pos(8)).id, '100', pg_temp.at('100000'), gen_random_uuid());

-- Pending orders -----------------------------------------------------------------------------------

create temporary table before_order as
  select pg_temp.bal('available', pg_temp.u('a1')) as available, pg_temp.bal('in_positions', pg_temp.u('a1')) as held;
select isnt(pg_temp.place(101, 'limit', '99000'), null, 'a buy limit below the ask is placed');
select is(
  pg_temp.bal('available', pg_temp.u('a1')), (select available from before_order) - 100,
  'its margin leaves the available balance'
);
select is(
  pg_temp.bal('in_positions', pg_temp.u('a1')), (select held from before_order) + 100,
  'and is held with the positions'
);
select is(pg_temp.place(101, 'limit', '99000'), (pg_temp.ord(101)).id, 'the same request places one order');
select is(
  (select count(*)::integer from public.ledger_transactions where idempotency_key = 'house-order:' || (pg_temp.ord(101)).id), 1,
  'and locks its margin once'
);
select throws_ok(
  $$ select pg_temp.place(110, 'limit', '100100') $$,
  '22023', 'This order price would fill now: use a market order, or the other kind', 'a buy limit above the ask would fill now'
);
select throws_ok(
  $$ select pg_temp.place(110, 'stop', '99000') $$,
  '22023', 'This order price would fill now: use a market order, or the other kind', 'a buy stop below the ask would fill now'
);
select throws_ok(
  $$ select pg_temp.place(110, 'limit', '99000', null, '99500') $$,
  '22023', 'The stop-loss and take-profit must be on their side of the order price', 'a stop-loss above a buy order is refused'
);
select throws_ok(
  $$ select pg_temp.place(110, 'limit', '99000', pg_temp.u('b1')) $$,
  'PT409', 'This account cannot open positions yet', 'an account that may not trade cannot place orders'
);

select pg_temp.owner();
select pg_temp.change('house.max_open_items', '"1"');
select pg_temp.nobody();
select throws_ok(
  $$ select pg_temp.open(110) $$, 'PT409', 'Too many open positions', 'a pending order counts toward the limit on open items'
);
select throws_ok(
  $$ select pg_temp.place(110, 'limit', '98000') $$, 'PT409', 'Too many open positions and orders', 'and so does every new order'
);
select pg_temp.owner();
select pg_temp.change('house.max_open_items', '"10"');
select pg_temp.nobody();

select pg_temp.owner();
select public.admin_publish_house_disclosure(repeat('اختبار ', 6),repeat('New test ', 5),'Changed version',gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_house_desk()->'eligibility','["acknowledgement"]'::jsonb,'new disclosure needs acknowledgement');
select is(private.house_check_order(pg_temp.ord(101),98000,98000,98000,now(),null,null),false,
  'a pending order cannot open a new position after eligibility is lost');
select public.accept_house_disclosure(2);
select pg_temp.nobody();
select pg_temp.backdate(101);
select pg_temp.quiet(pg_temp.run(jsonb_build_array(pg_temp.k(39, '99500', '99600', '98800', '99400')),
                   jsonb_build_array(pg_temp.k(39, '99500', '99600', '99100', '99400'))));
select is((pg_temp.ord(101)).status, 'pending', 'an order only one source reached does not fill (D1)');
create temporary table held_before_fill as select pg_temp.bal('in_positions', pg_temp.u('a1')) as amount;
select pg_temp.quiet(pg_temp.both(38, '99500', '99600', '98800', '99400'));
select is((pg_temp.ord(101)).status, 'filled', 'both sources reached the order: it fills');
select results_eq(
  $$ select entry_price, initial_margin, levels_at, open_check_id is null, open_candle_id is not null
     from public.house_positions where order_id = (pg_temp.ord(101)).id $$,
  $$ values (99000.0000000000::numeric, 100.000000::numeric, to_timestamp(pg_temp.minute(37) / 1000.0), true, true) $$,
  'a limit fills at its level; the position counts minutes from the next one, with the candles as evidence'
);
select is(
  pg_temp.bal('in_positions', pg_temp.u('a1')), (select amount from held_before_fill),
  'a fill moves no money: the margin was already held'
);
select is(pg_temp.notes('house.order_filled'), 1, 'the person is told the order filled');

select isnt(pg_temp.place(102, 'stop', '101000'), null, 'a buy stop above the ask is placed');
select pg_temp.backdate(102);
select pg_temp.quiet(pg_temp.both(37, '101500', '101600', '101400', '101500'));
select is(
  (select entry_price from public.house_positions where order_id = (pg_temp.ord(102)).id), 101550.7500000000::numeric,
  'a stop jumped past fills at the opening ask, the worse price'
);

select pg_temp.place(103, 'limit', '99000');
select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok(
  $$ select public.cancel_my_house_order((pg_temp.ord(103)).id) $$,
  'PT409', 'No pending order with this id', 'nobody cancels another person''s order'
);
select pg_temp.as_user(pg_temp.u('a1'));
create temporary table before_cancel as select pg_temp.bal('available', pg_temp.u('a1')) as amount;
select lives_ok($$ select public.cancel_my_house_order((pg_temp.ord(103)).id) $$, 'the person cancels their order');
select is(
  pg_temp.bal('available', pg_temp.u('a1')), (select amount from before_cancel) + 100,
  'its margin comes back whole'
);
select throws_ok(
  $$ select public.cancel_my_house_order((pg_temp.ord(103)).id) $$,
  'PT409', 'No pending order with this id', 'an order is cancelled once'
);
select pg_temp.nobody();

select pg_temp.place(104, 'limit', '99000');
select pg_temp.backdate(104);
select pg_temp.quiet(pg_temp.both(36, '99500', '99600', '98000', '99400', pg_temp.binance_only('99500')));
select is((pg_temp.ord(104)).status, 'pending', 'an order does not fill while the sources do not agree');
select pg_temp.resume(36);

alter table public.house_orders disable trigger guard;
update public.house_orders set expires_at = now() - interval '1 second' where request_id = pg_temp.r(104);
alter table public.house_orders enable trigger guard;
create temporary table before_expiry as select pg_temp.bal('available', pg_temp.u('a1')) as amount;
select pg_temp.quiet(pg_temp.run('[]', '[]'));
select is((pg_temp.ord(104)).status, 'expired', 'an order whose time ran out expires');
select is(
  pg_temp.bal('available', pg_temp.u('a1')), (select amount from before_expiry) + 100,
  'and its margin comes back whole'
);
select is(pg_temp.notes('house.order_expired'), 1, 'the person is told');

-- The kill switch -------------------------------------------------------------------------------------

select pg_temp.place(105, 'limit', '99000');
select pg_temp.backdate(105);
select pg_temp.open(9, '99000');
select pg_temp.owner();
select public.admin_set_house_kill(true, 'Stop new positions', gen_random_uuid());
select pg_temp.nobody();
select throws_ok(
  $$ select pg_temp.place(111, 'limit', '98000') $$,
  'PT503', 'Personal trading is not taking new positions now', 'no order is placed while the kill switch is on'
);
select pg_temp.quiet(pg_temp.both(35, '99500', '99600', '98500', '99400'));
select is((pg_temp.ord(105)).status, 'cancelled', 'the kill switch cancels pending orders instead of filling them');
select is(pg_temp.notes('house.order_cancelled'), 1, 'and tells their owner');
select is((pg_temp.pos(9)).close_reason, 'stop_loss', 'stops still fill while the kill switch is on');
select pg_temp.owner();
select public.admin_set_house_kill(false, 'Resume', gen_random_uuid());
select pg_temp.nobody();

-- Guards -------------------------------------------------------------------------------------------

select pg_temp.place(106, 'limit', '98000');
select throws_ok(
  $$ update public.house_orders set level = 1 where request_id = pg_temp.r(106) $$,
  '23001', 'The terms of an order never change', 'an order''s terms never change'
);
select throws_ok(
  $$ delete from public.house_orders where request_id = pg_temp.r(106) $$,
  '23001', 'Orders are never deleted', 'orders are never deleted'
);
select throws_ok(
  $$ update public.house_orders set status = 'pending', ended_at = null where request_id = pg_temp.r(105) $$,
  '23001', 'An order that ended stays as it ended', 'an order that ended stays as it ended'
);
select throws_ok(
  $$ update public.house_candles set joint_low = 1 $$,
  '42501', 'house_candles is append-only', 'the candles kept as evidence never change'
);
update public.house_positions set margin_called_at = now() where order_id = (pg_temp.ord(101)).id;
select throws_ok(
  $$ update public.house_positions set margin_called_at = now() + interval '1 day' where order_id = (pg_temp.ord(101)).id $$,
  '23001', 'A margin call is noted once', 'a margin call is noted once'
);

-- What the engine is given ------------------------------------------------------------------------

select throws_ok(
  $$ select public.house_apply_market('BTC/USDT', pg_temp.at('100000'), '[]') $$,
  '22023', 'Candles must be an object by source', 'candles come by source'
);
select throws_ok(
  $$ select pg_temp.run(jsonb_build_array(jsonb_build_object('t', pg_temp.minute(30) + 1, 'o', '1', 'h', '1', 'l', '1', 'c', '1')),
                        jsonb_build_array(jsonb_build_object('t', pg_temp.minute(30) + 1, 'o', '1', 'h', '1', 'l', '1', 'c', '1'))) $$,
  '22023', 'Binance''s candle needs an opening time on a whole minute', 'a candle opens on a whole minute'
);
select throws_ok(
  $$ select pg_temp.both(30, '100', '90', '95', '95') $$,
  '22023', 'Binance''s candle''s prices do not fit together', 'a candle''s prices must fit together'
);

-- Invariants -----------------------------------------------------------------------------------------

select is_empty($$ select private.house_problems() $$, 'in_positions matches open margins and pending orders; every close is booked');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');

select * from finish();
rollback;
