begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select md5('passkeys test ' || name)::uuid
$$;
insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a'), 'passkeys-a@example.com', now()),
  (pg_temp.u('b'), 'passkeys-b@example.com', now());

create function pg_temp.notices(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(event, ',' order by id), '')
  from public.notification_outbox where user_id = p_user and event like 'security.passkey_%'
$$;

select is((select count(*)::integer from public.notification_events
  where event like 'security.passkey_%' and category = 'security' and locked and in_app),
  3, 'all three passkey notices are locked and delivered in-app');

insert into auth.webauthn_credentials (id,user_id,credential_id,public_key,friendly_name)
values (pg_temp.u('key'),pg_temp.u('a'),decode('01','hex'),decode('02','hex'),'Device');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered', 'registration is announced');
select is(pg_temp.notices(pg_temp.u('b')), '', 'other users get no notice');

update auth.webauthn_credentials set last_used_at = now(), sign_count = 1 where id=pg_temp.u('key');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered', 'use is not a management change');

update auth.webauthn_credentials set friendly_name='New device' where id=pg_temp.u('key');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered,security.passkey_renamed', 'rename is announced');
update auth.webauthn_credentials set friendly_name='New device' where id=pg_temp.u('key');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered,security.passkey_renamed', 'unchanged name causes no duplicate');

update auth.webauthn_credentials set friendly_name='Device' where id=pg_temp.u('key');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered,security.passkey_renamed,security.passkey_renamed', 'renaming back is a new event');

delete from auth.webauthn_credentials where id=pg_temp.u('key');
select is(pg_temp.notices(pg_temp.u('a')), 'security.passkey_registered,security.passkey_renamed,security.passkey_renamed,security.passkey_deleted', 'removal is announced');
select is((select count(*)::integer from public.notifications where user_id=pg_temp.u('a') and event like 'security.passkey_%'), 4, 'each event was delivered once to the in-app inbox');
select ok(not has_function_privilege('anon','private.notify_passkey()','EXECUTE') and not has_function_privilege('authenticated','private.notify_passkey()','EXECUTE'), 'notification trigger is not directly callable');
select ok(not has_schema_privilege('authenticated','auth','CREATE'), 'clients cannot change the credential schema');

select * from finish();
rollback;
