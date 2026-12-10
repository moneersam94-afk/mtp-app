-- A member is active when they took part in a real trade inside the window, whatever
-- became of the trade afterwards: a closed trade still counts, a refunded one (the trade
-- was cancelled) does not. The first versions counted only trades still open, so a member
-- stopped counting the moment their trade closed (CI, team.test.sql tests 13-17).

create or replace function private.team_member_active(p_user uuid, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.trade_participations p
    where p.user_id = p_user and p.status <> 'refunded' and p.joined_at >= p_since
  )
$$;

create or replace function private.challenge_task_progress(
  p_user uuid, p_template text, p_from timestamptz, p_to timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_template
    when 'kyc_approved' then (
      select least(pg_catalog.count(*), 1)::integer from public.kyc_submissions k
      where k.user_id = p_user and k.status = 'approved' and k.reviewed_at between p_from and p_to)
    when 'two_factor_on' then (
      select least(pg_catalog.count(*), 1)::integer from auth.mfa_factors f
      where f.user_id = p_user and f.status = 'verified'
        and coalesce(f.updated_at, f.created_at) between p_from and p_to)
    when 'auto_participation_on' then (
      select pg_catalog.count(*)::integer from public.auto_participation a
      where a.user_id = p_user and a.enabled and a.enabled_at between p_from and p_to)
    when 'invite_active' then (
      select pg_catalog.count(*)::integer from public.profiles r
      where r.referrer_id = p_user and r.created_at between p_from and p_to
        and exists (select 1 from public.trade_participations p
          where p.user_id = r.id and p.status <> 'refunded' and p.joined_at between p_from and p_to))
    else 0
  end
$$;

revoke all on function private.team_member_active(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.challenge_task_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
