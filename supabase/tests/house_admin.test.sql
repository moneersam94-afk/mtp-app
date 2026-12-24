begin;

create extension if not exists pgtap with schema extensions;

select plan(50);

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

create function pg_temp.close(p_n integer, p_price text) returns bigint language sql as $$
  select public.house_close_position(pg_temp.u('a1'), (pg_temp.pos(p_n)).id, '100', pg_temp.at(p_price), gen_random_uuid())
$$;
create function pg_temp.close_of(p_n integer) returns public.house_position_closes language sql as $$
  select c.* from public.house_position_closes c where c.position_id = (pg_temp.pos(p_n)).id
$$;
create function pg_temp.correct(p_n integer, p_entry text, p_exit text, p_request uuid default gen_random_uuid(),
  p_evidence text default 'Binance and OKX both printed a spike no other exchange saw.')
returns bigint language sql as $$
  select public.admin_correct_house_close((pg_temp.close_of(p_n)).id, p_entry, p_exit, 'Wrong price', p_evidence, p_request)
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'owner@example.test'),
  (pg_temp.u('a1'), 'a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may call what ------------------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.admin_house_overview()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_house_setup()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_list_house_positions(boolean, integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_get_house_position(bigint)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_list_house_actions(integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_set_house_reduce_only(boolean, text, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_correct_house_close(bigint, text, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_house_overview()', 'EXECUTE'),
  'the panel''s functions are open to signed-in people, and check house.manage inside'
);
select ok(
  not has_table_privilege('authenticated', 'public.house_corrections', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_corrections', 'INSERT')
    and not has_table_privilege('authenticated', 'public.house_daily_checks', 'SELECT'),
  'nobody reads or writes corrections and checks directly'
);
select is(
  (select string_agg(event || ':' || category || ':' || locked, ',' order by event) from public.notification_events
   where event in ('house.correction', 'admin.house_check')),
  'admin.house_check:admin:true,house.correction:trades:true', 'a correction and a failed check cannot be muted'
);

-- The owner's values, the risk text, an eligible person -------------------------------------

insert into public.academy_paths (title_ar, title_en, position) values ('مسار', 'Path', 1);
insert into public.academy_courses (path_id, title_ar, title_en, position)
values ((select max(id) from public.academy_paths), 'دورة', 'Course', 1);
insert into public.academy_quizzes (course_id, question_count, published_at)
values ((select max(id) from public.academy_courses), 1, now());

select pg_temp.owner();
select public.admin_set_house_config('okx', (select max(id) from public.academy_quizzes), 'Source and test', gen_random_uuid());
select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '1000000', 'Open BTC', gen_random_uuid());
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

-- What the admin reads ------------------------------------------------------------------------

select pg_temp.open(1);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select public.admin_house_overview() $$, '42501', null, 'a subscriber cannot read the house');
select throws_ok($$ select public.admin_get_house_position(1) $$, '42501', null, 'nor a position''s record');
select pg_temp.owner();
select results_eq(
  $$ select (o ->> 'master_on')::boolean, (o ->> 'reserve')::numeric, (o ->> 'open_positions')::integer,
            jsonb_array_length(o -> 'book'), o -> 'book' -> 0 ->> 'symbol'
     from public.admin_house_overview() o $$,
  $$ values (true, 10000.000000::numeric, 1, 1, 'BTC/USDT') $$,
  'the owner sees the switches, the reserve and the book'
);
select is(
  (select (o ->> 'stress_loss')::numeric > 0 from public.admin_house_overview() o), true,
  'and the stress loss the reserve must cover'
);
select is(
  (select jsonb_array_length(s -> 'instruments') from public.admin_house_setup() s),
  (select count(*)::integer from public.house_instruments), 'the instruments for the forms'
);
select is(
  (select count(*)::integer from public.admin_list_house_positions(true, 10)), 1, 'the open positions'
);

-- Reduce-only by hand -------------------------------------------------------------------------------

select public.admin_set_house_reduce_only(true, null, 'Owner slows things down', pg_temp.r(401));
select is(private.house_closed_reason('BTC/USDT'), 'reduce_only', 'the owner turns everything reduce-only');
select lives_ok(
  $$ select public.admin_set_house_reduce_only(true, null, 'Owner slows things down', pg_temp.r(401)) $$,
  'the same request does it once'
);
select is(
  (select count(*)::integer from public.house_actions where request_id = pg_temp.r(401)), 1, 'recorded once'
);
select public.admin_set_house_reduce_only(false, null, 'Back to normal', gen_random_uuid());
select public.admin_set_house_reduce_only(true, 'BTC/USDT', 'Only BTC', gen_random_uuid());
select results_eq(
  $$ select reduce_only, reduce_only_symbols from public.house_state $$, $$ values (false, '{BTC/USDT}'::text[]) $$,
  'or one instrument'
);
select is(private.house_closed_reason('BTC/USDT'), 'reduce_only', 'which then takes only what lowers its exposure');
select public.admin_set_house_reduce_only(false, 'BTC/USDT', 'BTC back', gen_random_uuid());
select is(private.house_closed_reason('BTC/USDT'), null, 'and turns it off again');
select throws_ok(
  $$ select public.admin_set_house_reduce_only(true, 'DOGE/USDT', 'Unknown', gen_random_uuid()) $$,
  '22023', 'Unknown instrument', 'only a known instrument'
);

