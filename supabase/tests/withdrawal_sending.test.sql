begin;

create extension if not exists pgtap with schema extensions;

select plan(108);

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
  select ('00000000-0000-4000-8000-0000000004' || name)::uuid
$$;

create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

create function pg_temp.addr(p_byte text) returns text language sql immutable as
  $$ select '0x' || repeat(p_byte, 20) $$;

-- A transaction hash made of one byte repeated.
create function pg_temp.tx(p_byte text) returns text language sql immutable as
  $$ select '0x' || repeat(p_byte, 32) $$;

create function pg_temp.bal(p_code text, p_owner uuid default null) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.ready(p_user uuid, p_byte text) returns void language sql as $$
  insert into public.kyc_status (user_id, status) values (p_user, 'approved');
  insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
    email_confirmed_at, reviewed_at)
  values (p_user, pg_temp.addr(p_byte), 'approved', false, gen_random_uuid(), now() - interval '2 hours',
    now() - interval '2 hours', now() - interval '2 hours');
$$;

create temporary table r (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from r where name = p_name $$;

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

create function pg_temp.status(p_name text) returns text language sql as
  $$ select status from public.withdrawals where id = pg_temp.id(p_name) $$;

-- The owner's decision on withdrawals named in the test, with a new request id.
create function pg_temp.review(p_names text[], p_approve boolean, p_reason text default null)
returns integer language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.review_withdrawals(
    (select array_agg(pg_temp.id(n) order by n) from unnest(p_names) n), p_approve, p_reason, gen_random_uuid());
end;
$$;

create function pg_temp.txids(p_pairs jsonb) returns integer language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.record_withdrawal_txids(p_pairs, gen_random_uuid());
end;
$$;

create function pg_temp.pair(p_name text, p_tx text) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('withdrawal_id', pg_temp.id(p_name), 'tx_hash', p_tx)) $$;

-- What the chain watcher reports, as service_role would call it.
create function pg_temp.check(p_name text, p_outcome text, p_from text default null, p_amount text default null,
  p_to text default null)
returns text language sql as $$
  select public.record_withdrawal_check(pg_temp.id(p_name), w.tx_hash, p_outcome, '1000',
    p_from, coalesce(p_to, w.address), coalesce(p_amount, w.net::text), null)
  from public.withdrawals w where w.id = pg_temp.id(p_name)
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'), (pg_temp.u('d1'), 'd@example.test'),
  (pg_temp.u('e1'), 'e@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '1000');
select pg_temp.fund(pg_temp.u('c1'), '1000');
select pg_temp.fund(pg_temp.u('d1'), '1000');
select pg_temp.ready(pg_temp.u('a1'), 'a1');
select pg_temp.ready(pg_temp.u('b1'), 'b1');
select pg_temp.ready(pg_temp.u('c1'), 'c1');
select pg_temp.ready(pg_temp.u('d1'), 'd1');

select is(private.setting_duration('withdrawals.not_seen_after'), interval '24 hours',
  'a TxID not seen in 24 hours is flagged, as the owner approved');

select pg_temp.pending('wa', pg_temp.u('a1'), '100');
select pg_temp.pending('wb', pg_temp.u('b1'), '50');
select pg_temp.pending('wc', pg_temp.u('c1'), '20');
select pg_temp.pending('wd', pg_temp.u('d1'), '30');
select is(pg_temp.status('wa'), 'pending', 'a confirmed request waits for the admin');

-- Approving and rejecting -----------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wa')),
  '42501', 'Permission required: withdrawals.manage', 'a user cannot approve withdrawals'
);
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wa')),
  '42501', 'A fresh two-factor code is required', 'approving needs a fresh two-factor code'
);
select throws_ok(
  format('select public.review_withdrawals(array[%s], false, null, gen_random_uuid())', pg_temp.id('wa')),
  '42501', 'A fresh two-factor code is required', 'and so does rejecting'
);
select pg_temp.owner();
select throws_ok(
  format('select public.review_withdrawals(array[%s], false, %L, gen_random_uuid())', pg_temp.id('wa'), ' x '),
  '22023', 'A reason is required', 'a rejection needs a reason'
);
select throws_ok(
  $$ select public.review_withdrawals('{}', true, null, gen_random_uuid()) $$,
  '22023', 'Choose at least one withdrawal', 'an empty choice is refused'
);
select throws_ok(
  format('select public.review_withdrawals(array[%s, %s], true, null, gen_random_uuid())', pg_temp.id('wa'), pg_temp.id('wa')),
  '22023', 'Each withdrawal once', 'the same withdrawal twice is refused'
);
select throws_ok(
  $$ select public.review_withdrawals(array[987654], true, null, gen_random_uuid()) $$,
  'P0002', 'Unknown withdrawal', 'an unknown withdrawal is refused'
);

