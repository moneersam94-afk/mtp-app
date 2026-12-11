-- Subscribers, the admin's side (task 1.9b): finding an account, everything about it in one
-- place, and a temporary suspension from new trades. Opening a profile is recorded in the
-- audit log: who looked at whom, and when.
--
-- A suspension stops new trades only (by code and by auto-participation). Trades already
-- joined settle as usual, and sign-in, deposits and withdrawals go on: money is never held
-- by it. Pausing withdrawals is the separate control of task 1.8b.

-- Permissions -----------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('subscribers.read', 'Find subscribers and open their profiles. Every opening is recorded.'),
  ('subscribers.manage',
   'Suspend a subscriber from new trades or lift it (fresh two-factor code), and remove a profile picture.');

-- Tables ----------------------------------------------------------------------------------

-- Every suspension as it was decided, and its lift. A suspension with an end time stops on
-- its own at that time; a lift is recorded only for one stopped by hand.
create table public.user_suspensions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  request_id uuid not null unique,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  ends_at timestamptz,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default pg_catalog.now(),
  lifted_at timestamptz,
  lifted_by uuid references public.profiles (id),
  lift_reason text check (char_length(btrim(lift_reason)) between 3 and 500),
  lift_request_id uuid unique,
  check (ends_at is null or ends_at > created_at),
  check ((lifted_at is null) = (lift_request_id is null)),
  check ((lifted_at is null) = (lifted_by is null)),
  check ((lifted_at is null) = (lift_reason is null))
);
alter table public.user_suspensions enable row level security;
create index user_suspensions_user on public.user_suspensions (user_id, created_at);

-- Every picture the admin removed, and why.
create table public.avatar_removals (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  request_id uuid not null unique,
  avatar_path text not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  removed_by uuid not null references public.profiles (id),
  removed_at timestamptz not null default pg_catalog.now()
);
alter table public.avatar_removals enable row level security;
create index avatar_removals_user on public.avatar_removals (user_id, removed_at);

-- Kept as decided: a suspension changes once, when it is lifted; nothing is ever deleted.
create function private.guard_subscriber_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Nested: a row of the other table has no lifted_at to read.
  if tg_op = 'UPDATE' and tg_table_name = 'user_suspensions' then
    if old.lifted_at is null and new.lifted_at is not null
      and (new.id, new.user_id, new.request_id, new.reason, new.ends_at, new.created_by, new.created_at)
        is not distinct from
          (old.id, old.user_id, old.request_id, old.reason, old.ends_at, old.created_by, old.created_at)
    then
      return new;
    end if;
  end if;
  raise exception '% rows are kept as they were recorded', tg_table_name using errcode = 'restrict_violation';
end;
$$;

create trigger guard before update or delete on public.user_suspensions
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.user_suspensions
  for each statement execute function private.guard_subscriber_records();
create trigger guard before update or delete on public.avatar_removals
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.avatar_removals
  for each statement execute function private.guard_subscriber_records();

-- Suspension ------------------------------------------------------------------------------

create function private.is_suspended(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_suspensions s
    where s.user_id = p_user and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > pg_catalog.now())
  );
$$;

-- Every join, by code or by auto-participation, writes a participation: a suspended account
-- cannot get one. The whole join is undone with it, money movement included.
create function private.refuse_suspended_join()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_suspended(new.user_id) then
    raise exception 'This account is suspended from new trades'
      using errcode = 'PT409', hint = 'suspended';
  end if;
  return new;
end;
$$;

create trigger refuse_suspended before insert on public.trade_participations
  for each row execute function private.refuse_suspended_join();

