-- The double-entry ledger (task 1.2). Every movement of money is one transaction whose
-- entries sum to exactly zero. Nothing here moves money yet: later tasks (deposits,
-- trades, withdrawals) post through private.post_transaction().
--
-- Signs: an entry's amount is positive for a debit and negative for a credit. Each
-- account keeps its balance on its "normal" side, so balances read naturally:
--   debit-normal  (asset, expense):               balance = sum of amounts
--   credit-normal (liability, equity, revenue):    balance = minus the sum of amounts
-- A user's 100 USDT is a liability of the platform: balance 100, entries summing to -100.
--
-- Approved by the owner (2026-12-03): balances stored on the account and updated in the
-- same transaction as the entries, checked against the entries; user accounts and the
-- marketing budget never go below zero; USDT only; one custody account per provider.

create table public.ledger_accounts (
  id bigint generated always as identity primary key,
  code text not null,
  -- Set for a user's own accounts, empty for the platform's.
  owner_id uuid references public.profiles (id),
  kind text not null check (kind in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  non_negative boolean not null,
  balance numeric(20, 6) not null default 0,
  created_at timestamptz not null default pg_catalog.now(),
  unique nulls not distinct (code, owner_id),
  check (not non_negative or balance >= 0),
  -- The chart of accounts. A new account type needs a migration, never a click.
  check (
    case
      when code in ('available', 'in_trades', 'pending_withdrawal', 'pending_rewards')
        then owner_id is not null and kind = 'liability' and non_negative
      when code = 'platform_revenue' then owner_id is null and kind = 'revenue' and not non_negative
      when code = 'marketing_budget' then owner_id is null and kind = 'equity' and non_negative
      when code = 'owner_capital' then owner_id is null and kind = 'equity' and not non_negative
      when code = 'rounding' then owner_id is null and kind = 'equity' and not non_negative
      when code = 'gateway_fees' then owner_id is null and kind = 'expense' and not non_negative
      when code in ('trading_account', 'payout_wallet') or code ~ '^custody:[a-z][a-z0-9_]*$'
        then owner_id is null and kind = 'asset' and not non_negative
      else false
    end
  )
);

-- What each kind of movement is called. Later tasks add their own types in migrations.
create table public.ledger_transaction_types (
  key text primary key check (key ~ '^[a-z][a-z_]*$'),
  description text not null
);

create table public.ledger_transactions (
  id bigint generated always as identity primary key,
  type text not null references public.ledger_transaction_types (key),
  -- Every caller names its request, so a request delivered twice is posted once.
  idempotency_key text not null unique check (pg_catalog.length(idempotency_key) between 8 and 200),
  -- What the request contained, to tell a true repeat from a different request that
  -- reuses a key.
  fingerprint bytea not null,
  reason text,
  reference_type text,
  reference_id text,
  -- A correction names the transaction it corrects; the original is never changed.
  corrects_id bigint references public.ledger_transactions (id),
  created_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  check ((reference_type is null) = (reference_id is null)),
  check (
    (type = 'correction') = (corrects_id is not null)
    and (type <> 'correction' or coalesce(pg_catalog.char_length(pg_catalog.btrim(reason)), 0) >= 3)
  )
);

create table public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id bigint not null references public.ledger_transactions (id),
  account_id bigint not null references public.ledger_accounts (id),
  amount numeric(20, 6) not null check (amount <> 0),
  unique (transaction_id, account_id)
);

create index ledger_accounts_owner_id on public.ledger_accounts (owner_id);
create index ledger_transactions_corrects_id on public.ledger_transactions (corrects_id);
create index ledger_transactions_reference on public.ledger_transactions (reference_type, reference_id);
create index ledger_transactions_type on public.ledger_transactions (type);
create index ledger_entries_account_id on public.ledger_entries (account_id);

alter table public.ledger_accounts enable row level security;
alter table public.ledger_transaction_types enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;

-- Adding or changing a transaction type is an admin action.
create trigger audit after insert or update or delete on public.ledger_transaction_types
  for each row execute function private.audit_row_change('key');

