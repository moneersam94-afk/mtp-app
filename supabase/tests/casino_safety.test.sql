begin;

create extension if not exists pgtap with schema extensions;

select plan(49);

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
  select ('00000000-0000-4000-8000-0000000c08' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10)
$$;
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;
create function pg_temp.bet() returns void language sql as
  $$ select from public.play_casino_demo_roll('1', 4000, false, gen_random_uuid()) $$;

insert into auth.users (id, email) values
  (pg_temp.u('f0'), 'casino-safety-owner@example.test'),
  (pg_temp.u('a1'), 'casino-safety-a1@example.test'),
  (pg_temp.u('a2'), 'casino-safety-a2@example.test'),
  (pg_temp.u('a3'), 'casino-safety-a3@example.test'),
  (pg_temp.u('a5'), 'casino-safety-a5@example.test'),
  (pg_temp.u('a6'), 'casino-safety-a6@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.roll_max_win_chance_percent', '"95"', now(), 'Test values', gen_random_uuid()),
  ('casino.max_bets_per_second', '"100"', now(), 'Test values', gen_random_uuid()),
  ('casino.limit_raise_wait', '"P1D"', now(), 'Test values', gen_random_uuid()),
  ('casino.reality_check_interval', '"PT1H"', now(), 'Test values', gen_random_uuid()),
  ('casino.break_periods', '["P1D", "P7D"]', now(), 'Test values', gen_random_uuid()),
  ('casino.exclusion_periods', '["P180D", "permanent"]', now(), 'Test values', gen_random_uuid()),
  ('casino.session_gap', '"PT30M"', now(), 'Test values', gen_random_uuid()),
  ('casino.min_age', '"18"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_blocked_countries', '["XX"]', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_chips', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('casino.demo_reset_period', '"P7D"', now(), 'Test values', gen_random_uuid());

select pg_temp.owner();
select public.admin_set_casino_game('roll', true, 'Opening the demo', gen_random_uuid());

-- Age ----------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select pg_temp.bet() $$, 'PT409', 'Confirm your age first', 'no bet before the age is confirmed');
select results_eq(
  $$ select age_confirmed, min_age from public.get_my_casino_safety() $$,
  $$ values (false, 18) $$, 'the screen asks to confirm 18'
);
select throws_ok(
  $$ select public.confirm_my_casino_age(21) $$,
  '22023', 'The minimum age has changed; read it again', 'only the age the rules ask for can be confirmed'
);
select lives_ok($$ select public.confirm_my_casino_age(18) $$, 'the person confirms 18');
select lives_ok($$ select pg_temp.bet() $$, 'and can play');

-- Country of connection ----------------------------------------------------------------------

select set_config('request.headers', '{"cf-ipcountry": "xx"}', true);
select throws_ok($$ select pg_temp.bet() $$, 'PT409', 'The casino is not offered in your country',
  'no play from a blocked country');
select is((select country_blocked from public.get_my_casino_safety()), true, 'and the screen knows it');
select set_config('request.headers', '{"cf-ipcountry": "YY"}', true);
select lives_ok($$ select pg_temp.bet() $$, 'another country plays');
select set_config('request.headers', '', true);

-- Limits -------------------------------------------------------------------------------------

select is(public.set_my_casino_limit('session_minutes', 60, gen_random_uuid()), now(), 'a first limit applies at once');
select is(public.set_my_casino_limit('session_minutes', 120, gen_random_uuid()), now() + interval '1 day',
  'a higher limit waits one day (V7)');
select results_eq(
  $$ select session_minutes, session_pending_minutes, session_pending_at from public.get_my_casino_safety() $$,
  $$ values (60, 120, now() + interval '1 day') $$, 'the limit stays 60 while 120 waits'
);
select is(public.set_my_casino_limit('session_minutes', 30, gen_random_uuid()), now(), 'a lower limit applies at once');
select results_eq(
  $$ select session_minutes, session_pending_minutes from public.get_my_casino_safety() $$,
  $$ values (30, null::integer) $$, 'and the waiting raise is gone: the later change wins'
);
select is(public.set_my_casino_limit('session_minutes', null, gen_random_uuid()), now() + interval '1 day',
  'removing the limit waits one day');
