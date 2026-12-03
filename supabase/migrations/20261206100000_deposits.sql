-- Deposits with the self-custody wallet (task 1.3).
--
-- Every user gets a permanent USDT (BEP20) address from a pool the owner generates with the
-- local wallet tool (tools/wallet) from their own seed. No key or seed is ever on a server:
-- the database only holds addresses. The chain watcher (supabase/functions/chain-watcher)
-- reads the official USDT contract, from finalized blocks, on two independent providers,
-- and calls public.record_deposit() as service_role. The database decides what happens to
-- the money:
--   credited  the full amount goes to the user's available balance at once;
--   held      it waits for an admin: an amount under the minimum, the wrong coin or
--             network, an address we do not know, an amount above the review threshold,
--             or deposits not open yet (settings still missing).
-- Money that arrived is never refused or lost: a held deposit in USDT is booked to a
-- platform suspense account (pending_deposits) until an admin releases it.
--
-- There is no gateway fee with self-custody; the fee parameter stays so another provider
-- can be added later (it would be booked as the platform's expense, gateway_fees). Network
-- gas for sweeping is paid in BNB from the owner's wallet, outside this USDT ledger.

-- The ledger gets its suspense account. The chart of accounts is a check constraint, so
-- it is replaced with the same rules plus this account.
alter table public.ledger_accounts drop constraint ledger_accounts_check1;
alter table public.ledger_accounts add constraint ledger_accounts_chart check (
  case
    when code in ('available', 'in_trades', 'pending_withdrawal', 'pending_rewards')
      then owner_id is not null and kind = 'liability' and non_negative
    when code = 'platform_revenue' then owner_id is null and kind = 'revenue' and not non_negative
    when code = 'marketing_budget' then owner_id is null and kind = 'equity' and non_negative
    when code = 'owner_capital' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'rounding' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'gateway_fees' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'pending_deposits' then owner_id is null and kind = 'liability' and non_negative
    when code in ('trading_account', 'payout_wallet') or code ~ '^custody:[a-z][a-z0-9_]*$'
      then owner_id is null and kind = 'asset' and not non_negative
    else false
  end
);

insert into public.ledger_accounts (code, kind, non_negative) values
  ('pending_deposits', 'liability', true),
  -- Every deposit address and the owner's vault: all of it is the platform's custody.
  ('custody:self', 'asset', false);

insert into public.ledger_transaction_types (key, description) values
  ('deposit', 'A deposit credited to the user in full; the gateway fee is the platform''s.'),
  ('deposit_held', 'A deposit that arrived and waits for an admin.'),
  ('deposit_release', 'A held deposit released to the user by an admin.');

insert into public.permissions (key, description) values
  ('deposits.review', 'Release held deposits to users. Needs a fresh two-factor code.');

-- The address pool. The owner's wallet tool derives addresses from the seed (BIP44, the
-- usual path for BNB Chain: m/44'/60'/0'/0/index) and imports them here; each user takes
-- the next free one, for good.
create table public.deposit_addresses (
  id bigint generated always as identity primary key,
  provider text not null check (provider in ('self')),
  -- The coin and network the address is for.
  currency text not null check (currency in ('usdt_bep20')),
  -- Where the address comes from in the owner's seed, so the tool can find its key.
  derivation_index integer not null check (derivation_index >= 0),
  -- Lowercase, so the same address can never be stored twice in two spellings.
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  -- Empty while the address waits in the pool.
  user_id uuid references public.profiles (id),
  assigned_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  unique (provider, address),
  unique (provider, derivation_index),
  unique (provider, currency, user_id),
  check ((user_id is null) = (assigned_at is null))
);

create index deposit_addresses_user_id on public.deposit_addresses (user_id);

-- One row per deposit the provider reported. The provider's payment id makes a repeated
-- notification a no-op.
create table public.deposits (
  id bigint generated always as identity primary key,
  provider text not null check (provider in ('self')),
  -- For the chain: the transaction hash and the event's index in it.
  provider_payment_id text not null check (pg_catalog.length(provider_payment_id) between 1 and 100),
  address text not null,
  -- Empty while the address is unknown.
  user_id uuid references public.profiles (id),
  currency text not null,
  -- In USDT, at most six decimals; empty for a wrong coin until an admin sets its value.
  amount numeric(20, 6) check (amount > 0),
  fee numeric(20, 6) check (fee >= 0 and fee <= amount),
  -- What the provider reported, as it reported it.
  reported_amount text not null,
  tx_hash text,
  received_at timestamptz,
  status text not null check (status in ('credited', 'held', 'released')),
  hold_reason text check (
    hold_reason in ('below_minimum', 'wrong_asset', 'unknown_address', 'review_threshold', 'deposits_closed')
  ),
  ledger_transaction_id bigint references public.ledger_transactions (id),
  release_transaction_id bigint references public.ledger_transactions (id),
  released_by uuid,
  released_at timestamptz,
  release_reason text,
  created_at timestamptz not null default pg_catalog.now(),
  unique (provider, provider_payment_id),
  check (case status
    when 'credited' then hold_reason is null and ledger_transaction_id is not null and user_id is not null
    when 'held' then hold_reason is not null and release_transaction_id is null
    when 'released' then hold_reason is not null and release_transaction_id is not null
      and user_id is not null and released_at is not null and release_reason is not null
  end)
);

create index deposits_user_id on public.deposits (user_id);
create index deposits_held on public.deposits (created_at) where status = 'held';
create index deposits_ledger_transaction_id on public.deposits (ledger_transaction_id);
create index deposits_release_transaction_id on public.deposits (release_transaction_id);

alter table public.deposit_addresses enable row level security;
alter table public.deposits enable row level security;

-- An address is only ever assigned once and never removed; a deposit changes only by being
-- released.
create function private.guard_deposit_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Deposit records are never deleted' using errcode = 'restrict_violation';
  end if;
  if tg_table_name = 'deposit_addresses' then
    if (new.id, new.provider, new.currency, new.derivation_index, new.address, new.created_at)
        is distinct from (old.id, old.provider, old.currency, old.derivation_index, old.address, old.created_at)
      or old.user_id is not null
    then
      raise exception 'A deposit address never changes owner or value' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if (new.id, new.provider, new.provider_payment_id, new.address, new.currency,
      new.reported_amount, new.tx_hash, new.received_at, new.ledger_transaction_id, new.created_at)
    is distinct from
     (old.id, old.provider, old.provider_payment_id, old.address, old.currency,
      old.reported_amount, old.tx_hash, old.received_at, old.ledger_transaction_id, old.created_at)
    or not (old.status = 'held' and new.status = 'released')
  then
    raise exception 'A deposit changes only when a held deposit is released'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.deposit_addresses
  for each row execute function private.guard_deposit_records();
create trigger guard_truncate before truncate on public.deposit_addresses
  for each statement execute function private.guard_deposit_records();
create trigger guard before update or delete on public.deposits
  for each row execute function private.guard_deposit_records();
create trigger guard_truncate before truncate on public.deposits
  for each statement execute function private.guard_deposit_records();

-- A decimal amount as the database accepts money: a string, at most six decimals. The
-- server truncates the provider's longer amounts before calling (src/lib/money).
create function private.parse_usdt(value text, what text)
returns numeric(20, 6)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if value is null or value !~ '^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$' then
    raise exception '% must be a decimal string with at most six decimals', what
      using errcode = 'invalid_parameter_value';
  end if;
  return value::numeric(20, 6);
end;
$$;

-- Imports addresses the owner's wallet tool generated, as [{"index": 0, "address":
-- "0x..."}, ...]. Run from the SQL editor (like bootstrap_owner); the admin panel gets its
-- own button later. Nothing already in the pool can be changed or imported twice.
create function private.import_deposit_addresses(p_addresses jsonb, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  imported integer;
begin
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.jsonb_typeof(p_addresses) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_addresses) = 0
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_addresses) as item
      where pg_catalog.jsonb_typeof(item -> 'index') is distinct from 'number'
        or (item ->> 'index') !~ '^(0|[1-9][0-9]{0,8})$'
        or pg_catalog.lower(item ->> 'address') !~ '^0x[0-9a-f]{40}$'
    )
  then
    raise exception 'Give a list of {"index": n, "address": "0x..."} entries'
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.deposit_addresses (provider, currency, derivation_index, address)
  select 'self', 'usdt_bep20', (item ->> 'index')::integer, pg_catalog.lower(item ->> 'address')
  from pg_catalog.jsonb_array_elements(p_addresses) as item;
  get diagnostics imported = row_count;

  perform private.audit(
    'deposit_addresses.import', 'deposit_addresses', null, null,
    pg_catalog.jsonb_build_object(
      'count', imported,
      'first_index', (select pg_catalog.min((item ->> 'index')::integer) from pg_catalog.jsonb_array_elements(p_addresses) as item),
      'last_index', (select pg_catalog.max((item ->> 'index')::integer) from pg_catalog.jsonb_array_elements(p_addresses) as item)
    ),
    p_reason
  );
  return imported;
