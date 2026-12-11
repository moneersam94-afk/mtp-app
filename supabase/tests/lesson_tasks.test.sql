begin;

create extension if not exists pgtap with schema extensions;

select plan(43);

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
  select md5('lesson-task-' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

-- Opens a BTC/USDT position at 100 for a person, as the Edge Function would.
create function pg_temp.open(p_user uuid, p_side text, p_leverage integer default 2,
  p_sl text default null, p_tp text default null)
returns bigint language sql as $$
  select public.demo_open_position(p_user, 'BTC/USDT', p_side, '100', p_leverage, p_sl, p_tp, '100', gen_random_uuid())
$$;
create function pg_temp.close(p_user uuid, p_position bigint, p_percent text default '100', p_price text default '100')
returns bigint language sql as $$
  select public.demo_close_position(p_user, p_position, 'BTC/USDT', p_percent, p_price, gen_random_uuid())
$$;

-- A template's progress for a person over the last hour.
create function pg_temp.progress(p_user uuid, p_template text, p_value numeric default null,
  p_hold interval default '0')
returns numeric language sql as $$
  select private.demo_task_progress(p_user, p_template, p_value, now() - interval '1 hour', now(), p_hold)
$$;

-- What the subscriber sees under a lesson.
create function pg_temp.task(p_user uuid, p_lesson bigint) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.get_lesson_task(p_lesson);
end;
$$;

-- Moves a position's times back, as if it was opened (and closed) that long ago.
create function pg_temp.age(p_position bigint, p_minutes integer) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update public.demo_positions set opened_at = opened_at - make_interval(mins => p_minutes),
    levels_at = levels_at - make_interval(mins => p_minutes)
  where id = p_position;
  set local session_replication_role = origin;
end;
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

insert into auth.users (id, email)
select pg_temp.u(n), n || '@example.test' from unnest(array['d1', 'e1', 'f1', 'g1']) n;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- The demo opens with a starting balance of 1,000 and BTC/USDT at 0.1% spread.
select pg_temp.owner();
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('demo.starting_balance', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('demo.reset_period', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('demo.performance_fee', '"15"', now(), 'Test values', gen_random_uuid()),
  ('demo.stop_out_percent', '"50"', now(), 'Test values', gen_random_uuid()),
  ('demo.max_open_positions', '"20"', now(), 'Test values', gen_random_uuid()),
  ('demo.pending_order_days', '"5"', now(), 'Test values', gen_random_uuid());
select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid());

-- One published path with three lessons; the third has no task.
insert into public.academy_paths (title_ar, title_en, position, published_at)
values ('الأساسيات', 'Basics', 1, now() - interval '1 day');
insert into public.academy_courses (path_id, title_ar, title_en, position, published_at)
select id, 'إدارة المخاطرة', 'Risk management', 1, now() - interval '1 day' from public.academy_paths;
insert into public.academy_units (course_id, title_ar, title_en, position)
select id, 'الوحدة الأولى', 'Unit one', 1 from public.academy_courses;
insert into public.academy_lessons (unit_id, title_ar, title_en, position, published_at)
select u.id, 'الدرس ' || n, 'Lesson ' || n, n, now() - interval '1 day'
from public.academy_units u, generate_series(1, 3) n;
insert into p select 'l' || position, id from public.academy_lessons;

-- Who may call what ---------------------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'private.run_lesson_tasks()', 'EXECUTE')
  and not has_function_privilege('authenticated',
    'private.demo_task_progress(uuid, text, numeric, timestamptz, timestamptz, interval)', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.academy_lesson_tasks', 'SELECT')
  and not has_table_privilege('authenticated', 'public.academy_task_progress', 'SELECT'),
  'nobody reads the task tables directly or runs the minute job'
);
select pg_temp.as_user(pg_temp.u('d1'));
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'risk_max', '2', gen_random_uuid()) $$,
  '42501', null, 'only an admin sets a lesson''s task');

-- The admin sets the tasks ---------------------------------------------------------------------

select pg_temp.owner();
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'win_big', null, gen_random_uuid()) $$,
  '22023', null, 'a task comes from the list of templates');
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'risk_max', '0', gen_random_uuid()) $$,
  '22023', null, 'a share is at least 0.01');
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'leverage_max', '2.5', gen_random_uuid()) $$,
  '22023', null, 'a leverage is a whole number');
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'sl_and_tp', '3', gen_random_uuid()) $$,
  '22023', null, 'a template without a number takes none');
select lives_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'risk_max', '2',
  '00000000-0000-4000-8000-00000000a001') $$, 'the admin gives lesson 1 "a stop loss of at most 2%"');
