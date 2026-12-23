-- Task 2.1, part C: the joining reward, its hold, its release and its reversal, and the
-- reversal of referral shares. Plan approved by the owner on 2026-12-22:
-- 1. A referee qualifies once, ever, with the rule the referral board already writes
--    (public.referral_qualifications): an approved identity and a closed real trade of at
--    least referral.join_reward_min_trade. That moment pays the direct referrer
--    referral.join_reward, once per referee, from the marketing budget into the referrer's
--    pending_rewards. Never from a deposit or a balance.
-- 2. It is not paid, and the reason is written for the admin, when the reward is 0, referral
--    payouts are off, the referrer's rewards are suspended, or what is left of this month's
--    marketing budget (after what the running challenges and boards may still pay) cannot
--    cover it. A reward not paid is not paid later.
-- 3. A paid reward waits in pending_rewards for referral.join_reward_hold (fixed when paid),
--    then moves to available.
-- 4. When the referrer and the referee share a device, an identity number or a withdrawal
--    address, the reward waits for the admin's review instead (referral.hold_on_flag, on).
--    The check runs when it is paid and again when its hold ends.
-- 5. The admin releases or reverses a reward under review, and may reverse one still held,
--    with a reason and a fresh two-factor code. A reversal sends it back to the marketing
--    budget. A released reward is not taken back here.
-- 6. Referral shares are paid as usual, and the admin may reverse every share a referrer
--    received from one referee, with a reason and a fresh two-factor code. What the
--    referrer's available balance cannot cover is booked to correction_losses, as with
--    corrections. A later correction of that trade moves nothing for a reversed share:
--    any difference stays with the platform.

-- Settings ----------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('referral.hold_on_flag', 'referral', 'boolean', null, null, null, false, false,
    'Holds a joining reward for the admin''s review when the referrer and the referee share a device, an identity number or a withdrawal address.');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('referral.hold_on_flag', 'true', pg_catalog.now(),
  'Approved by the owner with the task 2.1 plan (2026-12-22): question 5 (a)',
  '2a1c0000-0000-4000-8000-0000000c0001');

insert into public.ledger_transaction_types (key, description, category) values
  ('joining_reward', 'A referrer''s joining reward from the marketing budget, held in pending rewards.', 'joining_reward'),
  ('joining_reward_release', 'A held joining reward released to available.', 'joining_reward'),
  ('joining_reward_reverse', 'A held joining reward reversed back to the marketing budget.', 'joining_reward');

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('referral.join_reward', 'money', true, true),
  ('referral.join_reward_released', 'money', true, true),
  ('referral.join_reward_reversed', 'money', true, true),
  ('referral.share_reversed', 'money', true, true);
alter table public.notification_events enable trigger guard;

-- Tables --------------------------------------------------------------------------------

-- One row per qualified referee: the reward paid (held, under review, released, reversed)
-- or the reason it was not paid.
create table public.joining_rewards (
  id bigint generated always as identity primary key,
  referee_id uuid not null unique references public.profiles (id),
  referrer_id uuid not null references public.profiles (id),
  trade_id bigint references public.trades (id),
  amount numeric(20, 6) not null check (amount >= 0),
  status text not null check (status in ('held', 'review', 'released', 'reversed', 'unpaid')),
  unpaid_reason text check (unpaid_reason in ('no_reward', 'referral_off', 'suspended', 'no_budget')),
  -- What the referrer and the referee shared when it was last checked.
  flags text[] not null default '{}',
  transaction_id bigint references public.ledger_transactions (id),
  release_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id),
  review_decision text check (review_decision in ('release', 'reverse')),
  review_reason text,
  review_request_id uuid unique,
  settled_at timestamptz,
  settle_transaction_id bigint references public.ledger_transactions (id),
  check ((status = 'unpaid') = (unpaid_reason is not null)),
  check ((status = 'unpaid') = (transaction_id is null)),
  check ((status in ('released', 'reversed')) = (settle_transaction_id is not null)),
  check ((review_decision is null) = (review_request_id is null)),
  check ((review_decision is null) = (reviewed_at is null))
);
alter table public.joining_rewards enable row level security;
create index joining_rewards_due on public.joining_rewards (release_at) where status = 'held';
create index joining_rewards_referrer on public.joining_rewards (referrer_id);

