-- Redesign step 9b-2: pending demo orders, performance figures and a note per position.
-- Virtual money only, in the demo tables: nothing here reads or writes a real ledger account.
-- Decisions approved by the owner (2026-12-11):
-- 1. A pending order (limit or stop) holds its margin from the moment it is placed: the
--    margin moves from free to in trades, and comes back whole when the order is cancelled
--    or expires. So an order always fills when its price comes.
-- 2. Pending orders count with open positions toward demo.max_open_positions.
-- 3. How long an order waits is set by the admin (demo.pending_order_days, or unlimited),
--    empty until set; pending orders stay closed until then.
-- 4. The figures (win rate, largest drawdown, balance curve) cover the current period only
--    (since the last reset) and personal trading only, not the manager's trades.
-- 5. Each position may carry a private note of up to 500 characters, editable at any time.
--
-- How an order fills, on the same one-minute candles as stops and targets (step 9b-1):
-- a buy compares the ask (price plus half the spread), a sell the bid (price less half).
-- A limit fills at its level, or at the candle's opening price when that is better (the
-- price jumped past it); a stop fills at its level, or at the opening price when that is
-- worse. Only candles that opened after the order was placed, and before it expired, count.
-- The position it opens counts candles from the next one.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('demo.pending_order_days', 'demo', 'integer', 'count', 1, null, true, false,
    'How many days a pending demo order waits before it expires; unlimited keeps it until cancelled.');

insert into public.feature_requirements (feature, setting_key) values
  ('demo_orders', 'demo.pending_order_days');

-- Orders --------------------------------------------------------------------------------

create table public.demo_orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.demo_accounts (user_id),
  symbol text not null references public.demo_instruments (symbol),
  side text not null check (side in ('buy', 'sell')),
  order_type text not null check (order_type in ('limit', 'stop')),
  -- The price that fills it, on the side's own price (ask for a buy, bid for a sell).
  level numeric(30, 10) not null check (level > 0),
  leverage integer not null check (leverage >= 1),
  margin numeric(20, 6) not null check (margin > 0),
  -- The instrument's terms when the order was placed; the position keeps them.
  spread_percent numeric(7, 4) not null,
  stop_out_percent numeric(5, 2) not null,
  stop_loss numeric(30, 10) check (stop_loss > 0),
  take_profit numeric(30, 10) check (take_profit > 0),
  status text not null default 'pending' check (status in ('pending', 'filled', 'cancelled', 'expired')),
  request_id uuid not null unique,
  placed_at timestamptz not null default pg_catalog.now(),
  -- Null when the admin set no limit: it waits until cancelled.
  expires_at timestamptz,
  ended_at timestamptz,
  check ((status = 'pending') = (ended_at is null)),
  check (expires_at is null or expires_at > placed_at)
);
alter table public.demo_orders enable row level security;
create index demo_orders_user on public.demo_orders (user_id, placed_at desc);
create index demo_orders_pending on public.demo_orders (symbol) where status = 'pending';

-- An order's terms never change; once it is no longer pending, nothing changes.
create function private.guard_demo_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    raise exception 'A demo order that ended stays as it ended' using errcode = 'restrict_violation';
  end if;
  if (to_jsonb(new) - 'status' - 'ended_at') is distinct from (to_jsonb(old) - 'status' - 'ended_at') then
    raise exception 'The terms of a demo order never change' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update on public.demo_orders
  for each row execute function private.guard_demo_order();

-- Positions learn where they came from, and a note -----------------------------------------

alter table public.demo_positions
  add column order_id bigint unique references public.demo_orders (id),
  add column note text check (char_length(note) between 1 and 500);

