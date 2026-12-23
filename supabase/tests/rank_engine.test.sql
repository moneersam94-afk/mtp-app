begin;

create extension if not exists pgtap with schema extensions;

select plan(58);

-- The owner's seven days are taken away inside this test, so the empty case is tested first.
alter table public.setting_versions disable trigger user;
delete from public.setting_versions where setting_key = 'ranks.downgrade_notice';
alter table public.setting_versions enable trigger user;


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

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000004' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000004f0', 'aal2', 10) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.refer(p_user uuid, p_referrer uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.settle_referral((select referral_code from public.profiles where id = p_referrer));
end;
$$;

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;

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

-- A participation written directly, as in the trade-close tests.
create function pg_temp.put(p_user uuid, p_name text, p_amount text, p_fee numeric default 15)
returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (pg_temp.id(p_name), p_user, p_amount::numeric, private.post_transaction(
    'trade_join', 'test-join:' || pg_temp.id(p_name) || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', p_fee, true, private.quota_week());
$$;

create function pg_temp.close(p_name text, p_percent text) returns integer language plpgsql as $$
begin
  perform pg_temp.owner();
  perform public.mark_trade_executed(pg_temp.id(p_name), gen_random_uuid());
  return public.close_trade(pg_temp.id(p_name), p_percent, null, null, null, null, gen_random_uuid());
end;
$$;

create function pg_temp.line(p_user uuid, p_name text) returns public.trade_settlement_lines language sql as $$
  select * from public.trade_settlement_lines
  where user_id = p_user and trade_id = pg_temp.id(p_name) order by version desc limit 1
$$;

create function pg_temp.counts(p_user uuid, p_at timestamptz default now()) returns text language sql as $$
  select row(direct_active, second_active)::text from private.team_active_counts(p_user, p_at)
$$;

create function pg_temp.changes(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(kind || ':' || from_rank || '>' || to_rank, ',' order by id), '')
  from public.rank_changes where user_id = p_user
$$;

create function pg_temp.events(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(event, ',' order by id), '')
  from public.notification_outbox where user_id = p_user and event like 'rank.%'
$$;

-- x invited r; r invited d1, d2 and d3; d1 invited s1. For r, d1 to d3 are the first
-- generation and s1 the second; for x, r is the first and d1 to d3 the second.
insert into auth.users (id, email) values
  (pg_temp.u('01'), 'r@example.test'), (pg_temp.u('02'), 'x@example.test'),
  (pg_temp.u('11'), 'd1@example.test'), (pg_temp.u('12'), 'd2@example.test'),
  (pg_temp.u('13'), 'd3@example.test'), (pg_temp.u('21'), 's1@example.test'),
  ('00000000-0000-4000-8000-0000000004f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000004f0', 'Test owner');

-- Trades open: every setting they need gets a value, the trade size limit a large one.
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

-- Small teams for the tests: Ambassador 2 direct, Gold Ambassador 3 direct and 1 second,
-- Partner 4 and 2. The shares stay the approved ones.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('ranks.ambassador.direct_active', '"2"', now(), 'Test values', gen_random_uuid()),
  ('ranks.gold_ambassador.direct_active', '"3"', now(), 'Test values', gen_random_uuid()),
  ('ranks.gold_ambassador.gen2_active', '"1"', now(), 'Test values', gen_random_uuid()),
  ('ranks.partner.direct_active', '"4"', now(), 'Test values', gen_random_uuid()),
  ('ranks.partner.gen2_active', '"2"', now(), 'Test values', gen_random_uuid());

select pg_temp.fund(pg_temp.u('11'), '2000');
select pg_temp.fund(pg_temp.u('12'), '2000');
select pg_temp.fund(pg_temp.u('13'), '2000');
select pg_temp.fund(pg_temp.u('21'), '2000');
select pg_temp.refer(pg_temp.u('01'), pg_temp.u('02'));
select pg_temp.refer(pg_temp.u('11'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('12'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('13'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('21'), pg_temp.u('11'));

-- What exists.

select ok(
  has_function_privilege('authenticated', 'public.get_my_rank()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_user_rank_pin(uuid, text, timestamptz, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_referral_rewards_suspended(uuid, boolean, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_rank()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.refresh_user_rank(uuid, timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.run_rank_checks(timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.referral_share(uuid, integer)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.user_ranks', 'SELECT')
    and not has_table_privilege('authenticated', 'public.rank_changes', 'SELECT'),
  'users call the three functions; nobody reads the tables or runs the engine directly'
);

-- The thresholds.

select is(private.rank_for_counts(0, 0), 'member', 'no active members: Member');
select is(private.rank_for_counts(1, 5), 'member', 'one active direct referee is not enough');
select is(private.rank_for_counts(2, 0), 'ambassador', 'reaching the direct count is enough for Ambassador');
select is(private.rank_for_counts(3, 0), 'ambassador', 'Gold Ambassador also needs active second-generation members');
select is(private.rank_for_counts(3, 1), 'gold_ambassador', 'both counts reached: Gold Ambassador');
select is(private.rank_for_counts(4, 2), 'partner', 'Partner starts at its counts');

-- Counting active members.

select is(pg_temp.counts(pg_temp.u('01')), '(0,0)', 'referees who never joined a trade are not active');
select is(private.user_rank(pg_temp.u('01')), 'member', 'and the referrer is a Member');

select pg_temp.new_trade('a');
select pg_temp.put(pg_temp.u('11'), 'a', '10');
select is(pg_temp.counts(pg_temp.u('01')), '(1,0)', 'a direct referee who joined a real trade is active');
select is(private.user_rank(pg_temp.u('01')), 'member', 'one active member is not a rank yet');

-- Upgrade: at once, recorded once.

select pg_temp.put(pg_temp.u('12'), 'a', '10');
select is(private.user_rank(pg_temp.u('01')), 'ambassador', 'the second active member lifts the rank at once');
select is(pg_temp.changes(pg_temp.u('01')), 'upgrade:member>ambassador', 'the join records the upgrade');
select is(pg_temp.events(pg_temp.u('01')), 'rank.upgraded', 'the referrer is told');
select is(
  (select payload ->> 'rank' from public.notification_outbox
   where user_id = pg_temp.u('01') and event = 'rank.upgraded'),
  'ambassador', 'the notice names the new rank');
select is(pg_temp.counts(pg_temp.u('02')), '(0,2)', 'for x they are the second generation');
select is(private.user_rank(pg_temp.u('02')), 'member', 'second-generation members alone make no Ambassador');

select pg_temp.put(pg_temp.u('21'), 'a', '10');
select pg_temp.put(pg_temp.u('13'), 'a', '10');
select is(pg_temp.counts(pg_temp.u('01')), '(3,1)', 'three direct and one second-generation member are active');
select is(pg_temp.changes(pg_temp.u('01')), 'upgrade:member>ambassador,upgrade:ambassador>gold_ambassador',
  'the second upgrade is recorded too');
select private.refresh_user_rank(pg_temp.u('01'));
select is(pg_temp.changes(pg_temp.u('01')) || '|' || pg_temp.events(pg_temp.u('01')),
  'upgrade:member>ambassador,upgrade:ambassador>gold_ambassador|rank.upgraded,rank.upgraded',
  'checking again changes nothing');
select is(pg_temp.counts(pg_temp.u('01'), now() + interval '31 days'), '(0,0)',
  'after the active window nobody counts');
select is(pg_temp.counts(pg_temp.u('01'), now() - interval '1 hour'), '(0,0)',
  'nor before they joined');

-- Shares by rank, once referral rewards are on.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('referral.enabled', 'true', now(), 'Test', gen_random_uuid());
select pg_temp.new_trade('z');
select pg_temp.put(pg_temp.u('11'), 'z', '1000', 10);
select is(pg_temp.close('z', '10'), 1, 'a referee''s trade closes');
select is(
  (select row(first_user = pg_temp.u('01'), first_percent, first_amount,
     second_user = pg_temp.u('02'), second_percent, second_amount)::text
   from pg_temp.line(pg_temp.u('11'), 'z')),
  '(t,20.00,2.000000,t,5.00,0.500000)',
  'each referrer is paid at their own rank: Gold Ambassador 20% of the 10 fee, Member 5%');

-- Suspending one referrer's rewards.

select pg_temp.sign_in(pg_temp.u('01'), 'aal2', 10);
select throws_ok(
  $$ select public.set_referral_rewards_suspended(pg_temp.u('02'), true, 'Not mine', gen_random_uuid()) $$,
  '42501', null, 'a subscriber cannot suspend rewards');
select pg_temp.owner();
select throws_ok(
  $$ select public.set_referral_rewards_suspended(pg_temp.u('02'), true, ' ', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'a suspension needs a reason');
select public.set_referral_rewards_suspended(pg_temp.u('02'), true, 'Shared device with a referee',
  '00000000-0000-4000-8000-00000000b001');
select is(
  public.set_referral_rewards_suspended(pg_temp.u('02'), true, 'Shared device with a referee',
    '00000000-0000-4000-8000-00000000b001'),
  (select id from public.rank_changes where request_id = '00000000-0000-4000-8000-00000000b001'),
  'the same request again returns the first result');
select throws_ok(
  $$ select public.set_referral_rewards_suspended(pg_temp.u('02'), true, 'Again', gen_random_uuid()) $$,
  'PT409', 'The rewards are already suspended', 'there is nothing to suspend twice');
select is(private.referral_share(pg_temp.u('02'), 2), 0::numeric, 'a suspended referrer has no share');
select is(private.referral_share(pg_temp.u('01'), 1), 20::numeric, 'the others keep theirs');
select ok(exists (
  select 1 from public.audit_log
  where action = 'referral.rewards_suspend' and target_id = pg_temp.u('02')::text
    and reason = 'Shared device with a referee'),
  'the suspension is in the audit log with its reason');

select pg_temp.new_trade('y');
select pg_temp.put(pg_temp.u('12'), 'y', '1000', 10);
select is(pg_temp.close('y', '10'), 1, 'the next trade closes');
select is(
  (select row(first_amount, second_user = pg_temp.u('02'), second_percent, second_amount)::text
   from pg_temp.line(pg_temp.u('12'), 'y')),
  '(2.000000,t,0.00,0.000000)',
  'the suspended referrer gets nothing and the share stays with the platform; nobody else gets it');
select is(
  (select count(*)::integer from public.notification_outbox where user_id = pg_temp.u('02') and event = 'referral.share'),
  1, 'the suspended referrer is told of no new share');

select public.set_referral_rewards_suspended(pg_temp.u('02'), false, 'Reviewed: unrelated accounts',
  gen_random_uuid());
select is(private.referral_share(pg_temp.u('02'), 2), 5::numeric, 'resuming brings the share back');
select is(pg_temp.changes(pg_temp.u('02')), 'suspend:member>member,resume:member>member',
  'both are in the history');

-- Pins.

select throws_ok(
  $$ select public.set_user_rank_pin(pg_temp.u('02'), 'emperor', null, 'Agreement', gen_random_uuid()) $$,
  '22023', 'Unknown rank: emperor', 'only the four ranks can be pinned');
select public.set_user_rank_pin(pg_temp.u('02'), 'partner', null, 'Partner agreement',
  '00000000-0000-4000-8000-00000000b002');
select is(private.user_rank(pg_temp.u('02')), 'partner', 'a pinned rank replaces the computed one');
select is(private.referral_share(pg_temp.u('02'), 2), 10::numeric, 'and pays its shares');
select ok(exists (
  select 1 from public.audit_log
  where action = 'rank.pin' and target_id = pg_temp.u('02')::text and reason = 'Partner agreement'),
  'the pin is in the audit log with its reason');
select public.set_user_rank_pin(pg_temp.u('02'), null, null, 'Agreement ended', gen_random_uuid());
select is(private.user_rank(pg_temp.u('02')), 'member', 'lifting the pin returns to the computed rank');
select throws_ok(
  $$ select public.set_user_rank_pin(pg_temp.u('02'), null, null, 'Again', gen_random_uuid()) $$,
  'PT409', 'This account has no pinned rank', 'there is nothing to lift twice');
select is(pg_temp.changes(pg_temp.u('02')),
  'suspend:member>member,resume:member>member,pin:member>partner,unpin:partner>member',
  'every change is in the history');

-- What the referrer sees.

select pg_temp.as_user(pg_temp.u('01'));
select is(
  (select row(team_rank, direct_active, second_active, next_rank, next_direct_active, next_second_active,
     pinned, downgrade_to, downgrade_at, rewards_suspended)::text from public.get_my_rank()),
  '(gold_ambassador,3,1,partner,4,2,f,,,f)', 'the referrer sees the rank, the counts and the way up');
select is((select team_rank from public.get_my_team()), 'gold_ambassador', 'the Team screen shows the real rank');
select pg_temp.sign_out();
select throws_ok($$ select * from public.get_my_rank() $$, '42501', null, 'a visitor has no rank');

-- Downgrade: never while the notice is not set, then after the grace and the notice.

select is(private.refresh_user_rank(pg_temp.u('01'), now() + interval '40 days'), 'gold_ambassador',
  'with nobody active, the rank stays while no notice period is set');
select is((select below_since from public.user_ranks where user_id = pg_temp.u('01')),
  now() + interval '40 days', 'the first check below the rank starts the count');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('ranks.downgrade_notice', '"P3D"', now(), 'Test value', gen_random_uuid());

select is(
  private.refresh_user_rank(pg_temp.u('01'), now() + interval '40 days' + interval '1 month' - interval '3 days'),
  'gold_ambassador', 'a notice period before the grace ends, the referrer is told');
select is(
  (select (payload ->> 'downgrade_at')::timestamptz from public.notification_outbox
   where user_id = pg_temp.u('01') and event = 'rank.downgrade_notice'),
  now() + interval '40 days' + interval '1 month', 'the notice gives the date');
select is(private.refresh_user_rank(pg_temp.u('01'), now() + interval '40 days' + interval '1 month'), 'member',
  'when the grace ends the rank moves down to where the counts are');
select is(pg_temp.events(pg_temp.u('01')),
  'rank.upgraded,rank.upgraded,rank.downgrade_notice,rank.downgraded', 'the referrer is told it happened');

-- The daily check.

select ok(private.run_rank_checks() >= 3, 'the daily check looks at every referrer');
create temporary table counted as
select (select count(*) from public.rank_changes) as changes,
  (select count(*) from public.notification_outbox where event like 'rank.%') as events;
select private.run_rank_checks();
select is(
  (select row(count(*), (select count(*) from public.notification_outbox where event like 'rank.%'))::text
   from public.rank_changes),
  (select row(changes, events)::text from counted),
  'running it again changes nothing');

-- The history cannot be rewritten.

select throws_ok(
  $$ update public.rank_changes set to_rank = 'partner' where user_id = pg_temp.u('01') $$,
  '42501', 'rank_changes is append-only', 'nobody edits the history');
select throws_ok(
  $$ delete from public.rank_changes where user_id = pg_temp.u('01') $$,
  '42501', 'rank_changes is append-only', 'nobody deletes it');

-- Different ranks meet on one trade: their highest shares together must leave part of the fee.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('ranks.partner.gen1_share', '"85"', now(), 'Test', gen_random_uuid()),
  ('ranks.member.gen2_share', '"20"', now(), 'Test', gen_random_uuid());
select ok(
  'The highest first-generation share plus the highest second-generation share must stay under 100%'
    in (select private.settings_problems(now())),
  'a Partner above and a Member above that could take more than the fee: refused');
select ok(
  not exists (select 1 from private.settings_problems(now()) p where p like 'The two referral shares%'),
  'even though each rank alone stays under 100%');

select * from finish();
rollback;
