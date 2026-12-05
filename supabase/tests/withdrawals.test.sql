begin;

create extension if not exists pgtap with schema extensions;

select plan(104);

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
  select ('00000000-0000-4000-8000-0000000003' || name)::uuid
$$;

-- A signed-in user who passed a two-factor code ten seconds ago.
create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

-- An address made of one byte repeated, e.g. addr('ab') = 0xabab...ab.
create function pg_temp.addr(p_byte text) returns text language sql immutable as
  $$ select '0x' || repeat(p_byte, 20) $$;

create function pg_temp.bal(p_code text, p_owner uuid default null) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

-- An approved identity and an approved address set two hours ago, written directly: the
-- address flow itself is tested with the first users below.
create function pg_temp.ready(p_user uuid, p_byte text) returns void language sql as $$
  insert into public.kyc_status (user_id, status) values (p_user, 'approved');
  insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
    email_confirmed_at, reviewed_at)
  values (p_user, pg_temp.addr(p_byte), 'approved', false, gen_random_uuid(), now() - interval '2 hours',
    now() - interval '2 hours', now() - interval '2 hours');
$$;

-- What the email of a request says: the code from the outbox.
create function pg_temp.code(p_purpose text, p_target bigint) returns text language sql as $$
  select o.payload ->> 'code' from public.notification_outbox o
  join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
  where c.purpose = p_purpose and c.target_id = p_target
$$;

create function pg_temp.wrong(p_purpose text, p_target bigint) returns text language sql as $$
  select lpad(((pg_temp.code(p_purpose, p_target)::integer + 1) % 1000000)::text, 6, '0')
$$;

-- Lets an email code run out, as if its 15 minutes had passed.
create function pg_temp.expire(p_purpose text, p_target bigint) returns void language plpgsql as $$
begin
  alter table public.email_challenges disable trigger guard;
  update public.email_challenges set expires_at = now() - interval '1 second'
  where purpose = p_purpose and target_id = p_target;
  alter table public.email_challenges enable trigger guard;
end;
$$;

-- The requests of these tests, by name.
create temporary table r (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from r where name = p_name $$;

create function pg_temp.address(p_name text, p_user uuid, p_address text) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.fresh(p_user);
  new_id := public.request_withdrawal_address(p_address, gen_random_uuid());
  insert into r values (p_name, new_id);
  return new_id;
end;
$$;

create function pg_temp.withdraw(p_name text, p_user uuid, p_amount text) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.fresh(p_user);
  new_id := public.request_withdrawal(p_amount, gen_random_uuid());
  insert into r values (p_name, new_id);
  return new_id;
end;
$$;

create function pg_temp.status(p_name text) returns text language sql as $$
  select coalesce(
    (select status from public.withdrawals where id = pg_temp.id(p_name) and p_name like 'w%'),
    (select status from public.withdrawal_addresses where id = pg_temp.id(p_name) and p_name like 'addr%'))
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'), (pg_temp.u('d1'), 'd@example.test'),
  (pg_temp.u('e1'), 'e@example.test'), (pg_temp.u('f1'), 'f@example.test'),
  (pg_temp.u('a2'), 'g@example.test'), (pg_temp.u('b2'), 'h@example.test'),
  (pg_temp.u('c2'), 'i@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '1000');
select pg_temp.fund(pg_temp.u('c1'), '1000');
select pg_temp.fund(pg_temp.u('d1'), '1000');
select pg_temp.fund(pg_temp.u('e1'), '20000');
select pg_temp.fund(pg_temp.u('f1'), '1000');
select pg_temp.fund(pg_temp.u('a2'), '1000');
select pg_temp.fund(pg_temp.u('c2'), '1000');

-- A deposit address of the platform, and an address the admin blocked.
insert into public.deposit_addresses (provider, currency, derivation_index, address)
values ('self', 'usdt_bep20', 0, pg_temp.addr('d0'));
insert into public.blocked_withdrawal_addresses (address, reason) values (pg_temp.addr('bb'), 'Reported scam wallet');

-- Values approved by the owner ---------------------------------------------------------

select results_eq(
  $$ select private.setting_numeric('withdrawals.daily_amount_limit'),
       private.setting_numeric('withdrawals.daily_count_limit'),
       private.setting_numeric('security.withdrawal_request_attempts'),
       private.setting_numeric('withdrawals.email_code_attempts') $$,
  $$ values (10000::numeric, 3::numeric, 5::numeric, 5::numeric) $$,
  'the limits approved by the owner are stored'
);
select results_eq(
  $$ select private.setting_duration('withdrawals.address_change_freeze'),
       private.setting_duration('security.withdrawal_request_window'),
       private.setting_duration('withdrawals.email_code_ttl') $$,
  $$ values (interval '48 hours', interval '1 hour', interval '15 minutes') $$,
  'and the durations'
);
select is(private.kyc_approved(pg_temp.u('a1')), false, 'nobody has an approved identity yet, so nobody can withdraw');

-- The withdrawal address ------------------------------------------------------------------

select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('ab', 20), gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'an address needs two-factor sign-in'
);
select pg_temp.sign_in(pg_temp.u('a1'), 'aal2', 400);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('ab', 20), gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'a code passed more than five minutes ago is not enough'
);
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', 10);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('ab', 20), gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'a session that is not at the second level is not enough'
);
select set_config('request.jwt.claims', '', true);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('ab', 20), gen_random_uuid()) $$,
  '42501', 'Sign in first', 'a visitor cannot ask for anything'
);

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  $$ select public.request_withdrawal_address('0xabc', gen_random_uuid()) $$,
  '22023', 'An address is 0x followed by 40 hexadecimal characters', 'a malformed address is refused'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('00', 20), gen_random_uuid()) $$,
  '22023', 'This address burns what is sent to it', 'the zero address is refused'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x55d398326f99059fF775485246999027B3197955', gen_random_uuid()) $$,
  '22023', 'This is the USDT contract, not a wallet', 'the USDT contract is refused, in any spelling'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('d0', 20), gen_random_uuid()) $$,
  '22023', 'This is a deposit address of the platform', 'a deposit address of the platform is refused'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('BB', 20), gen_random_uuid()) $$,
  '22023', 'Withdrawals to this address are not allowed', 'a blocked address is refused, in any spelling'
);

