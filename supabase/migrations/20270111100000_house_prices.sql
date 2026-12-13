-- Redesign step 5b-2: the two-source price guard for personal trading with real money
-- (docs/rules/counterparty-trading.md, 3.3 to 3.5). No user money moves here.
--
-- Rules approved by the owner (2026-12-11):
-- 1. Two independent sources: Binance and the second source the owner picked (OKX or
--    Coinbase, V17). Prices never come from the browser: the Edge Functions read them on the
--    server and pass each price with the time the exchange stamped on it.
-- 2. The agreed price is the mean of the two, only when each is no older than V16 seconds
--    (and no further in the future either: a clock that far off is not trusted) and the two
--    differ by no more than V15% of their mean. A single source is never used alone.
-- 3. Every execution stores both sources' prices and times as evidence (house_price_checks),
--    written once and never changed.
-- 4. Every outage is logged (house_outages). The owner is alerted once an outage has lasted
--    house.outage_alert_minutes. The rules say "a set time" without naming a value, so it is
--    one more empty setting the owner fills, like every other value.
-- 5. The minute engine (Edge Function house-market) records both prices for each instrument
--    every minute; part 5b-4 adds the one-minute candles that fill levels.

-- Settings -------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('house.outage_alert_minutes', 'house', 'integer', 'count', 1, 1440, false, false,
    'The owner is alerted when the two price sources have been unusable for this many minutes.');

insert into public.feature_requirements (feature, setting_key) values
  ('house_trading', 'house.outage_alert_minutes');

-- Evidence ------------------------------------------------------------------------------

-- Each check of the two prices that an execution used. Written once, never changed.
create table public.house_price_checks (
  id bigint generated always as identity primary key,
  symbol text not null references public.house_instruments (symbol),
  purpose text not null check (purpose in ('open', 'close', 'engine')),
  primary_price numeric(30, 10) check (primary_price > 0),
  primary_at timestamptz,
  second_source text check (second_source in ('okx', 'coinbase')),
  second_price numeric(30, 10) check (second_price > 0),
  second_at timestamptz,
  checked_at timestamptz not null default pg_catalog.now(),
  max_age_seconds integer,
  tolerance_percent numeric(20, 6),
  -- The mean, when both were fresh and agreed.
  agreed_price numeric(30, 10) check (agreed_price > 0),
  problem text check (problem in ('no_second_source', 'source_missing', 'stale', 'disagree')),
  check ((agreed_price is null) <> (problem is null))
);
alter table public.house_price_checks enable row level security;
create index house_price_checks_symbol on public.house_price_checks (symbol, checked_at desc);

create function private.house_history_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.house_price_checks
  for each row execute function private.house_history_append_only();
create trigger append_only_truncate before truncate on public.house_price_checks
  for each statement execute function private.house_history_append_only();

-- The latest state of each instrument's two prices, as the minute engine last saw them.
create table public.house_markets (
  symbol text primary key references public.house_instruments (symbol),
  agreed_price numeric(30, 10) check (agreed_price > 0),
  agreed_at timestamptz,
  primary_price numeric(30, 10),
  primary_at timestamptz,
  second_source text,
  second_price numeric(30, 10),
  second_at timestamptz,
  problem text check (problem in ('no_second_source', 'source_missing', 'stale', 'disagree')),
  checked_at timestamptz not null
);
alter table public.house_markets enable row level security;

-- Each stretch of time the two sources could not be used together, per instrument.
create table public.house_outages (
  id bigint generated always as identity primary key,
  symbol text not null references public.house_instruments (symbol),
  problem text not null check (problem in ('no_second_source', 'source_missing', 'stale', 'disagree')),
  started_at timestamptz not null default pg_catalog.now(),
  ended_at timestamptz,
  alerted_at timestamptz,
  check (ended_at is null or ended_at >= started_at)
);
alter table public.house_outages enable row level security;
create unique index house_outages_open on public.house_outages (symbol) where ended_at is null;

