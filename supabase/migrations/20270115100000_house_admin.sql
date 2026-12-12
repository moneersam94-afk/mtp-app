-- Redesign step 5b-6: what the admin panel for personal trading with real money needs
-- (docs/rules/counterparty-trading.md 7.4, 8.4, 9.1 to 9.4): reading the house's state and the
-- record of any position, a manual reduce-only switch, corrections of a wrong price, and the
-- daily ledger-side check.
--
-- Corrections (9.1), as approved by the owner (2026-12-11, Q7):
-- - Only within house.correction_window (V18) after the close, once per close, with a reason
--   and the evidence (both sources proven wrong by independent sources).
-- - Symmetric: the admin enters the true market price at opening and/or at closing; the
--   position's own spread is applied, the result is worked out again with the same rules
--   (rounded down, never more than the margin lost), and the difference is booked either way.
-- - In the user's favour: from house_reserve to the user's available balance.
-- - Against the user: from the user's available balance to house_reserve, as far as it goes;
--   the house bears the rest (it is recorded, not booked).
-- - A `correction` ledger transaction pointing to the close's transaction; the original is never
--   touched. The user is notified with the reason and can contest it through support.
--
-- The daily check (8.4), ledger side only (Q3; the on-chain comparison stays with the general
-- reconciliation): the users' net unrealised profit at the latest agreed prices against the
-- reserve, the reserve's sign, and segregation: the asset accounts must be at least the users'
-- balances, or the users' money is covering the house's obligations.

-- Notices, actions -----------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('house.correction', 'trades', true, true),
  ('admin.house_check', 'admin', true, true);
alter table public.notification_events enable trigger guard;

alter table public.house_actions drop constraint house_actions_action_check;
alter table public.house_actions add constraint house_actions_action_check check (action in (
  'master_on', 'master_off', 'kill_on', 'kill_off', 'reduce_only_on', 'reduce_only_off',
  'reserve_funded', 'instrument_set', 'config_set', 'maintenance_added', 'maintenance_cancelled',
  'disclosure_published', 'surplus_taken', 'close_corrected'
));

-- Corrections --------------------------------------------------------------------------------

create table public.house_corrections (
  id bigint generated always as identity primary key,
  close_id bigint not null unique references public.house_position_closes (id),
  position_id bigint not null references public.house_positions (id),
  user_id uuid not null references public.profiles (id),
  -- The true market prices the admin entered; null where that side was right.
  market_entry numeric(30, 10) check (market_entry > 0),
  market_exit numeric(30, 10) check (market_exit > 0),
  -- The prices as booked, and as corrected (spread included).
  old_entry numeric(30, 10) not null,
  old_exit numeric(30, 10) not null,
  new_entry numeric(30, 10) not null,
  new_exit numeric(30, 10) not null,
  old_pnl numeric(20, 6) not null,
  new_pnl numeric(20, 6) not null,
  -- new_pnl - old_pnl: above zero the user is owed, below zero the user owes.
  difference numeric(20, 6) not null check (difference <> 0),
  -- What was moved, and what the house bore because the user's available balance was short.
  moved numeric(20, 6) not null check (moved >= 0),
  house_bears numeric(20, 6) not null check (house_bears >= 0),
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  evidence text not null check (pg_catalog.char_length(pg_catalog.btrim(evidence)) between 10 and 4000),
  transaction_id bigint references public.ledger_transactions (id),
  created_by uuid not null references auth.users (id),
  request_id uuid not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  check (market_entry is not null or market_exit is not null),
  check (moved + house_bears = pg_catalog.abs(difference)),
  check ((moved = 0) = (transaction_id is null))
);
alter table public.house_corrections enable row level security;
create index house_corrections_user on public.house_corrections (user_id, created_at desc);

create trigger append_only before update or delete on public.house_corrections
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_corrections
  for each statement execute function private.house_records_append_only();

-- The daily check ------------------------------------------------------------------------------