-- What was true at the request must still be true at the approval.
insert into public.withdrawal_user_controls (user_id, paused, reason) values (pg_temp.u('d1'), true, 'Under review');
select throws_like(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wd')),
  '%are paused', 'a paused user''s withdrawal is not approved'
);
delete from public.withdrawal_user_controls where user_id = pg_temp.u('d1');
update public.kyc_status set status = 'rejected' where user_id = pg_temp.u('d1');
select throws_like(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wd')),
  '%has no approved identity', 'nor one whose identity is no longer approved'
);
update public.kyc_status set status = 'approved' where user_id = pg_temp.u('d1');
insert into public.blocked_withdrawal_addresses (address, reason) values (pg_temp.addr('d1'), 'Reported');
select throws_ok(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wd')),
  '22023', 'Withdrawals to this address are not allowed', 'nor one to an address blocked since'
);
delete from public.blocked_withdrawal_addresses where address = pg_temp.addr('d1');

select is(public.review_withdrawals(array[pg_temp.id('wa'), pg_temp.id('wb')], true, null,
  '20000000-0000-4000-8000-000000000401'), 2, 'two withdrawals are approved with one code');
select results_eq(
  format('select status, approved_by from public.withdrawals where id in (%s, %s) order by id', pg_temp.id('wa'), pg_temp.id('wb')),
  $$ values ('approved'::text, '00000000-0000-4000-8000-0000000000f0'::uuid),
            ('approved'::text, '00000000-0000-4000-8000-0000000000f0'::uuid) $$,
  'both are approved, by the owner'
);
select is(public.review_withdrawals(array[pg_temp.id('wa'), pg_temp.id('wb')], true, null,
  '20000000-0000-4000-8000-000000000401'), 0, 'the same request id decides nothing twice');
select throws_like(
  format('select public.review_withdrawals(array[%s], true, null, gen_random_uuid())', pg_temp.id('wa')),
  '%not waiting for approval', 'an approved withdrawal is not approved again'
);
select is(
  (select count(*)::integer from public.notification_outbox
   where event = 'withdrawal.approved' and payload ->> 'withdrawal_id' = pg_temp.id('wa')::text),
  1, 'the user is told'
);
select is(
  (select count(*)::integer from public.audit_log where action = 'withdrawal.approve'
   and target_id in (pg_temp.id('wa')::text, pg_temp.id('wb')::text)),
  2, 'each approval is in the audit log'
);

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  format('select public.cancel_withdrawal(%s)', pg_temp.id('wa')),
  'PT409', 'This withdrawal can no longer be cancelled; it is approved', 'the user cannot cancel after the approval'
);

-- Rejecting gives everything back.
select is(pg_temp.review(array['wd'], false, 'The address is under investigation'), 1, 'a withdrawal is rejected');
select results_eq(
  format('select status, end_reason from public.withdrawals where id = %s', pg_temp.id('wd')),
  $$ values ('rejected'::text, 'The address is under investigation'::text) $$,
  'with the reason the user sees'
);
select results_eq(
  $$ select pg_temp.bal('available', pg_temp.u('d1')), pg_temp.bal('pending_withdrawal', pg_temp.u('d1')) $$,
  $$ values (1000::numeric(20, 6), 0::numeric(20, 6)) $$,
  'the whole amount, fee included, is available again'
);
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where event = 'withdrawal.rejected' and payload ->> 'withdrawal_id' = pg_temp.id('wd')::text),
  'The address is under investigation', 'the user is told why'
);

