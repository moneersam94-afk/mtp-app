-- 5b-7. No defaults, switch changes, new balance store or client-supplied execution prices.
-- The public page can see only the latest published text. Never expose acknowledgements.
create function public.get_published_house_rules()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('version', d.version, 'body_ar', d.body_ar,
    'body_en', d.body_en, 'published_at', d.published_at)
  from public.house_disclosures d order by d.version desc limit 1;
$$;

-- The Edge function resolves the instrument from its authenticated caller's immutable
-- position, including a completed close (a lost response may be retried).
create function public.get_my_house_session(p_position bigint default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return pg_catalog.jsonb_build_object('user', me, 'symbol',
    (select q.symbol from public.house_positions q where q.id = p_position and q.user_id = me));
end;
$$;

-- Only the Edge function supplies quotes. Use the same agreement rule as execution,
-- without recording a trade or advancing the candle engine on a read.
create function public.house_quote(p_symbol text, p_prices jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  checked public.house_price_checks;
  spread numeric;
  remaining integer;
begin
  select i.spread_percent into spread from public.house_instruments i where i.symbol = p_symbol;
  if spread is null then return null; end if;
  checked := private.house_check_prices(p_symbol, p_prices, 'engine');
  if checked.problem is not null then return null; end if;
  remaining := pg_catalog.floor(1000 * (checked.max_age_seconds -
    greatest(pg_catalog.abs(extract(epoch from checked.checked_at - checked.primary_at)),
      pg_catalog.abs(extract(epoch from checked.checked_at - checked.second_at)))))::integer;
  if remaining <= 0 then return null; end if;
  return pg_catalog.jsonb_build_object(
    'mid', checked.agreed_price::text, 'at', checked.checked_at, 'source', checked.second_source,
    'ttl', remaining, 'spread', spread::text,
    'ask', private.house_side_price(checked.agreed_price, spread, true)::text,
    'bid', private.house_side_price(checked.agreed_price, spread, false)::text);
end;
$$;

-- A consistent account snapshot. Always include all active items. Page the history by
-- immutable id independently for positions and orders. Decimal values never go via floats.
create function public.get_my_house_desk(p_before_position bigint default null, p_before_order bigint default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := private.require_user();
  result jsonb;
begin
  with positions as (
    select q.* from public.house_positions q where q.user_id = me and q.status = 'open' and p_before_position is null
    union all
    (select q.* from public.house_positions q where q.user_id = me and q.status = 'closed'
      and (p_before_position is null or q.id < p_before_position) order by q.id desc limit 25)
  ), orders as (
    select o.* from public.house_orders o where o.user_id = me and o.status = 'pending' and p_before_order is null
    union all
    (select o.* from public.house_orders o where o.user_id = me and o.status <> 'pending'
      and (p_before_order is null or o.id < p_before_order) order by o.id desc limit 25)
  )
  select pg_catalog.jsonb_build_object(
    'account', me, 'countries_set', private.setting_value('house.allowed_countries') is not null,
    'available', b.available, 'held', b.in_positions,
    'eligibility', array(select private.house_ineligible(me)),
    'quiz', (select c.appropriateness_quiz from public.house_config c where c.id),
    'min_age', private.setting_value('house.min_age') #>> '{}',
    'disclosure', (select pg_catalog.to_jsonb(d) from public.get_house_disclosure() d),
    'markets', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'symbol', i.symbol, 'enabled', i.enabled,
      'reason', coalesce(private.house_closed_reason(i.symbol), case when not i.enabled then 'instrument_closed' end),
      'max_leverage', i.max_leverage, 'min_margin', i.min_margin::text, 'max_margin', i.max_margin::text,
      'spread_percent', i.spread_percent::text, 'quote', null,
      'stop_out_percent', private.setting_value('house.stop_out_percent') #>> '{}',
      'max_deviation_percent', nullif(private.setting_value('house.max_deviation_percent') #>> '{}', 'unlimited'),
      'pending_order_days', nullif(private.setting_value('house.pending_order_days') #>> '{}', 'unlimited')::integer
    ) order by i.symbol) from public.house_instruments i),
    'positions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', q.id, 'symbol', q.symbol, 'side', q.side, 'status', q.status, 'leverage', q.leverage,
      'margin', q.margin::text, 'initial_margin', q.initial_margin::text, 'size', q.size::text,
      'entry_price', q.entry_price::text, 'spread_percent', q.spread_percent::text,
      'stop_out_price', q.stop_out_price::text, 'stop_loss', q.stop_loss::text, 'take_profit', q.take_profit::text,
      'opened_at', q.opened_at, 'closed_at', q.closed_at, 'order_id', q.order_id,
      'closes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'margin', c.margin::text, 'size', c.size::text, 'price', c.price::text,
        'pnl', c.pnl::text, 'reason', c.reason, 'created_at', c.created_at,
        'correction', case when x.id is not null then pg_catalog.jsonb_build_object(
          'new_pnl', x.new_pnl::text, 'difference', x.difference::text, 'moved', x.moved::text,
          'house_bears', x.house_bears::text, 'reason', x.reason, 'evidence', x.evidence, 'created_at', x.created_at) end
        ) order by c.id desc) from public.house_position_closes c
        left join public.house_corrections x on x.close_id = c.id and x.user_id = me
        where c.position_id = q.id), '[]'::jsonb)
    ) order by q.id desc) from positions q), '[]'::jsonb),
    'orders', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', o.id, 'symbol', o.symbol, 'side', o.side, 'status', o.status, 'order_type', o.order_type,
      'level', o.level::text, 'margin', o.margin::text, 'leverage', o.leverage, 'spread_percent', o.spread_percent::text,
      'stop_loss', o.stop_loss::text, 'take_profit', o.take_profit::text, 'placed_at', o.placed_at,
      'expires_at', o.expires_at, 'ended_at', o.ended_at
    ) order by o.id desc) from orders o), '[]'::jsonb)
  ) into result from public.get_my_balances() b;
  return result;
