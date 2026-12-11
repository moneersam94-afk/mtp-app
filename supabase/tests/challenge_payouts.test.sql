begin;

create extension if not exists pgtap with schema extensions;

select plan(33);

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
  select ('00000000-0000-4000-8000-0000000005' || name)::uuid
$$;

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

-- A challenge with one task, switching auto-participation on; o overrides fields.
create function pg_temp.body(o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'title_ar', 'تحدي', 'title_en', 'Challenge', 'icon', 'trophy',
    'starts_at', (now() - interval '1 day')::text, 'ends_at', (now() + interval '6 days')::text,
    'reward', '10', 'segment', 'everyone', 'max_winners', '3', 'budget', '', 'repeat', 'none',
    'tasks', jsonb_build_array(jsonb_build_object('template', 'auto_participation_on', 'target', 1))
  ) || o
$$;

create function pg_temp.publish(p_body jsonb) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.admin_save_challenge(null, p_body, gen_random_uuid());
  perform public.admin_set_challenge_status(new_id, 'publish', null, gen_random_uuid());
  return new_id;
end;
$$;

create function pg_temp.budget(p_amount text, p_fresh boolean default true) returns void language plpgsql as $$
begin
  perform pg_temp.owner(p_fresh);
  perform public.admin_set_marketing_budget(p_amount, gen_random_uuid());
end;
$$;