-- Batches --------------------------------------------------------------------------------

select pg_temp.owner();
select throws_like(
  format('select public.create_withdrawal_batch(array[%s], gen_random_uuid())', pg_temp.id('wc')),
  '%not approved', 'a withdrawal goes in a batch only once approved'
);
select pg_temp.review(array['wc'], true);
insert into r values ('batch1', public.create_withdrawal_batch(
  array[pg_temp.id('wb'), pg_temp.id('wa')], '20000000-0000-4000-8000-000000000402'));
select is(
  public.create_withdrawal_batch(array[pg_temp.id('wb'), pg_temp.id('wa')], '20000000-0000-4000-8000-000000000402'),
  pg_temp.id('batch1'), 'the same request id returns the same batch'
);
select results_eq(
  format('select status, batch_id from public.withdrawals where id in (%s, %s) order by id', pg_temp.id('wa'), pg_temp.id('wb')),
  format('values (%L::text, %s::bigint), (%L, %s)', 'in_batch', pg_temp.id('batch1'), 'in_batch', pg_temp.id('batch1')),
  'both withdrawals are in the batch'
);
select is(
  public.admin_withdrawal_batch_csv(pg_temp.id('batch1')),
  'batch,withdrawal,to,amount_usdt' || E'\n'
    || pg_temp.id('batch1') || ',' || pg_temp.id('wa') || ',' || pg_temp.addr('a1') || ',96.000000' || E'\n'
    || pg_temp.id('batch1') || ',' || pg_temp.id('wb') || ',' || pg_temp.addr('b1') || ',48.000000' || E'\n',
  'the file lists each withdrawal in id order with its net amount'
);
select results_eq(
  format('select items, total, fingerprint = encode(sha256(convert_to(csv, %L)), %L) from public.withdrawal_batches where id = %s',
    'UTF8', 'hex', pg_temp.id('batch1')),
  $$ values (2, 144::numeric(20, 6), true) $$,
  'the batch keeps its count, its total and the fingerprint of its file'
);
select results_eq(
  'select id, items, total, waiting, broadcast, sent from public.admin_list_withdrawal_batches()',
  format('values (%s::bigint, 2, %L::text, 2, 0, 0)', pg_temp.id('batch1'), '144.000000'),
  'the batch list shows where its withdrawals are'
);
select throws_like(
  format('select public.review_withdrawals(array[%s], false, %L, gen_random_uuid())', pg_temp.id('wa'), 'Changed my mind'),
  '%can no longer be rejected', 'a withdrawal in a batch can no longer be rejected'
);
select throws_ok(
  format('update public.withdrawal_batches set total = 1 where id = %s', pg_temp.id('batch1')),
  '23001', 'withdrawal_batches is never changed', 'a batch never changes'
);
select throws_ok(
  'delete from public.withdrawal_actions',
  '23001', 'Withdrawal records are never deleted', 'nor does the history of a withdrawal'
);
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(
  format('select public.admin_withdrawal_batch_csv(%s)', pg_temp.id('batch1')),
  '42501', 'Permission required: withdrawals.manage', 'a user cannot read a batch'
);

-- A batch cancelled: what has no TxID comes back.
select pg_temp.owner();
select throws_ok(
  format('select public.cancel_withdrawal_batch(%s, %L, gen_random_uuid())', pg_temp.id('batch1'), ''),
  '22023', 'A reason is required', 'cancelling a batch needs a reason'
);
select pg_temp.txids(pg_temp.pair('wa', pg_temp.tx('aa')));
select is(
  public.cancel_withdrawal_batch(pg_temp.id('batch1'), 'The file was lost', gen_random_uuid()),
  1, 'only the withdrawal without a TxID comes back'
);
select results_eq(
  format('select id, status, batch_id from public.withdrawals where id in (%s, %s) order by id', pg_temp.id('wa'), pg_temp.id('wb')),
  format('values (%s::bigint, %L::text, %s::bigint), (%s, %L, null)',
    pg_temp.id('wa'), 'broadcast', pg_temp.id('batch1'), pg_temp.id('wb'), 'approved'),
  'it is approved again, out of the batch; the other keeps its TxID'
);

