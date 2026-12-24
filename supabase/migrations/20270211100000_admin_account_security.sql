-- Admin powers, part 2 (approved by the owner on 2026-12-22): resetting an account's
-- two-factor app (and, when asked, its passkeys), unlinking its Google account or wallet
-- (added on 2026-12-24), and changing its email or username, from the admin panel and inside
-- the database only.
--
-- Each needs accounts.security (the username change needs subscribers.manage), a fresh
-- two-factor code and a reason; is recorded once per request id in admin_account_actions
-- and in the audit log; and tells the user. All but the username change also end every
-- session and hold withdrawals for withdrawals.address_change_freeze (48 hours, the same
-- freeze the owner set for an address change): no new request and no approval meanwhile.
-- The email change also tells the old address, so a takeover through support is seen.
-- An account with a role is never changed here.

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('accounts.security',
   'Reset an account''s two-factor app and passkeys, unlink its Google account or wallet, and change its email. Holds its withdrawals for the address-change freeze. Needs a fresh two-factor code.');

-- Notifications ---------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('account.email_changed', 'security', true, true),
  ('account.email_changed_old', 'security', true, false),
  ('account.username_changed', 'security', true, true),
  ('account.withdrawals_held', 'security', true, true);
alter table public.notification_events enable trigger guard;

-- Tables ----------------------------------------------------------------------------------

alter table public.admin_account_actions drop constraint admin_account_actions_action_check;
alter table public.admin_account_actions
  add constraint admin_account_actions_action_check
  check (action in ('sign_out', 'reset_two_factor', 'unlink_google', 'unlink_wallet', 'change_email',
    'change_username'));

-- A hold on an account's withdrawals after a security change by the admin. Kept as decided.
create table public.withdrawal_holds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  action_id bigint not null unique references public.admin_account_actions (id),
  until timestamptz not null,
  created_at timestamptz not null default pg_catalog.now(),
  check (until > created_at)
);
alter table public.withdrawal_holds enable row level security;
create index withdrawal_holds_user on public.withdrawal_holds (user_id, until);

create trigger guard before update or delete on public.withdrawal_holds
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.withdrawal_holds
  for each statement execute function private.guard_subscriber_records();

-- Helpers ---------------------------------------------------------------------------------

-- The end of the account's withdrawal hold, or null when there is none now.
create function private.withdrawal_hold_until(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.max(h.until) from public.withdrawal_holds h
  where h.user_id = p_user and h.until > pg_catalog.now();
$$;

-- Records the action and, for a security change, holds withdrawals, ends every session and
-- tells the user until when. Returns the action's id.
create function private.record_account_action(p_user uuid, p_action text, p_reason text, p_request_id uuid,
  p_hold boolean)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
  held timestamptz;
begin
  insert into public.admin_account_actions (user_id, action, request_id, reason, created_by)
  values (p_user, p_action, p_request_id, p_reason, auth.uid())
  returning id into new_id;
  if p_hold then
    held := pg_catalog.now() + private.setting_duration('withdrawals.address_change_freeze');
    insert into public.withdrawal_holds (user_id, action_id, until) values (p_user, new_id, held);
    perform private.revoke_user_sessions(p_user);
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'account.withdrawals_held', pg_catalog.jsonb_build_object('until', held),
      'account.withdrawals_held:' || new_id);
  end if;
  return new_id;
end;
$$;

