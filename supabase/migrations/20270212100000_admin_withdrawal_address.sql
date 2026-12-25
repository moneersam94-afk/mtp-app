-- Admin powers, part 3 (approved by the owner on 2026-12-22, option A): the admin sets a
-- subscriber's withdrawal address on their behalf, or revokes the approved one.
--
-- Never silently: each needs withdrawals.address_override, a fresh two-factor code, a
-- reason and the subscriber's own support ticket asking for it; it is recorded once per
-- request id (admin_account_actions, audit log) and the subscriber is told by email and in
-- the app. An address set by the admin is approved at once but frozen for
-- withdrawals.address_change_freeze (48 hours), first address or not, and the withdrawal
-- queue marks every withdrawal to it. The same rules as the subscriber's own request apply
-- to the address itself (format, blocked list, platform deposit addresses), and a locked
-- address must be unlocked first. Withdrawals already requested keep their address: the
-- admin may reject them.

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('withdrawals.address_override',
   'Set or revoke a subscriber''s withdrawal address for them, on their support ticket. Needs a fresh two-factor code.');

-- Notifications ---------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('withdrawal.address_set', 'security', true, true),
  ('withdrawal.address_revoked', 'security', true, true);
alter table public.notification_events enable trigger guard;

-- Tables ----------------------------------------------------------------------------------

alter table public.admin_account_actions drop constraint admin_account_actions_action_check;
alter table public.admin_account_actions
  add constraint admin_account_actions_action_check
  check (action in ('sign_out', 'reset_two_factor', 'unlink_google', 'unlink_wallet', 'change_email',
    'change_username', 'set_address', 'revoke_address'));

-- Helpers ---------------------------------------------------------------------------------

