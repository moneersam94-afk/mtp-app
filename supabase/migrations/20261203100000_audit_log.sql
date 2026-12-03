-- Audit log: an append-only record of admin actions and of every change to roles and
-- settings. It is the platform's evidence in a dispute, so it is protected three ways:
--
-- 1. No API role has any right on it. Rows are written only by our own functions and
--    triggers, which fill in who and when themselves.
-- 2. Triggers refuse UPDATE, DELETE and TRUNCATE, for the database owner too.
-- 3. Every row carries a SHA-256 hash of the row before it and of its own content. Editing
--    or removing a row in the middle breaks the chain, and private.audit_log_broken_at()
--    finds it. Rewriting the whole chain, or removing its newest rows, can only be detected
--    against an outside copy, which comes with the off-site backups.
--
-- Rows hold user ids, never names, emails or addresses, so that closing an account can
-- anonymise the person without touching this log.

create table public.audit_log (
  -- Assigned by the trigger, in commit order, without gaps.
  id bigint primary key,
  occurred_at timestamptz not null,
  -- The signed-in user. Null when the change came from the database itself (a migration
  -- or the SQL editor); db_user then says who.
  actor_id uuid,
  db_user text not null,
  action text not null check (action ~ '^[a-z][a-z_]*(\.[a-z_]+)+$'),
  target_type text not null check (target_type ~ '^[a-z][a-z_]*$'),
  target_id text,
  before jsonb,
  after jsonb,
  reason text,
  prev_hash bytea not null,
  hash bytea not null
);

comment on table public.audit_log is
  'Append-only. Written by triggers and private functions only. Never update or delete.';

-- The hash of one row: the previous hash followed by the row's content. jsonb has a single
-- text form, and the time is taken as microseconds since the epoch, so the result does not
-- depend on the session's time zone or date style.
create function private.audit_hash(prev_hash bytea, entry public.audit_log)
returns bytea
language sql
stable
set search_path = ''
as $$
  select pg_catalog.sha256(
    prev_hash || pg_catalog.convert_to(
      pg_catalog.jsonb_build_array(
        entry.id,
        (extract(epoch from entry.occurred_at) * 1000000)::bigint,
        entry.actor_id,
        entry.db_user,
        entry.action,
        entry.target_type,
        entry.target_id,
        entry.before,
        entry.after,
        entry.reason
      )::text,
      'UTF8'
    )
  );
$$;

create function private.audit_log_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_entry record;
begin
  -- One writer at a time, until commit, so ids follow commit order and every row links
  -- to the row that was really last. The key is an arbitrary constant used only here.
  perform pg_catalog.pg_advisory_xact_lock(7300120501);

  select a.id, a.hash
  into last_entry
  from public.audit_log a
  order by a.id desc
  limit 1;

  -- Whatever the caller sent, these come from the database.
  new.id := coalesce(last_entry.id, 0) + 1;
  new.occurred_at := pg_catalog.clock_timestamp();
  new.actor_id := auth.uid();
  new.db_user := session_user;
  new.prev_hash := coalesce(last_entry.hash, ''::bytea);
  new.hash := private.audit_hash(new.prev_hash, new);
  return new;
end;
$$;

create function private.audit_log_is_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only'
    using errcode = 'insufficient_privilege',
      hint = 'Record a correction as a new entry instead.';
end;
$$;

create trigger chain
  before insert on public.audit_log
  for each row execute function private.audit_log_chain();

create trigger append_only
  before update or delete on public.audit_log
  for each row execute function private.audit_log_is_append_only();

create trigger append_only_truncate
  before truncate on public.audit_log
  for each statement execute function private.audit_log_is_append_only();

-- The id of the first row that does not match the chain, or null when the whole log is
-- intact. A missing id counts as a break.
create function private.audit_log_broken_at()
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  entry public.audit_log;
  expected_id bigint := 1;
  expected_prev bytea := ''::bytea;
begin
  for entry in select * from public.audit_log order by id loop
    if entry.id <> expected_id
      or entry.prev_hash <> expected_prev
      or entry.hash <> private.audit_hash(entry.prev_hash, entry)
    then
      return least(entry.id, expected_id);
    end if;
    expected_id := entry.id + 1;
    expected_prev := entry.hash;
  end loop;
  return null;
end;
$$;

-- Writes one entry and returns its id.
create function private.audit(
  action text,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  reason text
)
returns bigint
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (action, target_type, target_id, before, after, reason)
  values (action, target_type, target_id, before, after, reason)
  returning id;
$$;

-- For tables whose every change is an admin action. The trigger arguments name the
-- columns that identify a row; the reason comes from the transaction setting
-- app.audit_reason when the caller set one.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb := case when tg_op in ('UPDATE', 'DELETE') then pg_catalog.to_jsonb(old) end;
  new_row jsonb := case when tg_op in ('INSERT', 'UPDATE') then pg_catalog.to_jsonb(new) end;
  identity text;
begin
  select pg_catalog.string_agg(coalesce(new_row, old_row) ->> column_name, ':' order by ord)
  into identity
  from unnest(tg_argv) with ordinality as columns(column_name, ord);

  perform private.audit(
    tg_table_name || '.' || pg_catalog.lower(tg_op),
    tg_table_name,
    identity,
    old_row,
    new_row,
    nullif(pg_catalog.current_setting('app.audit_reason', true), '')
  );
  return null;
end;
$$;

revoke all on function private.audit_hash(bytea, public.audit_log) from public, anon, authenticated, service_role;
revoke all on function private.audit_log_chain() from public, anon, authenticated, service_role;
revoke all on function private.audit_log_is_append_only() from public, anon, authenticated, service_role;
revoke all on function private.audit_log_broken_at() from public, anon, authenticated, service_role;
revoke all on function private.audit(text, text, text, jsonb, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.audit_row_change() from public, anon, authenticated, service_role;
