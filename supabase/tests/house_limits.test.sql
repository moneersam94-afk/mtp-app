begin;

create extension if not exists pgtap with schema extensions;

select plan(64);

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

-- Opens a position of 100 at 10x at a price (a buy pays it plus half the spread, a sell gets it
-- less half).
create function pg_temp.open(p_n integer, p_side text default 'buy', p_price text default '100000')
returns bigint language sql as $$
  select public.house_open_position(pg_temp.u('a1'), 'BTC/USDT', p_side, '100', 10, null, null, null, null,
    pg_temp.at(p_price), pg_temp.r(p_n))
$$;
create function pg_temp.pos(p_n integer) returns public.house_positions language sql as $$
  select * from public.house_positions where request_id = pg_temp.r(p_n)
$$;
-- Why a statement was refused (hint:detail), or null when it went through.
create function pg_temp.why(p_sql text) returns text language plpgsql as $$
declare
  h text;
  d text;
begin
  execute p_sql;
  return null;
exception when others then
  get stacked diagnostics h = pg_exception_hint, d = pg_exception_detail;
  return coalesce(h, '') || ':' || coalesce(d, '');
end;
$$;
create function pg_temp.state() returns public.house_state language sql as $$
  select * from public.house_state where id
$$;
create function pg_temp.alert_open(p_kind text, p_level text) returns boolean language sql as $$
  select exists (select 1 from public.house_alerts where kind = p_kind and level = p_level and ended_at is null)
$$;
create function pg_temp.instrument_cap(p_cap text) returns void language sql as $$
  select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', p_cap, 'Cap ' || p_cap, gen_random_uuid())
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'owner@example.test'),
  (pg_temp.u('a1'), 'a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may call what ------------------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.admin_take_house_surplus(text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_take_house_surplus(text, text, uuid)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.house_alerts', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_alerts', 'INSERT'),
  'the surplus goes through the checked function; nobody writes alerts directly'
);
select is(
  (select category from public.ledger_transaction_types where key = 'house_surplus'), 'house',
  'a surplus is a house movement'
);
select is(
  (select category || ':' || locked from public.notification_events where event = 'admin.house_limit'), 'admin:true',
  'limit alerts reach the owner and cannot be muted'
);

-- The owner's values, the risk text, an eligible person -------------------------------------

insert into public.academy_paths (title_ar, title_en, position) values ('مسار', 'Path', 1);
insert into public.academy_courses (path_id, title_ar, title_en, position)
values ((select max(id) from public.academy_paths), 'دورة', 'Course', 1);
insert into public.academy_quizzes (course_id, question_count, published_at)
values ((select max(id) from public.academy_courses), 1, now());

select pg_temp.owner();
select public.admin_set_house_config('okx', (select max(id) from public.academy_quizzes), 'Source and test', gen_random_uuid());
select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '3000', 'Open BTC', gen_random_uuid());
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
select public.admin_fund_house_reserve('250', 'Starting reserve', gen_random_uuid());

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

-- Display and trading share the price guard. The browser cannot supply either source.
select ok(not has_function_privilege('authenticated','public.house_quote(text,jsonb)','EXECUTE')
  and not has_function_privilege('anon','public.get_my_house_desk(bigint,bigint)','EXECUTE'),
  'only the pricing service may submit quotes, and anonymous visitors cannot read a desk');
select is(public.house_quote('BTC/USDT',pg_temp.binance_only('100000')),null,'no one-sided quote');
select is(public.house_quote('BTC/USDT',jsonb_set(pg_temp.at('100000'),'{okx,at}','1')),null,'no stale quote');
select is(public.house_quote('BTC/USDT',jsonb_set(pg_temp.at('100000'),'{okx,price}','"110000"')),null,'no divergent quote');
select is(public.house_quote('BTC/USDT',pg_temp.at('100000'))->>'ask','100050.0000000000','the displayed ask includes half the spread');
select ok(not (public.get_published_house_rules() ?| array['user_id','published_by','request_id','accepted_at']),
  'public rules do not disclose identity or acceptance');
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_house_desk()->'eligibility','[]'::jsonb,'all required checks passed');
select is(public.get_my_house_desk()->'disclosure'->>'version','1','desk carries the published acknowledgement');
select pg_temp.nobody();

-- The solvency test before each opening (7.3) ------------------------------------------------