-- "0x1234…abcd": enough for the subscriber to recognise an address in a notice.
create function private.short_address(p_address text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.left(p_address, 6) || '…' || pg_catalog.right(p_address, 4);
$$;

-- The checks both actions share, after the account's own (part 1): the subscriber's ticket
-- and no address lock. Returns the reason, trimmed.
create function private.require_address_override(p_user uuid, p_ticket_id bigint, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_account_action(p_user, p_reason, p_request_id);
begin
  if p_ticket_id is null or not exists (
    select 1 from public.support_tickets t where t.id = p_ticket_id and t.user_id = p_user
  ) then
    raise exception 'The subscriber''s own support ticket is required' using errcode = 'invalid_parameter_value',
      hint = 'ticket';
  end if;
  if exists (select 1 from public.withdrawal_user_controls c where c.user_id = p_user and c.address_locked) then
    raise exception 'The address of this account is locked; unlock it first' using errcode = 'PT409',
      hint = 'address_locked';
  end if;
  -- An open request of the subscriber's own ends: the admin's decision replaces it.
  update public.withdrawal_addresses a set status = 'cancelled'
  where a.user_id = p_user and a.status in ('awaiting_email', 'pending_review');
  return why;
end;
$$;

-- Actions ---------------------------------------------------------------------------------

-- Sets the subscriber's withdrawal address (fresh code, reason, their ticket). Returns the
-- action's id; the same request id returns it again.
create function public.admin_set_withdrawal_address(p_user uuid, p_address text, p_ticket_id bigint,
  p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  wanted text;
  before_row public.withdrawal_addresses;
  added public.withdrawal_addresses;
begin
  perform private.require_permission('withdrawals.address_override', true);
  done := private.repeated_account_action(p_user, 'set_address', p_request_id);
  if done is not null then
    return done;
  end if;
  wanted := private.parse_address(p_address);
  perform private.check_address_allowed(wanted);
  why := private.require_address_override(p_user, p_ticket_id, p_reason, p_request_id);
  select * into before_row from public.withdrawal_addresses a where a.user_id = p_user and a.status = 'approved';
  if before_row.address = wanted then
    raise exception 'This is already the approved address' using errcode = 'PT409', hint = 'same_address';
  end if;

  update public.withdrawal_addresses set status = 'replaced' where id = before_row.id;
  insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, reviewed_at,
    reviewed_by, review_request_id, review_reason, frozen_until)
  values (p_user, wanted, 'approved', before_row.id is not null, pg_catalog.gen_random_uuid(), pg_catalog.now(),
    auth.uid(), p_request_id, why,
    pg_catalog.now() + private.setting_duration('withdrawals.address_change_freeze'))
  returning * into added;
  done := private.record_account_action(p_user, 'set_address', why, p_request_id, false);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'withdrawal.address_set',
    pg_catalog.jsonb_build_object('address', private.short_address(wanted), 'frozen_until', added.frozen_until),
    'withdrawal.address_set:' || done);
  perform private.audit('withdrawal_address.admin_set', 'user', p_user::text,
    pg_catalog.jsonb_build_object('address', before_row.address, 'address_id', before_row.id),
    pg_catalog.jsonb_build_object('address', wanted, 'address_id', added.id, 'ticket_id', p_ticket_id,
      'frozen_until', added.frozen_until, 'action_id', done), why);
  return done;
end;
$$;

-- Revokes the subscriber's approved withdrawal address (fresh code, reason, their ticket):
-- they ask for a new one through the usual flow. Returns the action's id; the same request
-- id returns it again.
create function public.admin_revoke_withdrawal_address(p_user uuid, p_ticket_id bigint, p_reason text,
  p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done bigint;
  before_row public.withdrawal_addresses;
begin
  perform private.require_permission('withdrawals.address_override', true);
  done := private.repeated_account_action(p_user, 'revoke_address', p_request_id);
  if done is not null then
    return done;
  end if;
  why := private.require_address_override(p_user, p_ticket_id, p_reason, p_request_id);
  select * into before_row from public.withdrawal_addresses a where a.user_id = p_user and a.status = 'approved';
  if not found then
    raise exception 'This account has no approved address' using errcode = 'PT409', hint = 'no_address';
  end if;

  update public.withdrawal_addresses set status = 'replaced' where id = before_row.id;
  done := private.record_account_action(p_user, 'revoke_address', why, p_request_id, false);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'withdrawal.address_revoked',
    pg_catalog.jsonb_build_object('address', private.short_address(before_row.address)),
    'withdrawal.address_revoked:' || done);
  perform private.audit('withdrawal_address.admin_revoke', 'user', p_user::text,
    pg_catalog.jsonb_build_object('address', before_row.address, 'address_id', before_row.id),
    pg_catalog.jsonb_build_object('ticket_id', p_ticket_id, 'action_id', done), why);
  return done;
end;
$$;

-- Reading ---------------------------------------------------------------------------------

-- The withdrawal queue as the level work left it (the level and its priority), with two more
-- columns: whether the address was set by the admin (part 3) and whether the account is
-- frozen (part 1).
drop function public.admin_list_withdrawals(text);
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
  user_paused boolean,
  user_level text,
  priority boolean,
  address_set_by_admin boolean,
  user_frozen boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return query
  with listed as (
    select w.*, private.user_level(w.user_id) as level_now
    from public.withdrawals w
    where case when p_status is null
      then w.status in ('pending', 'approved', 'in_batch', 'broadcast')
      else w.status = p_status end
    order by w.id desc
    limit 200
  )
  select w.id, w.user_id, u.email::text, w.address, w.amount::text, w.fee::text, w.net::text, w.status,
    w.created_at, w.email_confirmed_at, w.approved_at, w.batch_id, w.tx_hash, w.broadcast_at, w.problem,
    w.problem_detail, w.finished_at, w.end_reason,
    coalesce(k.status, 'unverified'), a.reviewed_at,
    (select count(*)::integer from public.withdrawals s
     where s.user_id = w.user_id and s.status = 'sent' and s.id < w.id),
    coalesce(c.paused, false),
    w.level_now,
    private.level_withdrawal_priority(w.level_now),
    exists (select 1 from public.admin_account_actions x
            where x.request_id = a.review_request_id and x.action = 'set_address'),
    private.is_frozen(w.user_id)
  from listed w
  join auth.users u on u.id = w.user_id
  join public.withdrawal_addresses a on a.id = w.address_id
  left join public.kyc_status k on k.user_id = w.user_id
  left join public.withdrawal_user_controls c on c.user_id = w.user_id
  order by
    w.status = 'pending'
      and private.level_withdrawal_priority(w.level_now) desc,
    w.id desc;
end;
$$;

-- For the admin's profile page: the approved address, when it was approved, whether the
-- admin set it, and until when withdrawals to it wait.
create function public.admin_withdrawal_address(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('withdrawals.manage');
  return (
    select pg_catalog.jsonb_build_object(
      'address', a.address, 'approved_at', a.reviewed_at, 'frozen_until', a.frozen_until,
      'set_by_admin', exists (select 1 from public.admin_account_actions x
                              where x.request_id = a.review_request_id and x.action = 'set_address'),
      'locked', coalesce((select c.address_locked from public.withdrawal_user_controls c where c.user_id = p_user), false))
    from public.withdrawal_addresses a where a.user_id = p_user and a.status = 'approved'
  );
end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on function private.short_address(text) from public, anon, authenticated, service_role;
revoke all on function private.require_address_override(uuid, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_withdrawal_address(uuid, text, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_revoke_withdrawal_address(uuid, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_withdrawals(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_withdrawal_address(uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_set_withdrawal_address(uuid, text, bigint, text, uuid) to authenticated;
grant execute on function public.admin_revoke_withdrawal_address(uuid, bigint, text, uuid) to authenticated;
grant execute on function public.admin_list_withdrawals(text) to authenticated;
grant execute on function public.admin_withdrawal_address(uuid) to authenticated;
