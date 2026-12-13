begin;

create extension if not exists pgtap with schema extensions;

select plan(107);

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
create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10) $$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;
create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.bal(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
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

-- Opens a position with the usual values; only what a test changes is given.
create function pg_temp.open(
  p_user uuid, p_side text default 'buy', p_margin text default '100', p_leverage integer default 10,
  p_price text default '100000', p_symbol text default 'BTC/USDT', p_stop_loss text default null,
  p_take_profit text default null, p_shown text default null, p_deviation text default null,
  p_request uuid default gen_random_uuid(), p_prices jsonb default null
) returns bigint language sql as $$
  select public.house_open_position(p_user, p_symbol, p_side, p_margin, p_leverage, p_stop_loss,
    p_take_profit, p_shown, p_deviation, coalesce(p_prices, pg_temp.at(p_price)), p_request)
$$;

-- Changes one value again within this test: earlier versions move back an hour first, as in
-- demo_orders.test.sql, since a value cannot take effect twice at the same moment.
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
  (pg_temp.u('b1'), 'b1@example.test'),
  (pg_temp.u('c1'), 'c1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Who may call what ------------------------------------------------------------------------

select ok(
  has_function_privilege('service_role', 'public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.house_close_position(uuid, bigint, text, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.house_close_position(uuid, bigint, text, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid)', 'EXECUTE'),
  'only the server opens and closes, with the prices it read: a person never brings a price'
);
select ok(
  has_function_privilege('authenticated', 'public.get_house_disclosure()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.accept_house_disclosure(integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_house_eligibility()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_my_house_position_levels(bigint, text, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_house_disclosure()', 'EXECUTE'),
  'a signed-in person reads the texts, accepts them, sees what is missing and moves their levels'
);
select ok(
  not has_table_privilege('authenticated', 'public.house_positions', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_positions', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.house_position_closes', 'INSERT')
    and not has_table_privilege('authenticated', 'public.house_acknowledgements', 'INSERT')
    and not has_table_privilege('authenticated', 'public.house_disclosures', 'INSERT'),
  'nobody writes positions, closes or texts directly'
);
select is(
  (select string_agg(key || ':' || category, ',' order by key) from public.ledger_transaction_types
   where key in ('position_open', 'position_close')),
  'position_close:position_result,position_open:position', 'opening locks margin; a close books a result'
);

-- The owner's values -------------------------------------------------------------------------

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

select results_eq(
  $$ select private.house_missing() $$, $$ values ('disclosure') $$,
  'with every value set, a published risk text is still missing'
);
select throws_ok(
  $$ select public.admin_set_house_master(true, 'Switch on', gen_random_uuid()) $$,
  'PT503', 'Real money cannot be switched on yet', 'real money stays off without a risk text'
);

-- The risk texts ---------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.admin_publish_house_disclosure(repeat('نص ', 10), repeat('Text ', 10), 'First text', gen_random_uuid()) $$,
  '42501', null, 'a subscriber cannot publish a risk text'
);
select is_empty($$ select * from public.get_house_disclosure() $$, 'nothing to accept before the first text');
select throws_ok(
  $$ select public.accept_house_disclosure(1) $$,
  'PT409', 'Only the latest text can be accepted', 'no text, nothing to accept'
);

select pg_temp.owner();
select throws_ok(
  $$ select public.admin_publish_house_disclosure('short', repeat('Text ', 10), 'Too short', gen_random_uuid()) $$,
  '22023', 'Each text needs 20 to 20000 characters, in Arabic and in English', 'a text too short is refused'
);
select throws_ok(
  $$ select public.admin_publish_house_disclosure(repeat('نص ', 10), null, 'No English', gen_random_uuid()) $$,
  '22023', 'Each text needs 20 to 20000 characters, in Arabic and in English', 'both languages are required'
);
select is(
  public.admin_publish_house_disclosure(repeat('نص المخاطر ', 5), repeat('Risk text ', 5), 'First risk text',
    '00000000-0000-4000-8000-0000000009d1'),
  1, 'the owner publishes the first version'
);
select is(
  public.admin_publish_house_disclosure(repeat('نص المخاطر ', 5), repeat('Risk text ', 5), 'First risk text',
    '00000000-0000-4000-8000-0000000009d1'),
  1, 'the same request publishes once'
);
select is(
  (select count(*)::integer from public.house_actions where action = 'disclosure_published'), 1,
  'the publication is recorded once'
);
select is(
  (select reason from public.audit_log where action = 'house.disclosure_published'), 'First risk text',
  'and audited with its reason'
);
select is_empty($$ select private.house_missing() $$, 'now nothing is missing');
select lives_ok(
  $$ select public.admin_set_house_master(true, 'Owner switches real money on', gen_random_uuid()) $$,
  'the owner switches real money on'
);
-- The reserve covers the solvency test before any opening (step 5b-5).
select public.admin_fund_house_reserve('10000', 'Starting reserve', gen_random_uuid());

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select version, accepted_at is null from public.get_house_disclosure() $$,
  $$ values (1, true) $$, 'a person sees the latest text, not yet accepted'
);
select throws_ok(
  $$ select public.accept_house_disclosure(2) $$,
  'PT409', 'Only the latest text can be accepted', 'a version that does not exist cannot be accepted'
);

