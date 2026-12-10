begin;

create extension if not exists pgtap with schema extensions;

select plan(54);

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

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.demo(p_user uuid) returns public.demo_accounts language sql as
  $$ select * from public.demo_accounts where user_id = p_user $$;

create function pg_temp.pos(p_id bigint) returns public.demo_positions language sql as
  $$ select * from public.demo_positions where id = p_id $$;

-- Opens a BTC/USDT position for a person at a market price, as the Edge Function would.
create function pg_temp.open(p_user uuid, p_side text, p_margin text, p_leverage integer, p_price text,
  p_sl text default null, p_tp text default null, p_request uuid default gen_random_uuid())
returns bigint language sql as $$
  select public.demo_open_position(p_user, 'BTC/USDT', p_side, p_margin, p_leverage, p_sl, p_tp, p_price, p_request)
$$;

-- A closed one-minute candle that opened some minutes ago, as Binance sends it.
create function pg_temp.candle(p_minutes_ago integer, o text, h text, l text, c text) returns jsonb language sql as $$
  select jsonb_build_object(
    't', (extract(epoch from date_trunc('minute', now()) - make_interval(mins => p_minutes_ago)) * 1000)::bigint,
    'o', o, 'h', h, 'l', l, 'c', c)
$$;

-- Candles count only from a position's levels_at on: the tests move it back in time.
create function pg_temp.backdate(p_id bigint) returns void language sql as $$
  update public.demo_positions set levels_at = now() - interval '30 minutes' where id = p_id
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

insert into auth.users (id, email) values
  (pg_temp.u('d1'), 'd@example.test'), (pg_temp.u('e1'), 'e@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Closed until the admin sets the values ------------------------------------------------------

select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100') $$, 'PT503', null,
  'demo trading stays closed until its global values are set');

select pg_temp.owner();
select public.set_settings(
  '[{"key": "demo.stop_out_percent", "value": "50"}, {"key": "demo.max_open_positions", "value": "3"}]',
  'Test values', gen_random_uuid());

select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100') $$, 'PT409', null,
  'an instrument stays closed until the admin switches it on');

select pg_temp.owner(false);
select throws_ok($$ select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid()) $$,
  '42501', null, 'setting an instrument needs a fresh code');
select pg_temp.owner();
select throws_ok($$ select public.admin_set_demo_instrument('ETH/USDT', true, null, null, null, null, gen_random_uuid()) $$,
  '23514', null, 'an instrument cannot open without all of its values');
select throws_ok($$ select public.admin_set_demo_instrument('XAU/USD', true, '10', '0.1', '10', '5000', gen_random_uuid()) $$,
  '22023', null, 'an instrument without a price source cannot be set');
select lives_ok($$ select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid()) $$,
  'the admin opens BTC/USDT with its values');
select is((select count(*)::integer from public.audit_log
            where target_type = 'demo_instruments' and target_id = 'BTC/USDT' and actor_id is not null), 1,
  'the change is in the audit log, with who made it');

select pg_temp.as_user(pg_temp.u('d1'));
select is((select array_agg(symbol) from public.get_demo_instruments()), array['BTC/USDT'],
  'a person sees only the instruments open for trading');

-- Opening ------------------------------------------------------------------------------------

set local role authenticated;
select throws_ok($$ select public.demo_open_position(pg_temp.u('d1'), 'BTC/USDT', 'buy', '100', 2, null, null, '1', gen_random_uuid()) $$,
  '42501', null, 'a person can never open a position with a price of their own');
reset role;

select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 11, '100') $$, '22023', null,
  'the leverage is at most the instrument''s');
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '5', 2, '100') $$, '22023', null,
  'the margin is at least the instrument''s smallest');
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '6000', 2, '100') $$, '22023', null,
  'the margin is at most the instrument''s largest');
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100', '101') $$, '22023', null,
  'a buy''s stop-loss is below the price');
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'sell', '100', 2, '100', null, '101') $$, '22023', null,
  'a sell''s take-profit is below the price');
