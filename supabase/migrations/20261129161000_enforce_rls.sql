-- Enforce row level security on every table in "public".
--
-- Replaces the dashboard option "Enable RLS on new tables automatically", which exists
-- only where someone switched it on, and which creates the table without RLS when it
-- fails. This version is part of the code, so every environment has it, and it fails
-- loudly: the statement is rolled back rather than leaving an unprotected table.
--
-- RLS alone grants nothing. Policies and grants are still written for each table.

-- Internal code lives here. The schema is not exposed by the API and no API role may
-- enter it.
create schema private;
revoke all on schema private from public, anon, authenticated, service_role;

create function private.enforce_rls()
returns event_trigger
language plpgsql
-- Runs with the rights of whoever runs the DDL: creating or altering a table already
-- requires owning it, so no extra rights are needed.
security invoker
set search_path = ''
as $$
declare
  command record;
  target record;
begin
  for command in
    select objid, command_tag
    from pg_catalog.pg_event_trigger_ddl_commands()
    where classid = 'pg_catalog.pg_class'::pg_catalog.regclass
  loop
    select n.nspname, c.relname
    into target
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.oid = command.objid
      and n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity;

    if not found then
      continue;
    end if;

    if command.command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') then
      -- No exception handler on purpose: if this fails, the table must not be created.
      execute pg_catalog.format(
        'alter table %I.%I enable row level security', target.nspname, target.relname
      );
    else
      -- RLS was switched off, or an unprotected table was moved into "public".
      raise exception 'Row level security is required on %.%', target.nspname, target.relname
        using errcode = 'object_not_in_prerequisite_state',
          hint = 'Every table in the public schema must keep row level security enabled.';
    end if;
  end loop;
end;
$$;

revoke all on function private.enforce_rls() from public, anon, authenticated, service_role;

create event trigger enforce_rls
  on ddl_command_end
  when tag in (
    'CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO', 'ALTER TABLE',
    'CREATE SCHEMA', 'CREATE EXTENSION'
  )
  execute function private.enforce_rls();

-- The dashboard version, where it exists. Same transaction, so there is no moment
-- without protection.
drop event trigger if exists ensure_rls;
drop function if exists public.rls_auto_enable();
