begin;

create extension if not exists pgtap with schema extensions;

select plan(61);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select md5('passwords test ' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'amr', '[{"method": "password", "timestamp": 1}]'::jsonb
  )::text, true);
$$;

create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '{"role": "anon"}', true) $$;

create function pg_temp.hash(p_password text) returns text language sql as
  $$ select extensions.crypt(p_password, extensions.gen_salt('bf', 4)) $$;

create function pg_temp.identity(p_user uuid, p_provider text, p_email text) returns void
language sql as $$
  insert into auth.identities (provider_id, user_id, identity_data, provider)
  values (
    case when p_provider = 'email' then p_user::text else 'google-' || p_user end,
    p_user,
    jsonb_build_object('sub', p_user, 'email', p_email),
    p_provider
  )
$$;

create function pg_temp.setup(p_user uuid) returns table (username text, needs_password boolean)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_my_account_setup();
end;
$$;

create function pg_temp.methods(p_user uuid)
returns table (has_password boolean, has_email boolean, google_email text)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_my_sign_in_methods();
end;
$$;

create function pg_temp.check_password(p_user uuid, p_password text) returns boolean
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.check_my_password(p_password);
end;
$$;

create function pg_temp.open(p_email text) returns boolean language plpgsql as $$
begin
  perform pg_temp.nobody();
  return public.password_sign_in_open(p_email);
end;
$$;

create function pg_temp.fail(p_email text) returns boolean language plpgsql as $$
begin
  perform pg_temp.nobody();
  return public.note_password_failure(p_email);
end;
$$;

-- The notices an account received, oldest first.
create function pg_temp.notices(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(event, ',' order by id), '') from public.notification_outbox
  where user_id = p_user and event like 'security.%'
$$;

create function pg_temp.check_code(p_user uuid, p_code text) returns boolean
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.check_my_security_code(p_code);
end;
$$;

create function pg_temp.unlink(p_user uuid) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  perform public.unlink_my_google();
end;
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return found_hint;
end;
$$;

-- e1: an email account made before passwords. p1: an email account with a password.
-- g1: a Google account. l1: an email account that Google was linked to.
insert into auth.users (id, email) values
  (pg_temp.u('e1'), 'e1@example.com'),
  (pg_temp.u('p1'), 'p1@example.com'),
  (pg_temp.u('g1'), 'g1@example.com'),
  (pg_temp.u('l1'), 'l1@example.com');
-- The password p1 chose at sign-up, before confirming its email.
update auth.users set encrypted_password = pg_temp.hash('correct horse battery')
  where id = pg_temp.u('p1');
update auth.users set email_confirmed_at = now()
  where id in (pg_temp.u('e1'), pg_temp.u('p1'), pg_temp.u('g1'), pg_temp.u('l1'));
select pg_temp.identity(pg_temp.u('e1'), 'email', 'e1@example.com');
select pg_temp.identity(pg_temp.u('p1'), 'email', 'p1@example.com');
select pg_temp.identity(pg_temp.u('g1'), 'google', 'g1@example.com');
select pg_temp.identity(pg_temp.u('l1'), 'email', 'l1@example.com');

-- Setting up ------------------------------------------------------------------------------

select is((select needs_password from pg_temp.setup(pg_temp.u('e1'))), true,
  'an email account without a password has to choose one');
select is((select needs_password from pg_temp.setup(pg_temp.u('p1'))), false,
  'one with a password does not');
select is((select needs_password from pg_temp.setup(pg_temp.u('g1'))), false,
  'nor a Google account: it may add one later');
select is((select username from pg_temp.setup(pg_temp.u('e1'))), null,
  'the username still to choose comes with it');
select pg_temp.nobody();
select throws_ok($$ select * from public.get_my_account_setup() $$, '42501', 'Sign in first',
  'only for a signed-in account');

select results_eq($$ select * from pg_temp.methods(pg_temp.u('p1')) $$,
  $$ values (true, true, null::text) $$, 'the sign-in methods: a password and email');
select results_eq($$ select * from pg_temp.methods(pg_temp.u('g1')) $$,
  $$ values (false, false, 'g1@example.com') $$, 'Google only, with its address');
select pg_temp.nobody();
select throws_ok($$ select * from public.get_my_sign_in_methods() $$, '42501', 'Sign in first',
  'only for a signed-in account');

-- Notices ---------------------------------------------------------------------------------

update auth.users set encrypted_password = pg_temp.hash('a first password') where id = pg_temp.u('e1');
select is(pg_temp.notices(pg_temp.u('e1')), 'security.password_set', 'a first password: set');
select is((select needs_password from pg_temp.setup(pg_temp.u('e1'))), false,
  'and the account no longer has to choose one');