select is((select session_pending_removal from public.get_my_casino_safety()), true, 'the removal shows as waiting');
select throws_ok(
  $$ select public.set_my_casino_limit('reminder_minutes', 90, gen_random_uuid()) $$,
  '22023', 'The limit is 1 to 60 minutes', 'the reminder can only come more often than the default'
);
select throws_ok(
  $$ select public.set_my_casino_limit('reminder_minutes', null, gen_random_uuid()) $$,
  '22023', 'The limit is 1 to 60 minutes', 'the reminder cannot be removed'
);
select is(public.set_my_casino_limit('reminder_minutes', 20, gen_random_uuid()), now(), 'a shorter reminder applies at once');
select is(public.set_my_casino_limit('reminder_minutes', 45, gen_random_uuid()), now() + interval '1 day',
  'a longer one waits one day');
select results_eq(
  $$ select reminder_minutes, reminder_default_minutes, reminder_pending_minutes from public.get_my_casino_safety() $$,
  $$ values (20, 60, 45) $$, 'the screen shows the reminder, the default and the waiting change'
);
select throws_ok(
  $$ update public.casino_limit_changes set minutes = 999 $$,
  '42501', 'casino_limit_changes is append-only', 'a limit change can never be edited'
);

-- Sessions -----------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a3'));
select public.confirm_my_casino_age(18);
select public.set_my_casino_limit('session_minutes', 60, gen_random_uuid());
insert into public.casino_sessions (user_id, started_at, last_bet_at, checked_at)
values (pg_temp.u('a3'), now() - interval '2 hours', now() - interval '1 minute', now() - interval '1 minute');
select throws_ok($$ select pg_temp.bet() $$, 'PT409', 'Your session time limit is reached',
  'no bet once the session limit is reached');
select is((select session_started_at from public.get_my_casino_safety()), now() - interval '2 hours',
  'the screen shows when the session started');

select public.set_my_casino_limit('reminder_minutes', 20, gen_random_uuid());
insert into public.casino_sessions (user_id, started_at, last_bet_at, checked_at)
values (pg_temp.u('a3'), now() - interval '30 minutes', now() - interval '1 minute', now() - interval '30 minutes');
select is((select reminder_due from public.get_my_casino_safety()), true, 'a reminder is due after 20 minutes');
select throws_ok($$ select pg_temp.bet() $$, 'PT409', 'Time for a reminder', 'no bet until the reminder is seen');
select lives_ok($$ select public.continue_my_casino_session() $$, 'the person sees it and goes on');
select lives_ok($$ select pg_temp.bet() $$, 'and plays again');

insert into public.casino_sessions (user_id, started_at, last_bet_at, checked_at)
values (pg_temp.u('a3'), now() - interval '3 hours', now() - interval '31 minutes', now() - interval '31 minutes');
select lives_ok($$ select pg_temp.bet() $$, 'after a 30-minute pause the limit starts again');
select is(
  (select started_at from public.casino_sessions where user_id = pg_temp.u('a3') order by id desc limit 1), now(),
  'with a new session'
);
select throws_ok(
  $$ update public.casino_sessions set started_at = now() - interval '1 day' $$,
  '42501', 'A casino session only moves forward', 'a session cannot be moved back'
);

-- A break ------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok(
  $$ select public.start_my_casino_block('break', 'P30D', gen_random_uuid()) $$,
  '22023', 'Choose one of the offered periods', 'only an offered break length'
);
select throws_ok(
  $$ select public.start_my_casino_block('exclusion', 'P1D', gen_random_uuid()) $$,
  '22023', 'Choose one of the offered periods', 'only an offered exclusion length'
);
select is(public.start_my_casino_block('break', 'P1D', gen_random_uuid()), now() + interval '1 day',
  'a one-day break');
