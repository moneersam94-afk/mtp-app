begin;

create extension if not exists pgtap with schema extensions;

select plan(67);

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
  select ('00000000-0000-4000-8000-0000000007' || name)::uuid
$$;

-- The owner; a staff member who holds house.manage but is not the owner; a subscriber.
create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', case when fresh then 10 else 3600 end)
$$;
create function pg_temp.staff() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f1'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.balance(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.state() returns text language sql as $$
  select master_on || ':' || kill_on from public.house_state
$$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'owner@example.test'),
  (pg_temp.u('f1'), 'staff@example.test'),
  (pg_temp.u('a1'), 'a1@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
insert into public.roles (key, description, is_active) values ('house_staff', 'Test staff.', true);
insert into public.role_permissions (role_key, permission_key) values ('house_staff', 'house.manage');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('f1'), 'house_staff');

-- Accounts --------------------------------------------------------------------------------

select is(
  (select kind || ':' || non_negative from public.ledger_accounts where code = 'house_reserve' and owner_id is null),
  'equity:false', 'the house reserve is the platform''s equity and may go below zero (a close never fails)'
);
select results_eq(
  $$ select code, kind, non_negative from public.ledger_accounts where owner_id = pg_temp.u('a1') order by code $$,
  $$ values ('available', 'liability', true), ('casino', 'liability', true), ('in_positions', 'liability', true),
            ('in_trades', 'liability', true), ('pending_rewards', 'liability', true),
            ('pending_withdrawal', 'liability', true) $$,
  'a new account gets six balances (5c-5 added casino), in_positions among them, none below zero'
);
select is_empty(
  $$ select p.id from public.profiles p
     where not exists (select 1 from public.ledger_accounts a where a.owner_id = p.id and a.code = 'in_positions') $$,
  'every profile has an in_positions balance'
);
select throws_ok(
  $$ insert into public.ledger_accounts (code, kind, non_negative) values ('house_reserve', 'equity', false) $$,
  '23505', null, 'there is one house reserve'
);
select throws_ok(
  $$ insert into public.ledger_accounts (code, owner_id, kind, non_negative)
     values ('in_positions', null, 'liability', true) $$,
  '23514', null, 'in_positions belongs to a user'
);
select is(
  (select category from public.ledger_transaction_types where key = 'house_funding'),
  'house', 'funding the reserve is a house movement'
);
select lives_ok(
  $$ insert into public.ledger_transaction_types (key, description, category) values
       ('test_position', 'Test only.', 'position'), ('test_result', 'Test only.', 'position_result') $$,
  'the position and position_result categories exist'
);

-- The wallet's balances include in_positions.
select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select available, in_trades, in_positions, pending_withdrawal, pending_rewards, total from public.get_my_balances() $$,
  $$ values ('0.000000', '0.000000', '0.000000', '0.000000', '0.000000', '0.000000') $$,
  'the balances name in_positions'
);
reset role;
select set_config('request.jwt.claims', '', true);
select private.post_transaction('test_position', 'test-position-lock-1',
  jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '25.5'),
    jsonb_build_object('account', private.ledger_account('in_positions', pg_temp.u('a1')), 'amount', '-20'),
    jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '-5.5')));
select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select available, in_positions, total from public.get_my_balances() $$,
  $$ values ('5.500000', '20.000000', '25.500000') $$,
  'margin held by positions counts in the total'
);
select set_config('request.jwt.claims', '', true);

-- Settings --------------------------------------------------------------------------------

