-- Redesign step 5b-3: opening and closing personal positions with real money, who may
-- trade, and the risk texts a person accepts (docs/rules/counterparty-trading.md, sections
-- 2, 4, 5, 8 and 10).
--
-- Rules approved by the owner (2026-12-11):
-- 1. Before a first position: approved KYC, the appropriateness quiz the owner picked
--    passed, the latest risk text accepted, a country on house.allowed_countries and at least
--    house.min_age years, both from the approved identity. A suspended account opens nothing.
-- 2. The risk texts are bilingual, versioned and published by the owner; a new version must
--    be accepted before the next position (answer to question 6). Each acceptance keeps the
--    version and the time.
-- 3. A market position fills at the agreed price of the two sources (5b-2) when the server
--    receives it, plus or minus half the spread. Slippage is symmetric: no last look. A
--    person may set the largest deviation they accept from the price their screen showed;
--    without one, house.max_deviation_percent applies, or none when it is unlimited.
-- 4. Isolated margin per position. Size = margin x leverage / price. The stop-out price is
--    fixed at opening. A loss is at most the margin, rounded down at the sixth decimal (D2).
-- 5. Ledger: opening moves the margin from available to in_positions. A close returns the
--    closed part's margin; a profit is paid from house_reserve only, a loss goes to it.
-- 6. A close needs an agreed price, but never the switches: it works with real money
--    switched off, under the kill switch, in reduce-only and in a maintenance window.
-- Exposure caps, the solvency check and the automatic kill switch come in 5b-5; the minute
-- engine (levels, stop-out, margin call, pending orders) in 5b-4.

-- Ledger types ---------------------------------------------------------------------------

insert into public.ledger_transaction_types (key, description, category) values
  ('position_open', 'Margin locked for a personal position.', 'position'),
  ('position_close', 'A personal position (or a part of it) closed: margin back, result to or from the house reserve.', 'position_result');

-- The risk texts ---------------------------------------------------------------------------

-- Each published version of the risk acknowledgement, in both languages. Never changed.
create table public.house_disclosures (
  version integer primary key check (version >= 1),
  body_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(body_ar)) between 20 and 20000),
  body_en text not null check (pg_catalog.char_length(pg_catalog.btrim(body_en)) between 20 and 20000),
  published_by uuid not null references auth.users (id),
  published_at timestamptz not null default pg_catalog.now(),
  request_id uuid not null unique
);
alter table public.house_disclosures enable row level security;

-- Each person's acceptance of a version. Never changed.
create table public.house_acknowledgements (
  user_id uuid not null references public.profiles (id),
  version integer not null references public.house_disclosures (version),
  accepted_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, version)
);
alter table public.house_acknowledgements enable row level security;

-- Never changed. The one exception: a position close's ledger transaction is filled in once,
-- right after the close is written.
create function private.house_records_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'house_position_closes' then
    if old.transaction_id is null and new.transaction_id is not null
      and (pg_catalog.to_jsonb(new) - 'transaction_id') = (pg_catalog.to_jsonb(old) - 'transaction_id')
    then
      return new;
    end if;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.house_disclosures
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_disclosures
  for each statement execute function private.house_records_append_only();
create trigger append_only before update or delete on public.house_acknowledgements
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_acknowledgements
  for each statement execute function private.house_records_append_only();

alter table public.house_actions drop constraint house_actions_action_check;
alter table public.house_actions add constraint house_actions_action_check check (action in (
  'master_on', 'master_off', 'kill_on', 'kill_off', 'reduce_only_on', 'reduce_only_off',
  'reserve_funded', 'instrument_set', 'config_set', 'maintenance_added', 'maintenance_cancelled',
  'disclosure_published'
));

-- Positions --------------------------------------------------------------------------------