insert into r values ('addr1', public.request_withdrawal_address(
  '  0x' || repeat('AB', 20) || ' ', '10000000-0000-4000-8000-000000000301'));
select results_eq(
  $$ select address, status, is_change from public.withdrawal_addresses where id = pg_temp.id('addr1') $$,
  $$ values (pg_temp.addr('ab'), 'awaiting_email', false) $$,
  'a first address is stored lowercase and waits for its email code'
);
select matches(pg_temp.code('withdrawal_address', pg_temp.id('addr1')), '^[0-9]{6}$',
  'the email code goes to the outbox as six digits');
select is(
  (select c.code_hash = private.email_code_hash(c.purpose, c.target_id, pg_temp.code(c.purpose, c.target_id))
   from public.email_challenges c where c.purpose = 'withdrawal_address' and c.target_id = pg_temp.id('addr1')),
  true, 'only a hash of the code is kept with the request'
);
select is(
  public.request_withdrawal_address(pg_temp.addr('ab'), '10000000-0000-4000-8000-000000000301'),
  pg_temp.id('addr1'), 'the same request id returns the same request'
);
select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('cc', 20), '10000000-0000-4000-8000-000000000301') $$,
  '22023', 'This request id was already used', 'another user cannot reuse a request id'
);
select throws_ok(
  format('select public.confirm_email_code(%L, %s, %L)', 'withdrawal_address', pg_temp.id('addr1'),
    pg_temp.code('withdrawal_address', pg_temp.id('addr1'))),
  'P0002', 'Unknown request', 'nobody else can confirm the request'
);

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('cd', 20), gen_random_uuid()) $$,
  'PT409', 'An address change is already waiting. Cancel it first.', 'one address request at a time'
);
select is(
  public.confirm_email_code('withdrawal_address', pg_temp.id('addr1'), pg_temp.wrong('withdrawal_address', pg_temp.id('addr1'))),
  'wrong', 'a wrong code is counted'
);
select is(
  public.confirm_email_code('withdrawal_address', pg_temp.id('addr1'), 'abcdef'),
  'wrong', 'and so is something that is not a code'
);
-- The email code needs only the session: the link may be opened on another device.
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(
  public.confirm_email_code('withdrawal_address', pg_temp.id('addr1'), pg_temp.code('withdrawal_address', pg_temp.id('addr1'))),
  'confirmed', 'the right code confirms the request'
);
select is(pg_temp.status('addr1'), 'pending_review', 'which then waits for the admin');
select is(
  public.confirm_email_code('withdrawal_address', pg_temp.id('addr1'), '000000'),
  'confirmed', 'a confirmed request stays confirmed'
);

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  format('select public.review_withdrawal_address(%s, true, null, gen_random_uuid())', pg_temp.id('addr1')),
  '42501', 'Permission required: withdrawals.manage', 'a subscriber cannot approve an address'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  format('select public.review_withdrawal_address(%s, true, null, gen_random_uuid())', pg_temp.id('addr1')),
  '42501', 'A fresh two-factor code is required', 'approving needs a fresh two-factor code'
);
select pg_temp.owner();
select throws_ok(
  format('select public.review_withdrawal_address(%s, false, %L, gen_random_uuid())', pg_temp.id('addr1'), ' '),
  '22023', 'A reason is required', 'rejecting needs a reason'
);
select lives_ok(
  format('select public.review_withdrawal_address(%s, true, null, %L)', pg_temp.id('addr1'),
    '10000000-0000-4000-8000-000000000302'),
  'the owner approves the address'
);
select results_eq(
  $$ select status, frozen_until, reviewed_by from public.withdrawal_addresses where id = pg_temp.id('addr1') $$,
  $$ values ('approved', null::timestamptz, '00000000-0000-4000-8000-0000000000f0'::uuid) $$,
  'a first address is approved without a freeze'
);
select is(
  (select count(*)::integer from public.notification_outbox
   where user_id = pg_temp.u('a1') and event = 'withdrawal.address_approved'),
  1, 'the user is told'
);
select is(
  (select count(*)::integer from public.audit_log
   where action = 'withdrawal_address.approve' and target_id = pg_temp.id('addr1')::text),
  1, 'the approval is in the audit log'
);
select lives_ok(
  format('select public.review_withdrawal_address(%s, true, null, %L)', pg_temp.id('addr1'),
    '10000000-0000-4000-8000-000000000302'),
  'the same decision again changes nothing'
);
select throws_ok(
  format('select public.review_withdrawal_address(%s, false, %L, gen_random_uuid())', pg_temp.id('addr1'), 'Changed my mind'),
  'PT409', 'Only a request waiting for review can be decided; this one is approved', 'a decided request stays decided'
);