-- The terms of a position never change; a closed one stays closed, except for its note.
create or replace function private.guard_demo_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.user_id, new.symbol, new.side, new.leverage, new.initial_margin, new.entry_price,
      new.spread_percent, new.stop_out_percent, new.stop_out_price, new.request_id, new.opened_at,
      new.order_id)
    is distinct from
     (old.user_id, old.symbol, old.side, old.leverage, old.initial_margin, old.entry_price,
      old.spread_percent, old.stop_out_percent, old.stop_out_price, old.request_id, old.opened_at,
      old.order_id)
  then
    raise exception 'The terms of a demo position never change' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' and (to_jsonb(new) - 'note') is distinct from (to_jsonb(old) - 'note') then
    raise exception 'A closed demo position stays closed' using errcode = 'restrict_violation';
  end if;
  if new.margin > old.margin or new.size > old.size then
    raise exception 'A demo position only shrinks' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

-- The demo ledger learns orders -----------------------------------------------------------

alter table public.demo_transactions add column order_id bigint references public.demo_orders (id);
alter table public.demo_transactions drop constraint demo_transactions_kind_check;
alter table public.demo_transactions drop constraint demo_transactions_link_check;
alter table public.demo_transactions add constraint demo_transactions_kind_check
  check (kind in ('start', 'reset', 'join', 'refund', 'result', 'correction', 'open', 'close',
    'order', 'order_cancel'));
alter table public.demo_transactions add constraint demo_transactions_link_check
  check (
    (kind in ('start', 'reset') and participation_id is null and position_id is null and order_id is null)
    or (kind in ('join', 'refund', 'result', 'correction') and participation_id is not null
        and position_id is null and order_id is null)
    or (kind in ('open', 'close') and position_id is not null and participation_id is null and order_id is null)
    or (kind in ('order', 'order_cancel') and order_id is not null and participation_id is null
        and position_id is null)
  );

