begin;

create extension if not exists pgtap with schema extensions;

select plan(71);

create function pg_temp.sign_in(user_id uuid, aal text, code_seconds_ago integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id,
    'role', 'authenticated',
    'aal', aal,
    'amr', case
      when code_seconds_ago is null then '[]'::jsonb
      else jsonb_build_array(jsonb_build_object(
        'method', 'totp', 'timestamp', extract(epoch from now())::bigint - code_seconds_ago
      ))
    end
  )::text, true);
$$;

-- The latest version id of a setting, as an admin screen would have read it.
create function pg_temp.latest(setting_key text) returns bigint language sql as $$
  select max(id) from public.setting_versions v where v.setting_key = latest.setting_key
$$;

-- A call to set_settings for one setting, as SQL text for throws_ok and lives_ok.
create function pg_temp.change(
  setting_key text,
  value jsonb,
  request_id uuid default gen_random_uuid(),
  effective_at timestamptz default null,
  expected_version bigint default -1
)
returns text
language sql
as $$
  select format(
    'select public.set_settings(%L::jsonb, %L, %L::uuid, %L::timestamptz)',
    jsonb_build_array(jsonb_build_object(
      'key', setting_key,
      'value', value,
      'expected_version',
      case when expected_version = -1 then pg_temp.latest(setting_key) else expected_version end
    )),
    'Test change',
    request_id,
    effective_at
  );
$$;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000c');
select private.bootstrap_owner('00000000-0000-4000-8000-00000000000a', 'Test owner');

-- The values the owner approved, exactly. A typo here would change real money.

