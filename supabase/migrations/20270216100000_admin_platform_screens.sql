-- Admin powers, part 7 (approved by the owner on 2026-12-22, option A): the general screens.
--
-- * The whole audit log, newest first, narrowed by the start of an action ("subscriber.").
-- * The deposits held for the admin; releasing one is the existing release_held_deposit.
-- * Whether the maintenance banner shows, for the signed-in app.
--
-- The emergency stop (risk.kill_switch), maintenance (platform.maintenance_mode) and the
-- withdrawal pause (withdrawals.paused) are existing settings, changed through set_settings
-- with its own permission, fresh code, reason and history. Nothing new decides them here.

create function public.admin_list_audit(p_action text default null, p_before bigint default null)
returns table (
  id bigint,
  occurred_at timestamptz,
  actor_email text,
  action text,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('audit.read');
  return query
  select a.id, a.occurred_at, u.email::text, a.action, a.target_type, a.target_id, a.before, a.after,
    a.reason
  from public.audit_log a
  left join auth.users u on u.id = a.actor_id
  where (p_before is null or a.id < p_before)
    and (coalesce(p_action, '') = '' or pg_catalog.starts_with(a.action, p_action))
  order by a.id desc
  limit 100;
end;
$$;

create function public.admin_list_held_deposits()
returns table (
  id bigint,
  created_at timestamptz,
  user_id uuid,
  user_email text,
  username text,
  address text,
  currency text,
  amount text,
  reported_amount text,
  tx_hash text,
  hold_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('deposits.review');
  return query
  select d.id, d.created_at, d.user_id, u.email::text, p.username, d.address, d.currency, d.amount::text,
    d.reported_amount, d.tx_hash, d.hold_reason
  from public.deposits d
  left join auth.users u on u.id = d.user_id
  left join public.profiles p on p.id = d.user_id
  where d.status = 'held'
  order by d.created_at, d.id
  limit 200;
end;
$$;

-- What every signed-in screen needs to know about the platform; nothing private.
create function public.get_platform_notice()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'maintenance', coalesce(private.setting_boolean('platform.maintenance_mode'), false));
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on function public.admin_list_audit(text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_held_deposits() from public, anon, authenticated, service_role;
revoke all on function public.get_platform_notice() from public, anon, authenticated, service_role;

grant execute on function public.admin_list_audit(text, bigint) to authenticated;
grant execute on function public.admin_list_held_deposits() to authenticated;
grant execute on function public.get_platform_notice() to authenticated;