-- TxIDs ----------------------------------------------------------------------------------

select results_eq(
  format('select tx_hash, broadcast_at is not null from public.withdrawals where id = %s', pg_temp.id('wa')),
  format('values (%L, true)', pg_temp.tx('aa')),
  'a recorded TxID marks the withdrawal broadcast'
);
select throws_ok(
  format('select pg_temp.txids(%L)', pg_temp.pair('wb', '0x1234')),
  '22023', 'A TxID is 0x followed by 64 hexadecimal characters', 'a malformed TxID is refused'
);
select throws_like(
  format('select pg_temp.txids(%L)', pg_temp.pair('wb', upper(pg_temp.tx('aa')))),
  '%already pays another withdrawal', 'one transfer cannot pay two withdrawals, in any spelling'
);
select throws_ok(
  format('select pg_temp.txids(%L)', pg_temp.pair('wb', pg_temp.tx('b1')) || pg_temp.pair('wc', pg_temp.tx('b1'))),
  '22023', 'The same TxID is listed twice', 'nor can one file give the same TxID twice'
);
select is(pg_temp.txids(pg_temp.pair('wa', pg_temp.tx('aa'))), 0, 'recording the same TxID again changes nothing');
select throws_like(
  format('select pg_temp.txids(%L)', pg_temp.pair('wa', pg_temp.tx('ab'))),
  '%cannot take a TxID now', 'a broadcast withdrawal without a problem keeps its TxID'
);
-- Sent by hand from the vault, without a batch.
select is(pg_temp.txids(pg_temp.pair('wb', pg_temp.tx('bb'))), 1, 'an approved withdrawal takes a TxID without a batch');
select is(
  (select count(*)::integer from public.audit_log where action = 'withdrawal.txid' and target_id = pg_temp.id('wb')::text),
  1, 'each TxID entered is in the audit log'
);
select throws_ok(
  format('update public.withdrawals set approved_at = now() + interval %L where id = %s', '1 hour', pg_temp.id('wb')),
  '23001', 'An approval is never rewritten', 'who approved, and when, never changes'
);
select pg_temp.fresh(pg_temp.u('b1'));
select is(
  (select tx_hash from public.get_my_withdrawals() where id = pg_temp.id('wb')),
  null, 'the user does not see a TxID before it is checked on chain'
);
select pg_temp.pending('we', pg_temp.u('a1'), '10');
select throws_like(
  format('select pg_temp.txids(%L)', pg_temp.pair('we', pg_temp.tx('ee'))),
  '%cannot take a TxID now', 'a withdrawal not yet approved cannot take a TxID'
);

-- The chain watcher ------------------------------------------------------------------------

select is(
  (select bool_or(has_function_privilege(role, f, 'execute'))
   from unnest(array['anon', 'authenticated']) role,
        unnest(array['public.watcher_withdrawal_checks()', 'public.watcher_withdrawal_senders()',
          'public.record_withdrawal_check(bigint, text, text, text, text, text, text, text)']) f),
  false, 'only the chain watcher reads and reports TxIDs'
);
select results_eq(
  'select id, tx_hash, net from public.watcher_withdrawal_checks()',
  format('values (%s::bigint, %L::text, %L::text), (%s, %L, %L)',
    pg_temp.id('wa'), pg_temp.tx('aa'), '96.000000', pg_temp.id('wb'), pg_temp.tx('bb'), '48.000000'),
  'it gets every broadcast withdrawal to check'
);
select is(pg_temp.check('wa', 'pending'), 'pending', 'a TxID not final yet waits');
select throws_ok(
  $$ select pg_temp.check('wa', 'sent', '0x' || repeat('5e', 20)) $$,
  '22023', 'The payment did not come from a registered address', 'a payment from an unknown address is not booked'
);