select results_eq(
  $$
    select s.key, private.setting_value(s.key)
    from public.settings s
    where private.setting_value(s.key) is not null
    order by s.key
  $$,
  $$
    values
      ('academy.quiz_pass_percent', '"70"'::jsonb),
      ('academy.quiz_retry_after', '"PT24H"'),
      ('auth.password_attempts', '"5"'),
      ('auth.password_window', '"PT15M"'),
      -- The casino (step 5c-1): the values the owner approved on 2026-12-22.
      ('casino.default_win_chance_percent', '"40"'),
      ('casino.demo_blocked_countries', '[]'),
      ('casino.flag_bot_bets', '"30"'),
      ('casino.flag_bot_spread_ms', '"50"'),
      ('casino.flag_luck_min_rounds', '"200"'),
      ('casino.flag_luck_odds', '"30000"'),
      ('casino.flag_wash_min_in', '"500"'),
      ('casino.flag_wash_out_percent', '"90"'),
      ('casino.flag_wash_window', '"P7D"'),
      ('casino.house_edge_percent', '"5"'),
      ('casino.max_multiplier', '"50"'),
      ('casino.max_payout_reserve_percent', '"1"'),
      ('casino.min_age', '"16"'),
      ('casino.min_bet', '"0.1"'),
      ('casino.reserve_alert_drop_percent', '"10"'),
      ('casino.reserve_pause_drop_percent', '"20"'),
      ('challenges.unverified_reward_window', '"P14D"'),
      ('demo.performance_fee', '"15"'),
      ('demo.reset_period', '"P7D"'),
      ('demo.starting_balance', '"10000"'),
      -- 0.5 at first; zero since the self-custody wallet replaced NOWPayments (task 1.3).
      ('deposits.gateway_fee', '"0"'),
      ('deposits.min_amount', '"10"'),
      ('devices.account_devices', '"5"'),
      ('devices.ip_retention', '"P12M"'),
      ('devices.network_accounts', '"5"'),
      ('devices.shared_device_accounts', '"2"'),
      ('devices.window', '"P30D"'),
      ('kyc.daily_submissions', '"3"'),
      ('levels.bronze.min_capital', '"0"'),
      ('levels.bronze.performance_fee', '"15"'),
      ('levels.bronze.trade_cap', '"500"'),
      ('levels.bronze.weekly_trades', '"5"'),
      ('levels.bronze.withdrawal_priority', 'false'),
      ('levels.capital_average_period', '"P7D"'),
      ('levels.diamond.min_capital', '"50000"'),
      ('levels.diamond.performance_fee', '"10"'),
      ('levels.diamond.trade_cap', '"unlimited"'),
      ('levels.diamond.weekly_trades', '"unlimited"'),
      ('levels.diamond.withdrawal_priority', 'true'),
      ('levels.downgrade_grace', '"P14D"'),
      ('levels.downgrade_notice', '"P7D"'),
      ('levels.gold.min_capital', '"2500"'),
      ('levels.gold.performance_fee', '"13"'),
      ('levels.gold.trade_cap', '"10000"'),
      ('levels.gold.weekly_trades', '"12"'),
      ('levels.gold.withdrawal_priority', 'true'),
      ('levels.platinum.min_capital', '"10000"'),
      ('levels.platinum.performance_fee', '"12"'),
      ('levels.platinum.trade_cap', '"50000"'),
      ('levels.platinum.weekly_trades', '"20"'),
      ('levels.platinum.withdrawal_priority', 'true'),
      ('levels.silver.min_capital', '"500"'),
      ('levels.silver.performance_fee', '"14"'),
      ('levels.silver.trade_cap', '"2500"'),
      ('levels.silver.weekly_trades', '"8"'),
      ('levels.silver.withdrawal_priority', 'false'),
      ('notifications.hourly_limit', '"30"'),
      ('notifications.retention', '"P12M"'),
      ('platform.maintenance_mode', 'false'),
      ('profile.username_change_period', '"P30D"'),
      ('ranks.active_window', '"P30D"'),
      ('ranks.ambassador.direct_active', '"5"'),
      ('ranks.ambassador.gen1_share', '"15"'),
      ('ranks.ambassador.gen2_active', '"0"'),
      ('ranks.ambassador.gen2_share', '"5"'),
      ('ranks.downgrade_grace', '"P1M"'),
      ('ranks.downgrade_notice', '"P7D"'),
      ('ranks.gold_ambassador.direct_active', '"20"'),
      ('ranks.gold_ambassador.gen1_share', '"20"'),
      ('ranks.gold_ambassador.gen2_active', '"20"'),
      ('ranks.gold_ambassador.gen2_share', '"7"'),
      ('ranks.member.direct_active', '"0"'),
      ('ranks.member.gen1_share', '"10"'),
      ('ranks.member.gen2_active', '"0"'),
      ('ranks.member.gen2_share', '"5"'),
      ('ranks.partner.direct_active', '"50"'),
      ('ranks.partner.gen1_share', '"25"'),
      ('ranks.partner.gen2_active', '"100"'),
      ('ranks.partner.gen2_share', '"10"'),
      ('referral.cookie_lifetime', '"P30D"'),
      ('referral.enabled', 'false'),
      ('referral.hold_on_flag', 'true'),
      ('referral.join_reward', '"5"'),
      ('referral.join_reward_hold', '"P7D"'),
      ('referral.join_reward_min_trade', '"50"'),
      ('referral.welcome_fee', '"10"'),
      ('referral.welcome_period', '"P30D"'),
      ('risk.kill_switch', 'false'),
      ('security.code_entry_attempts', '"5"'),
      ('security.code_entry_window', '"PT15M"'),
      ('security.withdrawal_request_attempts', '"5"'),
      ('security.withdrawal_request_window', '"PT1H"'),
      ('support.daily_messages', '"30"'),
      ('support.daily_tickets', '"5"'),
      ('support.files_per_message', '"3"'),
      ('support.open_tickets', '"3"'),
      ('support.response_target', '"PT24H"'),
      ('withdrawals.address_change_freeze', '"PT48H"'),
      ('withdrawals.daily_amount_limit', '"10000"'),
      ('withdrawals.daily_count_limit', '"3"'),
      ('withdrawals.email_code_attempts', '"5"'),
      ('withdrawals.email_code_ttl', '"PT15M"'),
      ('withdrawals.fee', '"4"'),
      ('withdrawals.min_amount', '"5"'),
      ('withdrawals.not_seen_after', '"PT24H"'),
      ('withdrawals.paused', 'false')
  $$,
  'every approved value is stored exactly'
);

