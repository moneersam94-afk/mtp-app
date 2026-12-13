-- Redesign step 5b-4: the minute engine for personal positions with real money: stops,
-- targets, stop-out, the margin call and pending orders (docs/rules/counterparty-trading.md,
-- 3.4, 3.5, 4.6, 4.7, 5.2).
--
-- Rules approved by the owner (2026-12-11):
-- 1. Every minute the engine (house-market Edge Function) brings both sources' latest prices
--    and closed one-minute candles. Candles count only after a position opened, or after its
--    levels last changed, and after an order was placed.
-- 2. D1: a level is reached in a minute only when both sources reached it in that minute. So
--    a minute's candle is read as: open = the mean of the two opens, high = the lower of the
--    two highs, low = the higher of the two lows. A minute only one source has is not used.
-- 3. A level fills at the level. A stop the price jumped past fills at the opening price, the
--    worse one. When one candle reaches the stop-loss and the take-profit, the stop-loss
--    counts. A limit fills at its level or the better opening price, a stop order at its
--    level or the worse opening price (9b-2).
-- 4. While the two sources do not agree (stale, missing, apart), nothing fills: the minutes
--    of the outage are skipped, and when an agreed price returns, levels it is past fill at
--    that price under the gap rule.
-- 5. Stop-out: what is left of the margin at house.stop_out_percent, priced at opening.
--    Margin call: one locked notice when a position's loss reaches house.margin_call_percent
--    of its margin. Both notices cannot be muted (owner's assumption, 2026-12-11).
-- 6. A pending order locks its margin when placed (available to in_positions) and gets it
--    back whole when cancelled or when it expires after house.pending_order_days. Orders count
--    with positions toward house.max_open_items and house.max_user_margin. An order fills
--    only while new positions are taken (real money on, no kill switch, no maintenance, no
--    reduce-only for the instrument; 5b-5 lets through what lowers the exposure). A fill
--    moves no money. While a kill switch is on, the engine cancels pending orders, gives the
--    margin back and tells their owners (4.7).
-- 7. Each fill by the engine keeps its evidence: the two candles of the minute, or the
--    latest prices of both sources.

-- Ledger types -----------------------------------------------------------------------------

insert into public.ledger_transaction_types (key, description, category) values
  ('order_place', 'Margin locked for a pending personal order.', 'position'),
  ('order_release', 'The margin of a cancelled or expired pending order, given back.', 'position');

-- Notices ----------------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('house.position_closed', 'trades', true, true),
  ('house.margin_call', 'trades', true, true),
  ('house.order_filled', 'trades', false, true),
  ('house.order_expired', 'trades', false, true),
  ('house.order_cancelled', 'trades', false, true);
alter table public.notification_events enable trigger guard;

-- Evidence: the two candles of a minute ------------------------------------------------------

create table public.house_candles (
  id bigint generated always as identity primary key,
  symbol text not null references public.house_instruments (symbol),
  opened_at timestamptz not null,
  binance_open numeric(30, 10) not null check (binance_open > 0),
  binance_high numeric(30, 10) not null check (binance_high > 0),
  binance_low numeric(30, 10) not null check (binance_low > 0),
  binance_close numeric(30, 10) not null check (binance_close > 0),
  second_source text not null check (second_source in ('okx', 'coinbase')),
  second_open numeric(30, 10) not null check (second_open > 0),
  second_high numeric(30, 10) not null check (second_high > 0),
  second_low numeric(30, 10) not null check (second_low > 0),
  second_close numeric(30, 10) not null check (second_close > 0),
  -- What both reached (D1): the mean open, the lower high, the higher low. When the two
  -- ranges do not meet, the joint high is below the joint low and no level inside is reached.
  joint_open numeric(30, 10) not null,
  joint_high numeric(30, 10) not null,
  joint_low numeric(30, 10) not null,
  unique (symbol, opened_at)
);
alter table public.house_candles enable row level security;

create trigger append_only before update or delete on public.house_candles
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_candles
  for each statement execute function private.house_records_append_only();

alter table public.house_markets add column candle_through timestamptz;

-- Pending orders ---------------------------------------------------------------------------

create table public.house_orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  symbol text not null references public.house_instruments (symbol),
  side text not null check (side in ('buy', 'sell')),
  order_type text not null check (order_type in ('limit', 'stop')),
  -- The price that fills it, on the side's own price (ask for a buy, bid for a sell).
  level numeric(30, 10) not null check (level > 0),
  leverage integer not null check (leverage >= 1),
  margin numeric(20, 6) not null check (margin > 0),
  -- The instrument's terms when the order was placed; the position keeps them.
  spread_percent numeric(7, 4) not null,
  stop_out_percent numeric(9, 6) not null,
  stop_loss numeric(30, 10) check (stop_loss > 0),
  take_profit numeric(30, 10) check (take_profit > 0),
  place_check_id bigint not null references public.house_price_checks (id),
  status text not null default 'pending' check (status in ('pending', 'filled', 'cancelled', 'expired')),
  request_id uuid not null unique,
  placed_at timestamptz not null default pg_catalog.now(),
  -- Null when house.pending_order_days is unlimited: it waits until cancelled.
  expires_at timestamptz,
  ended_at timestamptz,
  check ((status = 'pending') = (ended_at is null)),
  check (expires_at is null or expires_at > placed_at)
);
alter table public.house_orders enable row level security;
create index house_orders_user on public.house_orders (user_id, placed_at desc);
create index house_orders_pending on public.house_orders (symbol) where status = 'pending';

-- An order's terms never change; once it is no longer pending, nothing changes.
create function private.guard_house_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Orders are never deleted' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'pending' then
    raise exception 'An order that ended stays as it ended' using errcode = 'restrict_violation';
  end if;
  if (pg_catalog.to_jsonb(new) - 'status' - 'ended_at') is distinct from (pg_catalog.to_jsonb(old) - 'status' - 'ended_at') then
    raise exception 'The terms of an order never change' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.house_orders
  for each row execute function private.guard_house_order();
