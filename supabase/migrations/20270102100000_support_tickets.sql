-- Redesign step 10c-1: support tickets, the subscriber's side (CLAUDE.md §4b, build plan 1.16).
-- Approved by the owner with the step 10c plan (2026-12-11):
--   - five categories: deposit, withdrawal, trade-result dispute, account, other; a dispute
--     names one closed trade the account joined;
--   - three states: waiting for us, waiting for you, closed; a reply reopens a closed ticket;
--     no automatic closing;
--   - attachments in a private bucket: pictures and PDFs, 10 MB each, at most
--     support.files_per_message per message; opened only by the ticket's owner and support
--     staff, never replaced or deleted;
--   - abuse limits per UTC day and at once, as settings the owner can change;
--   - a support notification category that cannot be switched off;
--   - two permissions, support.read and support.reply, so staff can answer without any
--     money permission. The admin inbox and replies come in step 10c-2.
-- Nothing here touches the ledger. A confirmed trade error is still fixed with the existing
-- correcting transaction, never from a ticket.

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('support.daily_tickets', 'support', 'integer', 'count', 1, 100, false, false,
    'New support tickets one account may open per UTC day.'),
  ('support.daily_messages', 'support', 'integer', 'count', 1, 1000, false, false,
    'Messages one account may send per UTC day, the first message of a new ticket included.'),
  ('support.open_tickets', 'support', 'integer', 'count', 1, 50, false, false,
    'Tickets one account may have open at the same time.'),
  ('support.files_per_message', 'support', 'integer', 'count', 0, 10, false, false,
    'Files one support message may carry.');

insert into public.feature_requirements (feature, setting_key) values
  ('support', 'support.daily_tickets'),
  ('support', 'support.daily_messages'),
  ('support', 'support.open_tickets'),
  ('support', 'support.files_per_message');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('support.response_target', '"PT24H"', pg_catalog.now(),
    'Approved by the owner with the step 10c plan (2026-12-11)', '3a0e5f0c-0000-4000-8000-000000000101'),
  ('support.daily_tickets', '"5"', pg_catalog.now(),
    'Approved by the owner with the step 10c plan (2026-12-11)', '3a0e5f0c-0000-4000-8000-000000000102'),
  ('support.daily_messages', '"30"', pg_catalog.now(),
    'Approved by the owner with the step 10c plan (2026-12-11)', '3a0e5f0c-0000-4000-8000-000000000103'),
  ('support.open_tickets', '"3"', pg_catalog.now(),
    'Approved by the owner with the step 10c plan (2026-12-11)', '3a0e5f0c-0000-4000-8000-000000000104'),
  ('support.files_per_message', '"3"', pg_catalog.now(),
    'Approved by the owner with the step 10c plan (2026-12-11)', '3a0e5f0c-0000-4000-8000-000000000105');

-- Permissions: the owner receives every new one (roles migration).
insert into public.permissions (key, description) values
  ('support.read', 'Read every support ticket, its messages and attachments.'),
  ('support.reply', 'Answer support tickets and change their state.');

-- Notifications: a support category that cannot be switched off -------------------------------

alter table public.notification_events
  drop constraint notification_events_category_check,
  drop constraint notification_events_check;
alter table public.notification_events
  add constraint notification_events_category_check check (
    category in ('security', 'money', 'support', 'trades', 'team', 'levels', 'academy', 'demo',
      'announcements', 'admin')
  ),
  -- Security, money, support and the admin's own events are always locked.
  add constraint notification_events_check check (
    not (category in ('security', 'money', 'support', 'admin') and not locked)
  );

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('support.replied', 'support', true, true),
  ('support.closed', 'support', true, true),
  ('admin.support_ticket', 'admin', true, true),
  ('admin.support_reply', 'admin', true, true);
alter table public.notification_events enable trigger guard;

create or replace function public.get_my_notifications(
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
    'security', 'money', 'support', 'trades', 'team', 'levels', 'academy', 'demo', 'announcements', 'admin'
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

create or replace function public.get_my_notification_preferences()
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
    (1, 'security', true), (2, 'money', true), (3, 'support', true), (4, 'trades', false),
    (5, 'team', false), (6, 'levels', false), (7, 'academy', false), (8, 'demo', false),
    (9, 'announcements', false)
  ) as c (position, category, locked)
  cross join (values (1, 'in_app'), (2, 'email'), (3, 'push')) as ch (position, channel)
  left join public.notification_preferences p
    on p.user_id = me and p.category = c.category and p.channel = ch.channel
  order by c.position, ch.position;