select results_eq(
  $$ select key from public.settings where private.setting_value(key) is null order by key $$,
  $$
    values
      ('aml.blocked_countries'), ('aml.review_threshold'),
      -- The demo, its competitions and boards (step 9): every value is the admin's to set.
      ('boards.academy_min'), ('boards.referral_min'),
      -- The casino (step 5c-1): the values the owner sets from the panel.
      ('casino.break_periods'), ('casino.correction_window'),
      ('casino.demo_chips'), ('casino.demo_reset_period'), ('casino.exclusion_periods'),
      ('casino.limit_raise_wait'), ('casino.max_bets_per_second'),
      ('casino.real_age_min'), ('casino.real_allowed_countries'),
      ('casino.reality_check_interval'), ('casino.roll_max_win_chance_percent'),
      ('casino.rtp_alert_drift_percent'), ('casino.session_gap'),
      ('casino.user_daily_bet_limit'), ('casino.user_daily_loss_limit'),
      ('demo.challenge_min_hold_minutes'),
      ('demo.max_open_positions'), ('demo.pending_order_days'), ('demo.stop_out_percent'),
      ('demo.summary_after_trades'), ('demo.summary_amount'), ('deposits.confirmations'),
      ('fees.increase_notice'),
      -- Personal trading with real money (step 5b): every value is the owner's to set.
      ('house.allowed_countries'), ('house.correction_window'), ('house.losing_share_period'),
      ('house.margin_call_percent'), ('house.max_deviation_percent'), ('house.max_open_items'),
      ('house.max_user_margin'), ('house.min_age'), ('house.outage_alert_minutes'), ('house.pending_order_days'),
      ('house.price_max_age_seconds'), ('house.price_tolerance_percent'), ('house.stop_out_percent'),
      ('house.stress_move_percent'), ('house.total_exposure_cap'), ('house.warning_percent'),
      ('legal.retention_period'),
      ('levels.bronze.daily_withdrawal_limit'), ('levels.diamond.daily_withdrawal_limit'),
      ('levels.gold.daily_withdrawal_limit'), ('levels.platinum.daily_withdrawal_limit'),
      ('levels.silver.daily_withdrawal_limit'),
      ('marketing.monthly_budget'), ('risk.max_open_exposure'), ('risk.max_trade_size'),
      ('security.login_attempts'), ('security.login_window'), ('security.otp_attempts'),
      ('security.otp_window')
  $$,
  'every value nobody gave is still empty'
);
select is(
  (select array_agg(private.setting_value(k)::text order by k)
   from unnest(array['levels.downgrade_notice', 'ranks.downgrade_notice']) k),
  array['"P7D"', '"P7D"'],
  'the owner set seven days of notice before a level or a rank goes down'
);

select is(
  (select array_agg(distinct increase_needs_notice::text || ':' || key order by increase_needs_notice::text || ':' || key)
   from public.settings where increase_needs_notice),
  array[
    'true:levels.bronze.performance_fee', 'true:levels.diamond.performance_fee',
    'true:levels.gold.performance_fee', 'true:levels.platinum.performance_fee',
    'true:levels.silver.performance_fee', 'true:referral.welcome_fee', 'true:withdrawals.fee'
  ],
  'every fee a user pays needs notice before it goes up'
);

-- The values approved with task 1.8 are the first each of these settings ever had: none was
-- given a default before the owner chose it.
select is(
  (select count(*)::integer from public.setting_versions where setting_key in (
    'withdrawals.daily_amount_limit', 'withdrawals.daily_count_limit',
    'withdrawals.address_change_freeze', 'security.withdrawal_request_attempts',
    'security.withdrawal_request_window', 'withdrawals.email_code_ttl',
    'withdrawals.email_code_attempts')),
  7, 'each withdrawal limit has only the value the owner approved'
);

-- Features stay closed while a value they need is missing.

select is_empty(
  $$
    select setting_key from public.feature_requirements where feature = 'withdrawals'
    except
    select setting_key from public.feature_requirements where feature = 'deposits'
  $$,
  'deposits need everything withdrawals need'
);
select throws_ok(
  $$ select private.require_feature('deposits') $$,
  'PT503', 'This feature is not available yet', 'deposits stay closed while values are missing'
);
-- Since task 1.8 withdrawals have every value; approved identity (task 1.9) keeps them closed.
select lives_ok(
  $$ select private.require_feature('withdrawals') $$,
  'withdrawals have every value they need'
);
select throws_ok(
  $$ select private.missing_settings('no_such_feature') $$,
  '22023', 'Unknown feature: no_such_feature', 'an unknown feature is an error, not an open door'
);

