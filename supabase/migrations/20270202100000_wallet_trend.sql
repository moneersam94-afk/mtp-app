-- The wallet card's trend line and this week's trade result (visual refresh, approved by the
-- owner on 2026-12-22). Read only: both come from the caller's own ledger entries, never from
-- a stored figure, and neither moves money.

-- The caller's total at the end of each UTC day, oldest first, the last row being today. The
-- total is the same one get_my_balances shows: available, in trades, in positions, casino and
-- pending withdrawal. Pending rewards are not in it.
create function public.get_my_balance_trend(p_days integer default 30)
returns table (day date, total text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  today date := (pg_catalog.now() at time zone 'UTC')::date;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_days is null or p_days < 2 or p_days > 90 then
    raise exception 'Days must be between 2 and 90' using errcode = 'invalid_parameter_value';
  end if;

  return query
  with moves as (
    -- Credit-normal accounts: the balance is minus the sum of the entries.
    select (t.created_at at time zone 'UTC')::date as on_day, -e.amount as amount
    from public.ledger_entries e
    join public.ledger_accounts a on a.id = e.account_id
    join public.ledger_transactions t on t.id = e.transaction_id
    where a.owner_id = me
      and a.code in ('available', 'in_trades', 'in_positions', 'casino', 'pending_withdrawal')
  ),
  days as (
    select g::date as on_day
    from pg_catalog.generate_series(
      (today - (p_days - 1))::timestamp, today::timestamp, interval '1 day'
    ) as g
  )
  select
    d.on_day,
    coalesce((select pg_catalog.sum(m.amount) from moves m where m.on_day <= d.on_day), 0)
      ::numeric(20, 6)::text
  from days d
  order by d.on_day;
end;
$$;

-- This week's trade result, the week starting Monday 00:00 UTC. It counts exactly what the
-- month figure of get_my_wallet_stats counts: results, with their corrections.
create function public.get_my_trade_result_this_week()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  week_start timestamptz := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
  result numeric;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  select coalesce(pg_catalog.sum(-e.amount), 0)
  into result
  from public.ledger_entries e
  join public.ledger_accounts a on a.id = e.account_id and a.owner_id = me
  join public.ledger_transactions t on t.id = e.transaction_id
  join public.ledger_transaction_types ty on ty.key = t.type
  where ty.category <> 'platform' and ty.category <> 'trade'
    and t.created_at >= week_start
    and (t.type = 'trade_result_correction' or ty.category = 'trade_result');

  return result::numeric(20, 6)::text;
end;
$$;

revoke all on function public.get_my_balance_trend(integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_trade_result_this_week() from public, anon, authenticated, service_role;
grant execute on function public.get_my_balance_trend(integer) to authenticated;
grant execute on function public.get_my_trade_result_this_week() to authenticated;
