begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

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
  select md5('demo-challenge-' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

-- Opens a BTC/USDT position at 100 for a person, as the Edge Function would.
create function pg_temp.open(p_user uuid, p_sl text default null)
returns bigint language sql as $$
  select public.demo_open_position(p_user, 'BTC/USDT', 'buy', '100', 2, p_sl, null, '100', gen_random_uuid())
$$;
create function pg_temp.close(p_user uuid, p_position bigint, p_price text)
returns bigint language sql as $$
  select public.demo_close_position(p_user, p_position, 'BTC/USDT', '100', p_price, gen_random_uuid())
$$;

-- Moves a position's opening back, as if it was opened that long ago.
create function pg_temp.age(p_position bigint, p_minutes integer) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update public.demo_positions set opened_at = opened_at - make_interval(mins => p_minutes),
    levels_at = levels_at - make_interval(mins => p_minutes)
  where id = p_position;
  set local session_replication_role = origin;
end;
$$;

-- A template's progress in a challenge window of the last day.
create function pg_temp.progress(p_user uuid, p_template text) returns integer language sql as $$
  select private.challenge_task_progress(p_user, p_template, now() - interval '1 day', now())
$$;

-- A draft challenge with the given tasks.
create function pg_temp.body(p_tasks jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'title_ar', 'تحدي التجريبي', 'title_en', 'Demo challenge', 'icon', 'target',
    'starts_at', (now() - interval '1 day')::text, 'ends_at', (now() + interval '6 days')::text,
    'reward', '10', 'segment', 'everyone', 'max_winners', '3', 'budget', '', 'repeat', 'none',
    'tasks', p_tasks)
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

insert into auth.users (id, email)
select pg_temp.u(n), n || '@example.test' from unnest(array['d1', 'd2']) n;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.kyc_status (user_id, status)
select pg_temp.u(n), 'approved' from unnest(array['d1', 'd2']) n;

-- The demo opens with 1,000 and BTC/USDT at 0.1% spread; the holding time is not set yet.
select pg_temp.owner();
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('demo.starting_balance', '"1000"', now(), 'Test values', gen_random_uuid()),
  ('demo.reset_period', '"P7D"', now(), 'Test values', gen_random_uuid()),
  ('demo.performance_fee', '"15"', now(), 'Test values', gen_random_uuid()),
  ('demo.stop_out_percent', '"50"', now(), 'Test values', gen_random_uuid()),
  ('demo.max_open_positions', '"20"', now(), 'Test values', gen_random_uuid()),
  ('demo.pending_order_days', '"5"', now(), 'Test values', gen_random_uuid());
select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid());

-- Who may call what ---------------------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.get_demo_challenge_rules()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_demo_challenge_rules()', 'EXECUTE')
  and not has_function_privilege('authenticated',
    'private.demo_challenge_progress(uuid, text, timestamptz, timestamptz)', 'EXECUTE'),
  'signed-in users read the rule; nobody runs the progress check directly'
);

-- Closed until the admin sets the holding time ----------------------------------------------------

select pg_temp.as_user(pg_temp.u('d1'));
select is(public.get_demo_challenge_rules(), '{"hold_minutes": null}'::jsonb,
  'the card knows no holding time yet');
select pg_temp.owner();
select throws_ok($$ select public.admin_save_challenge(null, pg_temp.body(jsonb_build_array(
  jsonb_build_object('template', 'demo_positions_closed', 'target', 2))), gen_random_uuid()) $$,
  'PT503', null, 'no challenge takes a demo task before the holding time is set');

-- d1 closes a position with a stop loss at once, then it is as if it was held 10 minutes.
insert into p values ('p1', pg_temp.open(pg_temp.u('d1'), '90'));
select pg_temp.close(pg_temp.u('d1'), pg_temp.id('p1'), '101');
select pg_temp.age(pg_temp.id('p1'), 10);
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed'), 0,
  'demo tasks make no progress before the holding time is set');