-- A rejected request, a cancelled one, an expired one.
select pg_temp.address('addr-b2', pg_temp.u('b1'), pg_temp.addr('b2'));
select public.confirm_email_code('withdrawal_address', pg_temp.id('addr-b2'), pg_temp.code('withdrawal_address', pg_temp.id('addr-b2')));
select pg_temp.owner();
select public.review_withdrawal_address(pg_temp.id('addr-b2'), false, 'The address belongs to an exchange without BEP20', gen_random_uuid());
select results_eq(
  $$ select a.status, a.review_reason, (select count(*)::integer from public.notification_outbox o
       where o.user_id = a.user_id and o.event = 'withdrawal.address_rejected')
     from public.withdrawal_addresses a where a.id = pg_temp.id('addr-b2') $$,
  $$ values ('rejected', 'The address belongs to an exchange without BEP20', 1) $$,
  'a rejected address keeps its reason and the user is told'
);
select pg_temp.address('addr-b3', pg_temp.u('b1'), pg_temp.addr('b3'));
select lives_ok(
  format('select public.cancel_withdrawal_address_request(%s)', pg_temp.id('addr-b3')),
  'the user cancels a waiting address request'
);
select lives_ok(
  format('select public.cancel_withdrawal_address_request(%s)', pg_temp.id('addr-b3')),
  'cancelling twice changes nothing'
);
select is(pg_temp.status('addr-b3'), 'cancelled', 'the request is cancelled');
select pg_temp.address('addr-b4', pg_temp.u('b1'), pg_temp.addr('b4'));
select pg_temp.expire('withdrawal_address', pg_temp.id('addr-b4'));
select private.expire_email_requests();
select is(pg_temp.status('addr-b4'), 'cancelled', 'an address request whose code ran out is cancelled');
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  format('select public.cancel_withdrawal_address_request(%s)', pg_temp.id('addr-b4')),
  'P0002', 'Unknown address request', 'nobody cancels another user''s request'
);
select throws_ok(
  format('select public.cancel_withdrawal_address_request(%s)', pg_temp.id('addr1')),
  'PT409', 'This address request is already approved', 'an approved address is not cancelled, it is replaced'
);