-- Who may trade ----------------------------------------------------------------------------

select results_eq(
  $$ select * from public.get_my_house_eligibility() $$,
  $$ values ('kyc'), ('quiz'), ('acknowledgement'), ('country'), ('age') $$,
  'a new account misses every condition'
);
select pg_temp.nobody();
insert into public.kyc_status (user_id, status) values
  (pg_temp.u('a1'), 'approved'), (pg_temp.u('b1'), 'approved'), (pg_temp.u('c1'), 'approved');
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
values
  (pg_temp.u('a1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Adult Here', '1990-01-01', 'XX', '1111',
    sha256('a1'), 'approved', now(), pg_temp.u('f0')),
  (pg_temp.u('b1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Too Young', (now() at time zone 'UTC')::date - interval '18 years' + interval '1 day', 'XX', '2222',
    sha256('b1'), 'approved', now(), pg_temp.u('f0')),
  (pg_temp.u('c1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Other Country', '1990-01-01', 'YY', '3333',
    sha256('c1'), 'approved', now(), pg_temp.u('f0'));
insert into public.academy_quiz_attempts (user_id, quiz_id, questions, question_ids, pass_percent, answers,
  correct_count, passed, submitted_at)
select u, (select max(id) from public.academy_quizzes), '[]', '{}', 50, '[]', 1, true, now()
from unnest(array[pg_temp.u('a1'), pg_temp.u('b1'), pg_temp.u('c1')]) u;

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select * from public.get_my_house_eligibility() $$, $$ values ('acknowledgement') $$,
  'with an approved identity and the test passed, only the acceptance is left'
);
select isnt(public.accept_house_disclosure(1), null, 'the person accepts the text');
select is(
  public.accept_house_disclosure(1),
  (select accepted_at from public.house_acknowledgements where user_id = pg_temp.u('a1')),
  'accepting again keeps the first time'
);
select is_empty($$ select * from public.get_my_house_eligibility() $$, 'now the person may trade');

select pg_temp.as_user(pg_temp.u('b1'));
select public.accept_house_disclosure(1);
select results_eq(
  $$ select * from public.get_my_house_eligibility() $$, $$ values ('age') $$,
  'a person one day short of the minimum age may not'
);
select pg_temp.as_user(pg_temp.u('c1'));
select public.accept_house_disclosure(1);
select results_eq(
  $$ select * from public.get_my_house_eligibility() $$, $$ values ('country') $$,
  'a person from a country not on the list may not'
);
select pg_temp.nobody();
insert into public.user_suspensions (user_id, request_id, reason, created_by)
values (pg_temp.u('c1'), gen_random_uuid(), 'Test suspension', pg_temp.u('f0'));
select results_eq(
  $$ select private.house_ineligible(pg_temp.u('c1')) $$, $$ values ('country'), ('suspended') $$,
  'a suspended account may not either'
);

-- Opening: refusals ---------------------------------------------------------------------

select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '1000');

select throws_ok(
  $$ select pg_temp.open(pg_temp.u('b1')) $$,
  'PT409', 'This account cannot open positions yet', 'an ineligible account opens nothing'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_symbol => 'ETH/USDT') $$,
  'PT409', 'This instrument is not open for trading', 'only open instruments'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_leverage => 11) $$,
  '22023', 'The leverage is from 1 to 10', 'no more than the instrument''s leverage'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_margin => '9.999999') $$,
  '22023', 'The margin is at least 10.000000', 'the margin is at least the instrument''s minimum'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_margin => '1000.000001') $$,
  '22023', 'The margin is at most 1000.000000', 'and at most its maximum'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_margin => '10.0000001') $$,
  '22023', null, 'a margin with more than 6 decimals is refused'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_side => 'long') $$,
  '22023', 'The side is buy or sell', 'the side is buy or sell'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_stop_loss => '100001') $$,
  '22023', 'The stop-loss and take-profit must be on their side of the price', 'a buy''s stop-loss is below the price'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_side => 'sell', p_take_profit => '100001') $$,
  '22023', 'The stop-loss and take-profit must be on their side of the price', 'a sell''s target is below the price'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_prices => pg_temp.binance_only('100000')) $$,
  'PT409', 'No agreed price right now; try again in a moment', 'one source alone opens nothing'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_prices => jsonb_set(pg_temp.at('100000'), '{okx,price}', '"101000"')) $$,
  'PT409', 'No agreed price right now; try again in a moment', 'nor two sources that disagree'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_shown => '99900', p_deviation => '0.1') $$,
  'PT409', 'The price moved more than you accept', 'a fill further from the shown price than accepted is refused'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_shown => '100250', p_deviation => '0.1') $$,
  'PT409', 'The price moved more than you accept', 'in either direction: the limit is the person''s own'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_deviation => '0.1') $$,
  '22023', 'The shown price is needed to check the deviation', 'a deviation needs the shown price'
);
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_shown => '100050', p_deviation => '101') $$,
  '22023', 'The deviation is at most 100%', 'a deviation is a percent'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), 1000.000000::numeric, 'no refusal moved money');