select lives_ok($$ select public.admin_set_lesson_task(pg_temp.id('l1'), 'risk_max', '2',
  '00000000-0000-4000-8000-00000000a001') $$, 'the same request again changes nothing');
select is((select count(*)::integer from public.audit_log where action = 'academy.lesson.task'), 1,
  'the change is in the audit log once');
select throws_ok($$ select public.admin_set_lesson_task(pg_temp.id('l2'), 'risk_max', '2',
  '00000000-0000-4000-8000-00000000a001') $$, '22023', null, 'a request id is not reused for another lesson');
select public.admin_set_lesson_task(pg_temp.id('l2'), 'positions_closed', '2', gen_random_uuid());

-- The subscriber -------------------------------------------------------------------------------

select is(pg_temp.task(pg_temp.u('d1'), pg_temp.id('l3')), null, 'a lesson without a task shows none');

-- d1 opens a position whose stop loss risks 4% of the balance (80 is 20.05 under the price).
insert into p values ('risky', pg_temp.open(pg_temp.u('d1'), 'buy', 2, '80'));
select is(round(private.demo_position_risk(pg_temp.id('risky')), 2), 4.01,
  'the risk is the loss at the stop loss over the whole balance');
select is(pg_temp.task(pg_temp.u('d1'), pg_temp.id('l1')) - 'started_at',
  '{"template": "risk_max", "value": "2", "progress": "0", "goal": "1", "completed_at": null}'::jsonb,
  'seeing the task starts it; a 4% stop loss does not do it');

-- A position opened before the lesson was first seen does not count.
insert into p values ('early', pg_temp.open(pg_temp.u('e1'), 'buy', 2, '99'));
select pg_temp.age(pg_temp.id('early'), 30);
select is(pg_temp.task(pg_temp.u('e1'), pg_temp.id('l1')) ->> 'progress', '0',
  'only what happens after the first opening counts');

-- d1 opens one with a stop loss at 99: it risks about 0.2%.
select pg_temp.open(pg_temp.u('d1'), 'buy', 2, '99');
select is(pg_temp.task(pg_temp.u('d1'), pg_temp.id('l1')) ->> 'progress', '1', 'a 0.2% stop loss does it');
select isnt((select completed_at from public.academy_task_progress
  where user_id = pg_temp.u('d1') and lesson_id = pg_temp.id('l1')), null, 'the task is recorded as done');
select is((select payload ->> 'title_en' from public.notification_outbox
  where user_id = pg_temp.u('d1') and event = 'academy.task_done'), 'Lesson 1', 'a notification says so');
select is((select count(*)::integer from public.academy_progress where user_id = pg_temp.u('d1')), 0,
  'the task does not finish the lesson; the lesson is finished by itself');

-- The admin changes lesson 1's task: what was done stays as it was done.
select pg_temp.owner();
select public.admin_set_lesson_task(pg_temp.id('l1'), 'sl_and_tp', null, gen_random_uuid());
select is(pg_temp.task(pg_temp.u('d1'), pg_temp.id('l1')) ->> 'template', 'risk_max',
  'a done task keeps the task it was done with');
select is(pg_temp.task(pg_temp.u('e1'), pg_temp.id('l1')) ->> 'template', 'sl_and_tp',
  'a task not done yet follows the admin''s change');

-- The minute job finds e1's new position with both levels.
select pg_temp.open(pg_temp.u('e1'), 'sell', 2, '101', '95');
select is(private.run_lesson_tasks(), 1, 'the minute job checks the one task still waiting');
select isnt((select completed_at from public.academy_task_progress
  where user_id = pg_temp.u('e1') and lesson_id = pg_temp.id('l1')), null, 'and records it as done');
select pg_temp.owner();
select is(public.admin_lesson_task(pg_temp.id('l1')) - 'value',
  '{"template": "sl_and_tp", "started": 2, "completed": 2}'::jsonb, 'the admin sees how many started and finished');

select throws_ok($$ update public.academy_task_progress set completed_at = now() where user_id = pg_temp.u('d1') $$,
  '23001', null, 'a done task never changes');
select throws_ok($$ delete from public.academy_lessons where id = pg_temp.id('l1') $$,
  'PT409', null, 'a lesson whose task someone started is not deleted');

-- Counting closed positions, lesson 2 --------------------------------------------------------------