end;
$$;

create or replace function public.set_my_notification_preference(p_category text, p_channel text, p_enabled boolean)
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
  if p_category in ('security', 'money', 'support') then
    raise exception 'Security, money and support notifications cannot be switched off'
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

-- Tickets, messages, attachments --------------------------------------------------------------

create table public.support_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  request_id uuid not null unique,
  category text not null check (category in ('deposit', 'withdrawal', 'trade_dispute', 'account', 'other')),
  subject text not null check (pg_catalog.char_length(pg_catalog.btrim(subject)) between 3 and 120),
  -- The trade a dispute is about; only a dispute names one.
  trade_id bigint references public.trades (id),
  status text not null default 'waiting_us' check (status in ('waiting_us', 'waiting_you', 'closed')),
  created_at timestamptz not null default pg_catalog.now(),
  -- The last message or change of state, for the order of the lists.
  updated_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  closed_by uuid references auth.users (id),
  check ((category = 'trade_dispute') = (trade_id is not null)),
  check ((status = 'closed') = (closed_at is not null and closed_by is not null))
);
alter table public.support_tickets enable row level security;
create index support_tickets_user on public.support_tickets (user_id, updated_at desc);
create index support_tickets_inbox on public.support_tickets (status, updated_at);
create index support_tickets_trade on public.support_tickets (trade_id) where trade_id is not null;

create table public.support_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.support_tickets (id),
  author_id uuid not null references auth.users (id),
  from_staff boolean not null,
  body text not null check (pg_catalog.char_length(pg_catalog.btrim(body)) between 1 and 4000),
  request_id uuid not null unique,
  -- The upload folder whose files this message carries; one message per folder.
  folder uuid unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.support_messages enable row level security;
create index support_messages_ticket on public.support_messages (ticket_id, id);
create index support_messages_author on public.support_messages (author_id, created_at);

