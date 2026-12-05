-- Task 1.8b: withdrawals, the admin's side. Decisions approved by the owner (2026-12-05):
--  1. Money is sent from a payout account the owner's local wallet tool derives from the
--     platform seed, topped up from the vault in limited amounts. Sending by hand from the
--     vault, then pasting the TxID, works the same way.
--  2. The addresses money may be sent from are registered by the owner (fresh two-factor
--     code, audited). A transfer from any other address is not accepted as the payment.
--  3. A batch is a fixed CSV file with a fingerprint (sha256), shown in the panel and by the
--     wallet tool, so a changed file is noticed before anything is sent.
--  4. The wallet tool sends one plain USDT transfer per withdrawal (tools/wallet).
--  5. A TxID is checked by the chain watcher on two providers in a finalized block: the
--     official USDT contract, from a registered address, to the withdrawal's address, the
--     net amount exactly. Only then is the withdrawal sent: the net leaves custody and the
--     fee becomes platform revenue.
--  6. A failed transaction, or one not seen within 24 hours, lets the admin return the
--     withdrawal to approved, with a reason. A transfer that does not match is flagged and
--     alerted; nothing is returned automatically.
--  7. Approving and rejecting take a fresh two-factor code, several at once. A rejection
--     needs a reason, shown to the user, and gives the whole amount back. It is possible
--     until the withdrawal is in a batch.
--  8. A batch can be cancelled only for withdrawals without a TxID.
--  9. Gas (BNB) is the owner's cost, outside the USDT ledger.
-- 10. The user is told when a withdrawal is approved, rejected or sent (outbox, task 1.10).
--
-- The life of a withdrawal from here:
--   pending -> approved -> in_batch -> broadcast -> sent
--   approved or in_batch -> broadcast (a TxID is entered)
--   in_batch -> approved (the batch is cancelled)
--   broadcast -> approved (failed or not seen, by the admin)
--   pending or approved -> rejected

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('withdrawals.not_seen_after', 'withdrawals', 'duration', null, null, null, false, false,
    'A TxID not seen on chain after this long is flagged, and the admin may return the withdrawal.');

insert into public.feature_requirements (feature, setting_key) values
  ('withdrawals', 'withdrawals.not_seen_after'),
  -- Money must be able to leave before it can come in (as in task 0.5).
  ('deposits', 'withdrawals.not_seen_after');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('withdrawals.not_seen_after', '"PT24H"', pg_catalog.now(),
    'Approved by the owner with the task 1.8b plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000025');

-- Sending: the net leaves custody; the fee becomes revenue. Both from pending withdrawal.
insert into public.ledger_transaction_types (key, description, category) values
  ('withdrawal_sent', 'A withdrawal sent on chain: the net leaves custody.', 'withdrawal'),
  ('withdrawal_fee', 'The fee of a sent withdrawal, booked to platform revenue.', 'withdrawal_fee');

-- Tables --------------------------------------------------------------------------------

-- The addresses money is sent from: the payout account and the vault. Kept by the owner.
create table public.withdrawal_senders (
  address text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  label text not null check (char_length(btrim(label)) between 2 and 100),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.withdrawal_senders enable row level security;
create trigger audit after insert or update or delete on public.withdrawal_senders
  for each row execute function private.audit_row_change('address');

-- A batch: the exact file the wallet tool reads, kept as it was made.
create table public.withdrawal_batches (
  id bigint generated always as identity primary key,
  csv text not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  items integer not null check (items > 0),
  total numeric(20, 6) not null check (total > 0),
  request_id uuid not null unique,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  check (fingerprint = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(csv, 'UTF8')), 'hex'))
);
alter table public.withdrawal_batches enable row level security;

alter table public.withdrawals
  add column approved_at timestamptz,
  add column approved_by uuid references auth.users (id),
  add column batch_id bigint references public.withdrawal_batches (id),
  add column tx_hash text check (tx_hash ~ '^0x[0-9a-f]{64}$'),
  add column broadcast_at timestamptz,
  add column sent_block bigint check (sent_block > 0),
  add column sent_transaction_id bigint references public.ledger_transactions (id),
  add column fee_transaction_id bigint references public.ledger_transactions (id),
  -- Why a broadcast withdrawal needs the admin: failed on chain, not seen in time, or a
  -- transfer that does not match.
  add column problem text check (problem in ('failed', 'not_seen', 'mismatch')),
  add column problem_detail text check (char_length(problem_detail) <= 500),
  add column problem_at timestamptz,
  add constraint withdrawals_approved
    check (status not in ('approved', 'in_batch', 'broadcast', 'sent') or approved_at is not null),
  add constraint withdrawals_in_batch check (status <> 'in_batch' or batch_id is not null),
  add constraint withdrawals_tx_hash check ((status in ('broadcast', 'sent')) = (tx_hash is not null)),
  add constraint withdrawals_broadcast_at check ((tx_hash is null) = (broadcast_at is null)),
  add constraint withdrawals_sent check ((status = 'sent') = (sent_transaction_id is not null)),
  add constraint withdrawals_sent_block check ((status = 'sent') = (sent_block is not null)),
  add constraint withdrawals_problem check (problem is null or status = 'broadcast'),
  add constraint withdrawals_problem_at check ((problem is null) = (problem_at is null));