-- What was paid is fixed; only the way out of held or review is written, once.
create function private.guard_joining_rewards()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'joining_rewards rows are never deleted' using errcode = 'insufficient_privilege';
  end if;
  if old.status in ('released', 'reversed', 'unpaid')
     or (new.referee_id, new.referrer_id, new.trade_id, new.amount, new.transaction_id, new.created_at,
         new.unpaid_reason)
        is distinct from
        (old.referee_id, old.referrer_id, old.trade_id, old.amount, old.transaction_id, old.created_at,
         old.unpaid_reason)
     or (old.review_request_id is not null and new.review_request_id is distinct from old.review_request_id) then
    raise exception 'A settled or paid joining reward cannot change' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.joining_rewards
  for each row execute function private.guard_joining_rewards();
create trigger guard_truncate before truncate on public.joining_rewards
  for each statement execute function private.guard_joining_rewards();

-- Every referral share the admin took back: one per result line and generation, ever.
create table public.referral_share_reversals (
  id bigint generated always as identity primary key,
  participation_id bigint not null references public.trade_participations (id),
  generation smallint not null check (generation in (1, 2)),
  trade_id bigint not null references public.trades (id),
  referrer_id uuid not null references public.profiles (id),
  referee_id uuid not null references public.profiles (id),
  amount numeric(20, 6) not null check (amount > 0),
  shortfall numeric(20, 6) not null check (shortfall >= 0 and shortfall <= amount),
  reason text not null,
  request_id uuid not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  unique (participation_id, generation)
);
alter table public.referral_share_reversals enable row level security;
create index referral_share_reversals_request on public.referral_share_reversals (request_id);

create function private.referral_share_reversals_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'referral_share_reversals is append-only' using errcode = 'insufficient_privilege';
end;
$$;
create trigger append_only before update or delete on public.referral_share_reversals
  for each row execute function private.referral_share_reversals_append_only();
create trigger append_only_truncate before truncate on public.referral_share_reversals
  for each statement execute function private.referral_share_reversals_append_only();

-- Flags -------------------------------------------------------------------------------------

-- What two accounts share: a device, an identity number (any submission) or a withdrawal
-- address (any request). Empty when nothing.
create function private.referral_pair_flags(p_a uuid, p_b uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.array_remove(array[
    case when exists (
      select 1 from public.device_sightings x
      join public.device_sightings y on y.device_id = x.device_id
      where x.user_id = p_a and y.user_id = p_b) then 'shared_device' end,
    case when exists (
      select 1 from public.kyc_submissions x
      join public.kyc_submissions y on y.id_number_hash = x.id_number_hash
      where x.user_id = p_a and y.user_id = p_b) then 'shared_identity' end,
    case when exists (
      select 1 from public.withdrawal_addresses x
      join public.withdrawal_addresses y on y.address = x.address
      where x.user_id = p_a and y.user_id = p_b) then 'shared_withdrawal_address' end
  ], null)
$$;

-- The budget counts joining rewards ---------------------------------------------------------

-- What this month's prizes and joining rewards took from the budget (cancelled and reversed
-- ones gave it back).
create or replace function private.marketing_spent_this_month()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce((select pg_catalog.sum(p.amount) from public.challenge_prizes p
                    where p.status <> 'cancelled' and p.awarded_at >= private.marketing_month_start()), 0)
        + coalesce((select pg_catalog.sum(p.amount) from public.leaderboard_prizes p
                    where p.status <> 'cancelled' and p.awarded_at >= private.marketing_month_start()), 0)
        + coalesce((select pg_catalog.sum(r.amount) from public.joining_rewards r
                    where r.status in ('held', 'review', 'released')
                      and r.created_at >= private.marketing_month_start()), 0))::numeric(20, 6)
$$;

-- Paying, releasing, reversing --------------------------------------------------------------

create function private.release_joining_reward(p_reward public.joining_rewards)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('joining_reward_release', 'joining-reward-release:' || p_reward.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_reward.referrer_id),
        'amount', p_reward.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_reward.referrer_id),
        'amount', (-p_reward.amount)::text)),
    null, 'joining_reward', p_reward.id::text);
  update public.joining_rewards set status = 'released', settled_at = pg_catalog.now(), settle_transaction_id = tx
  where id = p_reward.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_reward.referrer_id, 'referral.join_reward_released',
    pg_catalog.jsonb_build_object('amount', p_reward.amount::text),
    'referral.join_reward_released:' || p_reward.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

