-- Notifications v1, in-app (task 1.10a). Every event is already written to
-- public.notification_outbox in the same transaction as the operation (task 1.5 onwards).
-- This migration delivers them to the in-app notification center:
--   - a catalog of events: each event's category, whether it is locked (always delivered,
--     never muted, never counted against the hourly limit) and whether it shows in the app
--     at all (the withdrawal email code is for email only);
--   - the notifications themselves, one per outbox row that is shown, written by a trigger
--     on the outbox, so delivery is part of the same transaction too;
--   - preferences per category and channel; security and money cannot be switched off;
--   - the account's language, for the texts (and for email and push in 1.10b/c).
-- Email (1.10b) and push (1.10c) read the same outbox later; delivered_at is theirs.
--
-- Owner's decisions (2026-12-05): at most 30 notifications an hour per account besides
-- security and money; read notifications are deleted after 12 months.

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('notifications.hourly_limit', 'notifications', 'integer', 'count', 1, 1000, false, false,
    'At most this many notifications an hour per account. Security and money ones always arrive and are not counted.'),
  ('notifications.retention', 'notifications', 'duration', null, null, null, false, false,
    'Read notifications older than this are deleted from the in-app center.');

insert into public.feature_requirements (feature, setting_key) values
  ('notifications', 'notifications.hourly_limit'),
  ('notifications', 'notifications.retention');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('notifications.hourly_limit', '"30"', pg_catalog.now(),
    'Approved by the owner with the task 1.10a plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000033'),
  ('notifications.retention', '"P12M"', pg_catalog.now(),
    'Approved by the owner with the task 1.10a plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000034');

-- The account's language -------------------------------------------------------------------

alter table public.profiles
  add column language text not null default 'ar' check (language in ('ar', 'en'));

-- The catalog of events ----------------------------------------------------------------------

create table public.notification_events (
  event text primary key check (event ~ '^[a-z]+(\.[a-z_]+)+$'),
  category text not null check (
    category in ('security', 'money', 'trades', 'team', 'levels', 'academy', 'demo', 'announcements', 'admin')
  ),
  -- Always delivered: never muted and not counted against the hourly limit.
  locked boolean not null,
  -- Shown in the in-app center. False for what belongs to another channel only.
  in_app boolean not null,
  -- Security, money and the admin's own events are always locked.
  check (not (category in ('security', 'money', 'admin') and not locked))
);
alter table public.notification_events enable row level security;

insert into public.notification_events (event, category, locked, in_app) values
  -- The code that confirms a withdrawal goes by email only: showing it in the app would
  -- let whoever holds the session confirm it without the mailbox.
  ('security.email_code', 'security', true, false),
  ('account.suspended', 'security', true, true),
  ('account.unsuspended', 'security', true, true),
  ('kyc.approved', 'security', true, true),
  ('kyc.rejected', 'security', true, true),
  ('kyc.revoked', 'security', true, true),
  ('withdrawal.address_approved', 'security', true, true),
  ('withdrawal.address_rejected', 'security', true, true),
  ('deposit.credited', 'money', true, true),
  ('deposit.held', 'money', true, true),
  ('deposit.released', 'money', true, true),
  ('withdrawal.requested', 'money', true, true),
  ('withdrawal.approved', 'money', true, true),
  ('withdrawal.rejected', 'money', true, true),
  ('withdrawal.sent', 'money', true, true),
  ('trade.corrected', 'money', true, true),
  ('referral.share_corrected', 'money', true, true),
  -- Trades: news and auto-participation may be muted; what changes a trade the account
  -- is in may not.
  ('trade.new', 'trades', false, true),
  ('trade.auto_joined', 'trades', false, true),
  ('trade.auto_skipped', 'trades', false, true),
  ('trade.limits_changed', 'trades', true, true),
  ('trade.closed', 'trades', true, true),
  ('trade.cancelled', 'trades', true, true),
  ('referral.share', 'team', false, true),
  ('admin.withdrawal_problem', 'admin', true, true);

-- Every event written to the outbox must be in the catalog: a new event without a
-- category fails its tests instead of disappearing.
alter table public.notification_outbox
  add constraint notification_outbox_event_known
  foreign key (event) references public.notification_events (event);

-- The notifications ----------------------------------------------------------------------------

create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  outbox_id bigint not null unique references public.notification_outbox (id),
  event text not null references public.notification_events (event),
  category text not null,
  payload jsonb not null check (pg_catalog.jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz
);
alter table public.notifications enable row level security;
create index notifications_user on public.notifications (user_id, id desc);
create index notifications_unread on public.notifications (user_id) where read_at is null;
create index notifications_recent on public.notifications (user_id, created_at);
create index notifications_old_read on public.notifications (created_at) where read_at is not null;

-- Read only by the account it is for. Writing goes through the functions below. The live
-- update (Supabase Realtime) needs this read rule; it sends a row only to its owner.
create policy notifications_read_own on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.notifications to authenticated;