-- One transfer pays one withdrawal.
create unique index withdrawals_tx_hash_unique on public.withdrawals (tx_hash) where tx_hash is not null;
create index withdrawals_batch on public.withdrawals (batch_id) where batch_id is not null;

-- What happened to each withdrawal after the user's request, by whom. Never changes.
create table public.withdrawal_actions (
  id bigint generated always as identity primary key,
  withdrawal_id bigint not null references public.withdrawals (id),
  action text not null
    check (action in ('approve', 'reject', 'batch', 'unbatch', 'broadcast', 'return', 'sent', 'problem')),
  -- Null for the chain watcher.
  actor uuid references auth.users (id),
  request_id uuid,
  batch_id bigint references public.withdrawal_batches (id),
  tx_hash text check (tx_hash ~ '^0x[0-9a-f]{64}$'),
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default pg_catalog.now(),
  unique (request_id, withdrawal_id)
);
alter table public.withdrawal_actions enable row level security;
create index withdrawal_actions_withdrawal on public.withdrawal_actions (withdrawal_id);

-- Guards --------------------------------------------------------------------------------

-- Replaces the guard of task 1.8a with the admin's moves added. Nothing is ever deleted.
create or replace function private.guard_withdrawal_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Withdrawal records are never deleted' using errcode = 'restrict_violation';
  end if;

  if tg_table_name = 'withdrawals' then
    if (new.id, new.user_id, new.address_id, new.address, new.amount, new.fee_percent, new.fee,
        new.net, new.request_id, new.hold_transaction_id, new.created_at)
      is distinct from
       (old.id, old.user_id, old.address_id, old.address, old.amount, old.fee_percent, old.fee,
        old.net, old.request_id, old.hold_transaction_id, old.created_at)
    then
      raise exception 'The terms of a withdrawal never change' using errcode = 'restrict_violation';
    end if;
    if old.approved_at is not null
      and (new.approved_at, new.approved_by) is distinct from (old.approved_at, old.approved_by)
    then
      raise exception 'An approval is never rewritten' using errcode = 'restrict_violation';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'awaiting_email' and new.status in ('pending', 'cancelled'))
      or (old.status = 'pending' and new.status in ('cancelled', 'approved', 'rejected'))
      or (old.status = 'approved' and new.status in ('rejected', 'in_batch', 'broadcast'))
      or (old.status = 'in_batch' and new.status in ('approved', 'broadcast'))
      or (old.status = 'broadcast' and new.status in ('sent', 'approved'))
    ) then
      raise exception 'A withdrawal cannot go from % to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;
    if old.status in ('cancelled', 'rejected', 'sent') then
      raise exception 'A finished withdrawal never changes' using errcode = 'restrict_violation';
    end if;
  elsif tg_table_name = 'withdrawal_addresses' then
    if (new.id, new.user_id, new.address, new.is_change, new.request_id, new.created_at)
      is distinct from (old.id, old.user_id, old.address, old.is_change, old.request_id, old.created_at)
    then
      raise exception 'A withdrawal address never changes; request a new one' using errcode = 'restrict_violation';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'awaiting_email' and new.status in ('pending_review', 'cancelled'))
      or (old.status = 'pending_review' and new.status in ('approved', 'rejected', 'cancelled'))
      or (old.status = 'approved' and new.status = 'replaced')
    ) then
      raise exception 'A withdrawal address cannot go from % to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;
    if old.status in ('rejected', 'cancelled', 'replaced') then
      raise exception 'A finished address request never changes' using errcode = 'restrict_violation';
    end if;
  elsif tg_table_name = 'email_challenges' then
    if (new.id, new.user_id, new.purpose, new.target_id, new.code_hash, new.expires_at, new.created_at)
      is distinct from
       (old.id, old.user_id, old.purpose, old.target_id, old.code_hash, old.expires_at, old.created_at)
      or new.attempts < old.attempts
      or old.confirmed_at is not null
    then
      raise exception 'An email code only counts tries until it is confirmed' using errcode = 'restrict_violation';
    end if;
  else
    -- withdrawal_batches and withdrawal_actions: written once, never changed.
    raise exception '% is never changed', tg_table_name using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.withdrawal_batches
  for each row execute function private.guard_withdrawal_records();
create trigger guard_truncate before truncate on public.withdrawal_batches
  for each statement execute function private.guard_withdrawal_records();
create trigger guard before update or delete on public.withdrawal_actions
  for each row execute function private.guard_withdrawal_records();
create trigger guard_truncate before truncate on public.withdrawal_actions
  for each statement execute function private.guard_withdrawal_records();

-- Helpers -------------------------------------------------------------------------------

-- Replaces the check of task 1.8a: the platform's own sending addresses are refused too.
create or replace function private.check_address_allowed(p_address text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.blocked_withdrawal_addresses b where b.address = p_address) then
    raise exception 'Withdrawals to this address are not allowed' using errcode = 'invalid_parameter_value', hint = 'address_blocked';
  end if;
  if exists (select 1 from public.deposit_addresses d where d.address = p_address) then
    raise exception 'This is a deposit address of the platform' using errcode = 'invalid_parameter_value', hint = 'address_refused';
  end if;
  if exists (select 1 from public.withdrawal_senders s where s.address = p_address) then
    raise exception 'The platform sends withdrawals from this address' using errcode = 'invalid_parameter_value',
      hint = 'address_refused';
  end if;