select is_empty($$ select * from public.house_price_checks $$, 'and no refused price was kept as evidence');

-- Opening ----------------------------------------------------------------------------------

select lives_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_shown => '100049', p_deviation => '0.01',
       p_stop_loss => '90000', p_take_profit => '110000', p_request => '00000000-0000-4000-8000-0000000009a1') $$,
  'an eligible person opens a buy within the deviation they accept'
);
create temporary table first_position as
  select * from public.house_positions where request_id = '00000000-0000-4000-8000-0000000009a1';
select is(
  (select entry_price from first_position), 100050.0000000000::numeric,
  'a buy pays the agreed price plus half the spread'
);
select is(
  (select size from first_position), trunc(1000 / 100050.0, 12),
  'size = margin x leverage / price'
);
select is(
  (select stop_out_price from first_position),
  round(100050 - 100 * 0.8 / trunc(1000 / 100050.0, 12), 10),
  'the stop-out price is fixed where 20% of the margin is left'
);
select is(
  (select shown_price || '|' || max_deviation_percent from first_position),
  '100049.0000000000|0.010000', 'what the screen showed and the deviation accepted are kept'
);
select is(
  (select purpose || '|' || agreed_price || '|' || second_source from public.house_price_checks
   where id = (select open_check_id from first_position)),
  'open|100000.0000000000|okx', 'both sources'' prices are kept as evidence'
);
select is(
  pg_temp.bal('available', pg_temp.u('a1')) || '|' || pg_temp.bal('in_positions', pg_temp.u('a1')),
  '900.000000|100.000000', 'the margin moves from available to in_positions'
);
select is(
  pg_temp.open(pg_temp.u('a1'), p_request => '00000000-0000-4000-8000-0000000009a1'),
  (select id from first_position), 'the same request returns the same position'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), 900.000000::numeric, 'and moves no money again');
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('b1'), p_request => '00000000-0000-4000-8000-0000000009a1') $$,
  '22023', 'This request id was already used', 'another person cannot reuse the request'
);