-- The admin sets 5 minutes ------------------------------------------------------------------------

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('demo.challenge_min_hold_minutes', '"5"', now(), 'Test values', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('d1'));
select is(public.get_demo_challenge_rules(), '{"hold_minutes": 5}'::jsonb, 'the card shows 5 minutes');

select pg_temp.owner();
select throws_ok($$ select public.admin_save_challenge(null, pg_temp.body(jsonb_build_array(
  jsonb_build_object('template', 'competition_joined', 'target', 2))), gen_random_uuid()) $$,
  '22023', null, 'joining a competition is done once');
select lives_ok($$ select public.admin_save_challenge(null, pg_temp.body(jsonb_build_array(
  jsonb_build_object('template', 'demo_positions_closed', 'target', 2),
  jsonb_build_object('template', 'demo_positions_closed_sl', 'target', 1),
  jsonb_build_object('template', 'demo_return_min', 'target', 1),
  jsonb_build_object('template', 'demo_trades_joined', 'target', 3),
  jsonb_build_object('template', 'competition_joined', 'target', 1))), gen_random_uuid()) $$,
  'a draft takes all five demo tasks');

-- Progress ---------------------------------------------------------------------------------------

select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed'), 1, 'a position held 10 minutes counts');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed_sl'), 1, 'it had a stop loss');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_return_min'), 0,
  'about 0.18% is rounded down to 0%');

insert into p values ('p2', pg_temp.open(pg_temp.u('d1')));
select pg_temp.close(pg_temp.u('d1'), pg_temp.id('p2'), '106');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed'), 1,
  'a position closed at once does not count');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_return_min'), 0, 'nor does its result');

insert into p values ('p3', pg_temp.open(pg_temp.u('d1')));
select pg_temp.age(pg_temp.id('p3'), 6);
select pg_temp.close(pg_temp.u('d1'), pg_temp.id('p3'), '106');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed'), 2, 'one held 6 minutes counts');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_positions_closed_sl'), 1, 'it had no stop loss');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_return_min'), 1, 'about 1.36% is 1%');
select is(pg_temp.progress(pg_temp.u('d1'), 'demo_trades_joined'), 0, 'd1 joined no manager trade');
select is(pg_temp.progress(pg_temp.u('d1'), 'competition_joined'), 0, 'nor a competition');

-- d2 loses: a loss is no progress, never less than none.
insert into p values ('q1', pg_temp.open(pg_temp.u('d2')));
select pg_temp.age(pg_temp.id('q1'), 10);
select pg_temp.close(pg_temp.u('d2'), pg_temp.id('q1'), '90');
select is(pg_temp.progress(pg_temp.u('d2'), 'demo_return_min'), 0, 'a loss shows 0%, not less');

-- The prize ---------------------------------------------------------------------------------------

select pg_temp.owner();
select public.admin_set_marketing_budget('100', gen_random_uuid());
select set_config('test.c', public.admin_save_challenge(null, pg_temp.body(jsonb_build_array(
  jsonb_build_object('template', 'demo_positions_closed', 'target', 2))), gen_random_uuid())::text, true);
select public.admin_set_challenge_status(current_setting('test.c')::bigint, 'publish', null, gen_random_uuid());
select private.run_challenge_payouts();
select is((select status from public.challenge_prizes
  where challenge_id = current_setting('test.c')::bigint and user_id = pg_temp.u('d1')), 'paid',
  'd1 closed two positions held long enough and is paid from the marketing budget');
select ok(not exists (select 1 from public.challenge_prizes
  where challenge_id = current_setting('test.c')::bigint and user_id = pg_temp.u('d2')),
  'd2 closed one and is not');
select pg_temp.as_user(pg_temp.u('d1'));
select is((select tasks -> 0 ->> 'progress' from public.get_my_challenges()
  where id = current_setting('test.c')::bigint), '2', 'd1''s card shows 2 of 2');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after the prize');

select * from finish();
rollback;
