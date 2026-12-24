begin;

create extension if not exists pgtap with schema extensions;

select plan(76);

create function pg_temp.sign_in(user_id uuid, aal text, code_seconds_ago integer, session uuid default null)
returns void
language sql
as $$
  select set_config('request.jwt.claims', (jsonb_build_object(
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
  ) || case when session is null then '{}'::jsonb else jsonb_build_object('session_id', session) end)::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000009' || name)::uuid
$$;

-- A session id, by number.
create function pg_temp.s(n integer) returns uuid language sql immutable as $$
  select ('30000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.fresh(p_user uuid, p_session uuid default null) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10, p_session) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

create function pg_temp.stale_owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.bal(p_code text, p_owner uuid) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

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

create function pg_temp.freeze(p_user uuid, p_ends timestamptz default null,
  p_request uuid default gen_random_uuid(), p_reason text default 'Account takeover suspected')
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.freeze_account(p_user, p_reason, p_ends, p_request);
end;
$$;

create function pg_temp.sign_out(p_user uuid, p_request uuid default gen_random_uuid(),
  p_reason text default 'Lost phone, per ticket')
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_sign_out_everywhere(p_user, p_reason, p_request);
end;
$$;

create function pg_temp.standing(p_user uuid, p_session uuid default null) returns text language plpgsql as $$
begin
  perform pg_temp.fresh(p_user, p_session);
  return public.get_my_standing();
end;
$$;

create function pg_temp.banned_until(p_user uuid) returns timestamptz language sql as
  $$ select banned_until from auth.users where id = p_user $$;

create function pg_temp.sessions(p_user uuid) returns integer language sql as
  $$ select count(*)::integer from auth.sessions where user_id = p_user $$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

create temporary table r (name text primary key, id bigint not null);

-- A withdrawal requested and confirmed by email: waiting for the admin.
create function pg_temp.pending(p_name text, p_user uuid, p_amount text) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.fresh(p_user);
  new_id := public.request_withdrawal(p_amount, gen_random_uuid());
  perform public.confirm_email_code('withdrawal', new_id, (
    select o.payload ->> 'code' from public.notification_outbox o
    join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
    where c.purpose = 'withdrawal' and c.target_id = new_id));
  insert into r values (p_name, new_id);
  return new_id;
end;
$$;

create function pg_temp.review(p_name text, p_approve boolean, p_reason text default null) returns text
language plpgsql as $$
begin
  perform pg_temp.owner();
  return pg_temp.hint(format('select public.review_withdrawals(array[%s]::bigint[], %L, %L, gen_random_uuid())',
    (select id from r where name = p_name), p_approve, p_reason));
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'), (pg_temp.u('d1'), 'd@example.test'),
  (pg_temp.u('f1'), 'staff@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.user_roles (user_id, role_key) values (pg_temp.u('f1'), 'owner');

insert into auth.sessions (id, user_id) values
  (pg_temp.s(1), pg_temp.u('a1')), (pg_temp.s(2), pg_temp.u('a1')),
  (pg_temp.s(3), pg_temp.u('c1')), (pg_temp.s(4), pg_temp.u('d1'));

-- a1 can withdraw: approved identity, an approved address, money, and one request waiting.
select pg_temp.fund(pg_temp.u('a1'), '500');
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values (pg_temp.u('a1'), '0x' || repeat('a1', 20), 'approved', false, gen_random_uuid(),
  now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours');
select pg_temp.pending('wa', pg_temp.u('a1'), '100');
select pg_temp.pending('wa2', pg_temp.u('a1'), '50');

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions where role_key = 'owner' and permission_key = 'accounts.control'),
  'the owner holds accounts.control'
);
select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.admin_account_actions'::regclass)
    and not has_table_privilege('authenticated', 'public.admin_account_actions', 'SELECT'),
  'account actions are read only through the functions'
);
select ok(
  has_function_privilege('authenticated', 'public.freeze_account(uuid, text, timestamptz, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.freeze_account(uuid, text, timestamptz, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_standing()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.revoke_user_sessions(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.is_frozen(uuid)', 'EXECUTE'),
  'signed-in callers reach the functions; visitors do not; the helpers stay private'
);

-- Who may freeze ------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok(format('select public.freeze_account(%L, ''x reason'', null, gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.control', 'a user cannot freeze');
select throws_ok(format('select public.admin_sign_out_everywhere(%L, ''x reason'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.control', 'a user cannot sign others out');
select throws_ok(format('select public.admin_account_standing(%L)', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.read', 'a user cannot read an account''s standing');
select pg_temp.stale_owner();
select throws_ok(format('select public.freeze_account(%L, ''Takeover'', null, gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'freezing needs a fresh code');
select throws_ok(format('select public.admin_sign_out_everywhere(%L, ''Takeover'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'signing out needs a fresh code');

select pg_temp.owner();
select is(pg_temp.hint(format('select public.freeze_account(%L, '' x '', null, gen_random_uuid())', pg_temp.u('a1'))),
  '22023:reason', 'a reason is required');
select is(pg_temp.hint(format('select public.freeze_account(%L, ''Takeover'', now() - interval ''1 minute'', gen_random_uuid())',
  pg_temp.u('a1'))), '22023:ends_at', 'the end must be ahead');
select is(pg_temp.hint(format('select public.freeze_account(%L, ''Takeover'', null, gen_random_uuid())',
  '00000000-0000-4000-8000-0000000000f0')), 'PT409:self', 'never the admin''s own account');
select is(pg_temp.hint(format('select public.freeze_account(%L, ''Takeover'', null, gen_random_uuid())',
  pg_temp.u('f1'))), 'PT409:staff', 'never an account with a role');
select is(pg_temp.hint(format('select public.admin_sign_out_everywhere(%L, ''Takeover'', gen_random_uuid())',
  pg_temp.u('f1'))), 'PT409:staff', 'nor signing out an account with a role');
select is(pg_temp.hint(format('select public.freeze_account(%L, ''Takeover'', null, gen_random_uuid())',
  '00000000-0000-4000-8000-0000000000ee')), 'P0002:', 'an unknown account is refused');

-- Freezing --------------------------------------------------------------------------------------

select is(pg_temp.standing(pg_temp.u('a1'), pg_temp.s(1)), 'ok', 'not frozen yet');
select ok(pg_temp.freeze(pg_temp.u('a1'), null, '00000000-0000-4000-8000-00000000f001') > 0, 'a1 is frozen');
select is((select scope from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000f001'),
  'full', 'as a full suspension');
select ok(pg_temp.banned_until(pg_temp.u('a1')) > now() + interval '50 years', 'with no end, sign-in is refused for good');
select is(pg_temp.sessions(pg_temp.u('a1')), 0, 'every session is ended');
select is((select count(*)::integer from private.web3_revoked_sessions where session_id in (pg_temp.s(1), pg_temp.s(2))),
  2, 'and their tokens are refused until they expire');
select is(pg_temp.sessions(pg_temp.u('c1')), 1, 'other accounts keep their sessions');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.suspended'), 1, 'the user is told by email');
select is((select payload ->> 'scope' from public.notification_outbox
           where user_id = pg_temp.u('a1') and event = 'account.suspended'), 'full', 'that the account is frozen');
select is((select (after ->> 'sessions_ended')::integer || ':' || reason from public.audit_log
           where action = 'subscriber.freeze' and target_id = pg_temp.u('a1')::text),
  '2:Account takeover suspected', 'the audit log keeps who, why and how many sessions ended');
select is(pg_temp.freeze(pg_temp.u('a1'), null, '00000000-0000-4000-8000-00000000f001'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000f001'),
  'the same request changes nothing');
select is((select count(*)::integer from public.audit_log where action = 'subscriber.freeze'), 1, 'and is recorded once');
select is(pg_temp.hint(format('select public.freeze_account(%L, ''Again'', null, gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:already_suspended', 'a frozen account is not frozen again');

-- What a frozen account can and cannot do ------------------------------------------------------

select is(pg_temp.standing(pg_temp.u('a1'), pg_temp.s(1)), 'frozen', 'the app learns it is frozen, even with an ended session');
select pg_temp.fresh(pg_temp.u('a1'), pg_temp.s(1));
select throws_ok('select private.require_user()', '42501', 'Sign in first', 'a token of an ended session calls nothing');
select ok('suspended' = any (array(select private.casino_real_blockers(pg_temp.u('a1')))),
  'no real casino bet, and no money moved into the casino');
select ok('suspended' = any (array(select private.house_ineligible(pg_temp.u('a1')))),
  'no personal position opened, by hand or by a waiting order');
select is(pg_temp.review('wa', true), 'PT409:frozen', 'no withdrawal of a frozen account is approved');
select is((select status from public.withdrawals where id = (select id from r where name = 'wa')), 'pending', 'it stays held');
select is(pg_temp.review('wa', false, 'Account frozen'), 'no error', 'but the admin may reject it');
select is(pg_temp.bal('available', pg_temp.u('a1')), 450::numeric, 'which gives the money back to available');

select pg_temp.owner();
select is((public.admin_account_standing(pg_temp.u('a1')) ->> 'frozen')::boolean, true, 'the admin sees it frozen');
select is(public.admin_account_standing(pg_temp.u('a1')) -> 'scopes' ->>
  (select id::text from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000f001'),
  'full', 'with the scope of each suspension');

select throws_ok(format('update public.user_suspensions set scope = ''trading'' where user_id = %L', pg_temp.u('a1')),
  '23001', null, 'a suspension''s scope never changes');

-- Lifting ---------------------------------------------------------------------------------------

select pg_temp.owner();
select ok(public.lift_suspension(pg_temp.u('a1'), 'Owner checked the identity', gen_random_uuid()) is not null,
  'the freeze is lifted');
select is(pg_temp.banned_until(pg_temp.u('a1')), null, 'and the account may sign in again');
select is(pg_temp.standing(pg_temp.u('a1')), 'ok', 'a new session works');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.unsuspended'), 1, 'and the user is told');
select is((select before ->> 'scope' from public.audit_log
           where action = 'subscriber.lift_suspension' and target_id = pg_temp.u('a1')::text),
  'full', 'the audit log keeps what was lifted');
select is(pg_temp.review('wa2', true), 'no error', 'after the lift, withdrawals are approved again');

-- A freeze with an end, and a trading suspension ------------------------------------------------

select pg_temp.freeze(pg_temp.u('b1'), now() + interval '1 hour');
select is(pg_temp.banned_until(pg_temp.u('b1')), now() + interval '1 hour', 'sign-in comes back at the freeze''s end');
select pg_temp.owner();
select public.suspend_user(pg_temp.u('d1'), 'Shared accounts', null, gen_random_uuid());
select is((select scope from public.user_suspensions where user_id = pg_temp.u('d1')), 'trading',
  'a suspension from trades stays a trading suspension');
select is(pg_temp.banned_until(pg_temp.u('d1')), null, 'which never stops sign-in');
select is(pg_temp.sessions(pg_temp.u('d1')), 1, 'nor ends sessions');

-- A freeze over a trading suspension: the suspension stands again after it ----------------------

select ok(pg_temp.freeze(pg_temp.u('d1'), now() + interval '1 hour', '00000000-0000-4000-8000-00000000f003') > 0,
  'an account suspended from trading is frozen in one step');
select is(pg_temp.standing(pg_temp.u('d1'), pg_temp.s(4)), 'frozen', 'it is frozen');
select is(pg_temp.sessions(pg_temp.u('d1')), 0, 'and signed out');
select is((select count(*)::integer from public.user_suspensions
           where user_id = pg_temp.u('d1') and scope = 'trading' and lifted_at is null), 1,
  'the trading suspension is left as it was');
select is((select array_agg(payload ->> 'scope' order by id) from public.notification_outbox
           where user_id = pg_temp.u('d1') and event = 'account.suspended'),
  array[null, 'full'], 'the user gets the freeze notice');

create temporary table before_repeat as
  select (select count(*) from public.user_suspensions) as suspensions,
    (select count(*) from public.audit_log) as audited,
    (select count(*) from public.notification_outbox) as notices;
select is(pg_temp.freeze(pg_temp.u('d1'), now() + interval '1 hour', '00000000-0000-4000-8000-00000000f003'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000f003'),
  'the same request returns the same freeze');
select results_eq(
  'select (select count(*) from public.user_suspensions), (select count(*) from public.audit_log),
     (select count(*) from public.notification_outbox)',
  'select suspensions, audited, notices from before_repeat',
  'and records nothing more');

-- Lifted by the admin.
select pg_temp.owner();
select is(public.lift_suspension(pg_temp.u('d1'), 'Owner checked the identity', '00000000-0000-4000-8000-00000000f004'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000f003'),
  'lifting lifts the freeze, not the suspension under it');
select is(pg_temp.banned_until(pg_temp.u('d1')), null, 'the account may sign in again');
select is(pg_temp.standing(pg_temp.u('d1')), 'ok', 'and use the app');
select ok(private.is_suspended(pg_temp.u('d1')), 'but the open-ended trading suspension is in force again');
select ok('suspended' = any (array(select private.house_ineligible(pg_temp.u('d1')))),
  'so no new personal position');
select is((select payload::text from public.notification_outbox
           where user_id = pg_temp.u('d1') and event = 'account.unsuspended'),
  jsonb_build_object('still_suspended', true, 'ends_at', null)::text, 'and the notice says so');
select pg_temp.owner();
select is(public.lift_suspension(pg_temp.u('d1'), 'All clear', gen_random_uuid()),
  (select id from public.user_suspensions where user_id = pg_temp.u('d1') and scope = 'trading'),
  'a second lift ends the trading suspension');
select ok(not private.is_suspended(pg_temp.u('d1')), 'and leaves nothing behind');

-- Ended by its own time. Time does not pass inside a test: the two rows are written as they
-- stand an hour after a one-hour freeze over a suspension with two days left.
insert into public.user_suspensions (user_id, request_id, reason, ends_at, created_by, created_at, scope) values
  (pg_temp.u('c1'), gen_random_uuid(), 'Shared accounts', now() + interval '2 days',
   '00000000-0000-4000-8000-0000000000f0', now() - interval '3 hours', 'trading'),
  (pg_temp.u('c1'), gen_random_uuid(), 'Takeover suspected', now() - interval '1 minute',
   '00000000-0000-4000-8000-0000000000f0', now() - interval '61 minutes', 'full');
select is(private.is_frozen(pg_temp.u('c1')) || ':' || private.is_suspended(pg_temp.u('c1')), 'false:true',
  'when a freeze runs out, the longer trading suspension is in force');
select is(private.sign_in_ban(pg_temp.u('c1')), null, 'sign-in is open');
select pg_temp.fresh(pg_temp.u('c1'));
select is((select ends_at from public.get_my_suspension()), now() + interval '2 days', 'until the suspension''s own end');
select pg_temp.owner();
select public.lift_suspension(pg_temp.u('c1'), 'All clear', gen_random_uuid());

-- Signing out everywhere -------------------------------------------------------------------------

select ok(pg_temp.sign_out(pg_temp.u('c1'), '00000000-0000-4000-8000-00000000f002') > 0,
  'c1 is signed out everywhere');
select is(pg_temp.sessions(pg_temp.u('c1')), 0, 'its sessions are ended');
select is(pg_temp.banned_until(pg_temp.u('c1')), null, 'and it may sign in again');
select is(pg_temp.standing(pg_temp.u('c1'), pg_temp.s(3)), 'signed_out', 'the old session is sent to sign in');
select is(pg_temp.standing(pg_temp.u('c1')), 'ok', 'a new one works');
select is(pg_temp.outbox(pg_temp.u('c1'), 'account.signed_out'), 1, 'the user is told');
select is(pg_temp.sign_out(pg_temp.u('c1'), '00000000-0000-4000-8000-00000000f002'),
  (select id from public.admin_account_actions where request_id = '00000000-0000-4000-8000-00000000f002'),
  'the same request changes nothing');
select is((select count(*)::integer || ':' || min(reason) from public.audit_log
           where action = 'subscriber.sign_out_everywhere' and target_id = pg_temp.u('c1')::text),
  '1:Lost phone, per ticket', 'recorded once, with the reason');
select throws_ok(format('delete from public.admin_account_actions where user_id = %L', pg_temp.u('c1')),
  '23001', null, 'an account action is never deleted');
select is(pg_temp.standing(null), 'signed_out', 'a visitor has no standing');

select * from finish();
rollback;
