-- Redesign step 6: the Team screen. Read only: nothing here moves money or changes a row.
-- Decisions approved by the owner (2026-12-10):
--  1. The caller reads their own referral code, their two generations and the rank ladder.
--     Nobody reads another account's code, and no generation past the second is shown.
--  2. A member is shown by the first two letters of the username only, never the whole
--     name, a balance, an amount joined or an email.
--  3. Active = joined a real trade (not refunded) within ranks.active_window.
--  4. Ranks are not computed yet: closing a trade pays every referrer as a Member
--     (task 1.7), so the rank shown is Member until the rank engine is built.
--  5. A member's rewards are the referral shares fixed on the latest result line of each
--     of their trades. The totals on the screen come from the ledger (get_my_wallet_stats).

-- How a member is shown: two letters of the username, or nothing.
create function private.team_short_name(p_username text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_username is null then null else pg_catalog.left(p_username, 2) end
$$;

-- Whether a member joined a real trade within the active window.
create function private.team_member_active(p_user uuid, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.trade_participations p
    where p.user_id = p_user and p.status = 'active' and p.joined_at >= p_since
  )
$$;

-- The caller's code, whether referral rewards are paid yet, the rank, the team counts and
-- the active window in days.
create function public.get_my_team()
returns table (
  referral_code text,
  rewards_on boolean,
  team_rank text,
  direct_total integer,
  direct_active integer,
  second_total integer,
  second_active integer,
  active_days integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  active_window interval;
  since timestamptz;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  active_window := private.setting_duration('ranks.active_window');
  since := pg_catalog.now() - active_window;

  return query
  with first_gen as (
    select p.id from public.profiles p where p.referrer_id = me
  ),
  second_gen as (
    select p.id from public.profiles p join first_gen f on p.referrer_id = f.id
  )
  select
    mine.referral_code,
    private.setting_boolean('referral.enabled'),
    'member'::text,
    (select pg_catalog.count(*)::integer from first_gen),
    (select pg_catalog.count(*)::integer from first_gen f where private.team_member_active(f.id, since)),
    (select pg_catalog.count(*)::integer from second_gen),
    (select pg_catalog.count(*)::integer from second_gen s where private.team_member_active(s.id, since)),
    -- The window in whole days, for the screen's "active" explanation.
    (pg_catalog.date_part('epoch', active_window) / 86400)::integer
  from public.profiles mine
  where mine.id = me;
end;
$$;

-- One generation of the caller's team, newest first: the short name, when they joined,
-- whether they are active and the referral shares the caller earned from their trades.
create function public.get_my_team_members(p_generation integer, p_limit integer default 100)
returns table (
  short_name text,
  joined_at timestamptz,
  is_active boolean,
  rewards text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  since timestamptz;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_generation is null or p_generation not in (1, 2) then
    raise exception 'A team has two generations' using errcode = 'invalid_parameter_value';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'Between 1 and 200 members at a time' using errcode = 'invalid_parameter_value';
  end if;
  since := pg_catalog.now() - private.setting_duration('ranks.active_window');

  return query
  with members as (
    select p.id, p.username, p.created_at
    from public.profiles p
    where (p_generation = 1 and p.referrer_id = me)
      or (p_generation = 2 and p.referrer_id in (select f.id from public.profiles f where f.referrer_id = me))
  ),
  latest as (
    select distinct on (l.participation_id) l.user_id, l.first_user, l.first_amount,
      l.second_user, l.second_amount
    from public.trade_settlement_lines l
    where l.user_id in (select m.id from members m)
    order by l.participation_id, l.version desc
  ),
  earned as (
    select l.user_id,
      pg_catalog.sum(case when p_generation = 1 and l.first_user = me then l.first_amount
                          when p_generation = 2 and l.second_user = me then l.second_amount
                          else 0 end) as amount
    from latest l
    group by l.user_id
  )
  select
    private.team_short_name(m.username),
    m.created_at,
    private.team_member_active(m.id, since),
    coalesce(e.amount, 0)::numeric(20, 6)::text
  from members m
  left join earned e on e.user_id = m.id
  order by m.created_at desc, m.id
  limit p_limit;
end;
$$;

-- The rank ladder from the settings, lowest first: what each rank needs and pays.
create function public.get_team_ranks()
returns table (
  team_rank text,
  direct_active integer,
  second_active integer,
  first_share text,
  second_share text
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
  select r.name,
    private.setting_numeric('ranks.' || r.name || '.direct_active')::integer,
    private.setting_numeric('ranks.' || r.name || '.gen2_active')::integer,
    private.setting_numeric('ranks.' || r.name || '.gen1_share')::text,
    private.setting_numeric('ranks.' || r.name || '.gen2_share')::text
  from unnest(array['member', 'ambassador', 'gold_ambassador', 'partner']) with ordinality as r(name, n)
  order by r.n;
end;
$$;

revoke all on function private.team_short_name(text) from public, anon, authenticated, service_role;
revoke all on function private.team_member_active(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.get_my_team() from public, anon, authenticated, service_role;
revoke all on function public.get_my_team_members(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_team_ranks() from public, anon, authenticated, service_role;
grant execute on function public.get_my_team() to authenticated;
grant execute on function public.get_my_team_members(integer, integer) to authenticated;
grant execute on function public.get_team_ranks() to authenticated;