select pg_temp.owner();
select public.add_withdrawal_sender('0x' || repeat('5E', 20), 'Payout account');
select throws_ok(
  $$ select pg_temp.check('wa', 'sent', '0x' || repeat('5e', 20), '95.99') $$,
  '22023', 'The payment is not the net amount', 'a payment of another amount is not booked'
);
select throws_ok(
  $$ select pg_temp.check('wa', 'sent', '0x' || repeat('5e', 20), null, '0x' || repeat('99', 20)) $$,
  '22023', 'The payment went to another address', 'nor one to another address'
);
select is(
  public.record_withdrawal_check(pg_temp.id('wa'), pg_temp.tx('ab'), 'sent', '1000', pg_temp.addr('5e'),
    pg_temp.addr('a1'), '96', null),
  'stale', 'a report for another TxID changes nothing'
);

create temporary table before_sent as
  select pg_temp.bal('custody:self') as custody, pg_temp.bal('platform_revenue') as revenue;
select is(pg_temp.check('wa', 'sent', pg_temp.addr('5e')), 'sent', 'a matching payment is booked');
select results_eq(
  format('select status, sent_block, finished_at is not null from public.withdrawals where id = %s', pg_temp.id('wa')),
  $$ values ('sent'::text, 1000::bigint, true) $$,
  'the withdrawal is sent, with its block'
);
select results_eq(
  $$ select pg_temp.bal('available', pg_temp.u('a1')), pg_temp.bal('pending_withdrawal', pg_temp.u('a1')),
       (select custody from before_sent) - pg_temp.bal('custody:self'),
       pg_temp.bal('platform_revenue') - (select revenue from before_sent) $$,
  $$ values (890::numeric(20, 6), 10::numeric(20, 6), 96::numeric(20, 6), 4::numeric(20, 6)) $$,
  'the net leaves custody, the fee becomes revenue, and nothing is left pending for it'
);
select results_eq(
  format($$ select t.type, t.reference_id from public.ledger_transactions t
            where t.reference_type = 'withdrawal' and t.reference_id = '%s' order by t.id $$, pg_temp.id('wa')),
  format('values (%L::text, %L::text), (%L, %L), (%L, %L)',
    'withdrawal_hold', pg_temp.id('wa'), 'withdrawal_sent', pg_temp.id('wa'), 'withdrawal_fee', pg_temp.id('wa')),
  'each step is its own ledger transaction, naming the withdrawal'
);
select is(
  (select category from public.ledger_transaction_types where key = 'withdrawal_fee'),
  'withdrawal_fee', 'the fee is counted as a withdrawal fee'
);
select pg_temp.fresh(pg_temp.u('a1'));
select results_eq(
  $$ select withdrawals, withdrawal_fees from public.get_my_wallet_stats() $$,
  $$ values ('96.000000'::text, '4.000000'::text) $$,
  'the user''s totals show the net as withdrawn and the fee as a fee; the waiting one counts for nothing yet'
);
select pg_temp.owner();
select is(pg_temp.check('wa', 'sent', pg_temp.addr('5e')), 'stale', 'the same report again books nothing');
select is(
  (select count(*)::integer from public.ledger_transactions where type = 'withdrawal_sent'
   and reference_id = pg_temp.id('wa')::text),
  1, 'the payment is booked once'
);
select is(
  (select payload ->> 'tx_hash' from public.notification_outbox
   where event = 'withdrawal.sent' and payload ->> 'withdrawal_id' = pg_temp.id('wa')::text),
  pg_temp.tx('aa'), 'the user is told, with the TxID'
);
select throws_ok(
  format('update public.withdrawals set problem = %L where id = %s', 'failed', pg_temp.id('wa')),
  '23001', 'A finished withdrawal never changes', 'a sent withdrawal never changes'
);
select pg_temp.fresh(pg_temp.u('a1'));
select results_eq(
  'select id, status, tx_hash from public.get_my_withdrawals() order by id',
  format('values (%s::bigint, %L::text, %L::text), (%s, %L, null)',
    pg_temp.id('wa'), 'sent', pg_temp.tx('aa'), pg_temp.id('we'), 'pending'),
  'the user sees the TxID of a sent withdrawal only'
);

