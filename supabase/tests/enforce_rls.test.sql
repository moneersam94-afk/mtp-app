begin;

create extension if not exists pgtap with schema extensions;

select plan(27);

-- Returns null when the table does not exist, so a missing table fails the assertion.
create function pg_temp.rls(table_name text) returns boolean language sql as
  'select relrowsecurity from pg_catalog.pg_class where oid = to_regclass(table_name)';

-- Every way of creating a table in public.

create table public.probe_plain (id bigint);
select is(pg_temp.rls('public.probe_plain'), true, 'CREATE TABLE is protected');

create table public.probe_as as select 1 as id;
select is(pg_temp.rls('public.probe_as'), true, 'CREATE TABLE AS is protected');

select 1 as id into public.probe_into;
select is(pg_temp.rls('public.probe_into'), true, 'SELECT INTO is protected');

create table public.probe_like (like public.probe_plain);
select is(pg_temp.rls('public.probe_like'), true, 'CREATE TABLE LIKE is protected');

create table public.probe_partitioned (id bigint) partition by range (id);
select is(pg_temp.rls('public.probe_partitioned'), true, 'a partitioned table is protected');

create table public.probe_partition partition of public.probe_partitioned for values from (1) to (9);
select is(pg_temp.rls('public.probe_partition'), true, 'a partition is protected');

create table public."Probe ""odd"" name" (id bigint);
select is(
  pg_temp.rls('public."Probe ""odd"" name"'), true, 'a name that needs quoting is protected'
);

-- Protection cannot be removed afterwards.

select throws_ok(
  'alter table public.probe_plain disable row level security', '55000', null,
  'switching RLS off is refused'
);
select is(pg_temp.rls('public.probe_plain'), true, 'and RLS stays on');

create schema probe_schema;
create table probe_schema.probe_moved (id bigint);
select is(pg_temp.rls('probe_schema.probe_moved'), false, 'other schemas are not touched');
select throws_ok(
  'alter table probe_schema.probe_moved set schema public', '55000', null,
  'moving an unprotected table into public is refused'
);
select is(to_regclass('public.probe_moved'), null, 'and the table stays where it was');

create table probe_schema.probe_protected (id bigint);
alter table probe_schema.probe_protected enable row level security;
select lives_ok(
  'alter table probe_schema.probe_protected set schema public',
  'moving a protected table is allowed'
);

-- Ordinary changes keep working.

select lives_ok('alter table public.probe_plain add column note text', 'adding a column works');
select lives_ok('alter table public.probe_plain rename to probe_renamed', 'renaming works');
select lives_ok('create temporary table probe_temporary (id bigint)', 'temporary tables work');
select lives_ok(
  'create view public.probe_view with (security_invoker = true) as select 1 as id', 'views work'
);

-- If enabling RLS fails for any reason, the table must not exist at all.

create function pg_temp.refuse() returns event_trigger language plpgsql as
  $$ begin raise exception 'simulated failure' using errcode = 'P0001'; end $$;
create event trigger a_probe_refuse on ddl_command_end when tag in ('ALTER TABLE')
  execute function pg_temp.refuse();
select throws_ok(
  'create table public.probe_failure (id bigint)', 'P0001', null,
  'a failure to enable RLS is not swallowed'
);
select is(to_regclass('public.probe_failure'), null, 'and no unprotected table is left behind');
drop event trigger a_probe_refuse;

-- The guard itself is closed.

select ok(
  coalesce(not has_schema_privilege(api_role, to_regnamespace('private'), 'USAGE'), false),
  format('%s cannot enter the private schema', api_role)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role;

select ok(
  coalesce(
    not has_function_privilege(api_role, to_regprocedure('private.enforce_rls()'), 'EXECUTE'), false
  ),
  format('%s cannot execute the guard', api_role)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role;

select is(
  (select evtenabled::text from pg_event_trigger where evtname = 'enforce_rls'), 'O',
  'the guard is active'
);

select is_empty(
  $$ select evtname from pg_event_trigger where evtname = 'ensure_rls' $$,
  'the dashboard version is gone'
);

select * from finish();

rollback;