-- An outage only ends, and is only alerted, once; nothing else about it changes.
create function private.guard_house_outage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'Outages are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.symbol, new.problem, new.started_at) is distinct from (old.id, old.symbol, old.problem, old.started_at)
    or (old.ended_at is not null and new.ended_at is distinct from old.ended_at)
    or (old.alerted_at is not null and new.alerted_at is distinct from old.alerted_at)
  then
    raise exception 'An outage only ends, and is only alerted, once' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.house_outages
  for each row execute function private.guard_house_outage();
create trigger guard_truncate before truncate on public.house_outages
  for each statement execute function private.guard_house_outage();

-- The check ------------------------------------------------------------------------------

-- Judges the two prices of p_symbol. p_prices is
--   {"binance": {"price": "97123.45", "at": <ms>}, "<second source>": {...}}
-- with one entry per source that answered. Returns the verdict as an unsaved evidence row:
-- the mean when both are fresh and agree, otherwise the problem. Malformed input raises.
create function private.house_check_prices(p_symbol text, p_prices jsonb, p_purpose text)
returns public.house_price_checks
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  verdict public.house_price_checks;
  max_age integer;
  tolerance numeric;
  second_name text;
  primary_entry jsonb;
  second_entry jsonb;
  primary_age numeric;
  second_age numeric;
  spread numeric;
begin
  if not exists (select 1 from public.house_instruments i where i.symbol = p_symbol) then
    raise exception 'Unknown instrument: %', p_symbol using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.jsonb_typeof(p_prices) is distinct from 'object' then
    raise exception 'The prices must be an object by source' using errcode = 'invalid_parameter_value';
  end if;
  if private.setting_value('house.price_max_age_seconds') is null
    or private.setting_value('house.price_tolerance_percent') is null
  then
    raise exception 'The price limits are not set yet' using errcode = 'PT503', hint = 'not_ready';
  end if;
  max_age := private.setting_numeric('house.price_max_age_seconds')::integer;
  tolerance := private.setting_numeric('house.price_tolerance_percent');
  select c.second_source into second_name from public.house_config c where c.id;

  verdict.symbol := p_symbol;
  verdict.purpose := p_purpose;
  verdict.second_source := second_name;
  verdict.checked_at := pg_catalog.now();
  verdict.max_age_seconds := max_age;
  verdict.tolerance_percent := tolerance;

  primary_entry := p_prices -> 'binance';
  if primary_entry is not null then
    if pg_catalog.jsonb_typeof(primary_entry -> 'at') is distinct from 'number' then
      raise exception 'Each source needs a time in milliseconds' using errcode = 'invalid_parameter_value';
    end if;
    verdict.primary_price := private.parse_price(primary_entry ->> 'price', 'Binance''s price');
    verdict.primary_at := pg_catalog.to_timestamp((primary_entry ->> 'at')::numeric / 1000);
  end if;
  if second_name is not null then
    second_entry := p_prices -> second_name;
    if second_entry is not null then
      if pg_catalog.jsonb_typeof(second_entry -> 'at') is distinct from 'number' then
        raise exception 'Each source needs a time in milliseconds' using errcode = 'invalid_parameter_value';
      end if;
      verdict.second_price := private.parse_price(second_entry ->> 'price', 'The second source''s price');
      verdict.second_at := pg_catalog.to_timestamp((second_entry ->> 'at')::numeric / 1000);
    end if;
  end if;

  if second_name is null then
    verdict.problem := 'no_second_source';
    return verdict;
  end if;
  if verdict.primary_price is null or verdict.second_price is null then
    verdict.problem := 'source_missing';
    return verdict;
  end if;
  primary_age := pg_catalog.abs(extract(epoch from verdict.checked_at - verdict.primary_at));
  second_age := pg_catalog.abs(extract(epoch from verdict.checked_at - verdict.second_at));
  if primary_age > max_age or second_age > max_age then
    verdict.problem := 'stale';
    return verdict;
  end if;
  spread := pg_catalog.abs(verdict.primary_price - verdict.second_price) * 200
    / (verdict.primary_price + verdict.second_price);
  if spread > tolerance then
    verdict.problem := 'disagree';
    return verdict;
  end if;
  verdict.agreed_price := pg_catalog.round((verdict.primary_price + verdict.second_price) / 2, 10);
  return verdict;