-- The action already recorded for this request id, or null. Raises when the id was used for
-- something else.
create function private.repeated_account_action(p_user uuid, p_action text, p_request_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  done public.admin_account_actions;
begin
  select * into done from public.admin_account_actions a where a.request_id = p_request_id;
  if not found then
    return null;
  end if;
  if done.user_id <> p_user or done.action <> p_action then
    raise exception 'This request id was used for another action' using errcode = 'invalid_parameter_value';
  end if;
  return done.id;
end;
$$;

-- "ab***@example.com": enough for the user to recognise the address, in a notice.
create function private.mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.left(pg_catalog.split_part(p_email, '@', 1), 2) || '***@' || pg_catalog.split_part(p_email, '@', 2);
$$;

-- What opens the account besides its passkeys: its Google addresses, its linked wallet, whether
-- it has a password, and whether an emailed code works (that needs a confirmed address).
create function private.linked_sign_ins(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'google', coalesce((select pg_catalog.jsonb_agg(coalesce(i.identity_data ->> 'email', '') order by i.created_at, i.id)
                        from auth.identities i where i.user_id = p_user and i.provider = 'google'), '[]'::jsonb),
    'wallet', (select w.address from private.web3_wallets w where w.user_id = p_user),
    'password', coalesce(u.encrypted_password, '') <> '',
    'email_code', coalesce(u.email, '') <> '' and u.email_confirmed_at is not null and u.deleted_at is null)
  from auth.users u where u.id = p_user;
$$;

-- No withdrawal request and no approval while the account's withdrawals are held, and none
-- approved or batched while it is frozen (part 1). Rejecting, and what is on chain, go on.
create or replace function private.refuse_frozen_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  held timestamptz;
begin
  if tg_op = 'INSERT' or (new.status is distinct from old.status
    and ((old.status = 'pending' and new.status = 'approved') or new.status = 'in_batch'))
  then
    if tg_op = 'UPDATE' and private.is_frozen(new.user_id) then
      raise exception 'Withdrawal % belongs to a frozen account', new.id using errcode = 'PT409', hint = 'frozen';
    end if;
    held := private.withdrawal_hold_until(new.user_id);
    if held is not null then
      raise exception 'Withdrawals of this account are held after a security change'
        using errcode = 'PT409', hint = 'security_hold', detail = held::text;
    end if;
  end if;
  return new;
end;
$$;

create trigger refuse_held before insert on public.withdrawals
  for each row execute function private.refuse_frozen_payout();

-- Actions ---------------------------------------------------------------------------------

-- Removes the account's two-factor app and, when asked, its passkeys (fresh code, reason).
-- Each removal sends its own security notice. Returns the action's id; the same request id
-- returns it again.
create function public.admin_reset_two_factor(p_user uuid, p_passkeys boolean, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  apps integer;
  keys integer := 0;
begin
  perform private.require_permission('accounts.security', true);
  done := private.repeated_account_action(p_user, 'reset_two_factor', p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);

  delete from auth.mfa_factors f where f.user_id = p_user and f.factor_type = 'totp';
  get diagnostics apps = row_count;
  if coalesce(p_passkeys, false) then
    delete from auth.webauthn_credentials c where c.user_id = p_user;
    get diagnostics keys = row_count;
  end if;
  if apps + keys = 0 then
    raise exception 'Nothing to reset' using errcode = 'PT409', hint = 'nothing_to_reset';
  end if;
  done := private.record_account_action(p_user, 'reset_two_factor', why, p_request_id, true);
  perform private.audit('subscriber.reset_two_factor', 'user', p_user::text,
    pg_catalog.jsonb_build_object('two_factor_apps', apps, 'passkeys', keys),
    pg_catalog.jsonb_build_object('action_id', done, 'held_until', private.withdrawal_hold_until(p_user)), why);
  return done;
end;
$$;

-- Unlinks the account's Google sign-in or its wallet (p_method: google or wallet), with a
-- fresh code and a reason. Refused unless an emailed code can still open the account. The
-- usual security notice is sent. Returns the action's id; the same request id returns it.
--
-- Supabase Auth links a Google account again, by itself, at its next sign-in while Google's
-- verified address is still the account's email (its automatic linking has no switch). Whoever
-- holds that mailbox can also ask for an emailed code, so this opens nothing new, and the user
-- gets the "Google linked" notice. With another address, Google opens a separate new account.
create function public.admin_unlink_sign_in(p_user uuid, p_method text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  act text;
  was jsonb;
begin
  perform private.require_permission('accounts.security', true);
  if p_method is null or p_method not in ('google', 'wallet') then
    raise exception 'Only Google or the wallet is unlinked here' using errcode = 'invalid_parameter_value';
  end if;
  act := 'unlink_' || p_method;
  done := private.repeated_account_action(p_user, act, p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);
  perform 1 from auth.users u where u.id = p_user for update;
  was := private.linked_sign_ins(p_user);
  if coalesce(was ->> p_method, '[]') = '[]' then
    raise exception 'It is not linked to this account' using errcode = 'PT409', hint = 'not_linked';
  end if;
  if not (was ->> 'email_code')::boolean then
    raise exception 'The account would have no way in: its email is not confirmed'
      using errcode = 'PT409', hint = 'last_method';
  end if;

  if p_method = 'google' then
    delete from auth.identities i where i.user_id = p_user and i.provider = 'google';
    -- An account made with Google has no email sign-in of its own: from now on it is an email
    -- account like the others, and the app asks it to choose a password.
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    select u.id::text, u.id,
      pg_catalog.jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
      'email', pg_catalog.now(), pg_catalog.now()
    from auth.users u
    where u.id = p_user
      and not exists (select 1 from auth.identities i where i.user_id = p_user and i.provider = 'email');
  else
    delete from private.web3_wallets w where w.user_id = p_user;
    -- A signature asked for before this cannot link a wallet after it.
    delete from private.web3_challenges c where c.user_id = p_user;
    perform private.notify_security(p_user, 'security.wallet_unlinked');
  end if;
  done := private.record_account_action(p_user, act, why, p_request_id, true);
  perform private.audit('subscriber.' || act, 'user', p_user::text, was,
    private.linked_sign_ins(p_user) || pg_catalog.jsonb_build_object('action_id', done,
      'held_until', private.withdrawal_hold_until(p_user)), why);
  return done;
end;
$$;

-- Changes the account's email (fresh code, reason). The new address counts as confirmed:
-- the admin checked it. Both addresses are told. Returns the action's id; the same request
-- id returns it again.
create function public.admin_change_email(p_user uuid, p_email text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  wanted text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  was text;
begin
  perform private.require_permission('accounts.security', true);
  done := private.repeated_account_action(p_user, 'change_email', p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);
  if pg_catalog.char_length(wanted) > 254 or wanted !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Not an email address' using errcode = 'invalid_parameter_value', hint = 'email';
  end if;
  select u.email into was from auth.users u where u.id = p_user for update;
  if pg_catalog.lower(coalesce(was, '')) = wanted then
    raise exception 'This is already the account''s email' using errcode = 'PT409', hint = 'same_email';
  end if;
  if exists (select 1 from auth.users u where pg_catalog.lower(u.email) = wanted and u.id <> p_user) then
    raise exception 'Another account uses this email' using errcode = 'PT409', hint = 'email_taken';
  end if;

  -- Queued while the old address is still the account's: it goes there.
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.email_changed_old', pg_catalog.jsonb_build_object('email', private.mask_email(wanted)),
    'account.email_changed_old:' || p_request_id);
  update auth.users
  set email = wanted, email_confirmed_at = pg_catalog.now(), email_change = '',
    email_change_token_new = '', email_change_token_current = ''
  where id = p_user;
  update auth.identities i
  set identity_data = i.identity_data || pg_catalog.jsonb_build_object('email', wanted, 'email_verified', true)
  where i.user_id = p_user and i.provider = 'email';
  done := private.record_account_action(p_user, 'change_email', why, p_request_id, true);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.email_changed', pg_catalog.jsonb_build_object('email', private.mask_email(wanted)),
    'account.email_changed:' || done);
  perform private.audit('subscriber.change_email', 'user', p_user::text,
    pg_catalog.jsonb_build_object('email', was), pg_catalog.jsonb_build_object('email', wanted, 'action_id', done), why);
  return done;
end;
$$;

-- Changes the account's username (fresh code, reason), under the same form and reserved
-- list as the user's own choice, but outside the change period, whose clock it leaves as is.
-- The old name stays its holder's. Returns the action's id; the same request id returns it.
create function public.admin_change_username(p_user uuid, p_username text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  wanted text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_username, '')));
  current_name text;
  status text;