-- Reading values.

select is(private.setting_numeric('withdrawals.fee'), 4::numeric, 'a number is read exactly');
select is(private.setting_is_unlimited('levels.diamond.trade_cap'), true, 'unlimited is recognised');
select is(private.setting_is_unlimited('levels.gold.trade_cap'), false, 'a limit is not unlimited');
select throws_ok(
  $$ select private.setting_numeric('levels.diamond.trade_cap') $$,
  '22023', 'Setting levels.diamond.trade_cap is unlimited', 'unlimited is never read as a number'
);
select is(private.setting_duration('ranks.downgrade_grace'), '1 mon'::interval, 'P1M is one calendar month');
select is(private.setting_duration('levels.downgrade_grace'), '14 days'::interval, 'P14D is fourteen days');
select is(private.setting_boolean('risk.kill_switch'), false, 'a switch is read as a boolean');
select throws_ok(
  $$ select private.setting_numeric('marketing.monthly_budget') $$,
  'PT503', 'Setting marketing.monthly_budget has no value yet', 'a missing value is never read as zero'
);
select throws_ok(
  $$ select private.setting_value('withdrawals.feee') $$,
  '22023', 'Unknown setting: withdrawals.feee', 'an unknown setting is an error'
);
select throws_ok(
  $$ select private.setting_boolean('withdrawals.fee') $$,
  '42809', 'Setting withdrawals.fee is not a boolean', 'a value is read only as its own type'
);

-- Who may read and change settings.

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c', 'aal2', 10);
select throws_ok(
  $$ select * from public.get_settings() $$,
  '42501', 'Permission required: settings.read', 'a user without the permission cannot read settings'
);
select throws_ok(
  pg_temp.change('withdrawals.fee', '"3"'),
  '42501', 'Permission required: settings.write', 'a user without the permission cannot change settings'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 400);
select lives_ok($$ select * from public.get_settings() $$, 'the owner can read with an older code');
select throws_ok(
  pg_temp.change('withdrawals.fee', '"3"'),
  '42501', 'A fresh two-factor code is required', 'changing needs a fresh code'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 10);

select is(
  (select count(*) from public.get_settings()), (select count(*) from public.settings),
  'the owner sees every setting'
);
select is(
  (select row(value, unit, min_value, max_value)::text from public.get_settings() where key = 'withdrawals.fee'),
  row('"4"'::jsonb, 'percent', '0', '100')::text,
  'numbers come out as text, never as floats'
);

-- Lowering a fee: immediate, versioned, audited, and safe to repeat.

select lives_ok(
  pg_temp.change('withdrawals.fee', '"3.5"', '10000000-0000-4000-8000-000000000001'),
  'the owner lowers the withdrawal fee'
);
select is(private.setting_value('withdrawals.fee'), '"3.5"'::jsonb, 'the lower fee applies at once');
select is(
  (select value from public.get_settings() where key = 'withdrawals.fee'), '"3.5"'::jsonb,
  'and is what the admin now reads'
);
select ok(
  exists (
    select 1 from public.audit_log
    where action = 'setting.change'
      and target_id = 'withdrawals.fee'
      and before = '{"value": "4"}'
      and after ->> 'value' = '3.5'
      and reason = 'Test change'
      and actor_id = '00000000-0000-4000-8000-00000000000a'
  ),
  'the change is audited with the old value, the new value, the reason and the owner'
);
select is(
  (select count(*) from public.setting_versions where setting_key = 'withdrawals.fee'), 2::bigint,
  'the old value is kept, not overwritten'
);