create trigger guard_truncate before truncate on public.house_orders
  for each statement execute function private.house_records_append_only();

-- Positions and closes learn the engine ------------------------------------------------------

alter table public.house_positions
  alter column open_check_id drop not null,
  add column open_candle_id bigint references public.house_candles (id),
  add column order_id bigint unique references public.house_orders (id),
  add column margin_called_at timestamptz,
  add constraint house_positions_open_evidence check (pg_catalog.num_nonnulls(open_check_id, open_candle_id) = 1);

alter table public.house_position_closes
  add column candle_id bigint references public.house_candles (id),
  add constraint house_position_closes_evidence check (pg_catalog.num_nonnulls(price_check_id, candle_id) = 1);

-- The terms of a position never change; a closed one stays closed; it only shrinks. The
-- margin call is noted once.
create or replace function private.guard_house_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Positions are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.user_id, new.symbol, new.side, new.leverage, new.initial_margin, new.entry_price,
      new.spread_percent, new.stop_out_percent, new.stop_out_price, new.shown_price,
      new.max_deviation_percent, new.open_check_id, new.open_candle_id, new.order_id,
      new.request_id, new.opened_at)
    is distinct from
     (old.user_id, old.symbol, old.side, old.leverage, old.initial_margin, old.entry_price,
      old.spread_percent, old.stop_out_percent, old.stop_out_price, old.shown_price,
      old.max_deviation_percent, old.open_check_id, old.open_candle_id, old.order_id,
      old.request_id, old.opened_at)
  then
    raise exception 'The terms of a position never change' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' then
    raise exception 'A closed position stays closed' using errcode = 'restrict_violation';
  end if;
  if new.margin > old.margin or new.size > old.size then
    raise exception 'A position only shrinks' using errcode = 'restrict_violation';
  end if;
  if old.margin_called_at is not null and new.margin_called_at is distinct from old.margin_called_at then
    raise exception 'A margin call is noted once' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

