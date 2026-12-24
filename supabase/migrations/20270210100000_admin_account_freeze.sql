-- Admin powers, part 1 (approved by the owner on 2026-12-22): freezing an account and
-- signing it out of every device, from the admin panel and inside the database only.
--
-- A freeze is a suspension with scope 'full'. On top of what a trading suspension stops
-- (new managed trades and new personal positions), a frozen account:
--   * cannot sign in: Supabase Auth refuses an account whose banned_until is in the future,
--     for the email code, password, Google, passkeys and the wallet sign-in alike;
--   * is signed out everywhere: its sessions are deleted (no refresh) and their ids kept in
--     the revoked list, so a token already issued is refused by private.require_user, which
--     every function that moves the account's money calls;
--   * gets no withdrawal approved or batched while frozen. Held withdrawals stay held; the
--     admin may still reject one, which gives the money back to available.
-- Deposits are still credited, trades already joined settle as usual and open personal
-- positions keep their stops. Money is never taken by a freeze.
-- An account holding a role (the owner, future staff) is never frozen or signed out here.

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('accounts.control',
   'Freeze an account (no sign-in, no withdrawals, no new trades) or lift it, and sign an account out of every device. Needs a fresh two-factor code.');

-- Notifications ---------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('account.signed_out', 'security', true, true);
alter table public.notification_events enable trigger guard;

-- Tables ----------------------------------------------------------------------------------

alter table public.user_suspensions
  add column scope text not null default 'trading' check (scope in ('trading', 'full'));

-- The admin's account actions that are not suspensions, with their request id so a repeat
-- changes nothing. Later parts add their own actions to this list.
create table public.admin_account_actions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  action text not null check (action in ('sign_out')),
  request_id uuid not null unique,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.admin_account_actions enable row level security;
create index admin_account_actions_user on public.admin_account_actions (user_id, created_at);

-- Kept as decided: a suspension changes once, when it is lifted; nothing is ever deleted.
-- The scope is part of what never changes.
create or replace function private.guard_subscriber_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Nested: a row of the other tables has no lifted_at to read.
  if tg_op = 'UPDATE' and tg_table_name = 'user_suspensions' then
    if old.lifted_at is null and new.lifted_at is not null
      and (new.id, new.user_id, new.request_id, new.reason, new.ends_at, new.created_by, new.created_at,
           new.scope)
        is not distinct from
          (old.id, old.user_id, old.request_id, old.reason, old.ends_at, old.created_by, old.created_at,
           old.scope)
    then
      return new;
    end if;
  end if;
  raise exception '% rows are kept as they were recorded', tg_table_name using errcode = 'restrict_violation';
end;
$$;

create trigger guard before update or delete on public.admin_account_actions
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.admin_account_actions
  for each statement execute function private.guard_subscriber_records();

-- Helpers ---------------------------------------------------------------------------------

create function private.is_frozen(p_user uuid)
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
  );
$$;

