-- Admin powers, part 4 (approved by the owner on 2026-12-22, options A): seeing everything
-- about the subscribers, and writing to them.
--
-- 1. The list of subscribers with filters (identity check, standing, money held) and an
--    order, a page at a time. The search before it only matched a query.
-- 2. The same list as a CSV file: a fresh two-factor code, at most 10,000 rows, every export
--    recorded in the audit log with its filters and size. No addresses in it.
-- 3. One subscriber's audit trail: what the admins did to the account and its records.
-- 4. What the profile did not show yet: personal-trading positions, support tickets, the
--    margin in positions, and the messages the admin sent.
-- 5. A message from the admin, in Arabic, English or both; each subscriber reads it in their
--    own language. To one subscriber: in the app and by email, never muted. To everyone: in
--    the app only, never by email or push (no bulk mail from the app's domain), with a fresh
--    two-factor code. Both are kept and recorded once per request id.

-- Permission ------------------------------------------------------------------------------

insert into public.permissions (key, description) values
  ('subscribers.message',
   'Write to one subscriber, or to everyone in the app (that needs a fresh two-factor code).');

-- Notifications ---------------------------------------------------------------------------

-- Shown in the app and nowhere else: neither email nor push.
alter table public.notification_events add column in_app_only boolean not null default false;
alter table public.notification_events add constraint notification_events_in_app_only
  check (not (in_app_only and not in_app));

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app, in_app_only) values
  ('account.message', 'support', true, true, false),
  ('announcement.broadcast', 'announcements', false, true, true);
alter table public.notification_events enable trigger guard;

-- As 20270117100000_notification_push.sql left it (the digest included), plus in_app_only.
create or replace function private.queue_notification_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient record;
begin
  select u.id,u.email,p.language,ev.category,ev.locked,s.timezone,s.digest_time into recipient
    from auth.users u join public.profiles p on p.id=u.id
    join public.notification_events ev on ev.event=new.event
    left join private.notification_delivery_schedules s on s.user_id=u.id
    where u.id=new.user_id and u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null
      and not ev.in_app_only
      and private.email_notification_enabled(u.id,ev.category,ev.locked);
  if recipient.id is null then return new; end if;
  if recipient.digest_time is not null and not recipient.locked
    and recipient.category not in ('security','money','trades','support','admin') then
    insert into private.notification_digest_items(outbox_id,user_id,recipient,due_at)
      values(new.id,recipient.id,recipient.email,private.next_digest_at(now(),recipient.timezone,recipient.digest_time));
  else
    insert into private.notification_email_deliveries(outbox_id,recipient,language)
      values(new.id,recipient.email,recipient.language);
  end if;
  return new;
end;
$$;

create or replace function private.queue_notification_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare deadline timestamptz := now() + interval '1 day';
begin
  -- Confirmation codes remain email-only. A new trade must never arrive after its code expires.
  if new.event = 'security.email_code' then return new; end if;
  if new.event = 'trade.new' and new.payload ? 'closes_at' then
    begin
      deadline := least(deadline, (new.payload ->> 'closes_at')::timestamptz);
    exception when invalid_datetime_format or datetime_field_overflow then
      return new;
    end;
  end if;
  insert into private.notification_push_deliveries(subscription_id,outbox_id,expires_at)
  select s.id,new.id,deadline from private.notification_push_subscriptions s
  join public.notification_events e on e.event=new.event
  join auth.sessions a on a.id=s.session_id
  join auth.users u on u.id=s.user_id
  where s.user_id=new.user_id and u.deleted_at is null and (a.not_after is null or a.not_after > now())
    and not e.in_app_only
    and private.push_notification_enabled(s.user_id,e.category,e.locked) and deadline > now();
  return new;
end;
$$;

-- Messages --------------------------------------------------------------------------------