-- Withdrawing -----------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  $$ select public.request_withdrawal('100', gen_random_uuid()) $$,
  'PT409', 'Verify your identity before your first withdrawal', 'no withdrawal before the identity is approved'
);
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');

select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select throws_ok(
  $$ select public.request_withdrawal('100', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'a withdrawal needs two-factor sign-in'
);
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  $$ select public.request_withdrawal('4.999999', gen_random_uuid()) $$,
  '22023', 'The smallest withdrawal is 5 USDT', 'below the minimum is refused'
);
select throws_ok(
  $$ select public.request_withdrawal('1000.000001', gen_random_uuid()) $$,
  'PT409', 'The amount is more than your available balance', 'more than the available balance is refused'
);
select throws_ok(
  $$ select public.request_withdrawal('10.1234567', gen_random_uuid()) $$,
  '22023', 'The amount must be a decimal string with at most 6 decimals', 'at most six decimals'
);
select results_eq(
  $$ select * from public.preview_withdrawal('10.000013') $$,
  $$ values ('10.000013', '4', '0.400000', '9.600013') $$,
  'the preview shows the fee, cut toward zero at six decimals, and what arrives'
);

insert into r values ('w1', public.request_withdrawal('100', '10000000-0000-4000-8000-000000000311'));
select results_eq(
  $$ select amount, fee_percent, fee, net, status, address from public.withdrawals where id = pg_temp.id('w1') $$,
  $$ values (100::numeric(20, 6), 4::numeric, 4::numeric(20, 6), 96::numeric(20, 6), 'awaiting_email', pg_temp.addr('ab')) $$,
  'a withdrawal fixes its fee when it is made and waits for its email code'
);
select results_eq(
  $$ select pg_temp.bal('available', pg_temp.u('a1')), pg_temp.bal('pending_withdrawal', pg_temp.u('a1')) $$,
  $$ values (900::numeric(20, 6), 100::numeric(20, 6)) $$,
  'the whole amount is held at once'
);
select is(
  public.request_withdrawal('100', '10000000-0000-4000-8000-000000000311'),
  pg_temp.id('w1'), 'the same request id returns the same withdrawal'
);
select is(pg_temp.bal('available', pg_temp.u('a1')), 900::numeric(20, 6), 'and holds nothing more');
select is(
  public.confirm_email_code('withdrawal', pg_temp.id('w1'), pg_temp.wrong('withdrawal', pg_temp.id('w1'))),
  'wrong', 'a wrong code leaves the withdrawal waiting'
);
select is(
  public.confirm_email_code('withdrawal', pg_temp.id('w1'), pg_temp.code('withdrawal', pg_temp.id('w1'))),
  'confirmed', 'the right code confirms it'
);
select results_eq(
  $$ select w.status, (select count(*)::integer from public.notification_outbox o
       where o.event = 'withdrawal.requested' and o.dedupe_key = 'withdrawal-requested:' || w.id
         and o.payload ->> 'net' = '96.000000')
     from public.withdrawals w where w.id = pg_temp.id('w1') $$,
  $$ values ('pending', 1) $$,
  'it waits for the admin, and the user is told what will arrive'
);

select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok(
  format('select public.cancel_withdrawal(%s)', pg_temp.id('w1')),
  'P0002', 'Unknown withdrawal', 'nobody cancels another user''s withdrawal'
);
select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select lives_ok(format('select public.cancel_withdrawal(%s)', pg_temp.id('w1')), 'the user cancels before the admin approves');
select results_eq(
  $$ select w.status, w.end_reason, pg_temp.bal('available', w.user_id), pg_temp.bal('pending_withdrawal', w.user_id)
     from public.withdrawals w where w.id = pg_temp.id('w1') $$,
  $$ values ('cancelled', 'Cancelled by the user', 1000::numeric(20, 6), 0::numeric(20, 6)) $$,
  'the whole amount comes back'
);
select lives_ok(format('select public.cancel_withdrawal(%s)', pg_temp.id('w1')), 'cancelling twice changes nothing');
select is(
  (select count(*)::integer from public.ledger_transactions where idempotency_key = 'withdrawal-release:' || pg_temp.id('w1')),
  1, 'and gives back only once'
);