create table public.house_positions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  symbol text not null references public.house_instruments (symbol),
  side text not null check (side in ('buy', 'sell')),
  leverage integer not null check (leverage >= 1),
  initial_margin numeric(20, 6) not null check (initial_margin > 0),
  -- What is still open; partial closes lower both together.
  margin numeric(20, 6) not null check (margin >= 0),
  size numeric(36, 12) not null check (size >= 0),
  -- The price paid, spread included.
  entry_price numeric(30, 10) not null check (entry_price > 0),
  spread_percent numeric(7, 4) not null,
  stop_out_percent numeric(9, 6) not null,
  -- The price (on the side that closes it) at which the position is stopped out.
  stop_out_price numeric(30, 10) not null,
  stop_loss numeric(30, 10) check (stop_loss > 0),
  take_profit numeric(30, 10) check (take_profit > 0),
  -- Candles count from here on: the opening, or the last change of the levels.
  levels_at timestamptz not null default pg_catalog.now(),
  -- What the person's screen showed, and the deviation they accepted (evidence).
  shown_price numeric(30, 10) check (shown_price > 0),
  max_deviation_percent numeric(9, 6),
  open_check_id bigint not null references public.house_price_checks (id),
  status text not null default 'open' check (status in ('open', 'closed')),
  close_reason text check (close_reason in ('manual', 'stop_loss', 'take_profit', 'stop_out')),
  request_id uuid not null unique,
  opened_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  check ((status = 'closed') = (closed_at is not null and close_reason is not null)),
  check (status = 'closed' or (margin > 0 and size > 0))
);
alter table public.house_positions enable row level security;
create index house_positions_user on public.house_positions (user_id, opened_at desc);
create index house_positions_open on public.house_positions (symbol) where status = 'open';

-- Each close of a whole position or a part of it. Never changed.
create table public.house_position_closes (
  id bigint generated always as identity primary key,
  position_id bigint not null references public.house_positions (id),
  margin numeric(20, 6) not null check (margin > 0),
  size numeric(36, 12) not null check (size > 0),
  -- The price received, spread included.
  price numeric(30, 10) not null check (price > 0),
  pnl numeric(20, 6) not null check (pnl >= -margin),
  reason text not null check (reason in ('manual', 'stop_loss', 'take_profit', 'stop_out')),
  price_check_id bigint references public.house_price_checks (id),
  transaction_id bigint references public.ledger_transactions (id),
  request_id uuid unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.house_position_closes enable row level security;
create index house_position_closes_position on public.house_position_closes (position_id);

-- The terms of a position never change; a closed one stays closed; it only shrinks.
create function private.guard_house_position()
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
      new.max_deviation_percent, new.open_check_id, new.request_id, new.opened_at)
    is distinct from
     (old.user_id, old.symbol, old.side, old.leverage, old.initial_margin, old.entry_price,
      old.spread_percent, old.stop_out_percent, old.stop_out_price, old.shown_price,
      old.max_deviation_percent, old.open_check_id, old.request_id, old.opened_at)
  then
    raise exception 'The terms of a position never change' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' then
    raise exception 'A closed position stays closed' using errcode = 'restrict_violation';
  end if;
  if new.margin > old.margin or new.size > old.size then
    raise exception 'A position only shrinks' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.house_positions
  for each row execute function private.guard_house_position();
create trigger guard_truncate before truncate on public.house_positions
  for each statement execute function private.house_records_append_only();
create trigger append_only before update or delete on public.house_position_closes
  for each row execute function private.house_records_append_only();
create trigger append_only_truncate before truncate on public.house_position_closes
  for each statement execute function private.house_records_append_only();

-- Prices and results -----------------------------------------------------------------------

-- The price a side gets for the agreed price: buying pays half the spread more, selling gets
-- half the spread less.
create function private.house_side_price(p_mid numeric, p_spread numeric, p_buying boolean)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.round(
    case when p_buying then p_mid * (1 + p_spread / 200) else p_mid * (1 - p_spread / 200) end, 10);
$$;