select throws_ok($$ select pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '1e3') $$, '22023', null,
  'a price is a plain decimal');

insert into p values ('one', pg_temp.open(pg_temp.u('d1'), 'buy', '1000', 10, '100', null, null,
  '00000000-0000-4000-8000-0000000001a1'));
select is(pg_temp.open(pg_temp.u('d1'), 'buy', '1000', 10, '100', null, null, '00000000-0000-4000-8000-0000000001a1'),
  pg_temp.id('one'), 'the same request opens one position');
select is((pg_temp.pos(pg_temp.id('one'))).entry_price, 100.0500000000::numeric, 'a buy pays half the spread more');
select is((pg_temp.pos(pg_temp.id('one'))).size, 99.950024987506::numeric, 'the size is margin x leverage / price');
select is((pg_temp.pos(pg_temp.id('one'))).stop_out_price, 95.0475000000::numeric,
  'the stop-out price leaves half the margin');
select is((pg_temp.demo(pg_temp.u('d1'))).available, 9000.000000::numeric, 'the margin leaves the free balance');
select is((pg_temp.demo(pg_temp.u('d1'))).in_trades, 1000.000000::numeric, 'and is held in trades');
select is((select count(*)::integer from public.ledger_entries), 0, 'no real ledger entry is written');

-- Closing a part ----------------------------------------------------------------------------

select throws_ok($$ select public.demo_close_position(pg_temp.u('e1'), pg_temp.id('one'), 'BTC/USDT', '50', '110', gen_random_uuid()) $$,
  'PT409', null, 'nobody closes another person''s position');
select throws_ok($$ select public.demo_close_position(pg_temp.u('d1'), pg_temp.id('one'), 'ETH/USDT', '50', '110',
  gen_random_uuid()) $$, '22023', null, 'a price from another market is refused');
select lives_ok($$ select public.demo_close_position(pg_temp.u('d1'), pg_temp.id('one'), 'BTC/USDT', '50', '110',
  '00000000-0000-4000-8000-0000000001b1') $$, 'half the position closes');
select lives_ok($$ select public.demo_close_position(pg_temp.u('d1'), pg_temp.id('one'), 'BTC/USDT', '50', '110',
  '00000000-0000-4000-8000-0000000001b1') $$, 'the same request closes once');
select is((select pnl from public.demo_position_closes where position_id = pg_temp.id('one')), 494.502748::numeric,
  'the profit is worked out at the price less half the spread, rounded down');
select is((pg_temp.demo(pg_temp.u('d1'))).available, 9994.502748::numeric, 'the half margin and its profit come back');
select is((pg_temp.pos(pg_temp.id('one'))).margin, 500.000000::numeric, 'half the margin stays open');
select is((pg_temp.pos(pg_temp.id('one'))).status, 'open', 'and the position with it');

-- Stops and targets on candles ------------------------------------------------------------------

insert into p values ('sell', pg_temp.open(pg_temp.u('d1'), 'sell', '500', 5, '100', '104', '90'));
select pg_temp.backdate(pg_temp.id('sell'));
select is(public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(5, '100', '106', '99', '101'))), 1,
  'a candle that reaches the stop-loss closes the position');
select is((pg_temp.pos(pg_temp.id('sell'))).close_reason, 'stop_loss', 'as a stop-loss');
select is((select price from public.demo_position_closes where position_id = pg_temp.id('sell')), 104.0000000000::numeric,
  'at the stop-loss level itself');
select is((select pnl from public.demo_position_closes where position_id = pg_temp.id('sell')), -101.300651::numeric,
  'with its loss rounded down');
select is((select event from public.notification_outbox where dedupe_key = 'demo-position-closed:' || pg_temp.id('sell')),
  'demo.position_closed', 'the person is told');
select is(public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(5, '100', '106', '99', '101'))), 0,
  'a candle already checked is not checked again');