-- +1 for debit-normal kinds, -1 for credit-normal ones.
create function private.ledger_sign(kind text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when kind in ('asset', 'expense') then 1 else -1 end;
$$;

-- Entries and transactions are written only by post_transaction(), which sets this flag
-- for the length of its own work.
create function private.ledger_is_posting()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(pg_catalog.current_setting('app.ledger_posting', true), '') = 'on';
$$;

create function private.ledger_guard_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not private.ledger_is_posting() then
      raise exception 'The ledger is written only through post_transaction()'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;
  raise exception 'The ledger is append-only; correct a transaction with a new one'
    using errcode = 'restrict_violation';
end;
$$;

create trigger guard before insert or update or delete on public.ledger_transactions
  for each row execute function private.ledger_guard_history();
create trigger guard_truncate before truncate on public.ledger_transactions
  for each statement execute function private.ledger_guard_history();
create trigger guard before insert or update or delete on public.ledger_entries
  for each row execute function private.ledger_guard_history();
create trigger guard_truncate before truncate on public.ledger_entries
  for each statement execute function private.ledger_guard_history();

-- An account never changes what it is, is never deleted, and its balance moves only with
-- posted entries.
create function private.ledger_guard_account()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Ledger accounts are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.code, new.owner_id, new.kind, new.non_negative, new.created_at)
    is distinct from (old.id, old.code, old.owner_id, old.kind, old.non_negative, old.created_at)
  then
    raise exception 'A ledger account never changes what it is' using errcode = 'restrict_violation';
  end if;
  if new.balance is distinct from old.balance and not private.ledger_is_posting() then
    raise exception 'A balance changes only with posted entries' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.ledger_accounts
  for each row execute function private.ledger_guard_account();
create trigger guard_truncate before truncate on public.ledger_accounts
  for each statement execute function private.ledger_guard_account();

-- Checked when the database transaction commits, whoever wrote the entries: every ledger
-- transaction has at least two entries and sums to exactly zero.
create function private.ledger_check_balanced()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  total numeric;
  lines integer;
begin
  select pg_catalog.sum(amount), pg_catalog.count(*) into total, lines
  from public.ledger_entries where transaction_id = new.transaction_id;
  if lines < 2 or total <> 0 then
    raise exception 'Ledger transaction % does not balance (% entries, sum %)',
      new.transaction_id, lines, total
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger balanced after insert on public.ledger_entries
  deferrable initially deferred
  for each row execute function private.ledger_check_balanced();

-- The platform's accounts.
insert into public.ledger_accounts (code, kind, non_negative) values
  ('platform_revenue', 'revenue', false),
  ('marketing_budget', 'equity', true),
  ('owner_capital', 'equity', false),
  ('rounding', 'equity', false),
  ('gateway_fees', 'expense', false),
  ('trading_account', 'asset', false),
  ('payout_wallet', 'asset', false),
  ('custody:nowpayments', 'asset', false);

-- Every account gets its four balances when its profile is created.
create function private.create_user_ledger_accounts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ledger_accounts (code, owner_id, kind, non_negative)
  select code, new.id, 'liability', true
  from unnest(array['available', 'in_trades', 'pending_withdrawal', 'pending_rewards']) as code;
  return null;
end;
$$;

create trigger create_ledger_accounts after insert on public.profiles
  for each row execute function private.create_user_ledger_accounts();

insert into public.ledger_accounts (code, owner_id, kind, non_negative)
select code, p.id, 'liability', true
from public.profiles p
cross join unnest(array['available', 'in_trades', 'pending_withdrawal', 'pending_rewards']) as code;

insert into public.ledger_transaction_types (key, description) values
  ('capital_injection', 'The owner puts money into the platform.'),
  ('marketing_funding', 'Owner capital set aside for rewards and challenges.'),
  ('correction', 'Fixes an earlier transaction; the original stays as it was.');

-- The account of a user, or of the platform when owner is null.
create function private.ledger_account(code text, owner uuid default null)
returns bigint
language sql
stable
set search_path = ''
as $$
  select a.id from public.ledger_accounts a
  where a.code = ledger_account.code and a.owner_id is not distinct from ledger_account.owner;