select lives_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_side => 'sell', p_margin => '150', p_request => '00000000-0000-4000-8000-0000000009a2') $$,
  'a sell can sit beside a buy on the same instrument'
);
select is(
  (select entry_price from public.house_positions where request_id = '00000000-0000-4000-8000-0000000009a2'),
  99950.0000000000::numeric, 'a sell gets the agreed price minus half the spread'
);

-- The account's limits.
select pg_temp.owner();
select pg_temp.change('house.max_user_margin', '"300"');
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_margin => '50.000001') $$,
  'PT409', 'This would hold more margin than one account may', 'no more open margin than one account may hold'
);
select lives_ok($$ select pg_temp.open(pg_temp.u('a1'), p_margin => '50') $$, 'up to the limit exactly');
select pg_temp.change('house.max_user_margin', '"5000"');
select pg_temp.change('house.max_open_items', '"3"');
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1')) $$,
  'PT409', 'Too many open positions', 'no more positions than the count limit'
);
select pg_temp.change('house.max_open_items', '"10"');
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1'), p_margin => '700.000001') $$,
  'PT409', 'Not enough available balance', 'no more than the available balance'
);

-- The switches stop new positions.
select public.admin_set_house_kill(true, 'Test the kill switch', gen_random_uuid());
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1')) $$,
  'PT503', 'Personal trading is not taking new positions now', 'the kill switch stops new positions'
);
select public.admin_set_house_kill(false, 'Back on', gen_random_uuid());
select pg_temp.change('risk.kill_switch', 'true');
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1')) $$,
  'PT503', 'Personal trading is not taking new positions now', 'so does the global kill switch'
);
select pg_temp.change('risk.kill_switch', 'false');
create temporary table window_id as
  select public.admin_add_house_maintenance(now() - interval '1 minute', now() + interval '1 hour', 'Upgrade', gen_random_uuid()) as id;
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1')) $$,
  'PT503', 'Personal trading is not taking new positions now', 'and a maintenance window'
);
select public.admin_cancel_house_maintenance((select id from window_id), 'Done early', gen_random_uuid());
select pg_temp.nobody();
select set_config('app.audit_reason', 'Test reduce-only', true);
update public.house_state set reduce_only_symbols = '{BTC/USDT}';
select throws_ok(
  $$ select pg_temp.open(pg_temp.u('a1')) $$,
  'PT409', 'Only positions that lower the house''s exposure are taken now', 'reduce-only stops new positions on the instrument'
);

-- Closing ----------------------------------------------------------------------------------

-- Every switch stops new positions; none stops a close.
select pg_temp.owner();
select public.admin_set_house_kill(true, 'Kill before closing', gen_random_uuid());
select public.admin_set_house_master(false, 'Real money off', gen_random_uuid());
select pg_temp.nobody();

select throws_ok(
  $$ select public.house_close_position(pg_temp.u('a1'), (select id from first_position), '50', pg_temp.binance_only('101000'), gen_random_uuid()) $$,
  'PT409', 'No agreed price right now; try again in a moment', 'a close needs an agreed price'
);
select throws_ok(
  $$ select public.house_close_position(pg_temp.u('b1'), (select id from first_position), '50', pg_temp.at('101000'), gen_random_uuid()) $$,
  'PT409', 'No open position with this id', 'only the owner of a position closes it'
);
select throws_ok(
  $$ select public.house_close_position(pg_temp.u('a1'), (select id from first_position), '100.01', pg_temp.at('101000'), gen_random_uuid()) $$,
  '22023', 'The percent is at most 100', 'at most the whole position'
);

create temporary table before_close as
  select pg_temp.bal('available', pg_temp.u('a1')) as available, pg_temp.bal('house_reserve') as reserve;