select is(
  (
    select public.set_settings(
      jsonb_build_array(jsonb_build_object(
        'key', 'withdrawals.fee', 'value', '3.5',
        'expected_version', (select min(id) from public.setting_versions where setting_key = 'withdrawals.fee')
      )),
      'Test change',
      '10000000-0000-4000-8000-000000000001'
    ) ->> 'status'
  ),
  'already_applied',
  'sending the same request again changes nothing'
);
select is(
  (select count(*) from public.setting_versions where setting_key = 'withdrawals.fee'), 2::bigint,
  'no second version was made'
);
select throws_ok(
  pg_temp.change('withdrawals.fee', '"3"', '10000000-0000-4000-8000-000000000001'),
  'PT409', 'This request id was already used for a different change',
  'a reused request id with another value is refused'
);
select throws_ok(
  pg_temp.change('withdrawals.min_amount', '"6"', expected_version => 1),
  'PT409', 'withdrawals.min_amount was changed by someone else; reload and try again',
  'a change based on an old reading is refused'
);
select throws_ok(
  pg_temp.change('withdrawals.fee', '"3"', effective_at => now() - interval '1 second'),
  '22023', 'A setting cannot take effect in the past', 'nothing takes effect in the past'
);

-- Raising a fee needs notice, and the notice period is the lawyer's to set.

select throws_ok(
  pg_temp.change('withdrawals.fee', '"4"', effective_at => now() + interval '1 day'),
  'PT409', 'Raising withdrawals.fee needs a notice period, and none is set yet',
  'no fee can go up before the notice period is set'
);
select lives_ok(
  pg_temp.change('fees.increase_notice', '"P30D"'),
  'the notice period can be set'
);
select throws_ok(
  pg_temp.change('withdrawals.fee', '"4"', effective_at => now() + interval '29 days'),
  'PT409', 'Raising withdrawals.fee needs 30 days of notice', 'a raise inside the notice period is refused'
);
select lives_ok(
  pg_temp.change('withdrawals.fee', '"4"', effective_at => now() + interval '30 days'),
  'a raise after the notice period is scheduled'
);
select is(private.setting_value('withdrawals.fee'), '"3.5"'::jsonb, 'until then the lower fee applies');
select is(
  private.setting_value('withdrawals.fee', now() + interval '30 days'), '"4"'::jsonb,
  'from that day the new fee applies'
);
select is(
  (select row(value, next_value, next_effective_at)::text from public.get_settings() where key = 'withdrawals.fee'),
  row('"3.5"'::jsonb, '"4"'::jsonb, now() + interval '30 days')::text,
  'the admin sees the coming change'
);
select throws_ok(
  pg_temp.change('withdrawals.fee', '"2"', effective_at => now() + interval '10 days'),
  'PT409', null, 'no version can be slipped in before a scheduled one'
);
select lives_ok(
  pg_temp.change('withdrawals.min_amount', '"6"'),
  'raising a value that is not a fee needs no notice'
);

-- Values must fit their definition.

select throws_ok(
  pg_temp.change('deposits.min_amount', '11'),
  '22023', 'deposits.min_amount needs a decimal written as a string, like "10" or "0.5"',
  'a number sent as a JSON number is refused'
);
select throws_ok(
  pg_temp.change('deposits.min_amount', '"10.1234567"'),
  '22023', null, 'more than six decimals is refused'
);
select throws_ok(
  pg_temp.change('deposits.gateway_fee', '"100.5"'),
  '22023', 'deposits.gateway_fee must be between 0 and 100', 'a percent above 100 is refused'
);
select throws_ok(
  pg_temp.change('deposits.min_amount', '"-1"'),
  '22023', null, 'a negative amount is refused'
);
select throws_ok(
  pg_temp.change('deposits.min_amount', '"unlimited"'),
  '22023', 'deposits.min_amount cannot be unlimited', 'unlimited only where it is allowed'
);
select throws_ok(
  pg_temp.change('deposits.confirmations', '"1.5"'),
  '22023', null, 'a whole number cannot have decimals'
);
select throws_ok(
  pg_temp.change('withdrawals.paused', '"false"'),
  '22023', 'withdrawals.paused needs true or false', 'a switch needs a real boolean'
);
select throws_ok(
  pg_temp.change('support.response_target', '"7 days"'),
  '22023', 'support.response_target needs an ISO 8601 duration, like "P7D"', 'a duration must be ISO 8601'
);
select lives_ok(
  pg_temp.change('support.response_target', '"PT12H"'),
  'an ISO 8601 duration is accepted'
);
select throws_ok(
  pg_temp.change('aml.blocked_countries', '["XX", "XX"]'),
  '22023', null, 'a country appears once'
);
select throws_ok(
  pg_temp.change('aml.blocked_countries', '["xx"]'),
  '22023', null, 'country codes are two capital letters'
);
select lives_ok(
  pg_temp.change('aml.blocked_countries', '[]'),
  'an empty country list is a value of its own'
);
select throws_ok(
  pg_temp.change('withdrawals.feee', '"1"'),
  '22023', 'Unknown setting: withdrawals.feee', 'an unknown setting is refused'
);