create table public.support_attachments (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.support_messages (id),
  object_path text not null unique,
  content_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.support_attachments enable row level security;
create index support_attachments_message on public.support_attachments (message_id);

-- No grants: every read and write goes through the functions below.

-- What was said is never changed or removed. A ticket changes only its state.
create function private.guard_support()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'Support records are not truncated' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Support records are never deleted' using errcode = 'restrict_violation';
  end if;
  if tg_table_name <> 'support_tickets' then
    raise exception 'A support message or attachment never changes' using errcode = 'restrict_violation';
  end if;
  if (pg_catalog.to_jsonb(new) - array['status', 'updated_at', 'closed_at', 'closed_by'])
    <> (pg_catalog.to_jsonb(old) - array['status', 'updated_at', 'closed_at', 'closed_by'])
  then
    raise exception 'A ticket changes only its state' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.support_tickets
  for each row execute function private.guard_support();
create trigger guard_truncate before truncate on public.support_tickets
  for each statement execute function private.guard_support();
create trigger guard before update or delete on public.support_messages
  for each row execute function private.guard_support();
create trigger guard_truncate before truncate on public.support_messages
  for each statement execute function private.guard_support();
create trigger guard before update or delete on public.support_attachments
  for each row execute function private.guard_support();
create trigger guard_truncate before truncate on public.support_attachments
  for each statement execute function private.guard_support();

-- Storage --------------------------------------------------------------------------------------

-- Private. The user uploads into <user>/<folder>/<file id>.<ext>; a folder becomes one
-- message's files. Nobody replaces or deletes a file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('support-attachments', 'support-attachments', false, 10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

create function public.support_can_upload(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  uuid_pattern constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  upload_folder uuid;
begin
  if me is null
    or p_name is null
    or p_name !~ ('^' || me::text || '/' || uuid_pattern || '/' || uuid_pattern || '\.(png|jpg|jpeg|webp|pdf)$')
    or exists (select private.missing_settings('support'))
  then
    return false;
  end if;
  upload_folder := pg_catalog.split_part(p_name, '/', 2)::uuid;
  if exists (select 1 from public.support_messages m where m.folder = upload_folder) then
    return false;
  end if;
  return (
      select pg_catalog.count(*) from storage.objects o
      where o.bucket_id = 'support-attachments'
        and pg_catalog.split_part(o.name, '/', 1) = me::text
        and pg_catalog.split_part(o.name, '/', 2) = upload_folder::text
    ) < private.setting_numeric('support.files_per_message')
    and (
      select pg_catalog.count(*) from storage.objects o
      where o.bucket_id = 'support-attachments'
        and pg_catalog.split_part(o.name, '/', 1) = me::text
        and o.created_at > pg_catalog.now() - interval '1 day'
    ) < private.setting_numeric('support.daily_messages') * private.setting_numeric('support.files_per_message');
end;
$$;

-- The ticket's owner opens its files; so does support staff.
create function public.support_can_open(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1
      from public.support_attachments a
      join public.support_messages m on m.id = a.message_id
      join public.support_tickets t on t.id = m.ticket_id
      where a.object_path = p_name and t.user_id = auth.uid()
    )
    or private.has_permission('support.read');
$$;

create policy support_attachments_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'support-attachments' and public.support_can_upload(name));
create policy support_attachments_open on storage.objects for select to authenticated
  using (bucket_id = 'support-attachments' and public.support_can_open(name));

-- Helpers ----------------------------------------------------------------------------------------

-- Who is told about a new ticket or a subscriber's reply.
create function private.support_staff()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct ur.user_id
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.roles r on r.key = ur.role_key and r.is_active
  where rp.permission_key = 'support.reply'
$$;

-- The message as stored: surrounding spaces removed, no control characters but new lines
-- and tabs.
create function private.support_clean_body(p_body text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  clean text := pg_catalog.btrim(coalesce(p_body, ''), E' \n\r\t');
begin
  if pg_catalog.char_length(clean) not between 1 and 4000
    or clean ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'
  then
    raise exception 'Write a message of up to 4000 characters' using errcode = 'invalid_parameter_value',
      hint = 'body';
  end if;
  return clean;
end;
$$;

-- Messages the account sent today (UTC), the first of each new ticket included.
create function private.support_messages_today(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.count(*)::integer from public.support_messages m
  where m.author_id = p_user and not m.from_staff
    and m.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');
$$;

-- Attaches the files uploaded to <user>/<folder>/ to a message. A folder carries one
-- message's files, at least one and at most support.files_per_message.
create function private.support_attach(p_message_id bigint, p_user uuid, p_folder uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  prefix text := p_user::text || '/' || p_folder::text || '/';
  files integer;
begin
  select pg_catalog.count(*)::integer into files
  from storage.objects o
  where o.bucket_id = 'support-attachments'
    and pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix;
  if files = 0 or files > private.setting_numeric('support.files_per_message') then
    raise exception 'Upload the files again' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;
  insert into public.support_attachments (message_id, object_path, content_type, size_bytes)
  select p_message_id, o.name, coalesce(o.metadata ->> 'mimetype', 'application/octet-stream'),
    coalesce((o.metadata ->> 'size')::bigint, 0)
  from storage.objects o
  where o.bucket_id = 'support-attachments'
    and pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix
  order by o.name;
end;
$$;

-- One writer per account at a time, so the limits count every message.
create function private.support_lock(p_user uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('support:' || p_user::text, 0));
$$;

-- The subscriber's side ---------------------------------------------------------------------------

-- Opens a ticket with its first message and the files uploaded to <user>/<folder>/ (the
-- folder may be null). Returns the ticket's id; the same request id returns the same ticket.
create function public.open_support_ticket(
  p_category text,
  p_subject text,
  p_body text,
  p_trade_id bigint,
  p_folder uuid,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  seen public.support_tickets;
  clean_subject text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_subject, '')), '\s+', ' ', 'g');
  clean_body text;
  ticket_trade bigint;
  new_ticket bigint;
  new_message bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.support_tickets t where t.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;
  perform private.require_feature('support');
  perform private.support_lock(me);

  if p_category is null or p_category not in ('deposit', 'withdrawal', 'trade_dispute', 'account', 'other') then
    raise exception 'Choose what the ticket is about' using errcode = 'invalid_parameter_value', hint = 'category';
  end if;
  if pg_catalog.char_length(clean_subject) not between 3 and 120 or clean_subject ~ '[[:cntrl:]]' then
    raise exception 'Write a subject of 3 to 120 characters' using errcode = 'invalid_parameter_value',
      hint = 'subject';
  end if;
  clean_body := private.support_clean_body(p_body);
  if p_category = 'trade_dispute' then
    -- Only a closed trade the account joined.
    select t.id into ticket_trade
    from public.trades t
    join public.trade_participations p on p.trade_id = t.id and p.user_id = me
    where t.id = p_trade_id and t.status = 'closed';
    if ticket_trade is null then
      raise exception 'Choose a closed trade you joined' using errcode = 'invalid_parameter_value', hint = 'trade';
    end if;
  end if;

  if (
    select pg_catalog.count(*) from public.support_tickets t
    where t.user_id = me and t.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')
  ) >= private.setting_numeric('support.daily_tickets') then
    raise exception 'No new tickets left today' using errcode = 'PT429', hint = 'daily_tickets';
  end if;
  if (
    select pg_catalog.count(*) from public.support_tickets t where t.user_id = me and t.status <> 'closed'
  ) >= private.setting_numeric('support.open_tickets') then
    raise exception 'Too many open tickets' using errcode = 'PT429', hint = 'open_tickets';
  end if;
  if private.support_messages_today(me) >= private.setting_numeric('support.daily_messages') then
    raise exception 'No messages left today' using errcode = 'PT429', hint = 'daily_messages';
  end if;
  if p_folder is not null and exists (select 1 from public.support_messages m where m.folder = p_folder) then
    raise exception 'Upload the files again' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;

  insert into public.support_tickets (user_id, request_id, category, subject, trade_id)
  values (me, p_request_id, p_category, clean_subject, ticket_trade)
  returning id into new_ticket;
  insert into public.support_messages (ticket_id, author_id, from_staff, body, request_id, folder)
  values (new_ticket, me, false, clean_body, p_request_id, p_folder)
  returning id into new_message;
  if p_folder is not null then
    perform private.support_attach(new_message, me, p_folder);
  end if;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select s, 'admin.support_ticket',
    pg_catalog.jsonb_build_object('ticket_id', new_ticket, 'category', p_category, 'subject', clean_subject),
    'admin.support_ticket:' || new_ticket || ':' || s
  from private.support_staff() s
  on conflict (dedupe_key) do nothing;
  return new_ticket;
end;
$$;

-- Adds the account's message to its own ticket, with the files uploaded to
-- <user>/<folder>/ (or none). A closed ticket opens again. Returns the message's id; the
-- same request id returns the same message.
create function public.reply_my_support_ticket(
  p_ticket_id bigint,
  p_body text,
  p_folder uuid,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  seen public.support_messages;
  ticket public.support_tickets;
  clean_body text;
  new_message bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.support_messages m where m.request_id = p_request_id;
  if found then
    if seen.author_id <> me or seen.ticket_id <> p_ticket_id then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;
  perform private.require_feature('support');
  perform private.support_lock(me);

  select * into ticket from public.support_tickets t where t.id = p_ticket_id and t.user_id = me for update;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  clean_body := private.support_clean_body(p_body);
  if private.support_messages_today(me) >= private.setting_numeric('support.daily_messages') then
    raise exception 'No messages left today' using errcode = 'PT429', hint = 'daily_messages';
  end if;
  if p_folder is not null and exists (select 1 from public.support_messages m where m.folder = p_folder) then
    raise exception 'Upload the files again' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;

  insert into public.support_messages (ticket_id, author_id, from_staff, body, request_id, folder)
  values (ticket.id, me, false, clean_body, p_request_id, p_folder)
  returning id into new_message;
  if p_folder is not null then
    perform private.support_attach(new_message, me, p_folder);
  end if;
  update public.support_tickets t
  set status = 'waiting_us', updated_at = pg_catalog.now(), closed_at = null, closed_by = null
  where t.id = ticket.id;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select s, 'admin.support_reply',
    pg_catalog.jsonb_build_object('ticket_id', ticket.id, 'subject', ticket.subject),
    'admin.support_reply:' || new_message || ':' || s
  from private.support_staff() s
  on conflict (dedupe_key) do nothing;
  return new_message;
end;
$$;

-- Closes the account's own ticket. Closing a closed ticket changes nothing.
create function public.close_my_support_ticket(p_ticket_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  ticket public.support_tickets;
begin
  select * into ticket from public.support_tickets t where t.id = p_ticket_id and t.user_id = me for update;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  if ticket.status = 'closed' then
    return;
  end if;
  update public.support_tickets t
  set status = 'closed', updated_at = pg_catalog.now(), closed_at = pg_catalog.now(), closed_by = me
  where t.id = ticket.id;
end;
$$;

-- The account's tickets: the open ones first, the latest change first.
create function public.get_my_support_tickets()
returns table (
  id bigint,
  category text,
  subject text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  messages integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  select t.id, t.category, t.subject, t.status, t.created_at, t.updated_at,
    (select pg_catalog.count(*)::integer from public.support_messages m where m.ticket_id = t.id)
  from public.support_tickets t
  where t.user_id = me
  order by t.status = 'closed', t.updated_at desc, t.id desc;
end;
$$;

-- One of the account's tickets with every message and the paths of its files. Staff
-- messages say only that they come from the team, never who wrote them.
create function public.get_my_support_ticket(p_ticket_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  ticket public.support_tickets;
begin
  select * into ticket from public.support_tickets t where t.id = p_ticket_id and t.user_id = me;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  return pg_catalog.jsonb_build_object(
    'id', ticket.id,
    'category', ticket.category,
    'subject', ticket.subject,
    'status', ticket.status,
    'created_at', ticket.created_at,
    'closed_at', ticket.closed_at,
    'trade', (
      select pg_catalog.jsonb_build_object('id', t.id, 'instrument', t.instrument, 'code', t.code)
      from public.trades t where t.id = ticket.trade_id
    ),
    'messages', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', m.id,
        'from_staff', m.from_staff,
        'body', m.body,
        'created_at', m.created_at,
        'files', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'path', a.object_path, 'content_type', a.content_type, 'size', a.size_bytes) order by a.id)
          from public.support_attachments a where a.message_id = m.id
        ), '[]'::jsonb)
      ) order by m.id)
      from public.support_messages m where m.ticket_id = ticket.id
    ), '[]'::jsonb)
  );