-- Too many wrong codes end the request.
select pg_temp.withdraw('w2', pg_temp.u('a1'), '50');
select public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.wrong('withdrawal', pg_temp.id('w2')));
select public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.wrong('withdrawal', pg_temp.id('w2')));
select public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.wrong('withdrawal', pg_temp.id('w2')));
select public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.wrong('withdrawal', pg_temp.id('w2')));
select is(
  public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.wrong('withdrawal', pg_temp.id('w2'))),
  'locked', 'the fifth wrong code ends the request'
);
select results_eq(
  $$ select w.status, w.end_reason, pg_temp.bal('available', w.user_id)
     from public.withdrawals w where w.id = pg_temp.id('w2') $$,
  $$ values ('cancelled', 'Too many wrong email codes', 1000::numeric(20, 6)) $$,
  'and gives the amount back'
);
select is(
  public.confirm_email_code('withdrawal', pg_temp.id('w2'), pg_temp.code('withdrawal', pg_temp.id('w2'))),
  'expired', 'after that even the right code is refused'
);

-- A code that ran out: when the user tries it, or when the minute job runs.
select pg_temp.withdraw('w3', pg_temp.u('a1'), '20');
select pg_temp.expire('withdrawal', pg_temp.id('w3'));
select is(
  public.confirm_email_code('withdrawal', pg_temp.id('w3'), pg_temp.code('withdrawal', pg_temp.id('w3'))),
  'expired', 'a code that ran out is refused'
);
select results_eq(
  $$ select status, end_reason from public.withdrawals where id = pg_temp.id('w3') $$,
  $$ values ('cancelled', 'The email code expired') $$,
  'and its request ends'
);
select pg_temp.withdraw('w4', pg_temp.u('a1'), '30');
select pg_temp.expire('withdrawal', pg_temp.id('w4'));
select is(private.expire_email_requests(), 1, 'the minute job ends a request whose code ran out');
select results_eq(
  $$ select pg_temp.status('w4'), pg_temp.bal('available', pg_temp.u('a1')), pg_temp.bal('pending_withdrawal', pg_temp.u('a1')) $$,
  $$ values ('cancelled', 1000::numeric(20, 6), 0::numeric(20, 6)) $$,
  'and gives the amount back'
);

-- Five requests an hour, withdrawals and addresses together (a1 made five).
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  'PT429', 'Too many requests. Try again later.', 'a sixth request within the hour is refused'
);

-- What never changes.
select throws_ok(
  format('delete from public.withdrawals where id = %s', pg_temp.id('w1')),
  '23001', 'Withdrawal records are never deleted', 'a withdrawal is never deleted'
);
select throws_ok(
  format('update public.withdrawals set amount = 1 where id = %s', pg_temp.id('w1')),
  '23001', 'The terms of a withdrawal never change', 'its amount never changes'
);
select throws_ok(
  format('update public.withdrawals set status = %L where id = %s', 'pending', pg_temp.id('w1')),
  '23001', 'A withdrawal cannot go from cancelled to pending', 'a cancelled withdrawal stays cancelled'
);
select throws_ok(
  format('update public.withdrawal_addresses set address = %L where id = %s', pg_temp.addr('ee'), pg_temp.id('addr1')),
  '23001', 'A withdrawal address never changes; request a new one', 'an address never changes'
);
select throws_ok(
  format('update public.email_challenges set code_hash = %L where purpose = %L and target_id = %s',
    '\x00', 'withdrawal', pg_temp.id('w3')),
  '23001', 'An email code only counts tries until it is confirmed', 'an email code that waits never changes'
);