create function private.reverse_joining_reward(p_reward public.joining_rewards, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('joining_reward_reverse', 'joining-reward-reverse:' || p_reward.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_reward.referrer_id),
        'amount', p_reward.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
        'amount', (-p_reward.amount)::text)),
    p_reason, 'joining_reward', p_reward.id::text);
  update public.joining_rewards set status = 'reversed', settled_at = pg_catalog.now(), settle_transaction_id = tx
  where id = p_reward.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_reward.referrer_id, 'referral.join_reward_reversed',
    pg_catalog.jsonb_build_object('amount', p_reward.amount::text),
    'referral.join_reward_reversed:' || p_reward.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- The moment a referee qualifies: pays the referrer's reward, or writes why it was not paid.
create function private.award_joining_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reward numeric(20, 6) := coalesce((private.setting_value('referral.join_reward') #>> '{}')::numeric(20, 6), 0);
  hold_for interval := private.setting_duration('referral.join_reward_hold');
  why text;
  free numeric(20, 6);
  found_flags text[];
  tx bigint;
  new_id bigint;
  release_time timestamptz;
begin
  if reward <= 0 then
    why := 'no_reward';
  elsif not coalesce(private.setting_boolean('referral.enabled'), false) then
    why := 'referral_off';
  elsif exists (select 1 from public.user_ranks r where r.user_id = new.referrer_id and r.rewards_suspended) then
    why := 'suspended';
  else
    -- The budget row first, then its account, as when the admin sets the budget.
    perform 1 from public.settings where key = 'marketing.monthly_budget' for update;
    perform private.sync_marketing_budget();
    free := coalesce(private.marketing_monthly(), 0) - private.marketing_spent_this_month()
      - private.marketing_reserved();
    if reward > free then
      why := 'no_budget';
    end if;
  end if;

  if why is null then
    begin
      tx := private.post_transaction('joining_reward', 'joining-reward:' || new.referee_id,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', reward::text),
          pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', new.referrer_id),
            'amount', (-reward)::text)),
        null, 'referral', new.referee_id::text);
    exception when check_violation then
      why := 'no_budget';
    end;
  end if;

  if why is not null then
    insert into public.joining_rewards (referee_id, referrer_id, trade_id, amount, status, unpaid_reason)
    values (new.referee_id, new.referrer_id, new.trade_id, reward, 'unpaid', why);
    return new;
  end if;

  found_flags := private.referral_pair_flags(new.referrer_id, new.referee_id);
  release_time := pg_catalog.now() + hold_for;
  insert into public.joining_rewards (
    referee_id, referrer_id, trade_id, amount, status, flags, transaction_id, release_at
  ) values (
    new.referee_id, new.referrer_id, new.trade_id, reward,
    case when found_flags <> '{}' and coalesce(private.setting_boolean('referral.hold_on_flag'), true)
      then 'review' else 'held' end,
    found_flags, tx, release_time
  )
  returning id into new_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (new.referrer_id, 'referral.join_reward',
    pg_catalog.jsonb_build_object('amount', reward::text, 'release_at', release_time),
    'referral.join_reward:' || new_id)
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;
create trigger award_joining_reward after insert on public.referral_qualifications
  for each row execute function private.award_joining_reward();

-- Releases every held reward whose hold has ended, unless the two accounts now share
-- something and the admin has not looked at it yet: that one waits for the review.
-- Returns how many were released.
create function private.run_joining_rewards()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  reward public.joining_rewards;
  found_flags text[];
  hold_flagged boolean := coalesce(private.setting_boolean('referral.hold_on_flag'), true);
  done integer := 0;
begin
  for reward in
    select * from public.joining_rewards r
    where r.status = 'held' and r.release_at <= pg_catalog.now()
    order by r.id
    for update skip locked
  loop
    if reward.reviewed_at is null then
      found_flags := private.referral_pair_flags(reward.referrer_id, reward.referee_id);
      if found_flags <> '{}' and hold_flagged then
        update public.joining_rewards set status = 'review', flags = found_flags where id = reward.id;
        continue;
      end if;
    end if;
    perform private.release_joining_reward(reward);
    done := done + 1;
  end loop;
  return done;
end;
$$;

-- The admin's decision ----------------------------------------------------------------------

