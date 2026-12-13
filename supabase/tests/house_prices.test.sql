begin;

create extension if not exists pgtap with schema extensions;

select plan(39);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000008' || name)::uuid
$$;

-- A price entry stamped p_seconds_ago seconds before now (negative: in the future).
create function pg_temp.p(p_price text, p_seconds_ago numeric default 1) returns jsonb language sql as $$
  select jsonb_build_object('price', p_price,
    'at', (extract(epoch from now() - make_interval(secs => p_seconds_ago::double precision)) * 1000)::bigint)
$$;

create function pg_temp.check(p_prices jsonb) returns public.house_price_checks language sql as $$
  select private.house_check_prices('BTC/USDT', p_prices, 'open')
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'owner@example.test'),
  (pg_temp.u('a1'), 'a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may call what ---------------------------------------------------------------------------

select ok(
  has_function_privilege('service_role', 'public.house_record_prices(text, jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.house_market_symbols()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_record_prices(text, jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_market_symbols()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.house_record_prices(text, jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.house_check_prices(text, jsonb, text)', 'EXECUTE')
    and not has_function_privilege('service_role', 'private.house_check_prices(text, jsonb, text)', 'EXECUTE'),
  'only the server''s engine brings prices: a person never chooses one'
);
select ok(
  not has_table_privilege('authenticated', 'public.house_price_checks', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_markets', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_outages', 'INSERT'),
  'nobody reads or writes the price tables directly'
);
select is(
  (select category || ':' || locked from public.notification_events where event = 'admin.house_outage'),
  'admin:true', 'the outage alert is an admin notice that cannot be muted'
);
select ok(
  exists (select 1 from public.feature_requirements
          where feature = 'house_trading' and setting_key = 'house.outage_alert_minutes')
    and private.setting_value('house.outage_alert_minutes') is null,
  'the outage alert time is the owner''s to set, empty until then'
);

-- Before the values exist ---------------------------------------------------------------------

select throws_ok(
  $$ select pg_temp.check(jsonb_build_object('binance', pg_temp.p('100'))) $$,
  'PT503', 'The price limits are not set yet', 'no price is judged before the owner sets the limits'
);

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('house.price_max_age_seconds', '"5"', now(), 'Test values', gen_random_uuid()),
  ('house.price_tolerance_percent', '"0.5"', now(), 'Test values', gen_random_uuid()),
  ('house.outage_alert_minutes', '"3"', now(), 'Test values', gen_random_uuid());

select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100'), 'okx', pg_temp.p('100')))).problem,
  'no_second_source', 'nothing is agreed before the owner picks a second source'
);

update public.house_config set second_source = 'okx';

-- The verdicts --------------------------------------------------------------------------------