-- Changing the address freezes withdrawals for 48 hours.
select pg_temp.ready(pg_temp.u('c1'), 'c1');
select pg_temp.address('addr-c2', pg_temp.u('c1'), pg_temp.addr('c2'));
select public.confirm_email_code('withdrawal_address', pg_temp.id('addr-c2'), pg_temp.code('withdrawal_address', pg_temp.id('addr-c2')));
select pg_temp.fresh(pg_temp.u('c1'));
select results_eq(
  $$ select status, is_change from public.withdrawal_addresses where user_id = pg_temp.u('c1') order by id $$,
  $$ values ('approved', false), ('pending_review', true) $$,
  'the current address works while a change waits'
);
select pg_temp.owner();
select public.review_withdrawal_address(pg_temp.id('addr-c2'), true, null, gen_random_uuid());
select results_eq(
  $$ select status, frozen_until = now() + interval '48 hours' from public.withdrawal_addresses
     where user_id = pg_temp.u('c1') order by id $$,
  $$ values ('replaced', null::boolean), ('approved', true) $$,
  'an approved change replaces the old address and freezes withdrawals for 48 hours'
);
select pg_temp.fresh(pg_temp.u('c1'));
select throws_like(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  'Withdrawals are frozen until % after the address change', 'no withdrawal during the freeze'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('c2', 20), gen_random_uuid()) $$,
  'PT409', 'This is already your withdrawal address', 'the current address is not requested again'
);
select is(
  (select frozen_until from public.get_my_withdrawal_limits()), now() + interval '48 hours',
  'the user sees until when'
);

-- Three withdrawals a day; cancelled ones do not count.
select pg_temp.ready(pg_temp.u('d1'), 'd1');
select pg_temp.withdraw('wd1', pg_temp.u('d1'), '5');
select pg_temp.withdraw('wd2', pg_temp.u('d1'), '5');
select pg_temp.withdraw('wd3', pg_temp.u('d1'), '5');
select throws_ok(
  $$ select public.request_withdrawal('5', gen_random_uuid()) $$,
  'PT409', 'No withdrawals left today', 'a fourth withdrawal in a day is refused'
);
select public.cancel_withdrawal(pg_temp.id('wd3'));
select lives_ok(
  $$ select public.request_withdrawal('5', gen_random_uuid()) $$,
  'a cancelled withdrawal does not count'
);
select results_eq(
  $$ select open, kyc_approved, available, min_amount, fee_percent, daily_amount_limit, daily_amount_used,
       daily_count_limit, daily_count_used, frozen_until from public.get_my_withdrawal_limits() $$,
  $$ values (true, true, '985.000000', '5', '4', '10000.000000', '15.000000', 3, 3, null::timestamptz) $$,
  'the user sees what is left today'
);

-- 10,000 USDT a day, counted on the amount requested.
select pg_temp.ready(pg_temp.u('e1'), 'e1');
select pg_temp.withdraw('we1', pg_temp.u('e1'), '9000');
select throws_ok(
  $$ select public.request_withdrawal('1000.000001', gen_random_uuid()) $$,
  'PT409', 'The most you can still withdraw today is 1000.000000', 'past the daily amount is refused'
);
select lives_ok($$ select public.request_withdrawal('1000', gen_random_uuid()) $$, 'up to the daily amount is allowed');

-- What the admin set for one user.
select pg_temp.ready(pg_temp.u('f1'), 'f1');
insert into public.withdrawal_user_controls (user_id, daily_amount_limit, reason)
values (pg_temp.u('f1'), 50, 'New account, lower limit for now');
select pg_temp.fresh(pg_temp.u('f1'));
select throws_ok(
  $$ select public.request_withdrawal('50.000001', gen_random_uuid()) $$,
  'PT409', 'The most you can still withdraw today is 50.000000', 'a user''s own limit comes first'
);
select is(
  (select daily_amount_limit from public.get_my_withdrawal_limits()), '50.000000', 'and is the one the user sees'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'withdrawal_user_controls.insert'),
  1, 'every control the admin sets is in the audit log'
);
update public.withdrawal_user_controls set paused = true, address_locked = true where user_id = pg_temp.u('f1');
select throws_ok(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  'PT503', 'Withdrawals from your account are paused. Contact support.', 'a paused user cannot withdraw'
);
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('f2', 20), gen_random_uuid()) $$,
  'PT409', 'Your withdrawal address is locked. Contact support to change it.', 'a locked address cannot be changed'
);

