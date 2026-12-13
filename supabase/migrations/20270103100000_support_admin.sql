-- Redesign step 10c-2: the support team's side of the tickets (CLAUDE.md §4b), approved by
-- the owner with the step 10c plan on 2026-12-11.
--
-- The inbox lists tickets by state, the oldest wait first. A ticket shows its subscriber, and
-- for a dispute the trade's result for that subscriber; the trade's proofs open from the
-- trades area. A reply from the team may carry files and closes the ticket when asked. Canned
-- replies are written by the owner in both languages; none are shipped. Every team action is
-- in the audit log. Nothing here touches money: a confirmed error is still fixed with the
-- trade correction that already exists.

-- Canned replies ---------------------------------------------------------------------------------

create table public.support_canned_replies (
  id bigint generated always as identity primary key,
  title_ar text check (title_ar is null or pg_catalog.char_length(title_ar) between 1 and 80),
  title_en text check (title_en is null or pg_catalog.char_length(title_en) between 1 and 80),
  body_ar text check (body_ar is null or pg_catalog.char_length(body_ar) between 1 and 4000),
  body_en text check (body_en is null or pg_catalog.char_length(body_en) between 1 and 4000),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid not null references auth.users (id),
  -- A reply has a title and a text in one language at least; a missing translation falls
  -- back to the other language and is flagged to the admin.
  check (coalesce(title_ar, title_en) is not null),
  check (coalesce(body_ar, body_en) is not null)
);
alter table public.support_canned_replies enable row level security;

-- The team's uploads -----------------------------------------------------------------------------

-- The team answers many tickets a day: its uploads are not held to a subscriber's daily
-- count. Every other rule stays (own folder, a folder not used yet, files per message).
create or replace function public.support_can_upload(p_name text)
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
      private.has_permission('support.reply')
      or (
        select pg_catalog.count(*) from storage.objects o
        where o.bucket_id = 'support-attachments'
          and pg_catalog.split_part(o.name, '/', 1) = me::text
          and o.created_at > pg_catalog.now() - interval '1 day'
      ) < private.setting_numeric('support.daily_messages') * private.setting_numeric('support.files_per_message')
    );
end;
$$;

-- The inbox --------------------------------------------------------------------------------------

-- The response target as an interval, or null while it is not set.
create function private.support_response_target()
returns interval
language sql
stable
security definer
set search_path = ''
as $$
  select (private.setting_value('support.response_target') #>> '{}')::interval;
$$;

-- Tickets in one state. Waiting for the team: the longest wait first, with whether it is past
-- the response target. The others: the latest change first.
create function public.admin_list_support_tickets(p_status text default 'waiting_us')
returns table (
  id bigint,
  user_id uuid,
  email text,
  username text,
  category text,
  subject text,
  status text,
  trade_id bigint,
  created_at timestamptz,
  updated_at timestamptz,
  messages integer,
  files integer,
  overdue boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target interval := private.support_response_target();
begin
  perform private.require_permission('support.read');
  if p_status is null or p_status not in ('waiting_us', 'waiting_you', 'closed') then
    raise exception 'Unknown status' using errcode = 'invalid_parameter_value', hint = 'status';
  end if;
  return query
  select t.id, t.user_id, u.email::text, p.username, t.category, t.subject, t.status, t.trade_id,
    t.created_at, t.updated_at,
    (select pg_catalog.count(*)::integer from public.support_messages m where m.ticket_id = t.id),
    (select pg_catalog.count(*)::integer from public.support_attachments a
      join public.support_messages m on m.id = a.message_id where m.ticket_id = t.id),
    t.status = 'waiting_us' and target is not null and t.updated_at < pg_catalog.now() - target
  from public.support_tickets t
  join auth.users u on u.id = t.user_id
  join public.profiles p on p.id = t.user_id
  where t.status = p_status
  order by case when p_status = 'waiting_us' then pg_catalog.date_part('epoch', t.updated_at)
    else -pg_catalog.date_part('epoch', t.updated_at) end, t.id
  limit 200;
end;
$$;

-- How many tickets wait in each state, for the inbox's tabs.
create function public.admin_support_counts()
returns table (waiting_us integer, waiting_you integer, closed integer, overdue integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target interval := private.support_response_target();
begin
  perform private.require_permission('support.read');
  return query
  select
    pg_catalog.count(*) filter (where t.status = 'waiting_us')::integer,
    pg_catalog.count(*) filter (where t.status = 'waiting_you')::integer,
    pg_catalog.count(*) filter (where t.status = 'closed')::integer,
    pg_catalog.count(*) filter (where t.status = 'waiting_us' and target is not null
      and t.updated_at < pg_catalog.now() - target)::integer
  from public.support_tickets t;
end;
$$;

-- One ticket for the team: the subscriber (name, email, language, identity status), the
-- dispute's trade with the subscriber's result in it, and every message with who on the team
-- wrote it.
create function public.admin_get_support_ticket(p_ticket_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ticket public.support_tickets;
  target interval := private.support_response_target();
begin
  perform private.require_permission('support.read');
  select * into ticket from public.support_tickets t where t.id = p_ticket_id;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  return pg_catalog.jsonb_build_object(
    'id', ticket.id,
    'category', ticket.category,
    'subject', ticket.subject,
    'status', ticket.status,
    'created_at', ticket.created_at,
    'updated_at', ticket.updated_at,
    'closed_at', ticket.closed_at,
    'overdue', ticket.status = 'waiting_us' and target is not null
      and ticket.updated_at < pg_catalog.now() - target,
    'user', (
      select pg_catalog.jsonb_build_object(
        'id', p.id,
        'email', u.email,
        'username', p.username,
        'language', p.language,
        'kyc', coalesce(k.status, 'unverified'))
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.kyc_status k on k.user_id = p.id
      where p.id = ticket.user_id
    ),
    'trade', (
      select pg_catalog.jsonb_build_object(
        'id', t.id,
        'instrument', t.instrument,
        'code', t.code,
        'closed_at', t.closed_at,
        'result_percent', private.trade_result_percent(t)::text,
        'amount', r.amount::text,
        'profit', r.profit::text,
        'loss', r.loss::text,
        'fee', r.fee::text,
        'net', (r.profit - r.loss - r.fee)::numeric(20, 6)::text,
        'corrected', r.corrected)
      from public.trades t
      left join lateral (
        select pg_catalog.sum(l.amount) as amount, pg_catalog.sum(l.profit) as profit,
          pg_catalog.sum(l.loss) as loss, pg_catalog.sum(l.fee) as fee,
          pg_catalog.bool_or(l.version > 0) as corrected
        from public.trade_participations tp
        cross join lateral (
          select * from public.trade_settlement_lines s
          where s.participation_id = tp.id
          order by s.version desc
          limit 1
        ) l
        where tp.trade_id = t.id and tp.user_id = ticket.user_id
      ) r on true
      where t.id = ticket.trade_id
    ),
    'messages', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', m.id,
        'from_staff', m.from_staff,
        'author', case when m.from_staff then ap.username end,
        'body', m.body,
        'created_at', m.created_at,
        'files', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'path', a.object_path, 'content_type', a.content_type, 'size', a.size_bytes) order by a.id)
          from public.support_attachments a where a.message_id = m.id
        ), '[]'::jsonb)
      ) order by m.id)
      from public.support_messages m
      left join public.profiles ap on ap.id = m.author_id
      where m.ticket_id = ticket.id
    ), '[]'::jsonb)
  );
