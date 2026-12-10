-- Redesign step 9b-1: personal demo trading. Virtual money only, in the demo tables of step
-- 9a: nothing here reads or writes a real ledger account. Decisions approved by the owner
-- (2026-12-11):
-- 1. Every number is set by the admin and starts empty. Trading stays closed until the
--    global values exist (demo.stop_out_percent, demo.max_open_positions), and each
--    instrument stays closed until it is switched on with all of its own values (maximum
--    leverage, spread, smallest and largest margin).
-- 2. Margin is isolated: each position has its own margin and can never lose more than it.
--    The person gives the margin in USDT and a leverage; the size is margin x leverage /
--    price. Each order is its own held, so a buy and a sell can be open together.
-- 3. Prices never come from the browser. A market order goes through the demo-trading Edge
--    Function, which reads Binance's public price on the server and calls this database as
--    service_role. A buy fills at the price plus half the spread, a sell at the price less
--    half the spread; closing does the opposite.
-- 4. Stops and targets are checked every minute by the demo-market Edge Function on
--    Binance's one-minute candles, and on the latest price. A level fills at the level
--    itself; when one candle reaches both, the stop counts first; when the price jumps past
--    a stop, it fills at the candle's opening price, the worse one. Only candles that
--    opened after the position (or after its levels last changed) count.
-- 5. When a position's losses reach (100 - demo.stop_out_percent)% of its margin, it is
--    closed (stop-out). Its loss is capped at its margin.
-- 6. No commission and no swap. A reset first closes open positions at the latest price.
-- 7. Only BTC/USDT and ETH/USDT for now: the only instruments with a price source.
--
-- Money rule kept from 9a: each demo_transactions row moves the free and in-trades balances
-- against the virtual house, and the three sum to zero. Opening moves the margin from free
-- to in trades; closing moves it back with the profit or loss, the house paying the other
-- side. Profit and loss are rounded down to 6 decimals, never in the person's favour.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('demo.stop_out_percent', 'demo', 'decimal', 'percent', 0, 99, false, false,
    'A demo position closes when what is left of its margin falls to this percent.'),
  ('demo.max_open_positions', 'demo', 'integer', 'count', 1, null, false, false,
    'The most personal demo positions one person may have open at once.');

insert into public.feature_requirements (feature, setting_key) values
  ('demo_trading', 'demo.stop_out_percent'),
  ('demo_trading', 'demo.max_open_positions');

-- Instruments ---------------------------------------------------------------------------

-- The admin's values per instrument. Empty until set; an instrument opens only when it is
-- switched on with every value.
create table public.demo_instruments (
  symbol text primary key references public.instruments (key)
    check (symbol in ('BTC/USDT', 'ETH/USDT')),
  enabled boolean not null default false,
  max_leverage integer check (max_leverage between 1 and 1000),
  -- The whole spread as a percent of the price; each side pays half.
  spread_percent numeric(7, 4) check (spread_percent >= 0 and spread_percent < 10),
  min_margin numeric(20, 6) check (min_margin > 0),
  max_margin numeric(20, 6) check (max_margin > 0),
  request_id uuid unique,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now(),
  check (min_margin is null or max_margin is null or min_margin <= max_margin),
  check (not enabled or (max_leverage is not null and spread_percent is not null
    and min_margin is not null and max_margin is not null))
);
alter table public.demo_instruments enable row level security;

insert into public.demo_instruments (symbol) values ('BTC/USDT'), ('ETH/USDT');

create trigger audit after insert or update or delete on public.demo_instruments
  for each row execute function private.audit_row_change('symbol');

-- The latest market price each instrument was seen at, and the last candle already checked.
create table public.demo_markets (
  symbol text primary key references public.demo_instruments (symbol),
  price numeric(30, 10) not null check (price > 0),
  price_at timestamptz not null,
  -- The opening time of the newest one-minute candle already checked.
  candle_through timestamptz
);
alter table public.demo_markets enable row level security;

-- Positions -----------------------------------------------------------------------------