end;
$$;

-- A request id used once: true when this request already did its work.
create function private.withdrawal_request_seen(p_request_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  return exists (select 1 from public.withdrawal_actions a where a.request_id = p_request_id)
    or exists (select 1 from public.withdrawal_batches b where b.request_id = p_request_id);
end;
$$;

-- The withdrawals named, locked in id order. Raises unless each one exists, once.
create function private.lock_withdrawals(p_ids bigint[])
returns setof public.withdrawals
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted integer := pg_catalog.cardinality(p_ids);
  distinct_ids integer;
  locked integer;
begin
  if p_ids is null or wanted = 0 then
    raise exception 'Choose at least one withdrawal' using errcode = 'invalid_parameter_value', hint = 'none_chosen';
  end if;
  if wanted > 200 then
    raise exception 'At most 200 withdrawals at once' using errcode = 'invalid_parameter_value', hint = 'too_many';
  end if;
  select count(distinct x) into distinct_ids from pg_catalog.unnest(p_ids) as x;
  if distinct_ids <> wanted or pg_catalog.array_position(p_ids, null) is not null then
    raise exception 'Each withdrawal once' using errcode = 'invalid_parameter_value';
  end if;
  select count(*) into locked from (
    select 1 from public.withdrawals w where w.id = any (p_ids) order by w.id for update
  ) l;
  if locked <> wanted then
    raise exception 'Unknown withdrawal' using errcode = 'no_data_found';
  end if;
  return query select w.* from public.withdrawals w where w.id = any (p_ids) order by w.id;
end;
$$;

-- Tells everyone who manages withdrawals that one needs them.
create function private.alert_withdrawal_admins(p_withdrawal public.withdrawals, p_problem text, p_detail text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select distinct ur.user_id, 'admin.withdrawal_problem',
    pg_catalog.jsonb_build_object('withdrawal_id', p_withdrawal.id, 'problem', p_problem,
      'tx_hash', p_withdrawal.tx_hash, 'detail', p_detail),
    'withdrawal-problem:' || p_withdrawal.id::text || ':' || p_problem || ':'
      || coalesce(p_withdrawal.tx_hash, '-') || ':' || ur.user_id::text
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.roles r on r.key = ur.role_key and r.is_active
  where rp.permission_key = 'withdrawals.manage'
  on conflict (dedupe_key) do nothing;
end;
$$;

-- The admin's decisions -----------------------------------------------------------------

-- Approves or rejects waiting withdrawals. Both need a fresh two-factor code; a rejection
-- needs a reason, which the user sees, and gives the whole amount back. Returns how many
-- were decided; the same request id decides nothing twice.
create function public.review_withdrawals(
  p_withdrawal_ids bigint[],
  p_approve boolean,
  p_reason text,
  p_request_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.withdrawals;
  changed public.withdrawals;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  decided integer := 0;
begin
  perform private.require_permission('withdrawals.manage', true);
  if p_approve is null then
    raise exception 'A decision is required' using errcode = 'invalid_parameter_value';
  end if;
  if private.withdrawal_request_seen(p_request_id) then
    return 0;
  end if;
  if not p_approve and coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  for w in select * from private.lock_withdrawals(p_withdrawal_ids) loop
    if p_approve then
      if w.status <> 'pending' then
        raise exception 'Withdrawal % is %, not waiting for approval', w.id, w.status
          using errcode = 'PT409', hint = 'not_pending';
      end if;
      -- What was true at the request must still be true now.
      perform private.check_address_allowed(w.address);
      if exists (select 1 from public.withdrawal_user_controls c where c.user_id = w.user_id and c.paused) then
        raise exception 'Withdrawals of the user of withdrawal % are paused', w.id
          using errcode = 'PT409', hint = 'user_paused';
      end if;
      if not private.kyc_approved(w.user_id) then
        raise exception 'The user of withdrawal % has no approved identity', w.id
          using errcode = 'PT409', hint = 'kyc';
      end if;
      update public.withdrawals
      set status = 'approved', approved_at = pg_catalog.now(), approved_by = auth.uid()
      where id = w.id
      returning * into changed;
    else
      if w.status not in ('pending', 'approved') then
        raise exception 'Withdrawal % is %; it can no longer be rejected', w.id, w.status
          using errcode = 'PT409', hint = 'not_rejectable';
      end if;
      perform private.end_withdrawal(w, 'rejected', reason);
      select * into changed from public.withdrawals x where x.id = w.id;
    end if;

    insert into public.withdrawal_actions (withdrawal_id, action, actor, request_id, reason)
    values (w.id, case when p_approve then 'approve' else 'reject' end, auth.uid(), p_request_id, reason);
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (w.user_id,
      case when p_approve then 'withdrawal.approved' else 'withdrawal.rejected' end,
      pg_catalog.jsonb_build_object('withdrawal_id', w.id, 'net', w.net::text, 'reason', reason),
      'withdrawal-review:' || w.id::text);
    perform private.audit(
      case when p_approve then 'withdrawal.approve' else 'withdrawal.reject' end,
      'withdrawal', w.id::text, pg_catalog.to_jsonb(w), pg_catalog.to_jsonb(changed), reason);
    decided := decided + 1;
  end loop;
  return decided;
end;
$$;

-- Puts approved withdrawals in a batch: the file the wallet tool sends from. Needs a fresh
-- two-factor code. Returns the batch's id; the same request id returns the same batch.
create function public.create_withdrawal_batch(p_withdrawal_ids bigint[], p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.withdrawals;
  new_id bigint;
  body text;
  lines text[] := '{}'::text[];
  sum_net numeric(20, 6) := 0;
  seen_id bigint;
begin
  perform private.require_permission('withdrawals.manage', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select b.id into seen_id from public.withdrawal_batches b where b.request_id = p_request_id;
  if found then
    return seen_id;
  end if;

  new_id := pg_catalog.nextval(pg_catalog.pg_get_serial_sequence('public.withdrawal_batches', 'id'));
  for w in select * from private.lock_withdrawals(p_withdrawal_ids) loop
    if w.status <> 'approved' then
      raise exception 'Withdrawal % is %, not approved', w.id, w.status using errcode = 'PT409', hint = 'not_approved';
    end if;
    perform private.check_address_allowed(w.address);
    lines := lines || pg_catalog.format('%s,%s,%s,%s', new_id, w.id, w.address, w.net::text);
    sum_net := sum_net + w.net;
  end loop;
  body := 'batch,withdrawal,to,amount_usdt' || E'\n' || pg_catalog.array_to_string(lines, E'\n') || E'\n';

  insert into public.withdrawal_batches (id, csv, fingerprint, items, total, request_id, created_by)
  overriding system value
  values (new_id, body, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body, 'UTF8')), 'hex'),
    pg_catalog.cardinality(lines), sum_net, p_request_id, auth.uid());

  update public.withdrawals set status = 'in_batch', batch_id = new_id where id = any (p_withdrawal_ids);
  insert into public.withdrawal_actions (withdrawal_id, action, actor, request_id, batch_id)
  select x, 'batch', auth.uid(), p_request_id, new_id from pg_catalog.unnest(p_withdrawal_ids) as x;
  perform private.audit('withdrawal.batch', 'withdrawal_batch', new_id::text, null,
    pg_catalog.jsonb_build_object('withdrawals', p_withdrawal_ids, 'total', sum_net::text), null);
  return new_id;
end;
$$;

-- Takes back from a batch every withdrawal that has no TxID yet: they are approved again.
-- Needs a fresh two-factor code and a reason. Returns how many came back.
create function public.cancel_withdrawal_batch(p_batch_id bigint, p_reason text, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  ids bigint[];
begin
  perform private.require_permission('withdrawals.manage', true);
  if private.withdrawal_request_seen(p_request_id) then
    return 0;
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  perform 1 from public.withdrawal_batches b where b.id = p_batch_id for update;
  if not found then
    raise exception 'Unknown batch' using errcode = 'no_data_found';
  end if;

  select coalesce(pg_catalog.array_agg(w.id order by w.id), '{}') into ids
  from (select x.id from public.withdrawals x
        where x.batch_id = p_batch_id and x.status = 'in_batch' order by x.id for update) w;
  update public.withdrawals set status = 'approved', batch_id = null where id = any (ids);
  insert into public.withdrawal_actions (withdrawal_id, action, actor, request_id, batch_id, reason)
  select x, 'unbatch', auth.uid(), p_request_id, p_batch_id, reason from pg_catalog.unnest(ids) as x;
  perform private.audit('withdrawal.batch_cancel', 'withdrawal_batch', p_batch_id::text, null,
    pg_catalog.jsonb_build_object('returned', ids), reason);
  return pg_catalog.cardinality(ids);
end;
$$;

-- Records the TxID of each sent withdrawal: from the wallet tool's results file, or typed
-- after sending by hand. Needs a fresh two-factor code. The chain watcher then checks each
-- one. A withdrawal flagged with a problem may get another TxID. Returns how many changed.
create function public.record_withdrawal_txids(p_items jsonb, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  ids bigint[] := '{}'::bigint[];
  hashes text[] := '{}'::text[];
  w public.withdrawals;
  changed public.withdrawals;
  tx text;
  i integer;
  recorded integer := 0;
begin
  perform private.require_permission('withdrawals.manage', true);
  if private.withdrawal_request_seen(p_request_id) then
    return 0;
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'A list of withdrawals and TxIDs is required' using errcode = 'invalid_parameter_value';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
    if pg_catalog.jsonb_typeof(item -> 'withdrawal_id') <> 'number'
      or (item ->> 'withdrawal_id') !~ '^[0-9]{1,18}$'
    then
      raise exception 'Each line needs a withdrawal number' using errcode = 'invalid_parameter_value', hint = 'txid_format';
    end if;
    tx := pg_catalog.lower(pg_catalog.btrim(item ->> 'tx_hash'));
    if tx is null or tx !~ '^0x[0-9a-f]{64}$' then
      raise exception 'A TxID is 0x followed by 64 hexadecimal characters' using errcode = 'invalid_parameter_value',
        hint = 'txid_format';
    end if;
    ids := ids || (item ->> 'withdrawal_id')::bigint;
    hashes := hashes || tx;
  end loop;
  if (select count(distinct x) from pg_catalog.unnest(hashes) as x) <> pg_catalog.cardinality(hashes) then
    raise exception 'The same TxID is listed twice' using errcode = 'invalid_parameter_value', hint = 'txid_used';
  end if;

  for w in select * from private.lock_withdrawals(ids) loop
    i := pg_catalog.array_position(ids, w.id);
    tx := hashes[i];
    if exists (select 1 from public.withdrawals x where x.tx_hash = tx and x.id <> w.id) then
      raise exception 'TxID % already pays another withdrawal', tx using errcode = 'PT409', hint = 'txid_used';
    end if;
    if w.status = 'broadcast' and w.tx_hash = tx then
      continue;
    end if;
    if not (w.status in ('approved', 'in_batch') or (w.status = 'broadcast' and w.problem is not null)) then
      raise exception 'Withdrawal % is %; it cannot take a TxID now', w.id, w.status
        using errcode = 'PT409', hint = 'not_sendable';
    end if;
    update public.withdrawals
    set status = 'broadcast', tx_hash = tx, broadcast_at = pg_catalog.now(),
      problem = null, problem_detail = null, problem_at = null
    where id = w.id
    returning * into changed;
    insert into public.withdrawal_actions (withdrawal_id, action, actor, request_id, batch_id, tx_hash)
    values (w.id, 'broadcast', auth.uid(), p_request_id, w.batch_id, tx);
    perform private.audit('withdrawal.txid', 'withdrawal', w.id::text, pg_catalog.to_jsonb(w),
      pg_catalog.to_jsonb(changed), null);
    recorded := recorded + 1;
  end loop;
  return recorded;
end;
$$;

-- Returns a withdrawal whose transaction failed, or was not seen in time, to approved, so
-- it can be sent again. Needs a fresh two-factor code and a reason.
create function public.return_withdrawal(p_withdrawal_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  w public.withdrawals;
  changed public.withdrawals;
begin
  perform private.require_permission('withdrawals.manage', true);
  if private.withdrawal_request_seen(p_request_id) then
    return;
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  select * into w from private.lock_withdrawals(array[p_withdrawal_id]);
  if w.status <> 'broadcast' or coalesce(w.problem, '') not in ('failed', 'not_seen') then
    raise exception 'Only a withdrawal whose transaction failed or was not seen can be returned'
      using errcode = 'PT409', hint = 'not_returnable';
  end if;
  update public.withdrawals
  set status = 'approved', batch_id = null, tx_hash = null, broadcast_at = null,
    problem = null, problem_detail = null, problem_at = null
  where id = w.id
  returning * into changed;
  insert into public.withdrawal_actions (withdrawal_id, action, actor, request_id, batch_id, tx_hash, reason)
  values (w.id, 'return', auth.uid(), p_request_id, w.batch_id, w.tx_hash, reason);
  perform private.audit('withdrawal.return', 'withdrawal', w.id::text, pg_catalog.to_jsonb(w),
    pg_catalog.to_jsonb(changed), reason);
end;
$$;

-- The chain watcher ---------------------------------------------------------------------

-- Withdrawals with a TxID still to check, for the chain watcher (service_role only).
create function public.watcher_withdrawal_checks()
returns table (id bigint, tx_hash text, address text, net text)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.tx_hash, w.address, w.net::text
  from public.withdrawals w
  where w.status = 'broadcast' and (w.problem is null or w.problem = 'not_seen')
  order by w.id
  limit 50;
$$;

-- The addresses a payment may come from, for the chain watcher (service_role only).
create function public.watcher_withdrawal_senders()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(s.address order by s.address), '{}') from public.withdrawal_senders s;
$$;

-- What the chain watcher found for a withdrawal's TxID (service_role only):
--   sent      a finalized, successful transfer of the official USDT that matches;
--   failed    the transaction failed on chain;
--   mismatch  a successful transaction that is not the expected payment;
--   pending   not found, or not final yet.
-- The database checks a payment again before booking it. Returns what the withdrawal
-- became; "stale" when it changed meanwhile (another TxID, or already done).
create function public.record_withdrawal_check(
  p_withdrawal_id bigint,
  p_tx_hash text,
  p_outcome text,
  p_block text,
  p_from text,
  p_to text,
  p_amount text,
  p_detail text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.withdrawals;
  not_seen_after interval := private.setting_duration('withdrawals.not_seen_after');
  detail text := pg_catalog.left(nullif(pg_catalog.btrim(p_detail), ''), 500);
  sent_tx bigint;
  fee_tx bigint;
  block_number bigint;
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'mismatch', 'pending') then
    raise exception 'Unknown outcome: %', p_outcome using errcode = 'invalid_parameter_value';
  end if;
  select * into w from public.withdrawals x where x.id = p_withdrawal_id for update;
  if not found then
    raise exception 'Unknown withdrawal' using errcode = 'no_data_found';
  end if;
  if w.status <> 'broadcast' or w.tx_hash is distinct from pg_catalog.lower(p_tx_hash) then
    return 'stale';
  end if;
  if w.problem in ('failed', 'mismatch') then
    return w.problem;
  end if;

  if p_outcome = 'pending' then
    if w.problem is null and w.broadcast_at <= pg_catalog.now() - not_seen_after then
      update public.withdrawals
      set problem = 'not_seen', problem_detail = 'Not seen on chain in time', problem_at = pg_catalog.now()
      where id = w.id returning * into w;
      insert into public.withdrawal_actions (withdrawal_id, action, tx_hash, reason)
      values (w.id, 'problem', w.tx_hash, 'not_seen');
      perform private.alert_withdrawal_admins(w, 'not_seen', null);
      return 'not_seen';
    end if;
    return 'pending';
  end if;

  if p_outcome in ('failed', 'mismatch') then
    update public.withdrawals
    set problem = p_outcome, problem_detail = detail, problem_at = pg_catalog.now()
    where id = w.id returning * into w;
    insert into public.withdrawal_actions (withdrawal_id, action, tx_hash, reason)
    values (w.id, 'problem', w.tx_hash, pg_catalog.left(p_outcome || coalesce(': ' || detail, ''), 500));
    perform private.alert_withdrawal_admins(w, p_outcome, detail);
    return p_outcome;
  end if;

  -- Sent: check the payment here too, before any money moves.
  if p_block is null or p_block !~ '^[1-9][0-9]{0,18}$' then
    raise exception 'A block number is required' using errcode = 'invalid_parameter_value';
  end if;
  block_number := p_block::bigint;
  if not exists (select 1 from public.withdrawal_senders s where s.address = pg_catalog.lower(p_from)) then
    raise exception 'The payment did not come from a registered address' using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.lower(p_to) is distinct from w.address then
    raise exception 'The payment went to another address' using errcode = 'invalid_parameter_value';
  end if;
  if p_amount is null or p_amount !~ '^[0-9]+(\.[0-9]{1,6})?$' or p_amount::numeric <> w.net then
    raise exception 'The payment is not the net amount' using errcode = 'invalid_parameter_value';
  end if;

  sent_tx := private.post_transaction(
    'withdrawal_sent',
    'withdrawal-sent:' || w.id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', w.user_id),
        'amount', w.net::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', (-w.net)::text)
    ),
    null, 'withdrawal', w.id::text
  );
  if w.fee > 0 then
    fee_tx := private.post_transaction(
      'withdrawal_fee',
      'withdrawal-fee:' || w.id::text,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', w.user_id),
          'amount', w.fee::text),
        pg_catalog.jsonb_build_object('account', private.ledger_account('platform_revenue'), 'amount', (-w.fee)::text)
      ),
      null, 'withdrawal', w.id::text
    );
  end if;
  update public.withdrawals
  set status = 'sent', sent_block = block_number, sent_transaction_id = sent_tx, fee_transaction_id = fee_tx,
    problem = null, problem_detail = null, problem_at = null, finished_at = pg_catalog.now()
  where id = w.id;
  insert into public.withdrawal_actions (withdrawal_id, action, tx_hash)
  values (w.id, 'sent', w.tx_hash);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (w.user_id, 'withdrawal.sent',
    pg_catalog.jsonb_build_object('withdrawal_id', w.id, 'net', w.net::text, 'tx_hash', w.tx_hash),
    'withdrawal-sent:' || w.id::text);
  return 'sent';
end;
$$;

-- The admin's lists and controls ----------------------------------------------------------

-- Registers an address money is sent from (the payout account, the vault). Needs a fresh
-- two-factor code.
create function public.add_withdrawal_sender(p_address text, p_label text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender text;
begin
  perform private.require_permission('withdrawals.manage', true);
  sender := private.parse_address(p_address);
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_label)), 0) < 2 then
    raise exception 'A name is required' using errcode = 'invalid_parameter_value', hint = 'label';
  end if;
  if exists (select 1 from public.withdrawal_addresses a where a.address = sender and a.status = 'approved')
    or exists (select 1 from public.deposit_addresses d where d.address = sender)
  then
    raise exception 'This address belongs to a user' using errcode = 'PT409', hint = 'address_refused';
  end if;
  insert into public.withdrawal_senders (address, label, created_by)
  values (sender, pg_catalog.btrim(p_label), auth.uid())
  on conflict on constraint withdrawal_senders_pkey do nothing;
