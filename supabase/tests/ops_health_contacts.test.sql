begin;

create extension if not exists pgtap with schema extensions;

select plan(17);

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

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

create function pg_temp.stale_owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000) $$;

create function pg_temp.error_of(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'no error';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;

create function pg_temp.exports() returns integer language sql as
  $$ select count(*)::integer from public.audit_log where action = 'subscribers.export' $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now() - interval '3 days'),
  ('00000000-0000-4000-8000-0000000008a1', 'first@example.test', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000008a2', 'second@example.test', now() - interval '1 day'),
  -- Signed up but never confirmed the address: left out.
  ('00000000-0000-4000-8000-0000000008a3', 'unconfirmed@example.test', null);
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
update public.profiles set language = 'en' where id = '00000000-0000-4000-8000-0000000008a2';
-- The three profiles share one creation time (one transaction), so the id decides the order.

-- 1. Health probe

select ok(has_function_privilege('anon', 'public.health_check()', 'EXECUTE'),
  'a visitor may ask whether the database answers');
select ok(not has_function_privilege('authenticated', 'public.health_check()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.health_check()', 'EXECUTE'),
  'only the visitor role holds it');
select is((select prosecdef from pg_proc where oid = 'public.health_check()'::regprocedure), false,
  'the probe runs with no privilege of its own');
set local role anon;
select is(public.health_check(), true, 'the database answers');
reset role;

-- 2. Contact export: who may call it

select ok(not has_function_privilege('anon', 'public.admin_export_contacts()', 'EXECUTE'),
  'a visitor cannot export');
select ok(has_function_privilege('authenticated', 'public.admin_export_contacts()', 'EXECUTE'),
  'a signed-in account may call it, and the database decides');
select ok(exists (select 1 from public.role_permissions
                  where role_key = 'owner' and permission_key = 'subscribers.export'),
  'the owner holds the new permission');

select pg_temp.sign_in('00000000-0000-4000-8000-0000000008a1', 'aal2', 10);
select is(pg_temp.error_of('select public.admin_export_contacts()'),
  '42501:Permission required: subscribers.export',
  'a subscriber without the permission is refused');

select pg_temp.stale_owner();
select is(pg_temp.error_of('select public.admin_export_contacts()'),
  '42501:A fresh two-factor code is required',
  'the owner with an old code is refused');

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal1', null);
-- Permissions count only at aal2, so this is refused before the code is checked.
select is(pg_temp.error_of('select public.admin_export_contacts()'),
  '42501:Permission required: subscribers.export',
  'the owner without a second factor is refused');

select is(pg_temp.exports(), 0, 'a refused export is not recorded');

-- 2. Contact export: what it returns

select pg_temp.owner();
create temporary table export as select public.admin_export_contacts() as contacts;

select is((select jsonb_array_length(contacts) from export), 3,
  'every confirmed email, and only those');
select is(
  (select string_agg(item ->> 'email', ',' order by ord)
   from export, jsonb_array_elements(contacts) with ordinality as e(item, ord)),
  'owner@example.test,first@example.test,second@example.test',
  'oldest signup first, then by account');
select is(
  (select string_agg(item ->> 'language', ',' order by ord)
   from export, jsonb_array_elements(contacts) with ordinality as e(item, ord)),
  'ar,ar,en',
  'each with the account''s language');
select is(
  (select array_agg(distinct key order by key)
   from export, jsonb_array_elements(contacts) as e(item), jsonb_object_keys(item) as key),
  array['email', 'language', 'signed_up_at'],
  'nothing but the three agreed fields');

select is(pg_temp.exports(), 1, 'the export is in the audit log');
select is(
  (select after from public.audit_log where action = 'subscribers.export'),
  '{"count": 3}'::jsonb,
  'the audit row holds the count, not the list');

select * from finish();
rollback;