end;
$$;

-- What the support screen needs: whether support is open, the response target in hours,
-- the limits and what the account used today.
create function public.get_support_info()
returns table (
  accepting boolean,
  response_hours integer,
  daily_tickets integer,
  daily_messages integer,
  open_tickets integer,
  files_per_message integer,
  tickets_today integer,
  messages_today integer,
  open_now integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  is_open boolean := not exists (select private.missing_settings('support'));
  target jsonb := private.setting_value('support.response_target');
begin
  return query
  select is_open,
    case when target is null then null
      else (extract(epoch from (target #>> '{}')::interval) / 3600)::integer end,
    case when is_open then private.setting_numeric('support.daily_tickets')::integer end,
    case when is_open then private.setting_numeric('support.daily_messages')::integer end,
    case when is_open then private.setting_numeric('support.open_tickets')::integer end,
    case when is_open then private.setting_numeric('support.files_per_message')::integer end,
    (select pg_catalog.count(*)::integer from public.support_tickets t
      where t.user_id = me and t.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')),
    private.support_messages_today(me),
    (select pg_catalog.count(*)::integer from public.support_tickets t
      where t.user_id = me and t.status <> 'closed');
end;
$$;

-- Grants -------------------------------------------------------------------------------------------

revoke all on function private.guard_support() from public, anon, authenticated, service_role;
revoke all on function private.support_staff() from public, anon, authenticated, service_role;
revoke all on function private.support_clean_body(text) from public, anon, authenticated, service_role;
revoke all on function private.support_messages_today(uuid) from public, anon, authenticated, service_role;
revoke all on function private.support_attach(bigint, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.support_lock(uuid) from public, anon, authenticated, service_role;
revoke all on function public.support_can_upload(text) from public, anon, authenticated, service_role;
revoke all on function public.support_can_open(text) from public, anon, authenticated, service_role;
revoke all on function public.open_support_ticket(text, text, text, bigint, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.reply_my_support_ticket(bigint, text, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.close_my_support_ticket(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_support_tickets() from public, anon, authenticated, service_role;
revoke all on function public.get_my_support_ticket(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_support_info() from public, anon, authenticated, service_role;
grant execute on function public.support_can_upload(text) to authenticated;
grant execute on function public.support_can_open(text) to authenticated;
grant execute on function public.open_support_ticket(text, text, text, bigint, uuid, uuid) to authenticated;
grant execute on function public.reply_my_support_ticket(bigint, text, uuid, uuid) to authenticated;
grant execute on function public.close_my_support_ticket(bigint) to authenticated;
grant execute on function public.get_my_support_tickets() to authenticated;
grant execute on function public.get_my_support_ticket(bigint) to authenticated;
grant execute on function public.get_support_info() to authenticated;