begin
  perform private.require_permission('subscribers.manage', true);
  done := private.repeated_account_action(p_user, 'change_username', p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);
  select p.username into current_name from public.profiles p where p.id = p_user;
  status := private.username_status(p_user, wanted);
  if status = 'invalid' then
    raise exception 'A username has 3 to 20 lowercase letters, digits, _ or .'
      using errcode = 'invalid_parameter_value', hint = 'invalid';
  elsif status in ('taken', 'reserved') then
    raise exception 'This username cannot be used' using errcode = 'PT409', hint = status;
  end if;
  if wanted = current_name then
    raise exception 'This is already the account''s username' using errcode = 'PT409', hint = 'same_username';
  end if;

  insert into public.username_claims (username, user_id) values (wanted, p_user)
  on conflict (username) do nothing;
  if not exists (select 1 from public.username_claims c where c.username = wanted and c.user_id = p_user) then
    raise exception 'This username cannot be used' using errcode = 'PT409', hint = 'taken';
  end if;
  update public.profiles p set username = wanted where p.id = p_user;
  insert into public.username_changes (user_id, request_id, old_username, new_username)
  values (p_user, p_request_id, current_name, wanted);
  done := private.record_account_action(p_user, 'change_username', why, p_request_id, false);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.username_changed', pg_catalog.jsonb_build_object('username', wanted),
    'account.username_changed:' || done);
  perform private.audit('subscriber.change_username', 'user', p_user::text,
    pg_catalog.jsonb_build_object('username', current_name), pg_catalog.jsonb_build_object('username', wanted, 'action_id', done), why);
  return done;
