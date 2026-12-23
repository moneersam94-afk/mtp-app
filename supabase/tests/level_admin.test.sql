begin;

create extension if not exists pgtap with schema extensions;

select plan(25);

create function pg_temp.sign_in(user_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', 'aal2',
    'amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10),
      jsonb_build_object('method', 'otp', 'timestamp', 1)))::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000006' || name)::uuid
$$;

-- Moves an amount dated p_at and returns its transaction. 'custody' is money from outside.
create function pg_temp.move(p_key text, p_user uuid, p_from text, p_to text, p_amount text, p_at timestamptz)
returns bigint language plpgsql as $$
declare
  moved bigint;
begin
  perform private.post_transaction(
    case when p_from = 'custody' then 'deposit' else 'trade_join' end, 'level-admin-test:' || p_key,
    jsonb_build_array(
      jsonb_build_object('account', case when p_from = 'custody'
        then private.ledger_account('custody:self') else private.ledger_account(p_from, p_user) end,
        'amount', p_amount),
      jsonb_build_object('account', private.ledger_account(p_to, p_user), 'amount', '-' || p_amount)));
  alter table public.ledger_transactions disable trigger guard;
  update public.ledger_transactions set created_at = p_at where idempotency_key = 'level-admin-test:' || p_key
    returning id into moved;
  alter table public.ledger_transactions enable trigger guard;
  return moved;
end;
$$;

-- A test runs in one moment: a version already taking effect now is moved a little back,
-- each time a little further, so a new one can follow it.
create function pg_temp.setting(p_key text, p_value jsonb) returns void language plpgsql as $$
begin
  set constraints public.consistency immediate;
  alter table public.setting_versions disable trigger user;
  update public.setting_versions
     set effective_at = now() - (select count(*) from public.setting_versions where setting_key = p_key)
       * interval '1 second'
   where setting_key = p_key and effective_at = now();
  alter table public.setting_versions enable trigger user;
  set constraints public.consistency deferred;
  insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
  values (p_key, p_value, now(), 'Test', gen_random_uuid());
end;
$$;

-- A withdrawal of 10, held from the user's available balance.
create function pg_temp.withdrawal(p_key text, p_user uuid, p_status text) returns void language plpgsql as $$
begin
  insert into public.withdrawals (user_id, address_id, address, amount, fee_percent, fee, net, status,
    request_id, hold_transaction_id, email_confirmed_at, approved_at)
  select p_user, a.id, a.address, 10, 4, 0.4, 9.6, p_status, gen_random_uuid(),
    pg_temp.move(p_key, p_user, 'available', 'pending_withdrawal', '10', now()), now(),
    case when p_status = 'approved' then now() end
  from public.withdrawal_addresses a where a.user_id = p_user and a.status = 'approved';
end;
$$;