-- Problems ---------------------------------------------------------------------------------

select is(pg_temp.check('wb', 'failed'), 'failed', 'a failed transaction is flagged');
select results_eq(
  format('select status, problem from public.withdrawals where id = %s', pg_temp.id('wb')),
  $$ values ('broadcast'::text, 'failed'::text) $$,
  'the withdrawal stays broadcast, with the problem'
);
select is(
  (select count(*)::integer from public.notification_outbox where event = 'admin.withdrawal_problem'
   and user_id = '00000000-0000-4000-8000-0000000000f0' and payload ->> 'problem' = 'failed'),
  1, 'the admin is alerted'
);
select is(pg_temp.check('wb', 'sent', pg_temp.addr('5e')), 'failed', 'a failed TxID is never booked later');
select is(
  (select count(*)::integer from public.watcher_withdrawal_checks() where id = pg_temp.id('wb')),
  0, 'and is no longer checked'
);
select pg_temp.owner();
select throws_ok(
  format('select public.return_withdrawal(%s, %L, gen_random_uuid())', pg_temp.id('wb'), ''),
  '22023', 'A reason is required', 'returning needs a reason'
);
select lives_ok(
  format('select public.return_withdrawal(%s, %L, gen_random_uuid())', pg_temp.id('wb'), 'Out of gas, send again'),
  'a failed withdrawal is returned to approved'
);
select results_eq(
  format('select status, tx_hash, problem from public.withdrawals where id = %s', pg_temp.id('wb')),
  $$ values ('approved'::text, null::text, null::text) $$,
  'without its TxID, ready to be sent again'
);

-- Not seen in time.
select pg_temp.txids(pg_temp.pair('wb', pg_temp.tx('b2')));
select throws_ok(
  format('select public.return_withdrawal(%s, %L, gen_random_uuid())', pg_temp.id('wb'), 'Impatient'),
  'PT409', 'Only a withdrawal whose transaction failed or was not seen can be returned',
  'a withdrawal is not returned while its TxID may still come'
);
update public.withdrawals set broadcast_at = now() - interval '25 hours' where id = pg_temp.id('wb');
select is(pg_temp.check('wb', 'pending'), 'not_seen', 'a TxID not seen in 24 hours is flagged');
select is(
  (select count(*)::integer from public.notification_outbox where event = 'admin.withdrawal_problem'
   and payload ->> 'problem' = 'not_seen'),
  1, 'and the admin is alerted once'
);
select is(pg_temp.check('wb', 'pending'), 'pending', 'it is still checked');
select is(pg_temp.check('wb', 'sent', pg_temp.addr('5e')), 'sent', 'and booked if it does arrive');

-- A transfer that does not match.
select pg_temp.txids(pg_temp.pair('wc', pg_temp.tx('cc')));
select is(
  public.record_withdrawal_check(pg_temp.id('wc'), pg_temp.tx('cc'), 'mismatch', null, null, null, null,
    'Sent 18 USDT to 0x9999'),
  'mismatch', 'a transfer that does not match is flagged'
);
select is(
  (select problem_detail from public.withdrawals where id = pg_temp.id('wc')),
  'Sent 18 USDT to 0x9999', 'with what was found'
);
select pg_temp.owner();
select throws_ok(
  format('select public.return_withdrawal(%s, %L, gen_random_uuid())', pg_temp.id('wc'), 'Try again'),
  'PT409', 'Only a withdrawal whose transaction failed or was not seen can be returned',
  'it is never returned automatically or by a click'
);
select is(pg_temp.txids(pg_temp.pair('wc', pg_temp.tx('c2'))), 1, 'the admin may give the right TxID');
select results_eq(
  format('select status, tx_hash, problem from public.withdrawals where id = %s', pg_temp.id('wc')),
  format('values (%L::text, %L::text, null::text)', 'broadcast', pg_temp.tx('c2')),
  'which is checked again'
);
select throws_ok(
  $$ select public.record_withdrawal_check(1, '0x', 'paid', null, null, null, null, null) $$,
  '22023', 'Unknown outcome: paid', 'an unknown outcome is refused'
);