end;
$$;

-- Reading ---------------------------------------------------------------------------------

-- Part 1's standing, with the security picture: the two-factor apps and passkeys, what else is
-- linked (the wallet shortened), and the withdrawal hold in force.
create or replace function public.admin_account_standing(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  linked jsonb;
begin
  perform private.require_permission('subscribers.read');
  linked := private.linked_sign_ins(p_user);
  return pg_catalog.jsonb_build_object(
    'frozen', private.is_frozen(p_user),
    'sessions', (select pg_catalog.count(*) from auth.sessions s where s.user_id = p_user),
    'two_factor_apps', (select pg_catalog.count(*) from auth.mfa_factors f
                        where f.user_id = p_user and f.factor_type = 'totp' and f.status = 'verified'),
    'passkeys', (select pg_catalog.count(*) from auth.webauthn_credentials c where c.user_id = p_user),
    'linked', linked || pg_catalog.jsonb_build_object('wallet',
      pg_catalog.left(linked ->> 'wallet', 6) || '…' || pg_catalog.right(linked ->> 'wallet', 4)),
    'withdrawals_held_until', private.withdrawal_hold_until(p_user),
    'scopes', coalesce((
      select pg_catalog.jsonb_object_agg(s.id::text, s.scope)
      from public.user_suspensions s where s.user_id = p_user), '{}'::jsonb),
    'actions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'action', a.action, 'reason', a.reason, 'created_at', a.created_at,
        'created_by', u.email) order by a.id desc)
      from public.admin_account_actions a left join auth.users u on u.id = a.created_by
      where a.user_id = p_user), '[]'::jsonb));
end;
$$;

-- The email worker: unchanged but for the notice to the old address after an email change.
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
    -- The notice of an email change goes to the old address on purpose (admin powers, part 2).
    if (job.current_email is distinct from job.recipient and job.event <> 'account.email_changed_old')
      or job.email_confirmed_at is null or job.deleted_at is not null then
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

-- Grants ----------------------------------------------------------------------------------

revoke all on public.withdrawal_holds from public, anon, authenticated, service_role;

revoke all on function private.withdrawal_hold_until(uuid) from public, anon, authenticated, service_role;
revoke all on function private.record_account_action(uuid, text, text, uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function private.repeated_account_action(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.linked_sign_ins(uuid) from public, anon, authenticated, service_role;
revoke all on function private.mask_email(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_reset_two_factor(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_unlink_sign_in(uuid, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_change_email(uuid, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_change_username(uuid, text, text, uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_reset_two_factor(uuid, boolean, text, uuid) to authenticated;
grant execute on function public.admin_unlink_sign_in(uuid, text, text, uuid) to authenticated;
grant execute on function public.admin_change_email(uuid, text, text, uuid) to authenticated;
grant execute on function public.admin_change_username(uuid, text, text, uuid) to authenticated;