-- Values that only make sense together.

select throws_ok(
  pg_temp.change('levels.silver.min_capital', '"3000"'),
  '23514', 'These settings do not fit together', 'Silver cannot start above Gold'
);
select lives_ok(
  format(
    'select public.set_settings(%L::jsonb, %L, gen_random_uuid())',
    jsonb_build_array(
      jsonb_build_object('key', 'levels.silver.min_capital', 'value', '3000',
        'expected_version', pg_temp.latest('levels.silver.min_capital')),
      jsonb_build_object('key', 'levels.gold.min_capital', 'value', '3500',
        'expected_version', pg_temp.latest('levels.gold.min_capital'))
    ),
    'Move Silver and Gold together'
  ),
  'related values can change together'
);
select throws_ok(
  pg_temp.change('ranks.partner.gen1_share', '"90"'),
  '23514', 'These settings do not fit together', 'referral shares must leave part of the fee'
);
select throws_ok(
  pg_temp.change('ranks.gold_ambassador.direct_active', '"60"'),
  '23514', 'These settings do not fit together', 'a higher rank cannot need fewer members'
);

-- The rules hold for changes made outside the API too, for example from the SQL editor.

select pg_temp.sign_in(null, null, null);
select throws_ok(
  $$
    insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
    values ('deposits.gateway_fee', '"101"', now(), 'Direct edit', gen_random_uuid())
  $$,
  '22023', null, 'a direct insert is checked too'
);
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('marketing.monthly_budget', '"1000"', now(), 'Direct edit', gen_random_uuid());
select ok(
  exists (
    select 1 from public.audit_log
    where action = 'setting.change' and target_id = 'marketing.monthly_budget'
      and actor_id is null and db_user = session_user and reason = 'Direct edit'
  ),
  'a direct insert is audited under the database user'
);
select throws_ok(
  $$ update public.setting_versions set value = '"1"' where setting_key = 'withdrawals.fee' $$,
  '42501', 'setting_versions is append-only', 'versions cannot be edited'
);
select throws_ok(
  $$ delete from public.setting_versions where setting_key = 'withdrawals.fee' $$,
  '42501', 'setting_versions is append-only', 'versions cannot be deleted'
);
-- Checks waiting for commit would block TRUNCATE before the trigger can refuse it.
set constraints public.consistency immediate;
select throws_ok(
  $$ truncate public.setting_versions cascade $$,
  '42501', 'setting_versions is append-only', 'versions cannot be truncated'
);

-- The API: only signed-in users can call the two functions, and they check the rest.

select ok(
  has_function_privilege('authenticated', 'public.get_settings()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_settings(jsonb, text, uuid, timestamptz)', 'EXECUTE'),
  'signed-in users can call the settings API'
);
select ok(
  not has_function_privilege(api_role, 'public.get_settings()', 'EXECUTE')
    and not has_function_privilege(api_role, 'public.set_settings(jsonb, text, uuid, timestamptz)', 'EXECUTE'),
  format('%s cannot call the settings API', api_role)
)
from unnest(array['anon', 'service_role']) as api_role;

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 10);
set local role authenticated;
select is(
  (select count(*) from public.get_settings()) > 0, true,
  'the owner reads settings through the API role'
);
select throws_ok(
  $$ select * from public.setting_versions $$,
  '42501', 'permission denied for table setting_versions', 'but never the tables directly'
);
reset role;

select * from finish();

rollback;