update auth.users set encrypted_password = pg_temp.hash('a second password') where id = pg_temp.u('e1');
select is(pg_temp.notices(pg_temp.u('e1')), 'security.password_set,security.password_changed',
  'a new one: changed');
update auth.users set email = 'e1@example.com', encrypted_password = encrypted_password
  where id = pg_temp.u('e1');
select is(pg_temp.notices(pg_temp.u('e1')), 'security.password_set,security.password_changed',
  'saving the account without a new password tells nothing');

insert into auth.users (id, email) values (pg_temp.u('n1'), 'n1@example.com');
update auth.users set encrypted_password = pg_temp.hash('still signing up') where id = pg_temp.u('n1');
select is(pg_temp.notices(pg_temp.u('n1')), '', 'an account still confirming its email is not told');

select pg_temp.identity(pg_temp.u('n1'), 'google', 'n1@example.com');
select is(pg_temp.notices(pg_temp.u('n1')), '', 'a new Google account is not told it linked Google');
select pg_temp.identity(pg_temp.u('l1'), 'google', 'l1@example.com');
select is(pg_temp.notices(pg_temp.u('l1')), 'security.google_linked', 'Google linked to an account');
select is((select google_email from pg_temp.methods(pg_temp.u('l1'))), 'l1@example.com',
  'and it shows among its sign-in methods');
delete from auth.identities where user_id = pg_temp.u('l1') and provider = 'google';
select is(pg_temp.notices(pg_temp.u('l1')), 'security.google_linked,security.google_unlinked',
  'and unlinked');
delete from auth.identities where user_id = pg_temp.u('l1') and provider = 'email';
select is(pg_temp.notices(pg_temp.u('l1')), 'security.google_linked,security.google_unlinked',
  'removing the email sign-in tells nothing');

insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values ('00000000-0000-4000-8000-00000001f001', pg_temp.u('p1'), 'phone', 'totp', 'unverified', now(), now());
select is(pg_temp.notices(pg_temp.u('p1')), '', 'an authenticator app not yet confirmed tells nothing');
update auth.mfa_factors set status = 'verified' where id = '00000000-0000-4000-8000-00000001f001';
select is(pg_temp.notices(pg_temp.u('p1')), 'security.two_factor_on', 'confirmed: turned on');
update auth.mfa_factors set friendly_name = 'my phone', status = 'verified'
  where id = '00000000-0000-4000-8000-00000001f001';
select is(pg_temp.notices(pg_temp.u('p1')), 'security.two_factor_on', 'renamed: nothing more');
delete from auth.mfa_factors where id = '00000000-0000-4000-8000-00000001f001';
select is(pg_temp.notices(pg_temp.u('p1')), 'security.two_factor_on,security.two_factor_off',
  'removed: turned off');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values ('00000000-0000-4000-8000-00000001f002', pg_temp.u('p1'), 'other', 'totp', 'unverified', now(), now());
delete from auth.mfa_factors where id = '00000000-0000-4000-8000-00000001f002';
select is(pg_temp.notices(pg_temp.u('p1')), 'security.two_factor_on,security.two_factor_off',
  'one removed before it was confirmed tells nothing');

select is(
  (select string_agg(n.event || ':' || n.category, ',' order by n.id) from public.notifications n
    where n.user_id = pg_temp.u('e1')),
  'security.password_set:security,security.password_changed:security',
  'they reach the in-app center as security notices');
select ok(
  (select bool_and(e.locked and e.in_app) from public.notification_events e
    where e.event in ('security.password_set', 'security.password_changed', 'security.google_linked',
      'security.google_unlinked', 'security.two_factor_on', 'security.two_factor_off',
      'security.wallet_linked', 'security.wallet_changed', 'security.wallet_unlinked')),
  'locked: never muted, never limited');
select is((select count(*)::integer from public.notification_events e where e.event like 'security.%'), 13,
  'the catalog has the existing security events, passkey events and wallet events');

-- Unlinking Google --------------------------------------------------------------------------------

select is(pg_temp.hint($$ select pg_temp.unlink(pg_temp.u('g1')) $$), 'last_method',
  'not while Google is the only way in');
select is((select google_email from pg_temp.methods(pg_temp.u('g1'))), 'g1@example.com', 'it stays linked');
update auth.users set encrypted_password = pg_temp.hash('a google user password') where id = pg_temp.u('g1');
select lives_ok($$ select pg_temp.unlink(pg_temp.u('g1')) $$, 'with a password, it can go');
select is((select google_email from pg_temp.methods(pg_temp.u('g1'))), null, 'and is gone');
select is(pg_temp.notices(pg_temp.u('g1')), 'security.password_set,security.google_unlinked',
  'with a notice for each change');
