begin;

create extension if not exists pgtap with schema extensions;

select plan(57);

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

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000005' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000005f0', 'aal2', 10) $$;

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

create function pg_temp.balance(p_code text, p_user uuid default null) returns numeric language sql as $$
  select -coalesce(sum(e.amount), 0) from public.ledger_entries e
  where e.account_id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.reward(p_referee uuid) returns public.joining_rewards language sql as $$
  select * from public.joining_rewards where referee_id = p_referee
$$;

create function pg_temp.state(p_referee uuid) returns text language sql as $$
  select status || ':' || coalesce(unpaid_reason, array_to_string(flags, '+'))
  from public.joining_rewards where referee_id = p_referee
$$;

-- Approves an identity, then lets the minute job write the new qualifications.
create function pg_temp.qualify(p_user uuid) returns void language plpgsql as $$
begin
  insert into public.kyc_status (user_id, status) values (p_user, 'approved');
  perform private.record_referral_qualifications();
end;
$$;

-- A test runs in one moment: a version already taking effect now is moved a little back,
-- each time a little further, so a new one can follow it.
create function pg_temp.make_room(p_key text) returns void language plpgsql as $$
begin
  -- The table cannot be altered while the commit-time check still waits on earlier rows.
  set constraints public.consistency immediate;
  alter table public.setting_versions disable trigger user;
  update public.setting_versions
     set effective_at = now() - (select count(*) from public.setting_versions where setting_key = p_key)
       * interval '1 second'
   where setting_key = p_key and effective_at = now();
  alter table public.setting_versions enable trigger user;
  set constraints public.consistency deferred;
end;
$$;

create function pg_temp.setting(p_key text, p_value jsonb) returns void language plpgsql as $$
begin
  perform pg_temp.make_room(p_key);
  insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
  values (p_key, p_value, now(), 'Test', gen_random_uuid());
end;
$$;

-- x invited r; r invited e1, e2, e3, e4, e6, e7 and e8; r2 invited e5.
insert into auth.users (id, email) values
  (pg_temp.u('01'), 'r@example.test'), (pg_temp.u('02'), 'r2@example.test'),
  (pg_temp.u('03'), 'x@example.test'),
  (pg_temp.u('11'), 'e1@example.test'), (pg_temp.u('12'), 'e2@example.test'),
  (pg_temp.u('13'), 'e3@example.test'), (pg_temp.u('14'), 'e4@example.test'),
  (pg_temp.u('15'), 'e5@example.test'), (pg_temp.u('16'), 'e6@example.test'),
  (pg_temp.u('17'), 'e7@example.test'), (pg_temp.u('18'), 'e8@example.test'),
  ('00000000-0000-4000-8000-0000000005f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000005f0', 'Test owner');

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
select pg_temp.setting('referral.enabled', 'true');

select pg_temp.refer(pg_temp.u('01'), pg_temp.u('03'));
select pg_temp.refer(pg_temp.u('15'), pg_temp.u('02'));
select pg_temp.refer(u, pg_temp.u('01'))
from unnest(array[pg_temp.u('11'), pg_temp.u('12'), pg_temp.u('13'), pg_temp.u('14'),
  pg_temp.u('16'), pg_temp.u('17'), pg_temp.u('18')]) as u;

-- One closed trade for everyone: e1 with 1000 at a 10% fee, the others with 100.
create temporary table t (id bigint);
select pg_temp.owner();
insert into t select public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
  '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid());
select pg_temp.fund(u, '2000')
from unnest(array[pg_temp.u('11'), pg_temp.u('12'), pg_temp.u('13'), pg_temp.u('14'), pg_temp.u('15'),
  pg_temp.u('16'), pg_temp.u('17'), pg_temp.u('18')]) as u;
insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
  source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
select (select id from t), u, a, private.post_transaction('trade_join', 'test-join:' || u,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', u), 'amount', a::text),
      jsonb_build_object('account', private.ledger_account('in_trades', u), 'amount', (-a)::text))),
  'code', gen_random_uuid(), 'bronze', f, true, private.quota_week()
from (values (pg_temp.u('11'), 1000::numeric, 10::numeric), (pg_temp.u('12'), 100, 15), (pg_temp.u('13'), 100, 15),
  (pg_temp.u('14'), 100, 15), (pg_temp.u('15'), 100, 15), (pg_temp.u('16'), 100, 15), (pg_temp.u('17'), 100, 15),
  (pg_temp.u('18'), 100, 15)) as v(u, a, f);
