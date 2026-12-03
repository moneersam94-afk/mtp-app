begin;

create extension if not exists pgtap with schema extensions;

select plan(28);

-- Nobody reaches the log through the API.

select ok(
  not has_table_privilege(api_role, 'public.audit_log', privilege),
  format('%s has no %s on audit_log', api_role, privilege)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as privilege;

-- The migrations themselves are on record, and the chain is intact from the first row.

select ok((select count(*) from public.audit_log) > 0, 'the migrations left audit entries');
select is(private.audit_log_broken_at(), null, 'the chain is intact');
select ok(
  private.audit_hash('\x00'::bytea, (select a from public.audit_log a where id = 1))
    <> private.audit_hash('\x01'::bytea, (select a from public.audit_log a where id = 1)),
  'each hash depends on the one before it'
);

-- The database fills in who, when and the chain, whatever the caller sends.

select set_config(
  'request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000000a1", "aal": "aal2"}', true
);
insert into public.audit_log (id, occurred_at, actor_id, db_user, action, target_type, before, after, reason, prev_hash, hash)
values (
  999999, '2000-01-01', '00000000-0000-4000-8000-0000000000ff', 'someone_else', 'test.forged',
  'test', '{"a": 1}', '{"a": 2}', 'forged fields', '\x01', '\x02'
);
select set_config('request.jwt.claims', '', true);

select is(
  (select id from public.audit_log where action = 'test.forged'),
  (select max(id) from public.audit_log where action <> 'test.forged') + 1,
  'the id is the next one, not the one sent'
);
select is(
  (select actor_id from public.audit_log where action = 'test.forged'),
  '00000000-0000-4000-8000-0000000000a1'::uuid,
  'the actor comes from the session, not from the caller'
);
select is(
  (select db_user from public.audit_log where action = 'test.forged'), session_user::text,
  'the database user is recorded'
);
select ok(
  (select occurred_at > '2000-01-01' from public.audit_log where action = 'test.forged'),
  'the time comes from the database'
);
select is(private.audit_log_broken_at(), null, 'forged hash values are replaced');

select set_config(
  'test.helper_id',
  private.audit('test.helper', 'test', 'x', null, '{"b": true}', 'via the helper')::text,
  true
);
select is(
  current_setting('test.helper_id')::bigint,
  (select id from public.audit_log where action = 'test.helper'),
  'private.audit() returns the id of the new entry'
);
select is(
  (select actor_id from public.audit_log where action = 'test.helper'), null,
  'without a session the actor is empty'
);

-- No changes afterwards, for the owner of the database too.

select throws_ok(
  'update public.audit_log set reason = ''changed'' where action = ''test.helper''',
  '42501', 'audit_log is append-only', 'UPDATE is refused'
);
select throws_ok(
  'delete from public.audit_log where action = ''test.helper''',
  '42501', 'audit_log is append-only', 'DELETE is refused'
);
select throws_ok(
  'truncate public.audit_log', '42501', 'audit_log is append-only', 'TRUNCATE is refused'
);

-- With the protection switched off, as someone with full control could, the chain still
-- shows the change.

alter table public.audit_log disable trigger append_only;

savepoint edited;
update public.audit_log set reason = 'rewritten' where id = 2;
select is(private.audit_log_broken_at(), 2::bigint, 'an edited row breaks the chain at that row');
rollback to savepoint edited;

savepoint removed;
delete from public.audit_log where id = 3;
select is(private.audit_log_broken_at(), 3::bigint, 'a removed row breaks the chain at that row');
rollback to savepoint removed;

alter table public.audit_log enable trigger append_only;

select is(private.audit_log_broken_at(), null, 'the chain is intact again after the rollback');

select * from finish();

rollback;