-- The result of closing part of a position at a price received: rounded down at the sixth
-- decimal, so a profit rounds to less and a loss to more (D2), and never below the margin
-- of that part (no negative balance).
create function private.house_pnl(p_side text, p_entry numeric, p_exit numeric, p_size numeric, p_margin numeric)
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

-- Who may trade ----------------------------------------------------------------------------

-- What keeps a person from opening a position. Empty means they may.
create function private.house_ineligible(p_user uuid)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  identity public.kyc_submissions;
  quiz bigint;
  latest integer;
  min_age integer;
  allowed jsonb;
begin
  if not private.kyc_approved(p_user) then
    return query select 'kyc'::text;
  end if;
  select c.appropriateness_quiz into quiz from public.house_config c where c.id;
  if quiz is null or private.academy_quiz_passed_at(p_user, quiz) is null then
    return query select 'quiz'::text;
  end if;
  select pg_catalog.max(d.version) into latest from public.house_disclosures d;
  if latest is null
    or not exists (select 1 from public.house_acknowledgements a where a.user_id = p_user and a.version = latest)
  then
    return query select 'acknowledgement'::text;
  end if;

  select * into identity from public.kyc_submissions k
  where k.user_id = p_user and k.status = 'approved'
  order by k.reviewed_at desc, k.id desc
  limit 1;
  allowed := private.setting_value('house.allowed_countries');
  if identity.id is null or allowed is null or not (allowed ? identity.country) then
    return query select 'country'::text;
  end if;
  if private.setting_value('house.min_age') is not null then
    min_age := private.setting_numeric('house.min_age')::integer;
  end if;
  if identity.id is null or min_age is null
    or identity.birth_date + pg_catalog.make_interval(years => min_age)
       > (pg_catalog.now() at time zone 'UTC')::date
  then
    return query select 'age'::text;
  end if;
  if private.is_suspended(p_user) then
    return query select 'suspended'::text;
  end if;
end;
$$;

-- What is still missing before real money can be switched on: now also a published risk text.
create or replace function private.house_missing()
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  config public.house_config;
begin
  return query select 'setting:' || s from private.missing_settings('house_trading') s;
  if not exists (select 1 from public.house_instruments i where i.enabled) then
    return query select 'instrument'::text;
  end if;
  select * into config from public.house_config c where c.id;
  if config.second_source is null then
    return query select 'second_source'::text;
  end if;
  if config.appropriateness_quiz is null then
    return query select 'appropriateness_quiz'::text;
  end if;
  if not exists (select 1 from public.house_disclosures) then
    return query select 'disclosure'::text;
  end if;
end;
$$;

-- Why new positions are not taken now, or null when they are: real money off or not ready,
-- either kill switch, a maintenance window, or reduce-only for the instrument.
create function private.house_closed_reason(p_symbol text)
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
  if state.reduce_only or p_symbol = any (state.reduce_only_symbols) then
    return 'reduce_only';
  end if;
  return null;
end;
$$;

-- The owner's texts ------------------------------------------------------------------------

-- Publishes a new version of the risk acknowledgement. Everyone must accept it before their
-- next position. Needs house.manage and a fresh code. The same request publishes once.
create function public.admin_publish_house_disclosure(
  p_body_ar text,
  p_body_en text,
  p_reason text,
  p_request_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_version integer;
  done integer;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  select d.version into done from public.house_disclosures d where d.request_id = p_request_id;
  if found then
    return done;
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_ar, ''))) not between 20 and 20000
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_en, ''))) not between 20 and 20000
  then
    raise exception 'Each text needs 20 to 20000 characters, in Arabic and in English'
      using errcode = 'invalid_parameter_value', hint = 'bad_text';
  end if;
  lock table public.house_disclosures in exclusive mode;
  select coalesce(pg_catalog.max(d.version), 0) + 1 into next_version from public.house_disclosures d;
  if not private.house_record('disclosure_published', null,
    pg_catalog.jsonb_build_object('version', next_version), p_reason, p_request_id)
  then
    raise exception 'This request id was already used for something else' using errcode = 'PT409';
  end if;
  insert into public.house_disclosures (version, body_ar, body_en, published_by, request_id)
  values (next_version, pg_catalog.btrim(p_body_ar), pg_catalog.btrim(p_body_en), auth.uid(), p_request_id);
  perform private.audit('house.disclosure_published', 'house_disclosure', next_version::text, null,
    pg_catalog.jsonb_build_object('version', next_version), p_reason);
  return next_version;
