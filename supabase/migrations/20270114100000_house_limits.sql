-- Redesign step 5b-5: the house's limits on personal trading with real money: net exposure
-- per instrument and in total, the solvency check against the reserve, automatic reduce-only
-- and kill switch, alerts, and taking a surplus out of the reserve
-- (docs/rules/counterparty-trading.md, 7.1 to 7.5).
--
-- How the numbers are worked out:
-- - Net exposure of an instrument = |users' open buy size - users' open sell size| x the
--   latest agreed price (house_markets; for the instrument being opened, the opening's price).
-- - Solvency (V14): for each instrument, the users' result on all open positions if the price
--   moved by house.stress_move_percent up, and down, from the latest agreed price, each
--   position losing at most its margin, the worse of the two for the house. Instruments do not
--   offset each other: a stressed user loss on one is not counted against a profit on another.
--   No spread is taken off, so the test is a little stricter than real closes. The test fails
--   when that total is above the house reserve. This is the same as "worst-case loss above
--   the free reserve" in 7.3, since free reserve = reserve - users' unrealised profit.
--
-- What happens (7.4):
-- - An opening (a market position, or a pending order when it fills) that lowers the
--   instrument's net exposure is always taken, even at a limit.
-- - Any other opening is refused when reduce-only is on, or when it would take the
--   instrument's or the total exposure past its cap, or fail the solvency test. A pending
--   order that would be refused stays pending. Placing an order is not limited: orders count
--   when they fill (7.1).
-- - Every minute the engine looks at the book as it stands: at a cap, the instrument (or, for
--   the total cap and the solvency test, everything) turns reduce-only by itself, and back
--   when it is no longer there. Past a cap, or with the reserve below zero, the 5b kill switch
--   turns on by itself and the owner is alerted at once. A close that takes the reserve below
--   zero is booked all the same, and turns the kill switch on.
-- - At house.warning_percent of a cap, or of the reserve for the solvency test, the owner is
--   alerted once; trading continues.
-- - The owner may move a surplus from the reserve back to owner capital only if the solvency
--   test still passes afterwards (D4).

-- Ledger, actions, state ------------------------------------------------------------------

insert into public.ledger_transaction_types (key, description, category) values
  ('house_surplus', 'A surplus of the house reserve returned to owner capital.', 'house');

alter table public.house_actions drop constraint house_actions_action_check;
alter table public.house_actions add constraint house_actions_action_check check (action in (
  'master_on', 'master_off', 'kill_on', 'kill_off', 'reduce_only_on', 'reduce_only_off',
  'reserve_funded', 'instrument_set', 'config_set', 'maintenance_added', 'maintenance_cancelled',
  'disclosure_published', 'surplus_taken'
));

-- What the engine turned on by itself, kept apart from what the owner sets.
alter table public.house_state
  add column auto_reduce_only boolean not null default false,
  add column auto_reduce_only_symbols text[] not null default '{}';

-- Alerts about limits: one row per episode, ended once the condition is gone.
create table public.house_alerts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('exposure', 'total_exposure', 'solvency', 'reserve')),
  symbol text references public.house_instruments (symbol),
  level text not null check (level in ('warning', 'limit', 'kill')),
  started_at timestamptz not null default pg_catalog.now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at),
  check ((kind = 'exposure') = (symbol is not null))
);
alter table public.house_alerts enable row level security;
create unique index house_alerts_open on public.house_alerts (kind, coalesce(symbol, ''), level)
  where ended_at is null;

-- An alert is only ever ended, once.
create function private.guard_house_alert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Alerts are never deleted' using errcode = 'restrict_violation';
  end if;
  if old.ended_at is not null
    or (pg_catalog.to_jsonb(new) - 'ended_at') is distinct from (pg_catalog.to_jsonb(old) - 'ended_at')
  then
    raise exception 'An alert is only ended, once' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.house_alerts
  for each row execute function private.guard_house_alert();
