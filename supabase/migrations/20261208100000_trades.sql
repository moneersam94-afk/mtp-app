-- Task 1.5: managed trades, the admin side. Joining comes in 1.6, closing and distributing
-- in 1.7. Decisions approved by the owner on 2026-12-04:
-- 1. A trade is open (entry by code inside its window), then executed, then closed (1.7);
--    or cancelled. Entry always closes before execution, and only a trade that was not
--    executed can be cancelled, with every amount returned in full.
-- 2. Once anyone has joined, the stop-loss may only be tightened: its max-loss % never rises.
-- 3. The cap never drops below what has already joined.
-- 4. Participants are told about changes through an outbox written in the same
--    transaction; task 1.10 delivers it.
-- 5. A code is letters and digits, typed by the admin or drawn by the system, and unique
--    among trades that are still open.
-- 6. Instruments come from a list the admin can switch on and off.
-- 7. No trade is created while a setting the trades feature needs is empty, above
--    risk.max_trade_size, or while the kill switch is on.

insert into public.permissions (key, description) values
  ('trades.manage', 'Create, change, execute and cancel managed trades. Cancelling needs a fresh two-factor code.');

-- Returning the amounts of a cancelled trade. Moves between a user's own balances.
insert into public.ledger_transaction_types (key, description, category) values
  ('trade_cancel_refund', 'A trade cancelled before execution returns each amount in full.', 'trade');

-- Instruments -------------------------------------------------------------------------

create table public.instruments (
  key text primary key check (key ~ '^[A-Z0-9]{2,10}(/[A-Z]{3,4})?$'),
  category text not null check (category in ('metals', 'forex', 'indices', 'energy', 'crypto')),
  is_enabled boolean not null default true,
  sort_order integer not null unique
);
alter table public.instruments enable row level security;

-- The fourteen of the product spec.
insert into public.instruments (key, category, sort_order) values
  ('XAU/USD', 'metals', 1),
  ('XAG/USD', 'metals', 2),
  ('EUR/USD', 'forex', 3),
  ('GBP/USD', 'forex', 4),
  ('USD/JPY', 'forex', 5),
  ('USD/CHF', 'forex', 6),
  ('AUD/USD', 'forex', 7),
  ('USD/CAD', 'forex', 8),
  ('NAS100', 'indices', 9),
  ('US30', 'indices', 10),
  ('SPX500', 'indices', 11),
  ('WTI', 'energy', 12),
  ('BTC/USDT', 'crypto', 13),
  ('ETH/USDT', 'crypto', 14);

create trigger audit after insert or update or delete on public.instruments
  for each row execute function private.audit_row_change('key');

-- Trades ------------------------------------------------------------------------------

