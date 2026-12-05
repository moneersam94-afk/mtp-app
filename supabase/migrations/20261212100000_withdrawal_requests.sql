-- Task 1.8a: withdrawal requests, the subscriber's side. Decisions approved by the owner
-- (2026-12-04):
--  1. Approved identity (KYC) is required. Task 1.9 builds the review; until then nobody is
--     approved, so withdrawals stay closed for everyone.
--  2. Every request and every address change is confirmed with a six-digit code sent by
--     email. The code is written to the notification outbox now and delivered by task 1.10.
--     It stays valid 15 minutes and allows 5 tries.
--  3. The first withdrawal address also needs the admin's approval. After a change is
--     approved, withdrawals stay frozen for 48 hours.
--  4. Per user and per UTC calendar day: at most 10,000 USDT and 3 requests, counted on the
--     amount requested. Cancelled and rejected requests do not count. At most 5 requests
--     (withdrawals and address changes together) per hour.
--  5. The fee percent is fixed when the request is made and cut toward zero at 6 decimals.
--     It is booked to platform revenue only when the money is sent (task 1.8b).
--  6. The user can cancel until the admin approves.
-- A request moves the whole amount from available to pending_withdrawal at once, so the
-- money cannot be spent twice while the email code is on its way.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('withdrawals.email_code_ttl', 'withdrawals', 'duration', null, null, null, false, false,
    'How long the email code that confirms a withdrawal or an address change stays valid.'),
  ('withdrawals.email_code_attempts', 'withdrawals', 'integer', 'count', 1, null, false, false,
    'Wrong email codes allowed before the request is cancelled.');

insert into public.feature_requirements (feature, setting_key) values
  ('withdrawals', 'withdrawals.email_code_ttl'),
  ('withdrawals', 'withdrawals.email_code_attempts'),
  -- Money must be able to leave before it can come in (as in task 0.5).
  ('deposits', 'withdrawals.email_code_ttl'),
  ('deposits', 'withdrawals.email_code_attempts');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('withdrawals.daily_amount_limit', '"10000"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000018'),
  ('withdrawals.daily_count_limit', '"3"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000019'),
  ('withdrawals.address_change_freeze', '"PT48H"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000020'),
  ('security.withdrawal_request_attempts', '"5"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000021'),
  ('security.withdrawal_request_window', '"PT1H"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000022'),
  ('withdrawals.email_code_ttl', '"PT15M"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000023'),
  ('withdrawals.email_code_attempts', '"5"', pg_catalog.now(),
    'Approved by the owner with the task 1.8 plan (2026-12-04)', '3a0e5f0c-0000-4000-8000-000000000024');

insert into public.permissions (key, description) values
  ('withdrawals.manage', 'Review withdrawal addresses and withdrawals. Approving needs a fresh two-factor code.');

-- Holding a withdrawal and giving it back: moves between a user's own balances.
insert into public.ledger_transaction_types (key, description, category) values
  ('withdrawal_hold', 'A withdrawal request: from available to pending withdrawal.', 'withdrawal'),
  ('withdrawal_release', 'A cancelled or rejected withdrawal: back to available.', 'withdrawal');

-- Identity ------------------------------------------------------------------------------

-- Where each user stands with identity verification. Task 1.9 adds the documents and the
-- review; a user without a row is unverified.
create table public.kyc_status (
  user_id uuid primary key references public.profiles (id),
  status text not null check (status in ('unverified', 'in_review', 'approved', 'rejected')),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.kyc_status enable row level security;

create function private.kyc_approved(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.kyc_status k where k.user_id = p_user and k.status = 'approved');
$$;

-- Tables --------------------------------------------------------------------------------

-- The address a user withdraws to, and every request to set or change it.
create table public.withdrawal_addresses (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  -- Lowercase, like deposit addresses.
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  status text not null default 'awaiting_email'
    check (status in ('awaiting_email', 'pending_review', 'approved', 'rejected', 'cancelled', 'replaced')),
  -- False for the user's first address: no freeze after it is approved.
  is_change boolean not null,
  request_id uuid not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  email_confirmed_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id),
  review_request_id uuid unique,
  review_reason text check (char_length(review_reason) <= 500),
  -- Withdrawals wait until then after an approved change.
  frozen_until timestamptz,
  check ((status in ('approved', 'rejected', 'replaced')) = (reviewed_at is not null)),
  check (status <> 'rejected' or char_length(btrim(review_reason)) >= 3)
);
alter table public.withdrawal_addresses enable row level security;
create unique index withdrawal_addresses_one_approved on public.withdrawal_addresses (user_id)
  where status = 'approved';