create trigger guard_truncate before truncate on public.house_alerts
  for each statement execute function private.house_records_append_only();

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('admin.house_limit', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- Reduce-only now also counts what the engine turned on.
create or replace function private.house_closed_reason(p_symbol text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.house_state;
begin
  select * into state from public.house_state s where s.id;
  if not state.master_on or exists (select private.house_missing()) then
    return 'feature_closed';
  end if;
  if state.kill_on or coalesce(private.setting_boolean('risk.kill_switch'), false) then
    return 'paused';
  end if;
  if private.house_in_maintenance() then
    return 'maintenance';
  end if;
  if state.reduce_only or state.auto_reduce_only
    or p_symbol = any (state.reduce_only_symbols) or p_symbol = any (state.auto_reduce_only_symbols)
  then
    return 'reduce_only';
  end if;
  return null;
end;
$$;

-- The book ------------------------------------------------------------------------------------

-- The users' result on the open positions of an instrument at a price, each position losing at
-- most its margin, plus an extra position being opened (size 0 for none). No spread.
create function private.house_users_result(
  p_symbol text,
  p_price numeric,
  p_side text,
  p_size numeric,
  p_entry numeric,
  p_margin numeric
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select pg_catalog.sum(private.house_pnl(q.side, q.entry_price, p_price, q.size, q.margin))
    from public.house_positions q where q.symbol = p_symbol and q.status = 'open'), 0)
    + case when coalesce(p_size, 0) > 0
        then private.house_pnl(p_side, p_entry, p_price, p_size, p_margin) else 0 end;
$$;

-- Every instrument with open positions (and the one being opened), as the book stands or with
-- one extra position: the users' net size (buys less sells), the price, the net exposure, the
-- cap, and the users' result under the stress move, the worse direction for the house.
create function private.house_book(
  p_symbol text default null,
  p_side text default null,
  p_size numeric default 0,
  p_entry numeric default null,
  p_margin numeric default 0,
  p_price numeric default null
)
returns table (symbol text, net numeric, price numeric, exposure numeric, cap numeric, stressed numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  stress numeric := private.setting_numeric('house.stress_move_percent');
  item record;
  extra numeric;
begin
  for item in
    select i.symbol, i.exposure_cap,
      coalesce(case when i.symbol = p_symbol then p_price end,
        (select m.agreed_price from public.house_markets m where m.symbol = i.symbol),
        (select q.entry_price from public.house_positions q where q.symbol = i.symbol and q.status = 'open'
         order by q.id desc limit 1)) as at_price
    from public.house_instruments i
    where i.symbol = p_symbol
       or exists (select 1 from public.house_positions q where q.symbol = i.symbol and q.status = 'open')
    order by i.symbol
  loop
    extra := case when item.symbol = p_symbol then coalesce(p_size, 0) else 0 end;
    symbol := item.symbol;
    net := coalesce((select pg_catalog.sum(case when q.side = 'buy' then q.size else -q.size end)
                     from public.house_positions q where q.symbol = item.symbol and q.status = 'open'), 0)
           + case when p_side = 'buy' then extra when p_side = 'sell' then -extra else 0 end;
    price := item.at_price;
    exposure := pg_catalog.abs(net) * coalesce(item.at_price, 0);
    cap := item.exposure_cap;
    stressed := case when item.at_price is null then 0 else greatest(
      private.house_users_result(item.symbol, item.at_price * (1 + stress / 100), p_side, extra, p_entry, p_margin),
      private.house_users_result(item.symbol, item.at_price * (1 - stress / 100), p_side, extra, p_entry, p_margin)) end;
    return next;
  end loop;
end;
$$;

-- Why an opening may not be taken now, or null when it may (7.1, 7.3, 7.4). Openings wait for
-- each other here, so two cannot pass the same room at once. p_entry is the price paid,
-- p_price the agreed price.
create function private.house_opening_problem(
  p_symbol text,
  p_side text,
  p_size numeric,
  p_entry numeric,
  p_margin numeric,
  p_price numeric
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_net numeric;
  after record;
  total numeric;
  worst numeric;
  reserve numeric;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('house.limits'));
  select b.net into before_net from private.house_book(p_symbol, null, 0, null, 0, p_price) b where b.symbol = p_symbol;
  select * into after from private.house_book(p_symbol, p_side, p_size, p_entry, p_margin, p_price) b where b.symbol = p_symbol;
  -- What lowers the instrument's net exposure is always taken.
  if pg_catalog.abs(after.net) < pg_catalog.abs(coalesce(before_net, 0)) then
    return null;
  end if;
  if private.house_closed_reason(p_symbol) = 'reduce_only' then
    return 'reduce_only';
  end if;
  if after.exposure > after.cap then
    return 'exposure_cap';
  end if;
  select pg_catalog.sum(b.exposure), pg_catalog.sum(greatest(b.stressed, 0)) into total, worst
  from private.house_book(p_symbol, p_side, p_size, p_entry, p_margin, p_price) b;
  if total > private.setting_numeric('house.total_exposure_cap') then
    return 'total_exposure_cap';
  end if;
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('house_reserve');
  if worst > coalesce(reserve, 0) then
    return 'solvency';
  end if;
  return null;
end;
$$;

-- Alerts and the automatic switches ------------------------------------------------------------

-- Tells everyone with house.manage about a limit.
create function private.house_alert_admins(p_kind text, p_symbol text, p_level text, p_key text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.house_limit',
    pg_catalog.jsonb_build_object('kind', p_kind, 'instrument', p_symbol, 'level', p_level),
    'admin.house_limit:' || p_key || ':' || a
  from private.house_admins() a
  on conflict (dedupe_key) do nothing;
$$;

-- Opens an alert episode while the condition holds (alerting once), and ends it after.
create function private.house_alert(p_kind text, p_symbol text, p_level text, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  open_id bigint;
begin
  select a.id into open_id from public.house_alerts a
  where a.kind = p_kind and a.symbol is not distinct from p_symbol and a.level = p_level and a.ended_at is null;
  if p_on and open_id is null then
    insert into public.house_alerts (kind, symbol, level) values (p_kind, p_symbol, p_level)
    returning id into open_id;
    perform private.house_alert_admins(p_kind, p_symbol, p_level, open_id::text);
  elsif not p_on and open_id is not null then
    update public.house_alerts a set ended_at = pg_catalog.now() where a.id = open_id;
  end if;
end;
$$;

-- Turns the 5b kill switch on by itself and alerts the owner at once. The owner turns it off.
create function private.house_auto_kill(p_kind text, p_symbol text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := case p_kind
    when 'reserve' then 'Automatic: the house reserve is below zero'
    when 'exposure' then 'Automatic: the net exposure on ' || p_symbol || ' is past its cap'
    else 'Automatic: the total net exposure is past its cap' end;
begin
  perform private.house_alert(p_kind, p_symbol, 'kill', true);
  if exists (select 1 from public.house_state s where s.id and s.kill_on) then
    return;
  end if;
  perform pg_catalog.set_config('app.audit_reason', reason, true);
  update public.house_state s set kill_on = true, updated_at = pg_catalog.now() where s.id;
  perform private.house_record('kill_on', p_symbol, pg_catalog.jsonb_build_object('automatic', true, 'kind', p_kind),
    reason, null);
end;
$$;

-- The engine's look at the book as it stands, every minute (7.4).
create function private.house_watch_limits()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  state public.house_state;
  warn numeric;
  total_cap numeric;
  reserve numeric;
  item record;
  total numeric := 0;
  worst numeric := 0;
  at_cap text[] := '{}'::text[];
  overall boolean;
begin
  if exists (select private.house_missing()) then
    return;
  end if;
  warn := private.setting_numeric('house.warning_percent') / 100;
  total_cap := private.setting_numeric('house.total_exposure_cap');
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('house_reserve');
  reserve := coalesce(reserve, 0);

  for item in select * from private.house_book() loop
    total := total + item.exposure;
    worst := worst + greatest(item.stressed, 0);
    if item.cap is not null then
      if item.exposure > item.cap then
        perform private.house_auto_kill('exposure', item.symbol);
      end if;
      if item.exposure >= item.cap then
        at_cap := at_cap || item.symbol;
      end if;
      perform private.house_alert('exposure', item.symbol, 'limit', item.exposure >= item.cap);
      perform private.house_alert('exposure', item.symbol, 'warning', item.exposure >= item.cap * warn);
    end if;
  end loop;
  -- Instruments no longer in the book end their alerts.
  update public.house_alerts a set ended_at = pg_catalog.now()
  where a.kind = 'exposure' and a.level <> 'kill' and a.ended_at is null
    and not exists (select 1 from public.house_positions q where q.symbol = a.symbol and q.status = 'open');

  if total > total_cap then
    perform private.house_auto_kill('total_exposure', null);
  end if;
  if reserve < 0 then
    perform private.house_auto_kill('reserve', null);
  end if;
  perform private.house_alert('total_exposure', null, 'limit', total >= total_cap);
  perform private.house_alert('total_exposure', null, 'warning', total >= total_cap * warn);
  perform private.house_alert('solvency', null, 'limit', worst > reserve);
  perform private.house_alert('solvency', null, 'warning', worst > 0 and worst >= reserve * warn);
  -- The kill alerts end once the condition is gone; the switch stays until the owner turns it off.
  perform private.house_alert('reserve', null, 'kill', reserve < 0);
  perform private.house_alert('total_exposure', null, 'kill', total > total_cap);
  update public.house_alerts a set ended_at = pg_catalog.now()
  where a.kind = 'exposure' and a.level = 'kill' and a.ended_at is null
    and not exists (select 1 from private.house_book() b where b.symbol = a.symbol and b.exposure > b.cap);

  overall := total >= total_cap or worst > reserve;
  select * into state from public.house_state s where s.id for update;
  if state.auto_reduce_only is distinct from overall
    or not (state.auto_reduce_only_symbols @> at_cap and at_cap @> state.auto_reduce_only_symbols)
  then
    perform pg_catalog.set_config('app.audit_reason', 'Automatic: the house limits as the book stands', true);
    update public.house_state s
    set auto_reduce_only = overall, auto_reduce_only_symbols = at_cap, updated_at = pg_catalog.now()
    where s.id;
    perform private.house_record(
      case when overall or pg_catalog.cardinality(at_cap) > 0 then 'reduce_only_on' else 'reduce_only_off' end,
      null, pg_catalog.jsonb_build_object('automatic', true, 'overall', overall, 'symbols', at_cap),
      'Automatic: the house limits as the book stands', null);
  end if;
end;
$$;

-- The surplus (D4) --------------------------------------------------------------------------

-- Moves a surplus of the reserve back to owner capital, only if the solvency test still passes
-- afterwards. house.manage with a fresh code and a reason; the same request moves once.
create function public.admin_take_house_surplus(p_amount text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount numeric(20, 6);
  seen public.house_actions;
  reserve numeric;
  worst numeric;
  posted bigint;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  select * into seen from public.house_actions a where a.request_id = p_request_id;
  if found then
    if seen.action <> 'surplus_taken' then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return (seen.detail ->> 'transaction_id')::bigint;
  end if;
  amount := private.parse_positive(p_amount, 'The amount', 6);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('house.limits'));
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('house_reserve');
  select coalesce(pg_catalog.sum(greatest(b.stressed, 0)), 0) into worst from private.house_book() b;
  if amount > coalesce(reserve, 0) or worst > coalesce(reserve, 0) - amount then
    raise exception 'The reserve would not cover the stress test after this' using errcode = 'PT409',
      hint = 'solvency', detail = pg_catalog.format('Reserve %s, stress loss %s', reserve, worst);
  end if;

  posted := private.post_transaction('house_surplus', 'house-surplus:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('house_reserve'), 'amount', amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', (-amount)::text)),
    p_reason, 'house_surplus', p_request_id::text);
  perform private.house_record('surplus_taken', null,
    pg_catalog.jsonb_build_object('amount', amount::text, 'transaction_id', posted), p_reason, p_request_id);
  perform private.audit('house.surplus_taken', 'ledger_transaction', posted::text, null,
    pg_catalog.jsonb_build_object('amount', amount::text), p_reason);
  return posted;
end;
$$;

-- Openings, order fills, closes and the engine learn the limits ----------------------------------

-- A market opening: everything as in 5b-4, but reduce-only no longer refuses it up front: the
-- limits decide, and what lowers the exposure is taken.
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
  problem text;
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

  -- The house's limits, with the opening's own price (7.1, 7.3, 7.4).
  problem := private.house_opening_problem(p_symbol, p_side, new_size, entry, new_margin, agreed.price);
  if problem is not null then
    raise exception 'Only positions that lower the house''s exposure are taken now' using errcode = 'PT409',
      hint = 'reduce_only', detail = problem;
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

-- Placing an order is not limited by the house's exposure: orders count when they fill.
create or replace function public.house_place_order(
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

-- A pending order fills only if the limits would take it as an opening.
create or replace function private.house_check_order(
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
  fill numeric;
  fill_size numeric;
begin
  if falling and low_price <= p_order.level then
    -- Limit: the better of level and open. Stop: the worse. For a falling level both are the lower.
    fill := least(p_order.level, open_price);
  elsif not falling and high_price >= p_order.level then
    fill := greatest(p_order.level, open_price);
  else
    return false;
  end if;
  -- An order counts toward the house's limits when it fills (7.1): one that would be refused
  -- as an opening stays pending.
  fill_size := pg_catalog.trunc(p_order.margin * p_order.leverage / pg_catalog.round(fill, 10), 12);
  if fill_size > 0 and private.house_opening_problem(p_order.symbol, p_order.side, fill_size,
    pg_catalog.round(fill, 10), p_order.margin, fill) is not null
  then
    return false;
  end if;
  perform private.house_fill_order(p_order, fill, p_levels_at, p_check_id, p_candle_id);
  return true;
end;
$$;

create or replace function private.house_close_part(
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
  -- A close is booked even when it takes the reserve below zero; the kill switch then turns on.
  if (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('house_reserve')) < 0 then
    perform private.house_auto_kill('reserve', null);
  end if;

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

-- The engine: fills under reduce-only go through the limits, and every run looks at the book.
create or replace function public.house_apply_market(p_symbol text, p_prices jsonb, p_candles jsonb)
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
  -- Orders fill only while new positions are taken; under reduce-only, each fill is checked
  -- against the limits like an opening.
  fills_open := closed_reason is null or closed_reason = 'reduce_only';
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
    perform private.house_watch_limits();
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
  perform private.house_watch_limits();
  return answer;
end;
$$;

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.guard_house_alert() from public, anon, authenticated, service_role;
revoke all on function private.house_users_result(text, numeric, text, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.house_book(text, text, numeric, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.house_opening_problem(text, text, numeric, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.house_alert_admins(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.house_alert(text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.house_auto_kill(text, text) from public, anon, authenticated, service_role;
revoke all on function private.house_watch_limits() from public, anon, authenticated, service_role;
revoke all on function public.admin_take_house_surplus(text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_take_house_surplus(text, text, uuid) to authenticated;