-- With a 10% stress move, each buy of 100 at 10x could win about 99.45 from a reserve of 250.
select is(pg_temp.why('select pg_temp.open(1)'), null, 'a first buy passes the stress test');
select is(pg_temp.why('select pg_temp.open(2)'), null, 'and a second');
select is(
  pg_temp.why('select pg_temp.open(3)'), 'reduce_only:solvency',
  'a third would let the stress loss pass the reserve: refused'
);
select is((pg_temp.pos(3)).id, null, 'and nothing was opened');
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_house_desk()->>'held','200.000000','held is the exact ledger margin');
select is(public.get_my_house_session((pg_temp.pos(1)).id)->>'symbol','BTC/USDT','close symbol comes from the position');
select pg_temp.owner();
select is(public.get_my_house_session((pg_temp.pos(1)).id)->>'symbol',null,'even an owner cannot close a subscriber position');
select is(public.get_my_house_desk()->'positions','[]'::jsonb,'desk does not expose another account');
select pg_temp.nobody();
-- At this price the two existing buys have already earned more than the reserve.
-- Neither a market sell nor a triggered sell limit may skip the stress test.
select is(pg_temp.why('select pg_temp.open(31, ''sell'', ''120000'')'), 'reduce_only:solvency',
  'reducing net exposure never bypasses solvency');
select public.house_place_order(pg_temp.u('a1'),'BTC/USDT','sell','limit','120000','100',10,null,null,
  pg_temp.at('100000'),pg_temp.r(32));
select is(private.house_check_order(pg_temp.ord(32),121000,121000,121000,now(),null,null),false,
  'an insolvent reducing fill stays pending');
select pg_temp.as_user(pg_temp.u('a1'));
select public.cancel_my_house_order((pg_temp.ord(32)).id);
select pg_temp.nobody();
select is(
  pg_temp.why('select pg_temp.open(4, ''sell'')'), null,
  'a solvent sell that lowers net exposure is taken'
);

-- The engine's look at the book (7.4) ---------------------------------------------------------

select is(pg_temp.run('[]', '[]', pg_temp.at('106000')), 'ok', 'the engine runs');
select ok(pg_temp.alert_open('solvency', 'warning'), 'near the reserve, the owner is warned');
select is(
  (select payload ->> 'level' from public.notification_outbox where event = 'admin.house_limit' and user_id = pg_temp.u('f0')),
  'warning', 'by a notice'
);
select ok(not (pg_temp.state()).auto_reduce_only, 'and trading continues');

select pg_temp.quiet(pg_temp.run('[]', '[]', pg_temp.at('108000')));
select ok((pg_temp.state()).auto_reduce_only, 'past the reserve, everything turns reduce-only by itself');
select ok(pg_temp.alert_open('solvency', 'limit'), 'with its own alert');
select is(
  (select detail ->> 'automatic' from public.house_actions where action = 'reduce_only_on' order by id desc limit 1),
  'true', 'recorded as the engine''s doing'
);
select is(
  pg_temp.why('select pg_temp.open(5, ''buy'', ''108000'')'), 'reduce_only:reduce_only',
  'under reduce-only, a buy that raises the exposure is refused'
);
select lives_ok(
  $$ select pg_temp.place(201, 'limit', '90000') $$, 'placing an order is not limited: it counts when it fills'
);
select lives_ok(
  $$ select private.house_end_order(pg_temp.ord(201), 'cancelled') $$, 'the order is cancelled again'
);
select is(
  pg_temp.why('select pg_temp.open(6, ''sell'', ''108000'')'), null,
  'a sell that lowers the exposure is taken under reduce-only'
);
select pg_temp.quiet(pg_temp.run('[]', '[]', pg_temp.at('108000')));
select ok(not (pg_temp.state()).auto_reduce_only, 'once the book is back inside, reduce-only lifts by itself');
select ok(not pg_temp.alert_open('solvency', 'limit'), 'and the limit alert ends');
select is(
  (select action from public.house_actions where detail ->> 'automatic' = 'true' order by id desc limit 1),
  'reduce_only_off', 'recorded'
);

-- The surplus (D4) ------------------------------------------------------------------------------

select pg_temp.owner();
select throws_ok(
  $$ select public.admin_take_house_surplus('200', 'Too much', gen_random_uuid()) $$,
  'PT409', 'The reserve would not cover the stress test after this', 'a surplus the stress test needs stays'
);
select throws_ok(
  $$ select public.admin_take_house_surplus('300', 'More than there is', gen_random_uuid()) $$,
  'PT409', 'The reserve would not cover the stress test after this', 'more than the reserve cannot be taken'
);
create temporary table capital_before as
  select pg_temp.bal('owner_capital') as amount, pg_temp.bal('house_reserve') as reserve;
select isnt(
  public.admin_take_house_surplus('50', 'Surplus back', pg_temp.r(301)), null, 'a true surplus goes back to owner capital'
);
select is(
  public.admin_take_house_surplus('50', 'Surplus back', pg_temp.r(301)),
  (select (detail ->> 'transaction_id')::bigint from public.house_actions where request_id = pg_temp.r(301)),
  'the same request moves it once'
);
select is(
  (select reserve from capital_before) - pg_temp.bal('house_reserve'), 50.000000::numeric, 'the reserve is 50 lower, once'
);
select is(
  pg_temp.bal('owner_capital') - (select amount from capital_before), 50.000000::numeric,
  'and owner capital 50 higher'
);
select is(
  (select reason from public.audit_log where action = 'house.surplus_taken'), 'Surplus back', 'audited with its reason'
);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.admin_take_house_surplus('1', 'Not mine', gen_random_uuid()) $$,
  '42501', null, 'a subscriber cannot take the house''s money'
);

