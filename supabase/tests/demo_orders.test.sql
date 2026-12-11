begin;

create extension if not exists pgtap with schema extensions;

select plan(69);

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

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.demo(p_user uuid) returns public.demo_accounts language sql as
  $$ select * from public.demo_accounts where user_id = p_user $$;

create function pg_temp.ord(p_id bigint) returns public.demo_orders language sql as
  $$ select * from public.demo_orders where id = p_id $$;

create function pg_temp.pos_of(p_order bigint) returns public.demo_positions language sql as
  $$ select * from public.demo_positions where order_id = p_order $$;

-- Places an order for a person at a market price, as the Edge Function would.
create function pg_temp.place(p_user uuid, p_symbol text, p_side text, p_type text, p_level text, p_margin text,
  p_leverage integer, p_price text, p_sl text default null, p_tp text default null,
  p_request uuid default gen_random_uuid())
returns bigint language sql as $$
  select public.demo_place_order(p_user, p_symbol, p_side, p_type, p_level, p_margin, p_leverage, p_sl, p_tp,
    p_price, p_request)
$$;

create function pg_temp.open(p_user uuid, p_side text, p_margin text, p_leverage integer, p_price text)
returns bigint language sql as $$
  select public.demo_open_position(p_user, 'BTC/USDT', p_side, p_margin, p_leverage, null, null, p_price,
    gen_random_uuid())
$$;

-- A closed one-minute candle that opened some minutes ago, as Binance sends it.
create function pg_temp.candle(p_minutes_ago integer, o text, h text, l text, c text) returns jsonb language sql as $$
  select jsonb_build_object(
    't', (extract(epoch from date_trunc('minute', now()) - make_interval(mins => p_minutes_ago)) * 1000)::bigint,
    'o', o, 'h', h, 'l', l, 'c', c)
$$;

-- Candles count only after an order was placed: the tests move it back in time.
create function pg_temp.backdate(p_id bigint, p_expires timestamptz default null) returns void language plpgsql as $$
begin
  alter table public.demo_orders disable trigger guard;
  update public.demo_orders
  set placed_at = now() - interval '30 minutes', expires_at = coalesce(p_expires, expires_at)
  where id = p_id;
  alter table public.demo_orders enable trigger guard;
end;
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

insert into auth.users (id, email) values
  (pg_temp.u('d1'), 'd@example.test'), (pg_temp.u('e1'), 'e@example.test'), (pg_temp.u('f1'), 'f@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

select pg_temp.owner();
select public.set_settings(
  '[{"key": "demo.stop_out_percent", "value": "50"}, {"key": "demo.max_open_positions", "value": "3"}]',
  'Test values', gen_random_uuid());
select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid());
select public.admin_set_demo_instrument('ETH/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid());

-- Closed until the admin sets how long an order waits ---------------------------------------

select pg_temp.as_user(pg_temp.u('d1'));
select is((select open from public.get_demo_order_rules()), false, 'pending orders show as closed at first');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '1000', 10, '100') $$,
  'PT503', null, 'pending orders stay closed until their lifetime is set');

select pg_temp.owner();
select public.set_settings('[{"key": "demo.pending_order_days", "value": "2"}]', 'Test value', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('d1'));
select is((select row(open, days)::text from public.get_demo_order_rules()), '(t,2)',
  'then they are open, with the days an order waits');

-- Placing ------------------------------------------------------------------------------------

set local role authenticated;
select throws_ok($$ select public.demo_place_order(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '100', 2,
  null, null, '1', gen_random_uuid()) $$, '42501', null, 'a person can never place an order with a price of their own');
reset role;

select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '101', '100', 2, '100') $$,
  '22023', null, 'a buy limit is below the price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'stop', '99', '100', 2, '100') $$,
  '22023', null, 'a buy stop is above the price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'sell', 'limit', '99', '100', 2, '100') $$,
  '22023', null, 'a sell limit is above the price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'sell', 'stop', '101', '100', 2, '100') $$,
  '22023', null, 'a sell stop is below the price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '100', 2, '100', '99.5') $$,
  '22023', null, 'a buy order''s stop-loss is below its order price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'sell', 'limit', '101', '100', 2, '100', null, '102') $$,
  '22023', null, 'a sell order''s take-profit is below its order price');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '100', 11, '100') $$,
  '22023', null, 'the leverage is at most the instrument''s');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '6000', 2, '100') $$,
  '22023', null, 'the margin is at most the instrument''s largest');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'market', '99', '100', 2, '100') $$,
  '22023', null, 'an order is a limit or a stop');

