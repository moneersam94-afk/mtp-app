-- Admin powers, part 6 (approved by the owner on 2026-12-22, option A; task 1.17): closing
-- a subscriber's account at their request.
--
-- On the subscriber's own support ticket, with a reason and a fresh two-factor code, once
-- every balance of the account is zero (nothing available, in trades, in positions, waiting
-- to be withdrawn or as a reward) and no deposit of theirs is held for review. Abusive
-- accounts are frozen instead (part 1), never closed with money in them.
--
-- What closing does:
-- * Signs the account out everywhere and removes every way in: email, password, Google and
--   other identities, the authenticator app, passkeys and the linked wallet. The account is
--   then treated as frozen everywhere, and the app shows the sign-in page.
-- * Removes what points to the person and is not a financial or legal record: the email
--   address, phone, sign-up details, username, picture, push subscriptions and the full IP
--   addresses of their devices. Their choice to appear in the landing page's activity list
--   ends too: after a reopening they choose again (owner's decision of 2026-12-25).
-- * Keeps, unchanged: the ledger, deposits, withdrawals and their addresses, trades and
--   positions, support tickets, identity checks and their documents, the audit log and
--   device fingerprints. These stay for the legal retention period, which the owner's lawyer
--   has not given yet; nothing deletes them for now.
-- * Keeps the profile and its place in the referral tree, without the name.
-- * Sends one last email to the address being removed, so a closure nobody asked for is
--   noticed.
-- * Keeps later money out: see "Money after a closure" and "Prizes after a closure"
--   below.
--
-- Decided by the owner on 2026-12-24: the admin keeps their actions on a closed account, and
-- none of them opens it by the way: only admin_reopen_account does ("Reopening" below).

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('accounts.close',
   'Close a subscriber''s account on their own support ticket, once every balance is zero, and reopen a closed account with a new email. Needs a fresh two-factor code.');

-- The closures ----------------------------------------------------------------------------

create table public.account_closures (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  request_id uuid not null unique,
  ticket_id bigint not null references public.support_tickets (id),
  reason text not null check (pg_catalog.char_length(reason) between 3 and 500),
  -- The picture's file, for the app to delete once the profile no longer names it.
  avatar_path text,
  closed_by uuid not null references auth.users (id),
  closed_at timestamptz not null default pg_catalog.now()
);
alter table public.account_closures enable row level security;
create index account_closures_user on public.account_closures (user_id);

create trigger guard before update or delete on public.account_closures
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.account_closures
  for each statement execute function private.guard_subscriber_records();

-- A closure is never changed: its reopening is a row of its own. The reason, who and the
-- request id are in admin_account_actions.
create table public.account_reopenings (
  closure_id bigint primary key references public.account_closures (id),
  action_id bigint not null unique references public.admin_account_actions (id),
  reopened_at timestamptz not null default pg_catalog.now()
);
alter table public.account_reopenings enable row level security;

create trigger guard before update or delete on public.account_reopenings
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.account_reopenings
  for each statement execute function private.guard_subscriber_records();

alter table public.admin_account_actions drop constraint admin_account_actions_action_check;
alter table public.admin_account_actions
  add constraint admin_account_actions_action_check
  check (action in ('sign_out', 'reset_two_factor', 'unlink_google', 'unlink_wallet', 'change_email',
    'change_username', 'set_address', 'revoke_address', 'reopen'));

-- The closure in force: closed and not reopened. The only test of "closed" anywhere.
create function private.closure_in_force(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.account_closures c
  where c.user_id = p_user
    and not exists (select 1 from public.account_reopenings o where o.closure_id = c.id);
$$;

create function private.is_closed(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.closure_in_force(p_user) is not null;
$$;

-- As part 1 left it, plus the closure, which outlasts any freeze. A far date, not "infinity",
-- which Supabase Auth cannot read.
create or replace function private.sign_in_ban(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.is_closed(p_user) then timestamptz '9999-12-31 00:00:00+00' else (
    select pg_catalog.max(coalesce(s.ends_at, pg_catalog.now() + interval '100 years'))
    from public.user_suspensions s
    where s.user_id = p_user and s.scope = 'full' and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > pg_catalog.now())
  ) end;
$$;

-- The closure is told by email only: the account can no longer open the app.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('account.closed', 'security', true, false),
  ('account.reopened', 'security', true, true);
alter table public.notification_events enable trigger guard;

-- A closed account counts as frozen wherever that is checked: sign-in, payouts, lists.
create or replace function private.is_frozen(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_suspensions s
    where s.user_id = p_user and s.scope = 'full' and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > pg_catalog.now())
  ) or private.is_closed(p_user);
$$;

-- For the app on every page. A closed account's token, until it expires, leads to the
-- sign-in page ("signed_out"), not to the suspension page.
create or replace function public.get_my_standing()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then 'signed_out'
    when private.is_closed(auth.uid()) then 'signed_out'
    when private.is_frozen(auth.uid()) then 'frozen'
    when exists (
      select 1 from private.web3_revoked_sessions r where r.session_id::text = auth.jwt() ->> 'session_id'
    ) then 'signed_out'
    else 'ok'
  end;
$$;

-- A chosen username is never removed, except from a closed account.
create or replace function private.keep_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.username is not null and new.username is null and not private.is_closed(new.id) then
    raise exception 'A chosen username is never removed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;


-- As part 2 left it, plus the closure notice.
create or replace function public.claim_notification_email(p_limit integer default 10)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job record;
  stamp timestamptz := pg_catalog.now();
  token uuid;
  jobs jsonb := '[]'::jsonb;
  reason text;
  hourly integer;
begin
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Invalid email batch size' using errcode = 'invalid_parameter_value';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(881005, 1) then return jobs; end if;
  hourly := private.setting_numeric('notifications.hourly_limit')::integer;
  for job in
    select d.*, o.user_id, o.event, o.payload, o.dedupe_key, ev.category, ev.locked,
      u.email as current_email, u.email_confirmed_at, u.deleted_at
    from private.notification_email_deliveries d
    join public.notification_outbox o on o.id = d.outbox_id
    join public.notification_events ev on ev.event = o.event
    join auth.users u on u.id = o.user_id
    where d.status in ('queued', 'sending') and d.next_attempt_at <= stamp
      and (d.lease_until is null or d.lease_until <= stamp)
    order by (o.event = 'security.email_code') desc, d.next_attempt_at, d.outbox_id
    limit p_limit * 10 for update of d skip locked
  loop
    exit when pg_catalog.jsonb_array_length(jobs) >= p_limit;
    reason := null;
    -- The notice of an email change goes to the old address on purpose (admin powers, part 2),
    -- and so does the notice of a closure, sent as the account's address is removed (part 6).
    if (job.current_email is distinct from job.recipient
          and job.event not in ('account.email_changed_old', 'account.closed'))
      or job.email_confirmed_at is null
      or (job.deleted_at is not null and job.event <> 'account.closed') then
      reason := 'recipient_changed';
    elsif not private.email_notification_enabled(job.user_id, job.category, job.locked) then
      reason := 'muted';
    elsif job.event = 'security.email_code' and not exists (
      select 1 from public.email_challenges c where c.id = case
        when job.dedupe_key ~ '^email-code:[0-9]{1,18}$' then pg_catalog.substr(job.dedupe_key, 12)::bigint end
        and c.user_id = job.user_id and c.expires_at > stamp and c.confirmed_at is null
        and (case c.purpose when 'withdrawal' then exists (
          select 1 from public.withdrawals w where w.id = c.target_id and w.status = 'awaiting_email')
          else exists (select 1 from public.withdrawal_addresses a where a.id = c.target_id and a.status = 'awaiting_email') end)
    ) then reason := 'code_expired_or_closed';
    elsif job.first_attempt_at is not null and job.first_attempt_at <= stamp - interval '23 hours' then
      update private.notification_email_deliveries set status = 'failed', failure_reason = 'idempotency_window',
        lease_until = null, lease_token = null where outbox_id = job.outbox_id;
      continue;
    elsif not job.locked and job.first_attempt_at is null and (
      select pg_catalog.count(*) from private.notification_email_deliveries d
      join public.notification_outbox o on o.id = d.outbox_id
      join public.notification_events ev on ev.event = o.event
      where o.user_id = job.user_id and not ev.locked and d.first_attempt_at > stamp - interval '1 hour'
    ) >= hourly then reason := 'hourly_limit';
    end if;
    if reason is not null then
      update private.notification_email_deliveries set status = 'skipped', failure_reason = reason,
        lease_until = null, lease_token = null where outbox_id = job.outbox_id;
      continue;
    end if;
    token := pg_catalog.gen_random_uuid();
    update private.notification_email_deliveries set status = 'sending', attempts = attempts + 1,
      first_attempt_at = coalesce(first_attempt_at, stamp), lease_until = stamp + interval '2 minutes',
      lease_token = token where outbox_id = job.outbox_id;
    jobs := jobs || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', job.outbox_id::text, 'token', token, 'recipient', job.recipient, 'language', job.language,
      'event', job.event, 'payload', job.payload));
  end loop;
  return jobs;