select is(
  (select array_agg(key order by key) from public.settings where category = 'house' and private.setting_value(key) is null),
  array['house.allowed_countries', 'house.correction_window', 'house.losing_share_period',
    'house.margin_call_percent', 'house.max_deviation_percent', 'house.max_open_items',
    'house.max_user_margin', 'house.min_age', 'house.outage_alert_minutes', 'house.pending_order_days', 'house.price_max_age_seconds',
    'house.price_tolerance_percent', 'house.stop_out_percent', 'house.stress_move_percent',
    'house.total_exposure_cap', 'house.warning_percent'],
  'every house value starts empty: nothing is invented'
);
select is(
  (select count(*)::integer from private.missing_settings('house_trading')), 16,
  'personal trading needs every one of them'
);
select is(
  (select array_agg(m order by m) from private.house_missing() m),
  array['appropriateness_quiz', 'disclosure', 'instrument', 'second_source', 'setting:house.allowed_countries',
    'setting:house.correction_window', 'setting:house.losing_share_period', 'setting:house.margin_call_percent',
    'setting:house.max_deviation_percent', 'setting:house.max_open_items', 'setting:house.max_user_margin',
    'setting:house.min_age', 'setting:house.outage_alert_minutes', 'setting:house.pending_order_days', 'setting:house.price_max_age_seconds',
    'setting:house.price_tolerance_percent', 'setting:house.stop_out_percent', 'setting:house.stress_move_percent',
    'setting:house.total_exposure_cap', 'setting:house.warning_percent'],
  'what is missing before real money can be switched on is listed'
);
select is(pg_temp.state(), 'false:false', 'real money starts switched off');