insert into p values ('a', pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '1000', 10, '100',
  null, null, '00000000-0000-4000-8000-0000000002a1'));
select is(pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '99', '1000', 10, '100', null, null,
  '00000000-0000-4000-8000-0000000002a1'), pg_temp.id('a'), 'the same request places one order');
select throws_ok($$ select pg_temp.place(pg_temp.u('e1'), 'BTC/USDT', 'buy', 'limit', '99', '100', 2, '100', null, null,
  '00000000-0000-4000-8000-0000000002a1') $$, '22023', null, 'another person cannot reuse a request id');
select is((pg_temp.demo(pg_temp.u('d1'))).available, 9000.000000::numeric, 'the order''s margin leaves the free balance');
select is((pg_temp.demo(pg_temp.u('d1'))).in_trades, 1000.000000::numeric, 'and is held while the order waits');
select is((pg_temp.ord(pg_temp.id('a'))).expires_at, now() + interval '2 days', 'it waits the days the admin set');
select is((pg_temp.ord(pg_temp.id('a'))).spread_percent, 0.1000::numeric, 'it keeps the instrument''s spread');

-- Orders count with positions ------------------------------------------------------------------

insert into p values ('p1', pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100'));
insert into p values ('b', pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'sell', 'stop', '95', '100', 2, '100'));
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100') $$, 'PT409', null,
  'pending orders count toward the open positions a person may have');
select throws_ok($$ select pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'limit', '90', '100', 2, '100') $$,
  'PT409', null, 'and toward the orders they may place');

-- Cancelling -----------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('e1'));
select throws_ok($$ select public.cancel_my_demo_order(pg_temp.id('b')) $$, 'PT409', null,
  'nobody cancels another person''s order');
select pg_temp.as_user(pg_temp.u('d1'));
select lives_ok($$ select public.cancel_my_demo_order(pg_temp.id('b')) $$, 'the person cancels their order');
select is((pg_temp.ord(pg_temp.id('b'))).status, 'cancelled', 'it is cancelled');
select is((pg_temp.demo(pg_temp.u('d1'))).available, 8900.000000::numeric, 'its margin is back in the free balance');
select throws_ok($$ select public.cancel_my_demo_order(pg_temp.id('b')) $$, 'PT409', null,
  'an order that ended cannot be cancelled again');

-- Filling on a candle --------------------------------------------------------------------------

select pg_temp.backdate(pg_temp.id('a'));
select is(public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(5, '100', '100.5', '98.5', '99'))),
  1, 'the engine fills the order when a candle reaches its price');
select is((pg_temp.ord(pg_temp.id('a'))).status, 'filled', 'the order is filled');
select is((pg_temp.pos_of(pg_temp.id('a'))).entry_price, 99.0000000000::numeric, 'a limit fills at its price');
select is((pg_temp.pos_of(pg_temp.id('a'))).size, 101.010101010101::numeric, 'with the size its margin and leverage give');
select is((pg_temp.pos_of(pg_temp.id('a'))).stop_out_price, 94.0500000000::numeric,
  'and the stop-out the order kept from when it was placed');
select is((pg_temp.pos_of(pg_temp.id('a'))).levels_at,
  date_trunc('minute', now()) - interval '4 minutes', 'its own candles count from the next one');
select is((pg_temp.demo(pg_temp.u('d1'))).in_trades, 1100.000000::numeric, 'filling moves no money: it was held already');
select is((select count(*)::integer from public.notification_outbox
            where user_id = pg_temp.u('d1') and event = 'demo.order_filled'), 1, 'the person is told it filled');

-- Price jumps past the level -------------------------------------------------------------------

insert into p values ('c', pg_temp.place(pg_temp.u('e1'), 'ETH/USDT', 'sell', 'stop', '95', '100', 2, '100'));
insert into p values ('d', pg_temp.place(pg_temp.u('e1'), 'ETH/USDT', 'buy', 'limit', '99', '100', 2, '100'));
select pg_temp.backdate(pg_temp.id('c'));
select pg_temp.backdate(pg_temp.id('d'));
select is(public.demo_apply_market('ETH/USDT', '95', jsonb_build_array(pg_temp.candle(3, '94', '96', '93.5', '95'))),
  2, 'both orders fill on the candle that jumped past them');
