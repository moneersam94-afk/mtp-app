begin;

create extension if not exists pgtap with schema extensions;

select plan(39);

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
  select ('00000000-0000-4000-8000-000000000e' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.ticket(p_user uuid) returns bigint language sql as $$
  insert into public.support_tickets (user_id, request_id, category, subject)
  values (p_user, gen_random_uuid(), 'account', 'Please close my account') returning id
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

-- A closure by the owner with a fresh code; the error's state and hint, or "no error".
create function pg_temp.close(p_user uuid, p_ticket bigint, p_reason text default 'Asked in their ticket',
  p_request uuid default gen_random_uuid())
returns text language plpgsql as $$
begin
  perform pg_temp.owner();
  return pg_temp.hint(format('select public.admin_close_account(%L, %L, %L, %L)',
    p_user, p_ticket, p_reason, p_request));
end;
$$;

insert into auth.users (id, email, email_confirmed_at, phone, raw_user_meta_data) values
  (pg_temp.u('a1'), 'alpha@example.test', now(), '962700000001', '{"full_name": "Alpha Person"}'),
  (pg_temp.u('b1'), 'beta@example.test', now(), null, '{}'),
  (pg_temp.u('c1'), 'gamma@example.test', now(), null, '{}'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now(), null, '{}');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- a1: no money left, a username, a picture, every way in, a device with its address.
insert into public.username_claims (username, user_id) values ('alpha_one', pg_temp.u('a1'));
update public.profiles set username = 'alpha_one', avatar_path = pg_temp.u('a1') || '/' || pg_temp.u('c8') || '.webp'
  where id = pg_temp.u('a1');
create temp table tree_before as
  select id, referrer_id, referral_code from public.profiles where id = pg_temp.u('a1');
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  (pg_temp.u('a1')::text, pg_temp.u('a1'),
   jsonb_build_object('sub', pg_temp.u('a1')::text, 'email', 'alpha@example.test', 'email_verified', true), 'email');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (pg_temp.u('f1'), pg_temp.u('a1'), 'phone', 'totp', 'verified', now(), now());
insert into auth.webauthn_credentials (id, user_id, credential_id, public_key, friendly_name)
  values (pg_temp.u('c9'), pg_temp.u('a1'), decode('01', 'hex'), decode('02', 'hex'), 'Laptop');
insert into auth.sessions (id, user_id) values (pg_temp.u('e1'), pg_temp.u('a1'));
insert into private.web3_wallets (user_id, address)
  values (pg_temp.u('a1'), '0x00000000000000000000000000000000000000a1');
insert into public.auto_participation (user_id, enabled, percent, enabled_at)
  values (pg_temp.u('a1'), true, 10, now());
insert into public.devices (device_hash) values (sha256('closure device'));
insert into public.device_sightings (user_id, device_id, ip, country, seen_on, seen_at)
select pg_temp.u('a1'), id, '192.0.2.7', 'JO', current_date, now()
from public.devices where device_hash = sha256('closure device');
-- a1 once had money: a deposit and its full withdrawal are financial records.
select pg_temp.fund(pg_temp.u('a1'), '40');
select private.post_transaction('deposit', 'out:' || pg_temp.u('a1'), jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '40'),
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '-40')));

-- b1 still has money; c1 has a deposit held for review.
select pg_temp.fund(pg_temp.u('b1'), '0.000001');
insert into public.deposits (provider, provider_payment_id, address, user_id, currency, amount,
  reported_amount, status, hold_reason)
values ('self', 'held-c1', '0x00000000000000000000000000000000000000c1', pg_temp.u('c1'), 'USDT', 5,
  '5', 'held', 'below_minimum');

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions
          where role_key = 'owner' and permission_key = 'accounts.close'),
  'the owner holds accounts.close'
);
select ok(
  not has_function_privilege('anon', 'public.admin_close_account(uuid, bigint, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_account_closure(uuid)', 'EXECUTE'),
  'visitors cannot call them'
);

-- Who may act -----------------------------------------------------------------------------------

select pg_temp.sign_in(pg_temp.u('b1'), 'aal2', 10);
select throws_ok(format('select public.admin_close_account(%L, 1, ''Because'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.close', 'a subscriber cannot close an account');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3600);
select throws_ok(format('select public.admin_close_account(%L, 1, ''Because'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'the owner needs a fresh code');

-- What is refused -------------------------------------------------------------------------------

select is(pg_temp.close(pg_temp.u('a1'), pg_temp.ticket(pg_temp.u('a1')), ' '), '22023:reason', 'no reason');
select is(pg_temp.close(pg_temp.u('a1'), null), '22023:ticket', 'no ticket');
select is(pg_temp.close(pg_temp.u('a1'), pg_temp.ticket(pg_temp.u('b1'))), '22023:ticket',
  'another subscriber''s ticket');
select is(pg_temp.close('00000000-0000-4000-8000-0000000000f0', pg_temp.ticket('00000000-0000-4000-8000-0000000000f0')),
  'PT409:self', 'not the admin''s own account');
select is(pg_temp.close(pg_temp.u('b1'), pg_temp.ticket(pg_temp.u('b1'))), 'PT409:not_empty',
  'not while any balance is above zero, even by one millionth');
select private.post_transaction('casino_transfer_in', 'casino-in-test:b1', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('b1')), 'amount', '0.000001'),
  jsonb_build_object('account', private.ledger_account('casino', pg_temp.u('b1')), 'amount', '-0.000001')));
