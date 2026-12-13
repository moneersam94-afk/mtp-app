-- Redesign step 10b: the levels screen. Read only: the five investment levels and the rules
-- that move an account between them, straight from the settings, so the screen never holds
-- a number of its own. Nothing here decides a level, a fee or a limit; the trading functions
-- keep doing that.
--
-- Each value comes back as text: a number, 'unlimited', or null while the owner has not set
-- it (the screen then says "set later"). Durations come back in whole days.

create function public.get_level_table()
returns table (
  level text,
  min_capital text,
  weekly_trades text,
  performance_fee text,
  trade_cap text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  return query
  select l.name,
    private.setting_value('levels.' || l.name || '.min_capital') #>> '{}',
    private.setting_value('levels.' || l.name || '.weekly_trades') #>> '{}',
    private.setting_value('levels.' || l.name || '.performance_fee') #>> '{}',
    private.setting_value('levels.' || l.name || '.trade_cap') #>> '{}'
  from unnest(array['bronze', 'silver', 'gold', 'platinum', 'diamond']) with ordinality as l(name, n)
  order by l.n;
end;
$$;

create function public.get_level_rules()
returns table (
  average_days integer,
  downgrade_days integer,
  notice_days integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  average_period jsonb;
  downgrade_grace jsonb;
  downgrade_notice jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  -- Read into variables first: plpgsql_check plans the query and runs stable lookups early.
  average_period := private.setting_value('levels.capital_average_period');
  downgrade_grace := private.setting_value('levels.downgrade_grace');
  downgrade_notice := private.setting_value('levels.downgrade_notice');

  return query
  select extract(day from (average_period #>> '{}')::interval)::integer,
    extract(day from (downgrade_grace #>> '{}')::interval)::integer,
    extract(day from (downgrade_notice #>> '{}')::interval)::integer;
end;
$$;

revoke all on function public.get_level_table() from public, anon, authenticated, service_role;
revoke all on function public.get_level_rules() from public, anon, authenticated, service_role;
grant execute on function public.get_level_table() to authenticated;
grant execute on function public.get_level_rules() to authenticated;