select pg_temp.owner();
select public.mark_trade_executed((select id from t), gen_random_uuid());
select public.close_trade((select id from t), '10', null, null, null, null, gen_random_uuid());

-- The budget: room for two rewards of 5.
select pg_temp.owner();
select public.admin_set_marketing_budget('12', gen_random_uuid());

-- What exists.

select ok(
  has_function_privilege('authenticated', 'public.review_joining_reward(bigint, boolean, text, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.reverse_referral_shares(uuid, uuid, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.review_joining_reward(bigint, boolean, text, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.run_joining_rewards()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.referral_pair_flags(uuid, uuid)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.joining_rewards', 'SELECT')
    and not has_table_privilege('authenticated', 'public.referral_share_reversals', 'SELECT'),
  'the admin calls the two functions; nobody reads the tables or runs the job directly');
select is(private.setting_boolean('referral.hold_on_flag'), true, 'a flagged reward waits for review (owner, Q5 a)');

-- Paid when the referee qualifies.

select pg_temp.qualify(pg_temp.u('11'));
select is(pg_temp.state(pg_temp.u('11')), 'held:', 'the first qualified referee pays the referrer, held');
select is((pg_temp.reward(pg_temp.u('11'))).amount, 5::numeric, 'the reward is referral.join_reward');
select is((pg_temp.reward(pg_temp.u('11'))).referrer_id, pg_temp.u('01'), 'to the direct referrer only');
select ok(abs(extract(epoch from (pg_temp.reward(pg_temp.u('11'))).release_at - (now() + interval '7 days'))) < 1,
  'it is held for referral.join_reward_hold');
select is(pg_temp.balance('pending_rewards', pg_temp.u('01')), 5::numeric, 'in the referrer''s pending rewards');
select is(pg_temp.balance('pending_rewards', pg_temp.u('03')), 0::numeric, 'nothing for the second generation');
select is(pg_temp.balance('marketing_budget'), 7::numeric, 'from the marketing budget');
select is(private.marketing_spent_this_month(), 5::numeric, 'and it counts as this month''s spending');
select is(
  (select payload ->> 'amount' from public.notification_outbox
   where user_id = pg_temp.u('01') and event = 'referral.join_reward'),
  '5.000000', 'the referrer is told');

select private.record_referral_qualifications();
select is((select count(*)::integer from public.joining_rewards), 1, 'a referee qualifies once: the job again pays nothing');

-- A shared device holds it for review.

insert into public.devices (device_hash) values (sha256('shared phone'));
insert into public.device_sightings (user_id, device_id, seen_on)
select u, (select id from public.devices where device_hash = sha256('shared phone')), current_date
from unnest(array[pg_temp.u('01'), pg_temp.u('12')]) as u;
select is(private.referral_pair_flags(pg_temp.u('01'), pg_temp.u('12')), array['shared_device'],
  'a device both used is a flag');
select pg_temp.qualify(pg_temp.u('12'));
select is(pg_temp.state(pg_temp.u('12')), 'review:shared_device', 'a flagged pair''s reward waits for the admin');
select is(pg_temp.balance('pending_rewards', pg_temp.u('01')), 10::numeric, 'it is paid into pending rewards all the same');

-- Not paid, with the reason written.

select pg_temp.qualify(pg_temp.u('13'));
select is(pg_temp.state(pg_temp.u('13')), 'unpaid:no_budget', 'what is left of the month''s budget cannot pay it');
select is((pg_temp.reward(pg_temp.u('13'))).transaction_id, null, 'nothing moved');
select is(pg_temp.balance('pending_rewards', pg_temp.u('01')), 10::numeric, 'the referrer got nothing more');
select is(
  (select count(*)::integer from public.notification_outbox where event = 'referral.join_reward'), 2,
  'and is not told of a reward');

select pg_temp.make_room('marketing.monthly_budget');
select pg_temp.owner();
select public.admin_set_marketing_budget('100', gen_random_uuid());
select private.record_referral_qualifications();
select is(pg_temp.state(pg_temp.u('13')), 'unpaid:no_budget', 'a reward not paid is not paid later');

