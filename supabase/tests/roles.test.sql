begin;

create extension if not exists pgtap with schema extensions;

select plan(36);

-- A session as Supabase Auth would describe it: the user, the assurance level, and how
-- many seconds ago the last two-factor code was passed (null for never).
create function pg_temp.sign_in(user_id uuid, aal text, code_seconds_ago integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id,
    'role', 'authenticated',
    'aal', aal,
    'amr', case
      when code_seconds_ago is null then '[{"method": "otp", "timestamp": 1}]'::jsonb
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - code_seconds_ago),
        jsonb_build_object('method', 'otp', 'timestamp', 1)
      )
    end
  )::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-00000000000c');

-- The owner role.

select is(
  (select is_active from public.roles where key = 'owner'), true, 'the owner role exists and is active'
);
select is_empty(
  $$
    select key from public.permissions
    except
    select permission_key from public.role_permissions where role_key = 'owner'
  $$,
  'the owner holds every permission'
);

insert into public.permissions (key, description) values ('test.new_power', 'A test permission.');
select ok(
  exists (
    select 1 from public.role_permissions
    where role_key = 'owner' and permission_key = 'test.new_power'
  ),
  'a new permission goes to the owner at once'
);

select throws_ok(
  $$ delete from public.role_permissions where role_key = 'owner' and permission_key = 'audit.read' $$,
  '23001', 'The owner role keeps every permission', 'the owner cannot lose a permission'
);
select throws_ok(
  $$ update public.roles set is_active = false where key = 'owner' $$,
  '23001', 'The owner role cannot be removed or deactivated', 'the owner role cannot be deactivated'
);
select throws_ok(
  $$ delete from public.roles where key = 'owner' $$,
  '23001', 'The owner role cannot be removed or deactivated', 'the owner role cannot be deleted'
);

-- The first owner.

select throws_ok(
  $$ select private.bootstrap_owner('00000000-0000-4000-8000-00000000000a', ' ') $$,
  '22023', 'A reason is required', 'the first owner needs a reason'
);
select lives_ok(
  $$ select private.bootstrap_owner('00000000-0000-4000-8000-00000000000a', 'Owner account created in task 1.1') $$,
  'the first owner can be set'
);
select is(
  (
    select reason from public.audit_log
    where action = 'user_roles.insert'
      and target_id = '00000000-0000-4000-8000-00000000000a:owner'
  ),
  'Owner account created in task 1.1',
  'granting the first owner is audited with its reason'
);
select throws_ok(
  $$ select private.bootstrap_owner('00000000-0000-4000-8000-00000000000b', 'A second try') $$,
  '23001', 'An owner already exists', 'the first-owner shortcut works only once'
);
select throws_ok(
  $$ delete from public.user_roles where user_id = '00000000-0000-4000-8000-00000000000a' $$,
  '23001', 'The last owner cannot be removed', 'the last owner cannot be removed'
);

insert into public.user_roles (user_id, role_key) values ('00000000-0000-4000-8000-00000000000b', 'owner');
select lives_ok(
  $$ delete from public.user_roles where user_id = '00000000-0000-4000-8000-00000000000b' $$,
  'an owner can be removed while another remains'
);
select ok(
  exists (
    select 1 from public.audit_log
    where action = 'user_roles.delete'
      and target_id = '00000000-0000-4000-8000-00000000000b:owner'
      and before ->> 'role_key' = 'owner'
      and after is null
  ),
  'removing a role is audited with what was removed'
);
select throws_ok(
  $$ delete from auth.users where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23503', null, 'a user who holds a role cannot be deleted by accident'
);

-- Who holds a permission.

select throws_ok(
  $$ select private.has_permission('settings.typo') $$,
  '22023', 'Unknown permission: settings.typo', 'an unknown permission is an error, not a no'
);

select pg_temp.sign_out();
select is(private.has_permission('settings.read'), false, 'no session, no permission');

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal1', null);
select is(private.has_permission('settings.read'), false, 'the owner without a second factor is refused');

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 30);
select is(private.has_permission('settings.read'), true, 'the owner with a second factor is allowed');

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c', 'aal2', 30);
select is(private.has_permission('settings.read'), false, 'a user without a role is refused');

insert into public.roles (key, description) values ('test_staff', 'An inactive test role.');
insert into public.role_permissions (role_key, permission_key) values ('test_staff', 'settings.read');
insert into public.user_roles (user_id, role_key) values ('00000000-0000-4000-8000-00000000000c', 'test_staff');
select is(private.has_permission('settings.read'), false, 'an inactive role grants nothing');
update public.roles set is_active = true where key = 'test_staff';
select is(private.has_permission('settings.read'), true, 'an active role grants its permissions');
select is(private.has_permission('settings.write'), false, 'and only those');

-- A fresh second factor for sensitive actions.

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 30);
select lives_ok(
  $$ select private.require_permission('settings.write', true) $$,
  'a code passed 30 seconds ago is fresh'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 299);
select lives_ok(
  $$ select private.require_permission('settings.write', true) $$,
  'a code passed just under five minutes ago is fresh'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', 301);
select throws_ok(
  $$ select private.require_permission('settings.write', true) $$,
  '42501', 'A fresh two-factor code is required', 'a code older than five minutes is not fresh'
);
select lives_ok(
  $$ select private.require_permission('settings.write') $$,
  'an older code is still enough when freshness is not asked'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', -3600);
select throws_ok(
  $$ select private.require_permission('settings.write', true) $$,
  '42501', 'A fresh two-factor code is required', 'a code time in the future is not trusted'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000a', 'aal2', null);
select throws_ok(
  $$ select private.require_permission('settings.write', true) $$,
  '42501', 'A fresh two-factor code is required', 'a session without any code is not fresh'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c', 'aal2', 10);
select throws_ok(
  $$ select private.require_permission('settings.write', true) $$,
  '42501', 'Permission required: settings.write', 'a fresh code does not replace the permission'
);

select pg_temp.sign_out();

-- None of this is reachable through the API.

select ok(
  not has_schema_privilege(api_role, 'private', 'USAGE'),
  format('%s cannot enter the private schema', api_role)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role;

select ok(
  not has_table_privilege('authenticated', table_name, 'INSERT'),
  format('authenticated cannot write %s', table_name)
)
from unnest(array['public.roles', 'public.permissions', 'public.role_permissions', 'public.user_roles']) as table_name;

select * from finish();

rollback;
