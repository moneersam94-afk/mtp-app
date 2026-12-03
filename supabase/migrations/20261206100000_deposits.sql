-- Deposits, the part that does not depend on the payment provider (task 1.3, first part).
--
-- The provider tells us that money arrived at one of our addresses. The server checks the
-- provider's signature, then calls private.record_deposit() through the API as
-- service_role. The database decides what happens to the money:
--   credited  the full amount goes to the user's available balance at once;
--   held      it waits for an admin: an amount under the minimum, the wrong coin or
--             network, an address we do not know, an amount above the review threshold,
--             or deposits not open yet (settings still missing).
-- Money that arrived is never refused or lost: a held deposit in USDT is booked to a
-- platform suspense account (pending_deposits) until an admin releases it.
--
-- The platform pays the gateway fee: the user is credited the full amount, and the fee is
-- booked as the platform's expense (gateway_fees).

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

insert into public.ledger_accounts (code, kind, non_negative)
values ('pending_deposits', 'liability', true);

insert into public.ledger_transaction_types (key, description) values
  ('deposit', 'A deposit credited to the user in full; the gateway fee is the platform''s.'),
  ('deposit_held', 'A deposit that arrived and waits for an admin.'),
  ('deposit_release', 'A held deposit released to the user by an admin.');

insert into public.permissions (key, description) values
  ('deposits.review', 'Release held deposits to users. Needs a fresh two-factor code.');

-- Which address belongs to which user, at which provider, for which coin and network.
create table public.deposit_addresses (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  provider text not null check (provider in ('nowpayments')),
  -- The provider's code for the coin on its network, for example usdtbsc.
  currency text not null check (currency ~ '^[a-z0-9]{2,20}$'),
  address text not null check (pg_catalog.length(address) between 10 and 200 and address !~ '\s'),
  -- The provider's own id for this address or account, when it has one.
  provider_reference text,
  created_at timestamptz not null default pg_catalog.now(),
  unique (provider, address)
);

create index deposit_addresses_user_id on public.deposit_addresses (user_id);

-- One row per deposit the provider reported. The provider's payment id makes a repeated
-- notification a no-op.
create table public.deposits (
  id bigint generated always as identity primary key,
  provider text not null check (provider in ('nowpayments')),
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

-- Addresses are never reassigned or removed; a deposit changes only by being released.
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
    raise exception 'A deposit address never changes owner or value' using errcode = 'restrict_violation';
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

-- Links an address the provider created to its user. Repeating the same link is a no-op;
-- an address already linked to someone else is refused.
create function public.register_deposit_address(
  p_user_id uuid,
  p_provider text,
  p_currency text,
  p_address text,
  p_provider_reference text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.deposit_addresses;
  new_id bigint;
begin
  select * into existing from public.deposit_addresses
  where provider = p_provider and address = p_address;
  if found then
    if existing.user_id = p_user_id and existing.currency = p_currency then
      return existing.id;
    end if;
    raise exception 'Address % is already linked to another account or coin', p_address
      using errcode = 'PT409';
  end if;
  insert into public.deposit_addresses (user_id, provider, currency, address, provider_reference)
  values (p_user_id, p_provider, p_currency, p_address, p_provider_reference)
  returning id into new_id;
  return new_id;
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
  where a.provider = p_provider and a.address = p_address;

  if not found then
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

revoke all on function private.guard_deposit_records() from public, anon, authenticated, service_role;
revoke all on function private.parse_usdt(text, text) from public, anon, authenticated, service_role;
revoke all on function public.register_deposit_address(uuid, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.release_held_deposit(bigint, text, uuid, text, uuid) from public, anon, authenticated, service_role;
-- The server, after checking the provider's signature.
grant execute on function public.register_deposit_address(uuid, text, text, text, text) to service_role;
grant execute on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) to service_role;
-- Admins; the function checks the permission and the fresh code itself.
grant execute on function public.release_held_deposit(bigint, text, uuid, text, uuid) to authenticated;