select pg_temp.setting('referral.enabled', 'false');
select pg_temp.qualify(pg_temp.u('14'));
select is(pg_temp.state(pg_temp.u('14')), 'unpaid:referral_off', 'not paid while referral payouts are off');
select pg_temp.setting('referral.enabled', 'true');

select pg_temp.owner();
select public.set_referral_rewards_suspended(pg_temp.u('02'), true, 'Checking', gen_random_uuid());
select pg_temp.qualify(pg_temp.u('15'));
select is(pg_temp.state(pg_temp.u('15')), 'unpaid:suspended', 'not paid to a referrer whose rewards are suspended');

select pg_temp.setting('referral.join_reward', '"0"');
select pg_temp.qualify(pg_temp.u('16'));
select is(pg_temp.state(pg_temp.u('16')), 'unpaid:no_reward', 'not paid while the reward is 0');
select pg_temp.setting('referral.join_reward', '"5"');

-- Released when the hold ends.

select is(private.run_joining_rewards(), 0, 'nothing is released before its hold ends');
update public.joining_rewards set release_at = now() - interval '1 second' where referee_id = pg_temp.u('11');
select is(private.run_joining_rewards(), 1, 'the hold ended: released');
select is(pg_temp.state(pg_temp.u('11')), 'released:', 'its status says so');
select is(pg_temp.balance('pending_rewards', pg_temp.u('01')), 5::numeric, 'out of pending rewards');
select is(pg_temp.balance('available', pg_temp.u('01')) - (select coalesce(sum(first_amount), 0)
  from public.trade_settlement_lines where first_user = pg_temp.u('01')), 5::numeric,
  'into available, beside the referral shares');
select is(
  (select count(*)::integer from public.notification_outbox
   where user_id = pg_temp.u('01') and event = 'referral.join_reward_released'), 1, 'the referrer is told');
select is(private.run_joining_rewards(), 0, 'running again releases nothing more');

-- A flag that appears during the hold sends it to review.

select pg_temp.qualify(pg_temp.u('17'));
select is(pg_temp.state(pg_temp.u('17')), 'held:', 'nothing shared yet');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
select u, '0x' || repeat('ab', 20), 'approved', false, gen_random_uuid(), now(), now(), now()
from unnest(array[pg_temp.u('01'), pg_temp.u('17')]) as u;
update public.joining_rewards set release_at = now() - interval '1 second' where referee_id = pg_temp.u('17');
select is(private.run_joining_rewards(), 0, 'its hold ended but a flag appeared');
select is(pg_temp.state(pg_temp.u('17')), 'review:shared_withdrawal_address', 'so it waits for the admin');

-- The admin's decision.

select pg_temp.qualify(pg_temp.u('18'));
select pg_temp.as_user(pg_temp.u('01'));
select throws_ok(
  format('select public.review_joining_reward(%s, false, %L, gen_random_uuid())',
    (pg_temp.reward(pg_temp.u('18'))).id, 'Mine'),
  '42501', null, 'a subscriber cannot decide');
select pg_temp.owner();
select throws_ok(
  format('select public.review_joining_reward(%s, true, %L, gen_random_uuid())',
    (pg_temp.reward(pg_temp.u('18'))).id, 'Early'),
  'PT409', 'Only a reward under review is released by the admin; this one is released when its hold ends',
  'a held reward is not released early');
select throws_ok(
  format('select public.review_joining_reward(%s, false, %L, gen_random_uuid())',
    (pg_temp.reward(pg_temp.u('18'))).id, ' '),
  '22023', 'A reason is required', 'a reason is required');
select is(
  public.review_joining_reward((pg_temp.reward(pg_temp.u('18'))).id, false, 'Self-referral',
    'a0000000-0000-4000-8000-0000000000c1'),
  'reversed', 'a held reward can be reversed');
select is(pg_temp.balance('pending_rewards', pg_temp.u('01')), 10::numeric,
  'out of pending rewards (e2 and e7 remain)');
select is(
  (select count(*)::integer from public.ledger_transactions where type = 'joining_reward_reverse'), 1,
  'back to the marketing budget, once');
select is(
  public.review_joining_reward((pg_temp.reward(pg_temp.u('18'))).id, false, 'Self-referral',
    'a0000000-0000-4000-8000-0000000000c1'),
  'reversed', 'the same request again changes nothing');