create table public.house_daily_checks (
  day date primary key,
  -- The users' net unrealised result on open positions at the latest agreed prices.
  unrealised numeric(20, 6) not null,
  reserve numeric(20, 6) not null,
  -- The ledger's asset accounts, and the users' balances they must cover.
  assets numeric(20, 6) not null,
  user_balances numeric(20, 6) not null,
  problems text[] not null default '{}',
  checked_at timestamptz not null default pg_catalog.now()
);
alter table public.house_daily_checks enable row level security;

create trigger append_only before update or delete on public.house_daily_checks
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_daily_checks
  for each statement execute function private.house_records_append_only();

-- The users' net unrealised result on every open position at the latest agreed prices (no
-- spread), each position losing at most its margin.
create function private.house_unrealised()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.sum(private.house_users_result(m.symbol, m.agreed_price, null, 0, null, 0)), 0)
  from public.house_markets m
  where m.agreed_price is not null
    and exists (select 1 from public.house_positions q where q.symbol = m.symbol and q.status = 'open');
$$;

-- Runs once a day (UTC); a second run the same day changes nothing. Alerts house.manage
-- holders about each problem.
create function private.house_daily_check()
returns public.house_daily_checks
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (pg_catalog.now() at time zone 'UTC')::date;
  done public.house_daily_checks;
  found_problems text[] := '{}'::text[];
  unrealised numeric := private.house_unrealised();
  reserve numeric;
  assets numeric;
  owed numeric;
begin
  select * into done from public.house_daily_checks c where c.day = today;
  if found then
    return done;
  end if;
  select coalesce(a.balance, 0) into reserve from public.ledger_accounts a
  where a.id = private.ledger_account('house_reserve');
  select coalesce(pg_catalog.sum(a.balance), 0) into assets from public.ledger_accounts a where a.kind = 'asset';
  select coalesce(pg_catalog.sum(a.balance), 0) into owed from public.ledger_accounts a
  where a.owner_id is not null
    and a.code in ('available', 'in_trades', 'in_positions', 'pending_withdrawal', 'pending_rewards');

  if unrealised > reserve then
    found_problems := pg_catalog.array_append(found_problems, 'unrealised');
  end if;
  if reserve < 0 then
    found_problems := pg_catalog.array_append(found_problems, 'reserve_negative');
  end if;
  if assets < owed then
    found_problems := pg_catalog.array_append(found_problems, 'segregation');
  end if;

  insert into public.house_daily_checks (day, unrealised, reserve, assets, user_balances, problems)
  values (today, unrealised, reserve, assets, owed, found_problems)
  returning * into done;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.house_check', pg_catalog.jsonb_build_object('problem', p, 'day', today),
    'admin.house_check:' || today || ':' || p || ':' || a
  from private.house_admins() a, pg_catalog.unnest(found_problems) p
  on conflict (dedupe_key) do nothing;
  return done;
end;
$$;

-- The owner's switches and corrections ----------------------------------------------------------