select is((pg_temp.pos_of(pg_temp.id('c'))).entry_price, 93.9530000000::numeric,
  'a stop that the price jumped past fills at the opening price, the worse one');
select is((pg_temp.pos_of(pg_temp.id('d'))).entry_price, 94.0470000000::numeric,
  'a limit that the price jumped past fills at the opening price, the better one');

-- Expiry --------------------------------------------------------------------------------------

insert into p values ('e', pg_temp.place(pg_temp.u('e1'), 'ETH/USDT', 'buy', 'limit', '80', '100', 2, '95'));
select pg_temp.backdate(pg_temp.id('e'), now() - interval '10 minutes');
select is(public.demo_apply_market('ETH/USDT', '95', jsonb_build_array(pg_temp.candle(2, '95', '95', '79', '80'))),
  0, 'a candle after an order expired does not fill it');
select is((pg_temp.ord(pg_temp.id('e'))).status, 'expired', 'the engine ends the order when its time is up');
select is((pg_temp.demo(pg_temp.u('e1'))).in_trades, 200.000000::numeric, 'and its margin is back in the free balance');
select is((select count(*)::integer from public.notification_outbox
            where user_id = pg_temp.u('e1') and event = 'demo.order_expired'), 1, 'the person is told it expired');

-- Filling on the latest price ------------------------------------------------------------------

insert into p values ('s', pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'buy', 'stop', '101', '100', 2, '100'));
select is(public.demo_apply_market('BTC/USDT', '101', '[]'), 1, 'the latest price fills an order too');
select is((pg_temp.pos_of(pg_temp.id('s'))).entry_price, 101.0505000000::numeric,
  'a buy stop fills at the ask, when that is past its price');

-- The engine's market list ---------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_demo_instrument('ETH/USDT', false, '10', '0.1', '10', '5000', gen_random_uuid());
-- A test runs in one moment: the first value is moved back so a second one can follow it.
alter table public.setting_versions disable trigger user;
update public.setting_versions set effective_at = now() - interval '1 hour' where setting_key = 'demo.pending_order_days';
alter table public.setting_versions enable trigger user;
select public.set_settings(jsonb_build_array(jsonb_build_object('key', 'demo.pending_order_days', 'value', 'unlimited',
  'expected_version', (select max(id) from public.setting_versions where setting_key = 'demo.pending_order_days'))),
  'Test value', gen_random_uuid());
insert into p values ('g', pg_temp.place(pg_temp.u('f1'), 'BTC/USDT', 'buy', 'limit', '50', '100', 2, '100'));
select is((pg_temp.ord(pg_temp.id('g'))).expires_at, null, 'with no limit set, an order waits until cancelled');
select is((select array_agg(s) from public.demo_market_symbols() s), array['BTC/USDT', 'ETH/USDT'],
  'the engine watches a closed market while positions are open on it');

-- An order's terms never change ----------------------------------------------------------------

select throws_ok($$ update public.demo_orders set level = 1 where id = pg_temp.id('g') $$, '23001', null,
  'the terms of a pending order never change');
select throws_ok($$ update public.demo_orders set status = 'pending', ended_at = null where id = pg_temp.id('a') $$,
  '23001', null, 'an order that ended stays as it ended');

-- Notes ---------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('d1'));
select lives_ok($$ select public.set_my_demo_position_note((pg_temp.pos_of(pg_temp.id('a'))).id, '  Bought the support  ') $$,
  'the person writes a note on their position');
select is((select note from public.get_my_demo_positions() where id = (pg_temp.pos_of(pg_temp.id('a'))).id),
  'Bought the support', 'they see it, without the spaces around it');
select throws_ok($$ select public.set_my_demo_position_note((pg_temp.pos_of(pg_temp.id('a'))).id, repeat('x', 501)) $$,
  '22023', null, 'a note is at most 500 characters');
select lives_ok($$ select public.demo_close_position(pg_temp.u('d1'), pg_temp.id('p1'), 'BTC/USDT', '100', '101',
  gen_random_uuid()) $$, 'a position closes');
