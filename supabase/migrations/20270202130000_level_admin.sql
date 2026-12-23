-- Task 2.1 part D1: level extras and what the admin reads about levels, ranks and rewards.
--
-- Approved by the owner with the task 2.1 plan (2026-12-22), question 8 (a):
--  - A daily withdrawal limit per level. Each value is empty until the owner sets it; an
--    empty level value falls back to the platform's limit, and a limit the admin set for
--    one subscriber still comes first.
--  - Withdrawal priority by level. CLAUDE.md gives it to Gold and above; the admin can
--    change it per level. Priority requests come first in the admin's queue.
-- Private trades by minimum level wait for the owner's answer on how a lower level sees them.

-- Settings ----------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
)
select 'levels.' || l.name || '.daily_withdrawal_limit', 'levels', 'decimal', 'usdt', 0::numeric, null::numeric, true, false,
  'Most a ' || l.name || ' subscriber may request to withdraw in one UTC day. Empty: the platform''s limit.'
from unnest(array['bronze', 'silver', 'gold', 'platinum', 'diamond']) as l(name)
union all
select 'levels.' || l.name || '.withdrawal_priority', 'levels', 'boolean', null, null::numeric, null::numeric, false, false,
  'Whether a ' || l.name || ' subscriber''s withdrawals come first in the admin''s queue.'
from unnest(array['bronze', 'silver', 'gold', 'platinum', 'diamond']) as l(name);

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('levels.bronze.withdrawal_priority', 'false', pg_catalog.now(),
    'Approved by the owner with the task 2.1 plan (2026-12-22): Gold and above', '2a1c0000-0000-4000-8000-0000000d0001'),
  ('levels.silver.withdrawal_priority', 'false', pg_catalog.now(),
    'Approved by the owner with the task 2.1 plan (2026-12-22): Gold and above', '2a1c0000-0000-4000-8000-0000000d0002'),
  ('levels.gold.withdrawal_priority', 'true', pg_catalog.now(),
    'Approved by the owner with the task 2.1 plan (2026-12-22): Gold and above', '2a1c0000-0000-4000-8000-0000000d0003'),
  ('levels.platinum.withdrawal_priority', 'true', pg_catalog.now(),
    'Approved by the owner with the task 2.1 plan (2026-12-22): Gold and above', '2a1c0000-0000-4000-8000-0000000d0004'),
  ('levels.diamond.withdrawal_priority', 'true', pg_catalog.now(),
    'Approved by the owner with the task 2.1 plan (2026-12-22): Gold and above', '2a1c0000-0000-4000-8000-0000000d0005');

-- Withdrawals ---------------------------------------------------------------------------