-- Turns reduce-only on or off by hand, overall (no instrument) or for one instrument. What the
-- engine turns on by itself is kept apart and is not changed here.
create function public.admin_set_house_reduce_only(p_on boolean, p_symbol text, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.house_admin_check(p_reason, p_request_id);
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_symbol is not null and not exists (select 1 from public.house_instruments i where i.symbol = p_symbol) then
    raise exception 'Unknown instrument' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.house_state s where s.id for update;
  if not private.house_record(case when p_on then 'reduce_only_on' else 'reduce_only_off' end, p_symbol,
    pg_catalog.jsonb_build_object('automatic', false), p_reason, p_request_id)
  then
    return;
  end if;
  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  if p_symbol is null then
    update public.house_state s set reduce_only = p_on, updated_at = pg_catalog.now() where s.id;
  else
    update public.house_state s
    set reduce_only_symbols = case when p_on
          then pg_catalog.array_append(pg_catalog.array_remove(s.reduce_only_symbols, p_symbol), p_symbol)
          else pg_catalog.array_remove(s.reduce_only_symbols, p_symbol) end,
        updated_at = pg_catalog.now()
    where s.id;
  end if;
end;
$$;

-- Corrects one close for a wrong price (9.1). p_market_entry and p_market_exit are the true
-- market prices at opening and at closing (empty where that side was right); the position's
-- spread is applied to them. Returns the correction's id; the same request corrects once.
create function public.admin_correct_house_close(
  p_close bigint,
  p_market_entry text,
  p_market_exit text,
  p_reason text,
  p_evidence text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.house_corrections;
  closed public.house_position_closes;
  held public.house_positions;
  window_text text;
  market_entry numeric;
  market_exit numeric;
  new_entry numeric(30, 10);
  new_exit numeric(30, 10);
  new_pnl numeric(20, 6);
  difference numeric(20, 6);
  available numeric;
  moved numeric(20, 6) := 0;
  entries jsonb;
  posted bigint;
  new_id bigint;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  select * into seen from public.house_corrections c where c.request_id = p_request_id;
  if found then
    if seen.close_id <> p_close then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return seen.id;
  end if;
  if p_evidence is null or pg_catalog.char_length(pg_catalog.btrim(p_evidence)) not between 10 and 4000 then
    raise exception 'The evidence needs 10 to 4000 characters' using errcode = 'invalid_parameter_value',
      hint = 'bad_evidence';
  end if;

  select * into closed from public.house_position_closes c where c.id = p_close;
  if not found then
    raise exception 'No close with this id' using errcode = 'PT409', hint = 'not_found';
  end if;
  select * into held from public.house_positions q where q.id = closed.position_id;
  -- One user's money moves at a time.
  perform 1 from public.profiles p where p.id = held.user_id for update;
  if exists (select 1 from public.house_corrections c where c.close_id = p_close) then
    raise exception 'This close was already corrected' using errcode = 'PT409', hint = 'already_corrected';
  end if;
  window_text := private.setting_value('house.correction_window') #>> '{}';
  if window_text is null then
    raise exception 'The correction window is not set yet' using errcode = 'PT503', hint = 'missing';
  end if;
  if pg_catalog.now() - closed.created_at > window_text::interval then
    raise exception 'The time for correcting this close has passed' using errcode = 'PT409', hint = 'too_late';
  end if;

  market_entry := case when nullif(p_market_entry, '') is null then null else private.parse_price(p_market_entry, 'The price at opening') end;
  market_exit := case when nullif(p_market_exit, '') is null then null else private.parse_price(p_market_exit, 'The price at closing') end;
  if market_entry is null and market_exit is null then
    raise exception 'A true price at opening or at closing is required' using errcode = 'invalid_parameter_value',
      hint = 'bad_input';
  end if;
  -- A buy pays the ask and closes at the bid; a sell the other way round.
  new_entry := coalesce(private.house_side_price(market_entry, held.spread_percent, held.side = 'buy'), held.entry_price);
  new_exit := coalesce(private.house_side_price(market_exit, held.spread_percent, held.side = 'sell'), closed.price);
  new_pnl := private.house_pnl(held.side, new_entry, new_exit, closed.size, closed.margin);
  difference := new_pnl - closed.pnl;
  if difference = 0 then
    raise exception 'These prices give the same result: nothing to correct' using errcode = 'PT409',
      hint = 'no_difference';
  end if;

  if difference > 0 then
    moved := difference;
    entries := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('house_reserve'), 'amount', difference::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', held.user_id), 'amount', (-difference)::text));
  else
    select a.balance into available from public.ledger_accounts a
    where a.id = private.ledger_account('available', held.user_id);
    moved := least(-difference, greatest(coalesce(available, 0), 0));
    if moved > 0 then
      entries := pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('account', private.ledger_account('available', held.user_id), 'amount', moved::text),
        pg_catalog.jsonb_build_object('account', private.ledger_account('house_reserve'), 'amount', (-moved)::text));
    end if;
  end if;

  if moved > 0 then
    posted := private.post_transaction('correction', 'house-correction:' || p_request_id::text, entries,
      p_reason, 'house_position_close', closed.id::text, closed.transaction_id);
  end if;
  insert into public.house_corrections (
    close_id, position_id, user_id, market_entry, market_exit, old_entry, old_exit, new_entry, new_exit,
    old_pnl, new_pnl, difference, moved, house_bears, reason, evidence, transaction_id, created_by, request_id
  ) values (
    closed.id, held.id, held.user_id, market_entry, market_exit, held.entry_price, closed.price, new_entry, new_exit,
    closed.pnl, new_pnl, difference, moved, pg_catalog.abs(difference) - moved, p_reason, pg_catalog.btrim(p_evidence),
    posted, auth.uid(), p_request_id
  )
  returning id into new_id;

  perform private.house_record('close_corrected', held.symbol,
    pg_catalog.jsonb_build_object('close_id', closed.id, 'correction_id', new_id, 'difference', difference::text,
      'moved', moved::text), p_reason, p_request_id);
  perform private.audit('house.close_corrected', 'house_position_close', closed.id::text,
    pg_catalog.jsonb_build_object('entry', held.entry_price::text, 'exit', closed.price::text, 'pnl', closed.pnl::text),
    pg_catalog.jsonb_build_object('entry', new_entry::text, 'exit', new_exit::text, 'pnl', new_pnl::text,
      'moved', moved::text), p_reason);

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (
    held.user_id, 'house.correction',
    pg_catalog.jsonb_build_object('position_id', held.id, 'instrument', held.symbol,
      'difference', difference::text, 'moved', moved::text, 'reason', p_reason),
    'house-correction:' || new_id::text
  );

  if (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('house_reserve')) < 0 then
    perform private.house_auto_kill('reserve', null);
  end if;
  return new_id;
end;
$$;

-- What the admin reads -----------------------------------------------------------------------------

-- The house at a glance, for the admin panel: switches, money, the book, alerts and outages.
create function public.admin_house_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.house_state;
  ready boolean;
  book jsonb := '[]'::jsonb;
  reserve numeric;
begin
  perform private.require_permission('house.manage');
  select * into state from public.house_state s where s.id;
  select coalesce(a.balance, 0) into reserve from public.ledger_accounts a
  where a.id = private.ledger_account('house_reserve');
  -- The book needs the stress move; without it, it is not worked out.
  ready := private.setting_value('house.stress_move_percent') is not null;
  if ready then
    -- Exact decimals as text, never JSON numbers.
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'symbol', b.symbol, 'net', b.net::text, 'price', b.price::text, 'exposure', b.exposure::text,
        'cap', b.cap::text, 'stressed', b.stressed::text) order by b.symbol), '[]') into book
    from private.house_book() b;
  end if;

  return pg_catalog.jsonb_build_object(
    'master_on', state.master_on,
    'kill_on', state.kill_on,
    'global_kill', coalesce(private.setting_boolean('risk.kill_switch'), false),
    'maintenance_now', private.house_in_maintenance(),
    'reduce_only', state.reduce_only,
    'reduce_only_symbols', pg_catalog.to_jsonb(state.reduce_only_symbols),
    'auto_reduce_only', state.auto_reduce_only,
    'auto_reduce_only_symbols', pg_catalog.to_jsonb(state.auto_reduce_only_symbols),
    'missing', coalesce((select pg_catalog.jsonb_agg(m) from private.house_missing() m), '[]'),
    'reserve', reserve::text,
    'owner_capital', (select a.balance::text from public.ledger_accounts a where a.id = private.ledger_account('owner_capital')),
    'unrealised', private.house_unrealised()::text,
    'stress_loss', case when ready then (select coalesce(pg_catalog.sum(greatest((x ->> 'stressed')::numeric, 0)), 0)::text
                                         from pg_catalog.jsonb_array_elements(book) x) end,
    'total_exposure', (select coalesce(pg_catalog.sum((x ->> 'exposure')::numeric), 0)::text
                       from pg_catalog.jsonb_array_elements(book) x),
    'book', book,
    'markets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'symbol', m.symbol, 'agreed_price', m.agreed_price::text, 'agreed_at', m.agreed_at,
        'problem', m.problem, 'checked_at', m.checked_at) order by m.symbol)
      from public.house_markets m), '[]'),
    'alerts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', a.kind, 'symbol', a.symbol, 'level', a.level, 'started_at', a.started_at) order by a.started_at)
      from public.house_alerts a where a.ended_at is null), '[]'),
    'outages', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'symbol', o.symbol, 'problem', o.problem, 'started_at', o.started_at) order by o.started_at)
      from public.house_outages o where o.ended_at is null), '[]'),
    'open_positions', (select pg_catalog.count(*) from public.house_positions q where q.status = 'open'),
    'pending_orders', (select pg_catalog.count(*) from public.house_orders o where o.status = 'pending'),
    'last_check', (select pg_catalog.jsonb_build_object('day', c.day, 'unrealised', c.unrealised::text,
        'reserve', c.reserve::text, 'assets', c.assets::text, 'user_balances', c.user_balances::text,
        'problems', pg_catalog.to_jsonb(c.problems))
      from public.house_daily_checks c order by c.day desc limit 1),
    'disclosure', (select pg_catalog.jsonb_build_object('version', d.version, 'published_at', d.published_at)
                   from public.house_disclosures d order by d.version desc limit 1)
  );