-- Leverage 2 keeps the stop-out far below this stop-loss.
insert into p values ('both', pg_temp.open(pg_temp.u('d1'), 'buy', '200', 2, '100', '95', '108'));
select pg_temp.backdate(pg_temp.id('both'));
select public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(4, '100', '110', '94', '100')));
select is((pg_temp.pos(pg_temp.id('both'))).close_reason, 'stop_loss', 'when one candle reaches both, the stop counts first');
select is((select pnl from public.demo_position_closes where position_id = pg_temp.id('both')), -20.189906::numeric,
  'and fills at the stop');

insert into p values ('gap', pg_temp.open(pg_temp.u('d1'), 'buy', '100', 10, '100'));
select pg_temp.backdate(pg_temp.id('gap'));
select public.demo_apply_market('BTC/USDT', '80', jsonb_build_array(pg_temp.candle(3, '80', '81', '79', '80')));
select is((pg_temp.pos(pg_temp.id('gap'))).close_reason, 'stop_out', 'a position losing its margin is stopped out');
select is((select price from public.demo_position_closes where position_id = pg_temp.id('gap')), 79.9600000000::numeric,
  'a jump past the stop fills at the candle''s opening price');
select is((select pnl from public.demo_position_closes where position_id = pg_temp.id('gap')), -100.000000::numeric,
  'and the loss never goes past the margin');
select is((pg_temp.pos(pg_temp.id('one'))).status, 'closed',
  'the latest price stops out the rest of the first position too');

insert into p values ('target', pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100', null, '102'));
select pg_temp.backdate(pg_temp.id('target'));
select public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(2, '100', '103', '99.9', '100')));
select is((select pnl from public.demo_position_closes where position_id = pg_temp.id('target')), 3.898050::numeric,
  'a take-profit fills at its level');

insert into p values ('fresh', pg_temp.open(pg_temp.u('d1'), 'buy', '100', 2, '100', '99', null));
select public.demo_apply_market('BTC/USDT', '100', jsonb_build_array(pg_temp.candle(1, '100', '100', '50', '100')));
select is((pg_temp.pos(pg_temp.id('fresh'))).status, 'open', 'a candle from before the position does not count');

-- The person's own changes and reading ---------------------------------------------------------

select pg_temp.as_user(pg_temp.u('d1'));
select throws_ok($$ select public.set_my_demo_position_levels(pg_temp.id('fresh'), '105', '101') $$, '22023', null,
  'a buy''s stop-loss stays below its take-profit');
select lives_ok($$ select public.set_my_demo_position_levels(pg_temp.id('fresh'), '90', '120') $$,
  'the person changes the levels of an open position');
select is((pg_temp.pos(pg_temp.id('fresh'))).levels_at, now(), 'candles count again from the change');
select pg_temp.as_user(pg_temp.u('e1'));
select throws_ok($$ select public.set_my_demo_position_levels(pg_temp.id('fresh'), '90', '120') $$, 'PT409', null,
  'nobody changes another person''s position');
select pg_temp.as_user(pg_temp.u('d1'));
select is((select count(*)::integer from public.get_my_demo_positions() where status = 'open'), 1,
  'the person sees their open position');
select is((select count(*)::integer from public.get_my_demo_history(100) where kind in ('open', 'close')), 12,
  'every opening and closing is in the demo history');

-- Reset ----------------------------------------------------------------------------------

update public.demo_accounts set created_at = now() - interval '8 days' where user_id = pg_temp.u('d1');
select public.reset_my_demo(gen_random_uuid());
select is((pg_temp.pos(pg_temp.id('fresh'))).close_reason, 'reset', 'a reset closes the open positions first');
select is((pg_temp.demo(pg_temp.u('d1'))).in_trades, 0.000000::numeric, 'nothing stays in trades after it');

-- The demo books -----------------------------------------------------------------------------

select is_empty($$ select private.demo_problems() $$, 'demo balances match their history and open positions');
select throws_ok($$ update public.demo_position_closes set pnl = 0 $$, '42501', null, 'closes are append-only');

select * from finish();
rollback;