select is(pg_temp.close(pg_temp.u('b1'), pg_temp.ticket(pg_temp.u('b1'))), 'PT409:not_empty',
  'nor while the money is in the casino');
select is(pg_temp.close(pg_temp.u('c1'), pg_temp.ticket(pg_temp.u('c1'))), 'PT409:held_deposit',
  'not while a deposit is held for review');
select is((select count(*)::integer from public.account_closures), 0, 'nothing refused was closed');

-- Closing ------------------------------------------------------------------------------------

select is(pg_temp.close(pg_temp.u('a1'), pg_temp.ticket(pg_temp.u('a1')), 'Asked in their ticket',
  '00000000-0000-4000-8000-00000000e001'), 'no error', 'the owner closes a1');
select is(
  (select public.admin_close_account(pg_temp.u('a1'), 1, 'Asked in their ticket', '00000000-0000-4000-8000-00000000e001')),
  pg_temp.u('a1') || '/' || pg_temp.u('c8') || '.webp', 'it returns the picture''s file to delete, again on a repeat'
);
select is((select count(*)::integer from public.account_closures), 1, 'closed once');
select is(pg_temp.close(pg_temp.u('a1'), pg_temp.ticket(pg_temp.u('a1'))), 'PT409:closed',
  'a second closure is refused');

-- Every way in is gone.
select is((select count(*)::integer from auth.sessions where user_id = pg_temp.u('a1')), 0, 'no session');
select is((select count(*)::integer from auth.identities where user_id = pg_temp.u('a1')), 0, 'no identity');
select is((select count(*)::integer from auth.mfa_factors where user_id = pg_temp.u('a1')), 0, 'no authenticator');
select is((select count(*)::integer from auth.webauthn_credentials where user_id = pg_temp.u('a1')), 0, 'no passkey');
select is((select count(*)::integer from private.web3_wallets where user_id = pg_temp.u('a1')), 0, 'no wallet');
select ok(private.is_frozen(pg_temp.u('a1')), 'the account counts as frozen');
select throws_ok(format('select public.freeze_account(%L, ''After the closure'', now() + interval ''1 hour'', gen_random_uuid())',
  pg_temp.u('a1')), 'PT409', 'This account is already frozen', 'so a freeze cannot give its sign-in ban an end');
select ok(not (select enabled from public.auto_participation where user_id = pg_temp.u('a1')),
  'auto-participation is off');

-- What pointed to the person is gone.
select is(
  (select row(email, phone, encrypted_password, raw_user_meta_data::text, deleted_at is not null,
     banned_until = 'infinity')::text from auth.users where id = pg_temp.u('a1')),
  row(null::text, null::text, null::text, '{}', true, true)::text,
  'the email, phone, password and sign-up details are removed'
);
select is(
  (select row(username, avatar_path)::text from public.profiles where id = pg_temp.u('a1')),
  row(null::text, null::text)::text, 'the username and the picture are removed'
);
select is((select ip::text from public.device_sightings where user_id = pg_temp.u('a1')), null,
  'the device''s IP address is cleared');

-- What stays.
select is(
  (select count(*)::integer from public.profiles p join tree_before b on b.id = p.id
   where p.referrer_id is not distinct from b.referrer_id and p.referral_code = b.referral_code),
  1, 'the profile and its place in the referral tree stay');
select is((select count(*)::integer from public.ledger_entries e
  join public.ledger_accounts a on a.id = e.account_id where a.owner_id = pg_temp.u('a1')), 2,
  'the financial records stay');
select is((select count(*)::integer from public.device_sightings where user_id = pg_temp.u('a1')), 1,
  'and so does the device record, without its address');

-- The last email, to the address that was removed.
select is(
  (select d.recipient from private.notification_email_deliveries d
   join public.notification_outbox o on o.id = d.outbox_id
   where o.user_id = pg_temp.u('a1') and o.event = 'account.closed'),
  'alpha@example.test', 'one last email goes to the old address'
);
select is(
  (select count(*)::integer from public.notifications
   where user_id = pg_temp.u('a1') and event = 'account.closed'), 0,
  'nothing in the app, which the account can no longer open'
);
select is(
  (select count(*)::integer from jsonb_array_elements(public.claim_notification_email(20)) j
   where j ->> 'event' = 'account.closed'),
  1, 'the email is sent even though the account is closed'
);

-- The record ---------------------------------------------------------------------------------

select is(
  (select after::text || ' ' || reason from public.audit_log where action = 'subscriber.close'),
  jsonb_build_object('ticket_id', (select ticket_id from public.account_closures))::text || ' Asked in their ticket',
  'the audit log keeps the closure with its ticket and reason'
);
select pg_temp.owner();
select is(public.admin_account_closure(pg_temp.u('a1')) - 'closed_at',
  jsonb_build_object('reason', 'Asked in their ticket', 'ticket_id', (select ticket_id from public.account_closures),
    'closed_by', 'owner@example.test'),
  'the profile shows the closure');
select is(public.admin_account_closure(pg_temp.u('b1')), null, 'and nothing for an open account');

-- A token issued before the closure.
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(public.get_my_standing(), 'signed_out', 'leads to the sign-in page');

select throws_ok('update public.account_closures set reason = ''Changed''',
  '23001', null, 'a closure is never changed');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');

select * from finish();
rollback;