create function pg_temp.balance(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.prize(p_challenge bigint, p_user uuid) returns text language sql as $$
  select status from public.challenge_prizes where challenge_id = p_challenge and user_id = p_user
$$;

-- a1, a2, a3 have their identity approved; a0, a4 and b2 do not yet; c1 does nothing.
-- Ids are hex: a0 sorts first, so the unverified a0 is among the first three winners.
insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a1@example.test'), (pg_temp.u('a2'), 'a2@example.test'),
  (pg_temp.u('a3'), 'a3@example.test'), (pg_temp.u('a4'), 'a4@example.test'),
  (pg_temp.u('a0'), 'a0@example.test'), (pg_temp.u('b2'), 'b2@example.test'),
  (pg_temp.u('c1'), 'c1@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.kyc_status (user_id, status)
select pg_temp.u(n), 'approved' from unnest(array['a1', 'a2', 'a3']) n;

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.admin_set_marketing_budget(text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_challenge_prizes()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_challenge_prizes()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.run_challenge_payouts()', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.challenge_prizes', 'SELECT'),
  'signed-in users go through the functions; nobody runs the payouts or reads the prizes table'
);
select pg_temp.as_user(pg_temp.u('c1'));
select throws_ok($$ select public.admin_set_marketing_budget('100', gen_random_uuid()) $$,
  '42501', null, 'only an admin sets the budget');

-- Nothing is paid before the budget exists.

select is(private.run_challenge_payouts(), 0, 'without a budget nothing is paid');
select throws_ok($$ select pg_temp.budget('100', false) $$, '42501', 'A fresh two-factor code is required',
  'the budget needs a fresh code');
select throws_ok($$ select pg_temp.budget('-5') $$, '22023', null, 'the budget is not negative');

-- The admin types one number; the ledger sets it aside from the owner's capital.

select lives_ok($$ select pg_temp.budget('100') $$, 'the admin sets 100 USDT');
select is(pg_temp.balance('marketing_budget'), 100.000000::numeric, 'the marketing budget holds 100');
select is((select count(*)::integer from public.ledger_transactions where type = 'marketing_funding'), 1,
  'one funding transaction');
select lives_ok($$ select pg_temp.budget('100') $$, 'the same number again');
select is((select count(*)::integer from public.ledger_transactions where type = 'marketing_funding'), 1,
  'posts nothing new');

-- Publishing within the budget.

select throws_ok($$ select pg_temp.publish(pg_temp.body('{"max_winners": "50"}')) $$, '22023', null,
  'a challenge that may pay 500 does not fit a budget of 100');
select set_config('test.c1', pg_temp.publish(pg_temp.body())::text, true);
select is((select status from public.challenges where id = current_setting('test.c1')::bigint), 'published',
  'one that may pay 30 does');
select throws_ok($$ select pg_temp.budget('20') $$, '22023', null,
  'the budget cannot go below what a running challenge may pay');

-- Paying: four people finished, three may win (a0, a1, a2); a0 has no approved identity yet.

insert into public.auto_participation (user_id, enabled, percent, enabled_at)
select pg_temp.u(n), true, 10, now() from unnest(array['a0', 'a1', 'a2', 'a3']) n;

select set_config('test.paid', private.run_challenge_payouts()::text, true);
select is(current_setting('test.paid')::integer, 3, 'three prizes are paid');
select is((select count(*)::integer from public.challenge_prizes where challenge_id = current_setting('test.c1')::bigint),
  3, 'no more than the most winners');
select is((select status from public.challenges where id = current_setting('test.c1')::bigint), 'closed',
  'and the challenge closes');
select is(pg_temp.balance('available', pg_temp.u('a1')), 10.000000::numeric, 'a winner''s prize is available');
select is(pg_temp.prize(current_setting('test.c1')::bigint, pg_temp.u('a0')), 'pending',
  'an unverified winner''s prize waits');
select is(pg_temp.balance('pending_rewards', pg_temp.u('a0')), 10.000000::numeric, 'in pending rewards');
select is(pg_temp.balance('marketing_budget'), 70.000000::numeric, 'the budget paid 30');
select is(private.run_challenge_payouts(), 0, 'a second run pays nobody twice');
select is((select count(*)::integer from public.notification_outbox
  where event in ('challenge.won', 'challenge.prize_pending')), 3, 'each winner is told');

-- The identity is approved: the pending prize is released at once.

insert into public.kyc_status (user_id, status) values (pg_temp.u('a0'), 'approved');
select is(pg_temp.prize(current_setting('test.c1')::bigint, pg_temp.u('a0')), 'released',
  'approval releases the prize');
select is(pg_temp.balance('available', pg_temp.u('a0')), 10.000000::numeric, 'to the available balance');

-- A pending prize past its window goes back to the budget. Only b2 qualifies now.

select set_config('test.c2', pg_temp.publish(pg_temp.body('{"max_winners": "1"}'))::text, true);
update public.auto_participation set enabled = false, enabled_at = null;
insert into public.auto_participation (user_id, enabled, percent, enabled_at) values (pg_temp.u('b2'), true, 10, now());
select private.run_challenge_payouts();
select is(pg_temp.prize(current_setting('test.c2')::bigint, pg_temp.u('b2')), 'pending', 'b2 waits for approval');
alter table public.challenge_prizes disable trigger user;
update public.challenge_prizes set expires_at = now() - interval '1 minute' where user_id = pg_temp.u('b2');
alter table public.challenge_prizes enable trigger user;
select private.run_challenge_payouts();
select is(pg_temp.prize(current_setting('test.c2')::bigint, pg_temp.u('b2')), 'cancelled',
  'and is cancelled after the window');
select is(pg_temp.balance('pending_rewards', pg_temp.u('b2')), 0::numeric, 'nothing stays pending');
select is(pg_temp.balance('marketing_budget'), 70.000000::numeric,
  'the budget is back to 100 minus the 30 still paid this month');

-- The admin cancels a pending prize, with a reason and a fresh code.

select set_config('test.c3', pg_temp.publish(pg_temp.body('{"max_winners": "1", "reward": "5"}'))::text, true);
update public.auto_participation set enabled = false, enabled_at = null;
insert into public.auto_participation (user_id, enabled, percent, enabled_at) values (pg_temp.u('a4'), true, 10, now());
select private.run_challenge_payouts();
select set_config('test.prize', (select id::text from public.challenge_prizes where user_id = pg_temp.u('a4')), true);
select pg_temp.owner();
select throws_ok($$ select public.admin_cancel_challenge_prize(current_setting('test.prize')::bigint, '', gen_random_uuid()) $$,
  '22023', 'Say why the prize is cancelled', 'cancelling a prize needs a reason');
select lives_ok($$ select public.admin_cancel_challenge_prize(current_setting('test.prize')::bigint, 'Shared device', gen_random_uuid()) $$,
  'the admin cancels it');
select is(pg_temp.prize(current_setting('test.c3')::bigint, pg_temp.u('a4')), 'cancelled', 'it is cancelled');

-- A repeating challenge that ended gets its next draft, once.

alter table public.challenges disable trigger user;
insert into public.challenges (title_ar, title_en, icon, starts_at, ends_at, reward, segment, max_winners,
  repeat, status, created_by, published_at)
values ('أسبوعي', 'Weekly', 'star', now() - interval '8 days', now() - interval '1 day', 2, 'everyone', 5,
  'weekly', 'published', '00000000-0000-4000-8000-0000000000f0', now() - interval '8 days');
alter table public.challenges enable trigger user;
insert into public.challenge_tasks (challenge_id, position, template, target)
select id, 1, 'two_factor_on', 1 from public.challenges where title_en = 'Weekly';
select private.run_challenge_payouts();
select private.run_challenge_payouts();
select is((select count(*)::integer from public.challenges
  where repeated_from = (select id from public.challenges where title_en = 'Weekly' and repeated_from is null)
    and status = 'draft' and starts_at = now() - interval '1 day'),
  1, 'one draft, a week later');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every prize');

select * from finish();
rollback;
