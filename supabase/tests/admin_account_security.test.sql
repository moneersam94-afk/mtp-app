begin;

create extension if not exists pgtap with schema extensions;

select plan(79);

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

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000a' || name)::uuid
$$;

create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

create function pg_temp.as_owner(p_sql text) returns text language plpgsql as $$
begin
  perform pg_temp.owner();
  return pg_temp.hint(p_sql);
end;
$$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

-- Where the email notice of an event was queued.
create function pg_temp.recipient(p_user uuid, p_event text) returns text language sql as $$
  select d.recipient from private.notification_email_deliveries d
  join public.notification_outbox o on o.id = d.outbox_id
  where o.user_id = p_user and o.event = p_event
$$;

-- A withdrawal request, as its user, answered with the error's code and hint.
create function pg_temp.withdraw(p_user uuid) returns text language plpgsql as $$
begin
  perform pg_temp.fresh(p_user);
  return pg_temp.hint('select public.request_withdrawal(''20'', gen_random_uuid())');
end;
$$;

insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a1'), 'alpha@example.test', now()), (pg_temp.u('b1'), 'beta@example.test', now()),
  (pg_temp.u('c1'), 'gamma@example.test', now()), (pg_temp.u('d9'), 'staff@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('d9'), 'owner');
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  (pg_temp.u('b1')::text, pg_temp.u('b1'),
   jsonb_build_object('sub', pg_temp.u('b1')::text, 'email', 'beta@example.test', 'email_verified', true), 'email');

-- a1 has an authenticator app, a passkey, a session, money, approved identity and address.
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (pg_temp.u('f1'), pg_temp.u('a1'), 'phone', 'totp', 'verified', now(), now());
insert into auth.webauthn_credentials (id, user_id, credential_id, public_key, friendly_name)
  values (pg_temp.u('c9'), pg_temp.u('a1'), decode('01', 'hex'), decode('02', 'hex'), 'Laptop');
insert into auth.sessions (id, user_id) values (pg_temp.u('e1'), pg_temp.u('a1')), (pg_temp.u('e2'), pg_temp.u('b1'));
select pg_temp.fund(pg_temp.u('a1'), '500');
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values (pg_temp.u('a1'), '0x' || repeat('a1', 20), 'approved', false, gen_random_uuid(),
  now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours');

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions where role_key = 'owner' and permission_key = 'accounts.security'),
  'the owner holds accounts.security'
);
select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.withdrawal_holds'::regclass)
    and not has_table_privilege('authenticated', 'public.withdrawal_holds', 'SELECT'),
  'withdrawal holds are read only through the functions'
);
select ok(
  not has_function_privilege('anon', 'public.admin_change_email(uuid, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.record_account_action(uuid, text, text, uuid, boolean)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.withdrawal_hold_until(uuid)', 'EXECUTE'),
  'visitors cannot call the actions; the helpers stay private'
);
select is(pg_temp.withdraw(pg_temp.u('a1')), 'no error', 'a1 can withdraw before any change');