create table public.notification_preferences (
  user_id uuid not null references auth.users (id),
  category text not null check (category in ('trades', 'team', 'levels', 'academy', 'demo', 'announcements')),
  channel text not null check (channel in ('in_app', 'email', 'push')),
  enabled boolean not null,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, category, channel)
);
alter table public.notification_preferences enable row level security;

-- A notification changes once, when it is read. The catalog never changes.
create function private.guard_notifications()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'notification_events' then
    raise exception 'The notification catalog changes only through a migration'
      using errcode = 'restrict_violation';
  end if;
  if tg_op = 'TRUNCATE' then
    raise exception 'Notifications are not truncated' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' and (
    old.read_at is not null or new.read_at is null
    or (pg_catalog.to_jsonb(new) - 'read_at') <> (pg_catalog.to_jsonb(old) - 'read_at')
  ) then
    raise exception 'A notification changes only once, when it is read'
      using errcode = 'restrict_violation';
  end if;
  if tg_op = 'DELETE' and (
    old.read_at is null
    or old.created_at >= pg_catalog.now() - private.setting_duration('notifications.retention')
  ) then
    raise exception 'Only read notifications older than the retention period are deleted'
      using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger guard before update or delete on public.notifications
  for each row execute function private.guard_notifications();
create trigger guard_truncate before truncate on public.notifications
  for each statement execute function private.guard_notifications();
create trigger guard before insert or update or delete on public.notification_events
  for each row execute function private.guard_notifications();
create trigger guard_truncate before truncate on public.notification_events
  for each statement execute function private.guard_notifications();

-- Delivery -------------------------------------------------------------------------------------

-- Turns an outbox row into an in-app notification, unless the event is not shown in the
-- app, the account muted its category, or it reached the hourly limit. Locked events
-- always arrive. Part of the transaction that wrote the event.
create function private.deliver_in_app()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev public.notification_events;
  hourly integer;
  recent integer;
begin
  select * into ev from public.notification_events e where e.event = new.event;
  if not ev.in_app then
    return new;
  end if;
  if not ev.locked then
    if exists (
      select 1 from public.notification_preferences p
      where p.user_id = new.user_id and p.category = ev.category and p.channel = 'in_app' and not p.enabled
    ) then
      return new;
    end if;
    -- A missing limit never stops the operation that wrote the event.
    begin
      hourly := private.setting_numeric('notifications.hourly_limit')::integer;
    exception when others then
      hourly := null;
    end;
    if hourly is not null then
      select pg_catalog.count(*) into recent
      from public.notifications n
      join public.notification_events e on e.event = n.event
      where n.user_id = new.user_id
        and n.created_at > pg_catalog.now() - interval '1 hour'
        and not e.locked;
      if recent >= hourly then
        return new;
      end if;
    end if;
  end if;
  insert into public.notifications (user_id, outbox_id, event, category, payload)
  values (new.user_id, new.id, new.event, ev.category, new.payload);
  return new;
end;
$$;

create trigger deliver_in_app after insert on public.notification_outbox
  for each row execute function private.deliver_in_app();

-- New events: deposits and new trades ----------------------------------------------------------

-- A deposit credited, held, or released by the admin. A deposit to an unknown address has
-- no account to tell until it is released.
create function private.notify_deposit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev text;
  payload jsonb;
begin
  if new.user_id is null then
    return new;
  end if;
  if tg_op = 'INSERT' and new.status = 'credited' then
    ev := 'deposit.credited';
    payload := pg_catalog.jsonb_build_object('deposit_id', new.id,
      'amount', (new.amount - coalesce(new.fee, 0))::numeric(20, 6)::text);
  elsif tg_op = 'INSERT' and new.status = 'held' then
    ev := 'deposit.held';
    payload := pg_catalog.jsonb_build_object('deposit_id', new.id,
      'amount', new.amount::numeric(20, 6)::text, 'reason', new.hold_reason);
  elsif tg_op = 'UPDATE' and new.status = 'released' and old.status = 'held' then
    ev := 'deposit.released';
    payload := pg_catalog.jsonb_build_object('deposit_id', new.id,
      'amount', (new.amount - coalesce(new.fee, 0))::numeric(20, 6)::text);
  else
    return new;
  end if;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (new.user_id, ev, payload, ev || ':' || new.id::text)
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

create trigger notify after insert or update of status on public.deposits
  for each row execute function private.notify_deposit();

-- A new trade and its code, to every account.
create function private.notify_new_trade()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select p.id, 'trade.new',
    pg_catalog.jsonb_build_object('trade_id', new.id, 'code', new.code, 'instrument', new.instrument,
      'closes_at', new.entry_closes_at),
    'trade.new:' || new.id::text || ':' || p.id::text
  from public.profiles p
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

create trigger notify after insert on public.trades
  for each row execute function private.notify_new_trade();

-- The account's side ---------------------------------------------------------------------------