-- Posts an order movement; the same event twice is posted once.
create function private.demo_post_order(
  p_user uuid,
  p_kind text,
  p_available numeric,
  p_in_trades numeric,
  p_order bigint,
  p_dedupe text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted bigint;
begin
  insert into public.demo_transactions (
    user_id, kind, available_change, in_trades_change, house_change, order_id, dedupe_key
  ) values (
    p_user, p_kind, p_available, p_in_trades, -(p_available + p_in_trades), p_order, p_dedupe
  )
  on conflict (dedupe_key) do nothing
  returning id into posted;
  if posted is not null then
    update public.demo_accounts a
    set available = a.available + p_available, in_trades = a.in_trades + p_in_trades
    where a.user_id = p_user;
  end if;
  return posted;
end;
$$;

-- Open positions and pending orders together, for demo.max_open_positions.
create function private.demo_slots_used(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select ((select count(*) from public.demo_positions q where q.user_id = p_user and q.status = 'open')
        + (select count(*) from public.demo_orders o where o.user_id = p_user and o.status = 'pending'))::integer;
$$;

create or replace function private.demo_problems()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('Demo balances of %s do not match their history', a.user_id)
  from public.demo_accounts a
  left join lateral (
    select coalesce(sum(x.available_change), 0) as available, coalesce(sum(x.in_trades_change), 0) as in_trades
    from public.demo_transactions x where x.user_id = a.user_id
  ) s on true
  where s.available <> a.available or s.in_trades <> a.in_trades
  union all
  select pg_catalog.format('Demo in-trades of %s do not match the running participations, positions and orders', a.user_id)
  from public.demo_accounts a
  where a.in_trades <> coalesce((select sum(p.amount) from public.demo_participations p
                                 where p.user_id = a.user_id and p.status = 'active'), 0)
                     + coalesce((select sum(q.margin) from public.demo_positions q
                                 where q.user_id = a.user_id and q.status = 'open'), 0)
                     + coalesce((select sum(o.margin) from public.demo_orders o
                                 where o.user_id = a.user_id and o.status = 'pending'), 0)
  union all
  select pg_catalog.format('Demo position %s does not match its closes', q.id)
  from public.demo_positions q
  where q.margin + coalesce((select sum(c.margin) from public.demo_position_closes c where c.position_id = q.id), 0)
        <> q.initial_margin;
$$;

create or replace function public.demo_open_position(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_price text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts;
  instrument public.demo_instruments;
  mid numeric := private.parse_price(p_price, 'The price');
  new_margin numeric;
  entry numeric(30, 10);
  new_size numeric(36, 12);
  stop_out numeric := private.setting_numeric('demo.stop_out_percent');
  stop_out_at numeric(30, 10);
  new_stop_loss numeric;
  new_take_profit numeric;
  existing public.demo_positions;
  new_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_feature('demo_trading');
  account := private.demo_account(p_user);

  select * into existing from public.demo_positions q where q.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;

  select * into instrument from public.demo_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for demo trading' using errcode = 'PT409',
      hint = 'instrument_closed';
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
  if new_margin > account.available then
    raise exception 'Not enough free demo balance' using errcode = 'PT409', hint = 'not_enough';
  end if;
  -- Pending orders count with open positions (owner's decision, step 9b-2).
  if private.demo_slots_used(p_user) >= private.setting_numeric('demo.max_open_positions') then
    raise exception 'Too many open demo positions' using errcode = 'PT409', hint = 'too_many';
  end if;

  entry := private.demo_side_price(mid, instrument.spread_percent, p_side = 'buy');
  new_size := pg_catalog.trunc(new_margin * p_leverage / entry, 12);
  if new_size <= 0 then
    raise exception 'This margin is too small for this price' using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  -- Where what is left of the margin falls to demo.stop_out_percent.
  stop_out_at := case when p_side = 'buy'
    then greatest(entry - new_margin * (1 - stop_out / 100) / new_size, 0.0000000001)
    else entry + new_margin * (1 - stop_out / 100) / new_size end;

  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (p_side = 'buy' and (new_stop_loss >= mid or new_take_profit <= mid))
    or (p_side = 'sell' and (new_stop_loss <= mid or new_take_profit >= mid))
  then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;

  insert into public.demo_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, request_id
  ) values (
    p_user, p_symbol, p_side, p_leverage, new_margin, new_margin, new_size, entry, instrument.spread_percent,
    stop_out, stop_out_at, new_stop_loss, new_take_profit, p_request_id
  )
  returning id into new_id;

  perform private.demo_post_position(p_user, 'open', -new_margin, new_margin, new_id,
    'demo-open:' || new_id::text);

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return new_id;
end;
$$;

-- Ending and filling ----------------------------------------------------------------------

-- Ends a pending order without a position: its margin goes back to the free balance. The
-- order row must already be locked by the caller.
create function private.demo_end_order(p_order public.demo_orders, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('cancelled', 'expired') then
    raise exception 'An order ends as cancelled or expired' using errcode = 'invalid_parameter_value';
  end if;
  update public.demo_orders o set status = p_status, ended_at = pg_catalog.now() where o.id = p_order.id;
  perform private.demo_post_order(p_order.user_id, 'order_cancel', p_order.margin, -p_order.margin,
    p_order.id, 'demo-order-end:' || p_order.id::text);
  if p_status = 'expired' then
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (
      p_order.user_id, 'demo.order_expired',
      pg_catalog.jsonb_build_object('order_id', p_order.id, 'instrument', p_order.symbol,
        'amount', p_order.margin::text),
      'demo-order-expired:' || p_order.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;
end;
$$;

-- Opens the order's position at the price it filled at (the side's own price). Its margin
-- is already in trades, so no money moves. Candles count for the position from p_levels_at.
-- The order row must already be locked by the caller. Returns the position's id.
create function private.demo_fill_order(p_order public.demo_orders, p_entry numeric, p_levels_at timestamptz)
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
    perform private.demo_end_order(p_order, 'cancelled');
    return null;
  end if;
  stop_out_at := case when p_order.side = 'buy'
    then greatest(entry - p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size, 0.0000000001)
    else entry + p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size end;

  update public.demo_orders o set status = 'filled', ended_at = pg_catalog.now() where o.id = p_order.id;
  insert into public.demo_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, levels_at, request_id, order_id
  ) values (
    p_order.user_id, p_order.symbol, p_order.side, p_order.leverage, p_order.margin, p_order.margin,
    new_size, entry, p_order.spread_percent, p_order.stop_out_percent, stop_out_at,
    p_order.stop_loss, p_order.take_profit, p_levels_at, gen_random_uuid(), p_order.id
  )
  returning id into new_id;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (
    p_order.user_id, 'demo.order_filled',
    pg_catalog.jsonb_build_object('order_id', p_order.id, 'position_id', new_id,
      'instrument', p_order.symbol, 'price', entry::text),
    'demo-order-filled:' || p_order.id::text
  )
  on conflict (dedupe_key) do nothing;
  return new_id;
end;
$$;

-- Checks one pending order against one price range (a candle, or the latest price as a
-- candle of one price). The prices are market prices; the side's price is worked out here.
-- Returns true when it filled the order.
create function private.demo_check_order(
  p_order public.demo_orders,
  p_open numeric,
  p_high numeric,
  p_low numeric,
  p_levels_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  buying boolean := p_order.side = 'buy';
  open_price numeric := private.demo_side_price(p_open, p_order.spread_percent, buying);
  high_price numeric := private.demo_side_price(p_high, p_order.spread_percent, buying);
  low_price numeric := private.demo_side_price(p_low, p_order.spread_percent, buying);
  -- A buy limit and a sell stop wait for the price to fall to them; the others, to rise.
  falling boolean := (p_order.side = 'buy') = (p_order.order_type = 'limit');
begin
  if falling and low_price <= p_order.level then
    -- Limit: the better of level and open. Stop: the worse. For a falling level both are the lower.
    perform private.demo_fill_order(p_order, least(p_order.level, open_price), p_levels_at);
    return true;
  end if;
  if not falling and high_price >= p_order.level then
    perform private.demo_fill_order(p_order, greatest(p_order.level, open_price), p_levels_at);
    return true;
  end if;
  return false;
end;
$$;

-- The engine now also fills pending orders and lets expired ones go. Returns how many
-- positions it closed or opened from orders.
create or replace function public.demo_apply_market(p_symbol text, p_price text, p_candles jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest numeric := private.parse_price(p_price, 'The price');
  market public.demo_markets;
  candle jsonb;
  opened timestamptz;
  candle_open numeric;
  candle_high numeric;
  candle_low numeric;
  held public.demo_positions;
  waiting public.demo_orders;
  closed integer := 0;
begin
  if not exists (select 1 from public.demo_instruments i where i.symbol = p_symbol) then
    raise exception 'Unknown demo instrument: %', p_symbol using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p_candles, '[]'::jsonb)) <> 'array' then
    raise exception 'Candles must be a list' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, latest, pg_catalog.now())
  on conflict (symbol) do nothing;
  select * into market from public.demo_markets m where m.symbol = p_symbol for update;

  for candle in
    select item from pg_catalog.jsonb_array_elements(coalesce(p_candles, '[]'::jsonb)) item
    order by (item ->> 't')::bigint
  loop
    opened := pg_catalog.to_timestamp((candle ->> 't')::bigint / 1000.0);
    continue when market.candle_through is not null and opened <= market.candle_through;
    -- A candle still running is not checked as a candle; the latest price covers it.
    continue when opened + interval '1 minute' > pg_catalog.now();
    candle_open := private.parse_price(candle ->> 'o', 'A candle''s open');
    candle_high := private.parse_price(candle ->> 'h', 'A candle''s high');
    candle_low := private.parse_price(candle ->> 'l', 'A candle''s low');
    if candle_low > candle_high or candle_open > candle_high or candle_open < candle_low then
      raise exception 'A candle''s prices do not fit together' using errcode = 'invalid_parameter_value';
    end if;
    -- Pending orders placed before this candle opened, and not expired by then. A position
    -- they open counts candles from the next one.
    for waiting in
      select * from public.demo_orders o
      where o.symbol = p_symbol and o.status = 'pending' and o.placed_at <= opened
        and (o.expires_at is null or opened < o.expires_at)
      order by o.id
      for update
    loop
      if private.demo_check_order(waiting, candle_open, candle_high, candle_low, opened + interval '1 minute') then
        closed := closed + 1;
      end if;
    end loop;
    for held in
      select * from public.demo_positions q
      where q.symbol = p_symbol and q.status = 'open' and q.levels_at <= opened
      order by q.id
      for update
    loop
      if private.demo_check_position(held, candle_open, candle_high, candle_low) then
        closed := closed + 1;
      end if;
    end loop;
    market.candle_through := opened;
  end loop;

  -- Orders whose time ran out give their margin back.
  for waiting in
    select * from public.demo_orders o
    where o.symbol = p_symbol and o.status = 'pending' and o.expires_at <= pg_catalog.now()
    order by o.id
    for update
  loop
    perform private.demo_end_order(waiting, 'expired');
  end loop;

  -- The latest price, as a candle of one price: orders first, then positions.
  for waiting in
    select * from public.demo_orders o
    where o.symbol = p_symbol and o.status = 'pending'
    order by o.id
    for update
  loop
    if private.demo_check_order(waiting, latest, latest, latest, pg_catalog.now()) then
      closed := closed + 1;
    end if;
  end loop;
  for held in
    select * from public.demo_positions q
    where q.symbol = p_symbol and q.status = 'open'
    order by q.id
    for update
  loop
    if private.demo_check_position(held, latest, latest, latest) then
      closed := closed + 1;
    end if;
  end loop;

  update public.demo_markets m
  set price = latest, price_at = pg_catalog.now(), candle_through = market.candle_through
  where m.symbol = p_symbol;
  return closed;
end;
$$;

-- The engine also watches instruments with pending orders.
create or replace function public.demo_market_symbols()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select i.symbol from public.demo_instruments i
  where i.enabled
    or exists (select 1 from public.demo_positions q where q.symbol = i.symbol and q.status = 'open')
    or exists (select 1 from public.demo_orders o where o.symbol = i.symbol and o.status = 'pending')
  order by i.symbol;
$$;

-- Placing and cancelling -------------------------------------------------------------------

-- Places a limit or stop order. The market price the demo-trading Edge Function read on the
-- server decides which kinds of level are allowed: a buy limit below the ask and a buy stop
-- above it, a sell limit above the bid and a sell stop below it. Called as service_role for
-- the signed-in person the function checked. The same request id places one order.
create function public.demo_place_order(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_order_type text,
  p_level text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_price text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts;
  instrument public.demo_instruments;
  mid numeric := private.parse_price(p_price, 'The price');
  side_price numeric;
  new_level numeric(30, 10);
  new_margin numeric;
  new_stop_loss numeric;
  new_take_profit numeric;
  days numeric;
  existing public.demo_orders;
  new_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_feature('demo_trading');
  perform private.require_feature('demo_orders');
  account := private.demo_account(p_user);

  select * into existing from public.demo_orders o where o.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;

  select * into instrument from public.demo_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for demo trading' using errcode = 'PT409',
      hint = 'instrument_closed';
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
  if new_margin > account.available then
    raise exception 'Not enough free demo balance' using errcode = 'PT409', hint = 'not_enough';
  end if;
  if private.demo_slots_used(p_user) >= private.setting_numeric('demo.max_open_positions') then
    raise exception 'Too many open demo positions and orders' using errcode = 'PT409', hint = 'too_many';
  end if;

  new_level := private.parse_price(p_level, 'The order price');
  side_price := private.demo_side_price(mid, instrument.spread_percent, p_side = 'buy');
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
  days := case when private.setting_is_unlimited('demo.pending_order_days') then null
    else private.setting_numeric('demo.pending_order_days') end;
  insert into public.demo_orders (
    user_id, symbol, side, order_type, level, leverage, margin, spread_percent, stop_out_percent,
    stop_loss, take_profit, request_id, expires_at
  ) values (
    p_user, p_symbol, p_side, p_order_type, new_level, p_leverage, new_margin, instrument.spread_percent,
    private.setting_numeric('demo.stop_out_percent'), new_stop_loss, new_take_profit, p_request_id,
    case when days is null then null else pg_catalog.now() + pg_catalog.make_interval(days => days::integer) end
  )
  returning id into new_id;

  perform private.demo_post_order(p_user, 'order', -new_margin, new_margin, new_id,
    'demo-order:' || new_id::text);

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return new_id;
end;
$$;

-- Cancels one of the caller's pending orders; its margin goes back to the free balance.
create function public.cancel_my_demo_order(p_order bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  waiting public.demo_orders;
begin
  perform private.demo_account(me);
  select * into waiting from public.demo_orders o where o.id = p_order and o.user_id = me for update;
  if not found or waiting.status <> 'pending' then
    raise exception 'No pending demo order with this id' using errcode = 'PT409', hint = 'order_closed';
  end if;
  perform private.demo_end_order(waiting, 'cancelled');
end;
$$;

-- Whether pending orders are open, and how many days one waits (null: until cancelled).
create function public.get_demo_order_rules()
returns table (open boolean, days integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ready boolean;
begin
  perform private.require_user();
  ready := not exists (select 1 from private.missing_settings('demo_orders'));
  return query
    select ready,
      case when not ready or private.setting_is_unlimited('demo.pending_order_days') then null
        else private.setting_numeric('demo.pending_order_days')::integer end;
end;
$$;

-- The caller's pending orders and their last 20 ended ones, newest first.
create function public.get_my_demo_orders()
returns table (
  id bigint,
  symbol text,
  side text,
  order_type text,
  level text,
  leverage integer,
  margin text,
  stop_loss text,
  take_profit text,
  status text,
  placed_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz,
  position_id bigint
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
    select o.id, o.symbol, o.side, o.order_type, o.level::text, o.leverage, o.margin::text,
      o.stop_loss::text, o.take_profit::text, o.status, o.placed_at, o.expires_at, o.ended_at,
      (select q.id from public.demo_positions q where q.order_id = o.id)
    from public.demo_orders o
    where o.user_id = me
      and (o.status = 'pending' or o.id in (
        select r.id from public.demo_orders r
        where r.user_id = me and r.status <> 'pending'
        order by r.ended_at desc, r.id desc
        limit 20))
    order by (o.status = 'pending') desc, coalesce(o.ended_at, o.placed_at) desc, o.id desc;
end;
$$;

-- Notes and figures -------------------------------------------------------------------------

-- Writes the caller's private note on one of their positions, open or closed. Empty removes it.
create function public.set_my_demo_position_note(p_position bigint, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  cleaned text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
begin
  if pg_catalog.char_length(cleaned) > 500 then
    raise exception 'A note is at most 500 characters' using errcode = 'invalid_parameter_value',
      hint = 'note_too_long';
  end if;
  update public.demo_positions q set note = cleaned where q.id = p_position and q.user_id = me;
  if not found then
    raise exception 'No demo position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
end;
$$;

-- The caller's personal trading figures for the current period (since the last reset):
-- positions closed, wins and losses, win rate, total, best and worst result, the largest
-- drop from a peak of the balance, and the balance after each close. The balance starts
-- from what it was when the period began and moves only by personal trading results, so the
-- manager's trades do not appear in it. The period is counted from the movement that began
-- it (the start or the last reset), not by time: a reset closes positions in the same moment
-- it begins the new period, and those closes belong to the old one.
create function public.get_my_demo_stats()
returns table (
  period_started_at timestamptz,
  start_balance text,
  closed_count integer,
  wins integer,
  losses integer,
  win_rate text,
  total_pnl text,
  best text,
  worst text,
  max_drawdown_percent text,
  curve jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.demo_accounts;
  began bigint;
  base numeric;
  running numeric;
  peak numeric;
  drop_percent numeric := 0;
  points jsonb := '[]'::jsonb;
  step record;
  results numeric[];
begin
  select * into account from public.demo_accounts a where a.user_id = me;
  if not found then
    return;
  end if;
  select max(x.id) into began from public.demo_transactions x
  where x.user_id = me and x.kind in ('start', 'reset');
  -- Balances come from the movements, so the balance right after the period began is the
  -- sum of every movement up to the one that began it.
  base := coalesce((select sum(x.available_change + x.in_trades_change) from public.demo_transactions x
    where x.user_id = me and x.id <= began), 0);
  running := base;
  peak := base;
  points := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'at', account.period_started_at, 'balance', base::numeric(20, 6)::text));
  for step in
    select x.created_at, x.available_change + x.in_trades_change as change
    from public.demo_transactions x
    where x.user_id = me and x.kind = 'close' and x.id > began
    order by x.id
  loop
    running := running + step.change;
    if running > peak then
      peak := running;
    elsif peak > 0 and (peak - running) / peak * 100 > drop_percent then
      drop_percent := (peak - running) / peak * 100;
    end if;
    points := points || pg_catalog.jsonb_build_object('at', step.created_at,
      'balance', running::numeric(20, 6)::text);
  end loop;

  -- A position counts in the period its last close fell in; its result is all of its closes.
  select coalesce(array_agg(r.result order by r.id), '{}') into results
  from (
    select q.id, (select sum(c.pnl) from public.demo_position_closes c where c.position_id = q.id) as result
    from public.demo_positions q
    where q.user_id = me and q.status = 'closed' and q.close_reason <> 'reset'
      and exists (select 1 from public.demo_transactions x
                  where x.position_id = q.id and x.kind = 'close' and x.id > began)
  ) r;

  return query
    select account.period_started_at,
      base::numeric(20, 6)::text,
      pg_catalog.cardinality(results),
      (select count(*)::integer from pg_catalog.unnest(results) v where v > 0),
      (select count(*)::integer from pg_catalog.unnest(results) v where v < 0),
      case when pg_catalog.cardinality(results) = 0 then null
        else pg_catalog.round((select count(*) from pg_catalog.unnest(results) v where v > 0)::numeric * 100
          / pg_catalog.cardinality(results), 2)::text end,
      coalesce((select sum(v) from pg_catalog.unnest(results) v), 0)::numeric(20, 6)::text,
      (select max(v) from pg_catalog.unnest(results) v)::numeric(20, 6)::text,
      (select min(v) from pg_catalog.unnest(results) v)::numeric(20, 6)::text,
      pg_catalog.round(drop_percent, 2)::text,
      points;
end;
$$;

-- Reading learns orders and notes ----------------------------------------------------------

create or replace function public.get_my_demo_history(p_limit integer, p_before bigint default null)
returns table (
  id bigint,
  kind text,
  available_change text,
  in_trades_change text,
  total_change text,
  instrument text,
  code text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 movements' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select x.id, x.kind, x.available_change::text, x.in_trades_change::text,
      (x.available_change + x.in_trades_change)::numeric(20, 6)::text,
      coalesce(t.instrument, q.symbol, o.symbol), t.code, x.created_at
    from public.demo_transactions x
    left join public.demo_participations p on p.id = x.participation_id
    left join public.trades t on t.id = p.trade_id
    left join public.demo_positions q on q.id = x.position_id
    left join public.demo_orders o on o.id = x.order_id
    where x.user_id = me and (p_before is null or x.id < p_before)
    order by x.id desc
    limit p_limit;
end;
$$;

-- The return type gains the note, so the function is made again.
drop function public.get_my_demo_positions();

create function public.get_my_demo_positions()
returns table (
  id bigint,
  symbol text,
  side text,
  leverage integer,
  initial_margin text,
  margin text,
  size text,
  entry_price text,
  stop_out_price text,
  stop_loss text,
  take_profit text,
  status text,
  close_reason text,
  opened_at timestamptz,
  closed_at timestamptz,
  market_price text,
  market_price_at timestamptz,
  open_pnl text,
  closed_pnl text,
  note text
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
    select q.id, q.symbol, q.side, q.leverage, q.initial_margin::text, q.margin::text, q.size::text,
      q.entry_price::text, q.stop_out_price::text, q.stop_loss::text, q.take_profit::text,
      q.status, q.close_reason, q.opened_at, q.closed_at,
      m.price::text, m.price_at,
      case when q.status = 'open' and m.price is not null then
        private.demo_pnl(q.side, q.entry_price,
          private.demo_side_price(m.price, q.spread_percent, q.side = 'sell'), q.size, q.margin)::numeric(20, 6)::text
      end,
      coalesce((select sum(c.pnl) from public.demo_position_closes c where c.position_id = q.id), 0)::numeric(20, 6)::text,
      q.note
    from public.demo_positions q
    left join public.demo_markets m on m.symbol = q.symbol
    where q.user_id = me
      and (q.status = 'open' or q.id in (
        select r.id from public.demo_positions r
        where r.user_id = me and r.status = 'closed'
        order by r.closed_at desc, r.id desc
        limit 20))
    order by (q.status = 'open') desc, coalesce(q.closed_at, q.opened_at) desc, q.id desc;
end;
$$;

create or replace function public.reset_my_demo(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.demo_accounts;
  dedupe text := 'demo-reset:' || p_request_id::text;
  owner_id uuid;
  held public.demo_positions;
  waiting public.demo_orders;
  latest numeric;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.demo_account(me);
  select x.user_id into owner_id from public.demo_transactions x where x.dedupe_key = dedupe;
  if found then
    if owner_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return;
  end if;
  if pg_catalog.now() < private.demo_next_reset(account) then
    raise exception 'The demo balance can be reset from %', private.demo_next_reset(account)
      using errcode = 'PT409', hint = 'reset_too_soon';
  end if;
  -- Pending orders are cancelled first, so their margin is back before the reset.
  for waiting in
    select * from public.demo_orders o where o.user_id = me and o.status = 'pending' order by o.id for update
  loop
    perform private.demo_end_order(waiting, 'cancelled');
  end loop;
  for held in
    select * from public.demo_positions q where q.user_id = me and q.status = 'open' order by q.id for update
  loop
    select m.price into latest from public.demo_markets m where m.symbol = held.symbol;
    perform private.demo_close_part(held, 100,
      case when latest is null then held.entry_price
        else private.demo_side_price(latest, held.spread_percent, held.side = 'sell') end,
      'reset', null);
  end loop;
  select * into account from public.demo_accounts a where a.user_id = me;
  perform private.demo_post(me, 'reset',
    private.setting_numeric('demo.starting_balance') - account.available, 0, null, dedupe);
  update public.demo_accounts a
  set period_started_at = pg_catalog.now(), last_reset_at = pg_catalog.now()
  where a.user_id = me;
end;
$$;

-- Notifications -------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('demo.order_filled', 'demo', false, true),
  ('demo.order_expired', 'demo', false, true);
alter table public.notification_events enable trigger guard;

-- Grants --------------------------------------------------------------------------------

revoke all on function private.guard_demo_order() from public, anon, authenticated, service_role;
revoke all on function private.demo_post_order(uuid, text, numeric, numeric, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.demo_slots_used(uuid) from public, anon, authenticated, service_role;
revoke all on function private.demo_end_order(public.demo_orders, text) from public, anon, authenticated, service_role;
revoke all on function private.demo_fill_order(public.demo_orders, numeric, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.demo_check_order(public.demo_orders, numeric, numeric, numeric, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_my_demo_order(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_demo_order_rules() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_orders() from public, anon, authenticated, service_role;
revoke all on function public.set_my_demo_position_note(bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_stats() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_positions() from public, anon, authenticated, service_role;
grant execute on function public.cancel_my_demo_order(bigint) to authenticated;
grant execute on function public.get_demo_order_rules() to authenticated;
grant execute on function public.get_my_demo_orders() to authenticated;
grant execute on function public.set_my_demo_position_note(bigint, text) to authenticated;
grant execute on function public.get_my_demo_stats() to authenticated;
grant execute on function public.get_my_demo_positions() to authenticated;
-- The demo-trading Edge Function only: it brings the price, which a person must never choose.
grant execute on function public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid) to service_role;