end;
$$;

revoke all on function public.get_my_house_desk(bigint, bigint), public.get_published_house_rules(),
  public.get_my_house_session(bigint), public.house_quote(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.get_published_house_rules() to anon, authenticated;
grant execute on function public.get_my_house_desk(bigint, bigint) to authenticated;
grant execute on function public.get_my_house_session(bigint) to authenticated;
grant execute on function public.house_quote(text, jsonb) to service_role;

create or replace function private.house_opening_problem(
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
  reducing boolean;
  before_net numeric;
  after record;
  total numeric;
  worst numeric;
  reserve numeric;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('house.limits'));
  select b.net into before_net from private.house_book(p_symbol, null, 0, null, 0, p_price) b where b.symbol = p_symbol;
  select * into after from private.house_book(p_symbol, p_side, p_size, p_entry, p_margin, p_price) b where b.symbol = p_symbol;
  -- Owner decision 2026-12-21: reducing net exposure can bypass exposure caps,
  -- never the stress test. Stressed P/L already includes current unrealised P/L.
  reducing := pg_catalog.abs(after.net) < pg_catalog.abs(coalesce(before_net, 0));
  if not reducing and private.house_closed_reason(p_symbol) = 'reduce_only' then
    return 'reduce_only';
  end if;
  if not reducing and after.exposure > after.cap then
    return 'exposure_cap';
  end if;
  select pg_catalog.sum(b.exposure), pg_catalog.sum(greatest(b.stressed, 0)) into total, worst
  from private.house_book(p_symbol, p_side, p_size, p_entry, p_margin, p_price) b;
  if not reducing and total > private.setting_numeric('house.total_exposure_cap') then
    return 'total_exposure_cap';
  end if;
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('house_reserve');
  if worst > coalesce(reserve, 0) then
    return 'solvency';
  end if;
  return null;
end;
$$;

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
  -- A revoked KYC, a new disclosure or a disabled instrument also stops a pending
  -- order from creating a new position. It can still be cancelled or expire.
  if exists (select private.house_ineligible(p_order.user_id))
    or not exists (select 1 from public.house_instruments i where i.symbol = p_order.symbol and i.enabled)
    or private.house_closed_reason(p_order.symbol) in ('feature_closed', 'paused', 'maintenance')
  then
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

create or replace function public.set_my_house_position_levels(p_position bigint, p_stop_loss text, p_take_profit text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  held public.house_positions;
  new_stop_loss numeric;
  new_take_profit numeric;
begin
  select * into held from public.house_positions q where q.id = p_position and q.user_id = me for update;
  if not found or held.status <> 'open' then
    raise exception 'No open position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (held.side = 'buy' and new_stop_loss >= new_take_profit) or (held.side = 'sell' and new_stop_loss <= new_take_profit) then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;
  -- Re-delivery must not move the start of candle monitoring.
  if held.stop_loss is not distinct from new_stop_loss and held.take_profit is not distinct from new_take_profit then
    return;
  end if;
  update public.house_positions q
  set stop_loss = new_stop_loss, take_profit = new_take_profit, levels_at = pg_catalog.now()
  where q.id = held.id;
end;
$$;