-- Releases (p_release) or reverses a joining reward, with a reason and a fresh two-factor
-- code. Only a reward under review is released, and still after its hold; a held or
-- reviewed one may be reversed. One decision per reward. Returns the reward's status.
create function public.review_joining_reward(p_id bigint, p_release boolean, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  decision text := case when p_release then 'release' else 'reverse' end;
  why text := pg_catalog.btrim(p_reason);
  reward public.joining_rewards;
  done public.joining_rewards;
  before_status text;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_release is null then
    raise exception 'A request id and a decision are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.joining_rewards r where r.review_request_id = p_request_id;
  if found then
    if done.id <> p_id or done.review_decision <> decision then
      raise exception 'This request id was already used for a different change' using errcode = 'PT409';
    end if;
    return done.status;
  end if;
  if why is null or why = '' then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;

  select * into reward from public.joining_rewards r where r.id = p_id for update;
  if not found then
    raise exception 'Unknown joining reward: %', p_id using errcode = 'no_data_found';
  end if;
  if reward.status not in ('held', 'review') or reward.reviewed_at is not null then
    raise exception 'This joining reward was already decided' using errcode = 'PT409', hint = 'already_decided';
  end if;
  if p_release and reward.status <> 'review' then
    raise exception 'Only a reward under review is released by the admin; this one is released when its hold ends'
      using errcode = 'PT409', hint = 'not_in_review';
  end if;
  before_status := reward.status;

  update public.joining_rewards
  set reviewed_at = pg_catalog.now(), reviewed_by = auth.uid(), review_decision = decision,
    review_reason = why, review_request_id = p_request_id,
    status = case when p_release then 'held' else status end
  where id = reward.id
  returning * into reward;

  if not p_release then
    perform private.reverse_joining_reward(reward, why);
  elsif reward.release_at <= pg_catalog.now() then
    perform private.release_joining_reward(reward);
  end if;

  perform private.audit('referral.join_reward_' || decision, 'user', reward.referrer_id::text,
    pg_catalog.jsonb_build_object('joining_reward_id', reward.id, 'status', before_status),
    pg_catalog.jsonb_build_object('joining_reward_id', reward.id, 'referee_id', reward.referee_id,
      'amount', reward.amount::text, 'flags', reward.flags,
      'status', (select r.status from public.joining_rewards r where r.id = reward.id)),
    why);
  return (select r.status from public.joining_rewards r where r.id = reward.id);
end;
$$;

-- Referral share reversal -------------------------------------------------------------------

-- Takes back every referral share p_referrer received from p_referee's trades and has not
-- given back yet, with a reason and a fresh two-factor code. A share is what the latest
-- result line says plus what earlier corrections could not take back. Returns the total.
create function public.reverse_referral_shares(p_referrer uuid, p_referee uuid, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := pg_catalog.btrim(p_reason);
  revenue bigint;
  line record;
  gen integer;
  share_amount numeric(20, 6);
  short numeric(20, 6);
  total numeric(20, 6) := 0;
  total_short numeric(20, 6) := 0;
  first_gen integer;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.referral_share_reversals v where v.request_id = p_request_id) then
    if exists (select 1 from public.referral_share_reversals v where v.request_id = p_request_id
        and (v.referrer_id <> p_referrer or v.referee_id <> p_referee)) then
      raise exception 'This request id was already used for a different change' using errcode = 'PT409';
    end if;
    return (select pg_catalog.sum(v.amount)::numeric(20, 6)::text from public.referral_share_reversals v
            where v.request_id = p_request_id);
  end if;
  if why is null or why = '' then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;

  perform private.lock_settlement_accounts(array[p_referrer]);
  revenue := private.ledger_account('platform_revenue');

  for line in
    select l.*
    from public.trade_settlement_lines l
    join public.trades t on t.id = l.trade_id and t.status = 'closed'
    where l.user_id = p_referee
      and l.version = private.trade_version(l.trade_id)
      and (l.first_user = p_referrer or l.second_user = p_referrer)
    order by l.trade_id, l.participation_id
  loop
    foreach gen in array array[1, 2] loop
      continue when (case gen when 1 then line.first_user else line.second_user end) is distinct from p_referrer;
      continue when exists (select 1 from public.referral_share_reversals v
        where v.participation_id = line.participation_id and v.generation = gen);
      select (case gen when 1 then line.first_amount else line.second_amount end)
          + coalesce(pg_catalog.sum(case gen when 1 then s.first_shortfall else s.second_shortfall end), 0)
        into share_amount
      from public.trade_settlement_lines s
      where s.participation_id = line.participation_id;
      continue when share_amount <= 0;
      short := private.take_back(
        case gen when 1 then 'referral_first_correction' else 'referral_second_correction' end,
        'referral-reverse:' || line.participation_id || ':' || gen,
        p_referrer, share_amount, revenue, why, line.trade_id);
      insert into public.referral_share_reversals (
        participation_id, generation, trade_id, referrer_id, referee_id, amount, shortfall, reason,
        request_id, created_by
      ) values (
        line.participation_id, gen, line.trade_id, p_referrer, p_referee, share_amount, short, why,
        p_request_id, auth.uid()
      );
      total := total + share_amount;
      total_short := total_short + short;
      first_gen := coalesce(first_gen, gen);
    end loop;
  end loop;

  if total = 0 then
    raise exception 'There is no referral share to reverse' using errcode = 'PT409', hint = 'nothing_to_reverse';
  end if;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_referrer, 'referral.share_reversed',
    pg_catalog.jsonb_build_object('amount', total::text, 'generation', first_gen),
    'referral.share_reversed:' || p_request_id)
  on conflict (dedupe_key) do nothing;
  perform private.audit('referral.shares_reverse', 'user', p_referrer::text, null,
    pg_catalog.jsonb_build_object('referee_id', p_referee, 'amount', total::text,
      'shortfall', total_short::text),
    why);
  return total::text;