-- An address blocked after it was approved; a user without an address.
select pg_temp.ready(pg_temp.u('a2'), 'a2');
insert into public.blocked_withdrawal_addresses (address, reason) values (pg_temp.addr('a2'), 'Linked to a reported scam');
select pg_temp.fresh(pg_temp.u('a2'));
select throws_ok(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  '22023', 'Withdrawals to this address are not allowed', 'nothing goes to an address blocked later'
);
insert into public.kyc_status (user_id, status) values (pg_temp.u('b2'), 'approved');
select pg_temp.fresh(pg_temp.u('b2'));
select throws_ok(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  'PT409', 'Set a withdrawal address first', 'no withdrawal without an approved address'
);
insert into public.kyc_status (user_id, status) values (pg_temp.u('c2'), 'in_review');
select is(private.kyc_approved(pg_temp.u('c2')), false, 'an identity in review is not approved');

-- Reading.
select pg_temp.fresh(pg_temp.u('a1'));
select results_eq(
  $$ select array_agg(status order by id) from public.get_my_withdrawals() $$,
  $$ values (array['cancelled', 'cancelled', 'cancelled', 'cancelled']) $$,
  'the user sees their own withdrawals'
);
select is((select count(*)::integer from public.get_my_withdrawals() where address <> pg_temp.addr('ab')), 0,
  'and only their own');
select results_eq(
  $$ select address, status from public.get_my_withdrawal_addresses() $$,
  $$ values (pg_temp.addr('ab'), 'approved') $$,
  'and their address'
);
select pg_temp.fresh(pg_temp.u('b1'));
select results_eq(
  $$ select status from public.get_my_withdrawal_addresses() $$,
  $$ values ('cancelled') $$,
  'a user without an address sees how their last request ended'
);
select is((select count(*)::integer from public.get_my_withdrawals()), 0, 'nobody sees another user''s withdrawals');

-- The tables are closed to the API: only the functions above read or change them.
set local role authenticated;
select throws_ok($$ select * from public.withdrawals $$, '42501', 'permission denied for table withdrawals',
  'withdrawals are not readable directly');
select throws_ok($$ select * from public.email_challenges $$, '42501', 'permission denied for table email_challenges',
  'nor are email codes');
select throws_ok($$ select * from public.kyc_status $$, '42501', 'permission denied for table kyc_status',
  'nor identity status');
reset role;

-- Through the API role, as the app calls it: every transaction passes the check at commit.
update public.kyc_status set status = 'approved' where user_id = pg_temp.u('c2');
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values (pg_temp.u('c2'), pg_temp.addr('c3'), 'approved', false, gen_random_uuid(), now() - interval '2 hours',
  now() - interval '2 hours', now() - interval '2 hours');
select pg_temp.fresh(pg_temp.u('c2'));
set local role authenticated;
select ok(public.request_withdrawal('100', gen_random_uuid()) > 0, 'a withdrawal through the API role');
select lives_ok($$ set constraints all immediate $$, 'passes the balance check at commit');
reset role;
set constraints all deferred;

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is balanced and every balance matches its entries');

-- A lower fee applies to new requests only; then the global pause. Last: a setting
-- changes once per moment.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('withdrawals.fee', '"3"', now(), 'Test', gen_random_uuid());
select pg_temp.fresh(pg_temp.u('c2'));
insert into r values ('wc2', public.request_withdrawal('100', gen_random_uuid()));
select results_eq(
  $$ select fee_percent, fee from public.withdrawals where user_id = pg_temp.u('c2') order by id $$,
  $$ values (4::numeric, 4::numeric(20, 6)), (3::numeric, 3::numeric(20, 6)) $$,
  'each withdrawal keeps the fee of its own moment'
);
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('withdrawals.paused', 'true', now(), 'Test', gen_random_uuid());
select throws_ok(
  $$ select public.request_withdrawal('10', gen_random_uuid()) $$,
  'PT503', 'Withdrawals are paused for now', 'the global pause stops new withdrawals'
);
select is(
  (select paused from public.get_my_withdrawal_limits()), true, 'and the user sees it'
);
select lives_ok(
  format('select public.cancel_withdrawal(%s)', pg_temp.id('wc2')),
  'cancelling still works while withdrawals are paused'
);

select * from finish();
rollback;