create table public.demo_positions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.demo_accounts (user_id),
  symbol text not null references public.demo_instruments (symbol),
  side text not null check (side in ('buy', 'sell')),
  leverage integer not null check (leverage >= 1),
  initial_margin numeric(20, 6) not null check (initial_margin > 0),
  -- What is still open; partial closes lower both together.
  margin numeric(20, 6) not null check (margin >= 0),
  size numeric(36, 12) not null check (size >= 0),
  -- The price paid, spread included.
  entry_price numeric(30, 10) not null check (entry_price > 0),
  spread_percent numeric(7, 4) not null,
  stop_out_percent numeric(5, 2) not null,
  -- The price (on the side that closes it) at which the position is stopped out.
  stop_out_price numeric(30, 10) not null,
  stop_loss numeric(30, 10) check (stop_loss > 0),
  take_profit numeric(30, 10) check (take_profit > 0),
  -- Candles count from here on: the opening, or the last change of the levels.
  levels_at timestamptz not null default pg_catalog.now(),
  status text not null default 'open' check (status in ('open', 'closed')),
  close_reason text check (close_reason in ('manual', 'stop_loss', 'take_profit', 'stop_out', 'reset')),
  request_id uuid not null unique,
  opened_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  check ((status = 'closed') = (closed_at is not null and close_reason is not null)),
  check (status = 'closed' or (margin > 0 and size > 0))
);
alter table public.demo_positions enable row level security;
create index demo_positions_user on public.demo_positions (user_id, opened_at desc);
create index demo_positions_open on public.demo_positions (symbol) where status = 'open';

-- Each close of a whole position or a part of it.
create table public.demo_position_closes (
  id bigint generated always as identity primary key,
  position_id bigint not null references public.demo_positions (id),
  margin numeric(20, 6) not null check (margin > 0),
  size numeric(36, 12) not null check (size > 0),
  -- The price received, spread included.
  price numeric(30, 10) not null check (price > 0),
  pnl numeric(20, 6) not null check (pnl >= -margin),
  reason text not null check (reason in ('manual', 'stop_loss', 'take_profit', 'stop_out', 'reset')),
  request_id uuid unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.demo_position_closes enable row level security;
create index demo_position_closes_position on public.demo_position_closes (position_id);

-- The terms of a position never change; a closed one stays closed.
create function private.guard_demo_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.user_id, new.symbol, new.side, new.leverage, new.initial_margin, new.entry_price,
      new.spread_percent, new.stop_out_percent, new.stop_out_price, new.request_id, new.opened_at)
    is distinct from
     (old.user_id, old.symbol, old.side, old.leverage, old.initial_margin, old.entry_price,
      old.spread_percent, old.stop_out_percent, old.stop_out_price, old.request_id, old.opened_at)
  then
    raise exception 'The terms of a demo position never change' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' then
    raise exception 'A closed demo position stays closed' using errcode = 'restrict_violation';
  end if;
  if new.margin > old.margin or new.size > old.size then
    raise exception 'A demo position only shrinks' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update on public.demo_positions
  for each row execute function private.guard_demo_position();

create function private.demo_position_closes_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'demo_position_closes is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.demo_position_closes
  for each row execute function private.demo_position_closes_append_only();

-- The demo ledger learns positions ------------------------------------------------------

alter table public.demo_transactions add column position_id bigint references public.demo_positions (id);
alter table public.demo_transactions drop constraint demo_transactions_kind_check;
alter table public.demo_transactions drop constraint demo_transactions_check1;
alter table public.demo_transactions add constraint demo_transactions_kind_check
  check (kind in ('start', 'reset', 'join', 'refund', 'result', 'correction', 'open', 'close'));
alter table public.demo_transactions add constraint demo_transactions_link_check
  check (
    (kind in ('start', 'reset') and participation_id is null and position_id is null)
    or (kind in ('join', 'refund', 'result', 'correction') and participation_id is not null and position_id is null)
    or (kind in ('open', 'close') and position_id is not null and participation_id is null)
  );