-- Corrections (9.1) ------------------------------------------------------------------------------

select pg_temp.nobody();
select pg_temp.close(1, '101000');
create temporary table before_correction as
  select pg_temp.bal('available', pg_temp.u('a1')) as available, pg_temp.bal('house_reserve') as reserve,
         (pg_temp.close_of(1)).pnl as pnl;
select pg_temp.owner();
select isnt(pg_temp.correct(1, null, '100500', pg_temp.r(501)), null, 'the owner corrects a close at a price both sources got wrong');
create temporary table first_fix as select * from public.house_corrections where request_id = pg_temp.r(501);
select results_eq(
  $$ select new_exit, new_pnl from first_fix $$,
  $$ values (100449.7500000000::numeric,
             (floor((100449.75 - 100050) * trunc(1000 / 100050.0, 12) * 1000000) / 1000000)::numeric(20, 6)) $$,
  'the true price less half the spread, and the result worked out again, rounded down'
);
select ok((select difference < 0 and moved = -difference and house_bears = 0 from first_fix),
  'the user was paid too much: the whole difference comes back');
select is(
  pg_temp.bal('available', pg_temp.u('a1')), (select available from before_correction) + (select difference from first_fix),
  'from the user''s available balance'
);
select is(
  pg_temp.bal('house_reserve'), (select reserve from before_correction) - (select difference from first_fix),
  'to the house reserve'
);
select results_eq(
  $$ select t.type, t.corrects_id from public.ledger_transactions t where t.id = (select transaction_id from first_fix) $$,
  $$ values ('correction', (pg_temp.close_of(1)).transaction_id) $$,
  'as a correction that points to the close''s own transaction'
);
select pg_temp.as_user(pg_temp.u('a1'));
select is(public.get_my_house_desk()#>>'{positions,0,closes,0,correction,evidence}',
  (select evidence from first_fix),'the subscriber sees evidence for a booked correction');
select is(public.get_my_house_desk()#>>'{positions,0,closes,0,pnl}',
  (select pnl::text from before_correction),'history retains the original settlement');
select pg_temp.owner();
select is((pg_temp.close_of(1)).pnl, (select pnl from before_correction), 'the close itself is never edited');
select is(pg_temp.correct(1, null, '100500', pg_temp.r(501)), (select id from first_fix), 'the same request corrects once');
select throws_ok(
  $$ select pg_temp.correct(1, null, '100400') $$, 'PT409', 'This close was already corrected', 'a close is corrected once'
);
select is(
  (select payload ->> 'difference' from public.notification_outbox where event = 'house.correction'),
  (select difference::text from first_fix), 'the person is told, with the amount'
);
select is(
  (select reason from public.audit_log where action = 'house.close_corrected'), 'Wrong price', 'and it is audited'
);

-- The same rule the other way: a loss that was too large comes back.
select pg_temp.nobody();
select pg_temp.open(2);
select pg_temp.close(2, '99000');
select pg_temp.owner();
create temporary table before_second as select pg_temp.bal('available', pg_temp.u('a1')) as available;
select pg_temp.correct(2, '99000', null, pg_temp.r(502));
select ok(
  (select difference > 0 and moved = difference from public.house_corrections where request_id = pg_temp.r(502)),
  'corrections are symmetric: a user who lost too much is paid back'
);
select is(
  pg_temp.bal('available', pg_temp.u('a1')) - (select available from before_second),
  (select difference from public.house_corrections where request_id = pg_temp.r(502)),
  'from the reserve to the user''s available balance'
);

-- Against a user whose balance is short, the house bears the rest.
select pg_temp.nobody();
select pg_temp.open(3);
select pg_temp.close(3, '110000');
select private.post_transaction('withdrawal_hold', 'test:drain', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')),
    'amount', (pg_temp.bal('available', pg_temp.u('a1')) - 5)::text),
  jsonb_build_object('account', private.ledger_account('pending_withdrawal', pg_temp.u('a1')),
    'amount', (5 - pg_temp.bal('available', pg_temp.u('a1')))::text)));
select pg_temp.owner();
select pg_temp.correct(3, null, '100000', pg_temp.r(503));
select results_eq(
  $$ select moved, house_bears = -difference - 5 from public.house_corrections where request_id = pg_temp.r(503) $$,
  $$ values (5.000000::numeric, true) $$,
  'only what the user has is taken; the house bears the rest'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), 0.000000::numeric, 'the balance never goes below zero');