select is(pg_temp.hint($$ select pg_temp.unlink(pg_temp.u('g1')) $$), 'not_linked',
  'nothing to unlink twice');

-- Wrong passwords at sign-in --------------------------------------------------------------------

select is(pg_temp.open('Someone@Example.com'), true, 'the password may be tried');
select is(pg_temp.fail('someone@example.com'), true, 'one wrong: more tries left');
select is(pg_temp.fail(' SOMEONE@example.com '), true, 'the address is one, however it is written');
select is(pg_temp.fail('someone@example.com'), true, 'three');
select is(pg_temp.fail('someone@example.com'), true, 'four');
select is(pg_temp.fail('someone@example.com'), false, 'the fifth: no more tries');
select is(pg_temp.open('someone@example.com'), false, 'now the email code is needed');
select is(pg_temp.open('other@example.com'), true, 'other addresses are not affected');
select is(pg_temp.fail('someone@example.com'), false, 'more calls add nothing');
select is((select count(*)::integer from public.password_failures), 5, 'rows stop at the limit');
select ok(
  not exists (select 1 from public.password_failures f
    where position(convert_to('someone', 'UTF8') in f.email_hash) > 0),
  'the address itself is never stored');

update public.password_failures set failed_at = now() - interval '16 minutes';
select is(pg_temp.open('someone@example.com'), true, 'after the window, the password again');
select is(private.clear_old_password_failures(), 5, 'and old counts are cleared');

select is(pg_temp.hint($$ select pg_temp.open('') $$), 'email', 'an address is needed');
select is(pg_temp.hint($$ select pg_temp.fail(null) $$), 'email', 'also to count a failure');

-- The current password before a change ----------------------------------------------------------

select is(pg_temp.check_password(pg_temp.u('p1'), 'correct horse battery'), true, 'the right password');
select is(pg_temp.check_password(pg_temp.u('p1'), 'wrong horse battery'), false, 'a wrong one');
select is(pg_temp.check_password(pg_temp.u('p1'), null), false, 'none at all');
select is(pg_temp.open('p1@example.com'), true, 'two wrong so far: sign-in still open');
do $$ begin
  perform pg_temp.check_password(pg_temp.u('p1'), 'wrong ' || n) from generate_series(1, 3) n;
end $$;
select is(pg_temp.hint($$ select pg_temp.check_password(pg_temp.u('p1'), 'correct horse battery') $$),
  'too_many_passwords', 'after five, not even the right one is checked');
select is(pg_temp.open('p1@example.com'), false, 'and sign-in asks for the email code too');
select is(pg_temp.hint($$ select pg_temp.check_password(pg_temp.u('l1'), 'anything at all') $$),
  'no_password', 'an account without a password has nothing to check');

-- The emailed code before a change ---------------------------------------------------------------

-- What Supabase Auth stores when it emails the code 123456 to e1.
update auth.users set reauthentication_token = encode(sha224(convert_to('e1@example.com123456', 'UTF8')), 'hex'),
  reauthentication_sent_at = now() - interval '1 minute'
  where id = pg_temp.u('e1');
select is(pg_temp.check_code(pg_temp.u('e1'), '123456'), true, 'the emailed code');
select is(pg_temp.check_code(pg_temp.u('e1'), '654321'), false, 'another code');
select is(pg_temp.check_code(pg_temp.u('e1'), '12345'), false, 'not six digits');
select is(pg_temp.check_code(pg_temp.u('g1'), '123456'), false, 'nor the code of another account');
update auth.users set reauthentication_sent_at = now() - interval '11 minutes' where id = pg_temp.u('e1');
select is(pg_temp.check_code(pg_temp.u('e1'), '123456'), false, 'an expired code');
do $$ begin
  perform pg_temp.check_code(pg_temp.u('e1'), '000000') from generate_series(1, 2) n;
end $$;
select is(pg_temp.hint($$ select pg_temp.check_code(pg_temp.u('e1'), '123456') $$), 'too_many_passwords',
  'five wrong codes stop the checks too');

select ok(
  has_function_privilege('anon', 'public.password_sign_in_open(text)', 'EXECUTE')
    and has_function_privilege('anon', 'public.note_password_failure(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.check_my_password(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_account_setup()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.check_my_password(text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.unlink_my_google()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.check_my_security_code(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.check_my_security_code(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.unlink_my_google()', 'EXECUTE')
    and not has_table_privilege('anon', 'public.password_failures', 'SELECT')
    and not has_table_privilege('authenticated', 'public.password_failures', 'SELECT'),
  'who may call what');

select * from finish();

rollback;