-- Who may call what -------------------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.admin_set_house_master(boolean, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_fund_house_reserve(text, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_set_house_instrument(text, boolean, text, text, text, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_set_house_master(boolean, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_fund_house_reserve(text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.house_missing()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.house_record(text, text, jsonb, text, uuid)', 'EXECUTE'),
  'the admin functions check their own permission; the helpers are private'
);
select ok(
  not has_table_privilege('authenticated', 'public.house_state', 'SELECT')
    and not has_table_privilege('authenticated', 'public.house_state', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.house_instruments', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.house_actions', 'INSERT'),
  'nobody writes the house tables directly'
);

-- Funding the reserve -----------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.admin_fund_house_reserve('100', 'Test funding', gen_random_uuid()) $$,
  '42501', 'Permission required: house.manage', 'a subscriber cannot fund the reserve'
);
select pg_temp.owner(false);
select throws_ok(
  $$ select public.admin_fund_house_reserve('100', 'Test funding', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'funding needs a fresh two-factor code'
);
select pg_temp.owner();
select throws_ok(
  $$ select public.admin_fund_house_reserve('100', 'x', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'funding needs a reason'
);
select throws_ok(
  $$ select public.admin_fund_house_reserve('0', 'Test funding', gen_random_uuid()) $$,
  '22023', 'The amount must be above zero', 'nothing is funded with zero'
);
select throws_ok(
  $$ select public.admin_fund_house_reserve('1.1234567', 'Test funding', gen_random_uuid()) $$,
  '22023', null, 'an amount has at most six decimals'
);

create temporary table funding (tx bigint);
grant all on funding to public;
select lives_ok(
  $$ insert into funding select public.admin_fund_house_reserve('1000', 'Initial reserve', '00000000-0000-4000-8000-0000000007aa') $$,
  'the owner funds the reserve'
);
select is(pg_temp.balance('house_reserve'), 1000.000000::numeric, 'the reserve holds the funding');
select is(pg_temp.balance('owner_capital'), -1025.500000::numeric,
  'owner capital may go below zero (owner''s decision): nothing proves a capital deposit first');
select is(
  public.admin_fund_house_reserve('1000', 'Initial reserve', '00000000-0000-4000-8000-0000000007aa'),
  (select tx from funding), 'the same request funds once and returns the same transaction'
);
select is(pg_temp.balance('house_reserve'), 1000.000000::numeric, 'a repeated request moves nothing');
select throws_ok(
  $$ select public.admin_fund_house_reserve('999', 'Initial reserve', '00000000-0000-4000-8000-0000000007aa') $$,
  'PT409', null, 'the same request id with another amount is refused'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'house.reserve_funded'), 1,
  'the funding is audited once'
);
select is(
  (select detail ->> 'amount' from public.house_actions where action = 'reserve_funded'), '1000.000000',
  'the funding is recorded as a house action'
);
select is(
  (select t.reason || '|' || t.type from public.ledger_transactions t where t.id = (select tx from funding)),
  'Initial reserve|house_funding', 'the ledger keeps the reason'
);
select pg_temp.staff();
select lives_ok(
  $$ select public.admin_fund_house_reserve('50', 'Staff top-up', gen_random_uuid()) $$,
  'an admin with house.manage may fund the reserve'
);
select is(pg_temp.balance('house_reserve'), 1050.000000::numeric, 'the top-up is added');

-- Instruments and choices -------------------------------------------------------------------

select pg_temp.owner();
select throws_ok(
  $$ select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '', 'Open BTC', gen_random_uuid()) $$,
  '23514', null, 'an instrument opens only with every value, its exposure cap among them'
);
select throws_ok(
  $$ select public.admin_set_house_instrument('BTC/USDT', false, '0', '', '', '', '', 'Bad leverage', gen_random_uuid()) $$,
  '22023', null, 'the leverage is at least 1'
);
select throws_ok(
  $$ select public.admin_set_house_instrument('BTC/USDT', false, '', '10', '', '', '', 'Bad spread', gen_random_uuid()) $$,
  '22023', null, 'the spread stays below 10%'
);
select throws_ok(
  $$ select public.admin_set_house_instrument('BTC/USDT', false, '', '', '100', '10', '', 'Bad margins', gen_random_uuid()) $$,
  '23514', null, 'the smallest margin is not above the largest'
);
select throws_ok(
  $$ select public.admin_set_house_instrument('XAU/USD', false, '', '', '', '', '', 'No source', gen_random_uuid()) $$,
  '22023', 'No price source for this instrument yet', 'only instruments with a price source'
);
select lives_ok(
  $$ select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '50000', 'Open BTC', gen_random_uuid()) $$,
  'the owner opens BTC/USDT with every value'
);
select is(
  (select enabled || ':' || max_leverage || ':' || spread_percent || ':' || exposure_cap
   from public.house_instruments where symbol = 'BTC/USDT'),
  'true:10:0.1000:50000.000000', 'the values are stored'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'house_instruments.update' and reason = 'Open BTC'), 1,
  'the change is audited with its reason'
);

-- A published quiz to use as the appropriateness test, and a draft one.
insert into public.academy_paths (title_ar, title_en, position) values ('مسار', 'Path', 1);
insert into public.academy_courses (path_id, title_ar, title_en, position)
values ((select max(id) from public.academy_paths), 'دورة', 'Course', 1),
       ((select max(id) from public.academy_paths), 'دورة ٢', 'Course 2', 2);
insert into public.academy_quizzes (course_id, question_count, published_at)
values ((select min(id) from public.academy_courses), 1, now()),
       ((select max(id) from public.academy_courses), 1, null);

select throws_ok(
  $$ select public.admin_set_house_config('okx', (select max(id) from public.academy_quizzes), 'Draft quiz', gen_random_uuid()) $$,
  '22023', 'The appropriateness test must be a published academy quiz', 'a draft quiz cannot be the test'
);
select throws_ok(
  $$ select public.admin_set_house_config('kraken', null, 'Unknown source', gen_random_uuid()) $$,
  '22023', 'Unknown price source: kraken', 'only sources that have code'
);
select lives_ok(
  $$ select public.admin_set_house_config('okx', (select min(id) from public.academy_quizzes), 'Pick source and test', gen_random_uuid()) $$,
  'the owner picks the second source and the test'
);

-- The master switch -------------------------------------------------------------------------

select throws_ok(
  $$ select public.admin_set_house_master(true, 'Switch on', gen_random_uuid()) $$,
  'PT503', 'Real money cannot be switched on yet', 'real money stays off while a value is missing'
);
select is(pg_temp.state(), 'false:false', 'nothing was switched on');

-- The owner fills every value.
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
-- The risk text (5b-3) is published here directly; its own tests are in house_positions.
insert into public.house_disclosures (version, body_ar, body_en, published_by, request_id)
values (1, repeat('نص المخاطر ', 5), repeat('Risk text ', 5), pg_temp.u('f0'), gen_random_uuid());
select is_empty($$ select private.house_missing() $$, 'with every value, nothing is missing');

select pg_temp.staff();
select throws_ok(
  $$ select public.admin_set_house_master(true, 'Switch on', gen_random_uuid()) $$,
  '42501', 'Only the owner can switch real money on or off', 'house.manage alone cannot switch real money on'
);
select pg_temp.owner(false);
select throws_ok(
  $$ select public.admin_set_house_master(true, 'Switch on', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'the master switch needs a fresh two-factor code'
);
select pg_temp.owner();
select lives_ok(
  $$ select public.admin_set_house_master(true, 'Owner switches real money on', '00000000-0000-4000-8000-0000000007bb') $$,
  'the owner switches real money on'
);
select is(pg_temp.state(), 'true:false', 'real money is on');
select is(
  (select reason from public.audit_log where action = 'house_state.update' order by id desc limit 1),
  'Owner switches real money on', 'the switch is audited with its reason'
);
select throws_ok(
  $$ select public.admin_set_house_kill(true, 'Reuse', '00000000-0000-4000-8000-0000000007bb') $$,
  'PT409', 'This request id was already used for something else', 'a request id is not reused for another action'
);
select lives_ok(
  $$ select public.admin_set_house_master(false, 'Owner switches off', gen_random_uuid()) $$,
  'the owner switches real money off'
);

-- The kill switch ---------------------------------------------------------------------------

select pg_temp.staff();
select lives_ok(
  $$ select public.admin_set_house_kill(true, 'Stop new positions', gen_random_uuid()) $$,
  'an admin with house.manage turns the 5b kill switch on'
);
select is(pg_temp.state(), 'false:true', 'the kill switch is on');

-- A loss to the house larger than the reserve (as after a gap): the reserve goes below zero.
reset role;
select set_config('request.jwt.claims', '', true);
select private.post_transaction('test_result', 'test-house-loss-1',
  jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('house_reserve'), 'amount', '1100'),
    jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '-1100')));