-- The exposure caps (7.1) -------------------------------------------------------------------------

select pg_temp.owner();
select public.admin_fund_house_reserve('10000', 'More reserve', gen_random_uuid());
select pg_temp.instrument_cap('100000');
select pg_temp.change('house.total_exposure_cap', '"3500"');
select pg_temp.nobody();
select is(pg_temp.why('select pg_temp.open(7)'), null, 'with room under the caps, a buy is taken');
select is(pg_temp.why('select pg_temp.open(8)'), null, 'and another');
select is(
  pg_temp.why('select pg_temp.open(9)'), 'reduce_only:total_exposure_cap',
  'past the total exposure cap: refused'
);
select pg_temp.owner();
select pg_temp.change('house.total_exposure_cap', '"100000"');
select pg_temp.instrument_cap('2500');
select pg_temp.nobody();
select is(
  pg_temp.why('select pg_temp.open(9)'), 'reduce_only:exposure_cap',
  'past the instrument''s cap: refused'
);

-- An order counts when it fills ------------------------------------------------------------------

select pg_temp.owner();
select pg_temp.instrument_cap('3500');
select pg_temp.nobody();
select pg_temp.place(202, 'limit', '99000');
select pg_temp.backdate(202);
select pg_temp.quiet(pg_temp.both(30, '99500', '99600', '98800', '99400'));
select is((pg_temp.ord(202)).status, 'pending', 'an order that would pass the cap stays pending at its price');
select ok(
  exists (select 1 from public.house_alerts where kind = 'exposure' and symbol = 'BTC/USDT' and level = 'warning' and ended_at is null),
  'near the instrument''s cap, the owner is warned'
);
select pg_temp.owner();
select pg_temp.instrument_cap('100000');
select pg_temp.nobody();
select pg_temp.quiet(pg_temp.both(29, '99500', '99600', '98800', '99400'));
select is((pg_temp.ord(202)).status, 'filled', 'with room again, it fills');

-- Past a cap, the kill switch turns on by itself -------------------------------------------------

select pg_temp.owner();
select pg_temp.instrument_cap('3500');
select pg_temp.nobody();
select pg_temp.quiet(pg_temp.run('[]', '[]'));
select ok((pg_temp.state()).kill_on, 'exposure past the cap turns the 5b kill switch on');
select results_eq(
  $$ select actor is null, detail ->> 'kind' from public.house_actions where action = 'kill_on' order by id desc limit 1 $$,
  $$ values (true, 'exposure') $$, 'recorded as the engine''s doing, with the cause'
);
select ok(
  exists (select 1 from public.notification_outbox where event = 'admin.house_limit' and payload ->> 'level' = 'kill'),
  'and the owner is alerted at once'
);
select is(private.house_closed_reason('BTC/USDT'), 'paused', 'no new positions');

-- A close never fails for the reserve --------------------------------------------------------------

select pg_temp.owner();
select pg_temp.instrument_cap('100000');
select public.admin_set_house_kill(false, 'Exposure back under the cap', gen_random_uuid());
-- Leaves 600 in the reserve: enough for the stress test, not for a large win.
select public.admin_take_house_surplus((pg_temp.bal('house_reserve') - 600)::text, 'Most of the reserve back', gen_random_uuid());
select pg_temp.nobody();
select lives_ok(
  $$ select public.house_close_position(pg_temp.u('a1'),
       (select id from public.house_positions where order_id = (pg_temp.ord(202)).id), '100', pg_temp.at('200000'), gen_random_uuid()) $$,
  'a winning close larger than the reserve is still booked'
);
select ok(pg_temp.bal('house_reserve') < 0, 'the reserve is below zero');
select ok((pg_temp.state()).kill_on, 'so the kill switch turned on by itself');
select is(
  (select detail ->> 'kind' from public.house_actions where action = 'kill_on' order by id desc limit 1), 'reserve',
  'because of the reserve'
);
select pg_temp.owner();
select throws_ok(
  $$ select public.admin_set_house_kill(false, 'Try to resume', gen_random_uuid()) $$,
  'PT409', 'The house reserve is below zero; top it up first', 'it stays on until the owner tops the reserve up'
);
select pg_temp.nobody();

-- Guards and invariants ------------------------------------------------------------------------------

select throws_ok(
  $$ update public.house_alerts set level = 'kill' where id = (select min(id) from public.house_alerts) $$,
  '23001', 'An alert is only ended, once', 'an alert is never rewritten'
);
select throws_ok(
  $$ delete from public.house_alerts $$, '23001', 'Alerts are never deleted', 'nor deleted'
);
select is_empty($$ select private.house_problems() $$, 'in_positions matches open margins and pending orders; every close is booked');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');

select * from finish();
rollback;
