begin;

create extension if not exists pgtap with schema extensions;

select plan(37);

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
  select ('00000000-0000-4000-8000-000000000b' || name)::uuid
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

-- An address made of one repeated byte.
create function pg_temp.addr(p_byte text) returns text language sql immutable as
  $$ select '0x' || repeat(p_byte, 20) $$;

create function pg_temp.ticket(p_user uuid) returns bigint language sql as $$
  insert into public.support_tickets (user_id, request_id, category, subject)
  values (p_user, gen_random_uuid(), 'withdrawal', 'Lost my wallet') returning id
$$;

create function pg_temp.put(p_user uuid, p_address text, p_ticket bigint,
  p_request uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.as_owner(format(
    'select public.admin_set_withdrawal_address(%L, %L, %s, ''Lost wallet, checked by video call'', %L)',
    p_user, p_address, coalesce(p_ticket::text, 'null'), p_request))
$$;

create function pg_temp.unset(p_user uuid, p_ticket bigint) returns text language sql as $$
  select pg_temp.as_owner(format(
    'select public.admin_revoke_withdrawal_address(%L, %s, ''Wallet compromised'', gen_random_uuid())',
    p_user, coalesce(p_ticket::text, 'null')))
$$;

create function pg_temp.approved(p_user uuid) returns text language sql as $$
  select address from public.withdrawal_addresses where user_id = p_user and status = 'approved'
$$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

-- A withdrawal request, as its user, answered with the error's code and hint.
create function pg_temp.withdraw(p_user uuid) returns text language plpgsql as $$
begin
  perform pg_temp.fresh(p_user);
  return pg_temp.hint('select public.request_withdrawal(''20'', gen_random_uuid())');
end;
$$;

create temporary table t (name text primary key, id bigint);

insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a1'), 'a@example.test', now()), (pg_temp.u('b1'), 'b@example.test', now()),
  (pg_temp.u('c1'), 'c@example.test', now()), (pg_temp.u('d9'), 'staff@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('d9'), 'owner');

-- a1 has money, approved identity and an approved address; b1 has none; c1's is locked.
select pg_temp.fund(pg_temp.u('a1'), '500');
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values (pg_temp.u('a1'), pg_temp.addr('a1'), 'approved', false, gen_random_uuid(),
  now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  (pg_temp.u('c1'), pg_temp.addr('c1'), 'approved', false, gen_random_uuid(),
  now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours');
select pg_temp.owner();
insert into public.withdrawal_user_controls (user_id, address_locked, reason)
values (pg_temp.u('c1'), true, 'Locked on request');
insert into public.blocked_withdrawal_addresses (address, reason) values (pg_temp.addr('bb'), 'Known scam');
insert into t values ('a1', pg_temp.ticket(pg_temp.u('a1'))), ('b1', pg_temp.ticket(pg_temp.u('b1'))),
  ('c1', pg_temp.ticket(pg_temp.u('c1')));

-- An open request of a1's own, which the admin's decision replaces.
insert into public.withdrawal_addresses (user_id, address, is_change, request_id)
values (pg_temp.u('a1'), pg_temp.addr('a7'), true, gen_random_uuid());

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions
          where role_key = 'owner' and permission_key = 'withdrawals.address_override'),
  'the owner holds withdrawals.address_override'
);
select ok(
  not has_function_privilege('anon', 'public.admin_set_withdrawal_address(uuid, text, bigint, text, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.require_address_override(uuid, bigint, text, uuid)', 'EXECUTE'),
  'visitors cannot call the actions; the helper stays private'
);
select is(pg_temp.withdraw(pg_temp.u('a1')), 'no error', 'a1 can withdraw before any change');

-- Who may act -----------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok(format('select public.admin_set_withdrawal_address(%L, %L, %s, ''Mine now'', gen_random_uuid())',
  pg_temp.u('a1'), pg_temp.addr('b2'), (select id from t where name = 'a1')),
  '42501', 'Permission required: withdrawals.address_override', 'a user cannot set another''s address');
select throws_ok(format('select public.admin_withdrawal_address(%L)', pg_temp.u('a1')),
  '42501', 'Permission required: withdrawals.manage', 'nor read it');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000);
select throws_ok(format('select public.admin_set_withdrawal_address(%L, %L, %s, ''Lost wallet'', gen_random_uuid())',
  pg_temp.u('a1'), pg_temp.addr('b2'), (select id from t where name = 'a1')),
  '42501', 'A fresh two-factor code is required', 'setting needs a fresh code');
select is(pg_temp.put(pg_temp.u('d9'), pg_temp.addr('b2'), pg_temp.ticket(pg_temp.u('d9'))), 'PT409:staff',
  'never on an account with a role');
select is(pg_temp.put(pg_temp.u('a1'), pg_temp.addr('b2'), null), '22023:ticket', 'a ticket is required');
select is(pg_temp.put(pg_temp.u('a1'), pg_temp.addr('b2'), (select id from t where name = 'b1')), '22023:ticket',
  'and it must be the subscriber''s own');
select is(pg_temp.put(pg_temp.u('a1'), '0x12', (select id from t where name = 'a1')), '22023:address_format',
  'the address must look like one');
select is(pg_temp.put(pg_temp.u('a1'), pg_temp.addr('bb'), (select id from t where name = 'a1')), '22023:address_blocked',
  'and not be blocked');
select is(pg_temp.put(pg_temp.u('a1'), pg_temp.addr('a1'), (select id from t where name = 'a1')), 'PT409:same_address',
  'nor the same');
select is(pg_temp.put(pg_temp.u('c1'), pg_temp.addr('c2'), (select id from t where name = 'c1')), 'PT409:address_locked',
  'a locked address is unlocked first');
select is(pg_temp.approved(pg_temp.u('c1')), pg_temp.addr('c1'), 'and stays as it was');

-- Setting -----------------------------------------------------------------------------------------

select is(pg_temp.put(pg_temp.u('a1'), upper(pg_temp.addr('b2')), (select id from t where name = 'a1'),
  '00000000-0000-4000-8000-00000000c001'), 'no error', 'the admin sets a1''s address');
select is(pg_temp.approved(pg_temp.u('a1')), pg_temp.addr('b2'), 'it is the approved one, lowercase');
select is((select status from public.withdrawal_addresses where user_id = pg_temp.u('a1') and address = pg_temp.addr('a1')),
  'replaced', 'the old one is replaced');
select is((select status from public.withdrawal_addresses where user_id = pg_temp.u('a1') and address = pg_temp.addr('a7')),
  'cancelled', 'the subscriber''s open request ends');
select ok((select frozen_until from public.withdrawal_addresses where user_id = pg_temp.u('a1') and status = 'approved')
  = now() + private.setting_duration('withdrawals.address_change_freeze'), 'withdrawals to it wait the freeze');
select is(pg_temp.withdraw(pg_temp.u('a1')), 'PT409:frozen', 'so a new request waits');
select is(pg_temp.outbox(pg_temp.u('a1'), 'withdrawal.address_set'), 1, 'the subscriber is told');
select is((select payload ->> 'address' from public.notification_outbox
           where user_id = pg_temp.u('a1') and event = 'withdrawal.address_set'),
  '0xb2b2…b2b2', 'with the address shortened');
select ok((select in_app from public.notification_events where event = 'withdrawal.address_set'),
  'in the app as well as by email');
select is((select before ->> 'address' || '>' || (after ->> 'address') || ':' || (after ->> 'ticket_id')
           from public.audit_log where action = 'withdrawal_address.admin_set' and target_id = pg_temp.u('a1')::text),
  pg_temp.addr('a1') || '>' || pg_temp.addr('b2') || ':' || (select id from t where name = 'a1'),
  'the audit log keeps both addresses and the ticket');
select is(pg_temp.put(pg_temp.u('a1'), pg_temp.addr('b2'), (select id from t where name = 'a1'),
  '00000000-0000-4000-8000-00000000c001'), 'no error', 'the same request again');
select is((select count(*)::integer from public.admin_account_actions where user_id = pg_temp.u('a1')), 1,
  'changes nothing');

-- The withdrawal queue marks a withdrawal to an address the admin set.
select pg_temp.owner();
update public.withdrawal_addresses set frozen_until = now() - interval '1 second'
where user_id = pg_temp.u('a1') and status = 'approved';
select is(pg_temp.withdraw(pg_temp.u('a1')), 'no error', 'after the freeze a1 can withdraw to it');
select pg_temp.owner();
select is((select array_agg(address_set_by_admin order by id) from public.admin_list_withdrawals('awaiting_email')
           where user_id = pg_temp.u('a1')), array[false, true],
  'the queue marks the one to the address the admin set');
select is((select bool_or(user_frozen) from public.admin_list_withdrawals('awaiting_email')), false,
  'and no account is frozen');
select is((select (public.admin_withdrawal_address(pg_temp.u('a1')) ->> 'set_by_admin')::boolean), true,
  'the profile says who set it');
select is(public.admin_withdrawal_address(pg_temp.u('b1')), null, 'and nothing when there is no address');

-- A first address for an account without one also waits the freeze.
select is(pg_temp.put(pg_temp.u('b1'), pg_temp.addr('b3'), (select id from t where name = 'b1')), 'no error',
  'b1 gets a first address');
select ok((select frozen_until > now() and not is_change from public.withdrawal_addresses
           where user_id = pg_temp.u('b1') and status = 'approved'), 'which waits the freeze too');

-- Revoking ----------------------------------------------------------------------------------------

select is(pg_temp.unset(pg_temp.u('b1'), (select id from t where name = 'b1')), 'no error', 'the admin removes it');
select is(pg_temp.approved(pg_temp.u('b1')), null, 'no approved address is left');
select is(pg_temp.outbox(pg_temp.u('b1'), 'withdrawal.address_revoked'), 1, 'the subscriber is told');
select is(pg_temp.unset(pg_temp.u('b1'), (select id from t where name = 'b1')), 'PT409:no_address',
  'nothing to remove a second time');

select * from finish();
rollback;
