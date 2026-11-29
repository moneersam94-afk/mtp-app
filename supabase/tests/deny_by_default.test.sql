begin;

create extension if not exists pgtap with schema extensions;

select plan(24);

-- Invariants over everything that exists. They run before the probes below are created.

select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  $$,
  'every table in public has RLS enabled'
);

select is_empty(
  $$
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and not exists (
        select 1 from unnest(p.proconfig) as setting where setting like 'search_path=%'
      )
  $$,
  'every SECURITY DEFINER function in public sets search_path'
);

-- New objects start closed for the browser roles.

create table public.probe_table (id bigint generated always as identity primary key);
create sequence public.probe_sequence;
create function public.probe_function() returns integer language sql as 'select 1';

select ok(
  not has_table_privilege(browser_role, 'public.probe_table', privilege),
  format('%s has no %s on a new table', browser_role, privilege)
)
from unnest(array['anon', 'authenticated']) as browser_role,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
    as privilege;

select ok(
  not has_sequence_privilege(browser_role, 'public.probe_sequence', 'USAGE'),
  format('%s cannot use a new sequence', browser_role)
)
from unnest(array['anon', 'authenticated']) as browser_role;

select ok(
  not has_function_privilege(browser_role, 'public.probe_function()', 'EXECUTE'),
  format('%s cannot execute a new function', browser_role)
)
from unnest(array['anon', 'authenticated']) as browser_role;

-- The same rule seen from the browser's side, not only from the catalog.

set local role anon;
select throws_ok('select * from public.probe_table', '42501', null, 'anon is refused reading');
select throws_ok('select public.probe_function()', '42501', null, 'anon is refused calling');
reset role;

set local role authenticated;
select throws_ok(
  'insert into public.probe_table default values', '42501', null,
  'authenticated is refused writing'
);
reset role;

-- The rule must not lock out the server itself.

select ok(
  has_table_privilege('service_role', 'public.probe_table', 'SELECT'),
  'service_role keeps access'
);

select * from finish();

rollback;