-- Posts a position movement; the same event twice is posted once.
create function private.demo_post_position(
  p_user uuid,
  p_kind text,
  p_available numeric,
  p_in_trades numeric,
  p_position bigint,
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
    user_id, kind, available_change, in_trades_change, house_change, position_id, dedupe_key
  ) values (
    p_user, p_kind, p_available, p_in_trades, -(p_available + p_in_trades), p_position, p_dedupe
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

-- In trades now also holds the margin of open positions.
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
  select pg_catalog.format('Demo in-trades of %s do not match the running participations and positions', a.user_id)
  from public.demo_accounts a
  where a.in_trades <> coalesce((select sum(p.amount) from public.demo_participations p
                                 where p.user_id = a.user_id and p.status = 'active'), 0)
                     + coalesce((select sum(q.margin) from public.demo_positions q
                                 where q.user_id = a.user_id and q.status = 'open'), 0)
  union all
  select pg_catalog.format('Demo position %s does not match its closes', q.id)
  from public.demo_positions q
  where q.margin + coalesce((select sum(c.margin) from public.demo_position_closes c where c.position_id = q.id), 0)
        <> q.initial_margin;
$$;

-- Prices --------------------------------------------------------------------------------

-- A price as Binance writes it: a positive decimal with at most 10 decimals.
create function private.parse_price(value text, what text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if value is null or value !~ '^(0|[1-9][0-9]{0,19})(\.[0-9]{1,10})?$' or value::numeric <= 0 then
    raise exception '% must be a positive decimal with at most 10 decimals', what
      using errcode = 'invalid_parameter_value';
  end if;
  return value::numeric;
end;
$$;

-- The price a side gets for the market price: buying pays half the spread more, selling
-- gets half the spread less.
create function private.demo_side_price(p_mid numeric, p_spread numeric, p_buying boolean)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.round(
    case when p_buying then p_mid * (1 + p_spread / 200) else p_mid * (1 - p_spread / 200) end, 10);
$$;

-- The profit or loss of closing part of a position at a price received, rounded down to
-- 6 decimals and never below the margin of that part.
create function private.demo_pnl(p_side text, p_entry numeric, p_exit numeric, p_size numeric, p_margin numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select greatest(
    pg_catalog.floor(
      (case when p_side = 'buy' then p_exit - p_entry else p_entry - p_exit end) * p_size * 1000000
    ) / 1000000,
    -p_margin);
$$;

-- Closing -------------------------------------------------------------------------------

-- Closes a percent of an open position at a price received. The position row must already
-- be locked by the caller. Returns the close's id.
create function private.demo_close_part(
  p_position public.demo_positions,
  p_percent numeric,
  p_price numeric,
  p_reason text,
  p_request_id uuid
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
  whole boolean := p_percent >= 100;
begin
  if whole then
    part_margin := p_position.margin;
    part_size := p_position.size;
  else
    part_margin := pg_catalog.trunc(p_position.margin * p_percent / 100, 6);
    part_size := pg_catalog.trunc(p_position.size * p_percent / 100, 12);
    -- What would stay open must still be a held.
    if part_margin <= 0 or part_size <= 0 or p_position.margin - part_margin <= 0
      or p_position.size - part_size <= 0
    then
      raise exception 'This part is too small to close' using errcode = 'invalid_parameter_value',
        hint = 'part_too_small';
    end if;
  end if;
  part_pnl := private.demo_pnl(p_position.side, p_position.entry_price, p_price, part_size, part_margin);

  insert into public.demo_position_closes (position_id, margin, size, price, pnl, reason, request_id)
  values (p_position.id, part_margin, part_size, p_price, part_pnl, p_reason, p_request_id)
  returning id into close_id;

  update public.demo_positions q
  set margin = q.margin - part_margin,
      size = q.size - part_size,
      status = case when whole then 'closed' else 'open' end,
      closed_at = case when whole then pg_catalog.now() end,
      close_reason = case when whole then p_reason end
  where q.id = p_position.id;

  perform private.demo_post_position(p_position.user_id, 'close', part_margin + part_pnl, -part_margin,
    p_position.id, 'demo-close:' || close_id::text);

  if p_reason in ('stop_loss', 'take_profit', 'stop_out') then
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (
      p_position.user_id, 'demo.position_closed',
      pg_catalog.jsonb_build_object('position_id', p_position.id, 'instrument', p_position.symbol,
        'reason', p_reason, 'pnl', part_pnl::text),
      'demo-position-closed:' || p_position.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;
  return close_id;
end;
$$;

-- Checks one open position against one price range (a candle, or the latest price as a
-- candle of one price). The prices are market prices; the side's price is worked out here.
-- Returns true when it closed the held.
create function private.demo_check_position(
  p_position public.demo_positions,
  p_open numeric,
  p_high numeric,
  p_low numeric
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  buying boolean := p_position.side = 'buy';
  -- A buy closes by selling, a sell by buying.
  open_price numeric := private.demo_side_price(p_open, p_position.spread_percent, not buying);
  high_price numeric := private.demo_side_price(p_high, p_position.spread_percent, not buying);
  low_price numeric := private.demo_side_price(p_low, p_position.spread_percent, not buying);
  stop numeric;
  reason text;
begin
  if buying then
    stop := greatest(p_position.stop_loss, p_position.stop_out_price);
    if low_price <= stop then
      reason := case when p_position.stop_loss is not null and p_position.stop_loss >= p_position.stop_out_price
        then 'stop_loss' else 'stop_out' end;
      perform private.demo_close_part(p_position, 100, least(stop, open_price), reason, null);
      return true;
    end if;
    if p_position.take_profit is not null and high_price >= p_position.take_profit then
      perform private.demo_close_part(p_position, 100, p_position.take_profit, 'take_profit', null);
      return true;
    end if;
  else
    stop := least(p_position.stop_loss, p_position.stop_out_price);
    if high_price >= stop then
      reason := case when p_position.stop_loss is not null and p_position.stop_loss <= p_position.stop_out_price
        then 'stop_loss' else 'stop_out' end;
      perform private.demo_close_part(p_position, 100, greatest(stop, open_price), reason, null);
      return true;
    end if;
    if p_position.take_profit is not null and low_price <= p_position.take_profit then
      perform private.demo_close_part(p_position, 100, p_position.take_profit, 'take_profit', null);
      return true;
    end if;
  end if;
  return false;
end;
$$;

-- The engine's market data: one-minute candles that have closed, oldest first, as
-- [{"t": opening time in ms, "o": "...", "h": "...", "l": "...", "c": "..."}], and the latest
-- price. Called every minute by the demo-market Edge Function as service_role. Returns how
-- many positions it closed. Candles already checked are skipped, so a repeat is harmless.
create function public.demo_apply_market(p_symbol text, p_price text, p_candles jsonb)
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

  -- The latest price, as a candle of one price.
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

-- The instruments the engine has to watch: those open for trading and those with open
-- positions. Called by the demo-market Edge Function as service_role.
create function public.demo_market_symbols()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select i.symbol from public.demo_instruments i
  where i.enabled
    or exists (select 1 from public.demo_positions q where q.symbol = i.symbol and q.status = 'open')
  order by i.symbol;
$$;

-- Opening -------------------------------------------------------------------------------

-- Opens a position at the market price the demo-trading Edge Function read on the server.
-- Called as service_role for the signed-in person the function checked. The same request id
-- returns the same held.
create function public.demo_open_position(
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
  if (select count(*) from public.demo_positions q where q.user_id = p_user and q.status = 'open')
     >= private.setting_numeric('demo.max_open_positions')
  then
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

-- Closes a percent (up to 100) of the person's open position at the market price of
-- p_symbol that the demo-trading Edge Function read on the server. Called as service_role. The same request id
-- closes once.
create function public.demo_close_position(
  p_user uuid,
  p_position bigint,
  p_symbol text,
  p_percent text,
  p_price text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  mid numeric := private.parse_price(p_price, 'The price');
  percent numeric;
  held public.demo_positions;
  done_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select c.id into done_id from public.demo_position_closes c
  join public.demo_positions q on q.id = c.position_id
  where c.request_id = p_request_id and q.user_id = p_user;
  if found then
    return done_id;
  end if;

  percent := private.parse_positive(p_percent, 'The percent', 2);
  if percent > 100 then
    raise exception 'The percent is at most 100' using errcode = 'invalid_parameter_value';
  end if;
  perform private.demo_account(p_user);
  select * into held from public.demo_positions q
  where q.id = p_position and q.user_id = p_user
  for update;
  if not found or held.status <> 'open' then
    raise exception 'No open demo position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  -- The price must be this position's market.
  if p_symbol is distinct from held.symbol then
    raise exception 'The price is not for this position''s instrument' using errcode = 'invalid_parameter_value';
  end if;
  done_id := private.demo_close_part(held, percent,
    private.demo_side_price(mid, held.spread_percent, held.side = 'sell'), 'manual', p_request_id);

  insert into public.demo_markets (symbol, price, price_at) values (held.symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return done_id;
end;
$$;

-- The person's own changes ---------------------------------------------------------------

-- Changes the stop-loss and take-profit of an open position; an empty text removes one.
-- Candles count again from now, so a level cannot be met by a price from before.
create function public.set_my_demo_position_levels(p_position bigint, p_stop_loss text, p_take_profit text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  held public.demo_positions;
  new_stop_loss numeric;
  new_take_profit numeric;
begin
  perform private.demo_account(me);
  select * into held from public.demo_positions q where q.id = p_position and q.user_id = me for update;
  if not found or held.status <> 'open' then
    raise exception 'No open demo position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (held.side = 'buy' and new_stop_loss >= new_take_profit) or (held.side = 'sell' and new_stop_loss <= new_take_profit) then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;
  update public.demo_positions q
  set stop_loss = new_stop_loss, take_profit = new_take_profit, levels_at = pg_catalog.now()
  where q.id = held.id;
end;
$$;

-- Reading -------------------------------------------------------------------------------

-- The instruments open for demo trading, with their values and the global ones.
create function public.get_demo_instruments()
returns table (
  symbol text,
  max_leverage integer,
  spread_percent text,
  min_margin text,
  max_margin text,
  stop_out_percent text,
  max_open_positions integer,
  price text,
  price_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  perform private.require_feature('demo');
  perform private.require_feature('demo_trading');
  return query
    select i.symbol, i.max_leverage, i.spread_percent::text, i.min_margin::text, i.max_margin::text,
      private.setting_numeric('demo.stop_out_percent')::text,
      private.setting_numeric('demo.max_open_positions')::integer,
      m.price::text, m.price_at
    from public.demo_instruments i
    left join public.demo_markets m on m.symbol = i.symbol
    where i.enabled
    order by i.symbol;
end;
$$;

-- The caller's open positions and their last 20 closed ones, newest first. The value at the
-- latest price is what the engine last saw, not a live quote.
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
  closed_pnl text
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
      coalesce((select sum(c.pnl) from public.demo_position_closes c where c.position_id = q.id), 0)::numeric(20, 6)::text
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

-- The wallet and the history learn positions ----------------------------------------------

create or replace function public.get_my_demo_wallet()
returns table (
  available text,
  in_trades text,
  total text,
  starting_balance text,
  period_started_at timestamptz,
  period_result text,
  next_reset_at timestamptz,
  performance_fee text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(private.require_user());
begin
  return query
    select account.available::text, account.in_trades::text,
      (account.available + account.in_trades)::numeric(20, 6)::text,
      private.setting_numeric('demo.starting_balance')::numeric(20, 6)::text,
      account.period_started_at,
      coalesce((select sum(x.available_change + x.in_trades_change) from public.demo_transactions x
                where x.user_id = account.user_id and x.kind in ('result', 'correction', 'close')
                  and x.created_at >= account.period_started_at), 0)::numeric(20, 6)::text,
      private.demo_next_reset(account),
      private.setting_numeric('demo.performance_fee')::text;
end;
$$;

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
      coalesce(t.instrument, q.symbol), t.code, x.created_at
    from public.demo_transactions x
    left join public.demo_participations p on p.id = x.participation_id
    left join public.trades t on t.id = p.trade_id
    left join public.demo_positions q on q.id = x.position_id
    where x.user_id = me and (p_before is null or x.id < p_before)
    order by x.id desc
    limit p_limit;
end;
$$;

-- A reset first closes the open positions at the latest price the engine saw (or at the
-- entry price, if it never saw one), then puts the free balance back.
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

-- The admin -----------------------------------------------------------------------------

create function public.admin_demo_instruments()
returns table (
  symbol text,
  enabled boolean,
  max_leverage integer,
  spread_percent text,
  min_margin text,
  max_margin text,
  open_positions bigint,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('settings.read');
  return query
    select i.symbol, i.enabled, i.max_leverage, i.spread_percent::text, i.min_margin::text,
      i.max_margin::text,
      (select count(*) from public.demo_positions q where q.symbol = i.symbol and q.status = 'open'),
      i.updated_at
    from public.demo_instruments i
    order by i.symbol;
end;
$$;

-- Sets one instrument's values with a fresh code. Switching it on needs every value; open
-- positions keep the terms they opened with.
create function public.admin_set_demo_instrument(
  p_symbol text,
  p_enabled boolean,
  p_max_leverage text,
  p_spread_percent text,
  p_min_margin text,
  p_max_margin text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  spread numeric;
begin
  perform private.require_permission('settings.write', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.demo_instruments i where i.request_id = p_request_id) then
    return;
  end if;
  if not exists (select 1 from public.demo_instruments i where i.symbol = p_symbol) then
    raise exception 'No price source for this instrument yet' using errcode = 'invalid_parameter_value';
  end if;
  if nullif(p_max_leverage, '') is not null and p_max_leverage !~ '^[1-9][0-9]{0,3}$' then
    raise exception 'The leverage is a whole number from 1' using errcode = 'invalid_parameter_value';
  end if;
  if nullif(p_spread_percent, '') is not null then
    if p_spread_percent !~ '^(0|[1-9])(\.[0-9]{1,4})?$' then
      raise exception 'The spread is a percent below 10 with at most 4 decimals'
        using errcode = 'invalid_parameter_value';
    end if;
    spread := p_spread_percent::numeric;
  end if;
  update public.demo_instruments i
  set enabled = coalesce(p_enabled, false),
      max_leverage = nullif(p_max_leverage, '')::integer,
      spread_percent = spread,
      min_margin = case when nullif(p_min_margin, '') is null then null
        else private.parse_positive(p_min_margin, 'The smallest margin', 6) end,
      max_margin = case when nullif(p_max_margin, '') is null then null
        else private.parse_positive(p_max_margin, 'The largest margin', 6) end,
      request_id = p_request_id,
      updated_by = auth.uid(),
      updated_at = pg_catalog.now()
  where i.symbol = p_symbol;
end;
$$;

-- Notifications -------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('demo.position_closed', 'demo', false, true);
alter table public.notification_events enable trigger guard;

-- The engine's schedule -----------------------------------------------------------------

-- Calls the demo-market Edge Function every minute, with a token both sides know. The
-- address and the token are read from Vault, where the owner stores them:
--   demo_market_url    https://<project>.supabase.co/functions/v1/demo-market
--   demo_market_token  the same value as the function's DEMO_MARKET_TOKEN secret
-- Until both exist, each run does nothing, so a project without them (local, CI) is safe.
create function private.run_demo_market()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  url text;
  token text;
begin
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into url using 'demo_market_url';
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into token using 'demo_market_token';
  exception when undefined_table or invalid_schema_name then
    return;
  end;
  if url is null or token is null then
    return;
  end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 55000)'
    using url,
      pg_catalog.jsonb_build_object('content-type', 'application/json', 'x-market-token', token),
      '{}'::jsonb;
end;
$$;

-- Grants --------------------------------------------------------------------------------

revoke all on function private.guard_demo_position() from public, anon, authenticated, service_role;
revoke all on function private.demo_position_closes_append_only() from public, anon, authenticated, service_role;
revoke all on function private.demo_post_position(uuid, text, numeric, numeric, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.parse_price(text, text) from public, anon, authenticated, service_role;
revoke all on function private.demo_side_price(numeric, numeric, boolean) from public, anon, authenticated, service_role;
revoke all on function private.demo_pnl(text, numeric, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.demo_close_part(public.demo_positions, numeric, numeric, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.demo_check_position(public.demo_positions, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.run_demo_market() from public, anon, authenticated, service_role;
revoke all on function public.demo_apply_market(text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.demo_market_symbols() from public, anon, authenticated, service_role;
revoke all on function public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.demo_close_position(uuid, bigint, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_my_demo_position_levels(bigint, text, text) from public, anon, authenticated, service_role;
revoke all on function public.get_demo_instruments() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_positions() from public, anon, authenticated, service_role;
revoke all on function public.admin_demo_instruments() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_demo_instrument(text, boolean, text, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_my_demo_position_levels(bigint, text, text) to authenticated;
grant execute on function public.get_demo_instruments() to authenticated;
grant execute on function public.get_my_demo_positions() to authenticated;
grant execute on function public.admin_demo_instruments() to authenticated;
grant execute on function public.admin_set_demo_instrument(text, boolean, text, text, text, text, uuid) to authenticated;
-- The two Edge Functions only: they bring the price, which a person must never choose.
grant execute on function public.demo_apply_market(text, text, jsonb) to service_role;
grant execute on function public.demo_market_symbols() to service_role;
grant execute on function public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid) to service_role;
grant execute on function public.demo_close_position(uuid, bigint, text, text, text, uuid) to service_role;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('demo-market', '* * * * *', 'select private.run_demo_market()');
  end if;
end;
$$;