end;
$$;

-- Stores a verdict as evidence and returns its id.
create function private.house_save_check(p_verdict public.house_price_checks)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
begin
  insert into public.house_price_checks (
    symbol, purpose, primary_price, primary_at, second_source, second_price, second_at,
    checked_at, max_age_seconds, tolerance_percent, agreed_price, problem
  ) values (
    p_verdict.symbol, p_verdict.purpose, p_verdict.primary_price, p_verdict.primary_at,
    p_verdict.second_source, p_verdict.second_price, p_verdict.second_at, p_verdict.checked_at,
    p_verdict.max_age_seconds, p_verdict.tolerance_percent, p_verdict.agreed_price, p_verdict.problem
  )
  returning id into new_id;
  return new_id;
end;
$$;

-- Who is alerted about the house: every holder of house.manage.
create function private.house_admins()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct ur.user_id
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.roles r on r.key = ur.role_key and r.is_active
  where rp.permission_key = 'house.manage'
$$;

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('admin.house_outage', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- The minute engine ----------------------------------------------------------------------

-- The instruments the engine watches, with the second source to read. Called by the
-- house-market Edge Function as service_role. Part 5b-3 adds instruments with open positions.
create function public.house_market_symbols()
returns table (symbol text, second_source text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.symbol, (select c.second_source from public.house_config c where c.id)
  from public.house_instruments i
  where i.enabled
  order by i.symbol;
$$;

-- Records the two prices the engine read for one instrument: the latest state, and the
-- outage log. Alerts the owner once an outage has lasted house.outage_alert_minutes.
-- Returns 'ok' or the problem. Called by the house-market Edge Function as service_role.
create function public.house_record_prices(p_symbol text, p_prices jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  verdict public.house_price_checks;
  outage public.house_outages;
  alert_after numeric;
begin
  if private.setting_value('house.outage_alert_minutes') is not null then
    alert_after := private.setting_numeric('house.outage_alert_minutes');
  end if;
  verdict := private.house_check_prices(p_symbol, p_prices, 'engine');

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

-- The engine's schedule ------------------------------------------------------------------

-- Calls the house-market Edge Function every minute, with a token both sides know. The
-- address and the token are read from Vault, where the owner stores them:
--   house_market_url    https://<project>.supabase.co/functions/v1/house-market
--   house_market_token  the same value as the function's HOUSE_MARKET_TOKEN secret
-- Until both exist, each run does nothing, so a project without them (local, CI) is safe.
create function private.run_house_market()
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
      into url using 'house_market_url';
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into token using 'house_market_token';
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

-- Grants ---------------------------------------------------------------------------------

revoke all on function private.house_history_append_only() from public, anon, authenticated, service_role;
revoke all on function private.guard_house_outage() from public, anon, authenticated, service_role;
revoke all on function private.house_check_prices(text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function private.house_save_check(public.house_price_checks) from public, anon, authenticated, service_role;
revoke all on function private.house_admins() from public, anon, authenticated, service_role;
revoke all on function private.run_house_market() from public, anon, authenticated, service_role;
revoke all on function public.house_market_symbols() from public, anon, authenticated, service_role;
revoke all on function public.house_record_prices(text, jsonb) from public, anon, authenticated, service_role;
-- The house-market Edge Function only: it brings the prices, which a person must never choose.
grant execute on function public.house_market_symbols() to service_role;
grant execute on function public.house_record_prices(text, jsonb) to service_role;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('house-market', '* * * * *', 'select private.run_house_market()');
  end if;
end;
$$;