select is(pg_temp.balance('house_reserve'), -50.000000::numeric, 'the reserve may go below zero');

select pg_temp.owner();
select throws_ok(
  $$ select public.admin_set_house_kill(false, 'Resume', gen_random_uuid()) $$,
  'PT409', 'The house reserve is below zero; top it up first', 'the kill switch stays on while the reserve is below zero'
);
select public.admin_fund_house_reserve('100', 'Top-up after a gap', gen_random_uuid());
select lives_ok(
  $$ select public.admin_set_house_kill(false, 'Resume after top-up', gen_random_uuid()) $$,
  'after a top-up the kill switch can be turned off'
);
select is(pg_temp.state(), 'false:false', 'the kill switch is off');

-- Maintenance windows -----------------------------------------------------------------------

select throws_ok(
  $$ select public.admin_add_house_maintenance(now() - interval '2 hours', now() - interval '1 hour', 'Past window', gen_random_uuid()) $$,
  '22023', 'A window cannot end in the past', 'a window cannot end in the past'
);
create temporary table maint (id bigint);
grant all on maint to public;
insert into maint select public.admin_add_house_maintenance(now() - interval '1 minute', now() + interval '1 hour',
  'Upgrade', '00000000-0000-4000-8000-0000000007cc');
select is(private.house_in_maintenance(), true, 'a running window is seen');
select is(
  public.admin_add_house_maintenance(now() - interval '1 minute', now() + interval '1 hour', 'Upgrade',
    '00000000-0000-4000-8000-0000000007cc'),
  (select id from maint), 'the same request adds one window'
);
reset role;
select throws_ok(
  $$ update public.house_maintenance set ends_at = ends_at + interval '1 day' $$,
  '23001', null, 'a window''s times never change'
);
select pg_temp.owner();
select public.admin_cancel_house_maintenance((select id from maint), 'Not needed', gen_random_uuid());
select is(private.house_in_maintenance(), false, 'a cancelled window no longer counts');
select throws_ok(
  format('select public.admin_cancel_house_maintenance(%s, %L, gen_random_uuid())', (select id from maint), 'Again'),
  'PT409', 'This window is already over or cancelled', 'a window is cancelled once'
);

-- History stays -----------------------------------------------------------------------------

reset role;
select throws_ok(
  $$ update public.house_actions set reason = 'changed' $$,
  '42501', 'house_actions is append-only', 'house actions are never changed'
);
select throws_ok(
  $$ delete from public.house_maintenance $$,
  '23001', null, 'maintenance windows are never deleted'
);
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger balances after every test');

select * from finish();
rollback;
