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
--   addresses of their devices.
-- * Keeps, unchanged: the ledger, deposits, withdrawals and their addresses, trades and
--   positions, support tickets, identity checks and their documents, the audit log and
--   device fingerprints. These stay for the legal retention period, which the owner's lawyer
--   has not given yet; nothing deletes them for now.
-- * Keeps the profile and its place in the referral tree, without the name.
-- * Sends one last email to the address being removed, so a closure nobody asked for is
--   noticed.

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('accounts.close',
   'Close a subscriber''s account on their own support ticket, once every balance is zero. Needs a fresh two-factor code.');

-- The closures ----------------------------------------------------------------------------

create table public.account_closures (
  user_id uuid primary key references public.profiles (id),
  request_id uuid not null unique,
  ticket_id bigint not null references public.support_tickets (id),
  reason text not null check (pg_catalog.char_length(reason) between 3 and 500),
  -- The picture's file, for the app to delete once the profile no longer names it.
  avatar_path text,
  closed_by uuid not null references auth.users (id),
  closed_at timestamptz not null default pg_catalog.now()
);
alter table public.account_closures enable row level security;

create trigger guard before update or delete on public.account_closures
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.account_closures
  for each statement execute function private.guard_subscriber_records();

-- Email only: the account can no longer open the app.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('account.closed', 'security', true, false);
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
  ) or exists (select 1 from public.account_closures c where c.user_id = p_user);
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
    when exists (select 1 from public.account_closures c where c.user_id = auth.uid()) then 'signed_out'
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
  if old.username is not null and new.username is null
    and not exists (select 1 from public.account_closures c where c.user_id = new.id)
  then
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
  if exists (select 1 from public.account_closures c where c.user_id = p_user) then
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
  values (p_user, p_request_id, p_ticket_id, why, picture, auth.uid());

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
  values (p_user, 'account.closed', '{}'::jsonb, 'account.closed:' || p_user::text);

  -- What points to the person.
  update public.profiles set username = null, avatar_path = null where id = p_user;
  update public.device_sightings s set ip = null, ip_cleared_at = pg_catalog.now()
  where s.user_id = p_user and s.ip is not null;
  update auth.users
  set email = null, phone = null, encrypted_password = null, raw_user_meta_data = '{}'::jsonb,
    email_change = '', email_change_token_new = '', email_change_token_current = '',
    banned_until = 'infinity', deleted_at = pg_catalog.now()
  where id = p_user;

  perform private.audit('subscriber.close', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('ticket_id', p_ticket_id), why);
  return picture;
end;
$$;

-- The account's closure, or null while it is open.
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
    where c.user_id = p_user
  );
end;
$$;


-- Grants ----------------------------------------------------------------------------------

revoke all on public.account_closures from public, anon, authenticated, service_role;

revoke all on function public.admin_close_account(uuid, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_account_closure(uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_close_account(uuid, bigint, text, uuid) to authenticated;
grant execute on function public.admin_account_closure(uuid) to authenticated;
