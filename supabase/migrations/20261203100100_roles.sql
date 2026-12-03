-- Roles and permissions. Only the "owner" role exists and is active now; staff roles
-- (support, content, withdrawal review, emergency) are added later as rows, without
-- changing the code that checks permissions.
--
-- An admin permission always needs a session confirmed with a second factor (aal2).
-- Sensitive actions also need a fresh code: see private.require_permission().

create table public.permissions (
  key text primary key check (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
  description text not null
);

create table public.roles (
  key text primary key check (key ~ '^[a-z][a-z_]*$'),
  description text not null,
  is_active boolean not null default false
);

create table public.role_permissions (
  role_key text not null references public.roles (key),
  permission_key text not null references public.permissions (key),
  primary key (role_key, permission_key)
);

create index role_permissions_permission_key on public.role_permissions (permission_key);

create table public.user_roles (
  -- No cascade: a user who still holds a role cannot be deleted by accident.
  user_id uuid not null references auth.users (id),
  role_key text not null references public.roles (key),
  granted_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, role_key)
);

create index user_roles_role_key on public.user_roles (role_key);

-- Every change to these tables is an admin action.
create trigger audit after insert or update or delete on public.permissions
  for each row execute function private.audit_row_change('key');
create trigger audit after insert or update or delete on public.roles
  for each row execute function private.audit_row_change('key');
create trigger audit after insert or update or delete on public.role_permissions
  for each row execute function private.audit_row_change('role_key', 'permission_key');
create trigger audit after insert or update or delete on public.user_roles
  for each row execute function private.audit_row_change('user_id', 'role_key');

-- The owner role always exists, stays active, holds every permission, and keeps at least
-- one member.
create function private.protect_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'roles' then
    if old.key = 'owner' and (tg_op = 'DELETE' or new.key <> 'owner' or not new.is_active) then
      raise exception 'The owner role cannot be removed or deactivated'
        using errcode = 'restrict_violation';
    end if;
  elsif tg_table_name = 'role_permissions' then
    if old.role_key = 'owner' then
      raise exception 'The owner role keeps every permission'
        using errcode = 'restrict_violation';
    end if;
  elsif tg_table_name = 'user_roles' then
    if old.role_key = 'owner' then
      -- Two removals at the same time must not both see the other owner.
      perform 1 from public.roles where key = 'owner' for update;
      if not exists (
        select 1 from public.user_roles
        where role_key = 'owner' and user_id <> old.user_id
      ) then
        raise exception 'The last owner cannot be removed'
          using errcode = 'restrict_violation';
      end if;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger protect_owner before update or delete on public.roles
  for each row execute function private.protect_owner();
create trigger protect_owner before update or delete on public.role_permissions
  for each row execute function private.protect_owner();
create trigger protect_owner before update or delete on public.user_roles
  for each row execute function private.protect_owner();

-- A new permission is granted to the owner in the same statement.
create function private.grant_new_permission_to_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.role_permissions (role_key, permission_key) values ('owner', new.key);
  return null;
end;
$$;

create trigger grant_to_owner after insert on public.permissions
  for each row execute function private.grant_new_permission_to_owner();

insert into public.roles (key, description, is_active)
values ('owner', 'The platform owner. Holds every permission.', true);

insert into public.permissions (key, description) values
  ('settings.read', 'Read every setting, including those not shown to users.'),
  ('settings.write', 'Change settings. Needs a fresh two-factor code.'),
  ('audit.read', 'Read the audit log.'),
  ('roles.manage', 'Grant and remove roles. Needs a fresh two-factor code.');

-- How many seconds a two-factor code stays valid for a sensitive action. Approved by the
-- owner (five minutes). A constant on purpose: a setting could be loosened from the panel.
create function private.totp_validity_seconds()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 300;
$$;

-- Seconds since the session last passed a two-factor code, or null when it never did.
-- Supabase Auth records each method and its time in the "amr" claim of the access token.
create function private.seconds_since_totp()
returns bigint
language sql
stable
set search_path = ''
as $$
  select extract(epoch from pg_catalog.now())::bigint - max((method ->> 'timestamp')::bigint)
  from pg_catalog.jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) as method
  where method ->> 'method' = 'totp';
$$;

create function private.has_permission(permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.permissions p where p.key = permission) then
    raise exception 'Unknown permission: %', permission using errcode = 'invalid_parameter_value';
  end if;

  return coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    and exists (
      select 1
      from public.user_roles ur
      join public.roles r on r.key = ur.role_key and r.is_active
      join public.role_permissions rp on rp.role_key = ur.role_key
      where ur.user_id = auth.uid()
        and rp.permission_key = permission
    );
end;
$$;

-- Raises unless the caller holds the permission. With fresh_code, the second factor must
-- also have been passed within the validity window.
create function private.require_permission(permission text, fresh_code boolean default false)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  age bigint;
begin
  if not private.has_permission(permission) then
    raise exception 'Permission required: %', permission using errcode = 'insufficient_privilege';
  end if;

  if fresh_code then
    age := private.seconds_since_totp();
    -- A little tolerance for clocks; a time far in the future is not trusted.
    if age is null or age < -60 or age > private.totp_validity_seconds() then
      raise exception 'A fresh two-factor code is required'
        using errcode = 'insufficient_privilege',
          hint = 'Confirm with a new code from the authenticator app.';
    end if;
  end if;
end;
$$;

-- Makes a user the first owner. Run once from the SQL editor, after the owner's account
-- exists (task 1.1). Refused once any owner exists; later owners are granted in the panel.
create function private.bootstrap_owner(user_id uuid, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.roles where key = 'owner' for update;
  if exists (select 1 from public.user_roles where role_key = 'owner') then
    raise exception 'An owner already exists' using errcode = 'restrict_violation';
  end if;
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_catalog.set_config('app.audit_reason', reason, true);
  insert into public.user_roles (user_id, role_key) values (bootstrap_owner.user_id, 'owner');
  perform pg_catalog.set_config('app.audit_reason', '', true);
end;
$$;

revoke all on function private.protect_owner() from public, anon, authenticated, service_role;
revoke all on function private.grant_new_permission_to_owner() from public, anon, authenticated, service_role;
revoke all on function private.totp_validity_seconds() from public, anon, authenticated, service_role;
revoke all on function private.seconds_since_totp() from public, anon, authenticated, service_role;
revoke all on function private.has_permission(text) from public, anon, authenticated, service_role;
revoke all on function private.require_permission(text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.bootstrap_owner(uuid, text) from public, anon, authenticated, service_role;
