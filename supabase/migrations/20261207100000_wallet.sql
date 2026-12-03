-- The wallet screen (task 1.4): the user's own history and statistics, read from the
-- ledger. Nothing here writes money.

-- Every transaction type says what it means to a user, for the history filter and the
-- statistics. "platform" types never reach a user's history: they move the platform's own
-- money, or wait for an admin before reaching anyone. No default: each new type (with its
-- task) has to choose.
alter table public.ledger_transaction_types add column category text;

update public.ledger_transaction_types set category = case key
  when 'capital_injection' then 'platform'
  when 'marketing_funding' then 'platform'
  when 'correction' then 'correction'
  when 'deposit' then 'deposit'
  when 'deposit_held' then 'platform'
  when 'deposit_release' then 'deposit'
end;

alter table public.ledger_transaction_types
  alter column category set not null,
  add constraint ledger_transaction_types_category check (category in (
    'deposit', 'withdrawal', 'withdrawal_fee', 'trade', 'trade_result', 'performance_fee',
    'referral_reward_gen1', 'referral_reward_gen2', 'joining_reward', 'challenge_reward',
    'correction', 'platform'
  ));

-- The caller's history, newest first, one row per movement on one of their four balances.
-- The amount is from the user's side: positive when their balance grew. Pages of up to
-- 1000 rows; the next page starts below the last entry id shown (p_before).
create function public.get_my_wallet_history(
  p_category text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_before bigint default null,
  p_limit integer default 50
)
returns table (
  entry_id bigint,
  created_at timestamptz,
  type text,
  category text,
  account text,
  amount text,
  tx_hash text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'A page holds 1 to 1000 rows' using errcode = 'invalid_parameter_value';
  end if;
  if p_category = 'platform' then
    raise exception 'Unknown category: %', p_category using errcode = 'invalid_parameter_value';
  end if;

  return query
  select
    e.id,
    t.created_at,
    t.type,
    ty.category,
    a.code,
    (-e.amount)::numeric(20, 6)::text,
    -- Deposits keep the chain transaction, so the user can look it up on BscScan.
    case when t.reference_type = 'deposit' and t.reference_id ~ '^self:0x[0-9a-f]{64}:[0-9]+$'
      then pg_catalog.split_part(t.reference_id, ':', 2) end
  from public.ledger_entries e
  join public.ledger_accounts a on a.id = e.account_id and a.owner_id = me
  join public.ledger_transactions t on t.id = e.transaction_id
  join public.ledger_transaction_types ty on ty.key = t.type
  where ty.category <> 'platform'
    and (p_category is null or ty.category = p_category)
    and (p_from is null or t.created_at >= p_from)
    and (p_to is null or t.created_at < p_to)
    and (p_before is null or e.id < p_before)
  order by e.id desc
  limit p_limit;
end;
$$;

-- The caller's totals, all time and this month (UTC). Amounts are exact text, positive:
-- money in (deposits, rewards) and money out (withdrawals, fees) are each a total; the trade
-- result keeps its sign.
create function public.get_my_wallet_stats()
returns table (
  deposits text,
  withdrawals text,
  trade_result text,
  trade_result_this_month text,
  performance_fees text,
  withdrawal_fees text,
  referral_rewards_gen1 text,
  referral_rewards_gen2 text,
  joining_rewards text,
  challenge_rewards text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  month_start timestamptz := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  return query
  with movements as (
    select ty.category as category, t.created_at as created_at, -e.amount as amount
    from public.ledger_entries e
    join public.ledger_accounts a on a.id = e.account_id and a.owner_id = me
    join public.ledger_transactions t on t.id = e.transaction_id
    join public.ledger_transaction_types ty on ty.key = t.type
    -- Moves between a user's own balances (into a trade and back) are not money in or out.
    where ty.category <> 'platform' and ty.category <> 'trade'
  ),
  sums as (
    select
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'deposit'), 0) as s_deposits,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'withdrawal'), 0) as s_withdrawals,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'trade_result'), 0) as s_trade,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'trade_result' and m.created_at >= month_start), 0) as s_trade_month,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'performance_fee'), 0) as s_performance_fees,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'withdrawal_fee'), 0) as s_withdrawal_fees,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'referral_reward_gen1'), 0) as s_gen1,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'referral_reward_gen2'), 0) as s_gen2,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'joining_reward'), 0) as s_joining,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'challenge_reward'), 0) as s_challenge
    from movements m
  )
  select
    s_deposits::numeric(20, 6)::text, s_withdrawals::numeric(20, 6)::text,
    s_trade::numeric(20, 6)::text, s_trade_month::numeric(20, 6)::text,
    s_performance_fees::numeric(20, 6)::text, s_withdrawal_fees::numeric(20, 6)::text,
    s_gen1::numeric(20, 6)::text, s_gen2::numeric(20, 6)::text,
    s_joining::numeric(20, 6)::text, s_challenge::numeric(20, 6)::text
  from sums;
end;
$$;

revoke all on function public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_wallet_stats() from public, anon, authenticated, service_role;
grant execute on function public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer) to authenticated;
grant execute on function public.get_my_wallet_stats() to authenticated;