select lives_ok($$ select public.set_my_demo_position_note(pg_temp.id('p1'), 'Closed too early') $$,
  'a closed position still takes a note');
select lives_ok($$ select public.set_my_demo_position_note(pg_temp.id('p1'), '') $$, 'an empty note removes it');
select is((select note from public.demo_positions where id = pg_temp.id('p1')), null, 'and it is gone');
select pg_temp.as_user(pg_temp.u('e1'));
select throws_ok($$ select public.set_my_demo_position_note(pg_temp.id('p1'), 'Mine') $$, 'PT409', null,
  'nobody writes on another person''s position');

-- Reading -------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('d1'));
insert into p values ('h', pg_temp.place(pg_temp.u('d1'), 'BTC/USDT', 'sell', 'limit', '120', '100', 2, '100'));
select is((select status from public.get_my_demo_orders() limit 1), 'pending', 'pending orders come first');
select is((select position_id from public.get_my_demo_orders() where id = pg_temp.id('a')),
  (pg_temp.pos_of(pg_temp.id('a'))).id, 'a filled order shows the position it opened');
select is((select count(*)::integer from public.get_my_demo_history(100)
            where kind in ('order', 'order_cancel') and instrument = 'BTC/USDT'), 5,
  'placing and cancelling are in the demo history, with their market');

-- Figures -------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('f1'));
select public.cancel_my_demo_order(pg_temp.id('g'));
insert into p values ('win', pg_temp.open(pg_temp.u('f1'), 'buy', '1000', 1, '100'));
select public.demo_close_position(pg_temp.u('f1'), pg_temp.id('win'), 'BTC/USDT', '100', '110', gen_random_uuid());
insert into p values ('loss', pg_temp.open(pg_temp.u('f1'), 'buy', '1000', 1, '100'));
select public.demo_close_position(pg_temp.u('f1'), pg_temp.id('loss'), 'BTC/USDT', '100', '90', gen_random_uuid());

create temporary table s as select * from public.get_my_demo_stats();
select is((select row(start_balance, closed_count, wins, losses, win_rate)::text from s),
  '(10000.000000,2,1,1,50.00)', 'the figures count the closed positions of the period');
select is((select total_pnl::numeric from s),
  (select sum(pnl) from public.demo_position_closes c join public.demo_positions q on q.id = c.position_id
   where q.user_id = pg_temp.u('f1')), 'the total is what the closes made');
select ok((select best::numeric > 0 and worst::numeric < 0 from s), 'the best and the worst result');
select is((select jsonb_array_length(curve) from s), 3, 'the curve starts at the period''s balance and moves at each close');
select is((select (curve -> -1 ->> 'balance')::numeric from s),
  (select available + in_trades from public.demo_accounts where user_id = pg_temp.u('f1')),
  'it ends at today''s balance');
select is((select max_drawdown_percent::numeric from s),
  round(((select (curve -> 1 ->> 'balance')::numeric from s) - (select (curve -> 2 ->> 'balance')::numeric from s))
    / (select (curve -> 1 ->> 'balance')::numeric from s) * 100, 2),
  'the largest drop is from the peak to the low after it');

-- Reset ---------------------------------------------------------------------------------------

insert into p values ('kept', pg_temp.place(pg_temp.u('f1'), 'BTC/USDT', 'buy', 'limit', '90', '100', 2, '100'));
insert into p values ('open', pg_temp.open(pg_temp.u('f1'), 'buy', '100', 2, '100'));
update public.demo_accounts set created_at = now() - interval '8 days' where user_id = pg_temp.u('f1');
select public.reset_my_demo(gen_random_uuid());
select is((pg_temp.ord(pg_temp.id('kept'))).status, 'cancelled', 'a reset cancels pending orders');
select is((pg_temp.demo(pg_temp.u('f1'))).in_trades, 0.000000::numeric, 'nothing stays held after it');
select is((select row(closed_count, jsonb_array_length(curve))::text from public.get_my_demo_stats()), '(0,1)',
  'the figures start again, without the positions the reset closed');

-- The demo books -------------------------------------------------------------------------------

select is_empty($$ select private.demo_problems() $$, 'demo balances match their history, positions and orders');
select is((select count(*)::integer from public.ledger_entries), 0, 'no real ledger entry is written');

select * from finish();
rollback;