select lives_ok(
  $$ select public.house_close_position(pg_temp.u('a1'), (select id from first_position), '50', pg_temp.at('101000'),
       '00000000-0000-4000-8000-0000000009c1') $$,
  'half the buy closes in profit, with real money off and the kill switch on'
);
create temporary table half_close as
  select * from public.house_position_closes where request_id = '00000000-0000-4000-8000-0000000009c1';
select is((select price from half_close), 100949.5000000000::numeric, 'the close gets the agreed price minus half the spread');
select is((select margin from half_close), 50.000000::numeric, 'half the margin closes');
select is(
  (select pnl from half_close),
  floor((100949.5 - 100050) * trunc(trunc(1000 / 100050.0, 12) / 2, 12) * 1000000) / 1000000,
  'the profit is rounded down at the sixth decimal'
);
select is(
  pg_temp.bal('available', pg_temp.u('a1')),
  (select available from before_close) + 50 + (select pnl from half_close),
  'the margin and the profit reach available'
);
select is(
  pg_temp.bal('house_reserve'), (select reserve from before_close) - (select pnl from half_close),
  'the profit is paid from the house reserve only'
);
select is(
  (select margin || '|' || status from public.house_positions where id = (select id from first_position)),
  '50.000000|open', 'half the position stays open'
);
select is(
  (select purpose from public.house_price_checks where id = (select price_check_id from half_close)), 'close',
  'the close''s prices are kept as evidence'
);
select is(
  public.house_close_position(pg_temp.u('a1'), (select id from first_position), '50', pg_temp.at('101000'),
    '00000000-0000-4000-8000-0000000009c1'),
  (select id from half_close), 'the same close request closes once'
);
select is(
  (select count(*)::integer from public.house_position_closes where position_id = (select id from first_position)), 1,
  'with one close'
);

-- The sell loses more than its margin after a jump: the loss stops at the margin.
create temporary table sell_before as select pg_temp.bal('available', pg_temp.u('a1')) as available,
  pg_temp.bal('house_reserve') as reserve;
select lives_ok(
  $$ select public.house_close_position(pg_temp.u('a1'),
       (select id from public.house_positions where request_id = '00000000-0000-4000-8000-0000000009a2'),
       '100', pg_temp.at('120000'), gen_random_uuid()) $$,
  'the sell closes after the price jumped 20%'
);
select is(
  (select pnl || '|' || reason from public.house_position_closes c join public.house_positions q on q.id = c.position_id
   where q.request_id = '00000000-0000-4000-8000-0000000009a2'),
  '-150.000000|manual', 'the loss is the whole margin, never more'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), (select available from sell_before),
  'nothing is taken from available');
select is(pg_temp.bal('house_reserve'), (select reserve from sell_before) + 150,
  'the margin goes to the house reserve');
select is(
  (select status || '|' || close_reason from public.house_positions where request_id = '00000000-0000-4000-8000-0000000009a2'),
  'closed|manual', 'the position is closed'
);
select throws_ok(
  $$ select public.house_close_position(pg_temp.u('a1'),
       (select id from public.house_positions where request_id = '00000000-0000-4000-8000-0000000009a2'),
       '100', pg_temp.at('100000'), gen_random_uuid()) $$,
  'PT409', 'No open position with this id', 'a closed position cannot close again'
);

-- A loss inside the margin.
select lives_ok(
  $$ select public.house_close_position(pg_temp.u('a1'), (select id from first_position), '100', pg_temp.at('99000'), gen_random_uuid()) $$,
  'the rest of the buy closes at a loss'
);
select ok(
  (select pnl < 0 and pnl > -margin from public.house_position_closes
   where position_id = (select id from first_position) order by id desc limit 1),
  'a loss smaller than the margin'
);

-- Rounding (D2): a profit rounds to less, a loss to more.
select is(private.house_pnl('buy', 1, 1.0000009, 1, 10), 0.000000::numeric, 'a profit under a millionth is nothing');
select is(private.house_pnl('buy', 1, 0.9999991, 1, 10), -0.000001::numeric, 'a loss under a millionth is a millionth');
select is(private.house_pnl('sell', 1, 3, 10, 10), -10::numeric, 'a loss never goes past the margin');