create table public.admin_messages (
  id bigint generated always as identity primary key,
  -- Empty for a message to everyone.
  user_id uuid references public.profiles (id),
  request_id uuid not null unique,
  -- {"ar": ..., "en": ...}, at least one of the two.
  title jsonb not null check (pg_catalog.jsonb_typeof(title) = 'object'),
  body jsonb not null check (pg_catalog.jsonb_typeof(body) = 'object'),
  recipients integer not null check (recipients >= 0),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.admin_messages enable row level security;
create index admin_messages_user on public.admin_messages (user_id, id desc);

create trigger guard before update or delete on public.admin_messages
  for each row execute function private.guard_subscriber_records();
create trigger guard_truncate before truncate on public.admin_messages
  for each statement execute function private.guard_subscriber_records();

-- {"ar": ..., "en": ...} from the two texts the admin typed, trimmed; an empty one is left
-- out. At least one is needed, and neither may be longer than p_max.
create function private.message_text(p_ar text, p_en text, p_max integer, p_hint text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  ar text := nullif(pg_catalog.btrim(coalesce(p_ar, '')), '');
  en text := nullif(pg_catalog.btrim(coalesce(p_en, '')), '');
begin
  if (ar is null and en is null) or pg_catalog.char_length(coalesce(ar, '')) > p_max
     or pg_catalog.char_length(coalesce(en, '')) > p_max then
    raise exception 'Write the % in Arabic or English, up to % characters', p_hint, p_max
      using errcode = 'invalid_parameter_value', hint = p_hint;
  end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('ar', ar, 'en', en));
end;
$$;

-- The text in the reader's language, or the other one when it was written in one only.
create function private.in_language(p_text jsonb, p_language text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_text ->> p_language, p_text ->> 'ar', p_text ->> 'en');
$$;

create function public.admin_message_subscriber(p_user uuid, p_title_ar text, p_title_en text,
  p_body_ar text, p_body_en text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous public.admin_messages;
  title jsonb;
  body jsonb;
  lang text;
  message_id bigint;
begin
  perform private.require_permission('subscribers.message');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value', hint = 'request';
  end if;
  select * into previous from public.admin_messages m where m.request_id = p_request_id;
  if found then
    if previous.user_id is distinct from p_user then
      raise exception 'This request id was used for another message' using errcode = 'invalid_parameter_value';
    end if;
    return previous.id;
  end if;
  select p.language into lang from public.profiles p where p.id = p_user;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  title := private.message_text(p_title_ar, p_title_en, 120, 'title');
  body := private.message_text(p_body_ar, p_body_en, 2000, 'body');

  insert into public.admin_messages (user_id, request_id, title, body, recipients, created_by)
  values (p_user, p_request_id, title, body, 1, auth.uid())
  returning id into message_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.message',
    pg_catalog.jsonb_build_object('message_id', message_id,
      'title', private.in_language(title, lang), 'body', private.in_language(body, lang)),
    'account.message:' || message_id::text);
  perform private.audit('subscriber.message', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('message_id', message_id, 'title', title, 'body', body), null);
  return message_id;
end;
$$;

-- To every account that can sign in (not frozen, not deleted), in the app only.
create function public.admin_broadcast(p_title_ar text, p_title_en text, p_body_ar text,
  p_body_en text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous public.admin_messages;
  title jsonb;
  body jsonb;
  message_id bigint;
  readers integer;
begin
  perform private.require_permission('subscribers.message', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value', hint = 'request';
  end if;
  select * into previous from public.admin_messages m where m.request_id = p_request_id;
  if found then
    if previous.user_id is not null then
      raise exception 'This request id was used for another message' using errcode = 'invalid_parameter_value';
    end if;
    return previous.id;
  end if;
  title := private.message_text(p_title_ar, p_title_en, 120, 'title');
  body := private.message_text(p_body_ar, p_body_en, 2000, 'body');

  -- One statement, so the count kept with the message is the number of notices written.
  with readers as (
    select p.id, p.language from public.profiles p join auth.users u on u.id = p.id
    where u.deleted_at is null and not private.is_frozen(p.id)
  ), message as (
    insert into public.admin_messages (user_id, request_id, title, body, recipients, created_by)
    select null, p_request_id, title, body, pg_catalog.count(*)::integer, auth.uid() from readers
    returning id
  )
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select r.id, 'announcement.broadcast',
    pg_catalog.jsonb_build_object('message_id', m.id,
      'title', private.in_language(title, r.language), 'body', private.in_language(body, r.language)),
    'announcement.broadcast:' || m.id::text || ':' || r.id::text
  from readers r cross join message m;
  select m.id, m.recipients into message_id, readers from public.admin_messages m
  where m.request_id = p_request_id;
  perform private.audit('announcement.broadcast', 'admin_message', message_id::text, null,
    pg_catalog.jsonb_build_object('title', title, 'body', body, 'recipients', readers), null);
  return message_id;
end;
$$;

-- The latest 50: those sent to one subscriber, or without one, those sent to everyone.
create function public.admin_list_messages(p_user uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  return coalesce((
    select pg_catalog.jsonb_agg(x order by x.id desc) from (
      select m.id, m.title, m.body, m.recipients, m.created_at, u.email as created_by
      from public.admin_messages m left join auth.users u on u.id = m.created_by
      where m.user_id is not distinct from p_user
      order by m.id desc limit 50) x), '[]'::jsonb);
end;
$$;

-- The list ---------------------------------------------------------------------------------

-- The accounts that match the filters, in the order asked for. Each filter may be empty.
-- p_kyc: an identity-check status. p_state: active, suspended (from trading) or frozen.
-- p_sort: newest, oldest, balance (everything held, most first) or last_sign_in.
create function private.subscriber_rows(p_query text, p_kyc text, p_state text,
  p_has_balance boolean, p_sort text)
returns table (
  user_id uuid,
  username text,
  avatar_path text,
  email text,
  full_name text,
  language text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  kyc_status text,
  state text,
  available numeric,
  in_trades numeric,
  in_positions numeric,
  casino numeric,
  pending_withdrawal numeric,
  pending_rewards numeric,
  total numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  pattern text;
  sort text := coalesce(p_sort, 'newest');
begin
  if q is not null and pg_catalog.char_length(q) < 3 then
    raise exception 'Type at least 3 characters' using errcode = 'invalid_parameter_value', hint = 'short';
  end if;
  if q is not null and pg_catalog.char_length(q) > 100 then
    raise exception 'The search is too long' using errcode = 'invalid_parameter_value', hint = 'long';
  end if;
  if (p_kyc is not null and p_kyc not in ('unverified', 'in_review', 'approved', 'rejected', 'revoked'))
     or (p_state is not null and p_state not in ('active', 'suspended', 'frozen'))
     or sort not in ('newest', 'oldest', 'balance', 'last_sign_in') then
    raise exception 'Unknown filter' using errcode = 'invalid_parameter_value', hint = 'filter';
  end if;
  pattern := private.like_escape(pg_catalog.lower(q));

  return query
  select r.* from (
    select p.id, p.username, p.avatar_path, u.email::text,
      (select k.full_name from public.kyc_submissions k where k.user_id = p.id order by k.id desc limit 1),
      p.language, p.created_at, u.last_sign_in_at,
      coalesce((select ks.status from public.kyc_status ks where ks.user_id = p.id), 'unverified'),
      case when private.is_frozen(p.id) then 'frozen'
           when private.is_suspended(p.id) then 'suspended' else 'active' end,
      coalesce(b.available, 0)::numeric(20, 6), coalesce(b.in_trades, 0)::numeric(20, 6),
      coalesce(b.in_positions, 0)::numeric(20, 6), coalesce(b.casino, 0)::numeric(20, 6),
      coalesce(b.pending_withdrawal, 0)::numeric(20, 6),
      coalesce(b.pending_rewards, 0)::numeric(20, 6),
      (coalesce(b.available, 0) + coalesce(b.in_trades, 0) + coalesce(b.in_positions, 0)
        + coalesce(b.casino, 0) + coalesce(b.pending_withdrawal, 0) + coalesce(b.pending_rewards, 0))::numeric(20, 6)
    from public.profiles p
    join auth.users u on u.id = p.id
    left join lateral (
      select pg_catalog.sum(a.balance) filter (where a.code = 'available') as available,
        pg_catalog.sum(a.balance) filter (where a.code = 'in_trades') as in_trades,
        pg_catalog.sum(a.balance) filter (where a.code = 'in_positions') as in_positions,
        pg_catalog.sum(a.balance) filter (where a.code = 'casino') as casino,
        pg_catalog.sum(a.balance) filter (where a.code = 'pending_withdrawal') as pending_withdrawal,
        pg_catalog.sum(a.balance) filter (where a.code = 'pending_rewards') as pending_rewards
      from public.ledger_accounts a where a.owner_id = p.id) b on true
    where q is null
      or p.referral_code = pg_catalog.upper(q)
      or p.username like pattern || '%'
      or pg_catalog.lower(u.email) like pattern || '%'
      or exists (select 1 from public.deposit_addresses d
                 where d.user_id = p.id and pg_catalog.lower(d.address) = pg_catalog.lower(q))
      or exists (select 1 from public.kyc_submissions k
                 where k.user_id = p.id and pg_catalog.lower(k.full_name) like '%' || pattern || '%')
  ) r (user_id, username, avatar_path, email, full_name, language, created_at, last_sign_in_at, kyc_status, state,
       available, in_trades, in_positions, casino, pending_withdrawal, pending_rewards, total)
  where (p_kyc is null or r.kyc_status = p_kyc)
    and (p_state is null or r.state = p_state)
    and (p_has_balance is null or (r.total > 0) = p_has_balance)
  order by
    case when sort = 'balance' then r.total end desc nulls last,
    case when sort = 'last_sign_in' then r.last_sign_in_at end desc nulls last,
    case when sort = 'oldest' then r.created_at end asc,
    r.created_at desc, r.user_id;
end;
$$;

-- One page of 50, with how many match in all.
create function public.admin_list_subscribers(p_query text default null, p_kyc text default null,
  p_state text default null, p_has_balance boolean default null, p_sort text default 'newest',
  p_page integer default 1)
returns table (
  user_id uuid,
  username text,
  avatar_path text,
  email text,
  full_name text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  kyc_status text,
  state text,
  available text,
  total text,
  matches bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  if p_page is null or p_page < 1 or p_page > 10000 then
    raise exception 'Unknown page' using errcode = 'invalid_parameter_value', hint = 'filter';
  end if;
  return query
  select r.user_id, r.username, r.avatar_path, r.email, r.full_name, r.created_at, r.last_sign_in_at, r.kyc_status,
    r.state, r.available::text, r.total::text, pg_catalog.count(*) over ()
  from private.subscriber_rows(p_query, p_kyc, p_state, p_has_balance, p_sort) r
  limit 50 offset (p_page - 1) * 50;
end;
$$;

-- The whole list for a CSV file. Recorded in the audit log with its filters and size.
create function public.admin_export_subscribers(p_query text default null, p_kyc text default null,
  p_state text default null, p_has_balance boolean default null, p_sort text default 'newest')
returns table (
  username text,
  email text,
  full_name text,
  language text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  kyc_status text,
  state text,
  available text,
  in_trades text,
  in_positions text,
  casino text,
  pending_withdrawal text,
  pending_rewards text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  exported integer;
begin
  perform private.require_permission('subscribers.read', true);
  return query
  select r.username, r.email, r.full_name, r.language, r.created_at, r.last_sign_in_at, r.kyc_status,
    r.state, r.available::text, r.in_trades::text, r.in_positions::text, r.casino::text,
    r.pending_withdrawal::text, r.pending_rewards::text
  from private.subscriber_rows(p_query, p_kyc, p_state, p_has_balance, p_sort) r
  limit 10000;
  get diagnostics exported = row_count;
  perform private.audit('subscriber.export', 'subscriber_list', null, null,
    pg_catalog.jsonb_build_object('query', p_query, 'kyc', p_kyc, 'state', p_state,
      'has_balance', p_has_balance, 'sort', p_sort, 'rows', exported), null);
end;
$$;

-- One account -------------------------------------------------------------------------------

-- What the admins did to the account and its records, newest first, 100 at a time (before
-- an id, for the next page). Opening the profile is left out: the full log has it.
create function public.admin_subscriber_audit(p_user uuid, p_before bigint default null)
returns table (
  id bigint,
  occurred_at timestamptz,
  actor_email text,
  action text,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me text := p_user::text;
begin
  perform private.require_permission('audit.read');
  return query
  select a.id, a.occurred_at, u.email::text, a.action, a.target_type, a.target_id, a.before, a.after,
    a.reason
  from public.audit_log a
  left join auth.users u on u.id = a.actor_id
  where (p_before is null or a.id < p_before)
    and a.action <> 'subscriber.open'
    and ((a.target_type = 'user' and a.target_id = me)
      or a.after ->> 'user_id' = me or a.before ->> 'user_id' = me
      or (a.target_type = 'withdrawal' and exists (
            select 1 from public.withdrawals w where w.id::text = a.target_id and w.user_id = p_user))
      or (a.target_type = 'kyc_submission' and exists (
            select 1 from public.kyc_submissions k where k.id::text = a.target_id and k.user_id = p_user))
      or (a.target_type = 'support_ticket' and exists (
            select 1 from public.support_tickets t where t.id::text = a.target_id and t.user_id = p_user)))
  order by a.id desc
  limit 100;
end;
$$;

-- What the profile did not show: the margin in personal positions, the casino balance, the
-- positions with their result, the support tickets.
create function public.admin_subscriber_activity(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;
  return pg_catalog.jsonb_build_object(
    'in_positions', coalesce((select pg_catalog.sum(a.balance) from public.ledger_accounts a
                              where a.owner_id = p_user and a.code = 'in_positions'), 0)::numeric(20, 6)::text,
    'casino', coalesce((select pg_catalog.sum(a.balance) from public.ledger_accounts a
                        where a.owner_id = p_user and a.code = 'casino'), 0)::numeric(20, 6)::text,
    'positions', coalesce((
      select pg_catalog.jsonb_agg(x order by x.id desc) from (
        select h.id, h.symbol, h.side, h.leverage, h.initial_margin::text as initial_margin,
          h.margin::text as margin, h.entry_price::text as entry_price, h.status, h.close_reason,
          h.opened_at, h.closed_at,
          (select pg_catalog.sum(c.pnl) from public.house_position_closes c
           where c.position_id = h.id)::numeric(20, 6)::text as pnl
        from public.house_positions h where h.user_id = p_user
        order by h.id desc limit 50) x), '[]'::jsonb),
    'tickets', coalesce((
      select pg_catalog.jsonb_agg(x order by x.id desc) from (
        select t.id, t.category, t.subject, t.status, t.created_at, t.updated_at
        from public.support_tickets t where t.user_id = p_user
        order by t.id desc limit 50) x), '[]'::jsonb));
end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on function private.message_text(text, text, integer, text) from public, anon, authenticated, service_role;
revoke all on function private.in_language(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.subscriber_rows(text, text, text, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_message_subscriber(uuid, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_broadcast(text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_messages(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_subscribers(text, text, text, boolean, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_export_subscribers(text, text, text, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_subscriber_audit(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_subscriber_activity(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_message_subscriber(uuid, text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_broadcast(text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_list_messages(uuid) to authenticated;
grant execute on function public.admin_list_subscribers(text, text, text, boolean, text, integer) to authenticated;
grant execute on function public.admin_export_subscribers(text, text, text, boolean, text) to authenticated;
grant execute on function public.admin_subscriber_audit(uuid, bigint) to authenticated;
grant execute on function public.admin_subscriber_activity(uuid) to authenticated;