create table public.trades (
  id bigint generated always as identity primary key,
  instrument text not null references public.instruments (key),
  code text not null check (code ~ '^[A-Z0-9]{4,16}$'),
  entry_opens_at timestamptz not null,
  entry_closes_at timestamptz not null,
  -- The most the whole trade takes, and what one user may put in.
  cap numeric(20, 6) not null check (cap > 0),
  min_per_user numeric(20, 6) not null check (min_per_user > 0),
  max_per_user numeric(20, 6) not null check (max_per_user >= min_per_user),
  -- The planned stop-loss, shown before joining: a price, and the most a participant can
  -- lose as a share of what they put in.
  stop_loss_level numeric(30, 10) not null check (stop_loss_level > 0),
  max_loss_percent numeric(5, 2) not null check (max_loss_percent > 0 and max_loss_percent <= 100),
  allow_auto boolean not null,
  quota_exempt boolean not null default false,
  -- Optional words for the participants, in both languages.
  note_ar text check (char_length(note_ar) <= 500),
  note_en text check (char_length(note_en) <= 500),
  status text not null default 'open' check (status in ('open', 'executed', 'closed', 'cancelled')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  executed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  check (entry_closes_at > entry_opens_at),
  check ((status in ('executed', 'closed')) = (executed_at is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null))
);
alter table public.trades enable row level security;

-- A code names one trade among those still open; a finished trade frees it.
create unique index trades_open_code on public.trades (code) where status = 'open';
create index trades_status on public.trades (status, entry_closes_at);

-- Who joined a trade and with how much. Rows come with task 1.6; a cancelled trade
-- returns each one.
create table public.trade_participations (
  id bigint generated always as identity primary key,
  trade_id bigint not null references public.trades (id),
  user_id uuid not null references auth.users (id),
  amount numeric(20, 6) not null check (amount > 0),
  status text not null default 'active' check (status in ('active', 'refunded')),
  join_transaction_id bigint not null references public.ledger_transactions (id),
  refund_transaction_id bigint references public.ledger_transactions (id),
  joined_at timestamptz not null default now(),
  unique (trade_id, user_id),
  check ((status = 'refunded') = (refund_transaction_id is not null))
);
alter table public.trade_participations enable row level security;
create index trade_participations_user on public.trade_participations (user_id);

-- Every admin action on a trade, once: a repeated request changes nothing.
create table public.trade_actions (
  request_id uuid primary key,
  trade_id bigint not null references public.trades (id),
  action text not null check (action in ('create', 'update_limits', 'close_entry', 'execute', 'cancel')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
alter table public.trade_actions enable row level security;
create index trade_actions_trade on public.trade_actions (trade_id);

-- What participants must be told. Written in the same transaction as the change, so
-- nothing is lost; task 1.10 delivers it.
create table public.notification_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  event text not null check (event ~ '^[a-z]+(\.[a-z_]+)+$'),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  dedupe_key text not null unique check (char_length(dedupe_key) between 8 and 200),
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
alter table public.notification_outbox enable row level security;
create index notification_outbox_pending on public.notification_outbox (created_at) where delivered_at is null;

-- History is never removed, a finished trade never changes, and a trade's terms change
-- only in the ways the functions below allow.
create function private.guard_trade_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Trade records are never deleted' using errcode = 'restrict_violation';
  end if;

  if tg_table_name = 'trades' then
    if old.status in ('closed', 'cancelled') then
      raise exception 'A finished trade never changes' using errcode = 'restrict_violation';
    end if;
    if (new.id, new.instrument, new.code, new.entry_opens_at, new.min_per_user, new.max_per_user,
        new.allow_auto, new.quota_exempt, new.note_ar, new.note_en, new.created_by, new.created_at)
      is distinct from
       (old.id, old.instrument, old.code, old.entry_opens_at, old.min_per_user, old.max_per_user,
        old.allow_auto, old.quota_exempt, old.note_ar, old.note_en, old.created_by, old.created_at)
    then
      raise exception 'These terms of a trade never change' using errcode = 'restrict_violation';
    end if;
    if new.entry_closes_at > old.entry_closes_at then
      raise exception 'Entry to a trade is never reopened or extended' using errcode = 'restrict_violation';
    end if;
    if not (
      new.status = old.status
      or (old.status = 'open' and new.status in ('executed', 'cancelled'))
      or (old.status = 'executed' and new.status = 'closed')
    ) then
      raise exception 'A trade cannot go from % to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_table_name = 'trade_participations' then
    if (new.id, new.trade_id, new.user_id, new.amount, new.join_transaction_id, new.joined_at)
        is distinct from (old.id, old.trade_id, old.user_id, old.amount, old.join_transaction_id, old.joined_at)
      or not (old.status = 'active' and new.status = 'refunded')
    then
      raise exception 'A participation changes only when it is refunded' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_table_name = 'trade_actions' then
    raise exception 'Trade actions are never changed' using errcode = 'restrict_violation';
  end if;

  -- notification_outbox: only the delivery time is ever set, once.
  if (new.id, new.user_id, new.event, new.payload, new.dedupe_key, new.created_at)
      is distinct from (old.id, old.user_id, old.event, old.payload, old.dedupe_key, old.created_at)
    or old.delivered_at is not null
  then
    raise exception 'A notification only gets its delivery time' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.trades
  for each row execute function private.guard_trade_records();
create trigger guard_truncate before truncate on public.trades
  for each statement execute function private.guard_trade_records();
create trigger guard before update or delete on public.trade_participations
  for each row execute function private.guard_trade_records();
create trigger guard_truncate before truncate on public.trade_participations
  for each statement execute function private.guard_trade_records();
create trigger guard before update or delete on public.trade_actions
  for each row execute function private.guard_trade_records();
create trigger guard_truncate before truncate on public.trade_actions
  for each statement execute function private.guard_trade_records();
create trigger guard before update or delete on public.notification_outbox
  for each row execute function private.guard_trade_records();
create trigger guard_truncate before truncate on public.notification_outbox
  for each statement execute function private.guard_trade_records();

-- Helpers -----------------------------------------------------------------------------

-- A positive decimal given as a string, with at most `decimals` decimals.
create function private.parse_positive(value text, what text, decimals integer)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if value is null or value !~ ('^(0|[1-9][0-9]{0,19})(\.[0-9]{1,' || decimals::text || '})?$') then
    raise exception '% must be a decimal string with at most % decimals', what, decimals
      using errcode = 'invalid_parameter_value';
  end if;
  if value::numeric <= 0 then
    raise exception '% must be above zero', what using errcode = 'invalid_parameter_value';
  end if;
  return value::numeric;
end;
$$;

-- The most a participant can lose, as a percent: above 0, at most 100, two decimals.
create function private.parse_max_loss(value text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  percent numeric := private.parse_positive(value, 'The max-loss %', 2);
begin
  if percent > 100 then
    raise exception 'The max-loss %% is at most 100' using errcode = 'invalid_parameter_value';
  end if;
  return percent;
end;
$$;

-- The checks every trade action starts with: the permission, a reason where one is asked
-- for, and a request id. Returns true when the request was already carried out.
create function private.trade_action_seen(p_request_id uuid, p_trade_id bigint, p_action text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.trade_actions;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.trade_actions where request_id = p_request_id;
  if not found then
    return false;
  end if;
  if seen.action <> p_action or (p_trade_id is not null and seen.trade_id <> p_trade_id) then
    raise exception 'This request id was already used for another action'
      using errcode = 'invalid_parameter_value';
  end if;
  return true;
end;
$$;

create function private.require_reason(reason text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- The trade size limit: the setting, unless it is "unlimited".
create function private.check_trade_size(cap numeric)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.setting_is_unlimited('risk.max_trade_size')
    and cap > private.setting_numeric('risk.max_trade_size')
  then
    raise exception 'The cap is above the largest trade allowed (%)',
      private.setting_numeric('risk.max_trade_size')
      using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Tells every active participant of a trade about a change.
create function private.notify_participants(p_trade_id bigint, p_event text, p_payload jsonb, p_dedupe text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select p.user_id, p_event, p_payload || pg_catalog.jsonb_build_object('trade_id', p_trade_id),
    p_dedupe || ':' || p.user_id::text
  from public.trade_participations p
  where p.trade_id = p_trade_id and p.status = 'active'
  on conflict (dedupe_key) do nothing;
$$;

-- Admin actions ------------------------------------------------------------------------

-- Creates a trade. Without a code, one is drawn. Returns the trade's id; the same request
-- id returns the same trade.
create function public.create_trade(
  p_instrument text,
  p_code text,
  p_entry_opens_at timestamptz,
  p_entry_closes_at timestamptz,
  p_cap text,
  p_min_per_user text,
  p_max_per_user text,
  p_stop_loss_level text,
  p_max_loss_percent text,
  p_allow_auto boolean,
  p_quota_exempt boolean,
  p_note_ar text,
  p_note_en text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  new_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
  opens_at timestamptz := coalesce(p_entry_opens_at, pg_catalog.now());
  new_cap numeric(20, 6);
  min_amount numeric(20, 6);
  max_amount numeric(20, 6);
  level numeric(30, 10);
  loss_percent numeric(5, 2);
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, null, 'create') then
    return (select trade_id from public.trade_actions where request_id = p_request_id);
  end if;
  perform private.require_feature('trades');
  if private.setting_boolean('risk.kill_switch') then
    raise exception 'The kill switch is on: no new trades' using errcode = 'PT503';
  end if;

  if not exists (select 1 from public.instruments where key = p_instrument and is_enabled) then
    raise exception 'Unknown or disabled instrument: %', p_instrument using errcode = 'invalid_parameter_value';
  end if;
  if p_entry_closes_at is null or p_entry_closes_at <= pg_catalog.now() then
    raise exception 'Entry must close in the future' using errcode = 'invalid_parameter_value';
  end if;
  if p_entry_closes_at <= opens_at then
    raise exception 'Entry must close after it opens' using errcode = 'invalid_parameter_value';
  end if;
  if p_allow_auto is null or p_quota_exempt is null then
    raise exception 'Say whether auto-participation is allowed and whether the trade counts in the weekly quota'
      using errcode = 'invalid_parameter_value';
  end if;

  new_cap := private.parse_positive(p_cap, 'The cap', 6);
  min_amount := private.parse_positive(p_min_per_user, 'The minimum per user', 6);
  max_amount := private.parse_positive(p_max_per_user, 'The maximum per user', 6);
  if max_amount < min_amount then
    raise exception 'The maximum per user is below the minimum' using errcode = 'invalid_parameter_value';
  end if;
  if max_amount > new_cap then
    raise exception 'The maximum per user is above the cap' using errcode = 'invalid_parameter_value';
  end if;
  perform private.check_trade_size(new_cap);
  level := private.parse_positive(p_stop_loss_level, 'The stop-loss level', 10);
  loss_percent := private.parse_max_loss(p_max_loss_percent);

  if new_code is null or new_code = '' then
    loop
      new_code := private.new_referral_code();
      exit when not exists (select 1 from public.trades t where t.code = new_code and t.status = 'open');
    end loop;
  elsif new_code !~ '^[A-Z0-9]{4,16}$' then
    raise exception 'A code is 4 to 16 letters and digits' using errcode = 'invalid_parameter_value';
  elsif exists (select 1 from public.trades t where t.code = new_code and t.status = 'open') then
    raise exception 'Another open trade uses this code' using errcode = 'unique_violation';
  end if;

  insert into public.trades (
    instrument, code, entry_opens_at, entry_closes_at, cap, min_per_user, max_per_user,
    stop_loss_level, max_loss_percent, allow_auto, quota_exempt, note_ar, note_en, created_by
  ) values (
    p_instrument, new_code, opens_at, p_entry_closes_at, new_cap, min_amount, max_amount,
    level, loss_percent, p_allow_auto, p_quota_exempt,
    nullif(pg_catalog.btrim(p_note_ar), ''), nullif(pg_catalog.btrim(p_note_en), ''),
    auth.uid()
  )
  returning * into trade;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'create', auth.uid());
  perform private.audit('trade.create', 'trade', trade.id::text, null, pg_catalog.to_jsonb(trade), null);
  return trade.id;
end;
$$;

-- Changes the cap and/or the stop-loss. Participants are told.
create function public.update_trade_limits(
  p_trade_id bigint,
  p_cap text,
  p_stop_loss_level text,
  p_max_loss_percent text,
  p_reason text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  changed public.trades;
  joined numeric(20, 6);
  participants integer;
  new_cap numeric(20, 6);
  new_level numeric(30, 10);
  new_percent numeric(5, 2);
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, p_trade_id, 'update_limits') then
    return;
  end if;
  perform private.require_reason(p_reason);
  if p_cap is null and p_stop_loss_level is null and p_max_loss_percent is null then
    raise exception 'Nothing to change' using errcode = 'invalid_parameter_value';
  end if;

  select * into trade from public.trades where id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  select coalesce(sum(amount), 0), count(*) into joined, participants
  from public.trade_participations where trade_id = trade.id and status = 'active';

  new_cap := trade.cap;
  if p_cap is not null then
    if trade.status <> 'open' then
      raise exception 'The cap of a % trade cannot change', trade.status using errcode = 'PT409';
    end if;
    new_cap := private.parse_positive(p_cap, 'The cap', 6);
    if new_cap < joined then
      raise exception 'The cap cannot drop below what has joined (%)', joined
        using errcode = 'invalid_parameter_value';
    end if;
    perform private.check_trade_size(new_cap);
  end if;

  new_level := trade.stop_loss_level;
  new_percent := trade.max_loss_percent;
  if p_stop_loss_level is not null or p_max_loss_percent is not null then
    if trade.status not in ('open', 'executed') then
      raise exception 'The stop-loss of a % trade cannot change', trade.status using errcode = 'PT409';
    end if;
    if p_stop_loss_level is not null then
      new_level := private.parse_positive(p_stop_loss_level, 'The stop-loss level', 10);
    end if;
    if p_max_loss_percent is not null then
      new_percent := private.parse_max_loss(p_max_loss_percent);
    end if;
    -- Participants joined on the stop-loss they were shown: from then on it only tightens.
    -- A new level must come with a max-loss % no higher than the current one.
    if participants > 0 and (p_max_loss_percent is null or new_percent > trade.max_loss_percent) then
      raise exception 'After joins the stop-loss can only be tightened: give a max-loss %% no higher than %',
        trade.max_loss_percent using errcode = 'invalid_parameter_value';
    end if;
  end if;

  update public.trades
  set cap = new_cap, stop_loss_level = new_level, max_loss_percent = new_percent
  where id = trade.id
  returning * into changed;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'update_limits', auth.uid());
  perform private.notify_participants(
    trade.id, 'trade.limits_changed',
    pg_catalog.jsonb_build_object(
      'cap', changed.cap::text,
      'stop_loss_level', changed.stop_loss_level::text,
      'max_loss_percent', changed.max_loss_percent::text,
      'reason', p_reason),
    'trade-limits:' || p_request_id::text
  );
  perform private.audit('trade.update_limits', 'trade', trade.id::text,
    pg_catalog.to_jsonb(trade), pg_catalog.to_jsonb(changed), p_reason);
end;
$$;

-- Ends entry now, before its planned time.
create function public.close_trade_entry(p_trade_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  changed public.trades;
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, p_trade_id, 'close_entry') then
    return;
  end if;
  perform private.require_reason(p_reason);

  select * into trade from public.trades where id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'open' or trade.entry_closes_at <= pg_catalog.now() then
    raise exception 'Entry to this trade is already closed' using errcode = 'PT409';
  end if;

  -- A window that has not opened yet closes the moment after it opens.
  update public.trades
  set entry_closes_at = greatest(pg_catalog.now(), trade.entry_opens_at + interval '1 microsecond')
  where id = trade.id
  returning * into changed;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'close_entry', auth.uid());
  perform private.audit('trade.close_entry', 'trade', trade.id::text,
    pg_catalog.to_jsonb(trade), pg_catalog.to_jsonb(changed), p_reason);
end;
$$;

-- The trader placed the trade. Entry closes now if it had not, and the trade can no
-- longer be cancelled.
create function public.mark_trade_executed(p_trade_id bigint, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  changed public.trades;
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, p_trade_id, 'execute') then
    return;
  end if;

  select * into trade from public.trades where id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'open' then
    raise exception 'Only an open trade can be executed; this one is %', trade.status using errcode = 'PT409';
  end if;
  if trade.entry_opens_at > pg_catalog.now() then
    raise exception 'Entry to this trade has not opened yet' using errcode = 'PT409';
  end if;

  update public.trades
  set status = 'executed', executed_at = pg_catalog.now(),
    entry_closes_at = least(trade.entry_closes_at,
      greatest(pg_catalog.now(), trade.entry_opens_at + interval '1 microsecond'))
  where id = trade.id
  returning * into changed;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'execute', auth.uid());
  perform private.audit('trade.execute', 'trade', trade.id::text,
    pg_catalog.to_jsonb(trade), pg_catalog.to_jsonb(changed), null);
end;
$$;

-- Cancels a trade that was not executed and returns every amount in full. Needs a fresh
-- two-factor code.
create function public.cancel_trade(p_trade_id bigint, p_reason text, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  changed public.trades;
  participation public.trade_participations;
  refund_id bigint;
  refunded integer := 0;
begin
  perform private.require_permission('trades.manage', true);
  if private.trade_action_seen(p_request_id, p_trade_id, 'cancel') then
    return (select count(*)::integer from public.trade_participations
            where trade_id = p_trade_id and status = 'refunded');
  end if;
  perform private.require_reason(p_reason);

  select * into trade from public.trades where id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'open' then
    raise exception 'Only a trade that was not executed can be cancelled; this one is %', trade.status
      using errcode = 'PT409';
  end if;

  for participation in
    select * from public.trade_participations
    where trade_id = trade.id and status = 'active'
    order by id
    for update
  loop
    refund_id := private.post_transaction(
      'trade_cancel_refund',
      'trade-cancel-refund:' || participation.id::text,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'account', private.ledger_account('in_trades', participation.user_id),
          'amount', participation.amount::text),
        pg_catalog.jsonb_build_object(
          'account', private.ledger_account('available', participation.user_id),
          'amount', (-participation.amount)::text)
      ),
      p_reason,
      'trade',
      trade.id::text
    );
    update public.trade_participations
    set status = 'refunded', refund_transaction_id = refund_id
    where id = participation.id;
    refunded := refunded + 1;
  end loop;

  -- Told before the participations change state, so everyone who had joined hears of it.
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select p.user_id, 'trade.cancelled',
    pg_catalog.jsonb_build_object('trade_id', trade.id, 'amount', p.amount::text, 'reason', p_reason),
    'trade-cancelled:' || trade.id::text || ':' || p.user_id::text
  from public.trade_participations p
  where p.trade_id = trade.id and p.status = 'refunded'
  on conflict (dedupe_key) do nothing;

  update public.trades
  set status = 'cancelled', cancelled_at = pg_catalog.now(), cancel_reason = p_reason,
    entry_closes_at = least(trade.entry_closes_at,
      greatest(pg_catalog.now(), trade.entry_opens_at + interval '1 microsecond'))
  where id = trade.id
  returning * into changed;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'cancel', auth.uid());
  perform private.audit('trade.cancel', 'trade', trade.id::text,
    pg_catalog.to_jsonb(trade), pg_catalog.to_jsonb(changed) || pg_catalog.jsonb_build_object('refunded', refunded),
    p_reason);
  return refunded;
end;
$$;

-- Switches an instrument on or off for new trades. Trades already made keep theirs.
create function public.set_instrument_enabled(p_key text, p_enabled boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  perform private.require_reason(p_reason);
  if p_enabled is null then
    raise exception 'Say whether the instrument is on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.instruments set is_enabled = p_enabled where key = p_key and is_enabled <> p_enabled;
  perform pg_catalog.set_config('app.audit_reason', '', true);
  if not exists (select 1 from public.instruments where key = p_key) then
    raise exception 'Unknown instrument: %', p_key using errcode = 'no_data_found';
  end if;
end;
$$;

-- Reading ------------------------------------------------------------------------------

-- Where a trade stands, as the admin and later the participants see it.
create function private.trade_phase(t public.trades)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when t.status <> 'open' then t.status
    when pg_catalog.now() < t.entry_opens_at then 'scheduled'
    when pg_catalog.now() < t.entry_closes_at then 'accepting'
    else 'entry_closed'
  end;
$$;

-- Every trade, newest first, or one trade, with what has joined. Admins only.
create function public.admin_list_trades(p_trade_id bigint default null)
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  cap text,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  quota_exempt boolean,
  note_ar text,
  note_en text,
  joined text,
  participants integer,
  created_at timestamptz,
  executed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  return query
    select t.id, t.instrument, t.code, private.trade_phase(t), t.entry_opens_at, t.entry_closes_at,
      t.cap::text, t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.quota_exempt, t.note_ar, t.note_en,
      coalesce(j.joined, 0)::numeric(20, 6)::text, coalesce(j.participants, 0)::integer,
      t.created_at, t.executed_at, t.cancelled_at, t.cancel_reason
    from public.trades t
    left join lateral (
      select sum(p.amount) as joined, count(*) as participants
      from public.trade_participations p
      where p.trade_id = t.id and p.status = 'active'
    ) j on true
    where p_trade_id is null or t.id = p_trade_id
    order by t.id desc;
end;
$$;

-- The instruments, in their order. Every signed-in user may read them.
create function public.get_instruments()
returns table (key text, category text, is_enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select i.key, i.category, i.is_enabled
  from public.instruments i
  where auth.uid() is not null
  order by i.sort_order;
$$;

revoke all on function private.guard_trade_records() from public, anon, authenticated, service_role;
revoke all on function private.parse_positive(text, text, integer) from public, anon, authenticated, service_role;
revoke all on function private.parse_max_loss(text) from public, anon, authenticated, service_role;
revoke all on function private.trade_action_seen(uuid, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.require_reason(text) from public, anon, authenticated, service_role;
revoke all on function private.check_trade_size(numeric) from public, anon, authenticated, service_role;
revoke all on function private.notify_participants(bigint, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.trade_phase(public.trades) from public, anon, authenticated, service_role;
revoke all on function public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.update_trade_limits(bigint, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.close_trade_entry(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.mark_trade_executed(bigint, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_trade(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_instrument_enabled(text, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_trades(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_instruments() from public, anon, authenticated, service_role;
-- Admins; each function checks the permission (and the fresh code) itself.
grant execute on function public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid) to authenticated;
grant execute on function public.update_trade_limits(bigint, text, text, text, text, uuid) to authenticated;
grant execute on function public.close_trade_entry(bigint, text, uuid) to authenticated;
grant execute on function public.mark_trade_executed(bigint, uuid) to authenticated;
grant execute on function public.cancel_trade(bigint, text, uuid) to authenticated;
grant execute on function public.set_instrument_enabled(text, boolean, text) to authenticated;
grant execute on function public.admin_list_trades(bigint) to authenticated;
-- Every signed-in user.
grant execute on function public.get_instruments() to authenticated;
