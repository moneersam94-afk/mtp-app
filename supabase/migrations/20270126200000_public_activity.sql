-- The landing page's activity list (task 1.13, owner decision 2026-12-22): recent sign-ups
-- and people starting with real money, shown by username only, for people who chose it.
--
-- Privacy rules:
-- - Opt-in only. The choice is off until the person turns it on, at sign-up (the welcome
--   page) or later in profile settings, and turning it off hides every entry at once.
-- - Only a chosen username, its picture and the minute of the event leave the database:
--   never an amount, an address, an email, a name or a country.
-- - Only people who chose a username appear; a suspended account does not.
-- - "Started with real money" is the first deposit that reached the person's balance. It
--   says nothing of the amount.

alter table public.profiles
  add column show_in_activity boolean not null default false;

-- A person's own choice.
create function public.get_my_activity_visibility()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p.show_in_activity from public.profiles p where p.id = private.require_user();
$$;

create function public.set_my_activity_visibility(p_show boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_show is null then
    raise exception 'The choice is yes or no' using errcode = '22023';
  end if;
  update public.profiles p set show_in_activity = p_show where p.id = me;
  return p_show;
end;
$$;

-- The public list: the newest entries first, at most eight. Open before signing in.
create function public.get_recent_activity()
returns table (kind text, username text, avatar_path text, happened_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with shown as (
    select p.id, p.username, p.avatar_path, p.created_at
    from public.profiles p
    where p.show_in_activity and p.username is not null and not private.is_suspended(p.id)
  ), events as (
    select 'joined'::text as kind, s.username, s.avatar_path, s.created_at as happened_at
    from shown s
    union all
    select 'went_real', s.username, s.avatar_path, f.first_at
    from shown s
    cross join lateral (
      select min(d.created_at) as first_at
      from public.deposits d
      where d.user_id = s.id and d.status in ('credited', 'released')
    ) f
    where f.first_at is not null
  )
  select e.kind, e.username, e.avatar_path, pg_catalog.date_trunc('minute', e.happened_at)
  from events e
  order by e.happened_at desc, e.kind, e.username
  limit 8;
$$;

revoke all on function public.get_my_activity_visibility(), public.set_my_activity_visibility(boolean),
  public.get_recent_activity() from public, anon, authenticated, service_role;
grant execute on function public.get_my_activity_visibility(), public.set_my_activity_visibility(boolean)
  to authenticated;
grant execute on function public.get_recent_activity() to anon, authenticated;