-- Until when Supabase Auth must refuse the account, read from its records: the end of the
-- freeze in force ("no end" is a hundred years), or null when it may sign in. Every action that
-- changes auth.users.banned_until writes this answer and nothing else, so none of them can
-- open an account that another record keeps shut.
create function private.sign_in_ban(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.max(coalesce(s.ends_at, pg_catalog.now() + interval '100 years'))
  from public.user_suspensions s
  where s.user_id = p_user and s.scope = 'full' and s.lifted_at is null
    and (s.ends_at is null or s.ends_at > pg_catalog.now());
$$;

-- Ends every session of the account: no refresh, and the tokens already issued are refused
-- by private.require_user through the revoked list until they expire (one hour). Returns
-- how many sessions there were.
create function private.revoke_user_sessions(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ended integer;
begin
  insert into private.web3_revoked_sessions (session_id)
  select s.id from auth.sessions s where s.user_id = p_user
  on conflict (session_id) do nothing;
  delete from auth.sessions s where s.user_id = p_user;
  get diagnostics ended = row_count;
  delete from private.web3_revoked_sessions where revoked_at < pg_catalog.now() - interval '1 day';
  return ended;
end;
$$;

-- The checks every admin action on another account shares. Returns the reason, trimmed.
create function private.require_account_action(p_user uuid, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  if p_user = auth.uid() then
    raise exception 'Not on your own account' using errcode = 'PT409', hint = 'self';
  end if;
  -- One decision at a time per account.
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.user_roles r where r.user_id = p_user) then
    raise exception 'An account with a role is changed through its roles' using errcode = 'PT409', hint = 'staff';
  end if;
  return why;
end;
$$;

-- A frozen account gets no withdrawal approved or put in a batch. Rejecting one, and what
-- is already on chain, go on.
create function private.refuse_frozen_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
    and ((old.status = 'pending' and new.status = 'approved') or new.status = 'in_batch')
    and private.is_frozen(new.user_id)
  then
    raise exception 'Withdrawal % belongs to a frozen account', new.id using errcode = 'PT409', hint = 'frozen';
  end if;
  return new;
end;
$$;

create trigger refuse_frozen before update of status on public.withdrawals
  for each row execute function private.refuse_frozen_payout();

-- Actions ---------------------------------------------------------------------------------

-- Freezes an account (fresh two-factor code, a reason, an optional end). A trading
-- suspension in force is left as it is (owner's decision of 2026-12-24): it stands again, until
-- its own end, once the freeze ends or is lifted. Returns the suspension's id; the same request
-- id returns it again.
create function public.freeze_account(p_user uuid, p_reason text, p_ends_at timestamptz, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done public.user_suspensions;
  new_id bigint;
  ended integer;
begin
  perform private.require_permission('accounts.control', true);
  select * into done from public.user_suspensions s where s.request_id = p_request_id;
  if found then
    if done.user_id <> p_user or done.scope <> 'full' then
      raise exception 'This request id was used for another action' using errcode = 'invalid_parameter_value';
    end if;
    return done.id;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);
  if p_ends_at is not null and p_ends_at <= pg_catalog.now() then
    raise exception 'The end must be in the future' using errcode = 'invalid_parameter_value', hint = 'ends_at';
  end if;
  if exists (
    select 1 from public.user_suspensions s
    where s.user_id = p_user and s.scope = 'full' and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > pg_catalog.now())
  ) then
    raise exception 'This account is already frozen' using errcode = 'PT409', hint = 'already_suspended';
  end if;

  insert into public.user_suspensions (user_id, request_id, reason, ends_at, created_by, scope)
  values (p_user, p_request_id, why, p_ends_at, auth.uid(), 'full')
  returning id into new_id;
  -- Supabase Auth ends the ban on its own at the freeze's end.
  update auth.users set banned_until = private.sign_in_ban(p_user) where id = p_user;
  ended := private.revoke_user_sessions(p_user);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.suspended', pg_catalog.jsonb_build_object('ends_at', p_ends_at, 'scope', 'full'),
    'account.suspended:' || new_id);
  perform private.audit('subscriber.freeze', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('suspension_id', new_id, 'ends_at', p_ends_at, 'sessions_ended', ended), why);
  return new_id;
end;
$$;

-- Lifts the account's latest suspension in force (fresh two-factor code and a reason). Lifting
-- a freeze also needs accounts.control and lets the account sign in again; a trading suspension
-- under it stays, is told to the user, and is lifted by a second call. Returns the lifted
-- suspension's id; the same request id returns it again.
create or replace function public.lift_suspension(p_user uuid, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  s public.user_suspensions;
  rest public.user_suspensions;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into s from public.user_suspensions x where x.lift_request_id = p_request_id;
  if found then
    if s.user_id <> p_user then
      raise exception 'This request id was used for another account' using errcode = 'invalid_parameter_value';
    end if;
    return s.id;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  select * into s from public.user_suspensions x
  where x.user_id = p_user and x.lifted_at is null
    and (x.ends_at is null or x.ends_at > pg_catalog.now())
  order by x.id desc
  limit 1;
  if not found then
    raise exception 'This account is not suspended' using errcode = 'PT409', hint = 'not_suspended';
  end if;
  if s.scope = 'full' then
    perform private.require_permission('accounts.control', true);
  end if;

  update public.user_suspensions
  set lifted_at = pg_catalog.now(), lifted_by = auth.uid(), lift_reason = why, lift_request_id = p_request_id
  where id = s.id;
  if s.scope = 'full' then
    update auth.users set banned_until = private.sign_in_ban(p_user) where id = p_user;
  end if;
  select * into rest from public.user_suspensions x
  where x.user_id = p_user and x.lifted_at is null
    and (x.ends_at is null or x.ends_at > pg_catalog.now())
  order by x.id desc
  limit 1;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.unsuspended',
    pg_catalog.jsonb_build_object('still_suspended', rest.id is not null, 'ends_at', rest.ends_at),
    'account.unsuspended:' || s.id);
  perform private.audit('subscriber.lift_suspension', 'user', p_user::text,
    pg_catalog.jsonb_build_object('suspension_id', s.id, 'ends_at', s.ends_at, 'scope', s.scope), null, why);
  return s.id;
end;
$$;

-- Signs the account out of every device (fresh two-factor code and a reason). It may sign
-- in again. Returns the action's id; the same request id returns it again.
create function public.admin_sign_out_everywhere(p_user uuid, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  done public.admin_account_actions;
  new_id bigint;
  ended integer;
begin
  perform private.require_permission('accounts.control', true);
  select * into done from public.admin_account_actions a where a.request_id = p_request_id;
  if found then
    if done.user_id <> p_user or done.action <> 'sign_out' then
      raise exception 'This request id was used for another action' using errcode = 'invalid_parameter_value';
    end if;
    return done.id;
  end if;
  why := private.require_account_action(p_user, p_reason, p_request_id);

  insert into public.admin_account_actions (user_id, action, request_id, reason, created_by)
  values (p_user, 'sign_out', p_request_id, why, auth.uid())
  returning id into new_id;
  ended := private.revoke_user_sessions(p_user);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.signed_out', '{}'::jsonb, 'account.signed_out:' || new_id);
  perform private.audit('subscriber.sign_out_everywhere', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('action_id', new_id, 'sessions_ended', ended), why);
  return new_id;
end;
$$;

-- Reading ---------------------------------------------------------------------------------

-- For the admin's profile page: the scope of each suspension, whether the account is
-- frozen, how many sessions it has now, and the account actions taken on it.
create function public.admin_account_standing(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  return pg_catalog.jsonb_build_object(
    'frozen', private.is_frozen(p_user),
    'sessions', (select pg_catalog.count(*) from auth.sessions s where s.user_id = p_user),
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

-- For the app on every page (src/proxy.ts), with a token that may already be revoked:
-- 'frozen', 'signed_out' (this session was ended) or 'ok'. It names no reason.
create function public.get_my_standing()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then 'signed_out'
    when private.is_frozen(auth.uid()) then 'frozen'
    when exists (
      select 1 from private.web3_revoked_sessions r where r.session_id::text = auth.jwt() ->> 'session_id'
    ) then 'signed_out'
    else 'ok'
  end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on public.admin_account_actions from public, anon, authenticated, service_role;

revoke all on function private.is_frozen(uuid) from public, anon, authenticated, service_role;
revoke all on function private.sign_in_ban(uuid) from public, anon, authenticated, service_role;
revoke all on function private.revoke_user_sessions(uuid) from public, anon, authenticated, service_role;
revoke all on function private.require_account_action(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.refuse_frozen_payout() from public, anon, authenticated, service_role;
revoke all on function public.freeze_account(uuid, text, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_sign_out_everywhere(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_account_standing(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_standing() from public, anon, authenticated, service_role;

grant execute on function public.freeze_account(uuid, text, timestamptz, uuid) to authenticated;
grant execute on function public.admin_sign_out_everywhere(uuid, text, uuid) to authenticated;
grant execute on function public.admin_account_standing(uuid) to authenticated;
grant execute on function public.get_my_standing() to authenticated;