-- The limits of a correction.
select pg_temp.nobody();
select pg_temp.fund(pg_temp.u('a1'), '5001');
select pg_temp.open(4);
select pg_temp.close(4, '100000');
select pg_temp.owner();
select throws_ok(
  $$ select pg_temp.correct(4, null, '100000') $$,
  'PT409', 'These prices give the same result: nothing to correct', 'the same price is not a correction'
);
select throws_ok(
  $$ select pg_temp.correct(4, null, null) $$,
  '22023', 'A true price at opening or at closing is required', 'a correction needs a true price'
);
select throws_ok(
  $$ select pg_temp.correct(4, null, '99000', gen_random_uuid(), 'short') $$,
  '22023', 'The evidence needs 10 to 4000 characters', 'and its evidence'
);
alter table public.house_position_closes disable trigger append_only;
update public.house_position_closes set created_at = now() - interval '8 days' where id = (pg_temp.close_of(4)).id;
alter table public.house_position_closes enable trigger append_only;
select throws_ok(
  $$ select pg_temp.correct(4, null, '99000') $$,
  'PT409', 'The time for correcting this close has passed', 'after the correction window, nothing is corrected'
);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select pg_temp.correct(4, null, '99000') $$, '42501', null, 'a subscriber cannot correct');
select pg_temp.owner();
select results_eq(
  $$ select r -> 'closes' -> 0 -> 'correction' ->> 'request_id', r -> 'closes' -> 0 -> 'check' ->> 'purpose'
     from public.admin_get_house_position((pg_temp.pos(1)).id) r $$,
  $$ values (pg_temp.r(501)::text, 'close') $$,
  'a position''s record shows each close with its two prices and its correction'
);
select throws_ok(
  $$ update public.house_corrections set reason = 'Edited' $$, '42501', 'house_corrections is append-only',
  'a correction is never edited'
);

-- The daily check (8.4) -------------------------------------------------------------------------

select pg_temp.nobody();
select private.post_transaction('capital_injection', 'test:capital', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '20000'),
  jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '-20000')));
select pg_temp.open(5);
select is((private.house_daily_check()).problems, '{}'::text[], 'with the reserve backed, the day''s check is clean');
select is(
  (select count(*)::integer from public.house_daily_checks), 1, 'one row per day'
);
select lives_ok($$ select private.house_daily_check() $$, 'a second run the same day changes nothing');

alter table public.house_daily_checks disable trigger append_only;
delete from public.house_daily_checks;
alter table public.house_daily_checks enable trigger append_only;
select private.post_transaction('capital_injection', 'test:capital-out', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '-30000'),
  jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '30000')));
insert into public.house_markets (symbol, agreed_price, agreed_at, checked_at) values ('BTC/USDT', 2000000, now(), now())
on conflict (symbol) do update set agreed_price = excluded.agreed_price;
select is(
  (private.house_daily_check()).problems, '{unrealised,segregation}'::text[],
  'users'' unrealised profit above the reserve, and the vault short of the users'' money, are both found'
);
select is(
  (select string_agg(payload ->> 'problem', ',' order by payload ->> 'problem') from public.notification_outbox
   where event = 'admin.house_check' and user_id = pg_temp.u('f0')),
  'segregation,unrealised', 'and the owner is alerted about each'
);

-- A closed account ------------------------------------------------------------------------------

-- Owner's decision of 2026-12-24: a correction in the person's favour still reaches it.
select pg_temp.nobody();
select pg_temp.close(5, '100000');
-- What was put on hold above comes back, so nothing is left anywhere.
select private.post_transaction('withdrawal_hold', 'test:drain-back', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('pending_withdrawal', pg_temp.u('a1')),
    'amount', pg_temp.bal('pending_withdrawal', pg_temp.u('a1'))::text),
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')),
    'amount', (-pg_temp.bal('pending_withdrawal', pg_temp.u('a1')))::text)));
select pg_temp.owner();
select public.admin_adjust_balance(pg_temp.u('a1'), 'debit', pg_temp.bal('available', pg_temp.u('a1'))::text,
  'owner_capital', 'Paid out', gen_random_uuid());
insert into public.support_tickets (user_id, request_id, category, subject)
values (pg_temp.u('a1'), gen_random_uuid(), 'account', 'Please close my account');
select lives_ok($$ select public.admin_close_account(pg_temp.u('a1'),
  (select max(id) from public.support_tickets where user_id = pg_temp.u('a1')), 'Asked in their ticket', gen_random_uuid()) $$,
  'a1 takes everything out and closes the account');
select isnt(pg_temp.correct(5, null, '100500'), null, 'its last close is corrected upwards');
select ok(pg_temp.bal('available', pg_temp.u('a1')) > 0 and pg_temp.bal('available', pg_temp.u('a1'))
    = (select c.difference from public.house_corrections c where c.close_id = (pg_temp.close_of(5)).id),
  'and the closed account gets the difference');

-- Invariants ------------------------------------------------------------------------------------

select is_empty($$ select private.house_problems() $$, 'in_positions matches open margins; every close is booked');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');

select * from finish();
rollback;