end;
$$;

-- Closing ---------------------------------------------------------------------------------

-- Returns the picture's file to delete, or null. The same request id closes once.
create function public.admin_close_account(p_user uuid, p_ticket_id bigint, p_reason text,
  p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  previous public.account_closures;
  picture text;
  closure bigint;
begin
  perform private.require_permission('accounts.close', true);
  select * into previous from public.account_closures c where c.request_id = p_request_id;
  if found then
    if previous.user_id is distinct from p_user then
      raise exception 'This request id was used for another account' using errcode = 'invalid_parameter_value';
    end if;
    return previous.avatar_path;
  end if;
  -- Locks the profile, refuses the admin's own account and accounts with a role.
  why := private.require_account_action(p_user, p_reason, p_request_id);
  if private.is_closed(p_user) then
    raise exception 'This account is already closed' using errcode = 'PT409', hint = 'closed';
  end if;
  if p_ticket_id is null or not exists (
    select 1 from public.support_tickets t where t.id = p_ticket_id and t.user_id = p_user
  ) then
    raise exception 'The subscriber''s own support ticket is required' using errcode = 'invalid_parameter_value',
      hint = 'ticket';
  end if;
  -- Locked, so no movement lands between the check and the closure.
  perform 1 from public.ledger_accounts a where a.owner_id = p_user order by a.id for update;
  if exists (select 1 from public.ledger_accounts a where a.owner_id = p_user and a.balance <> 0) then
    raise exception 'Every balance must be zero first' using errcode = 'PT409', hint = 'not_empty';
  end if;
  if exists (select 1 from public.deposits d where d.user_id = p_user and d.status = 'held') then
    raise exception 'A deposit of this account is held for review' using errcode = 'PT409', hint = 'held_deposit';
  end if;

  select p.avatar_path into picture from public.profiles p where p.id = p_user;
  insert into public.account_closures (user_id, request_id, ticket_id, reason, avatar_path, closed_by)
  values (p_user, p_request_id, p_ticket_id, why, picture, auth.uid())
  returning id into closure;

  -- Ways in.
  perform private.revoke_user_sessions(p_user);
  delete from auth.mfa_factors f where f.user_id = p_user;
  delete from auth.webauthn_credentials c where c.user_id = p_user;
  delete from auth.identities i where i.user_id = p_user;
  delete from private.web3_wallets w where w.user_id = p_user;
  delete from private.web3_challenges c where c.user_id = p_user;
  delete from private.notification_push_subscriptions s where s.user_id = p_user;
  -- Nothing runs for the account any more.
  update public.auto_participation a set enabled = false, enabled_at = null, updated_at = pg_catalog.now()
  where a.user_id = p_user and a.enabled;
  update public.demo_auto_participation a set enabled = false, enabled_at = null
  where a.user_id = p_user and a.enabled;

  -- Queued while the address is still the account's: it goes there, and only there.
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.closed', '{}'::jsonb, 'account.closed:' || closure);

  -- What points to the person.
  update public.profiles set username = null, avatar_path = null, show_in_activity = false
  where id = p_user;
  update public.device_sightings s set ip = null, ip_cleared_at = pg_catalog.now()
  where s.user_id = p_user and s.ip is not null;
  update auth.users
  set email = null, phone = null, encrypted_password = null, raw_user_meta_data = '{}'::jsonb,
    email_change = '', email_change_token_new = '', email_change_token_current = '',
    banned_until = private.sign_in_ban(p_user), deleted_at = pg_catalog.now()
  where id = p_user;

  perform private.audit('subscriber.close', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('ticket_id', p_ticket_id, 'closure_id', closure), why);
  return picture;
end;
$$;

-- Reopening -------------------------------------------------------------------------------

-- Reopens a closed account (fresh code, reason) with an email no other account uses, which
-- counts as confirmed: the admin checked it, as in admin_change_email. The person signs in with
-- an emailed code. Balances, records, identity checks and the place in the referral tree were
-- never removed; the username, picture, password, Google, wallet, passkeys and two-factor app
-- were, and are set up again by the person. A freeze still in force stays in force. Holds
-- withdrawals like every security change. Returns the action's id; the same request id returns
-- it again.
create function public.admin_reopen_account(p_user uuid, p_email text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  closure bigint;
  wanted text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
begin
  perform private.require_permission('accounts.close', true);
  done := private.repeated_account_action(p_user, 'reopen', p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);
  closure := private.closure_in_force(p_user);
  if closure is null then
    raise exception 'This account is not closed' using errcode = 'PT409', hint = 'not_closed';
  end if;
  if pg_catalog.char_length(wanted) > 254 or wanted !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Not an email address' using errcode = 'invalid_parameter_value', hint = 'email';
  end if;
  perform 1 from auth.users u where u.id = p_user for update;
  if exists (select 1 from auth.users u where pg_catalog.lower(u.email) = wanted and u.id <> p_user) then
    raise exception 'Another account uses this email' using errcode = 'PT409', hint = 'email_taken';
  end if;

  -- The address first: the notices below are queued to it.
  update auth.users
  set email = wanted, email_confirmed_at = pg_catalog.now(), deleted_at = null
  where id = p_user;
  insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
  values (p_user::text, p_user,
    pg_catalog.jsonb_build_object('sub', p_user::text, 'email', wanted, 'email_verified', true),
    'email', pg_catalog.now(), pg_catalog.now());
  done := private.record_account_action(p_user, 'reopen', why, p_request_id, true);
  insert into public.account_reopenings (closure_id, action_id) values (closure, done);
  -- Null, or the end of a freeze still in force.
  update auth.users set banned_until = private.sign_in_ban(p_user) where id = p_user;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.reopened', '{}'::jsonb, 'account.reopened:' || done);
  perform private.audit('subscriber.reopen', 'user', p_user::text,
    pg_catalog.jsonb_build_object('closure_id', closure),
    pg_catalog.jsonb_build_object('email', wanted, 'action_id', done, 'frozen', private.is_frozen(p_user),
      'held_until', private.withdrawal_hold_until(p_user)), why);
  return done;
end;
$$;

-- The account's closure in force, or null while it is open.
create function public.admin_account_closure(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  return (
    select pg_catalog.jsonb_build_object('closed_at', c.closed_at, 'reason', c.reason,
      'ticket_id', c.ticket_id, 'closed_by', u.email)
    from public.account_closures c left join auth.users u on u.id = c.closed_by
    where c.id = private.closure_in_force(p_user)
  );
end;
$$;

-- Money after a closure ---------------------------------------------------------------------
--
-- Decided by the owner on 2026-12-24. Nobody can open a closed account, so nothing may be
-- credited to it: a deposit that still arrives at its address is held with its own reason and
-- can be released to it only after a reopening, and as a referrer it earns nothing (the share stays with the
-- platform, the joining reward in the marketing budget), as while its rewards are suspended.

alter table public.deposits drop constraint deposits_hold_reason_check;
alter table public.deposits add constraint deposits_hold_reason_check check (
  hold_reason in ('below_minimum', 'wrong_asset', 'unknown_address', 'review_threshold', 'deposits_closed',
    'account_closed')
);
alter table public.joining_rewards drop constraint joining_rewards_unpaid_reason_check;
alter table public.joining_rewards add constraint joining_rewards_unpaid_reason_check check (
  unpaid_reason in ('no_reward', 'referral_off', 'suspended', 'no_budget', 'account_closed')
);

-- As task 1.3 left it, plus the closed account.
create or replace function public.record_deposit(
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

  -- One moment with a closure: either the closure sees this money, or this sees the closure.
  perform 1 from public.profiles p where p.id = owner_address.user_id for key share;

  -- The amount is known in USDT only when the coin is the one the address is for.
  if reason is null then
    v_amount := private.parse_usdt(p_amount, 'The amount');
    v_fee := private.parse_usdt(coalesce(p_fee, '0'), 'The fee');
    if v_amount <= 0 or v_fee > v_amount then
      raise exception 'The amount must be above zero and the fee cannot exceed it'
        using errcode = 'invalid_parameter_value';
    end if;
    if private.is_closed(owner_address.user_id) then
      reason := 'account_closed';
    elsif exists (select private.missing_settings('deposits')) then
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

-- As task 1.3 left it, plus the closed account.
create or replace function public.release_held_deposit(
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

  perform 1 from public.profiles p where p.id = recipient for key share;
  if private.is_closed(recipient) then
    raise exception 'This account is closed: nobody could reach the money' using errcode = 'PT409',
      hint = 'account_closed';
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

-- As task 2.1 left it, plus the closed account.
create or replace function private.referral_share(p_user uuid, p_generation integer)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user is null or p_generation not in (1, 2) then
    return 0;
  end if;
  if exists (select 1 from public.user_ranks s where s.user_id = p_user and s.rewards_suspended)
    or private.is_closed(p_user)
  then
    return 0;
  end if;
  return private.setting_numeric(
    'ranks.' || private.user_rank(p_user) || '.gen' || p_generation::text || '_share');
end;
$$;

-- As task 2.2 left it, plus the closed account.
create or replace function private.award_joining_reward()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reward numeric(20, 6) := coalesce((private.setting_value('referral.join_reward') #>> '{}')::numeric(20, 6), 0);
  hold_for interval := private.setting_duration('referral.join_reward_hold');
  why text;
  free numeric(20, 6);
  found_flags text[];
  tx bigint;
  new_id bigint;
  release_time timestamptz;
begin
  if reward <= 0 then
    why := 'no_reward';
  elsif not coalesce(private.setting_boolean('referral.enabled'), false) then
    why := 'referral_off';
  elsif private.is_closed(new.referrer_id) then
    why := 'account_closed';
  elsif exists (select 1 from public.user_ranks r where r.user_id = new.referrer_id and r.rewards_suspended) then
    why := 'suspended';
  else
    -- The budget row first, then its account, as when the admin sets the budget.
    perform 1 from public.settings where key = 'marketing.monthly_budget' for update;
    perform private.sync_marketing_budget();
    free := coalesce(private.marketing_monthly(), 0) - private.marketing_spent_this_month()
      - private.marketing_reserved();
    if reward > free then
      why := 'no_budget';
    end if;
  end if;

  if why is null then
    begin
      tx := private.post_transaction('joining_reward', 'joining-reward:' || new.referee_id,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', reward::text),
          pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', new.referrer_id),
            'amount', (-reward)::text)),
        null, 'referral', new.referee_id::text);
    exception when check_violation then
      why := 'no_budget';
    end;
  end if;

  if why is not null then
    insert into public.joining_rewards (referee_id, referrer_id, trade_id, amount, status, unpaid_reason)
    values (new.referee_id, new.referrer_id, new.trade_id, reward, 'unpaid', why);
    return new;
  end if;

  found_flags := private.referral_pair_flags(new.referrer_id, new.referee_id);
  release_time := pg_catalog.now() + hold_for;
  insert into public.joining_rewards (
    referee_id, referrer_id, trade_id, amount, status, flags, transaction_id, release_at
  ) values (
    new.referee_id, new.referrer_id, new.trade_id, reward,
    case when found_flags <> '{}' and coalesce(private.setting_boolean('referral.hold_on_flag'), true)
      then 'review' else 'held' end,
    found_flags, tx, release_time
  )
  returning id into new_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (new.referrer_id, 'referral.join_reward',
    pg_catalog.jsonb_build_object('amount', reward::text, 'release_at', release_time),
    'referral.join_reward:' || new_id)
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;


-- Prizes after a closure --------------------------------------------------------------------
--
-- Decided by the owner on 2026-12-24: a closed account is passed over and wins nothing. The
-- prize stays in the marketing budget and the others keep their places. A prize that falls due
-- after a reopening is paid as usual. Corrections in the person's favour and the admin's own
-- balance adjustment still reach the account: that money is theirs, once it is reopened.

-- As the challenge payouts left it, plus the closed account.
create or replace function private.run_challenge_payouts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.challenge_prizes;
  ch public.challenges;
  winner uuid;
  paid_count integer;
  paid_sum numeric(20, 6);
  done integer := 0;
begin
  -- Pending prizes whose identity was approved (in case the trigger did not see it), then
  -- the ones past their window.
  for prize in select * from public.challenge_prizes p where p.status = 'pending' order by p.id for update loop
    if private.kyc_approved(prize.user_id) and prize.expires_at > pg_catalog.now() then
      perform private.release_challenge_prize(prize);
    elsif prize.expires_at <= pg_catalog.now() then
      perform private.cancel_challenge_prize(prize, 'The identity was not approved in time', null);
    end if;
  end loop;

  -- Ended repeating challenges get their next draft, paid or not.
  for ch in select * from public.challenges c
    where c.repeat <> 'none' and c.status in ('published', 'paused', 'closed') and c.ends_at <= pg_catalog.now()
      and not exists (select 1 from public.challenges n where n.repeated_from = c.id)
    order by c.id
  loop
    perform private.repeat_challenge(ch);
  end loop;

  if exists (select private.missing_settings('marketing_rewards')) then
    return 0;
  end if;
  perform private.sync_marketing_budget();

  for ch in select * from public.challenges c
    where c.status = 'published' and c.starts_at <= pg_catalog.now() and c.ends_at > pg_catalog.now()
    order by c.id for update
  loop
    select pg_catalog.count(*)::integer, coalesce(pg_catalog.sum(p.amount), 0)
    into paid_count, paid_sum
    from public.challenge_prizes p where p.challenge_id = ch.id and p.status <> 'cancelled';

    for winner in
      select pr.id from public.profiles pr
      where not exists (select 1 from public.challenge_prizes p where p.challenge_id = ch.id and p.user_id = pr.id)
        and private.challenge_for(pr.id, ch.segment, ch.segment_value)
        and not exists (select 1 from public.challenge_tasks k where k.challenge_id = ch.id
          and private.challenge_task_progress(pr.id, k.template, ch.starts_at, pg_catalog.now()) < k.target)
      order by pr.id
    loop
      exit when (ch.max_winners is not null and paid_count >= ch.max_winners)
        or (ch.budget is not null and paid_sum + ch.reward > ch.budget);
      -- One moment with a closure: either the closure sees this prize, or this sees the closure.
      perform 1 from public.profiles pr where pr.id = winner for key share;
      continue when private.is_closed(winner);
      -- The marketing budget is empty for now: try again next minute.
      exit when not private.pay_challenge_prize(ch, winner);
      paid_count := paid_count + 1;
      paid_sum := paid_sum + ch.reward;
      done := done + 1;
    end loop;

    if (ch.max_winners is not null and paid_count >= ch.max_winners)
      or (ch.budget is not null and paid_sum + ch.reward > ch.budget) then
      update public.challenges set status = 'closed', closed_at = pg_catalog.now(), updated_at = pg_catalog.now()
      where id = ch.id;
      perform private.audit('challenge.close', 'challenge', ch.id::text,
        pg_catalog.jsonb_build_object('status', 'published'), pg_catalog.jsonb_build_object('status', 'closed'),
        'Its winners or its budget are used up');
    end if;
  end loop;
  return done;
end;
$$;

-- As the competitions left it, plus the closed account.
create or replace function public.admin_pay_competition(p_id bigint, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  comp public.competitions;
  winner record;
  verified boolean;
  tx bigint;
  prize_id bigint;
  window_length interval;
  paid integer := 0;
begin
  perform private.require_permission('competitions.manage', true);
  if private.competition_action_seen(p_request_id, p_id, 'pay') then
    return (select pg_catalog.count(*)::integer from public.leaderboard_prizes p
            where p.board = 'competition' and p.board_id = p_id);
  end if;
  perform private.require_feature('marketing_rewards');
  select * into comp from public.competitions where id = p_id for update;
  if not found then
    raise exception 'No such competition' using errcode = 'no_data_found';
  end if;
  if comp.status <> 'ended' then
    raise exception 'The competition is %', comp.status using errcode = 'PT409';
  end if;
  window_length := private.setting_duration('challenges.unverified_reward_window');
  perform private.sync_marketing_budget();

  for winner in
    select s.user_id, s.place, l.amount
    from private.competition_standings(p_id) s
    join public.competition_places l on l.competition_id = p_id and l.place = s.place
    order by s.place
  loop
    -- One moment with a closure: either the closure sees this prize, or this sees the closure.
    perform 1 from public.profiles pr where pr.id = winner.user_id for key share;
    continue when private.is_closed(winner.user_id);
    verified := private.kyc_approved(winner.user_id);
    begin
      tx := private.post_transaction('competition_prize', 'competition-prize:' || p_id || ':' || winner.place,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', winner.amount::text),
          pg_catalog.jsonb_build_object('account',
            private.ledger_account(case when verified then 'available' else 'pending_rewards' end, winner.user_id),
            'amount', (-winner.amount)::text)),
        null, 'competition', p_id::text);
    exception when check_violation then
      raise exception 'The marketing budget cannot pay these prizes now' using errcode = 'PT409',
        hint = 'over_budget';
    end;
    insert into public.leaderboard_prizes (board, board_id, place, user_id, amount, status, transaction_id, expires_at)
    values ('competition', p_id, winner.place, winner.user_id, winner.amount,
      case when verified then 'paid' else 'pending' end, tx,
      case when not verified then pg_catalog.now() + window_length end)
    returning id into prize_id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (winner.user_id, case when verified then 'competition.won' else 'competition.prize_pending' end,
      pg_catalog.jsonb_build_object('competition_id', p_id, 'place', winner.place, 'amount', winner.amount::text,
        'title_ar', comp.title_ar, 'title_en', comp.title_en,
        'expires_at', case when not verified then pg_catalog.now() + window_length end),
      'competition.prize:' || prize_id)
    on conflict (dedupe_key) do nothing;
    paid := paid + 1;
  end loop;

  update public.competitions set status = 'paid', paid_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_id;
  insert into public.competition_actions (request_id, competition_id, action, created_by)
  values (p_request_id, p_id, 'pay', auth.uid());
  perform private.audit('competition.pay', 'competition', p_id::text,
    pg_catalog.jsonb_build_object('status', 'ended'),
    pg_catalog.jsonb_build_object('status', 'paid', 'prizes', paid), null);
  -- What no place took goes back to capital with the month's sync.
  perform private.sync_marketing_budget();
  return paid;
end;
$$;

-- As the monthly boards left it, plus the closed account.
create or replace function public.admin_pay_monthly_board(p_id bigint, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
  winner record;
  verified boolean;
  tx bigint;
  prize_id bigint;
  window_length interval;
  paid integer := 0;
begin
  perform private.require_permission('boards.manage', true);
  select * into board from public.monthly_boards where id = p_id;
  if private.board_action_seen(p_request_id, p_id, 'pay') then
    return (select pg_catalog.count(*)::integer from public.leaderboard_prizes p
            where p.board = board.kind and p.board_id = p_id);
  end if;
  perform private.require_feature('marketing_rewards');
  select * into board from public.monthly_boards where id = p_id for update;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  if board.status <> 'ended' then
    raise exception 'The board is %', board.status using errcode = 'PT409';
  end if;
  window_length := private.setting_duration('challenges.unverified_reward_window');
  perform private.sync_marketing_budget();

  for winner in
    select s.user_id, s.place, l.amount
    from private.board_standings(board.kind, board.month) s
    join public.monthly_board_places l on l.board_id = p_id and l.place = s.place
    order by s.place
  loop
    -- One moment with a closure: either the closure sees this prize, or this sees the closure.
    perform 1 from public.profiles pr where pr.id = winner.user_id for key share;
    continue when private.is_closed(winner.user_id);
    verified := private.kyc_approved(winner.user_id);
    begin
      tx := private.post_transaction('board_prize', 'board-prize:' || p_id || ':' || winner.place,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', winner.amount::text),
          pg_catalog.jsonb_build_object('account',
            private.ledger_account(case when verified then 'available' else 'pending_rewards' end, winner.user_id),
            'amount', (-winner.amount)::text)),
        null, 'monthly_board', p_id::text);
    exception when check_violation then
      raise exception 'The marketing budget cannot pay these prizes now' using errcode = 'PT409',
        hint = 'over_budget';
    end;
    insert into public.leaderboard_prizes (board, board_id, place, user_id, amount, status, transaction_id, expires_at)
    values (board.kind, p_id, winner.place, winner.user_id, winner.amount,
      case when verified then 'paid' else 'pending' end, tx,
      case when not verified then pg_catalog.now() + window_length end)
    returning id into prize_id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (winner.user_id, case when verified then 'board.won' else 'board.prize_pending' end,
      pg_catalog.jsonb_build_object('board', board.kind, 'month', pg_catalog.to_char(board.month, 'YYYY-MM'),
        'place', winner.place, 'amount', winner.amount::text,
        'expires_at', case when not verified then pg_catalog.now() + window_length end),
      'board.prize:' || prize_id)
    on conflict (dedupe_key) do nothing;
    paid := paid + 1;
  end loop;

  update public.monthly_boards set status = 'paid', paid_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_id;
  insert into public.monthly_board_actions (request_id, board_id, action, created_by)
  values (p_request_id, p_id, 'pay', auth.uid());
  perform private.audit('board.pay', 'monthly_board', p_id::text,
    pg_catalog.jsonb_build_object('status', 'ended'),
    pg_catalog.jsonb_build_object('status', 'paid', 'prizes', paid), null);
  -- What no place took goes back to capital with the month's sync.
  perform private.sync_marketing_budget();
  return paid;
end;
$$;

-- Whether a list shows a prize beside a person's place: not for a closed account, nor for one
-- passed over for that when the prizes were paid. The place itself always stays.
create function private.prize_shown(p_board text, p_board_id bigint, p_user uuid, p_paid boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.leaderboard_prizes p
      where p.board = p_board and p.board_id = p_board_id and p.user_id = p_user)
    or not (coalesce(p_paid, false) or private.is_closed(p_user))
$$;

-- What the admin sees before paying.
create or replace function public.admin_competition_standings(p_id bigint)
returns table (
  entry_id bigint,
  username text,
  place integer,
  prize text,
  return_percent text,
  final_balance text,
  trades integer,
  qualified boolean,
  excluded boolean,
  exclude_reason text,
  shared_device boolean,
  identity_approved boolean,
  paid_prize text,
  paid_status text,
  paid_prize_id bigint,
  paid_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('competitions.manage');
  return query
  select s.entry_id, pr.username, s.place,
    case when private.prize_shown('competition', p_id, s.user_id,
        (select c.status = 'paid' from public.competitions c where c.id = p_id)) then
      (select l.amount::text from public.competition_places l where l.competition_id = p_id and l.place = s.place)
    end,
    pg_catalog.round(s.return_percent, 2)::text, s.value::numeric(20, 6)::text, s.trades, s.qualified, s.excluded,
    e.exclude_reason,
    exists (select 1 from public.device_sightings a join public.device_sightings b on b.device_id = a.device_id
            where a.user_id = s.user_id and b.user_id <> s.user_id),
    private.kyc_approved(s.user_id),
    p.amount::text, p.status, p.id, p.expires_at
  from private.competition_standings(p_id) s
  join public.competition_entries e on e.id = s.entry_id
  join public.profiles pr on pr.id = s.user_id
  left join public.leaderboard_prizes p on p.board = 'competition' and p.board_id = p_id and p.user_id = s.user_id
  order by s.excluded, s.place nulls last, s.return_percent desc, s.trades desc, s.joined_at, s.entry_id
  limit 1000;
end;
$$;

create or replace function public.admin_monthly_board_standings(p_id bigint)
returns table (
  user_id uuid,
  username text,
  place integer,
  prize text,
  score integer,
  reached_at timestamptz,
  qualified boolean,
  excluded boolean,
  exclude_reason text,
  shared_device boolean,
  identity_approved boolean,
  paid_prize text,
  paid_status text,
  paid_prize_id bigint,
  paid_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
begin
  perform private.require_permission('boards.manage');
  select * into board from public.monthly_boards b where b.id = p_id;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  return query
  select s.user_id, pr.username, s.place,
    case when private.prize_shown(board.kind, p_id, s.user_id, board.status = 'paid') then
      (select l.amount::text from public.monthly_board_places l where l.board_id = p_id and l.place = s.place)
    end,
    s.score, s.reached_at, s.qualified, s.excluded,
    (select r.exclude_reason from public.monthly_board_results r where r.board_id = p_id and r.user_id = s.user_id),
    exists (select 1 from public.device_sightings a join public.device_sightings d on d.device_id = a.device_id
            where a.user_id = s.user_id and d.user_id <> s.user_id),
    private.kyc_approved(s.user_id),
    p.amount::text, p.status, p.id, p.expires_at
  from private.board_standings(board.kind, board.month) s
  join public.profiles pr on pr.id = s.user_id
  left join public.leaderboard_prizes p on p.board = board.kind and p.board_id = p_id and p.user_id = s.user_id
  order by s.excluded, s.place nulls last, s.score desc, s.reached_at, s.user_id
  limit 1000;
end;
$$;

-- What subscribers see: no list shows a prize that is not paid to a closed account.
create or replace function public.get_competition_board(p_competition bigint, p_limit integer default 50)
returns table (
  place integer,
  username text,
  avatar_path text,
  level text,
  team_rank text,
  return_percent text,
  trades integer,
  qualified boolean,
  prize text,
  is_me boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 places' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.competitions c where c.id = p_competition and c.status in ('published', 'ended', 'paid')) then
    raise exception 'No such competition' using errcode = 'no_data_found';
  end if;
  return query
  with s as (
    select x.*, pg_catalog.row_number() over (
      order by x.place is null, x.place, x.return_percent desc, x.trades desc, x.joined_at, x.entry_id) as n
    from private.competition_standings(p_competition) x where not x.excluded
  )
  select s.place, pr.username, pr.avatar_path, private.user_level(s.user_id), 'member'::text,
    pg_catalog.round(s.return_percent, 2)::text, s.trades, s.qualified,
    case when private.prize_shown('competition', p_competition, s.user_id,
        (select c.status = 'paid' from public.competitions c where c.id = p_competition)) then
      (select l.amount::text from public.competition_places l where l.competition_id = p_competition and l.place = s.place)
    end,
    s.user_id = me
  from s
  join public.profiles pr on pr.id = s.user_id
  where s.n <= p_limit or s.user_id = me
  order by s.n;
end;
$$;

create or replace function public.get_monthly_board(p_kind text, p_previous boolean default false, p_limit integer default 50)
returns table (
  place integer,
  username text,
  avatar_path text,
  level text,
  team_rank text,
  score integer,
  qualified boolean,
  prize text,
  is_me boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  board_month date := private.board_month(coalesce(p_previous, false));
  prize_board bigint;
  prize_paid boolean;
begin
  if p_kind is null or p_kind not in ('referral', 'academy') then
    raise exception 'A board is referral or academy' using errcode = 'invalid_parameter_value';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 places' using errcode = 'invalid_parameter_value';
  end if;
  select b.id, b.status = 'paid' into prize_board, prize_paid from public.monthly_boards b
  where b.kind = p_kind and b.month = board_month and b.status in ('published', 'ended', 'paid');
  return query
  with s as (
    select x.*, pg_catalog.row_number() over (
      order by x.place is null, x.place, x.score desc, x.reached_at, x.user_id) as n
    from private.board_standings(p_kind, board_month) x where not x.excluded
  )
  select s.place, pr.username, pr.avatar_path, private.user_level(s.user_id), 'member'::text,
    s.score, s.qualified,
    case when private.prize_shown(p_kind, prize_board, s.user_id, prize_paid) then
      (select l.amount::text from public.monthly_board_places l where l.board_id = prize_board and l.place = s.place)
    end,
    s.user_id = me
  from s
  join public.profiles pr on pr.id = s.user_id
  where s.n <= p_limit or s.user_id = me
  order by s.n;
end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on public.account_closures from public, anon, authenticated, service_role;
revoke all on public.account_reopenings from public, anon, authenticated, service_role;
revoke all on function private.closure_in_force(uuid) from public, anon, authenticated, service_role;
revoke all on function private.is_closed(uuid) from public, anon, authenticated, service_role;
revoke all on function private.prize_shown(text, bigint, uuid, boolean) from public, anon, authenticated, service_role;

revoke all on function public.admin_close_account(uuid, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_reopen_account(uuid, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_account_closure(uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_close_account(uuid, bigint, text, uuid) to authenticated;
grant execute on function public.admin_reopen_account(uuid, text, text, uuid) to authenticated;
grant execute on function public.admin_account_closure(uuid) to authenticated;