end;
$$;

create function public.remove_withdrawal_sender(p_address text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage', true);
  delete from public.withdrawal_senders s where s.address = private.parse_address(p_address);
end;
$$;

-- Adds or removes an address nobody may withdraw to. Needs a fresh two-factor code.
create function public.block_withdrawal_address(p_address text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  blocked text;
begin
  perform private.require_permission('withdrawals.manage', true);
  blocked := private.parse_address(p_address);
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  insert into public.blocked_withdrawal_addresses (address, reason, created_by)
  values (blocked, pg_catalog.btrim(p_reason), auth.uid())
  on conflict on constraint blocked_withdrawal_addresses_pkey do nothing;
end;
$$;

create function public.unblock_withdrawal_address(p_address text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage', true);
  delete from public.blocked_withdrawal_addresses b where b.address = private.parse_address(p_address);
end;
$$;

-- Sets what applies to one user, found by email: a pause, a locked address, own daily
-- limits (empty means the platform's). Needs a fresh two-factor code and a reason.
create function public.set_withdrawal_user_controls(
  p_email text,
  p_paused boolean,
  p_address_locked boolean,
  p_daily_amount_limit text,
  p_daily_count_limit integer,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
  amount_limit numeric(20, 6);
  reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  perform private.require_permission('withdrawals.manage', true);
  select u.id into target from auth.users u
  join public.profiles p on p.id = u.id
  where pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.btrim(p_email));
  if target is null then
    raise exception 'No user with this email' using errcode = 'no_data_found', hint = 'unknown_user';
  end if;
  if p_paused is null or p_address_locked is null then
    raise exception 'Both switches are required' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  if nullif(pg_catalog.btrim(p_daily_amount_limit), '') is not null then
    amount_limit := private.parse_positive(p_daily_amount_limit, 'The daily amount', 6);
  end if;
  if p_daily_count_limit is not null and p_daily_count_limit < 1 then
    raise exception 'The daily count is at least 1; pause the user instead'
      using errcode = 'invalid_parameter_value', hint = 'amount';
  end if;
  insert into public.withdrawal_user_controls
    (user_id, paused, address_locked, daily_amount_limit, daily_count_limit, reason, updated_by, updated_at)
  values (target, p_paused, p_address_locked, amount_limit, p_daily_count_limit, reason, auth.uid(), pg_catalog.now())
  on conflict (user_id) do update
  set paused = excluded.paused, address_locked = excluded.address_locked,
    daily_amount_limit = excluded.daily_amount_limit, daily_count_limit = excluded.daily_count_limit,
    reason = excluded.reason, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

-- Reading, for the admin (withdrawals.manage) -----------------------------------------------

-- Open withdrawals, or those of one status, newest first.
create function public.admin_list_withdrawals(p_status text default null)
returns table (
  id bigint,
  user_id uuid,
  email text,
  address text,
  amount text,
  fee text,
  net text,
  status text,
  created_at timestamptz,
  email_confirmed_at timestamptz,
  approved_at timestamptz,
  batch_id bigint,
  tx_hash text,
  broadcast_at timestamptz,
  problem text,
  problem_detail text,
  finished_at timestamptz,
  end_reason text,
  kyc_status text,
  address_since timestamptz,
  sent_before integer,
  user_paused boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return query
  select w.id, w.user_id, u.email::text, w.address, w.amount::text, w.fee::text, w.net::text, w.status,
    w.created_at, w.email_confirmed_at, w.approved_at, w.batch_id, w.tx_hash, w.broadcast_at, w.problem,
    w.problem_detail, w.finished_at, w.end_reason,
    coalesce(k.status, 'unverified'), a.reviewed_at,
    (select count(*)::integer from public.withdrawals s
     where s.user_id = w.user_id and s.status = 'sent' and s.id < w.id),
    coalesce(c.paused, false)
  from public.withdrawals w
  join auth.users u on u.id = w.user_id
  join public.withdrawal_addresses a on a.id = w.address_id
  left join public.kyc_status k on k.user_id = w.user_id
  left join public.withdrawal_user_controls c on c.user_id = w.user_id
  where case when p_status is null
    then w.status in ('pending', 'approved', 'in_batch', 'broadcast')
    else w.status = p_status end
  order by w.id desc
  limit 200;
end;
$$;

-- Address requests waiting for review, with the user's current address.
create function public.admin_list_withdrawal_addresses()
returns table (
  id bigint,
  user_id uuid,
  email text,
  address text,
  is_change boolean,
  created_at timestamptz,
  email_confirmed_at timestamptz,
  current_address text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return query
  select a.id, a.user_id, u.email::text, a.address, a.is_change, a.created_at, a.email_confirmed_at,
    (select c.address from public.withdrawal_addresses c where c.user_id = a.user_id and c.status = 'approved')
  from public.withdrawal_addresses a
  join auth.users u on u.id = a.user_id
  where a.status = 'pending_review'
  order by a.id;
end;
$$;

-- Batches, newest first, with where their withdrawals are now.
create function public.admin_list_withdrawal_batches()
returns table (
  id bigint,
  created_at timestamptz,
  items integer,
  total text,
  fingerprint text,
  waiting integer,
  broadcast integer,
  sent integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return query
  select b.id, b.created_at, b.items, b.total::text, b.fingerprint,
    (select count(*)::integer from public.withdrawals w where w.batch_id = b.id and w.status = 'in_batch'),
    (select count(*)::integer from public.withdrawals w where w.batch_id = b.id and w.status = 'broadcast'),
    (select count(*)::integer from public.withdrawals w where w.batch_id = b.id and w.status = 'sent')
  from public.withdrawal_batches b
  order by b.id desc
  limit 50;
end;
$$;

-- A batch's file, exactly as it was made.
create function public.admin_withdrawal_batch_csv(p_batch_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  body text;
begin
  perform private.require_permission('withdrawals.manage');
  select b.csv into body from public.withdrawal_batches b where b.id = p_batch_id;
  if body is null then
    raise exception 'Unknown batch' using errcode = 'no_data_found';
  end if;
  return body;
end;
$$;

-- Everything the controls screen shows: the global pause, senders, blocked addresses and
-- the users with their own controls.
create function public.admin_withdrawal_controls()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paused boolean := private.setting_boolean('withdrawals.paused');
begin
  perform private.require_permission('withdrawals.manage');
  return pg_catalog.jsonb_build_object(
    'paused', paused,
    'senders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'address', s.address, 'label', s.label, 'created_at', s.created_at) order by s.created_at)
      from public.withdrawal_senders s), '[]'),
    'blocked', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'address', b.address, 'reason', b.reason, 'created_at', b.created_at) order by b.created_at desc)
      from public.blocked_withdrawal_addresses b), '[]'),
    'users', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'email', u.email, 'paused', c.paused, 'address_locked', c.address_locked,
        'daily_amount_limit', c.daily_amount_limit::text, 'daily_count_limit', c.daily_count_limit,
        'reason', c.reason, 'updated_at', c.updated_at) order by c.updated_at desc)
      from public.withdrawal_user_controls c join auth.users u on u.id = c.user_id), '[]')
  );