-- Who may act -----------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('c1'));
select throws_ok(format('select public.admin_reset_two_factor(%L, true, ''Lost phone'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.security', 'a user cannot reset another''s two-factor');
select throws_ok(format('select public.admin_change_email(%L, ''x@example.test'', ''Lost mailbox'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.security', 'nor change an email');
select throws_ok(format('select public.admin_change_username(%L, ''newname'', ''Rude name'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.manage', 'nor a username');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000);
select throws_ok(format('select public.admin_reset_two_factor(%L, true, ''Lost phone'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'a reset needs a fresh code');
select throws_ok(format('select public.admin_change_email(%L, ''x@example.test'', ''Lost mailbox'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'an email change needs a fresh code');
select is(pg_temp.as_owner(format('select public.admin_reset_two_factor(%L, true, ''Lost phone'', gen_random_uuid())',
  pg_temp.u('d9'))), 'PT409:staff', 'never on an account with a role');
select is(pg_temp.as_owner(format('select public.admin_change_email(%L, ''x@example.test'', ''Mine'', gen_random_uuid())',
  '00000000-0000-4000-8000-0000000000f0')), 'PT409:self', 'never on the admin''s own account');
select is(pg_temp.as_owner(format('select public.admin_reset_two_factor(%L, false, '' x '', gen_random_uuid())',
  pg_temp.u('a1'))), '22023:reason', 'a reason is required');

-- Resetting two-factor ---------------------------------------------------------------------------

select is(pg_temp.as_owner(format('select public.admin_reset_two_factor(%L, true, ''Lost phone'', gen_random_uuid())',
  pg_temp.u('c1'))), 'PT409:nothing_to_reset', 'nothing to reset is refused');
select is(pg_temp.as_owner(format(
  'select public.admin_reset_two_factor(%L, false, ''Lost phone, ticket 12'', ''00000000-0000-4000-8000-00000000b001'')',
  pg_temp.u('a1'))), 'no error', 'a1''s authenticator app is removed');
select is((select count(*)::integer from auth.mfa_factors where user_id = pg_temp.u('a1')), 0, 'the app is gone');
select is((select count(*)::integer from auth.webauthn_credentials where user_id = pg_temp.u('a1')), 1,
  'the passkey stays when not asked');
select is(pg_temp.outbox(pg_temp.u('a1'), 'security.two_factor_off'), 1, 'the user gets the usual security notice');
select is((select count(*)::integer from auth.sessions where user_id = pg_temp.u('a1')), 0, 'every session is ended');
select ok((select until from public.withdrawal_holds where user_id = pg_temp.u('a1'))
  = now() + private.setting_duration('withdrawals.address_change_freeze'), 'withdrawals are held for the address-change freeze');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.withdrawals_held'), 1, 'and the user is told until when');
select is(pg_temp.withdraw(pg_temp.u('a1')), 'PT409:security_hold', 'no withdrawal request during the hold');
select is((select before ->> 'two_factor_apps' || ':' || reason from public.audit_log
           where action = 'subscriber.reset_two_factor' and target_id = pg_temp.u('a1')::text),
  '1:Lost phone, ticket 12', 'the audit log keeps what was removed and why');
select is(pg_temp.as_owner(format(
  'select public.admin_reset_two_factor(%L, false, ''Lost phone, ticket 12'', ''00000000-0000-4000-8000-00000000b001'')',
  pg_temp.u('a1'))), 'no error', 'the same request again');
select is((select count(*)::integer from public.admin_account_actions where user_id = pg_temp.u('a1')), 1,
  'changes nothing');
select is(pg_temp.as_owner(format(
  'select public.admin_change_username(%L, ''another'', ''Reuse'', ''00000000-0000-4000-8000-00000000b001'')',
  pg_temp.u('a1'))), '22023:', 'a request id is never reused for another action');
select is(pg_temp.as_owner(format('select public.admin_reset_two_factor(%L, true, ''Passkey too'', gen_random_uuid())',
  pg_temp.u('a1'))), 'no error', 'the passkeys are removed when asked');
select is((select count(*)::integer from auth.webauthn_credentials where user_id = pg_temp.u('a1')), 0, 'the passkey is gone');
select is(pg_temp.outbox(pg_temp.u('a1'), 'security.passkey_deleted'), 1, 'with its own notice');

-- The request made before the reset is confirmed by email, but not approved during the hold.
select pg_temp.fresh(pg_temp.u('a1'));
select public.confirm_email_code('withdrawal', w.id, (
    select o.payload ->> 'code' from public.notification_outbox o
    join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
    where c.purpose = 'withdrawal' and c.target_id = w.id))
from public.withdrawals w where w.user_id = pg_temp.u('a1');
select is(pg_temp.as_owner(format('select public.review_withdrawals(array[%s]::bigint[], true, null, gen_random_uuid())',
  (select id from public.withdrawals where user_id = pg_temp.u('a1')))), 'PT409:security_hold',
  'no approval during the hold');

-- Changing the email ----------------------------------------------------------------------------

select is(pg_temp.as_owner(format('select public.admin_change_email(%L, ''not-an-email'', ''Lost mailbox'', gen_random_uuid())',
  pg_temp.u('b1'))), '22023:email', 'an address must look like one');
select is(pg_temp.as_owner(format('select public.admin_change_email(%L, ''GAMMA@example.test'', ''Lost mailbox'', gen_random_uuid())',
  pg_temp.u('b1'))), 'PT409:email_taken', 'nor belong to another account');
select is(pg_temp.as_owner(format('select public.admin_change_email(%L, ''beta@example.test'', ''Lost mailbox'', gen_random_uuid())',
  pg_temp.u('b1'))), 'PT409:same_email', 'nor be the same');
select is(pg_temp.as_owner(format('select public.admin_change_email(%L, '' Beta.New@Example.test '', ''Lost mailbox, ticket 9'', gen_random_uuid())',
  pg_temp.u('b1'))), 'no error', 'b1''s email is changed');
select is((select email from auth.users where id = pg_temp.u('b1')), 'beta.new@example.test', 'kept lowercase and trimmed');
select ok((select email_confirmed_at is not null from auth.users where id = pg_temp.u('b1')), 'and counted as confirmed');
select is((select identity_data ->> 'email' from auth.identities where user_id = pg_temp.u('b1') and provider = 'email'),
  'beta.new@example.test', 'the email sign-in follows it');
select is(pg_temp.recipient(pg_temp.u('b1'), 'account.email_changed_old'), 'beta@example.test', 'the old address is told');
select is(pg_temp.recipient(pg_temp.u('b1'), 'account.email_changed'), 'beta.new@example.test', 'and the new one');
select is((select payload ->> 'email' from public.notification_outbox
           where user_id = pg_temp.u('b1') and event = 'account.email_changed'), 'be***@example.test',
  'the notice shows the new address masked');
select is((select count(*)::integer from public.notifications where user_id = pg_temp.u('b1') and event like 'account.email_changed%'),
  1, 'one notice in the app');
select is((select count(*)::integer from auth.sessions where user_id = pg_temp.u('b1')), 0, 'every session is ended');
select ok((select private.withdrawal_hold_until(pg_temp.u('b1'))) is not null, 'withdrawals are held');
select is((select before ->> 'email' || '>' || (after ->> 'email') from public.audit_log
           where action = 'subscriber.change_email' and target_id = pg_temp.u('b1')::text),
  'beta@example.test>beta.new@example.test', 'the audit log keeps both addresses');

-- The email worker sends the old address's notice although the account's address changed.
select ok(jsonb_array_length(public.claim_notification_email(20)) > 0, 'the worker claims a batch');
select ok(exists (select 1 from private.notification_email_deliveries d join public.notification_outbox o on o.id = d.outbox_id
                  where o.user_id = pg_temp.u('b1') and o.event = 'account.email_changed_old' and d.status = 'sending'),
  'including the notice to the old address');

-- Changing the username -------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('c1'));
select public.set_my_username('gamma', gen_random_uuid());
select pg_temp.fresh(pg_temp.u('a1'));
select public.set_my_username('alpha', gen_random_uuid());
select is(pg_temp.as_owner(format('select public.admin_change_username(%L, ''gamma'', ''Rude name'', gen_random_uuid())',
  pg_temp.u('a1'))), 'PT409:taken', 'a name another holds is refused');
select is(pg_temp.as_owner(format('select public.admin_change_username(%L, ''admin'', ''Rude name'', gen_random_uuid())',
  pg_temp.u('a1'))), 'PT409:reserved', 'and a reserved one');
select is(pg_temp.as_owner(format('select public.admin_change_username(%L, ''A'', ''Rude name'', gen_random_uuid())',
  pg_temp.u('a1'))), '22023:invalid', 'and one of the wrong form');
select is(pg_temp.as_owner(format('select public.admin_change_username(%L, ''alpha_two'', ''Rude name'', gen_random_uuid())',
  pg_temp.u('a1'))), 'no error', 'a1 gets a new username');
select is((select username from public.profiles where id = pg_temp.u('a1')), 'alpha_two', 'it is saved');
select is((select user_id from public.username_claims where username = 'alpha'), pg_temp.u('a1'), 'the old name stays a1''s');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.username_changed'), 1, 'the user is told');
select is((select count(*)::integer from public.withdrawal_holds where user_id = pg_temp.u('a1')), 2,
  'a username change holds nothing');

-- Unlinking Google and the wallet ----------------------------------------------------------------

-- b2 was made with Google alone, and linked a wallet; b3 has Google and an unconfirmed email.
insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('b2'), 'delta@example.test', now()), (pg_temp.u('b3'), 'epsilon@example.test', null);
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-b2', pg_temp.u('b2'), '{"sub": "google-b2", "email": "delta@example.test"}', 'google'),
  ('google-b3', pg_temp.u('b3'), '{"sub": "google-b3", "email": "epsilon@example.test"}', 'google');
insert into private.web3_wallets (user_id, address) values (pg_temp.u('b2'), '0x' || repeat('b2', 20));
insert into private.web3_challenges (nonce, secret_hash, message, address, user_id, expires_at)
  values (repeat('b2', 16), repeat('b2', 32), 'Link', '0x' || repeat('b3', 20), pg_temp.u('b2'), now() + interval '5 minutes');
insert into auth.sessions (id, user_id) values (pg_temp.u('e3'), pg_temp.u('b2'));

-- The owner unlinks one way in; the error's code and hint, or "no error".
create function pg_temp.unlink(p_user uuid, p_method text, p_request uuid default gen_random_uuid())
returns text language sql as $$
  select pg_temp.as_owner(format('select public.admin_unlink_sign_in(%L, %L, ''Lost Google, ticket 14'', %L)',
    p_user, p_method, p_request));
$$;

select ok(
  not has_function_privilege('anon', 'public.admin_unlink_sign_in(uuid, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.linked_sign_ins(uuid)', 'EXECUTE'),
  'visitors cannot unlink; the helper stays private'
);
select pg_temp.fresh(pg_temp.u('c1'));
select throws_ok(format('select public.admin_unlink_sign_in(%L, ''google'', ''Lost Google'', gen_random_uuid())', pg_temp.u('b2')),
  '42501', 'Permission required: accounts.security', 'a user cannot unlink another''s Google');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000);
select throws_ok(format('select public.admin_unlink_sign_in(%L, ''google'', ''Lost Google'', gen_random_uuid())', pg_temp.u('b2')),
  '42501', 'A fresh two-factor code is required', 'and the owner needs a fresh code');
select is(pg_temp.unlink(pg_temp.u('b2'), 'email'), '22023:', 'only Google or the wallet');
select is(pg_temp.unlink(pg_temp.u('d9'), 'google'), 'PT409:staff', 'never on an account with a role');
select is(pg_temp.unlink(pg_temp.u('c1'), 'google'), 'PT409:not_linked', 'nor when Google is not linked');
select is(pg_temp.unlink(pg_temp.u('c1'), 'wallet'), 'PT409:not_linked', 'nor when no wallet is');
select is(pg_temp.unlink(pg_temp.u('b3'), 'google'), 'PT409:last_method', 'nor when the account would have no way in');
select is((select count(*)::integer from auth.identities where user_id = pg_temp.u('b3')), 1, 'which keeps its Google');

select pg_temp.owner();
select is(public.admin_account_standing(pg_temp.u('b2')) -> 'linked',
  '{"google": ["delta@example.test"], "wallet": "0xb2b2…b2b2", "password": false, "email_code": true}'::jsonb,
  'the admin sees what is linked, the wallet shortened');

select is(pg_temp.unlink(pg_temp.u('b2'), 'google', '00000000-0000-4000-8000-00000000b002'), 'no error', 'b2''s Google is unlinked');
select is(
  (select jsonb_agg(jsonb_build_array(provider, provider_id, identity_data ->> 'email')) from auth.identities
   where user_id = pg_temp.u('b2')),
  jsonb_build_array(jsonb_build_array('email', pg_temp.u('b2')::text, 'delta@example.test')),
  'the account keeps an email sign-in instead'
);
select is(pg_temp.outbox(pg_temp.u('b2'), 'security.google_unlinked'), 1, 'the user gets the usual security notice');
select is((select count(*)::integer from auth.sessions where user_id = pg_temp.u('b2')), 0, 'every session is ended');
select ok(private.withdrawal_hold_until(pg_temp.u('b2')) is not null, 'withdrawals are held');
select is(
  (select jsonb_build_array(before -> 'google', after -> 'google', reason) from public.audit_log
   where action = 'subscriber.unlink_google' and target_id = pg_temp.u('b2')::text),
  '[["delta@example.test"], [], "Lost Google, ticket 14"]'::jsonb, 'the audit log keeps before, after and why');
select is(pg_temp.unlink(pg_temp.u('b2'), 'google', '00000000-0000-4000-8000-00000000b002'), 'no error', 'the same request again');
select is((select count(*)::integer from public.withdrawal_holds where user_id = pg_temp.u('b2')), 1, 'changes nothing');
select is(pg_temp.unlink(pg_temp.u('b2'), 'wallet', '00000000-0000-4000-8000-00000000b002'), '22023:',
  'its request id is not used for the wallet');
select is(pg_temp.unlink(pg_temp.u('b2'), 'google'), 'PT409:not_linked', 'a second unlink finds nothing');

select is(pg_temp.unlink(pg_temp.u('b2'), 'wallet'), 'no error', 'b2''s wallet is unlinked');
select ok(not exists (select 1 from private.web3_wallets where user_id = pg_temp.u('b2'))
  and not exists (select 1 from private.web3_challenges where user_id = pg_temp.u('b2')),
  'with any signature it was about to link another with');
select is(pg_temp.outbox(pg_temp.u('b2'), 'security.wallet_unlinked'), 1, 'and the user is told');

-- What Supabase Auth does when Google signs in again with the account's own address.
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-b2', pg_temp.u('b2'), '{"sub": "google-b2", "email": "delta@example.test"}', 'google');
select is(pg_temp.outbox(pg_temp.u('b2'), 'security.google_linked'), 1, 'a Google linked again is never silent');
select is(pg_temp.as_owner(format('select public.admin_change_email(%L, ''delta.new@example.test'', ''Lost mailbox'', gen_random_uuid())',
  pg_temp.u('b2'))), 'no error', 'an email change');
select pg_temp.owner();
select is(public.admin_account_standing(pg_temp.u('b2')) #> '{linked,google}', '["delta@example.test"]'::jsonb,
  'leaves the old Google linked, for the admin to unlink');

select * from finish();
rollback;
