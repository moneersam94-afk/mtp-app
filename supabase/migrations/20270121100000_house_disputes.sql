-- 5b-8: personal-trading disputes share the existing support inbox, limits and notifications.
-- Both open and closed positions may be disputed. Only the subscriber's own position is linked.
alter table public.support_tickets
  add column house_position_id bigint references public.house_positions (id),
  drop constraint support_tickets_category_check,
  add constraint support_tickets_category_check
    check (category in ('deposit', 'withdrawal', 'trade_dispute', 'house_trade_dispute', 'account', 'other')),
  add constraint support_tickets_house_position_check
    check ((category = 'house_trade_dispute') = (house_position_id is not null));

create index support_tickets_house_position on public.support_tickets (house_position_id)
  where house_position_id is not null;

-- The same lock, validations, attachments, limits and notifications serve all categories.
create function private.open_support_ticket(
  p_category text,
  p_subject text,
  p_body text,
  p_trade_id bigint,
  p_folder uuid,
  p_request_id uuid,
  p_house_position_id bigint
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
  ticket_position bigint;
  new_ticket bigint;
  new_message bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.support_lock(me);
  select * into seen from public.support_tickets t where t.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    if (p_category = 'house_trade_dispute' or seen.category = 'house_trade_dispute')
      and (seen.category is distinct from p_category
        or seen.house_position_id is distinct from p_house_position_id) then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;
  perform private.require_feature('support');

  if p_category is null or p_category not in ('deposit', 'withdrawal', 'trade_dispute', 'house_trade_dispute', 'account', 'other') then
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
  elsif p_category = 'house_trade_dispute' then
    select p.id into ticket_position
    from public.house_positions p
    where p.id = p_house_position_id and p.user_id = me;
    if ticket_position is null then
      raise exception 'Choose a personal trading position you own'
        using errcode = 'invalid_parameter_value', hint = 'house_position';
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

  insert into public.support_tickets (user_id, request_id, category, subject, trade_id, house_position_id)
  values (me, p_request_id, p_category, clean_subject, ticket_trade, ticket_position)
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

-- Preserve the original public RPC and its signature for existing clients.
create or replace function public.open_support_ticket(
  p_category text,
  p_subject text,
  p_body text,
  p_trade_id bigint,
  p_folder uuid,
  p_request_id uuid
)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select private.open_support_ticket(p_category, p_subject, p_body, p_trade_id, p_folder, p_request_id, null);
$$;

create function public.open_house_support_ticket(
  p_subject text,
  p_body text,
  p_house_position_id bigint,
  p_folder uuid,
  p_request_id uuid
)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select private.open_support_ticket('house_trade_dispute', p_subject, p_body, null,
    p_folder, p_request_id, p_house_position_id);
$$;

-- Only the position reference and label are needed by the subscriber's support form.
create function public.get_my_support_house_positions()
returns table (id bigint, symbol text, opened_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  select p.id, p.symbol, p.opened_at
  from public.house_positions p
  where p.user_id = me
  order by p.opened_at desc, p.id desc;
end;
$$;

create or replace function public.get_my_support_ticket(p_ticket_id bigint)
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
    'house_position', (
      select pg_catalog.jsonb_build_object('id', p.id, 'symbol', p.symbol, 'opened_at', p.opened_at)
      from public.house_positions p
      where p.id = ticket.house_position_id and p.user_id = ticket.user_id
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

create or replace function public.admin_get_support_ticket(p_ticket_id bigint)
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
    'house_position', (
      select pg_catalog.jsonb_build_object('id', p.id, 'symbol', p.symbol, 'opened_at', p.opened_at)
      from public.house_positions p
      where p.id = ticket.house_position_id and p.user_id = ticket.user_id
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

revoke all on function private.open_support_ticket(text, text, text, bigint, uuid, uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function public.open_house_support_ticket(text, text, bigint, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_support_house_positions() from public, anon, authenticated, service_role;
grant execute on function public.open_house_support_ticket(text, text, bigint, uuid, uuid) to authenticated;
grant execute on function public.get_my_support_house_positions() to authenticated;