end;
$$;

-- The user's withdrawals, now with the TxID once there is one (replaces task 1.8a's).
drop function public.get_my_withdrawals();
create function public.get_my_withdrawals()
returns table (
  id bigint,
  address text,
  amount text,
  fee_percent text,
  fee text,
  net text,
  status text,
  created_at timestamptz,
  finished_at timestamptz,
  end_reason text,
  code_expires_at timestamptz,
  tx_hash text
)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.address, w.amount::text, w.fee_percent::text, w.fee::text, w.net::text, w.status,
    w.created_at, w.finished_at, w.end_reason, c.expires_at,
    case when w.status = 'sent' then w.tx_hash end
  from public.withdrawals w
  left join public.email_challenges c on c.purpose = 'withdrawal' and c.target_id = w.id
  where w.user_id = auth.uid()
  order by w.id desc;
$$;

-- Privileges -----------------------------------------------------------------------------

revoke all on function private.withdrawal_request_seen(uuid) from public, anon, authenticated, service_role;
revoke all on function private.lock_withdrawals(bigint[]) from public, anon, authenticated, service_role;
revoke all on function private.alert_withdrawal_admins(public.withdrawals, text, text) from public, anon, authenticated, service_role;
revoke all on function public.review_withdrawals(bigint[], boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.create_withdrawal_batch(bigint[], uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_withdrawal_batch(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.record_withdrawal_txids(jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.return_withdrawal(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.watcher_withdrawal_checks() from public, anon, authenticated, service_role;
revoke all on function public.watcher_withdrawal_senders() from public, anon, authenticated, service_role;
revoke all on function public.record_withdrawal_check(bigint, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.add_withdrawal_sender(text, text) from public, anon, authenticated, service_role;
revoke all on function public.remove_withdrawal_sender(text) from public, anon, authenticated, service_role;
revoke all on function public.block_withdrawal_address(text, text) from public, anon, authenticated, service_role;
revoke all on function public.unblock_withdrawal_address(text) from public, anon, authenticated, service_role;
revoke all on function public.set_withdrawal_user_controls(text, boolean, boolean, text, integer, text)
  from public, anon, authenticated, service_role;
revoke all on function public.admin_list_withdrawals(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_withdrawal_addresses() from public, anon, authenticated, service_role;
revoke all on function public.admin_list_withdrawal_batches() from public, anon, authenticated, service_role;
revoke all on function public.admin_withdrawal_batch_csv(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_withdrawal_controls() from public, anon, authenticated, service_role;
revoke all on function public.get_my_withdrawals() from public, anon, authenticated, service_role;

-- Signed-in users; each function checks who may do what.
grant execute on function public.review_withdrawals(bigint[], boolean, text, uuid) to authenticated;
grant execute on function public.create_withdrawal_batch(bigint[], uuid) to authenticated;
grant execute on function public.cancel_withdrawal_batch(bigint, text, uuid) to authenticated;
grant execute on function public.record_withdrawal_txids(jsonb, uuid) to authenticated;
grant execute on function public.return_withdrawal(bigint, text, uuid) to authenticated;
grant execute on function public.add_withdrawal_sender(text, text) to authenticated;
grant execute on function public.remove_withdrawal_sender(text) to authenticated;
grant execute on function public.block_withdrawal_address(text, text) to authenticated;
grant execute on function public.unblock_withdrawal_address(text) to authenticated;
grant execute on function public.set_withdrawal_user_controls(text, boolean, boolean, text, integer, text) to authenticated;
grant execute on function public.admin_list_withdrawals(text) to authenticated;
grant execute on function public.admin_list_withdrawal_addresses() to authenticated;
grant execute on function public.admin_list_withdrawal_batches() to authenticated;
grant execute on function public.admin_withdrawal_batch_csv(bigint) to authenticated;
grant execute on function public.admin_withdrawal_controls() to authenticated;
grant execute on function public.get_my_withdrawals() to authenticated;
-- The chain watcher only.
grant execute on function public.watcher_withdrawal_checks() to service_role;
grant execute on function public.watcher_withdrawal_senders() to service_role;
grant execute on function public.record_withdrawal_check(bigint, text, text, text, text, text, text, text) to service_role;