select is(pg_temp.task(pg_temp.u('f1'), pg_temp.id('l2')) ->> 'goal', '2', 'lesson 2 asks for two closed positions');
insert into p values ('f_a', pg_temp.open(pg_temp.u('f1'), 'buy'));
select pg_temp.close(pg_temp.u('f1'), pg_temp.id('f_a'));
select is(pg_temp.task(pg_temp.u('f1'), pg_temp.id('l2')) ->> 'progress', '1', 'one of two is done');
select is_empty($$ select * from private.demo_problems() $$, 'the demo balances still match their history');
-- A position of the competition account does not count.
insert into p values ('f_b', pg_temp.open(pg_temp.u('f1'), 'buy'));
select pg_temp.close(pg_temp.u('f1'), pg_temp.id('f_b'));
set local session_replication_role = replica;
update public.demo_positions set competition_entry_id = 424242 where id = pg_temp.id('f_b');
set local session_replication_role = origin;
select is(pg_temp.task(pg_temp.u('f1'), pg_temp.id('l2')) ->> 'progress', '1',
  'a position of the competition account never counts');
insert into p values ('f_c', pg_temp.open(pg_temp.u('f1'), 'sell', 2, '120'));
select pg_temp.close(pg_temp.u('f1'), pg_temp.id('f_c'), '100', '90');
select is(pg_temp.task(pg_temp.u('f1'), pg_temp.id('l2')) ->> 'completed_at' is not null, true,
  'the second closed position does it');

-- Every template, from the own demo account ----------------------------------------------------------

select is(pg_temp.progress(pg_temp.u('f1'), 'positions_closed', 2, '10 minutes'), 0::numeric,
  'with a least holding time, positions closed at once do not count');
select pg_temp.age(pg_temp.id('f_a'), 20);
select is(pg_temp.progress(pg_temp.u('f1'), 'positions_closed', 2, '10 minutes'), 1::numeric,
  'a position held long enough counts');
select is(pg_temp.progress(pg_temp.u('f1'), 'positions_closed_sl', 1), 1::numeric,
  'only the position with a stop loss counts as closed with a stop loss');
-- f_c sold at 99.95 and bought back near 90: about +20 over the 1,000 start.
select is(pg_temp.progress(pg_temp.u('f1'), 'return_min', 1) > 1, true,
  'the return is the closed results over the starting balance');

insert into p values ('g_a', pg_temp.open(pg_temp.u('g1'), 'buy', 5, '98', '103'));
select is(array[pg_temp.progress(pg_temp.u('g1'), 'reward_risk_min', 1), pg_temp.progress(pg_temp.u('g1'), 'reward_risk_min', 2)],
  array[1, 0]::numeric[], 'a target 2.95 away over a stop 2.05 away is better than 1 to 1, not 1 to 2');
select is(array[pg_temp.progress(pg_temp.u('g1'), 'leverage_max', 5), pg_temp.progress(pg_temp.u('g1'), 'leverage_max', 4)],
  array[1, 0]::numeric[], 'leverage 5 is within 5, not within 4');
select is(pg_temp.progress(pg_temp.u('g1'), 'partial_close'), 0::numeric, 'nothing is closed yet');
select pg_temp.close(pg_temp.u('g1'), pg_temp.id('g_a'), '50');
select is(pg_temp.progress(pg_temp.u('g1'), 'partial_close'), 1::numeric, 'closing half is a partial close');
select is(pg_temp.progress(pg_temp.u('e1'), 'partial_close'), 0::numeric, 'a position not closed is not one');

select public.demo_place_order(pg_temp.u('g1'), 'BTC/USDT', 'buy', 'limit', '90', '100', 2, null, null, '100',
  gen_random_uuid());
select is(pg_temp.progress(pg_temp.u('g1'), 'pending_order'), 1::numeric, 'a pending order placed');

set local session_replication_role = replica;
insert into public.demo_auto_participation (user_id, enabled, percent, enabled_at)
values (pg_temp.u('g1'), true, 10, now());
insert into public.demo_participations (trade_id, user_id, amount, source, fee_percent, status, settled_at)
values (999001, pg_temp.u('g1'), 10, 'auto', 15, 'active', null),
       (999002, pg_temp.u('g1'), 10, 'auto', 15, 'refunded', now());
insert into public.competition_entries (competition_id, user_id, available, in_trades)
values (999003, pg_temp.u('g1'), 1000, 0);
set local session_replication_role = origin;
select is(pg_temp.progress(pg_temp.u('g1'), 'demo_auto_on'), 1::numeric, 'demo auto-participation switched on');
select is(pg_temp.progress(pg_temp.u('g1'), 'demo_trades_joined'), 1::numeric,
  'a manager trade joined in the demo counts; a cancelled one does not');
select is(pg_temp.progress(pg_temp.u('g1'), 'competition_joined'), 1::numeric, 'a competition joined');

select * from finish();
rollback;