end;
$$;

-- Instruments, the second source, the test and the maintenance windows, for the forms.
create function public.admin_house_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('house.manage');
  return pg_catalog.jsonb_build_object(
    'instruments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'symbol', i.symbol, 'enabled', i.enabled, 'max_leverage', i.max_leverage,
        'spread_percent', i.spread_percent::text, 'min_margin', i.min_margin::text,
        'max_margin', i.max_margin::text, 'exposure_cap', i.exposure_cap::text) order by i.symbol)
      from public.house_instruments i), '[]'),
    'second_source', (select c.second_source from public.house_config c where c.id),
    'quiz_id', (select c.appropriateness_quiz from public.house_config c where c.id),
    'maintenance', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(w) order by w.starts_at)
      from public.house_maintenance w where w.cancelled_at is null and w.ends_at > pg_catalog.now()), '[]')
  );
end;
$$;

-- Positions for the admin, newest first: open ones, or closed ones.
create function public.admin_list_house_positions(p_open boolean default true, p_limit integer default 100)
-- Amounts and prices as text: exact decimals reach the browser intact.
returns table (
  id bigint,
  user_id uuid,
  username text,
  symbol text,
  side text,
  leverage integer,
  initial_margin text,
  margin text,
  entry_price text,
  stop_loss text,
  take_profit text,
  stop_out_price text,
  status text,
  close_reason text,
  result text,
  opened_at timestamptz,
  closed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('house.manage');
  return query
  select q.id, q.user_id, p.username, q.symbol, q.side, q.leverage, q.initial_margin::text, q.margin::text,
    q.entry_price::text, q.stop_loss::text, q.take_profit::text, q.stop_out_price::text, q.status, q.close_reason,
    (select coalesce(pg_catalog.sum(c.pnl), 0) from public.house_position_closes c where c.position_id = q.id)::text,
    q.opened_at, q.closed_at
  from public.house_positions q
  join public.profiles p on p.id = q.user_id
  where (q.status = 'open') = coalesce(p_open, true)
  order by q.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- A row as JSON with its numbers written as text, so exact decimals reach the browser intact.
create function private.house_text_numbers(j jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when j is null then null else (
    select coalesce(pg_catalog.jsonb_object_agg(e.key,
      case when pg_catalog.jsonb_typeof(e.value) = 'number' then pg_catalog.to_jsonb(e.value #>> '{}') else e.value end), '{}')
    from pg_catalog.jsonb_each(j) e) end;
$$;

-- One position's whole record, for a dispute (9.4): the opening, each close with both sources'
-- prices or the minute's two candles, the order it came from, and any correction.
create function public.admin_get_house_position(p_position bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  held public.house_positions;
begin
  perform private.require_permission('house.manage');
  select * into held from public.house_positions q where q.id = p_position;
  if not found then
    raise exception 'No position with this id' using errcode = 'PT409', hint = 'not_found';
  end if;
  return pg_catalog.jsonb_build_object(
    'position', private.house_text_numbers(pg_catalog.to_jsonb(held)),
    'username', (select p.username from public.profiles p where p.id = held.user_id),
    'open_check', (select private.house_text_numbers(pg_catalog.to_jsonb(k)) from public.house_price_checks k where k.id = held.open_check_id),
    'open_candle', (select private.house_text_numbers(pg_catalog.to_jsonb(k)) from public.house_candles k where k.id = held.open_candle_id),
    'order', (select private.house_text_numbers(pg_catalog.to_jsonb(o)) from public.house_orders o where o.id = held.order_id),
    'closes', coalesce((select pg_catalog.jsonb_agg(private.house_text_numbers(pg_catalog.to_jsonb(c))
        || pg_catalog.jsonb_build_object(
          'check', (select private.house_text_numbers(pg_catalog.to_jsonb(k)) from public.house_price_checks k where k.id = c.price_check_id),
          'candle', (select private.house_text_numbers(pg_catalog.to_jsonb(k)) from public.house_candles k where k.id = c.candle_id),
          'correction', (select private.house_text_numbers(pg_catalog.to_jsonb(x)) from public.house_corrections x where x.close_id = c.id),
          'correctable_until', c.created_at + (private.setting_value('house.correction_window') #>> '{}')::interval)
        order by c.id)
      from public.house_position_closes c where c.position_id = held.id), '[]')
  );
end;
$$;

-- What the engine and the owner did, newest first.
create function public.admin_list_house_actions(p_limit integer default 50)
returns table (
  id bigint,
  action text,
  symbol text,
  detail jsonb,
  reason text,
  actor uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('house.manage');
  return query
  select a.id, a.action, a.symbol, a.detail, a.reason, a.actor, a.created_at
  from public.house_actions a order by a.id desc limit least(greatest(coalesce(p_limit, 50), 1), 500);
end;
$$;

-- The daily check, every day at 00:05 UTC -------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('house-daily-check', '5 0 * * *', 'select private.house_daily_check()');
  end if;
end;
$$;

-- Grants -------------------------------------------------------------------------------------------

revoke all on function private.house_unrealised() from public, anon, authenticated, service_role;
revoke all on function private.house_daily_check() from public, anon, authenticated, service_role;
revoke all on function private.house_text_numbers(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_house_reduce_only(boolean, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_correct_house_close(bigint, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_house_overview() from public, anon, authenticated, service_role;
revoke all on function public.admin_house_setup() from public, anon, authenticated, service_role;
revoke all on function public.admin_list_house_positions(boolean, integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_house_position(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_house_actions(integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_house_reduce_only(boolean, text, text, uuid) to authenticated;
grant execute on function public.admin_correct_house_close(bigint, text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_house_overview() to authenticated;
grant execute on function public.admin_house_setup() to authenticated;
grant execute on function public.admin_list_house_positions(boolean, integer) to authenticated;
grant execute on function public.admin_get_house_position(bigint) to authenticated;
grant execute on function public.admin_list_house_actions(integer) to authenticated;