-- The user's daily limits: their own when the admin set one, else their level's when the
-- owner set one, else the platform's. Null means unlimited.
create or replace function private.withdrawal_daily_limits(
  p_user uuid, out amount_limit numeric, out count_limit integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  controls public.withdrawal_user_controls;
  level_key text := 'levels.' || private.user_level(p_user) || '.daily_withdrawal_limit';
begin
  select * into controls from public.withdrawal_user_controls c where c.user_id = p_user;
  amount_limit := controls.daily_amount_limit;
  count_limit := controls.daily_count_limit;
  if controls.daily_amount_limit is null then
    if private.setting_value(level_key) is not null then
      if not private.setting_is_unlimited(level_key) then
        amount_limit := private.setting_numeric(level_key);
      end if;
    elsif not private.setting_is_unlimited('withdrawals.daily_amount_limit') then
      amount_limit := private.setting_numeric('withdrawals.daily_amount_limit');
    end if;
  end if;
  if count_limit is null and not private.setting_is_unlimited('withdrawals.daily_count_limit') then
    count_limit := private.setting_numeric('withdrawals.daily_count_limit')::integer;
  end if;
end;
$$;

-- Whether a level puts its withdrawals first. An empty value, or no such level, means no.
create function private.level_withdrawal_priority(p_level text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')
    then coalesce((private.setting_value('levels.' || p_level || '.withdrawal_priority'))::boolean, false)
    else false end;
$$;

-- The admin's queue, now with the subscriber's level and priority: waiting requests with
-- priority come first, then everything newest first, as before.
drop function public.admin_list_withdrawals(text);
create function public.admin_list_withdrawals(p_status text default null)
returns table (
  id bigint,
  user_id uuid,
  email text,
  address text,
  amount text,
  fee text,
  net text,
  status text,
  created_at timestamptz,
  email_confirmed_at timestamptz,
  approved_at timestamptz,
  batch_id bigint,
  tx_hash text,
  broadcast_at timestamptz,
  problem text,
  problem_detail text,
  finished_at timestamptz,
  end_reason text,
  kyc_status text,
  address_since timestamptz,
  sent_before integer,
  user_paused boolean,
  user_level text,
  priority boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return query
  with listed as (
    select w.*, private.user_level(w.user_id) as level_now
    from public.withdrawals w
    where case when p_status is null
      then w.status in ('pending', 'approved', 'in_batch', 'broadcast')
      else w.status = p_status end
    order by w.id desc
    limit 200
  )
  select w.id, w.user_id, u.email::text, w.address, w.amount::text, w.fee::text, w.net::text, w.status,
    w.created_at, w.email_confirmed_at, w.approved_at, w.batch_id, w.tx_hash, w.broadcast_at, w.problem,
    w.problem_detail, w.finished_at, w.end_reason,
    coalesce(k.status, 'unverified'), a.reviewed_at,
    (select count(*)::integer from public.withdrawals s
     where s.user_id = w.user_id and s.status = 'sent' and s.id < w.id),
    coalesce(c.paused, false),
    w.level_now,
    private.level_withdrawal_priority(w.level_now)
  from listed w
  join auth.users u on u.id = w.user_id
  join public.withdrawal_addresses a on a.id = w.address_id
  left join public.kyc_status k on k.user_id = w.user_id
  left join public.withdrawal_user_controls c on c.user_id = w.user_id
  order by
    w.status = 'pending'
      and private.level_withdrawal_priority(w.level_now) desc,
    w.id desc;
end;
$$;

-- What the admin reads ------------------------------------------------------------------

-- One subscriber's level, rank and joining reward, as the engines see them now.
create function public.admin_get_member_standing(p_user uuid)
returns table (
  level text,
  stored_level text,
  capital_average text,
  level_pinned text,
  level_pinned_until timestamptz,
  level_below_since timestamptz,
  level_notice_sent_at timestamptz,
  team_rank text,
  stored_rank text,
  direct_active integer,
  second_active integer,
  rank_pinned text,
  rank_pinned_until timestamptz,
  rank_below_since timestamptz,
  rank_notice_sent_at timestamptz,
  rewards_suspended boolean,
  joining_reward_id bigint,
  joining_reward_status text,
  joining_rewards_earned integer,
  -- Whoever invited this subscriber's referrer: the second generation, for taking back shares.
  second_referrer uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such subscriber' using errcode = 'no_data_found';
  end if;
  return query
  select private.user_level(p_user), l.level, private.capital_average(p_user)::text,
    l.pinned_level, l.pinned_until, l.below_since, l.notice_sent_at,
    private.user_rank(p_user), r.team_rank, counts.direct_active, counts.second_active,
    r.pinned_rank, r.pinned_until, r.below_since, r.notice_sent_at, coalesce(r.rewards_suspended, false),
    j.id, j.status,
    (select count(*)::integer from public.joining_rewards e
     where e.referrer_id = p_user and e.status in ('held', 'review', 'released')),
    (select g.referrer_id from public.profiles p join public.profiles g on g.id = p.referrer_id where p.id = p_user)
  from private.team_active_counts(p_user) counts
  left join public.user_levels l on l.user_id = p_user
  left join public.user_ranks r on r.user_id = p_user
  left join public.joining_rewards j on j.referee_id = p_user;
end;
$$;

-- One subscriber's level and rank history, newest first: changes, pins and suspensions.
create function public.admin_list_member_changes(p_user uuid)
returns table (
  scope text,
  kind text,
  from_value text,
  to_value text,
  reason text,
  created_by uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  return query
  select * from (
    select 'level'::text, c.kind, c.from_level, c.to_level, c.reason, c.created_by, c.created_at
    from public.level_changes c where c.user_id = p_user
    union all
    select 'rank'::text, c.kind, c.from_rank, c.to_rank, c.reason, c.created_by, c.created_at
    from public.rank_changes c where c.user_id = p_user
  ) changes
  order by 7 desc
  limit 200;
end;
$$;

-- Joining rewards for the admin. With no status: those waiting for a review first, then
-- those still held, by when they release. A status lists that status only, newest first.
create function public.admin_list_joining_rewards(p_status text default null)
returns table (
  id bigint,
  referee_id uuid,
  referee_email text,
  referrer_id uuid,
  referrer_email text,
  trade_id bigint,
  amount text,
  status text,
  unpaid_reason text,
  flags text[],
  release_at timestamptz,
  created_at timestamptz,
  reviewed_at timestamptz,
  review_decision text,
  review_reason text,
  settled_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  if p_status is not null
    and p_status not in ('held', 'review', 'released', 'reversed', 'unpaid')
  then
    raise exception 'Unknown status %', p_status using errcode = 'invalid_parameter_value';
  end if;
  return query
  select j.id, j.referee_id, ee.email::text, j.referrer_id, er.email::text, j.trade_id, j.amount::text,
    j.status, j.unpaid_reason, j.flags, j.release_at, j.created_at, j.reviewed_at, j.review_decision,
    j.review_reason, j.settled_at
  from public.joining_rewards j
  join auth.users ee on ee.id = j.referee_id
  join auth.users er on er.id = j.referrer_id
  where case when p_status is null then j.status in ('review', 'held') else j.status = p_status end
  order by
    case when p_status is null then j.status <> 'review' end,
    case when p_status is null then j.release_at end,
    j.id desc
  limit 200;
end;
$$;

revoke all on function private.level_withdrawal_priority(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_withdrawals(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_member_standing(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_member_changes(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_joining_rewards(text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_withdrawals(text) to authenticated;
grant execute on function public.admin_get_member_standing(uuid) to authenticated;
grant execute on function public.admin_list_member_changes(uuid) to authenticated;
grant execute on function public.admin_list_joining_rewards(text) to authenticated;