-- Senders, blocked addresses, user controls ---------------------------------------------------

select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 400);
select throws_ok(
  $$ select public.add_withdrawal_sender('0x' || repeat('5f', 20), 'Vault') $$,
  '42501', 'A fresh two-factor code is required', 'registering a sender needs a fresh code'
);
select pg_temp.owner();
select throws_ok(
  $$ select public.add_withdrawal_sender('0x' || repeat('5f', 20), ' ') $$,
  '22023', 'A name is required', 'and a name'
);
select throws_ok(
  $$ select public.add_withdrawal_sender('0x' || repeat('a1', 20), 'Vault') $$,
  'PT409', 'This address belongs to a user', 'a user''s address cannot be a sender'
);
select is(
  (select count(*)::integer from public.audit_log where action like '%withdrawal_senders%' or target_type = 'withdrawal_senders'),
  1, 'registering a sender is in the audit log'
);
select pg_temp.fresh(pg_temp.u('e1'));
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('5e', 20), gen_random_uuid()) $$,
  '22023', 'The platform sends withdrawals from this address', 'nobody may withdraw to a sending address'
);

select pg_temp.owner();
select throws_ok(
  $$ select public.block_withdrawal_address('0x' || repeat('77', 20), 'no') $$,
  '22023', 'A reason is required', 'blocking needs a reason'
);
select public.block_withdrawal_address('0x' || repeat('77', 20), 'Known scam wallet');
select pg_temp.fresh(pg_temp.u('e1'));
select throws_ok(
  $$ select public.request_withdrawal_address('0x' || repeat('77', 20), gen_random_uuid()) $$,
  '22023', 'Withdrawals to this address are not allowed', 'a blocked address is refused to users'
);
select pg_temp.owner();
select public.unblock_withdrawal_address('0x' || repeat('77', 20));
select public.remove_withdrawal_sender('0x' || repeat('5e', 20));
select results_eq(
  $$ select jsonb_array_length(c -> 'senders'), jsonb_array_length(c -> 'blocked')
     from public.admin_withdrawal_controls() c $$,
  $$ values (0, 0) $$,
  'unblocking and removing a sender take effect'
);

select throws_ok(
  $$ select public.set_withdrawal_user_controls('nobody@example.test', true, false, null, null, 'Fraud check') $$,
  'P0002', 'No user with this email', 'controls need a known user'
);
select throws_ok(
  $$ select public.set_withdrawal_user_controls('d@example.test', false, false, null, 0, 'Fraud check') $$,
  '22023', 'The daily count is at least 1; pause the user instead', 'a daily count of zero is a pause instead'
);
select public.set_withdrawal_user_controls(' D@example.test ', true, true, '250', 1, 'Fraud check');
select results_eq(
  $$ select paused, address_locked, daily_amount_limit, daily_count_limit, reason
     from public.withdrawal_user_controls where user_id = pg_temp.u('d1') $$,
  $$ values (true, true, 250::numeric(20, 6), 1, 'Fraud check'::text) $$,
  'the user''s controls are set, found by email in any case'
);
select results_eq(
  $$ select u ->> 'email', (u ->> 'paused')::boolean from public.admin_withdrawal_controls() c,
       jsonb_array_elements(c -> 'users') u $$,
  $$ values ('d@example.test'::text, true) $$,
  'the controls screen lists them'
);