-- a1 holds 3,000 (Gold), b1 holds 100 (Bronze), c1 is a plain subscriber; d1 and d2 were
-- invited by a1.
insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a1@example.test'), (pg_temp.u('b1'), 'b1@example.test'),
  (pg_temp.u('c1'), 'c1@example.test'), (pg_temp.u('d1'), 'd1@example.test'),
  (pg_temp.u('d2'), 'd2@example.test'), (pg_temp.u('f0'), 'owner@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
select pg_temp.move('a1', pg_temp.u('a1'), 'custody', 'available', '3000', now() - interval '10 days');
select pg_temp.move('b1', pg_temp.u('b1'), 'custody', 'available', '100', now() - interval '10 days');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values
  (pg_temp.u('a1'), '0x' || repeat('a', 40), 'approved', false, gen_random_uuid(), now(), now(), now()),
  (pg_temp.u('b1'), '0x' || repeat('b', 40), 'approved', false, gen_random_uuid(), now(), now(), now());

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.admin_get_member_standing(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_list_member_changes(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_list_joining_rewards(text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_list_withdrawals(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_get_member_standing(uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_list_joining_rewards(text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.level_withdrawal_priority(text)', 'EXECUTE'),
  'signed-in users reach the admin reads, which check the permission themselves; the helper stays private'
);

-- The level extras as approved.

select is(
  (select string_agg(private.level_withdrawal_priority(l)::text, ',' order by n)
   from unnest(array['bronze', 'silver', 'gold', 'platinum', 'diamond']) with ordinality as x(l, n)),
  'false,false,true,true,true', 'withdrawals come first from Gold up');
select is(
  (select count(*)::integer from unnest(array['bronze', 'silver', 'gold', 'platinum', 'diamond']) l
   where private.setting_value('levels.' || l || '.daily_withdrawal_limit') is null),
  5, 'no level has its own daily withdrawal limit until the owner sets one');
select is(private.level_withdrawal_priority('nonsense'), false, 'an unknown level has no priority');

-- The daily limit: the subscriber's own, else the level's, else the platform's.

select is(private.user_level(pg_temp.u('a1')), 'gold', 'a1 is Gold');
select is((select amount_limit from private.withdrawal_daily_limits(pg_temp.u('a1'))), 10000::numeric,
  'with no level value, the platform''s limit applies');
select pg_temp.setting('levels.gold.daily_withdrawal_limit', '"50000"');
select is((select amount_limit from private.withdrawal_daily_limits(pg_temp.u('a1'))), 50000::numeric,
  'the level''s limit replaces the platform''s');
select is((select amount_limit from private.withdrawal_daily_limits(pg_temp.u('b1'))), 10000::numeric,
  'another level keeps the platform''s limit');
select is((select count_limit from private.withdrawal_daily_limits(pg_temp.u('a1'))), 3,
  'the count limit stays the platform''s');
select pg_temp.setting('levels.gold.daily_withdrawal_limit', '"unlimited"');
select is((select amount_limit from private.withdrawal_daily_limits(pg_temp.u('a1'))), null::numeric,
  'a level may have no daily limit');
insert into public.withdrawal_user_controls (user_id, daily_amount_limit, reason)
values (pg_temp.u('a1'), 70, 'Test limit');
select is((select amount_limit from private.withdrawal_daily_limits(pg_temp.u('a1'))), 70::numeric,
  'a limit the admin set for the subscriber comes first');

-- The admin's queue: waiting requests with priority come first.

select pg_temp.withdrawal('w1', pg_temp.u('b1'), 'pending');
select pg_temp.withdrawal('w2', pg_temp.u('a1'), 'pending');
select pg_temp.withdrawal('w3', pg_temp.u('b1'), 'approved');
select pg_temp.withdrawal('w4', pg_temp.u('b1'), 'pending');
select pg_temp.sign_in(pg_temp.u('f0'));
select is(
  (select string_agg(split_part(w.email, '@', 1) || ':' || w.status || ':' || w.user_level
     || ':' || w.priority::text, ',' order by w.ordinality)
   from public.admin_list_withdrawals() with ordinality w),
  'a1:pending:gold:true,b1:pending:bronze:false,b1:approved:bronze:false,b1:pending:bronze:false',
  'the Gold request comes first, then the rest newest first');
select is(
  (select string_agg(split_part(w.email, '@', 1) || ':' || w.priority::text, ',' order by w.ordinality)
   from public.admin_list_withdrawals('approved') with ordinality w),
  'b1:false', 'a status lists that status only');

-- One subscriber's standing.

select private.refresh_user_level(pg_temp.u('a1'));
select is(
  (select row(level, stored_level, capital_average, level_pinned, team_rank, stored_rank, direct_active,
     second_active, rewards_suspended, joining_reward_status, joining_rewards_earned)::text
   from public.admin_get_member_standing(pg_temp.u('a1'))),
  '(gold,gold,3000.000000,,member,,0,0,f,,0)', 'the admin sees the level, the rank and the counts');
select throws_ok($$ select * from public.admin_get_member_standing(gen_random_uuid()) $$,
  'P0002', 'No such subscriber', 'an unknown subscriber is refused');
select is(
  (select string_agg(scope || ':' || kind || ':' || from_value || '>' || to_value, ',')
   from public.admin_list_member_changes(pg_temp.u('a1'))),
  'level:upgrade:bronze>gold', 'and the history of changes');

-- Joining rewards: those under review first, then those held by when they release.

select pg_temp.sign_out();
insert into public.joining_rewards (referee_id, referrer_id, amount, status, flags, transaction_id, release_at)
values
  (pg_temp.u('d1'), pg_temp.u('a1'), 5, 'held', '{}',
    pg_temp.move('r1', pg_temp.u('a1'), 'available', 'pending_rewards', '5', now()), now() + interval '7 days'),
  (pg_temp.u('d2'), pg_temp.u('a1'), 5, 'review', '{shared_device}',
    pg_temp.move('r2', pg_temp.u('a1'), 'available', 'pending_rewards', '5', now()), now() + interval '8 days');
insert into public.joining_rewards (referee_id, referrer_id, amount, status, unpaid_reason)
values (pg_temp.u('c1'), pg_temp.u('a1'), 0, 'unpaid', 'no_budget');
select pg_temp.sign_in(pg_temp.u('f0'));
select is(
  (select string_agg(split_part(j.referee_email, '@', 1) || ':' || j.status || ':' || array_to_string(j.flags, '|'),
     ',' order by j.ordinality)
   from public.admin_list_joining_rewards() with ordinality j),
  'd2:review:shared_device,d1:held:', 'the review queue comes first; unpaid ones are not in it');
select is(
  (select string_agg(split_part(referee_email, '@', 1) || ':' || unpaid_reason, ',')
   from public.admin_list_joining_rewards('unpaid')),
  'c1:no_budget', 'unpaid ones are listed with their reason');
select throws_ok($$ select * from public.admin_list_joining_rewards('lost') $$,
  '22023', 'Unknown status lost', 'an unknown status is refused');
select is((select joining_rewards_earned from public.admin_get_member_standing(pg_temp.u('a1'))), 2,
  'the referrer''s standing counts the rewards paid to them');
select is((select joining_reward_status from public.admin_get_member_standing(pg_temp.u('d2'))), 'review',
  'the referee''s standing shows their reward');
alter table public.profiles disable trigger user;
update public.profiles set referrer_id = pg_temp.u('a1'), referral_settled_at = now() where id = pg_temp.u('b1');
update public.profiles set referrer_id = pg_temp.u('b1'), referral_settled_at = now() where id = pg_temp.u('d2');
alter table public.profiles enable trigger user;
select is((select second_referrer from public.admin_get_member_standing(pg_temp.u('d2'))), pg_temp.u('a1'),
  'the standing names the second generation');

-- Nobody else reads any of it.

select pg_temp.sign_in(pg_temp.u('c1'));
select throws_ok($$ select * from public.admin_get_member_standing('00000000-0000-4000-8000-0000000006a1') $$,
  '42501', null, 'a subscriber cannot read another''s standing');
select throws_ok($$ select * from public.admin_list_joining_rewards() $$, '42501', null,
  'nor the joining rewards');
select pg_temp.sign_out();

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger still balances');

select * from finish();
rollback;