end;
$$;

-- The caller's deposit address: the one they already have, or the next free one in the
-- pool, theirs for good. Refused while deposits are not open, so nobody sends money before
-- the platform can take it.
create function public.get_my_deposit_address()
returns table (address text, currency text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  mine public.deposit_addresses;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  perform private.require_feature('deposits');

  select * into mine from public.deposit_addresses a
  where a.provider = 'self' and a.currency = 'usdt_bep20' and a.user_id = me;
  if not found then
    -- Two users at the same moment never get the same address.
    select * into mine from public.deposit_addresses a
    where a.provider = 'self' and a.currency = 'usdt_bep20' and a.user_id is null
    order by a.derivation_index
    limit 1
    for update skip locked;
    if not found then
      raise exception 'No deposit address is available right now'
        using errcode = 'PT503', hint = 'The owner adds addresses with the wallet tool.';
    end if;
    update public.deposit_addresses set user_id = me, assigned_at = pg_catalog.now()
    where id = mine.id
    returning * into mine;
  end if;
  return query select mine.address, mine.currency;
end;
$$;

-- What the chain watcher reads and writes. Only the server calls these.
create table public.chain_scan_state (
  chain text primary key check (chain in ('bsc')),
  -- The last block fully read and recorded. Empty until the first run, which starts at
  -- the newest finalized block: nothing older is scanned.
  last_block bigint check (last_block >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);

alter table public.chain_scan_state enable row level security;

insert into public.chain_scan_state (chain) values ('bsc');

-- Every address in the pool, assigned or not: money sent to any of them is the platform's.
create function public.watcher_addresses()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select address from public.deposit_addresses where provider = 'self' order by derivation_index;
$$;

create function public.watcher_cursor()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select last_block from public.chain_scan_state where chain = 'bsc';
$$;

-- Moves the cursor from p_from to p_to, only if nobody else moved it meanwhile, so two runs
-- at once can never skip or double-read a block. Returns whether it moved.
create function public.watcher_advance(p_from bigint, p_to bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_to < p_from - 1 then
    raise exception 'The cursor only moves forward' using errcode = 'invalid_parameter_value';
  end if;
  update public.chain_scan_state
  set last_block = p_to, updated_at = pg_catalog.now()
  where chain = 'bsc'
    and (last_block = p_from - 1 or (last_block is null and p_from = p_to + 1));
  return found;
end;
$$;

-- Records a deposit the provider reported as final, and credits or holds it. Returns the
-- deposit's id. A repeated notification returns the same id and changes nothing; the same
-- payment id with different details is refused.
create function public.record_deposit(
  p_provider text,
  p_payment_id text,
  p_address text,
  p_currency text,
  p_amount text,
  p_fee text,
  p_tx_hash text default null,
  p_received_at timestamptz default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_address public.deposit_addresses;
  existing public.deposits;
  v_amount numeric(20, 6);
  v_fee numeric(20, 6);
  reason text;
  deposit_id bigint;
  transaction_id bigint;
  entries jsonb;
begin
  -- Same payment again: the same answer, or a refusal if the details changed.
  select * into existing from public.deposits d
  where d.provider = p_provider and d.provider_payment_id = p_payment_id;
  if found then
    if existing.address = p_address and existing.currency = p_currency
      and existing.reported_amount = p_amount
    then
      return existing.id;
    end if;
    raise exception 'Payment % was already recorded with other details', p_payment_id
      using errcode = 'PT409';
  end if;

  select * into owner_address from public.deposit_addresses a
  where a.provider = p_provider and a.address = pg_catalog.lower(p_address);

  -- Not in the pool, or in the pool but not given to anyone yet.
  if not found or owner_address.user_id is null then
    reason := 'unknown_address';
  elsif owner_address.currency <> p_currency then
    reason := 'wrong_asset';
  end if;

  -- The amount is known in USDT only when the coin is the one the address is for.
  if reason is null then
    v_amount := private.parse_usdt(p_amount, 'The amount');
    v_fee := private.parse_usdt(coalesce(p_fee, '0'), 'The fee');
    if v_amount <= 0 or v_fee > v_amount then
      raise exception 'The amount must be above zero and the fee cannot exceed it'
        using errcode = 'invalid_parameter_value';
    end if;
    if exists (select private.missing_settings('deposits')) then
      reason := 'deposits_closed';
    elsif v_amount < private.setting_numeric('deposits.min_amount') then
      reason := 'below_minimum';
    elsif v_amount > private.setting_numeric('aml.review_threshold') then
      reason := 'review_threshold';
    end if;

    -- Booked first, so the deposit row is written once and never changes after.
    entries := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'account', private.ledger_account('custody:' || p_provider),
        'amount', (v_amount - v_fee)::text),
      pg_catalog.jsonb_build_object(
        'account',
        case when reason is null then private.ledger_account('available', owner_address.user_id)
             else private.ledger_account('pending_deposits') end,
        'amount', (-v_amount)::text)
    );
    if v_fee > 0 then
      entries := entries || pg_catalog.jsonb_build_object(
        'account', private.ledger_account('gateway_fees'), 'amount', v_fee::text);
    end if;
    transaction_id := private.post_transaction(
      case when reason is null then 'deposit' else 'deposit_held' end,
      'deposit:' || p_provider || ':' || p_payment_id,
      entries,
      null,
      'deposit',
      p_provider || ':' || p_payment_id
    );
  end if;

  -- A wrong coin or an unknown address is recorded without booking anything: its value in
  -- USDT is not known until an admin confirms it.
  begin
    insert into public.deposits (
      provider, provider_payment_id, address, user_id, currency, amount, fee,
      reported_amount, tx_hash, received_at, status, hold_reason, ledger_transaction_id
    ) values (
      p_provider, p_payment_id, p_address, owner_address.user_id, p_currency, v_amount, v_fee,
      p_amount, p_tx_hash, p_received_at,
      case when reason is null then 'credited' else 'held' end, reason, transaction_id
    )
    returning id into deposit_id;
  exception when unique_violation then
    -- The same notification, delivered twice at the same moment: the other call won.
    select d.id into deposit_id from public.deposits d
    where d.provider = p_provider and d.provider_payment_id = p_payment_id;
  end;
  return deposit_id;
end;
$$;

-- An admin releases a held deposit to its user, with a reason and a fresh two-factor code.
-- For a wrong coin, the admin gives the USDT value that reached custody; for an unknown
-- address, the user it belongs to.
create function public.release_held_deposit(
  p_deposit_id bigint,
  p_reason text,
  p_request_id uuid,
  p_amount text default null,
  p_user_id uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  deposit public.deposits;
  released public.deposits;
  recipient uuid;
  release_amount numeric(20, 6);
  transaction_id bigint;
  source jsonb;
begin
  perform private.require_permission('deposits.review', true);
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;

  select * into deposit from public.deposits where id = p_deposit_id for update;
  if not found then
    raise exception 'Unknown deposit: %', p_deposit_id using errcode = 'no_data_found';
  end if;
  if deposit.status <> 'held' then
    raise exception 'Deposit % is not held', p_deposit_id using errcode = 'PT409';
  end if;

  recipient := coalesce(deposit.user_id, p_user_id);
  if recipient is null then
    raise exception 'Name the user this deposit belongs to' using errcode = 'invalid_parameter_value';
  end if;
  if deposit.user_id is not null and p_user_id is not null and p_user_id <> deposit.user_id then
    raise exception 'This deposit already belongs to another user' using errcode = 'invalid_parameter_value';
  end if;

  if deposit.amount is not null then
    -- Booked to suspense when it arrived; it moves to the user as it is.
    if p_amount is not null then
      raise exception 'The amount of this deposit is already known' using errcode = 'invalid_parameter_value';
    end if;
    release_amount := deposit.amount;
    source := pg_catalog.jsonb_build_object(
      'account', private.ledger_account('pending_deposits'), 'amount', release_amount::text);
  else
    -- Nothing booked yet: the value that reached custody, as the admin confirmed it.
    release_amount := private.parse_usdt(p_amount, 'The amount');
    if release_amount <= 0 then
      raise exception 'The amount must be above zero' using errcode = 'invalid_parameter_value';
    end if;
    source := pg_catalog.jsonb_build_object(
      'account', private.ledger_account('custody:' || deposit.provider), 'amount', release_amount::text);
  end if;

  transaction_id := private.post_transaction(
    'deposit_release',
    'deposit-release:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      source,
      pg_catalog.jsonb_build_object(
        'account', private.ledger_account('available', recipient), 'amount', (-release_amount)::text)
    ),
    p_reason,
    'deposit',
    deposit.provider || ':' || deposit.provider_payment_id
  );

  update public.deposits
  set status = 'released', user_id = recipient, amount = release_amount,
    release_transaction_id = transaction_id, released_by = auth.uid(),
    released_at = pg_catalog.now(), release_reason = p_reason
  where id = deposit.id
  returning * into released;

  perform private.audit(
    'deposit.release', 'deposit', deposit.id::text,
    pg_catalog.to_jsonb(deposit), pg_catalog.to_jsonb(released), p_reason
  );
  return transaction_id;
end;
$$;

-- Credited only from finalized blocks (approved 2026-12-04), so a number of confirmations
-- is no longer needed to open deposits.
delete from public.feature_requirements
where feature = 'deposits' and setting_key = 'deposits.confirmations';

-- No gateway with self-custody: the fee is zero from now on.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('deposits.gateway_fee', '"0"', pg_catalog.now(),
  'Self-custody wallet replaces NOWPayments (owner, 2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000002');

revoke all on function private.guard_deposit_records() from public, anon, authenticated, service_role;
revoke all on function private.parse_usdt(text, text) from public, anon, authenticated, service_role;
revoke all on function private.import_deposit_addresses(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.get_my_deposit_address() from public, anon, authenticated, service_role;
revoke all on function public.watcher_addresses() from public, anon, authenticated, service_role;
revoke all on function public.watcher_cursor() from public, anon, authenticated, service_role;
revoke all on function public.watcher_advance(bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.release_held_deposit(bigint, text, uuid, text, uuid) from public, anon, authenticated, service_role;
-- The chain watcher.
grant execute on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.watcher_addresses() to service_role;
grant execute on function public.watcher_cursor() to service_role;
grant execute on function public.watcher_advance(bigint, bigint) to service_role;
-- Users, for their own address only.
grant execute on function public.get_my_deposit_address() to authenticated;
-- Admins; the function checks the permission and the fresh code itself.
grant execute on function public.release_held_deposit(bigint, text, uuid, text, uuid) to authenticated;