-- What the account itself is told: that it is suspended, and until when. The admin's
-- reason stays with the admin.
create function public.get_my_suspension()
returns table (suspended boolean, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_suspended(me),
    (select s.ends_at from public.user_suspensions s
     where s.user_id = me and s.lifted_at is null
       and (s.ends_at is null or s.ends_at > pg_catalog.now())
     order by s.id desc limit 1)
  from (select private.require_user() as me) caller;
$$;

-- Suspends an account from new trades (fresh two-factor code, a reason, an optional end).
-- Returns the suspension's id; the same request id returns it again.
create function public.suspend_user(p_user uuid, p_reason text, p_ends_at timestamptz, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  done public.user_suspensions;
  new_id bigint;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.user_suspensions s where s.request_id = p_request_id;
  if found then
    if done.user_id <> p_user then
      raise exception 'This request id was used for another account' using errcode = 'invalid_parameter_value';
    end if;
    return done.id;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  if p_ends_at is not null and p_ends_at <= pg_catalog.now() then
    raise exception 'The end must be in the future' using errcode = 'invalid_parameter_value', hint = 'ends_at';
  end if;

  -- One decision at a time per account.
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  if private.is_suspended(p_user) then
    raise exception 'This account is already suspended' using errcode = 'PT409', hint = 'already_suspended';
  end if;

  insert into public.user_suspensions (user_id, request_id, reason, ends_at, created_by)
  values (p_user, p_request_id, why, p_ends_at, auth.uid())
  returning id into new_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.suspended', pg_catalog.jsonb_build_object('ends_at', p_ends_at),
    'account.suspended:' || new_id);
  perform private.audit('subscriber.suspend', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('suspension_id', new_id, 'ends_at', p_ends_at), why);
  return new_id;
end;
$$;

-- Lifts the account's suspension (fresh two-factor code and a reason). Returns the lifted
-- suspension's id; the same request id returns it again.
create function public.lift_suspension(p_user uuid, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  s public.user_suspensions;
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

  update public.user_suspensions
  set lifted_at = pg_catalog.now(), lifted_by = auth.uid(), lift_reason = why, lift_request_id = p_request_id
  where id = s.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.unsuspended', '{}'::jsonb, 'account.unsuspended:' || s.id);
  perform private.audit('subscriber.lift_suspension', 'user', p_user::text,
    pg_catalog.jsonb_build_object('suspension_id', s.id, 'ends_at', s.ends_at), null, why);
  return s.id;
end;
$$;

-- Pictures --------------------------------------------------------------------------------

-- Takes a picture off an account (a reason). Returns the file's path, for the admin's screen
-- to delete the file; the same request id returns it again.
create function public.admin_remove_avatar(p_user uuid, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  done public.avatar_removals;
  current_path text;
begin
  perform private.require_permission('subscribers.manage');
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.avatar_removals r where r.request_id = p_request_id;
  if found then
    if done.user_id <> p_user then
      raise exception 'This request id was used for another account' using errcode = 'invalid_parameter_value';
    end if;
    return done.avatar_path;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  select p.avatar_path into current_path from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  if current_path is null then
    raise exception 'This account has no picture' using errcode = 'PT409', hint = 'no_picture';
  end if;

  update public.profiles set avatar_path = null where id = p_user;
  insert into public.avatar_removals (user_id, request_id, avatar_path, reason, removed_by)
  values (p_user, p_request_id, current_path, why, auth.uid());
  perform private.audit('subscriber.remove_avatar', 'user', p_user::text,
    pg_catalog.jsonb_build_object('avatar_path', current_path), null, why);
  return current_path;
end;
$$;

-- The admin may delete a picture's file once no account uses it.
create function public.avatar_admin_can_remove(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('subscribers.manage')
    and not exists (select 1 from public.profiles p where p.avatar_path = p_name);
$$;

create policy avatars_admin_remove on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.avatar_admin_can_remove(name));
-- Removing goes through the storage API, which reads the row it removes: the same check.
create policy avatars_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and public.avatar_admin_can_remove(name));

-- Reading ---------------------------------------------------------------------------------

-- LIKE treats % and _ as wildcards; a username may contain _.
create function private.like_escape(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_text, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- Finds accounts: the exact referral code or deposit address, the start of a username or an
-- email, or part of the name on an identity submission. Without a query, the newest. At
-- most 50, newest first.
create function public.admin_search_subscribers(p_query text default null)
returns table (
  user_id uuid,
  username text,
  email text,
  full_name text,
  referral_code text,
  avatar_path text,
  created_at timestamptz,
  kyc_status text,
  suspended boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  pattern text;
begin
  perform private.require_permission('subscribers.read');
  if q is not null and pg_catalog.char_length(q) < 3 then
    raise exception 'Type at least 3 characters' using errcode = 'invalid_parameter_value', hint = 'short';
  end if;
  if q is not null and pg_catalog.char_length(q) > 100 then
    raise exception 'The search is too long' using errcode = 'invalid_parameter_value', hint = 'long';
  end if;
  pattern := private.like_escape(pg_catalog.lower(q));

  return query
  select p.id, p.username, u.email::text,
    (select k.full_name from public.kyc_submissions k where k.user_id = p.id order by k.id desc limit 1),
    p.referral_code, p.avatar_path, p.created_at,
    coalesce((select ks.status from public.kyc_status ks where ks.user_id = p.id), 'unverified'),
    private.is_suspended(p.id)
  from public.profiles p
  join auth.users u on u.id = p.id
  where q is null
    or p.referral_code = pg_catalog.upper(q)
    or p.username like pattern || '%'
    or pg_catalog.lower(u.email) like pattern || '%'
    or exists (select 1 from public.deposit_addresses d
               where d.user_id = p.id and pg_catalog.lower(d.address) = pg_catalog.lower(q))
    or exists (select 1 from public.kyc_submissions k
               where k.user_id = p.id and pg_catalog.lower(k.full_name) like '%' || pattern || '%')
  order by p.created_at desc, p.id
  limit 50;
end;
$$;

-- Everything about one account, for the admin's profile screen. Amounts are exact text.
-- Each opening is recorded in the audit log.
create function public.admin_open_subscriber(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform private.require_permission('subscribers.read');
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  perform private.audit('subscriber.open', 'user', p_user::text, null, null, null);

  select pg_catalog.jsonb_build_object(
    'account', (
      select pg_catalog.jsonb_build_object(
        'id', p.id, 'email', u.email, 'username', p.username, 'avatar_path', p.avatar_path,
        'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at,
        'referral_code', p.referral_code,
        'two_factor', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
        'roles', coalesce((select pg_catalog.jsonb_agg(r.role_key order by r.role_key)
                           from public.user_roles r where r.user_id = p.id), '[]'::jsonb))
      from public.profiles p join auth.users u on u.id = p.id where p.id = p_user),
    'kyc', (
      select pg_catalog.jsonb_build_object(
        'status', coalesce(ks.status, 'unverified'), 'reason', ks.reason,
        'full_name', k.full_name, 'country', k.country, 'document_type', k.document_type,
        'submitted_at', k.created_at)
      from (select 1) one
      left join public.kyc_status ks on ks.user_id = p_user
      left join lateral (select * from public.kyc_submissions x where x.user_id = p_user
                         order by x.id desc limit 1) k on true),
    'suspensions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'reason', s.reason, 'ends_at', s.ends_at, 'created_at', s.created_at,
        'created_by', cb.email, 'lifted_at', s.lifted_at, 'lift_reason', s.lift_reason,
        'lifted_by', lb.email,
        'active', s.lifted_at is null and (s.ends_at is null or s.ends_at > pg_catalog.now()))
        order by s.id desc)
      from public.user_suspensions s
      left join auth.users cb on cb.id = s.created_by
      left join auth.users lb on lb.id = s.lifted_by
      where s.user_id = p_user), '[]'::jsonb),
    'withdrawal_controls', (
      select pg_catalog.jsonb_build_object('paused', c.paused, 'address_locked', c.address_locked,
        'reason', c.reason, 'updated_at', c.updated_at)
      from public.withdrawal_user_controls c where c.user_id = p_user),
    'balances', (
      select pg_catalog.jsonb_build_object(
        'available', coalesce(pg_catalog.max(a.balance) filter (where a.code = 'available'), 0)::numeric(20, 6)::text,
        'in_trades', coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_trades'), 0)::numeric(20, 6)::text,
        'pending_withdrawal',
          coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_withdrawal'), 0)::numeric(20, 6)::text,
        'pending_rewards',
          coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_rewards'), 0)::numeric(20, 6)::text)
      from public.ledger_accounts a where a.owner_id = p_user),
    'history', coalesce((
      select pg_catalog.jsonb_agg(h order by h.id desc) from (
        select e.id, t.created_at, t.type, ty.category, a.code as account,
          (-e.amount)::numeric(20, 6)::text as amount, t.reference_type, t.reference_id
        from public.ledger_entries e
        join public.ledger_accounts a on a.id = e.account_id and a.owner_id = p_user
        join public.ledger_transactions t on t.id = e.transaction_id
        join public.ledger_transaction_types ty on ty.key = t.type
        order by e.id desc
        limit 100) h), '[]'::jsonb),
    'trades', coalesce((
      select pg_catalog.jsonb_agg(x order by x.joined_at desc, x.id desc) from (
        select pa.id, tr.id as trade_id, tr.code, tr.instrument, private.trade_phase(tr) as phase,
          pa.amount::text as amount, pa.status, pa.source, pa.joined_at,
          l.result_percent::text as result_percent,
          (l.profit - l.loss - l.fee)::numeric(20, 6)::text as net
        from public.trade_participations pa
        join public.trades tr on tr.id = pa.trade_id
        left join lateral (select * from public.trade_settlement_lines s where s.participation_id = pa.id
                           order by s.version desc limit 1) l on true
        where pa.user_id = p_user
        order by pa.joined_at desc, pa.id desc
        limit 100) x), '[]'::jsonb),
    'deposits', coalesce((
      select pg_catalog.jsonb_agg(x order by x.id desc) from (
        select d.id, d.amount::text as amount, d.currency, d.status, d.hold_reason, d.tx_hash,
          d.created_at
        from public.deposits d where d.user_id = p_user
        order by d.id desc limit 100) x), '[]'::jsonb),
    'withdrawals', coalesce((
      select pg_catalog.jsonb_agg(x order by x.id desc) from (
        select w.id, w.amount::text as amount, w.fee::text as fee, w.net::text as net, w.status,
          w.address, w.tx_hash, w.created_at
        from public.withdrawals w where w.user_id = p_user
        order by w.id desc limit 100) x), '[]'::jsonb),
    'deposit_address', (select d.address from public.deposit_addresses d where d.user_id = p_user
                        order by d.id limit 1),
    'withdrawal_addresses', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'address', w.address, 'status', w.status, 'created_at', w.created_at) order by w.id desc)
      from public.withdrawal_addresses w where w.user_id = p_user), '[]'::jsonb),
    'referrer', (
      select pg_catalog.jsonb_build_object('id', r.id, 'username', r.username, 'email', u.email)
      from public.profiles p
      join public.profiles r on r.id = p.referrer_id
      join auth.users u on u.id = r.id
      where p.id = p_user),
    'referees', coalesce((
      select pg_catalog.jsonb_agg(x order by x.created_at desc) from (
        select r.id, r.username, u.email, r.created_at
        from public.profiles r join auth.users u on u.id = r.id
        where r.referrer_id = p_user
        order by r.created_at desc limit 200) x), '[]'::jsonb),
    'referee_count', (select pg_catalog.count(*) from public.profiles r where r.referrer_id = p_user),
    'second_generation_count', (
      select pg_catalog.count(*) from public.profiles r2
      join public.profiles r1 on r1.id = r2.referrer_id
      where r1.referrer_id = p_user),
    'flags', pg_catalog.jsonb_build_object(
      'same_id_number', coalesce((
        select pg_catalog.jsonb_agg(x order by x.username) from (
          select distinct o.id, o.username, u.email
          from public.kyc_submissions mine
          join public.kyc_submissions other
            on other.id_number_hash = mine.id_number_hash and other.user_id <> mine.user_id
          join public.profiles o on o.id = other.user_id
          join auth.users u on u.id = o.id
          where mine.user_id = p_user) x), '[]'::jsonb),
      'same_withdrawal_address', coalesce((
        select pg_catalog.jsonb_agg(x order by x.address, x.username) from (
          select distinct o.id, o.username, u.email, mine.address
          from public.withdrawal_addresses mine
          join public.withdrawal_addresses other
            on pg_catalog.lower(other.address) = pg_catalog.lower(mine.address)
              and other.user_id <> mine.user_id
          join public.profiles o on o.id = other.user_id
          join auth.users u on u.id = o.id
          where mine.user_id = p_user) x), '[]'::jsonb))
  ) into result;
  return result;
end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on function private.guard_subscriber_records() from public, anon, authenticated, service_role;
revoke all on function private.is_suspended(uuid) from public, anon, authenticated, service_role;
revoke all on function private.refuse_suspended_join() from public, anon, authenticated, service_role;
revoke all on function private.like_escape(text) from public, anon, authenticated, service_role;
revoke all on function public.get_my_suspension() from public, anon, authenticated, service_role;
revoke all on function public.suspend_user(uuid, text, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.lift_suspension(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_remove_avatar(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.avatar_admin_can_remove(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_search_subscribers(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_open_subscriber(uuid) from public, anon, authenticated, service_role;

grant execute on function public.get_my_suspension() to authenticated;
grant execute on function public.suspend_user(uuid, text, timestamptz, uuid) to authenticated;
grant execute on function public.lift_suspension(uuid, text, uuid) to authenticated;
grant execute on function public.admin_remove_avatar(uuid, text, uuid) to authenticated;
grant execute on function public.avatar_admin_can_remove(text) to authenticated;
grant execute on function public.admin_search_subscribers(text) to authenticated;
grant execute on function public.admin_open_subscriber(uuid) to authenticated;