$$;

-- Posts one transaction and returns its id. p_entries is a JSON array of
-- {"account": <account id>, "amount": "<decimal as a string>"}: strings, so no number
-- ever passes through a floating-point type on its way here. Amounts have at most six
-- decimals; nothing is rounded.
--
-- Repeating a request with the same idempotency key returns the first transaction and
-- posts nothing; the same key with a different request is refused.
create function private.post_transaction(
  p_type text,
  p_idempotency_key text,
  p_entries jsonb,
  p_reason text default null,
  p_reference_type text default null,
  p_reference_id text default null,
  p_corrects bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry jsonb;
  lines jsonb := '[]'::jsonb;
  total numeric(20, 6) := 0;
  entry_amount numeric(20, 6);
  entry_account bigint;
  print bytea;
  existing public.ledger_transactions;
  new_id bigint;
  overdrawn text;
begin
  if pg_catalog.jsonb_typeof(p_entries) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_entries) < 2
  then
    raise exception 'A transaction needs at least two entries' using errcode = 'invalid_parameter_value';
  end if;

  for entry in select value from pg_catalog.jsonb_array_elements(p_entries) loop
    if pg_catalog.jsonb_typeof(entry -> 'account') is distinct from 'number'
      or pg_catalog.jsonb_typeof(entry -> 'amount') is distinct from 'string'
      or (entry ->> 'amount') !~ '^-?[0-9]{1,14}(\.[0-9]{1,6})?$'
    then
      raise exception 'Each entry needs an account id and an amount written as a decimal string with at most six decimals'
        using errcode = 'invalid_parameter_value';
    end if;
    entry_account := (entry ->> 'account')::bigint;
    entry_amount := (entry ->> 'amount')::numeric(20, 6);
    if entry_amount = 0 then
      raise exception 'An entry cannot be zero' using errcode = 'invalid_parameter_value';
    end if;
    if not exists (select 1 from public.ledger_accounts a where a.id = entry_account) then
      raise exception 'Unknown ledger account: %', entry_account using errcode = 'invalid_parameter_value';
    end if;
    if lines @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account', entry_account)) then
      raise exception 'Account % appears twice; combine its entries', entry_account
        using errcode = 'invalid_parameter_value';
    end if;
    lines := lines || pg_catalog.jsonb_build_object('account', entry_account, 'amount', entry_amount::text);
    total := total + entry_amount;
  end loop;

  if total <> 0 then
    raise exception 'The entries must sum to zero (they sum to %)', total
      using errcode = 'invalid_parameter_value';
  end if;

  select pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    p_type,
    (select pg_catalog.jsonb_agg(line order by (line ->> 'account')::bigint)
     from pg_catalog.jsonb_array_elements(lines) as line),
    p_reason, p_reference_type, p_reference_id, p_corrects
  )::text, 'UTF8')) into print;

  perform pg_catalog.set_config('app.ledger_posting', 'on', true);
  begin
    insert into public.ledger_transactions (
      type, idempotency_key, fingerprint, reason, reference_type, reference_id,
      corrects_id, created_by
    ) values (
      p_type, p_idempotency_key, print, p_reason, p_reference_type, p_reference_id,
      p_corrects, auth.uid()
    )
    returning id into new_id;
  exception when unique_violation then
    perform pg_catalog.set_config('app.ledger_posting', 'off', true);
    select * into existing from public.ledger_transactions t
    where t.idempotency_key = p_idempotency_key;
    if existing.fingerprint = print then
      return existing.id;
    end if;
    raise exception 'Idempotency key % was already used for a different request', p_idempotency_key
      using errcode = 'PT409';
  end;

  -- Locks in a fixed order, so two transactions on the same accounts never deadlock.
  perform 1 from public.ledger_accounts a
  where a.id in (select (line ->> 'account')::bigint from pg_catalog.jsonb_array_elements(lines) as line)
  order by a.id
  for update;

  -- Checked before writing, with the balances just locked, so the answer is final.
  select pg_catalog.string_agg(a.id::text, ', ' order by a.id) into overdrawn
  from public.ledger_accounts a
  join pg_catalog.jsonb_array_elements(lines) as line on a.id = (line ->> 'account')::bigint
  where a.non_negative
    and a.balance + private.ledger_sign(a.kind) * (line ->> 'amount')::numeric(20, 6) < 0;
  if overdrawn is not null then
    raise exception 'Not enough balance in account %', overdrawn using errcode = 'check_violation';
  end if;

  insert into public.ledger_entries (transaction_id, account_id, amount)
  select new_id, (line ->> 'account')::bigint, (line ->> 'amount')::numeric(20, 6)
  from pg_catalog.jsonb_array_elements(lines) as line;

  update public.ledger_accounts a
  set balance = a.balance + private.ledger_sign(a.kind) * (line ->> 'amount')::numeric(20, 6)
  from pg_catalog.jsonb_array_elements(lines) as line
  where a.id = (line ->> 'account')::bigint;

  perform pg_catalog.set_config('app.ledger_posting', 'off', true);
  return new_id;
