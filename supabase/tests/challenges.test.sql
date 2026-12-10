begin;

create extension if not exists pgtap with schema extensions;

select plan(30);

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
  select ('00000000-0000-4000-8000-0000000004' || name)::uuid
$$;

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

-- A challenge as the admin's form sends it; o overrides fields.
create function pg_temp.body(o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'title_ar', 'تحدي الإطلاق', 'title_en', 'Launch challenge',
    'description_ar', 'وصف', 'description_en', 'About it', 'icon', 'trophy',
    'starts_at', (now() - interval '1 day')::text, 'ends_at', (now() + interval '6 days')::text,
    'reward', '10', 'segment', 'everyone', 'max_winners', '50', 'budget', '', 'repeat', 'none',
    'tasks', jsonb_build_array(
      jsonb_build_object('template', 'auto_participation_on', 'target', 1),
      jsonb_build_object('template', 'invite_active', 'target', 2))
  ) || o
$$;

create function pg_temp.save(p_body jsonb, p_id bigint default null, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_challenge(p_id, p_body, p_request);
end;
$$;

create function pg_temp.act(p_id bigint, p_action text, p_reason text default null, p_fresh boolean default true)
returns void language plpgsql as $$
begin
  perform pg_temp.owner(p_fresh);
  perform public.admin_set_challenge_status(p_id, p_action, p_reason, gen_random_uuid());
end;
$$;

create function pg_temp.mine(p_user uuid)
returns table (id bigint, state text, tasks jsonb) language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select c.id, c.state, c.tasks from public.get_my_challenges() c;
end;
$$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- The trades of these tests, by name, as in the trade-close tests.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.new_trade(p_name text) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
    '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;
create function pg_temp.put(p_user uuid, p_name text, p_amount text) returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  select t.id, p_user, p_amount::numeric, private.post_transaction(
    'trade_join', 'test-join:' || t.id || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week()
  from t where t.name = p_name;
$$;

-- a takes part; r1, r2, r3 came through a's link; d has deposited; x is not an admin.
insert into auth.users (id, email) values
  (pg_temp.u('01'), 'a@example.test'), (pg_temp.u('11'), 'r1@example.test'),
  (pg_temp.u('12'), 'r2@example.test'), (pg_temp.u('13'), 'r3@example.test'),
  (pg_temp.u('21'), 'd@example.test'), (pg_temp.u('31'), 'x@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.max_trade_size', '"100000"', now(), 'Test values', gen_random_uuid());
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select s.key,
  case s.value_type
    when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
    when 'integer' then '"5"'::jsonb
    when 'duration' then '"PT15M"'::jsonb
  end,
  now(), 'Test values', gen_random_uuid()
from public.settings s
where s.key in (select private.missing_settings('trades'));

select pg_temp.fund(pg_temp.u('11'), '100');
select pg_temp.fund(pg_temp.u('12'), '100');
select pg_temp.fund(pg_temp.u('21'), '100');
select pg_temp.as_user(pg_temp.u('11'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('01')));
select pg_temp.as_user(pg_temp.u('12'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('01')));
select pg_temp.as_user(pg_temp.u('13'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('01')));

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.admin_save_challenge(bigint, jsonb, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_challenges()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_challenges()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_save_challenge(bigint, jsonb, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.challenge_task_progress(uuid, text, timestamptz, timestamptz)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.challenges', 'SELECT')
    and not has_table_privilege('authenticated', 'public.challenge_tasks', 'SELECT'),
  'signed-in users go through the functions; nobody reads the tables'
);
select pg_temp.as_user(pg_temp.u('31'));
select throws_ok($$ select public.admin_save_challenge(null, pg_temp.body(), gen_random_uuid()) $$,
  '42501', 'Permission required: challenges.manage', 'only an admin builds challenges');
select throws_ok($$ select * from public.admin_list_challenges() $$,
  '42501', 'Permission required: challenges.manage', 'only an admin lists them');
select set_config('request.jwt.claims', '', true);
select throws_ok($$ select * from public.get_my_challenges() $$, '42501', 'Sign in first',
  'a visitor has no challenges');

-- Drafts and their rules.

select throws_ok($$ select pg_temp.save(pg_temp.body('{"tasks": []}')) $$, '22023',
  'A challenge has one to five tasks', 'a challenge needs a task');
select throws_ok(
  $$ select pg_temp.save(pg_temp.body(jsonb_build_object('tasks', jsonb_build_array(
       jsonb_build_object('template', 'invite_active', 'target', 1),
       jsonb_build_object('template', 'invite_active', 'target', 2))))) $$,
  '22023', 'Each task template is used once', 'a template is used once');
select throws_ok(
  $$ select pg_temp.save(pg_temp.body(jsonb_build_object('tasks', jsonb_build_array(
       jsonb_build_object('template', 'kyc_approved', 'target', 3))))) $$,
  '22023', null, 'a switch has a target of one');
select throws_ok(
  $$ select pg_temp.save(pg_temp.body(jsonb_build_object('tasks', jsonb_build_array(
       jsonb_build_object('template', 'real_trades', 'target', 3))))) $$,
  '22023', null, 'no task rewards joining real trades');
select throws_ok(
  $$ select pg_temp.save(pg_temp.body(jsonb_build_object('ends_at', (now() - interval '2 days')::text))) $$,
  '22023', null, 'it ends after it starts');
select throws_ok($$ select pg_temp.save(pg_temp.body('{"max_winners": "", "budget": ""}')) $$,
  '22023', null, 'a maximum of winners or a budget caps every challenge');
select throws_ok($$ select pg_temp.save(pg_temp.body('{"budget": "5"}')) $$,
  '22023', null, 'a budget pays at least one prize');
select throws_ok($$ select pg_temp.save(pg_temp.body('{"reward": "0"}')) $$,
  '22023', null, 'the prize is above zero');
select throws_ok($$ select pg_temp.save(pg_temp.body('{"segment": "level"}')) $$,
  '22023', null, 'a level segment names the level');

select set_config('test.request', gen_random_uuid()::text, true);
select set_config('test.c1', pg_temp.save(pg_temp.body(), null, current_setting('test.request')::uuid)::text, true);
select is(pg_temp.save(pg_temp.body(), null, current_setting('test.request')::uuid),
  current_setting('test.c1')::bigint, 'the same request saves once');
select is((select count(*)::integer from public.challenges), 1, 'one challenge exists');
select is(pg_temp.save(pg_temp.body('{"reward": "12.5"}'), current_setting('test.c1')::bigint),
  current_setting('test.c1')::bigint, 'a draft can be changed');
select is((select reward from public.challenges where id = current_setting('test.c1')::bigint),
  12.5::numeric(20, 6), 'with the new prize');
select is((select count(*)::integer from public.audit_log where target_type = 'challenge'), 2,
  'both saves are in the audit log');

-- Publishing.

select throws_ok($$ select pg_temp.act(current_setting('test.c1')::bigint, 'publish', null, false) $$,
  '42501', 'A fresh two-factor code is required', 'publishing needs a fresh code');
select throws_ok($$ select pg_temp.act(current_setting('test.c1')::bigint, 'publish') $$,
  'PT503', null, 'nothing is published while the marketing budget is empty');
select is_empty($$ select * from pg_temp.mine(pg_temp.u('01')) $$, 'users see no draft');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('marketing.monthly_budget', '"2000"', now(), 'Test values', gen_random_uuid());
select lives_ok($$ select pg_temp.act(current_setting('test.c1')::bigint, 'publish') $$,
  'with a budget it is published');
select throws_ok($$ select pg_temp.save(pg_temp.body(), current_setting('test.c1')::bigint) $$,
  'PT409', 'Only a draft can be changed', 'a published challenge is never rewritten');

-- Progress: only activity inside the window counts.

-- a switched auto-participation on now; r1 joined a trade now, r2 joined but long before;
-- r3 never traded.
insert into public.auto_participation (user_id, enabled, percent, enabled_at)
values (pg_temp.u('01'), true, 10, now());
select pg_temp.new_trade('w');
select pg_temp.put(pg_temp.u('11'), 'w', '50');
select pg_temp.put(pg_temp.u('12'), 'w', '50');
alter table public.trade_participations disable trigger user;
update public.trade_participations set joined_at = now() - interval '3 days' where user_id = pg_temp.u('12');
alter table public.trade_participations enable trigger user;

select results_eq(
  $$ select state, tasks from pg_temp.mine(pg_temp.u('01')) $$,
  $$ values ('active'::text, jsonb_build_array(
       jsonb_build_object('template', 'auto_participation_on', 'target', 1, 'progress', 1),
       jsonb_build_object('template', 'invite_active', 'target', 2, 'progress', 1))) $$,
  'a switched it on in the window, and one of three invited members traded in it'
);
select results_eq(
  $$ select tasks -> 0 -> 'progress' from pg_temp.mine(pg_temp.u('31')) $$,
  $$ values ('0'::jsonb) $$,
  'someone who did nothing has no progress'
);

-- Segments.

select set_config('test.c2', pg_temp.save(pg_temp.body('{"segment": "non_depositors"}'))::text, true);
select pg_temp.act(current_setting('test.c2')::bigint, 'publish');
select is((select count(*)::integer from pg_temp.mine(pg_temp.u('21')) where id = current_setting('test.c2')::bigint), 0,
  'a challenge for non-depositors is hidden from someone who deposited');
select is((select count(*)::integer from pg_temp.mine(pg_temp.u('31')) where id = current_setting('test.c2')::bigint), 1,
  'and shown to someone who never did');

-- Pause, resume, cancel.

select pg_temp.act(current_setting('test.c1')::bigint, 'pause', null, false);
select is((select state from pg_temp.mine(pg_temp.u('01')) where id = current_setting('test.c1')::bigint), 'paused',
  'a paused challenge says so');
select throws_ok($$ select pg_temp.act(current_setting('test.c1')::bigint, 'cancel', null, false) $$,
  '22023', 'Say why the challenge is cancelled', 'cancelling a published challenge needs a reason');
select pg_temp.act(current_setting('test.c1')::bigint, 'cancel', 'Wrong prize typed', false);
select is((select count(*)::integer from pg_temp.mine(pg_temp.u('01')) where id = current_setting('test.c1')::bigint), 0,
  'a cancelled challenge disappears');

select * from finish();
rollback;