-- One person's load: open positions and pending orders, in number and in margin.
create function private.house_user_load(p_user uuid, out items integer, out margin numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select
    ((select pg_catalog.count(*) from public.house_positions q where q.user_id = p_user and q.status = 'open')
     + (select pg_catalog.count(*) from public.house_orders o where o.user_id = p_user and o.status = 'pending'))::integer,
    coalesce((select pg_catalog.sum(q.margin) from public.house_positions q where q.user_id = p_user and q.status = 'open'), 0)
     + coalesce((select pg_catalog.sum(o.margin) from public.house_orders o where o.user_id = p_user and o.status = 'pending'), 0);
$$;

-- Notes a verdict of the engine: the latest state, and the outage log; alerts the owner once an
-- outage has lasted house.outage_alert_minutes. Returns 'ok' or the problem.
create function private.house_note_verdict(p_verdict public.house_price_checks)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  verdict public.house_price_checks := p_verdict;
  p_symbol text := p_verdict.symbol;
  outage public.house_outages;
  alert_after numeric;
begin
  if private.setting_value('house.outage_alert_minutes') is not null then
    alert_after := private.setting_numeric('house.outage_alert_minutes');
  end if;

  insert into public.house_markets as m (
    symbol, agreed_price, agreed_at, primary_price, primary_at, second_source, second_price,
    second_at, problem, checked_at
  ) values (
    p_symbol, verdict.agreed_price, case when verdict.problem is null then verdict.checked_at end,
    verdict.primary_price, verdict.primary_at, verdict.second_source, verdict.second_price,
    verdict.second_at, verdict.problem, verdict.checked_at
  )
  on conflict (symbol) do update set
    agreed_price = coalesce(excluded.agreed_price, m.agreed_price),
    agreed_at = coalesce(excluded.agreed_at, m.agreed_at),
    primary_price = excluded.primary_price,
    primary_at = excluded.primary_at,
    second_source = excluded.second_source,
    second_price = excluded.second_price,
    second_at = excluded.second_at,
    problem = excluded.problem,
    checked_at = excluded.checked_at;

  select * into outage from public.house_outages o
  where o.symbol = p_symbol and o.ended_at is null
  for update;

  if verdict.problem is null then
    if found then
      update public.house_outages o set ended_at = verdict.checked_at where o.id = outage.id;
    end if;
    return 'ok';
  end if;

  if not found then
    insert into public.house_outages (symbol, problem, started_at)
    values (p_symbol, verdict.problem, verdict.checked_at)
    returning * into outage;
  end if;

  if outage.alerted_at is null and alert_after is not null
    and verdict.checked_at - outage.started_at >= pg_catalog.make_interval(mins => alert_after::integer)
  then
    update public.house_outages o set alerted_at = verdict.checked_at where o.id = outage.id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    select a, 'admin.house_outage',
      pg_catalog.jsonb_build_object('instrument', p_symbol, 'problem', outage.problem,
        'started_at', outage.started_at),
      'admin.house_outage:' || outage.id || ':' || a
    from private.house_admins() a
    on conflict (dedupe_key) do nothing;
  end if;
  return verdict.problem;
end;
$$;

-- The 5b-2 entry point stays: it now notes the verdict through the same helper.
create or replace function public.house_record_prices(p_symbol text, p_prices jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  return private.house_note_verdict(private.house_check_prices(p_symbol, p_prices, 'engine'));
end;
$$;

-- Closing, now also by the engine ----------------------------------------------------------

drop function private.house_close_part(public.house_positions, numeric, numeric, text, uuid, bigint);

-- Closes a percent of an open position at a price received (spread included), with its
-- evidence: the price check, or the minute's candles. The position row must already be
-- locked by the caller. Returns the close's id.
--   margin back to available; a profit from house_reserve to available; a loss from
--   in_positions to house_reserve, at most the margin.
create function private.house_close_part(
  p_position public.house_positions,
  p_percent numeric,
  p_price numeric,
  p_reason text,
  p_request_id uuid,
  p_check_id bigint,
  p_candle_id bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  part_margin numeric(20, 6);
  part_size numeric(36, 12);
  part_pnl numeric(20, 6);
  close_id bigint;
  entries jsonb;
  posted bigint;
  whole boolean := p_percent >= 100;
begin
  if whole then
    part_margin := p_position.margin;
    part_size := p_position.size;
  else
    part_margin := pg_catalog.trunc(p_position.margin * p_percent / 100, 6);
    part_size := pg_catalog.trunc(p_position.size * p_percent / 100, 12);
    -- What stays open must still be a position.
    if part_margin <= 0 or part_size <= 0 or p_position.margin - part_margin <= 0
      or p_position.size - part_size <= 0
    then
      raise exception 'This part is too small to close' using errcode = 'invalid_parameter_value',
        hint = 'part_too_small';
    end if;
  end if;
  part_pnl := private.house_pnl(p_position.side, p_position.entry_price, p_price, part_size, part_margin);

  insert into public.house_position_closes (position_id, margin, size, price, pnl, reason, price_check_id,
    candle_id, request_id)
  values (p_position.id, part_margin, part_size, p_price, part_pnl, p_reason, p_check_id, p_candle_id,
    p_request_id)
  returning id into close_id;

  update public.house_positions q
  set margin = q.margin - part_margin,
      size = q.size - part_size,
      status = case when whole then 'closed' else 'open' end,
      closed_at = case when whole then pg_catalog.now() end,
      close_reason = case when whole then p_reason end
  where q.id = p_position.id;

  entries := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account', private.ledger_account('in_positions', p_position.user_id), 'amount', part_margin::text));
  if part_margin + part_pnl <> 0 then
    entries := entries || pg_catalog.jsonb_build_object(
      'account', private.ledger_account('available', p_position.user_id), 'amount', (-(part_margin + part_pnl))::text);
  end if;
  if part_pnl <> 0 then
    entries := entries || pg_catalog.jsonb_build_object(
      'account', private.ledger_account('house_reserve'), 'amount', part_pnl::text);
  end if;
  posted := private.post_transaction('position_close', 'house-close:' || close_id::text, entries,
    null, 'house_position', p_position.id::text);
  update public.house_position_closes c set transaction_id = posted where c.id = close_id;

  if p_reason in ('stop_loss', 'take_profit', 'stop_out') then
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (
      p_position.user_id, 'house.position_closed',
      pg_catalog.jsonb_build_object('position_id', p_position.id, 'instrument', p_position.symbol,
        'reason', p_reason, 'pnl', part_pnl::text),
      'house-position-closed:' || p_position.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;
  return close_id;
end;
$$;

-- The engine ---------------------------------------------------------------------------------

-- Checks one open position against one price range: a minute both sources reached, or the
-- latest agreed price as a range of one price. The prices are market prices; the closing
-- side's price is worked out here. Returns true when it closed the position.
create function private.house_check_position(
  p_position public.house_positions,
  p_open numeric,
  p_high numeric,
  p_low numeric,
  p_check_id bigint,
  p_candle_id bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  buying boolean := p_position.side = 'buy';
  -- A buy closes by selling, a sell by buying.
  open_price numeric := private.house_side_price(p_open, p_position.spread_percent, not buying);
  high_price numeric := private.house_side_price(p_high, p_position.spread_percent, not buying);
  low_price numeric := private.house_side_price(p_low, p_position.spread_percent, not buying);
  stop numeric;
  reason text;
begin
  if buying then
    stop := greatest(p_position.stop_loss, p_position.stop_out_price);
    if low_price <= stop then
      reason := case when p_position.stop_loss is not null and p_position.stop_loss >= p_position.stop_out_price
        then 'stop_loss' else 'stop_out' end;
      perform private.house_close_part(p_position, 100, least(stop, open_price), reason, null, p_check_id, p_candle_id);
      return true;
    end if;
    if p_position.take_profit is not null and high_price >= p_position.take_profit then
      perform private.house_close_part(p_position, 100, p_position.take_profit, 'take_profit', null, p_check_id, p_candle_id);
      return true;
    end if;
  else
    stop := least(p_position.stop_loss, p_position.stop_out_price);
    if high_price >= stop then
      reason := case when p_position.stop_loss is not null and p_position.stop_loss <= p_position.stop_out_price
        then 'stop_loss' else 'stop_out' end;
      perform private.house_close_part(p_position, 100, greatest(stop, open_price), reason, null, p_check_id, p_candle_id);
      return true;
    end if;
    if p_position.take_profit is not null and low_price <= p_position.take_profit then
      perform private.house_close_part(p_position, 100, p_position.take_profit, 'take_profit', null, p_check_id, p_candle_id);
      return true;
    end if;
  end if;
  return false;
end;
$$;

-- Warns the owner of an open position once, when its loss at the worst market price of the
-- range reaches house.margin_call_percent of its margin.
create function private.house_margin_call(p_position public.house_positions, p_worst numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  level numeric := private.setting_numeric('house.margin_call_percent');
  loss numeric;
begin
  if p_position.margin_called_at is not null or p_position.status <> 'open' then
    return;
  end if;
  loss := private.house_pnl(p_position.side, p_position.entry_price,
    private.house_side_price(p_worst, p_position.spread_percent, p_position.side = 'sell'),
    p_position.size, p_position.margin);
  if loss > -(p_position.margin * level / 100) then
    return;
  end if;
  update public.house_positions q set margin_called_at = pg_catalog.now() where q.id = p_position.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (
    p_position.user_id, 'house.margin_call',
    pg_catalog.jsonb_build_object('position_id', p_position.id, 'instrument', p_position.symbol,
      'percent', level::text, 'stop_out_price', p_position.stop_out_price::text),
    'house-margin-call:' || p_position.id::text
  )
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Ends a pending order without a position: its margin goes back to available. The order row
-- must already be locked by the caller.
create function private.house_end_order(p_order public.house_orders, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('cancelled', 'expired') then
    raise exception 'An order ends as cancelled or expired' using errcode = 'invalid_parameter_value';
  end if;
  update public.house_orders o set status = p_status, ended_at = pg_catalog.now() where o.id = p_order.id;
  perform private.post_transaction(
    'order_release',
    'house-order-end:' || p_order.id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('in_positions', p_order.user_id), 'amount', p_order.margin::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_order.user_id), 'amount', (-p_order.margin)::text)
    ),
    null, 'house_order', p_order.id::text);
  if p_status = 'expired' then
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (
      p_order.user_id, 'house.order_expired',
      pg_catalog.jsonb_build_object('order_id', p_order.id, 'instrument', p_order.symbol,
        'amount', p_order.margin::text),
      'house-order-expired:' || p_order.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;
end;
$$;

-- Opens the order's position at the price it filled at (the side's own price), with its
-- evidence. Its margin is already in in_positions, so no money moves. Candles count for the
-- position from p_levels_at. The order row must already be locked. Returns the position's id.
create function private.house_fill_order(
  p_order public.house_orders,
  p_entry numeric,
  p_levels_at timestamptz,
  p_check_id bigint,
  p_candle_id bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry numeric(30, 10) := pg_catalog.round(p_entry, 10);
  new_size numeric(36, 12) := pg_catalog.trunc(p_order.margin * p_order.leverage / pg_catalog.round(p_entry, 10), 12);
  stop_out_at numeric(30, 10);
  new_id bigint;
begin
  if new_size <= 0 then
    -- Too small to be a position at this price: the margin goes back instead.
    perform private.house_end_order(p_order, 'cancelled');
    return null;
  end if;
  stop_out_at := case when p_order.side = 'buy'
    then greatest(entry - p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size, 0.0000000001)
    else entry + p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size end;

  update public.house_orders o set status = 'filled', ended_at = pg_catalog.now() where o.id = p_order.id;
  insert into public.house_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, levels_at, open_check_id, open_candle_id,
    order_id, request_id
  ) values (
    p_order.user_id, p_order.symbol, p_order.side, p_order.leverage, p_order.margin, p_order.margin,
    new_size, entry, p_order.spread_percent, p_order.stop_out_percent, stop_out_at,
    p_order.stop_loss, p_order.take_profit, p_levels_at, p_check_id, p_candle_id, p_order.id,
    gen_random_uuid()
  )
  returning id into new_id;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (
    p_order.user_id, 'house.order_filled',
    pg_catalog.jsonb_build_object('order_id', p_order.id, 'position_id', new_id,
      'instrument', p_order.symbol, 'price', entry::text),
    'house-order-filled:' || p_order.id::text
  )
  on conflict (dedupe_key) do nothing;
  return new_id;
end;
$$;

-- Checks one pending order against one price range. A buy compares the ask, a sell the bid.
-- Returns true when it filled the order.
create function private.house_check_order(
  p_order public.house_orders,
  p_open numeric,
  p_high numeric,
  p_low numeric,
  p_levels_at timestamptz,
  p_check_id bigint,
  p_candle_id bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  buying boolean := p_order.side = 'buy';
  open_price numeric := private.house_side_price(p_open, p_order.spread_percent, buying);
  high_price numeric := private.house_side_price(p_high, p_order.spread_percent, buying);
  low_price numeric := private.house_side_price(p_low, p_order.spread_percent, buying);
  -- A buy limit and a sell stop wait for the price to fall to them; the others, to rise.
  falling boolean := (p_order.side = 'buy') = (p_order.order_type = 'limit');
begin
  if falling and low_price <= p_order.level then
    -- Limit: the better of level and open. Stop: the worse. For a falling level both are the lower.
    perform private.house_fill_order(p_order, least(p_order.level, open_price), p_levels_at, p_check_id, p_candle_id);
    return true;
  end if;
  if not falling and high_price >= p_order.level then
    perform private.house_fill_order(p_order, greatest(p_order.level, open_price), p_levels_at, p_check_id, p_candle_id);
    return true;
  end if;
  return false;
end;
$$;

-- One source's candle from the engine: {"t": opening time in ms, "o", "h", "l", "c"}.
create function private.house_candle(p_item jsonb, p_what text, out t bigint, out o numeric, out h numeric, out l numeric, out c numeric)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if pg_catalog.jsonb_typeof(p_item -> 't') is distinct from 'number'
    or (p_item ->> 't') !~ '^[0-9]+$' or (p_item ->> 't')::bigint % 60000 <> 0
  then
    raise exception '% candle needs an opening time on a whole minute', p_what using errcode = 'invalid_parameter_value';
  end if;
  t := (p_item ->> 't')::bigint;
  o := private.parse_price(p_item ->> 'o', p_what || ' candle''s open');
  h := private.parse_price(p_item ->> 'h', p_what || ' candle''s high');
  l := private.parse_price(p_item ->> 'l', p_what || ' candle''s low');
  c := private.parse_price(p_item ->> 'c', p_what || ' candle''s close');
  if l > h or o > h or o < l or c > h or c < l then
    raise exception '% candle''s prices do not fit together', p_what using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Lets the orders whose time ran out go, with their margin back.
create function private.house_expire_orders(p_symbol text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  waiting public.house_orders;
begin
  for waiting in
    select * from public.house_orders o
    where o.symbol = p_symbol and o.status = 'pending' and o.expires_at <= pg_catalog.now()
    order by o.id
    for update
  loop
    perform private.house_end_order(waiting, 'expired');
  end loop;
end;
$$;

-- When the kill switch is on (the house's own or the global one), pending orders are
-- cancelled, their margin goes back, and their owners are told (rules 4.7).
create function private.house_cancel_orders_paused(p_symbol text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  waiting public.house_orders;
begin
  for waiting in
    select * from public.house_orders o
    where o.symbol = p_symbol and o.status = 'pending'
    order by o.id
    for update
  loop
    perform private.house_end_order(waiting, 'cancelled');
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (
      waiting.user_id, 'house.order_cancelled',
      pg_catalog.jsonb_build_object('order_id', waiting.id, 'instrument', waiting.symbol,
        'amount', waiting.margin::text),
      'house-order-cancelled:' || waiting.id::text
    )
    on conflict (dedupe_key) do nothing;
  end loop;
end;
$$;

-- The engine's run for one instrument, every minute: both sources' latest prices (as for
-- house_record_prices) and their closed one-minute candles, as
--   {"binance": [{"t": ms, "o": "...", "h": "...", "l": "...", "c": "..."}, ...], "okx": [...]}.
-- Called by the house-market Edge Function as service_role. Returns 'ok' or the problem with
-- the prices. Minutes already checked are skipped, so a repeat is harmless.
create function public.house_apply_market(p_symbol text, p_prices jsonb, p_candles jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  verdict public.house_price_checks;
  answer text;
  market public.house_markets;
  second_name text;
  closed_reason text;
  fills_open boolean;
  pair record;
  ours record;
  theirs record;
  opened timestamptz;
  bar public.house_candles;
  check_id bigint;
  held public.house_positions;
  waiting public.house_orders;
begin
  if pg_catalog.jsonb_typeof(coalesce(p_candles, '{}'::jsonb)) <> 'object' then
    raise exception 'Candles must be an object by source' using errcode = 'invalid_parameter_value';
  end if;
  verdict := private.house_check_prices(p_symbol, p_prices, 'engine');
  answer := private.house_note_verdict(verdict);
  select * into market from public.house_markets m where m.symbol = p_symbol for update;
  select c.second_source into second_name from public.house_config c where c.id;
  closed_reason := private.house_closed_reason(p_symbol);
  -- Orders fill only while new positions are taken.
  fills_open := closed_reason is null;
  if closed_reason = 'paused' then
    perform private.house_cancel_orders_paused(p_symbol);
  end if;

  if verdict.problem is not null then
    -- Nothing fills on prices the sources do not agree on. The minutes of the outage are
    -- passed over; when an agreed price returns, levels it is past fill at that price (3.4).
    update public.house_markets m
    set candle_through = greatest(m.candle_through,
      pg_catalog.date_trunc('minute', pg_catalog.now()) - interval '1 minute')
    where m.symbol = p_symbol;
    perform private.house_expire_orders(p_symbol);
    return answer;
  end if;

  -- The minutes both sources have, oldest first. A minute only one has is not used (D1).
  for pair in
    select b.item as ours, s.item as theirs
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(p_candles -> 'binance') = 'array' then p_candles -> 'binance' else '[]' end) b(item)
    join pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(p_candles -> second_name) = 'array' then p_candles -> second_name else '[]' end) s(item)
      on (s.item -> 't') = (b.item -> 't')
    order by (b.item ->> 't')::numeric
  loop
    select * into ours from private.house_candle(pair.ours, 'Binance''s');
    select * into theirs from private.house_candle(pair.theirs, 'The second source''s');
    opened := pg_catalog.to_timestamp(ours.t / 1000.0);
    continue when market.candle_through is not null and opened <= market.candle_through;
    -- A minute still running is not checked as a candle; the latest price covers it.
    continue when opened + interval '1 minute' > pg_catalog.now();

    insert into public.house_candles (
      symbol, opened_at, binance_open, binance_high, binance_low, binance_close, second_source,
      second_open, second_high, second_low, second_close, joint_open, joint_high, joint_low
    ) values (
      p_symbol, opened, ours.o, ours.h, ours.l, ours.c, second_name, theirs.o, theirs.h, theirs.l, theirs.c,
      pg_catalog.round((ours.o + theirs.o) / 2, 10), least(ours.h, theirs.h), greatest(ours.l, theirs.l)
    )
    returning * into bar;

    -- Pending orders placed before this minute opened, and not expired by then. A position
    -- they open counts candles from the next one.
    if fills_open then
      for waiting in
        select * from public.house_orders o
        where o.symbol = p_symbol and o.status = 'pending' and o.placed_at <= opened
          and (o.expires_at is null or opened < o.expires_at)
        order by o.id
        for update
      loop
        perform private.house_check_order(waiting, bar.joint_open, bar.joint_high, bar.joint_low,
          opened + interval '1 minute', null, bar.id);
      end loop;
    end if;
    for held in
      select * from public.house_positions q
      where q.symbol = p_symbol and q.status = 'open' and q.levels_at <= opened
      order by q.id
      for update
    loop
      if not private.house_check_position(held, bar.joint_open, bar.joint_high, bar.joint_low, null, bar.id) then
        -- The warning looks at the worst price both sources reached, as levels do (D1).
        perform private.house_margin_call(held, case when held.side = 'buy' then bar.joint_low else bar.joint_high end);
      end if;
    end loop;
    market.candle_through := opened;
  end loop;
  update public.house_markets m set candle_through = market.candle_through where m.symbol = p_symbol;

  perform private.house_expire_orders(p_symbol);

  -- The latest agreed price, as a range of one price: orders first, then positions. It is
  -- kept as evidence when something could fill on it.
  if exists (select 1 from public.house_positions q where q.symbol = p_symbol and q.status = 'open')
    or (fills_open and exists (select 1 from public.house_orders o where o.symbol = p_symbol and o.status = 'pending'))
  then
    check_id := private.house_save_check(verdict);
    if fills_open then
      for waiting in
        select * from public.house_orders o
        where o.symbol = p_symbol and o.status = 'pending'
        order by o.id
        for update
      loop
        perform private.house_check_order(waiting, verdict.agreed_price, verdict.agreed_price,
          verdict.agreed_price, pg_catalog.now(), check_id, null);
      end loop;
    end if;
    for held in
      select * from public.house_positions q
      where q.symbol = p_symbol and q.status = 'open'
      order by q.id
      for update
    loop
      if not private.house_check_position(held, verdict.agreed_price, verdict.agreed_price,
        verdict.agreed_price, check_id, null)
      then
        perform private.house_margin_call(held, verdict.agreed_price);
      end if;
    end loop;
  end if;
  return answer;
end;
$$;

-- Placing and cancelling ---------------------------------------------------------------------

-- Places a limit or stop order. The agreed price the house-trading Edge Function's two
-- prices give decides which kinds of level are allowed: a buy limit below the ask and a buy
-- stop above it, a sell limit above the bid and a sell stop below it. Called as service_role
-- for the signed-in person the function checked. The same request id places one order.
create function public.house_place_order(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_order_type text,
  p_level text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_prices jsonb,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.house_orders;
  instrument public.house_instruments;
  closed_reason text;
  new_margin numeric;
  available numeric;
  held_margin numeric;
  held_count integer;
  agreed record;
  side_price numeric;
  new_level numeric(30, 10);
  new_stop_loss numeric;
  new_take_profit numeric;
  days numeric;
  new_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into existing from public.house_orders o where o.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;

  closed_reason := private.house_closed_reason(p_symbol);
  if closed_reason in ('feature_closed', 'paused', 'maintenance') then
    raise exception 'Personal trading is not taking new positions now' using errcode = 'PT503',
      hint = closed_reason;
  elsif closed_reason is not null then
    raise exception 'Only positions that lower the house''s exposure are taken now' using errcode = 'PT409',
      hint = closed_reason;
  end if;
  if exists (select private.house_ineligible(p_user)) then
    raise exception 'This account cannot open positions yet' using errcode = 'PT409', hint = 'not_eligible',
      detail = (select pg_catalog.string_agg(x, ',') from private.house_ineligible(p_user) x);
  end if;

  select * into instrument from public.house_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for trading' using errcode = 'PT409', hint = 'instrument_closed';
  end if;
  if p_side is null or p_side not in ('buy', 'sell') then
    raise exception 'The side is buy or sell' using errcode = 'invalid_parameter_value';
  end if;
  if p_order_type is null or p_order_type not in ('limit', 'stop') then
    raise exception 'The order is a limit or a stop' using errcode = 'invalid_parameter_value';
  end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > instrument.max_leverage then
    raise exception 'The leverage is from 1 to %', instrument.max_leverage using errcode = 'invalid_parameter_value',
      hint = 'bad_leverage';
  end if;
  new_margin := private.parse_positive(p_margin, 'The margin', 6);
  if new_margin < instrument.min_margin then
    raise exception 'The margin is at least %', instrument.min_margin using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  if new_margin > instrument.max_margin then
    raise exception 'The margin is at most %', instrument.max_margin using errcode = 'invalid_parameter_value',
      hint = 'above_max';
  end if;
  new_level := private.parse_price(p_level, 'The order price');

  perform 1 from public.profiles p where p.id = p_user for update;
  select l.items, l.margin into held_count, held_margin from private.house_user_load(p_user) l;
  if held_count >= private.setting_numeric('house.max_open_items') then
    raise exception 'Too many open positions and orders' using errcode = 'PT409', hint = 'too_many';
  end if;
  if held_margin + new_margin > private.setting_numeric('house.max_user_margin') then
    raise exception 'This would hold more margin than one account may' using errcode = 'PT409',
      hint = 'above_user_max';
  end if;
  select a.balance into available from public.ledger_accounts a
  where a.id = private.ledger_account('available', p_user);
  if coalesce(available, 0) < new_margin then
    raise exception 'Not enough available balance' using errcode = 'PT409', hint = 'not_enough';
  end if;

  select * into agreed from private.house_agreed_price(p_symbol, p_prices, 'open');
  side_price := private.house_side_price(agreed.price, instrument.spread_percent, p_side = 'buy');
  if (p_side = 'buy' and p_order_type = 'limit' and new_level >= side_price)
    or (p_side = 'buy' and p_order_type = 'stop' and new_level <= side_price)
    or (p_side = 'sell' and p_order_type = 'limit' and new_level <= side_price)
    or (p_side = 'sell' and p_order_type = 'stop' and new_level >= side_price)
  then
    raise exception 'This order price would fill now: use a market order, or the other kind'
      using errcode = 'invalid_parameter_value', hint = 'bad_level';
  end if;

  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (p_side = 'buy' and (new_stop_loss >= new_level or new_take_profit <= new_level))
    or (p_side = 'sell' and (new_stop_loss <= new_level or new_take_profit >= new_level))
  then
    raise exception 'The stop-loss and take-profit must be on their side of the order price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;

  -- Unlimited: the order waits until cancelled.
  days := case when private.setting_is_unlimited('house.pending_order_days') then null
    else private.setting_numeric('house.pending_order_days') end;
  insert into public.house_orders (
    user_id, symbol, side, order_type, level, leverage, margin, spread_percent, stop_out_percent,
    stop_loss, take_profit, place_check_id, request_id, expires_at
  ) values (
    p_user, p_symbol, p_side, p_order_type, new_level, p_leverage, new_margin, instrument.spread_percent,
    private.setting_numeric('house.stop_out_percent'), new_stop_loss, new_take_profit, agreed.check_id,
    p_request_id,
    case when days is null then null else pg_catalog.now() + pg_catalog.make_interval(days => days::integer) end
  )
  returning id into new_id;

  perform private.post_transaction(
    'order_place',
    'house-order:' || new_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', new_margin::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('in_positions', p_user), 'amount', (-new_margin)::text)
    ),
    null, 'house_order', new_id::text);
  return new_id;
end;
$$;

-- Cancels one of the caller's pending orders; its margin goes back to available. Works
-- whatever the switches say.
create function public.cancel_my_house_order(p_order bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  waiting public.house_orders;
begin
  select * into waiting from public.house_orders o where o.id = p_order and o.user_id = me for update;
  if not found or waiting.status <> 'pending' then
    raise exception 'No pending order with this id' using errcode = 'PT409', hint = 'order_closed';
  end if;
  perform private.house_end_order(waiting, 'cancelled');
end;
$$;

-- The engine also watches instruments with pending orders.
create or replace function public.house_market_symbols()
returns table (symbol text, second_source text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.symbol, (select c.second_source from public.house_config c where c.id)
  from public.house_instruments i
  where i.enabled
     or exists (select 1 from public.house_positions q where q.symbol = i.symbol and q.status = 'open')
     or exists (select 1 from public.house_orders o where o.symbol = i.symbol and o.status = 'pending')
  order by i.symbol;
$$;

-- What is wrong with personal positions and orders; empty when all is well (rules 8.3).
create or replace function private.house_problems()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('in_positions of %s does not match the margin of the open positions and pending orders', a.owner_id)
  from public.ledger_accounts a
  where a.code = 'in_positions'
    and a.balance <> (select l.margin from private.house_user_load(a.owner_id) l)
  union all
  select pg_catalog.format('Position %s does not match its closes', q.id)
  from public.house_positions q
  where q.margin + coalesce((select pg_catalog.sum(c.margin) from public.house_position_closes c where c.position_id = q.id), 0)
        <> q.initial_margin
  union all
  select pg_catalog.format('Close %s has no ledger transaction', c.id)
  from public.house_position_closes c where c.transaction_id is null
  union all
  select pg_catalog.format('Close %s lost more than its margin', c.id)
  from public.house_position_closes c where c.pnl < -c.margin
  union all
  select pg_catalog.format('Filled order %s has no position', o.id)
  from public.house_orders o
  where o.status = 'filled' and not exists (select 1 from public.house_positions q where q.order_id = o.id)
  union all
  select pg_catalog.format('Available of %s is below zero', a.owner_id)
  from public.ledger_accounts a where a.code = 'available' and a.balance < 0;
$$;

-- Opening and closing by hand, learning orders -----------------------------------------------

-- Opening a position now counts pending orders with open positions (house.max_open_items,
-- house.max_user_margin). Otherwise as in 5b-3.
create or replace function public.house_open_position(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_shown_price text,
  p_max_deviation text,
  p_prices jsonb,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.house_positions;
  instrument public.house_instruments;
  closed_reason text;
  new_margin numeric;
  available numeric;
  held_margin numeric;
  held_count integer;
  shown numeric;
  deviation_limit numeric;
  agreed record;
  entry numeric(30, 10);
  new_size numeric(36, 12);
  stop_out numeric;
  stop_out_at numeric(30, 10);
  new_stop_loss numeric;
  new_take_profit numeric;
  new_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into existing from public.house_positions q where q.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;

  closed_reason := private.house_closed_reason(p_symbol);
  if closed_reason in ('feature_closed', 'paused', 'maintenance') then
    raise exception 'Personal trading is not taking new positions now' using errcode = 'PT503',
      hint = closed_reason;
  elsif closed_reason is not null then
    raise exception 'Only positions that lower the house''s exposure are taken now' using errcode = 'PT409',
      hint = closed_reason;
  end if;
  if exists (select private.house_ineligible(p_user)) then
    raise exception 'This account cannot open positions yet' using errcode = 'PT409', hint = 'not_eligible',
      detail = (select pg_catalog.string_agg(x, ',') from private.house_ineligible(p_user) x);
  end if;

  select * into instrument from public.house_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for trading' using errcode = 'PT409', hint = 'instrument_closed';
  end if;
  if p_side is null or p_side not in ('buy', 'sell') then
    raise exception 'The side is buy or sell' using errcode = 'invalid_parameter_value';
  end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > instrument.max_leverage then
    raise exception 'The leverage is from 1 to %', instrument.max_leverage using errcode = 'invalid_parameter_value',
      hint = 'bad_leverage';
  end if;
  new_margin := private.parse_positive(p_margin, 'The margin', 6);
  if new_margin < instrument.min_margin then
    raise exception 'The margin is at least %', instrument.min_margin using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  if new_margin > instrument.max_margin then
    raise exception 'The margin is at most %', instrument.max_margin using errcode = 'invalid_parameter_value',
      hint = 'above_max';
  end if;
  shown := case when nullif(p_shown_price, '') is null then null else private.parse_price(p_shown_price, 'The shown price') end;
  if nullif(p_max_deviation, '') is not null then
    deviation_limit := private.parse_positive(p_max_deviation, 'The deviation', 6);
    if deviation_limit > 100 then
      raise exception 'The deviation is at most 100%%' using errcode = 'invalid_parameter_value';
    end if;
  elsif not private.setting_is_unlimited('house.max_deviation_percent') then
    deviation_limit := private.setting_numeric('house.max_deviation_percent');
  end if;
  if deviation_limit is not null and shown is null then
    raise exception 'The shown price is needed to check the deviation' using errcode = 'invalid_parameter_value';
  end if;

  -- One person's openings wait for each other, so the limits hold.
  perform 1 from public.profiles p where p.id = p_user for update;
  -- Pending orders count with open positions, in number and in margin.
  select l.items, l.margin into held_count, held_margin from private.house_user_load(p_user) l;
  if held_count >= private.setting_numeric('house.max_open_items') then
    raise exception 'Too many open positions' using errcode = 'PT409', hint = 'too_many';
  end if;
  if held_margin + new_margin > private.setting_numeric('house.max_user_margin') then
    raise exception 'This would hold more margin than one account may' using errcode = 'PT409',
      hint = 'above_user_max';
  end if;
  select a.balance into available from public.ledger_accounts a
  where a.id = private.ledger_account('available', p_user);
  if coalesce(available, 0) < new_margin then
    raise exception 'Not enough available balance' using errcode = 'PT409', hint = 'not_enough';
  end if;

  -- The price, last: no last look at anything after it.
  select * into agreed from private.house_agreed_price(p_symbol, p_prices, 'open');
  entry := private.house_side_price(agreed.price, instrument.spread_percent, p_side = 'buy');
  if deviation_limit is not null
    and pg_catalog.abs(entry - shown) * 100 / shown > deviation_limit
  then
    raise exception 'The price moved more than you accept' using errcode = 'PT409', hint = 'price_moved';
  end if;
  new_size := pg_catalog.trunc(new_margin * p_leverage / entry, 12);
  if new_size <= 0 then
    raise exception 'This margin is too small for this price' using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  stop_out := private.setting_numeric('house.stop_out_percent');
  -- Where what is left of the margin falls to house.stop_out_percent.
  stop_out_at := case when p_side = 'buy'
    then greatest(entry - new_margin * (1 - stop_out / 100) / new_size, 0.0000000001)
    else entry + new_margin * (1 - stop_out / 100) / new_size end;

  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (p_side = 'buy' and (new_stop_loss >= agreed.price or new_take_profit <= agreed.price))
    or (p_side = 'sell' and (new_stop_loss <= agreed.price or new_take_profit >= agreed.price))
  then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;

  insert into public.house_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, shown_price, max_deviation_percent,
    open_check_id, request_id
  ) values (
    p_user, p_symbol, p_side, p_leverage, new_margin, new_margin, new_size, entry, instrument.spread_percent,
    stop_out, stop_out_at, new_stop_loss, new_take_profit, shown, deviation_limit, agreed.check_id,
    p_request_id
  )
  returning id into new_id;

  perform private.post_transaction(
    'position_open',
    'house-open:' || new_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', new_margin::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('in_positions', p_user), 'amount', (-new_margin)::text)
    ),
    null, 'house_position', new_id::text);
  return new_id;
end;
$$;

-- Closing by hand, as in 5b-3, through the new close helper.
create or replace function public.house_close_position(
  p_user uuid,
  p_position bigint,
  p_percent text,
  p_prices jsonb,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  percent numeric;
  held public.house_positions;
  agreed record;
  done_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select c.id into done_id from public.house_position_closes c
  join public.house_positions q on q.id = c.position_id
  where c.request_id = p_request_id and q.user_id = p_user;
  if found then
    return done_id;
  end if;

  percent := private.parse_positive(p_percent, 'The percent', 2);
  if percent > 100 then
    raise exception 'The percent is at most 100' using errcode = 'invalid_parameter_value';
  end if;
  select * into held from public.house_positions q
  where q.id = p_position and q.user_id = p_user
  for update;
  if not found or held.status <> 'open' then
    raise exception 'No open position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  select * into agreed from private.house_agreed_price(held.symbol, p_prices, 'close');
  return private.house_close_part(held, percent,
    private.house_side_price(agreed.price, held.spread_percent, held.side = 'sell'), 'manual',
    p_request_id, agreed.check_id, null);
end;
$$;

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.guard_house_order() from public, anon, authenticated, service_role;
revoke all on function private.guard_house_position() from public, anon, authenticated, service_role;
revoke all on function private.house_user_load(uuid) from public, anon, authenticated, service_role;
revoke all on function private.house_note_verdict(public.house_price_checks) from public, anon, authenticated, service_role;
revoke all on function private.house_close_part(public.house_positions, numeric, numeric, text, uuid, bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function private.house_check_position(public.house_positions, numeric, numeric, numeric, bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function private.house_margin_call(public.house_positions, numeric) from public, anon, authenticated, service_role;
revoke all on function private.house_end_order(public.house_orders, text) from public, anon, authenticated, service_role;
revoke all on function private.house_fill_order(public.house_orders, numeric, timestamptz, bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function private.house_check_order(public.house_orders, numeric, numeric, numeric, timestamptz, bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function private.house_candle(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.house_expire_orders(text) from public, anon, authenticated, service_role;
revoke all on function private.house_cancel_orders_paused(text) from public, anon, authenticated, service_role;
revoke all on function private.house_problems() from public, anon, authenticated, service_role;
revoke all on function public.house_record_prices(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.house_close_position(uuid, bigint, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.house_apply_market(text, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.house_place_order(uuid, text, text, text, text, text, integer, text, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_my_house_order(bigint) from public, anon, authenticated, service_role;
revoke all on function public.house_market_symbols() from public, anon, authenticated, service_role;
grant execute on function public.cancel_my_house_order(bigint) to authenticated;
-- The Edge Functions only: they bring the prices, which a person must never choose.
grant execute on function public.house_record_prices(text, jsonb) to service_role;
grant execute on function public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid) to service_role;
grant execute on function public.house_close_position(uuid, bigint, text, jsonb, uuid) to service_role;
grant execute on function public.house_apply_market(text, jsonb, jsonb) to service_role;
grant execute on function public.house_place_order(uuid, text, text, text, text, text, integer, text, text, jsonb, uuid) to service_role;
grant execute on function public.house_market_symbols() to service_role;