end;
$$;

-- The person's side --------------------------------------------------------------------------

-- The latest risk text, and whether the caller accepted it. Empty before the first one.
create function public.get_house_disclosure()
returns table (version integer, body_ar text, body_en text, published_at timestamptz, accepted_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  select d.version, d.body_ar, d.body_en, d.published_at,
    (select a.accepted_at from public.house_acknowledgements a where a.user_id = me and a.version = d.version)
  from public.house_disclosures d
  order by d.version desc
  limit 1;
end;
$$;

-- Accepts a version of the risk text. Only the latest can be accepted; accepting twice
-- changes nothing.
create function public.accept_house_disclosure(p_version integer)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  accepted timestamptz;
begin
  if p_version is null or p_version is distinct from (select pg_catalog.max(d.version) from public.house_disclosures d) then
    raise exception 'Only the latest text can be accepted' using errcode = 'PT409', hint = 'not_latest';
  end if;
  insert into public.house_acknowledgements (user_id, version) values (me, p_version)
  on conflict (user_id, version) do nothing;
  select a.accepted_at into accepted from public.house_acknowledgements a
  where a.user_id = me and a.version = p_version;
  return accepted;
end;
$$;

-- What still keeps the caller from opening a position: kyc, quiz, acknowledgement, country,
-- age, suspended. Empty means they may, once trading is open.
create function public.get_my_house_eligibility()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select private.house_ineligible(private.require_user());
$$;

-- Changes the stop-loss and take-profit of the caller's open position; an empty text
-- removes one. Candles count again from now, so a level cannot be met by an earlier price.
create function public.set_my_house_position_levels(p_position bigint, p_stop_loss text, p_take_profit text)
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
  update public.house_positions q
  set stop_loss = new_stop_loss, take_profit = new_take_profit, levels_at = pg_catalog.now()
  where q.id = held.id;
end;
$$;

-- Opening ----------------------------------------------------------------------------------

-- Agrees the two sources' prices for an execution, or refuses with price_unavailable. The
-- check is stored as evidence and its id returned with the agreed price.
create function private.house_agreed_price(p_symbol text, p_prices jsonb, p_purpose text, out check_id bigint, out price numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  verdict public.house_price_checks;
begin
  verdict := private.house_check_prices(p_symbol, p_prices, p_purpose);
  if verdict.problem is not null then
    raise exception 'No agreed price right now; try again in a moment' using errcode = 'PT409',
      hint = 'price_unavailable', detail = verdict.problem;
  end if;
  check_id := private.house_save_check(verdict);
  price := verdict.agreed_price;
end;
$$;

-- Opens a market position at the agreed price of the two sources, which the house-trading
-- Edge Function read on the server. Called as service_role for the signed-in person the
-- function checked. The same request id returns the same position.
--   p_shown_price    the price the person's screen showed for this side (optional)
--   p_max_deviation  the largest deviation from it they accept, in percent (optional)
create function public.house_open_position(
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
  select pg_catalog.count(*), coalesce(pg_catalog.sum(q.margin), 0) into held_count, held_margin
  from public.house_positions q where q.user_id = p_user and q.status = 'open';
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

-- Closing ----------------------------------------------------------------------------------

-- Closes a percent of an open position at a price received (spread included). The position
-- row must already be locked by the caller. Returns the close's id.
--   margin back to available; a profit from house_reserve to available; a loss from
--   in_positions to house_reserve, at most the margin.
create function private.house_close_part(
  p_position public.house_positions,
  p_percent numeric,
  p_price numeric,
  p_reason text,
  p_request_id uuid,
  p_check_id bigint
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

  insert into public.house_position_closes (position_id, margin, size, price, pnl, reason, price_check_id, request_id)
  values (p_position.id, part_margin, part_size, p_price, part_pnl, p_reason, p_check_id, p_request_id)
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
  return close_id;
end;
$$;

-- Closes a percent (up to 100) of the person's open position at the agreed price of the
-- two sources, read on the server by the house-trading Edge Function. Called as
-- service_role. Works whatever the switches say. The same request id closes once.
create function public.house_close_position(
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
    p_request_id, agreed.check_id);
end;
$$;

-- For the Edge Functions -----------------------------------------------------------------

-- The second source the owner picked, for the house-trading Edge Function.
create function public.house_second_source()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.second_source from public.house_config c where c.id;
$$;

-- The engine also watches instruments that still have open positions after being closed
-- for new ones.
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
  order by i.symbol;
$$;

-- Checks -----------------------------------------------------------------------------------

-- What is wrong with personal positions; empty when all is well (rules 8.3).
create function private.house_problems()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('in_positions of %s does not match the margin of the open positions', a.owner_id)
  from public.ledger_accounts a
  where a.code = 'in_positions'
    and a.balance <> coalesce((select pg_catalog.sum(q.margin) from public.house_positions q
                               where q.user_id = a.owner_id and q.status = 'open'), 0)
  union all
  select pg_catalog.format('Position %s does not match its closes', q.id)
  from public.house_positions q
  where q.margin + coalesce((select pg_catalog.sum(c.margin) from public.house_position_closes c where c.position_id = q.id), 0)
        <> q.initial_margin
  union all
  select pg_catalog.format('Close %s has no ledger transaction', c.id)
  from public.house_position_closes c where c.transaction_id is null
  union all
  select pg_catalog.format('Available of %s is below zero', a.owner_id)
  from public.ledger_accounts a where a.code = 'available' and a.balance < 0;
$$;

-- Grants -----------------------------------------------------------------------------------

revoke all on function private.house_records_append_only() from public, anon, authenticated, service_role;
revoke all on function private.guard_house_position() from public, anon, authenticated, service_role;
revoke all on function private.house_side_price(numeric, numeric, boolean) from public, anon, authenticated, service_role;
revoke all on function private.house_pnl(text, numeric, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.house_ineligible(uuid) from public, anon, authenticated, service_role;
revoke all on function private.house_missing() from public, anon, authenticated, service_role;
revoke all on function private.house_closed_reason(text) from public, anon, authenticated, service_role;
revoke all on function private.house_agreed_price(text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.house_close_part(public.house_positions, numeric, numeric, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.house_problems() from public, anon, authenticated, service_role;
revoke all on function public.admin_publish_house_disclosure(text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_house_disclosure() from public, anon, authenticated, service_role;
revoke all on function public.accept_house_disclosure(integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_house_eligibility() from public, anon, authenticated, service_role;
revoke all on function public.set_my_house_position_levels(bigint, text, text) from public, anon, authenticated, service_role;
revoke all on function public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.house_close_position(uuid, bigint, text, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.house_second_source() from public, anon, authenticated, service_role;
revoke all on function public.house_market_symbols() from public, anon, authenticated, service_role;
grant execute on function public.admin_publish_house_disclosure(text, text, text, uuid) to authenticated;
grant execute on function public.get_house_disclosure() to authenticated;
grant execute on function public.accept_house_disclosure(integer) to authenticated;
grant execute on function public.get_my_house_eligibility() to authenticated;
grant execute on function public.set_my_house_position_levels(bigint, text, text) to authenticated;
-- The Edge Functions only: they bring the prices, which a person must never choose.
grant execute on function public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid) to service_role;
grant execute on function public.house_close_position(uuid, bigint, text, jsonb, uuid) to service_role;
grant execute on function public.house_second_source() to service_role;
grant execute on function public.house_market_symbols() to service_role;