end;
$$;

-- A correction leaves a reversed share at 0 for its referrer: nothing is paid again and
-- nothing is taken twice; the difference stays with the platform. The rest is unchanged
-- from task 1.7.
create or replace function public.correct_trade_result(
  p_trade_id bigint,
  p_result_percent text,
  p_reason text,
  p_request_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  percent numeric;
  previous numeric;
  new_version integer;
  line record;
  prev public.trade_settlement_lines;
  users uuid[];
  key text;
  trading bigint := private.ledger_account('trading_account');
  revenue bigint := private.ledger_account('platform_revenue');
  d_result numeric;
  d_fee numeric;
  d_first numeric;
  d_second numeric;
  short_user numeric;
  short_first numeric;
  short_second numeric;
  changed integer := 0;
  shortfall_total numeric := 0;
begin
  perform private.require_permission('trades.manage', true);
  if private.trade_action_seen(p_request_id, p_trade_id, 'correct') then
    return (select count(*)::integer from public.trade_settlement_lines l
            where l.trade_id = p_trade_id and l.version = private.trade_version(p_trade_id));
  end if;
  perform private.require_reason(p_reason);
  percent := private.parse_result_percent(p_result_percent);

  select * into trade from public.trades t where t.id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'closed' then
    raise exception 'Only a closed trade''s result can be corrected; this one is %', trade.status
      using errcode = 'PT409', hint = 'not_closed';
  end if;
  previous := private.trade_result_percent(trade);
  if percent = previous then
    raise exception 'The result is already % percent', previous using errcode = 'PT409', hint = 'same_result';
  end if;
  new_version := private.trade_version(trade.id) + 1;

  select coalesce(pg_catalog.array_agg(distinct u), '{}') into users
  from private.compute_lines(trade, percent) l
  cross join lateral unnest(array[l.user_id, l.first_user, l.second_user]) as u
  where u is not null;
  perform private.lock_settlement_accounts(users);

  insert into public.trade_corrections (trade_id, version, result_percent, reason, created_by)
  values (trade.id, new_version, percent, pg_catalog.btrim(p_reason), auth.uid());

  for line in select * from private.compute_lines(trade, percent) loop
    select * into prev from public.trade_settlement_lines l
    where l.participation_id = line.participation_id and l.version = new_version - 1;
    key := 'trade-correct:' || trade.id::text || ':' || new_version::text || ':'
      || line.participation_id::text || ':';
    d_result := (line.profit - line.loss) - (prev.profit - prev.loss);
    d_fee := line.fee - prev.fee;
    d_first := line.first_amount - prev.first_amount;
    d_second := line.second_amount - prev.second_amount;
    -- A share the admin reversed stays at 0 for its referrer: the difference stays with
    -- the platform (task 2.1 part C).
    if exists (select 1 from public.referral_share_reversals v
               where v.participation_id = line.participation_id and v.generation = 1) then
      d_first := 0;
    end if;
    if exists (select 1 from public.referral_share_reversals v
               where v.participation_id = line.participation_id and v.generation = 2) then
      d_second := 0;
    end if;
    short_user := 0;
    short_first := 0;
    short_second := 0;

    -- Money back to the user first, so what is taken next can use it.
    if d_fee < 0 then
      perform private.post_trade_movement('performance_fee_correction', key || 'fee',
        private.entry(revenue, -d_fee)
          || private.entry(private.ledger_account('available', line.user_id), d_fee),
        p_reason, trade.id);
    end if;
    if d_first < 0 then
      short_first := private.take_back('referral_first_correction', key || 'first',
        line.first_user, -d_first, revenue, p_reason, trade.id);
    end if;
    if d_second < 0 then
      short_second := private.take_back('referral_second_correction', key || 'second',
        line.second_user, -d_second, revenue, p_reason, trade.id);
    end if;
    if d_result > 0 then
      perform private.post_trade_movement('trade_result_correction', key || 'result',
        private.entry(trading, d_result)
          || private.entry(private.ledger_account('available', line.user_id), -d_result),
        p_reason, trade.id);
    elsif d_result < 0 then
      short_user := private.take_back('trade_result_correction', key || 'result',
        line.user_id, -d_result, trading, p_reason, trade.id);
    end if;
    if d_fee > 0 then
      short_user := short_user + private.take_back('performance_fee_correction', key || 'fee',
        line.user_id, d_fee, revenue, p_reason, trade.id);
    end if;
    if d_first > 0 then
      perform private.post_trade_movement('referral_first_correction', key || 'first',
        private.entry(revenue, d_first)
          || private.entry(private.ledger_account('available', line.first_user), -d_first),
        p_reason, trade.id);
    end if;
    if d_second > 0 then
      perform private.post_trade_movement('referral_second_correction', key || 'second',
        private.entry(revenue, d_second)
          || private.entry(private.ledger_account('available', line.second_user), -d_second),
        p_reason, trade.id);
    end if;

    insert into public.trade_settlement_lines (
      trade_id, participation_id, user_id, version, result_percent, amount, fee_percent,
      profit, loss, fee, first_user, first_percent, first_amount, second_user, second_percent, second_amount,
      user_shortfall, first_shortfall, second_shortfall
    ) values (
      trade.id, line.participation_id, line.user_id, new_version, percent, line.amount, line.fee_percent,
      line.profit, line.loss, line.fee, line.first_user, line.first_percent, line.first_amount,
      line.second_user, line.second_percent, line.second_amount,
      short_user, short_first, short_second
    );
    shortfall_total := shortfall_total + short_user + short_first + short_second;

    if d_result - d_fee <> 0 then
      changed := changed + 1;
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.user_id, 'trade.corrected',
        pg_catalog.jsonb_build_object(
          'trade_id', trade.id, 'version', new_version, 'result_percent', percent::text,
          'change', (d_result - d_fee)::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'trade-corrected:' || trade.id::text || ':' || new_version::text || ':' || line.user_id::text)
      on conflict (dedupe_key) do nothing;
    end if;
    if d_first <> 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.first_user, 'referral.share_corrected',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 1,
          'change', d_first::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'referral-corrected:' || line.participation_id::text || ':' || new_version::text || ':first')
      on conflict (dedupe_key) do nothing;
    end if;
    if d_second <> 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.second_user, 'referral.share_corrected',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 2,
          'change', d_second::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'referral-corrected:' || line.participation_id::text || ':' || new_version::text || ':second')
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'correct', auth.uid());
  perform private.audit('trade.correct', 'trade', trade.id::text,
    pg_catalog.jsonb_build_object('result_percent', previous::text, 'version', new_version - 1),
    pg_catalog.jsonb_build_object('result_percent', percent::text, 'version', new_version,
      'shortfall', shortfall_total::numeric(20, 6)::text),
    pg_catalog.btrim(p_reason));
  return changed;
end;
$$;

-- Held rewards are released every ten minutes.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('joining-rewards', '*/10 * * * *', 'select private.run_joining_rewards()');
  end if;
end;
$$;

revoke all on function private.guard_joining_rewards() from public, anon, authenticated, service_role;
revoke all on function private.referral_share_reversals_append_only() from public, anon, authenticated, service_role;
revoke all on function private.referral_pair_flags(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.release_joining_reward(public.joining_rewards) from public, anon, authenticated, service_role;
revoke all on function private.reverse_joining_reward(public.joining_rewards, text)
  from public, anon, authenticated, service_role;
revoke all on function private.award_joining_reward() from public, anon, authenticated, service_role;
revoke all on function private.run_joining_rewards() from public, anon, authenticated, service_role;
revoke all on function public.review_joining_reward(bigint, boolean, text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.reverse_referral_shares(uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.review_joining_reward(bigint, boolean, text, uuid) to authenticated;
grant execute on function public.reverse_referral_shares(uuid, uuid, text, uuid) to authenticated;