create unique index withdrawal_addresses_one_open on public.withdrawal_addresses (user_id)
  where status in ('awaiting_email', 'pending_review');
create index withdrawal_addresses_address on public.withdrawal_addresses (address);

-- Addresses nobody may withdraw to. Kept by the admin (task 1.8b).
create table public.blocked_withdrawal_addresses (
  address text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.blocked_withdrawal_addresses enable row level security;

-- What the admin set for one user (task 1.8b): a pause, a locked address, own limits.
create table public.withdrawal_user_controls (
  user_id uuid primary key references public.profiles (id),
  paused boolean not null default false,
  address_locked boolean not null default false,
  -- Null means the platform's limit.
  daily_amount_limit numeric(20, 6) check (daily_amount_limit >= 0),
  daily_count_limit integer check (daily_count_limit >= 0),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.withdrawal_user_controls enable row level security;

create table public.withdrawals (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  address_id bigint not null references public.withdrawal_addresses (id),
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  -- What leaves the user's balance; the fee comes out of it, the rest is sent.
  amount numeric(20, 6) not null check (amount > 0),
  fee_percent numeric not null check (fee_percent >= 0 and fee_percent <= 100),
  fee numeric(20, 6) not null check (fee >= 0 and fee < amount),
  net numeric(20, 6) not null,
  status text not null default 'awaiting_email'
    check (status in ('awaiting_email', 'pending', 'approved', 'in_batch', 'broadcast', 'sent', 'cancelled', 'rejected')),
  request_id uuid not null unique,
  hold_transaction_id bigint not null references public.ledger_transactions (id),
  release_transaction_id bigint references public.ledger_transactions (id),
  created_at timestamptz not null default pg_catalog.now(),
  email_confirmed_at timestamptz,
  finished_at timestamptz,
  -- Why it was cancelled (the user, an expired code) or rejected.
  end_reason text check (char_length(end_reason) <= 500),
  check (net = amount - fee),
  check ((status in ('cancelled', 'rejected')) = (release_transaction_id is not null)),
  check ((status in ('cancelled', 'rejected', 'sent')) = (finished_at is not null))
);
alter table public.withdrawals enable row level security;
create index withdrawals_user_day on public.withdrawals (user_id, created_at);
create index withdrawals_open on public.withdrawals (status) where status not in ('cancelled', 'rejected', 'sent');

-- An email code for a request. Only its hash is kept here; the code itself goes to the
-- outbox for the email.
create table public.email_challenges (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  purpose text not null check (purpose in ('withdrawal', 'withdrawal_address')),
  target_id bigint not null,
  code_hash bytea not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0),
  confirmed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  unique (purpose, target_id)
);
alter table public.email_challenges enable row level security;

-- Nothing here is ever deleted; a request only moves forward.
create function private.guard_withdrawal_records()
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
    if new.status is distinct from old.status and not (
      (old.status = 'awaiting_email' and new.status in ('pending', 'cancelled'))
      or (old.status = 'pending' and new.status = 'cancelled')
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
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.withdrawals
  for each row execute function private.guard_withdrawal_records();
create trigger guard_truncate before truncate on public.withdrawals
  for each statement execute function private.guard_withdrawal_records();
create trigger guard before update or delete on public.withdrawal_addresses
  for each row execute function private.guard_withdrawal_records();
create trigger guard_truncate before truncate on public.withdrawal_addresses
  for each statement execute function private.guard_withdrawal_records();
create trigger guard before update or delete on public.email_challenges
  for each row execute function private.guard_withdrawal_records();
create trigger guard_truncate before truncate on public.email_challenges
  for each statement execute function private.guard_withdrawal_records();

-- Every change to the admin's lists is in the audit log.
create trigger audit after insert or update or delete on public.blocked_withdrawal_addresses
  for each row execute function private.audit_row_change('address');
create trigger audit after insert or update or delete on public.withdrawal_user_controls
  for each row execute function private.audit_row_change('user_id');

-- Helpers -------------------------------------------------------------------------------

-- Raises unless the signed-in user passed a two-factor code within the last few minutes.
create function private.require_fresh_code()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  age bigint := private.seconds_since_totp();
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or age is null or age < -60 or age > private.totp_validity_seconds()
  then
    raise exception 'A fresh two-factor code is required'
      using errcode = 'insufficient_privilege', hint = 'fresh_code';
  end if;
  return me;
end;
$$;

-- An address as typed: 0x and 40 hex digits, in any case. Returned lowercase.
create function private.parse_address(p_address text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  address text := pg_catalog.lower(pg_catalog.btrim(p_address));
begin
  if address is null or address !~ '^0x[0-9a-f]{40}$' then
    raise exception 'An address is 0x followed by 40 hexadecimal characters'
      using errcode = 'invalid_parameter_value', hint = 'address_format';
  end if;
  if address = '0x0000000000000000000000000000000000000000' then
    raise exception 'This address burns what is sent to it' using errcode = 'invalid_parameter_value', hint = 'address_refused';
  end if;
  -- The USDT contract itself: tokens sent to it are lost.
  if address = '0x55d398326f99059ff775485246999027b3197955' then
    raise exception 'This is the USDT contract, not a wallet' using errcode = 'invalid_parameter_value', hint = 'address_refused';
  end if;
  return address;
end;
$$;

-- Refuses an address that is blocked or belongs to the platform's deposit pool.
create function private.check_address_allowed(p_address text)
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
end;
$$;

-- At most so many requests per window, withdrawals and address changes together.
create function private.check_request_rate(p_user uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Read first: a setting call inside the query would be run by the planner, too.
  since timestamptz := pg_catalog.now() - private.setting_duration('security.withdrawal_request_window');
  allowed numeric := private.setting_numeric('security.withdrawal_request_attempts');
  made bigint;
begin
  select (select count(*) from public.withdrawals w where w.user_id = p_user and w.created_at > since)
    + (select count(*) from public.withdrawal_addresses a where a.user_id = p_user and a.created_at > since)
  into made;
  if made >= allowed then
    raise exception 'Too many requests. Try again later.' using errcode = 'PT429', hint = 'too_many_requests';
  end if;
end;
$$;

-- A new six-digit code for a request. Writes its hash and puts the code in the outbox.
create function private.new_email_challenge(p_user uuid, p_purpose text, p_target bigint)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 32 random bits from the strong generator behind gen_random_uuid, as six digits.
  code text := pg_catalog.lpad(
    (('x' || pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint
      % 1000000)::text, 6, '0');
  expires timestamptz := pg_catalog.now() + private.setting_duration('withdrawals.email_code_ttl');
  challenge_id bigint;
begin
  insert into public.email_challenges (user_id, purpose, target_id, code_hash, expires_at)
  values (p_user, p_purpose, p_target, private.email_code_hash(p_purpose, p_target, code), expires)
  returning id into challenge_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'security.email_code',
    pg_catalog.jsonb_build_object('purpose', p_purpose, 'code', code, 'expires_at', expires),
    'email-code:' || challenge_id::text);
  return expires;
end;
$$;

create function private.email_code_hash(p_purpose text, p_target bigint, p_code text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.sha256(pg_catalog.convert_to(p_purpose || ':' || p_target::text || ':' || p_code, 'UTF8'));
$$;

-- Gives a held withdrawal back to available and ends it.
create function private.end_withdrawal(p_withdrawal public.withdrawals, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  released bigint;
begin
  released := private.post_transaction(
    'withdrawal_release',
    'withdrawal-release:' || p_withdrawal.id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', p_withdrawal.user_id),
        'amount', p_withdrawal.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_withdrawal.user_id),
        'amount', (-p_withdrawal.amount)::text)
    ),
    p_reason, 'withdrawal', p_withdrawal.id::text
  );
  update public.withdrawals
  set status = p_status, release_transaction_id = released, finished_at = pg_catalog.now(),
    end_reason = p_reason
  where id = p_withdrawal.id;
end;
$$;

-- The user's daily limits: their own when the admin set one, else the platform's. Null
-- means unlimited.
create function private.withdrawal_daily_limits(p_user uuid, out amount_limit numeric, out count_limit integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  controls public.withdrawal_user_controls;
begin
  select * into controls from public.withdrawal_user_controls c where c.user_id = p_user;
  amount_limit := controls.daily_amount_limit;
  count_limit := controls.daily_count_limit;
  if amount_limit is null and not private.setting_is_unlimited('withdrawals.daily_amount_limit') then
    amount_limit := private.setting_numeric('withdrawals.daily_amount_limit');
  end if;
  if count_limit is null and not private.setting_is_unlimited('withdrawals.daily_count_limit') then
    count_limit := private.setting_numeric('withdrawals.daily_count_limit')::integer;
  end if;
end;
$$;

-- What the user has requested today (UTC), cancelled and rejected requests left out.
create function private.withdrawn_today(p_user uuid, out amount numeric, out requests integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
begin
  select coalesce(sum(w.amount), 0), count(*)::integer into amount, requests
  from public.withdrawals w
  where w.user_id = p_user and w.created_at >= day_start and w.status not in ('cancelled', 'rejected');
end;
$$;

-- The fee on an amount at the given percent, cut toward zero at six decimals.
create function private.withdrawal_fee(p_amount numeric, p_percent numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.trunc(p_amount * p_percent / 100, 6);
$$;

-- Ends requests whose email code ran out: every minute, and before reading them.
create function private.expire_email_requests()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.withdrawals;
  ended integer := 0;
begin
  for w in
    select x.* from public.withdrawals x
    join public.email_challenges c on c.purpose = 'withdrawal' and c.target_id = x.id
    where x.status = 'awaiting_email' and c.expires_at <= pg_catalog.now()
    order by x.id
    for update of x skip locked
  loop
    perform private.end_withdrawal(w, 'cancelled', 'The email code expired');
    ended := ended + 1;
  end loop;

  update public.withdrawal_addresses a set status = 'cancelled'
  from public.email_challenges c
  where c.purpose = 'withdrawal_address' and c.target_id = a.id
    and a.status = 'awaiting_email' and c.expires_at <= pg_catalog.now();
  return ended;
end;
$$;

-- Addresses ------------------------------------------------------------------------------

-- Asks to set or change the withdrawal address. Needs a fresh two-factor code; the email
-- code and then the admin's approval follow. Returns the request's id; the same request id
-- returns the same request.
create function public.request_withdrawal_address(p_address text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_fresh_code();
  address text;
  seen public.withdrawal_addresses;
  current_address text;
  new_id bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.withdrawal_addresses a where a.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('withdrawals');
  address := private.parse_address(p_address);
  perform 1 from public.profiles where id = me for update;
  perform private.check_request_rate(me);
  perform private.expire_email_requests();

  if exists (select 1 from public.withdrawal_user_controls c where c.user_id = me and c.address_locked) then
    raise exception 'Your withdrawal address is locked. Contact support to change it.'
      using errcode = 'PT409', hint = 'address_locked';
  end if;
  if exists (select 1 from public.withdrawal_addresses a
             where a.user_id = me and a.status in ('awaiting_email', 'pending_review')) then
    raise exception 'An address change is already waiting. Cancel it first.'
      using errcode = 'PT409', hint = 'address_pending';
  end if;
  perform private.check_address_allowed(address);
  select a.address into current_address from public.withdrawal_addresses a
  where a.user_id = me and a.status = 'approved';
  if current_address = address then
    raise exception 'This is already your withdrawal address' using errcode = 'PT409', hint = 'same_address';
  end if;

  insert into public.withdrawal_addresses (user_id, address, is_change, request_id)
  values (me, address, current_address is not null, p_request_id)
  returning id into new_id;
  perform private.new_email_challenge(me, 'withdrawal_address', new_id);
  return new_id;
end;
$$;

-- Cancels the user's waiting address request. Doing it twice changes nothing.
create function public.cancel_withdrawal_address_request(p_address_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  request public.withdrawal_addresses;
begin
  select * into request from public.withdrawal_addresses a
  where a.id = p_address_id and a.user_id = me for update;
  if not found then
    raise exception 'Unknown address request' using errcode = 'no_data_found';
  end if;
  if request.status = 'cancelled' then
    return;
  end if;
  if request.status not in ('awaiting_email', 'pending_review') then
    raise exception 'This address request is already %', request.status using errcode = 'PT409', hint = 'not_open';
  end if;
  update public.withdrawal_addresses set status = 'cancelled' where id = request.id;
end;
$$;

-- The admin approves or rejects an address request (the screen comes with task 1.8b).
-- Approving needs a fresh two-factor code; rejecting needs a reason.
create function public.review_withdrawal_address(
  p_address_id bigint,
  p_approve boolean,
  p_reason text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.withdrawal_addresses;
  changed public.withdrawal_addresses;
  freeze_for interval := private.setting_duration('withdrawals.address_change_freeze');
begin
  perform private.require_permission('withdrawals.manage', coalesce(p_approve, false));
  if p_request_id is null or p_approve is null then
    raise exception 'A request id and a decision are required' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.withdrawal_addresses a where a.review_request_id = p_request_id) then
    return;
  end if;
  select * into request from public.withdrawal_addresses a where a.id = p_address_id for update;
  if not found then
    raise exception 'Unknown address request' using errcode = 'no_data_found';
  end if;
  if request.status <> 'pending_review' then
    raise exception 'Only a request waiting for review can be decided; this one is %', request.status
      using errcode = 'PT409', hint = 'not_pending';
  end if;
  if not p_approve and coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  if p_approve then
    update public.withdrawal_addresses set status = 'replaced'
    where user_id = request.user_id and status = 'approved';
  end if;
  update public.withdrawal_addresses
  set status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_at = pg_catalog.now(), reviewed_by = auth.uid(), review_request_id = p_request_id,
    review_reason = nullif(pg_catalog.btrim(p_reason), ''),
    frozen_until = case when p_approve and request.is_change then pg_catalog.now() + freeze_for end
  where id = request.id
  returning * into changed;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (request.user_id,
    case when p_approve then 'withdrawal.address_approved' else 'withdrawal.address_rejected' end,
    pg_catalog.jsonb_build_object('frozen_until', changed.frozen_until, 'reason', changed.review_reason),
    'withdrawal-address-review:' || request.id::text);
  perform private.audit(
    case when p_approve then 'withdrawal_address.approve' else 'withdrawal_address.reject' end,
    'withdrawal_address', request.id::text, pg_catalog.to_jsonb(request), pg_catalog.to_jsonb(changed),
    nullif(pg_catalog.btrim(p_reason), ''));
end;
$$;

-- Withdrawals ---------------------------------------------------------------------------

-- What a withdrawal of this amount would cost now: the fee and what arrives.
create function public.preview_withdrawal(p_amount text)
returns table (amount text, fee_percent text, fee text, net text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  value numeric(20, 6);
  percent numeric;
  cut numeric(20, 6);
begin
  perform private.require_user();
  value := private.parse_positive(p_amount, 'The amount', 6);
  percent := private.setting_numeric('withdrawals.fee');
  cut := private.withdrawal_fee(value, percent);
  return query select value::text, percent::text, cut::text, (value - cut)::numeric(20, 6)::text;
end;
$$;

-- Asks to withdraw an amount to the approved address. Needs a fresh two-factor code; the
-- email code follows. The amount moves to pending withdrawal now. Returns the request's
-- id; the same request id returns the same request.
create function public.request_withdrawal(p_amount text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_fresh_code();
  seen public.withdrawals;
  value numeric(20, 6);
  target public.withdrawal_addresses;
  percent numeric;
  fee numeric(20, 6);
  limits record;
  today record;
  available numeric;
  hold bigint;
  new_id bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.withdrawals w where w.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('withdrawals');
  value := private.parse_positive(p_amount, 'The amount', 6);
  perform 1 from public.profiles where id = me for update;
  perform private.expire_email_requests();

  if private.setting_boolean('withdrawals.paused') then
    raise exception 'Withdrawals are paused for now' using errcode = 'PT503', hint = 'paused';
  end if;
  if exists (select 1 from public.withdrawal_user_controls c where c.user_id = me and c.paused) then
    raise exception 'Withdrawals from your account are paused. Contact support.'
      using errcode = 'PT503', hint = 'user_paused';
  end if;
  if not private.kyc_approved(me) then
    raise exception 'Verify your identity before your first withdrawal' using errcode = 'PT409', hint = 'kyc';
  end if;

  select * into target from public.withdrawal_addresses a where a.user_id = me and a.status = 'approved';
  if not found then
    raise exception 'Set a withdrawal address first' using errcode = 'PT409', hint = 'no_address';
  end if;
  if target.frozen_until > pg_catalog.now() then
    raise exception 'Withdrawals are frozen until % after the address change', target.frozen_until
      using errcode = 'PT409', hint = 'frozen';
  end if;
  perform private.check_address_allowed(target.address);
  perform private.check_request_rate(me);

  if value < private.setting_numeric('withdrawals.min_amount') then
    raise exception 'The smallest withdrawal is % USDT', private.setting_numeric('withdrawals.min_amount')
      using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;
  select * into limits from private.withdrawal_daily_limits(me);
  select * into today from private.withdrawn_today(me);
  if limits.count_limit is not null and today.requests + 1 > limits.count_limit then
    raise exception 'No withdrawals left today' using errcode = 'PT409', hint = 'daily_count';
  end if;
  if limits.amount_limit is not null and today.amount + value > limits.amount_limit then
    raise exception 'The most you can still withdraw today is %', greatest(limits.amount_limit - today.amount, 0)
      using errcode = 'PT409', hint = 'daily_amount';
  end if;
  available := private.available_balance(me);
  if value > available then
    raise exception 'The amount is more than your available balance' using errcode = 'PT409', hint = 'balance';
  end if;

  percent := private.setting_numeric('withdrawals.fee');
  fee := private.withdrawal_fee(value, percent);
  if fee >= value then
    raise exception 'The fee would take the whole amount' using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;

  -- The id first, so the hold names the withdrawal it belongs to.
  new_id := pg_catalog.nextval(pg_catalog.pg_get_serial_sequence('public.withdrawals', 'id'));
  hold := private.post_transaction(
    'withdrawal_hold',
    'withdrawal-hold:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', me), 'amount', value::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', me), 'amount', (-value)::text)
    ),
    null, 'withdrawal', new_id::text
  );
  insert into public.withdrawals (id, user_id, address_id, address, amount, fee_percent, fee, net, request_id,
    hold_transaction_id)
  overriding system value
  values (new_id, me, target.id, target.address, value, percent, fee, value - fee, p_request_id, hold);
  perform private.new_email_challenge(me, 'withdrawal', new_id);
  return new_id;
end;
$$;

-- Checks an email code. Returns confirmed, wrong, expired or locked; it does not raise, so a
-- wrong try is kept. After too many wrong tries, or once the code expired, the request ends.
create function public.confirm_email_code(p_purpose text, p_target_id bigint, p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  challenge public.email_challenges;
  allowed integer := private.setting_numeric('withdrawals.email_code_attempts')::integer;
  w public.withdrawals;
begin
  select * into challenge from public.email_challenges c
  where c.purpose = p_purpose and c.target_id = p_target_id and c.user_id = me
  for update;
  if not found then
    raise exception 'Unknown request' using errcode = 'no_data_found';
  end if;
  if challenge.confirmed_at is not null then
    return 'confirmed';
  end if;

  if p_purpose = 'withdrawal' then
    select * into w from public.withdrawals x where x.id = p_target_id for update;
    if w.status <> 'awaiting_email' then
      return 'expired';
    end if;
  elsif not exists (select 1 from public.withdrawal_addresses a
                    where a.id = p_target_id and a.status = 'awaiting_email') then
    return 'expired';
  end if;

  if challenge.expires_at <= pg_catalog.now() or challenge.attempts >= allowed then
    if p_purpose = 'withdrawal' then
      perform private.end_withdrawal(w, 'cancelled',
        case when challenge.attempts >= allowed then 'Too many wrong email codes' else 'The email code expired' end);
    else
      update public.withdrawal_addresses set status = 'cancelled' where id = p_target_id;
    end if;
    return case when challenge.attempts >= allowed then 'locked' else 'expired' end;
  end if;

  if p_code is null or p_code !~ '^[0-9]{6}$'
    or private.email_code_hash(p_purpose, p_target_id, p_code) <> challenge.code_hash
  then
    update public.email_challenges set attempts = attempts + 1 where id = challenge.id;
    if challenge.attempts + 1 >= allowed then
      if p_purpose = 'withdrawal' then
        perform private.end_withdrawal(w, 'cancelled', 'Too many wrong email codes');
      else
        update public.withdrawal_addresses set status = 'cancelled' where id = p_target_id;
      end if;
      return 'locked';
    end if;
    return 'wrong';
  end if;

  update public.email_challenges set confirmed_at = pg_catalog.now(), attempts = attempts + 1 where id = challenge.id;
  if p_purpose = 'withdrawal' then
    update public.withdrawals set status = 'pending', email_confirmed_at = pg_catalog.now() where id = w.id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (me, 'withdrawal.requested',
      pg_catalog.jsonb_build_object('withdrawal_id', w.id, 'amount', w.amount::text, 'fee', w.fee::text,
        'net', w.net::text),
      'withdrawal-requested:' || w.id::text);
  else
    update public.withdrawal_addresses set status = 'pending_review', email_confirmed_at = pg_catalog.now()
    where id = p_target_id;
  end if;
  return 'confirmed';
end;
$$;

-- Cancels the user's own withdrawal until the admin approves it. Doing it twice changes nothing.
create function public.cancel_withdrawal(p_withdrawal_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  w public.withdrawals;
begin
  select * into w from public.withdrawals x where x.id = p_withdrawal_id and x.user_id = me for update;
  if not found then
    raise exception 'Unknown withdrawal' using errcode = 'no_data_found';
  end if;
  if w.status = 'cancelled' then
    return;
  end if;
  if w.status not in ('awaiting_email', 'pending') then
    raise exception 'This withdrawal can no longer be cancelled; it is %', w.status
      using errcode = 'PT409', hint = 'not_cancellable';
  end if;
  perform private.end_withdrawal(w, 'cancelled', 'Cancelled by the user');
end;
$$;

-- Reading -------------------------------------------------------------------------------

-- The approved address and any request waiting, newest first.
create function public.get_my_withdrawal_addresses()
returns table (
  id bigint,
  address text,
  status text,
  is_change boolean,
  created_at timestamptz,
  reviewed_at timestamptz,
  review_reason text,
  frozen_until timestamptz,
  code_expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.address, a.status, a.is_change, a.created_at, a.reviewed_at, a.review_reason,
    a.frozen_until, c.expires_at
  from public.withdrawal_addresses a
  left join public.email_challenges c on c.purpose = 'withdrawal_address' and c.target_id = a.id
  where a.user_id = auth.uid()
    and (a.status in ('awaiting_email', 'pending_review', 'approved')
      or a.id = (select max(r.id) from public.withdrawal_addresses r where r.user_id = auth.uid()))
  order by a.id desc;
$$;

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
  code_expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.address, w.amount::text, w.fee_percent::text, w.fee::text, w.net::text, w.status,
    w.created_at, w.finished_at, w.end_reason, c.expires_at
  from public.withdrawals w
  left join public.email_challenges c on c.purpose = 'withdrawal' and c.target_id = w.id
  where w.user_id = auth.uid()
  order by w.id desc;
$$;

-- Everything the withdrawal screen needs to say what is possible now, and why not.
create function public.get_my_withdrawal_limits()
returns table (
  open boolean,
  paused boolean,
  user_paused boolean,
  address_locked boolean,
  kyc_approved boolean,
  available text,
  min_amount text,
  fee_percent text,
  daily_amount_limit text,
  daily_amount_used text,
  daily_count_limit integer,
  daily_count_used integer,
  frozen_until timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  feature_open boolean := not exists (select private.missing_settings('withdrawals'));
  controls public.withdrawal_user_controls;
  limits record;
  today record;
begin
  select * into controls from public.withdrawal_user_controls c where c.user_id = me;
  if not feature_open then
    return query select false, false, coalesce(controls.paused, false), coalesce(controls.address_locked, false),
      private.kyc_approved(me), private.available_balance(me)::numeric(20, 6)::text,
      null::text, null::text, null::text, null::text, null::integer, null::integer, null::timestamptz;
    return;
  end if;
  select * into limits from private.withdrawal_daily_limits(me);
  select * into today from private.withdrawn_today(me);
  return query select true, private.setting_boolean('withdrawals.paused'),
    coalesce(controls.paused, false), coalesce(controls.address_locked, false),
    private.kyc_approved(me), private.available_balance(me)::numeric(20, 6)::text,
    private.setting_numeric('withdrawals.min_amount')::text,
    private.setting_numeric('withdrawals.fee')::text,
    limits.amount_limit::numeric(20, 6)::text, today.amount::numeric(20, 6)::text,
    limits.count_limit, today.requests,
    (select a.frozen_until from public.withdrawal_addresses a
     where a.user_id = me and a.status = 'approved' and a.frozen_until > pg_catalog.now());
end;
$$;

-- Privileges -----------------------------------------------------------------------------

revoke all on function private.kyc_approved(uuid) from public, anon, authenticated, service_role;
revoke all on function private.guard_withdrawal_records() from public, anon, authenticated, service_role;
revoke all on function private.require_fresh_code() from public, anon, authenticated, service_role;
revoke all on function private.parse_address(text) from public, anon, authenticated, service_role;
revoke all on function private.check_address_allowed(text) from public, anon, authenticated, service_role;
revoke all on function private.check_request_rate(uuid) from public, anon, authenticated, service_role;
revoke all on function private.new_email_challenge(uuid, text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.email_code_hash(text, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.end_withdrawal(public.withdrawals, text, text) from public, anon, authenticated, service_role;
revoke all on function private.withdrawal_daily_limits(uuid) from public, anon, authenticated, service_role;
revoke all on function private.withdrawn_today(uuid) from public, anon, authenticated, service_role;
revoke all on function private.withdrawal_fee(numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.expire_email_requests() from public, anon, authenticated, service_role;
revoke all on function public.request_withdrawal_address(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_withdrawal_address_request(bigint) from public, anon, authenticated, service_role;
revoke all on function public.review_withdrawal_address(bigint, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.preview_withdrawal(text) from public, anon, authenticated, service_role;
revoke all on function public.request_withdrawal(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.confirm_email_code(text, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.cancel_withdrawal(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_withdrawal_addresses() from public, anon, authenticated, service_role;
revoke all on function public.get_my_withdrawals() from public, anon, authenticated, service_role;
revoke all on function public.get_my_withdrawal_limits() from public, anon, authenticated, service_role;
-- Signed-in users; each function checks who may do what.
grant execute on function public.request_withdrawal_address(text, uuid) to authenticated;
grant execute on function public.cancel_withdrawal_address_request(bigint) to authenticated;
grant execute on function public.review_withdrawal_address(bigint, boolean, text, uuid) to authenticated;
grant execute on function public.preview_withdrawal(text) to authenticated;
grant execute on function public.request_withdrawal(text, uuid) to authenticated;
grant execute on function public.confirm_email_code(text, bigint, text) to authenticated;
grant execute on function public.cancel_withdrawal(bigint) to authenticated;
grant execute on function public.get_my_withdrawal_addresses() to authenticated;
grant execute on function public.get_my_withdrawals() to authenticated;
grant execute on function public.get_my_withdrawal_limits() to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('withdrawal-email-expiry', '* * * * *', 'select private.expire_email_requests()');
  end if;
end;
$$;