select throws_ok($$ select pg_temp.bet() $$, 'PT409', null, 'locks the casino');
select results_eq(
  $$ select locked_kind, locked_until, can_reopen from public.get_my_casino_safety() $$,
  $$ values ('break', now() + interval '1 day', false) $$, 'the screen shows the break and its end'
);
select throws_ok(
  $$ delete from public.casino_blocks $$,
  '42501', 'casino_blocks is append-only', 'nobody can end a break early, the owner included'
);
select throws_ok(
  $$ select public.request_my_casino_reopen(gen_random_uuid()) $$,
  'PT409', 'There is no ended self-exclusion to reopen', 'a break is not reopened by request'
);

-- Self-exclusion -----------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a2'));
select is(public.start_my_casino_block('exclusion', 'permanent', gen_random_uuid()), null::timestamptz,
  'a permanent self-exclusion');
select results_eq(
  $$ select locked_kind, locked_permanent, can_reopen from public.get_my_casino_safety() $$,
  $$ values ('exclusion', true, false) $$, 'it never ends and cannot be reopened'
);

-- An exclusion that has ended stays locked until the person asks and V7 passes.
insert into public.casino_age_confirmations (user_id, min_age) values (pg_temp.u('a5'), 18), (pg_temp.u('a6'), 18);
insert into public.casino_blocks (user_id, kind, period, starts_at, ends_at, request_id) values
  (pg_temp.u('a5'), 'exclusion', 'P180D', now() - interval '181 days', now() - interval '1 day', gen_random_uuid()),
  (pg_temp.u('a6'), 'exclusion', 'P180D', now() - interval '181 days', now() - interval '1 day', gen_random_uuid());
insert into public.casino_reopen_requests (block_id, requested_at, effective_at, request_id)
  select id, now() - interval '2 days', now() - interval '1 hour', gen_random_uuid()
  from public.casino_blocks where user_id = pg_temp.u('a6');

select pg_temp.as_user(pg_temp.u('a5'));
select results_eq(
  $$ select locked_kind, can_reopen from public.get_my_casino_safety() $$,
  $$ values ('exclusion', true) $$, 'an ended exclusion still locks, and can be reopened'
);
select throws_ok($$ select pg_temp.bet() $$, 'PT409', null, 'no bet before reopening');
select is(public.request_my_casino_reopen(gen_random_uuid()), now() + interval '1 day', 'reopening waits one day');
select results_eq(
  $$ select locked_kind, can_reopen, reopens_at from public.get_my_casino_safety() $$,
  $$ values ('exclusion', false, now() + interval '1 day') $$, 'and stays locked until then'
);

select pg_temp.as_user(pg_temp.u('a6'));
select is((select locked_kind from public.get_my_casino_safety()), null::text, 'once the wait has passed the lock is gone');
select lives_ok($$ select pg_temp.bet() $$, 'and the person plays again');

-- The period lists ---------------------------------------------------------------------------

select throws_ok(
  $$ insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
     values ('casino.break_periods', '[]', now() + interval '1 day', 'Test', gen_random_uuid()) $$,
  '22023', null, 'a period list is never empty'
);
select throws_ok(
  $$ insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
     values ('casino.break_periods', '["P0D"]', now() + interval '1 day', 'Test', gen_random_uuid()) $$,
  '22023', null, 'a period is longer than zero'
);
select throws_ok(
  $$ insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
     values ('casino.break_periods', '["P1D", "P1D"]', now() + interval '1 day', 'Test', gen_random_uuid()) $$,
  '22023', null, 'no period twice'
);
select lives_ok(
  $$ insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
     values ('casino.break_periods', '["PT12H", "P3D"]', now() + interval '1 day', 'Test', gen_random_uuid()) $$,
  'a list of ISO 8601 durations is accepted'
);

select * from finish();
rollback;