select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100010')))).agreed_price,
  100005.0000000000::numeric, 'two fresh prices that agree give their mean'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100010')))).problem,
  null, 'and no problem'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100500.25')))).agreed_price,
  100250.1250000000::numeric, 'a difference of 0.4988% of the mean is within 0.5%'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100502')))).problem,
  'disagree', 'a difference of 0.5007% of the mean is refused'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000')))).problem,
  'source_missing', 'Binance alone is never used'
);
select is(
  (pg_temp.check(jsonb_build_object('okx', pg_temp.p('100000')))).problem,
  'source_missing', 'the second source alone is never used'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'coinbase', pg_temp.p('100000')))).problem,
  'source_missing', 'a source the owner did not pick does not count'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000', 4.9), 'okx', pg_temp.p('100000', 4.9)))).problem,
  null, 'a price just inside the maximum age is used'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000', 6), 'okx', pg_temp.p('100000')))).problem,
  'stale', 'a price older than the maximum age is refused'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100000', -6)))).problem,
  'stale', 'a time too far in the future is not trusted either'
);
select is(
  (select (c).primary_price || '|' || (c).second_price || '|' || (c).second_source || '|' || (c).max_age_seconds
          || '|' || (c).tolerance_percent
   from (select pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100500')))) x(c)),
  '100000.0000000000|100500.0000000000|okx|5|0.500000',
  'the verdict carries both prices and the limits used, as evidence'
);
select is(
  (pg_temp.check(jsonb_build_object('binance', pg_temp.p('0.0000001'), 'okx', pg_temp.p('0.0000001')))).agreed_price,
  0.0000001000::numeric, 'small prices keep ten decimals'
);
select throws_ok(
  $$ select pg_temp.check(jsonb_build_object('binance', pg_temp.p('1e5'), 'okx', pg_temp.p('100000'))) $$,
  '22023', null, 'a price that is not a plain decimal is refused'
);
select throws_ok(
  $$ select pg_temp.check(jsonb_build_object('binance', jsonb_build_object('price', '100'), 'okx', pg_temp.p('100'))) $$,
  '22023', 'Each source needs a time in milliseconds', 'a price without its time is refused'
);
select throws_ok(
  $$ select private.house_check_prices('XAU/USD', '{}', 'open') $$,
  '22023', 'Unknown instrument: XAU/USD', 'only instruments with a price source'
);

-- Evidence ------------------------------------------------------------------------------------

create temporary table saved (id bigint);
insert into saved select private.house_save_check(
  pg_temp.check(jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100010'))));
select is(
  (select purpose || '|' || agreed_price || '|' || second_source from public.house_price_checks where id = (select id from saved)),
  'open|100005.0000000000|okx', 'a check an execution used is stored as evidence'
);
select throws_ok(
  $$ update public.house_price_checks set agreed_price = 1 $$,
  '42501', 'house_price_checks is append-only', 'evidence is never changed'
);
select throws_ok(
  $$ delete from public.house_price_checks $$,
  '42501', 'house_price_checks is append-only', 'evidence is never deleted'
);
select throws_ok(
  $$ insert into public.house_price_checks (symbol, purpose, checked_at) values ('BTC/USDT', 'open', now()) $$,
  '23514', null, 'a check either agreed or names its problem'
);

-- The minute engine ---------------------------------------------------------------------------

select is_empty($$ select * from public.house_market_symbols() $$, 'the engine watches nothing while no instrument is open');
update public.house_instruments
set enabled = true, max_leverage = 10, spread_percent = 0.1, min_margin = 10, max_margin = 1000, exposure_cap = 50000
where symbol = 'BTC/USDT';
select results_eq(
  $$ select symbol, second_source from public.house_market_symbols() $$,
  $$ values ('BTC/USDT', 'okx') $$,
  'it watches open instruments with the second source to read'
);

select is(
  public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100010'))),
  'ok', 'agreeing prices are recorded'
);
select is(
  (select agreed_price || '|' || coalesce(problem, '-') from public.house_markets where symbol = 'BTC/USDT'),
  '100005.0000000000|-', 'the latest agreed price is kept'
);
select is_empty($$ select * from public.house_outages $$, 'no outage while the sources agree');

select is(
  public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000'))),
  'source_missing', 'a missing source is reported'
);
select is(
  (select agreed_price || '|' || problem from public.house_markets where symbol = 'BTC/USDT'),
  '100005.0000000000|source_missing', 'the last agreed price stays, with the problem beside it'
);
select is(
  (select count(*)::integer from public.house_outages where symbol = 'BTC/USDT' and ended_at is null), 1,
  'the outage is logged'
);
select public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('101000')));
select is(
  (select count(*)::integer from public.house_outages), 1, 'an outage that goes on is one outage'
);
select is_empty(
  $$ select * from public.notification_outbox where event = 'admin.house_outage' $$,
  'no alert before the outage lasts the set time'
);

-- The outage has lasted longer than the alert time.
alter table public.house_outages disable trigger guard;
update public.house_outages set started_at = now() - interval '4 minutes';
alter table public.house_outages enable trigger guard;
select public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000')));
select public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000')));
select results_eq(
  $$ select user_id, payload ->> 'instrument', payload ->> 'problem' from public.notification_outbox
     where event = 'admin.house_outage' $$,
  $$ values (pg_temp.u('f0'), 'BTC/USDT', 'source_missing') $$,
  'the owner is alerted once, with the instrument and the problem'
);

select is(
  public.house_record_prices('BTC/USDT', jsonb_build_object('binance', pg_temp.p('100000'), 'okx', pg_temp.p('100000'))),
  'ok', 'the sources agree again'
);
select is(
  (select (ended_at is not null)::text || ':' || (alerted_at is not null)::text from public.house_outages),
  'true:true', 'the outage is closed and keeps its alert'
);
select throws_ok(
  $$ update public.house_outages set ended_at = now() + interval '1 hour' $$,
  '23001', 'An outage only ends, and is only alerted, once', 'an ended outage stays as it was'
);

select * from finish();
rollback;