create function public.set_my_language(p_language text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_language is null or p_language not in ('ar', 'en') then
    raise exception 'The language is ar or en' using errcode = 'invalid_parameter_value', hint = 'language';
  end if;
  update public.profiles set language = p_language where id = me and language <> p_language;
end;
$$;

-- The caller's notifications, newest first, a page at a time (before: the last id seen).
create function public.get_my_notifications(
  p_category text default null,
  p_before bigint default null,
  p_limit integer default 30
)
returns table (
  id bigint,
  event text,
  category text,
  payload jsonb,
  created_at timestamptz,
  read_at timestamptz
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
  if p_category is not null and p_category not in (
    'security', 'money', 'trades', 'team', 'levels', 'academy', 'demo', 'announcements', 'admin'
  ) then
    raise exception 'Unknown category' using errcode = 'invalid_parameter_value', hint = 'category';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Between 1 and 100 at a time' using errcode = 'invalid_parameter_value', hint = 'limit';
  end if;
  return query
  select n.id, n.event, n.category, n.payload, n.created_at, n.read_at
  from public.notifications n
  where n.user_id = me
    and (p_category is null or n.category = p_category)
    and (p_before is null or n.id < p_before)
  order by n.id desc
  limit p_limit;
end;
$$;

create function public.get_my_unread_count()
returns integer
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
  return (select pg_catalog.count(*)::integer from public.notifications n
    where n.user_id = me and n.read_at is null);
end;
$$;

-- Marks the caller's notifications read: the ones listed, or all when none are listed.
-- Returns how many changed.
create function public.mark_my_notifications_read(p_ids bigint[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  changed integer;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  update public.notifications n
  set read_at = pg_catalog.now()
  where n.user_id = me and n.read_at is null
    and (p_ids is null or n.id = any (p_ids));
  get diagnostics changed = row_count;
  return changed;
end;
$$;

-- Every category the account sees, by channel: whether it is on and whether it is locked.
create function public.get_my_notification_preferences()
returns table (category text, channel text, enabled boolean, locked boolean)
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
  select c.category, ch.channel,
    c.locked or coalesce(p.enabled, true),
    c.locked
  from (values
    (1, 'security', true), (2, 'money', true), (3, 'trades', false), (4, 'team', false),
    (5, 'levels', false), (6, 'academy', false), (7, 'demo', false), (8, 'announcements', false)
  ) as c (position, category, locked)
  cross join (values (1, 'in_app'), (2, 'email'), (3, 'push')) as ch (position, channel)
  left join public.notification_preferences p
    on p.user_id = me and p.category = c.category and p.channel = ch.channel
  order by c.position, ch.position;
end;
$$;

create function public.set_my_notification_preference(p_category text, p_channel text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  if p_category in ('security', 'money') then
    raise exception 'Security and money notifications cannot be switched off'
      using errcode = 'PT409', hint = 'locked';
  end if;
  if p_category is null or p_category not in ('trades', 'team', 'levels', 'academy', 'demo', 'announcements')
    or p_channel is null or p_channel not in ('in_app', 'email', 'push') or p_enabled is null then
    raise exception 'Unknown category or channel' using errcode = 'invalid_parameter_value', hint = 'preference';
  end if;
  insert into public.notification_preferences (user_id, category, channel, enabled)
  values (me, p_category, p_channel, p_enabled)
  on conflict (user_id, category, channel)
  do update set enabled = excluded.enabled, updated_at = pg_catalog.now();
end;
$$;

-- Deletes read notifications older than the retention period. Run every day.
create function private.clear_old_notifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from public.notifications n
  where n.read_at is not null
    and n.created_at < pg_catalog.now() - private.setting_duration('notifications.retention');
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- Grants ---------------------------------------------------------------------------------------

revoke all on function private.guard_notifications() from public, anon, authenticated, service_role;
revoke all on function private.deliver_in_app() from public, anon, authenticated, service_role;
revoke all on function private.notify_deposit() from public, anon, authenticated, service_role;
revoke all on function private.notify_new_trade() from public, anon, authenticated, service_role;
revoke all on function private.clear_old_notifications() from public, anon, authenticated, service_role;
revoke all on function public.set_my_language(text) from public, anon, authenticated, service_role;
revoke all on function public.get_my_notifications(text, bigint, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_unread_count() from public, anon, authenticated, service_role;
revoke all on function public.mark_my_notifications_read(bigint[]) from public, anon, authenticated, service_role;
revoke all on function public.get_my_notification_preferences() from public, anon, authenticated, service_role;
revoke all on function public.set_my_notification_preference(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_my_language(text) to authenticated;
grant execute on function public.get_my_notifications(text, bigint, integer) to authenticated;
grant execute on function public.get_my_unread_count() to authenticated;
grant execute on function public.mark_my_notifications_read(bigint[]) to authenticated;
grant execute on function public.get_my_notification_preferences() to authenticated;
grant execute on function public.set_my_notification_preference(text, text, boolean) to authenticated;

-- Live updates and the daily clean-up, where they exist (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('notification-retention', '30 3 * * *', 'select private.clear_old_notifications()');
  end if;
end;
$$;