end;
$$;

-- The team's answer, with the files uploaded to <staff>/<folder>/ (or none). It waits for the
-- subscriber, or is closed when p_close. The subscriber is told. Returns the message's id;
-- the same request id returns the same message.
create function public.admin_reply_support_ticket(
  p_ticket_id bigint,
  p_body text,
  p_folder uuid,
  p_close boolean,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  seen public.support_messages;
  ticket public.support_tickets;
  clean_body text;
  new_message bigint;
  closing boolean := coalesce(p_close, false);
begin
  perform private.require_permission('support.reply');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.support_messages m where m.request_id = p_request_id;
  if found then
    if seen.author_id <> me or seen.ticket_id <> p_ticket_id or not seen.from_staff then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  select * into ticket from public.support_tickets t where t.id = p_ticket_id for update;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  clean_body := private.support_clean_body(p_body);
  if p_folder is not null and exists (select 1 from public.support_messages m where m.folder = p_folder) then
    raise exception 'Upload the files again' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;

  insert into public.support_messages (ticket_id, author_id, from_staff, body, request_id, folder)
  values (ticket.id, me, true, clean_body, p_request_id, p_folder)
  returning id into new_message;
  if p_folder is not null then
    perform private.support_attach(new_message, me, p_folder);
  end if;
  update public.support_tickets t
  set status = case when closing then 'closed' else 'waiting_you' end,
    updated_at = pg_catalog.now(),
    closed_at = case when closing then pg_catalog.now() end,
    closed_by = case when closing then me end
  where t.id = ticket.id;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (ticket.user_id, case when closing then 'support.closed' else 'support.replied' end,
    pg_catalog.jsonb_build_object('ticket_id', ticket.id, 'subject', ticket.subject),
    'support.reply:' || new_message)
  on conflict (dedupe_key) do nothing;
  perform private.audit('support.reply', 'support_ticket', ticket.id::text,
    pg_catalog.jsonb_build_object('status', ticket.status),
    pg_catalog.jsonb_build_object('status', case when closing then 'closed' else 'waiting_you' end,
      'message_id', new_message),
    null);
  return new_message;
end;
$$;

-- Closes a ticket without a reply (answered elsewhere, or nothing left to do). The
-- subscriber is told and can write again to open it. Closing a closed ticket changes nothing.
create function public.admin_close_support_ticket(p_ticket_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  ticket public.support_tickets;
begin
  perform private.require_permission('support.reply');
  select * into ticket from public.support_tickets t where t.id = p_ticket_id for update;
  if not found then
    raise exception 'No such ticket' using errcode = 'P0002', hint = 'ticket';
  end if;
  if ticket.status = 'closed' then
    return;
  end if;
  update public.support_tickets t
  set status = 'closed', updated_at = pg_catalog.now(), closed_at = pg_catalog.now(), closed_by = me
  where t.id = ticket.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (ticket.user_id, 'support.closed',
    pg_catalog.jsonb_build_object('ticket_id', ticket.id, 'subject', ticket.subject),
    'support.closed:' || ticket.id || ':' || pg_catalog.date_part('epoch', pg_catalog.now())::bigint)
  on conflict (dedupe_key) do nothing;
  perform private.audit('support.close', 'support_ticket', ticket.id::text,
    pg_catalog.jsonb_build_object('status', ticket.status),
    pg_catalog.jsonb_build_object('status', 'closed'), null);
end;
$$;

-- Canned replies: read, save (new when p_id is null), delete. Saving and deleting are audited
-- with the text before and after.
create function public.admin_list_support_replies()
returns table (
  id bigint,
  title_ar text,
  title_en text,
  body_ar text,
  body_en text,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('support.reply');
  return query
  select r.id, r.title_ar, r.title_en, r.body_ar, r.body_en, r.updated_at
  from public.support_canned_replies r
  order by coalesce(r.title_ar, r.title_en), r.id;
end;
$$;

create function public.admin_save_support_reply(
  p_id bigint,
  p_title_ar text,
  p_title_en text,
  p_body_ar text,
  p_body_en text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v_title_ar text := nullif(pg_catalog.btrim(coalesce(p_title_ar, '')), '');
  v_title_en text := nullif(pg_catalog.btrim(coalesce(p_title_en, '')), '');
  v_body_ar text := nullif(pg_catalog.btrim(coalesce(p_body_ar, ''), E' \n\r\t'), '');
  v_body_en text := nullif(pg_catalog.btrim(coalesce(p_body_en, ''), E' \n\r\t'), '');
  old_row public.support_canned_replies;
  saved public.support_canned_replies;
begin
  perform private.require_permission('support.reply');
  if coalesce(v_title_ar, v_title_en) is null
    or pg_catalog.char_length(coalesce(v_title_ar, '')) > 80
    or pg_catalog.char_length(coalesce(v_title_en, '')) > 80
  then
    raise exception 'Write a title of up to 80 characters' using errcode = 'invalid_parameter_value',
      hint = 'title';
  end if;
  if coalesce(v_body_ar, v_body_en) is null
    or pg_catalog.char_length(coalesce(v_body_ar, '')) > 4000
    or pg_catalog.char_length(coalesce(v_body_en, '')) > 4000
  then
    raise exception 'Write a text of up to 4000 characters' using errcode = 'invalid_parameter_value',
      hint = 'body';
  end if;

  if p_id is null then
    insert into public.support_canned_replies (title_ar, title_en, body_ar, body_en, updated_by)
    values (v_title_ar, v_title_en, v_body_ar, v_body_en, me)
    returning * into saved;
  else
    select * into old_row from public.support_canned_replies r where r.id = p_id for update;
    if not found then
      raise exception 'No such reply' using errcode = 'P0002', hint = 'reply';
    end if;
    update public.support_canned_replies r
    set title_ar = v_title_ar, title_en = v_title_en,
      body_ar = v_body_ar, body_en = v_body_en,
      updated_at = pg_catalog.now(), updated_by = me
    where r.id = p_id
    returning * into saved;
  end if;
  perform private.audit('support.canned_reply.save', 'support_canned_reply', saved.id::text,
    case when p_id is null then null else pg_catalog.to_jsonb(old_row) end, pg_catalog.to_jsonb(saved), null);
  return saved.id;
end;
$$;

create function public.admin_delete_support_reply(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row public.support_canned_replies;
begin
  perform private.require_permission('support.reply');
  delete from public.support_canned_replies r where r.id = p_id returning * into old_row;
  if not found then
    raise exception 'No such reply' using errcode = 'P0002', hint = 'reply';
  end if;
  perform private.audit('support.canned_reply.delete', 'support_canned_reply', p_id::text,
    pg_catalog.to_jsonb(old_row), null, null);
end;
$$;

-- Grants -------------------------------------------------------------------------------------------

revoke all on function private.support_response_target() from public, anon, authenticated, service_role;
revoke all on function public.admin_list_support_tickets(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_support_counts() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_support_ticket(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_reply_support_ticket(bigint, text, uuid, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_close_support_ticket(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_support_replies() from public, anon, authenticated, service_role;
revoke all on function public.admin_save_support_reply(bigint, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_delete_support_reply(bigint) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_support_tickets(text) to authenticated;
grant execute on function public.admin_support_counts() to authenticated;
grant execute on function public.admin_get_support_ticket(bigint) to authenticated;
grant execute on function public.admin_reply_support_ticket(bigint, text, uuid, boolean, uuid) to authenticated;
grant execute on function public.admin_close_support_ticket(bigint) to authenticated;
grant execute on function public.admin_list_support_replies() to authenticated;
grant execute on function public.admin_save_support_reply(bigint, text, text, text, text) to authenticated;
grant execute on function public.admin_delete_support_reply(bigint) to authenticated;