select throws_ok(
  format('select public.review_joining_reward(%s, true, %L, %L)',
    (pg_temp.reward(pg_temp.u('18'))).id, 'Self-referral', 'a0000000-0000-4000-8000-0000000000c1'),
  'PT409', 'This request id was already used for a different change', 'the same id for another decision is refused');
select throws_ok(
  format('select public.review_joining_reward(%s, false, %L, gen_random_uuid())',
    (pg_temp.reward(pg_temp.u('11'))).id, 'Late'),
  'PT409', 'This joining reward was already decided', 'a released reward is not taken back here');

select is(
  public.review_joining_reward((pg_temp.reward(pg_temp.u('17'))).id, true, 'Family, checked', gen_random_uuid()),
  'released', 'a reviewed reward whose hold has ended is released at once');
select is(
  public.review_joining_reward((pg_temp.reward(pg_temp.u('12'))).id, true, 'Shared phone, checked', gen_random_uuid()),
  'held', 'one still inside its hold goes back to waiting');
update public.joining_rewards set release_at = now() - interval '1 second' where referee_id = pg_temp.u('12');
select private.run_joining_rewards();
select is(pg_temp.state(pg_temp.u('12')), 'released:shared_device',
  'and is released when it ends: the admin already looked at the flag');
select is(private.marketing_spent_this_month(), 15::numeric,
  'the month spent the released rewards; the reversed one went back');

-- Referral shares reversed.

select is(
  public.reverse_referral_shares(pg_temp.u('01'), pg_temp.u('11'), 'Self-referral',
    'a0000000-0000-4000-8000-0000000000c2'),
  (select first_amount::text from public.trade_settlement_lines where user_id = pg_temp.u('11')),
  'every share r received from e1 is taken back');
select is(
  (select count(*)::integer from public.notification_outbox
   where user_id = pg_temp.u('01') and event = 'referral.share_reversed'), 1, 'r is told');
select is(
  public.reverse_referral_shares(pg_temp.u('01'), pg_temp.u('11'), 'Self-referral',
    'a0000000-0000-4000-8000-0000000000c2'),
  (select first_amount::text from public.trade_settlement_lines where user_id = pg_temp.u('11')),
  'the same request again changes nothing');
select throws_ok(
  $$ select public.reverse_referral_shares(pg_temp.u('01'), pg_temp.u('11'), 'Again', gen_random_uuid()) $$,
  'PT409', 'There is no referral share to reverse', 'a share is taken back once');
select is(
  public.reverse_referral_shares(pg_temp.u('03'), pg_temp.u('11'), 'Self-referral', gen_random_uuid()),
  (select second_amount::text from public.trade_settlement_lines where user_id = pg_temp.u('11')),
  'the second generation''s share too');

-- A correction after a reversal gives the share neither back nor takes it twice.

select pg_temp.owner();
select public.correct_trade_result((select id from t), '20', 'Wrong price', gen_random_uuid());
select is(
  (select count(*)::integer from public.ledger_transactions
   where idempotency_key like 'trade-correct:' || (select id from t) || ':1:'
     || (select id from public.trade_participations where user_id = pg_temp.u('11')) || ':%first'
      or idempotency_key like 'trade-correct:' || (select id from t) || ':1:'
     || (select id from public.trade_participations where user_id = pg_temp.u('11')) || ':%second'),
  0, 'no share moves for e1''s line');
select is_empty(
  format($$ select 1 from public.notification_outbox where dedupe_key like 'referral-corrected:%s:1:%%' $$,
    (select id from public.trade_participations where user_id = pg_temp.u('11'))),
  'and nobody is told of a change to a share they no longer have');
select ok(
  (select first_amount from public.trade_settlement_lines where user_id = pg_temp.u('12') and version = 1)
    > (select first_amount from public.trade_settlement_lines where user_id = pg_temp.u('12') and version = 0),
  'other lines are corrected as usual');

-- The history stays.

select throws_ok(
  format('update public.joining_rewards set amount = 50 where id = %s', (pg_temp.reward(pg_temp.u('11'))).id),
  '42501', 'A settled or paid joining reward cannot change', 'nobody edits a reward');
select throws_ok(
  $$ delete from public.referral_share_reversals $$,
  '42501', 'referral_share_reversals is append-only', 'nobody deletes a reversal');

select is_empty($$ select * from private.ledger_problems() $$,
  'the ledger is balanced and every balance matches its entries');

select * from finish();
rollback;