end;
$$;

-- Everything that should never be true of the ledger. Empty means healthy. The tests run
-- it after every financial test; a daily job will run it too.
create function private.ledger_problems()
returns table (problem text)
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('transaction %s has %s entries and sums to %s', t.id, pg_catalog.count(e.id), coalesce(pg_catalog.sum(e.amount), 0))
  from public.ledger_transactions t
  left join public.ledger_entries e on e.transaction_id = t.id
  group by t.id
  having pg_catalog.count(e.id) < 2 or coalesce(pg_catalog.sum(e.amount), 0) <> 0
  union all
  select pg_catalog.format('account %s holds %s but its entries add up to %s', a.id, a.balance, s.total)
  from public.ledger_accounts a
  cross join lateral (
    select private.ledger_sign(a.kind) * coalesce(pg_catalog.sum(e.amount), 0) as total
    from public.ledger_entries e where e.account_id = a.id
  ) s
  where a.balance <> s.total
  union all
  select pg_catalog.format('account %s is below zero (%s)', a.id, a.balance)
  from public.ledger_accounts a
  where a.non_negative and a.balance < 0
  union all
  select pg_catalog.format('all entries together sum to %s', pg_catalog.sum(e.amount))
  from public.ledger_entries e
  having pg_catalog.sum(e.amount) <> 0;
$$;

-- The caller's own balances, for the wallet (task 1.4). Amounts are text, so they reach
-- the browser exactly. The total leaves out pending rewards, which cannot be withdrawn yet.
create function public.get_my_balances()
returns table (
  available text,
  in_trades text,
  pending_withdrawal text,
  pending_rewards text,
  total text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select
    b.available::text, b.in_trades::text, b.pending_withdrawal::text, b.pending_rewards::text,
    (b.available + b.in_trades + b.pending_withdrawal)::numeric(20, 6)::text
  from (
    select
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'available'), 0)::numeric(20, 6) as available,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_trades'), 0)::numeric(20, 6) as in_trades,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_withdrawal'), 0)::numeric(20, 6) as pending_withdrawal,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_rewards'), 0)::numeric(20, 6) as pending_rewards
    from public.ledger_accounts a
    where a.owner_id = me
  ) b;
end;
$$;

revoke all on function private.ledger_sign(text) from public, anon, authenticated, service_role;
revoke all on function private.ledger_is_posting() from public, anon, authenticated, service_role;
revoke all on function private.ledger_guard_history() from public, anon, authenticated, service_role;
revoke all on function private.ledger_guard_account() from public, anon, authenticated, service_role;
revoke all on function private.ledger_check_balanced() from public, anon, authenticated, service_role;
revoke all on function private.create_user_ledger_accounts() from public, anon, authenticated, service_role;
revoke all on function private.ledger_account(text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.post_transaction(text, text, jsonb, text, text, text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.ledger_problems() from public, anon, authenticated, service_role;
revoke all on function public.get_my_balances() from public, anon, authenticated, service_role;
grant execute on function public.get_my_balances() to authenticated;
