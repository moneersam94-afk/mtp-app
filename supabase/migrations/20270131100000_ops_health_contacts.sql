-- Production operations (production plan of 2026-12-22, approved by the owner):
--
-- 1. A health probe. The public page /api/health asks the database, through the API with the
--    publishable key, whether it answers. It reads nothing and returns nothing else.
-- 2. The subscriber contact export (CLAUDE.md §4c: "Subscriber contact list exportable at any
--    time for out-of-band notices"). The owner's choice: email, the account's language and the
--    signup time only, behind its own permission and a fresh two-factor code, every export in
--    the audit log.

-- 1. Health probe ------------------------------------------------------------------------------

-- Security invoker on purpose: it needs no privilege, so it holds none.
create function public.health_check()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select true;
$$;

revoke all on function public.health_check() from public, anon, authenticated, service_role;
grant execute on function public.health_check() to anon;

-- 2. Contact export ----------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('subscribers.export', 'Download the email and language of every subscriber with a confirmed email, for notices outside the site. Needs a fresh two-factor code.');

-- One JSON array, not rows: the API returns at most 1000 rows, and a cut list would be
-- worse than none. Only confirmed emails: an unconfirmed one may belong to someone else.
create function public.admin_export_contacts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  contacts jsonb;
begin
  perform private.require_permission('subscribers.export', true);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'email', u.email, 'language', p.language, 'signed_up_at', p.created_at)
      order by p.created_at, p.id), '[]'::jsonb)
  into contacts
  from public.profiles p
  join auth.users u on u.id = p.id
  where u.email is not null and u.email_confirmed_at is not null;

  -- The count only: the audit log must not become a second copy of the list.
  perform private.audit('subscribers.export', 'subscribers', null, null,
    pg_catalog.jsonb_build_object('count', pg_catalog.jsonb_array_length(contacts)), null);
  return contacts;
end;
$$;

revoke all on function public.admin_export_contacts() from public, anon, authenticated, service_role;
grant execute on function public.admin_export_contacts() to authenticated;