-- The admin's lists --------------------------------------------------------------------------

select results_eq(
  $$ select id, email, status, kyc_status, sent_before from public.admin_list_withdrawals() order by id $$,
  format('values (%s::bigint, %L::text, %L::text, %L::text, 0), (%s, %L, %L, %L, 1)',
    pg_temp.id('wc'), 'c@example.test', 'broadcast', 'approved',
    pg_temp.id('we'), 'a@example.test', 'pending', 'approved'),
  'the open list shows each withdrawal with the user, identity and earlier withdrawals'
);
select results_eq(
  $$ select id from public.admin_list_withdrawals('sent') order by id $$,
  format('values (%s::bigint), (%s)', pg_temp.id('wa'), pg_temp.id('wb')),
  'and one status on request'
);
select pg_temp.fresh(pg_temp.u('e1'));
select public.request_withdrawal_address('0x' || repeat('e1', 20), gen_random_uuid());
select public.confirm_email_code('withdrawal_address', a.id, (
  select o.payload ->> 'code' from public.notification_outbox o
  join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
  where c.purpose = 'withdrawal_address' and c.target_id = a.id))
from public.withdrawal_addresses a where a.user_id = pg_temp.u('e1');
select throws_ok(
  'select * from public.admin_list_withdrawal_addresses()',
  '42501', 'Permission required: withdrawals.manage', 'a user cannot read the address requests'
);
select pg_temp.owner();
select results_eq(
  $$ select email, address, is_change, current_address from public.admin_list_withdrawal_addresses() $$,
  $$ values ('e@example.test'::text, '0x' || repeat('e1', 20), false, null::text) $$,
  'the admin sees address requests waiting for review'
);

select throws_ok(
  format('update public.withdrawals set status = %L where id = %s', 'sent', pg_temp.id('we')),
  '23001', 'A withdrawal cannot go from pending to sent', 'a withdrawal never skips a step'
);

-- A verified matching Web3 address receives the full amount through the same
-- email confirmation, admin approval, on-chain match and ledger path.
insert into auth.users(id,email,email_confirmed_at) values (pg_temp.u('f1'),'web3-fee-free@example.test',now());
select pg_temp.fund(pg_temp.u('f1'),'100');
select pg_temp.ready(pg_temp.u('f1'),'f1');
insert into private.web3_wallets(user_id,address) values (pg_temp.u('f1'),pg_temp.addr('f1'));
select pg_temp.pending('web3free',pg_temp.u('f1'),'10');
select results_eq(
  $$ select fee_percent,fee,net from public.withdrawals where id=pg_temp.id('web3free') $$,
  $$ values (0::numeric,0::numeric,10::numeric) $$,
  'the email-confirmed request snapshots zero fee and the full amount');
select is(pg_temp.review(array['web3free'],true),1,'the free request still requires admin approval');
select pg_temp.owner();
select public.add_withdrawal_sender(pg_temp.addr('5e'),'Payout account');
select is(pg_temp.txids(pg_temp.pair('web3free',pg_temp.tx('f1'))),1,'the free request still needs its transaction hash');
create temporary table before_web3_sent as
  select pg_temp.bal('custody:self') as custody, pg_temp.bal('platform_revenue') as revenue;
select is(pg_temp.check('web3free','sent',pg_temp.addr('5e')),'sent','the matching finalized transfer settles the free request');
select results_eq(
  $$ select pg_temp.bal('custody:self') - (select custody from before_web3_sent),
    pg_temp.bal('platform_revenue') - (select revenue from before_web3_sent),
    pg_temp.bal('pending_withdrawal',pg_temp.u('f1')) $$,
  $$ values (-10::numeric,0::numeric,0::numeric) $$,
  'the full amount leaves custody, with zero revenue and no outstanding hold');
select ok((select fee_transaction_id is null from public.withdrawals where id=pg_temp.id('web3free')),
  'no fee ledger transaction is created for a fee-free withdrawal');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is balanced and every balance matches its entries');

select * from finish();
rollback;