-- Moving the levels -----------------------------------------------------------------------

create temporary table third as
  select id from public.house_positions where user_id = pg_temp.u('a1') and status = 'open' order by id limit 1;
select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok(
  $$ select public.set_my_house_position_levels((select id from third), '90000', '') $$,
  'PT409', 'No open position with this id', 'only the owner moves a position''s levels'
);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.set_my_house_position_levels((select id from third), '110000', '100000') $$,
  '22023', 'The stop-loss and take-profit must be on their side of the price', 'a buy''s stop-loss stays under its target'
);
select pg_temp.as_user(pg_temp.u('a1'));
select lives_ok(
  $$ select public.set_my_house_position_levels((select id from third), '90000', '') $$,
  'the owner sets a stop-loss and removes the target'
);
select is(
  (select stop_loss || '|' || coalesce(take_profit::text, '-') || '|' || (levels_at = now()) from public.house_positions where id = (select id from third)),
  '90000.0000000000|-|true', 'and candles count again from now'
);

-- What cannot change ----------------------------------------------------------------------

select pg_temp.nobody();
select throws_ok(
  $$ update public.house_positions set entry_price = 1 where id = (select id from third) $$,
  '23001', 'The terms of a position never change', 'the terms of a position never change'
);
select throws_ok(
  $$ update public.house_positions set margin = margin + 1 where id = (select id from third) $$,
  '23001', 'A position only shrinks', 'a position never grows'
);
select throws_ok(
  $$ update public.house_positions set stop_loss = null where id = (select id from first_position) $$,
  '23001', 'A closed position stays closed', 'a closed position stays closed'
);
select throws_ok(
  $$ delete from public.house_positions where id = (select id from third) $$,
  '23001', 'Positions are never deleted', 'positions are never deleted'
);
select throws_ok(
  $$ update public.house_position_closes set pnl = 0 $$,
  '42501', 'house_position_closes is append-only', 'closes never change'
);
select throws_ok(
  $$ update public.house_position_closes set transaction_id = null $$,
  '42501', 'house_position_closes is append-only', 'not even their ledger transaction'
);
select throws_ok(
  $$ update public.house_disclosures set body_en = 'Something else entirely' $$,
  '42501', 'house_disclosures is append-only', 'a published text never changes'
);
select throws_ok(
  $$ delete from public.house_acknowledgements $$,
  '42501', 'house_acknowledgements is append-only', 'an acceptance is never removed'
);

-- A new text must be accepted again ---------------------------------------------------------

select pg_temp.owner();
select is(
  public.admin_publish_house_disclosure(repeat('نص جديد ', 5), repeat('New text ', 5), 'Rules changed', gen_random_uuid()),
  2, 'the owner publishes a second version'
);
select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select * from public.get_my_house_eligibility() $$, $$ values ('acknowledgement') $$,
  'a new version must be accepted before the next position'
);
select throws_ok(
  $$ select public.accept_house_disclosure(1) $$,
  'PT409', 'Only the latest text can be accepted', 'the old version no longer counts'
);

-- The engine ----------------------------------------------------------------------------------

select pg_temp.nobody();
select is(public.house_second_source(), 'okx', 'the order function reads the second source the owner picked');
select pg_temp.owner();
select public.admin_set_house_instrument('BTC/USDT', false, '10', '0.1', '10', '1000', '50000', 'Close BTC', gen_random_uuid());
select results_eq(
  $$ select symbol from public.house_market_symbols() $$, $$ values ('BTC/USDT') $$,
  'the engine still watches an instrument closed for new positions while positions are open'
);

-- Invariants -----------------------------------------------------------------------------------

select pg_temp.nobody();
select is_empty($$ select private.house_problems() $$, 'in_positions matches the open margins, and every close is booked');
select is_empty($$ select private.ledger_problems() $$, 'the ledger balances');

select * from finish();
rollback;
