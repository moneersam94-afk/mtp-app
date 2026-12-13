-- Redesign step 5b-1: the foundation of personal trading with real money, the house as
-- counterparty. The rules are docs/rules/counterparty-trading.md (Arabic, the reference) and
-- its English copy. This part moves no user money: it adds the accounts, the values the
-- owner fills in from the admin panel, the house's switches and the funding of the reserve.
-- Positions, prices and the engine come in the later parts (5b-2 to 5b-5).
--
-- Decisions approved by the owner (2026-12-11):
-- 1. Two new ledger accounts. `in_positions`, per user: the margin of open personal positions
--    and pending orders, separate from `in_trades` (managed trades). `house_reserve`, for the
--    platform: users' profits in personal trading are paid from it and their losses go to it.
--    It may go below zero, because a close never fails for lack of reserve (rules 7.4); the
--    5b kill switch and the owner's top-up handle that case.
-- 2. The reserve is funded from `owner_capital` by a recorded transaction with a reason, an
--    idempotency key and an audit entry. The owner chose (answer to question 2, option c)
--    that `owner_capital` may go below zero, as it does for the marketing budget: no capital
--    deposit has to be proven first. The daily segregation check (part 5b-6) is then the
--    guard that shows when users' money covers the house's obligations.
-- 3. Every value (V1 to V21, and the allowed countries and minimum age) is the owner's to set
--    and starts empty. Real money stays off until every value exists and the owner turns on
--    the master switch: the owner alone, with a fresh two-factor code and a reason, audited.
-- 4. 5b has its own kill switch; the global risk.kill_switch also stops it (checked by the
--    later parts). It cannot be turned off while the reserve is below zero.
-- 5. Maintenance windows (V19) are scheduled in UTC from the admin panel.
-- 6. Real and demo stay fully separate: nothing here reads or writes a demo table.

-- Ledger ---------------------------------------------------------------------------------

alter table public.ledger_accounts drop constraint ledger_accounts_chart;
alter table public.ledger_accounts add constraint ledger_accounts_chart check (
  case
    when code in ('available', 'in_trades', 'pending_withdrawal', 'pending_rewards', 'in_positions')
      then owner_id is not null and kind = 'liability' and non_negative
    when code = 'platform_revenue' then owner_id is null and kind = 'revenue' and not non_negative
    when code = 'marketing_budget' then owner_id is null and kind = 'equity' and non_negative
    when code = 'owner_capital' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'house_reserve' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'rounding' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'gateway_fees' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'correction_losses' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'pending_deposits' then owner_id is null and kind = 'liability' and non_negative
    when code in ('trading_account', 'payout_wallet') or code ~ '^custody:[a-z][a-z0-9_]*$'
      then owner_id is null and kind = 'asset' and not non_negative
    else false
  end
);

insert into public.ledger_accounts (code, kind, non_negative) values ('house_reserve', 'equity', false);

-- Every account now gets five balances when its profile is created.
create or replace function private.create_user_ledger_accounts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ledger_accounts (code, owner_id, kind, non_negative)
  select code, new.id, 'liability', true
  from unnest(array['available', 'in_trades', 'pending_withdrawal', 'pending_rewards', 'in_positions']) as code;
  return null;
end;
$$;

insert into public.ledger_accounts (code, owner_id, kind, non_negative)
select 'in_positions', p.id, 'liability', true
from public.profiles p
where not exists (
  select 1 from public.ledger_accounts a where a.owner_id = p.id and a.code = 'in_positions'
);

-- New categories: margin locked and returned (position), the result of a position
-- (position_result), and the house's own movements (house).
alter table public.ledger_transaction_types drop constraint ledger_transaction_types_category;
alter table public.ledger_transaction_types add constraint ledger_transaction_types_category check (category in (
  'deposit', 'withdrawal', 'withdrawal_fee', 'trade', 'trade_result', 'performance_fee',
  'referral_reward_gen1', 'referral_reward_gen2', 'joining_reward', 'challenge_reward',
  'correction', 'platform', 'position', 'position_result', 'house'
));

insert into public.ledger_transaction_types (key, description, category) values
  ('house_funding', 'Owner capital set aside in the house reserve for personal trading.', 'house');

-- The caller's balances now include the margin held by personal positions, and so does the
-- total.
drop function public.get_my_balances();
create function public.get_my_balances()
returns table (
  available text,
  in_trades text,
  in_positions text,
  pending_withdrawal text,
  pending_rewards text,
  total text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select
    b.available::text, b.in_trades::text, b.in_positions::text, b.pending_withdrawal::text,
    b.pending_rewards::text,
    (b.available + b.in_trades + b.in_positions + b.pending_withdrawal)::numeric(20, 6)::text
  from (
    select
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'available'), 0)::numeric(20, 6) as available,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_trades'), 0)::numeric(20, 6) as in_trades,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_positions'), 0)::numeric(20, 6) as in_positions,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_withdrawal'), 0)::numeric(20, 6) as pending_withdrawal,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_rewards'), 0)::numeric(20, 6) as pending_rewards
    from public.ledger_accounts a
    where a.owner_id = me
  ) b;
end;
$$;

-- Settings -------------------------------------------------------------------------------

-- Every value starts empty: the codes in brackets are those of the rules document, 15.1.
insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('house.stop_out_percent', 'house', 'decimal', 'percent', 0, 99, false, false,
    '[V5] A personal position closes when what is left of its margin falls to this percent.'),
  ('house.margin_call_percent', 'house', 'decimal', 'percent', 0.01, 100, false, false,
    '[V6] The owner of a position is warned when its loss reaches this percent of its margin.'),
  ('house.max_open_items', 'house', 'integer', 'count', 1, null, false, false,
    '[V7] The most open personal positions plus pending orders one person may have.'),
  ('house.pending_order_days', 'house', 'integer', 'count', 1, null, true, false,
    '[V8] How many days a pending order waits; unlimited keeps it until cancelled.'),
  ('house.max_user_margin', 'house', 'decimal', 'usdt', 0.000001, null, false, false,
    '[V9] The most margin one person may hold in open positions and pending orders together.'),
  ('house.total_exposure_cap', 'house', 'decimal', 'usdt', 0.000001, null, false, false,
    '[V11] The cap on the house''s total net exposure across instruments.'),
  ('house.warning_percent', 'house', 'decimal', 'percent', 0.01, 100, false, false,
    '[V13] The owner is alerted when a cap or the free reserve is used up to this percent.'),
  ('house.stress_move_percent', 'house', 'decimal', 'percent', 0.01, 100, false, false,
    '[V14] The price move against the house assumed by the solvency check before each opening.'),
  ('house.price_tolerance_percent', 'house', 'decimal', 'percent', 0.000001, 100, false, false,
    '[V15] The most the two price sources may differ for their mean to be used.'),
  ('house.price_max_age_seconds', 'house', 'integer', 'count', 1, 3600, false, false,
    '[V16] The oldest a source''s price may be, in seconds, to be used.'),
  ('house.correction_window', 'house', 'duration', null, null, null, false, false,
    '[V18] How long after an execution a proven wrong price may still be corrected.'),
  ('house.max_deviation_percent', 'house', 'decimal', 'percent', 0, 100, true, false,
    '[V20] The default largest move from the shown price a market order accepts; unlimited means none.'),
  ('house.losing_share_period', 'house', 'duration', null, null, null, false, false,
    '[V21] How often the share of losing accounts is published.'),
  ('house.allowed_countries', 'house', 'country_list', null, null, null, false, false,
    '[L2] The countries of residence allowed to trade personally with real money.'),
  ('house.min_age', 'house', 'integer', 'count', 1, 150, false, false,
    '[L3] The minimum age, in years, to trade personally with real money.');

insert into public.feature_requirements (feature, setting_key)
select 'house_trading', s.key from public.settings s where s.category = 'house';

-- Who may manage the house. The master switch also needs the owner role itself.
insert into public.permissions (key, description) values
  ('house.manage', 'Manage personal trading with real money: values, reserve, switches. Needs a fresh two-factor code.');

-- Instruments ----------------------------------------------------------------------------

-- The owner's values per instrument. Empty until set; an instrument opens only when it is
-- switched on with every value. Positions keep the terms they opened with.
create table public.house_instruments (
  symbol text primary key references public.instruments (key)
    check (symbol in ('BTC/USDT', 'ETH/USDT')),
  enabled boolean not null default false,
  -- [V1]
  max_leverage integer check (max_leverage between 1 and 1000),
  -- [V2] The whole spread as a percent of the price; each side pays half.
  spread_percent numeric(7, 4) check (spread_percent >= 0 and spread_percent < 10),
  -- [V3] and [V4]
  min_margin numeric(20, 6) check (min_margin > 0),
  max_margin numeric(20, 6) check (max_margin > 0),
  -- [V10] The cap on the house's net exposure on this instrument, in USDT.
  exposure_cap numeric(20, 6) check (exposure_cap > 0),
  request_id uuid unique,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now(),
  check (min_margin is null or max_margin is null or min_margin <= max_margin),
  check (not enabled or (max_leverage is not null and spread_percent is not null
    and min_margin is not null and max_margin is not null and exposure_cap is not null))
);
alter table public.house_instruments enable row level security;

insert into public.house_instruments (symbol) values ('BTC/USDT'), ('ETH/USDT');

create trigger audit after insert or update or delete on public.house_instruments
  for each row execute function private.audit_row_change('symbol');

-- Choices that are not numbers -----------------------------------------------------------

-- One row. [V17] the second price source, picked among the sources that have code (5b-2);
-- the appropriateness test, an academy quiz the owner picks (answer to question 4).
create table public.house_config (
  id boolean primary key default true check (id),
  second_source text check (second_source in ('okx', 'coinbase')),
  appropriateness_quiz bigint references public.academy_quizzes (id),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.house_config enable row level security;

insert into public.house_config (id) values (true);

create trigger audit after insert or update or delete on public.house_config
  for each row execute function private.audit_row_change('id');

-- Switches -------------------------------------------------------------------------------

-- One row. Real money stays off until the owner turns the master switch on. The kill switch
-- stops new positions and pending orders. Reduce-only allows only what lowers the house's
-- exposure, overall or per instrument; the engine sets it (5b-5).
create table public.house_state (
  id boolean primary key default true check (id),
  master_on boolean not null default false,
  kill_on boolean not null default false,
  reduce_only boolean not null default false,
  reduce_only_symbols text[] not null default '{}',
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.house_state enable row level security;

insert into public.house_state (id) values (true);

create trigger audit after insert or update or delete on public.house_state
  for each row execute function private.audit_row_change('id');

-- Every action on the house, by the owner or by the engine (actor empty), once per request.
create table public.house_actions (
  id bigint generated always as identity primary key,
  action text not null check (action in (
    'master_on', 'master_off', 'kill_on', 'kill_off', 'reduce_only_on', 'reduce_only_off',
    'reserve_funded', 'instrument_set', 'config_set', 'maintenance_added', 'maintenance_cancelled'
  )),
  symbol text references public.house_instruments (symbol),
  detail jsonb not null default '{}',
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  actor uuid references auth.users (id),
  request_id uuid unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.house_actions enable row level security;
create index house_actions_created on public.house_actions (created_at desc);

create function private.house_actions_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'house_actions is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.house_actions
  for each row execute function private.house_actions_append_only();
create trigger append_only_truncate before truncate on public.house_actions
  for each statement execute function private.house_actions_append_only();

-- Maintenance windows (V19) --------------------------------------------------------------

create table public.house_maintenance (
  id bigint generated always as identity primary key,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  cancelled_at timestamptz,
  cancel_reason text,
  check (ends_at > starts_at),
  check ((cancelled_at is null) = (cancel_reason is null))
);
alter table public.house_maintenance enable row level security;
create index house_maintenance_ends on public.house_maintenance (ends_at) where cancelled_at is null;

-- A window's times never change; it can only be cancelled, once.
create function private.guard_house_maintenance()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'Maintenance windows are never deleted; cancel one instead' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.starts_at, new.ends_at, new.reason, new.created_by, new.created_at)
    is distinct from (old.id, old.starts_at, old.ends_at, old.reason, old.created_by, old.created_at)
    or old.cancelled_at is not null
  then
    raise exception 'A maintenance window can only be cancelled, once' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.house_maintenance
  for each row execute function private.guard_house_maintenance();
create trigger guard_truncate before truncate on public.house_maintenance
  for each statement execute function private.guard_house_maintenance();

create trigger audit after insert or update on public.house_maintenance
  for each row execute function private.audit_row_change('id');

-- Whether a maintenance window that was not cancelled covers the given time.
create function private.house_in_maintenance(p_at timestamptz default pg_catalog.now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.house_maintenance m
    where m.cancelled_at is null and m.starts_at <= p_at and m.ends_at > p_at
  );
$$;

-- Helpers --------------------------------------------------------------------------------

-- What is still missing before real money can be switched on. Empty means ready. Later parts
-- add their own conditions (the published disclosure texts, for example).
create function private.house_missing()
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
end;
$$;

-- Records an action once per request. Returns false when the request was already recorded,
-- with the same action; the same request id for a different action is refused.
create function private.house_record(
  p_action text,
  p_symbol text,
  p_detail jsonb,
  p_reason text,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.house_actions;
begin
  if p_request_id is not null then
    select * into seen from public.house_actions a where a.request_id = p_request_id;
    if found then
      if seen.action <> p_action or seen.symbol is distinct from p_symbol then
        raise exception 'This request id was already used for something else' using errcode = 'PT409';
      end if;
      return false;
    end if;
  end if;
  insert into public.house_actions (action, symbol, detail, reason, actor, request_id)
  values (p_action, p_symbol, coalesce(p_detail, '{}'), p_reason, auth.uid(), p_request_id);
  return true;
end;
$$;

-- Raises unless the caller holds house.manage with a fresh two-factor code, and checks the
-- reason and the request id.
create function private.house_admin_check(p_reason text, p_request_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('house.manage', true);
  perform private.require_reason(p_reason);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- The owner ------------------------------------------------------------------------------

-- Turns real money on or off. The owner alone, with a fresh two-factor code and a reason.
-- Turning it on needs every value and choice (private.house_missing() empty).
create function public.admin_set_house_master(p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text[];
begin
  perform private.house_admin_check(p_reason, p_request_id);
  if not exists (
    select 1 from public.user_roles ur
    join public.roles r on r.key = ur.role_key and r.is_active
    where ur.user_id = auth.uid() and ur.role_key = 'owner'
  ) then
    raise exception 'Only the owner can switch real money on or off'
      using errcode = 'insufficient_privilege', hint = 'owner_only';
  end if;
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.house_state s where s.id for update;
  if not private.house_record(case when p_on then 'master_on' else 'master_off' end, null,
    '{}', p_reason, p_request_id)
  then
    return;
  end if;

  if p_on then
    missing := array(select private.house_missing());
    if pg_catalog.cardinality(missing) > 0 then
      raise exception 'Real money cannot be switched on yet'
        using errcode = 'PT503', hint = 'missing',
          detail = 'Missing: ' || pg_catalog.array_to_string(missing, ', ');
    end if;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.house_state s set master_on = p_on, updated_at = pg_catalog.now() where s.id;
end;
$$;

-- The 5b kill switch, by an admin with house.manage. It cannot be turned off while the
-- reserve is below zero: the owner tops it up first (rules 7.4).
create function public.admin_set_house_kill(p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reserve numeric(20, 6);
begin
  perform private.house_admin_check(p_reason, p_request_id);
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.house_state s where s.id for update;
  if not private.house_record(case when p_on then 'kill_on' else 'kill_off' end, null,
    '{}', p_reason, p_request_id)
  then
    return;
  end if;

  if not p_on then
    select a.balance into reserve from public.ledger_accounts a
    where a.id = private.ledger_account('house_reserve');
    if reserve < 0 then
      raise exception 'The house reserve is below zero; top it up first'
        using errcode = 'PT409', hint = 'reserve_negative';
    end if;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.house_state s set kill_on = p_on, updated_at = pg_catalog.now() where s.id;
end;
$$;

-- Sets one instrument's values. Switching it on needs every value; an empty text clears one.
create function public.admin_set_house_instrument(
  p_symbol text,
  p_enabled boolean,
  p_max_leverage text,
  p_spread_percent text,
  p_min_margin text,
  p_max_margin text,
  p_exposure_cap text,
  p_reason text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  leverage integer;
  spread numeric;
  min_amount numeric;
  max_amount numeric;
  cap numeric;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  if not exists (select 1 from public.house_instruments i where i.symbol = p_symbol) then
    raise exception 'No price source for this instrument yet' using errcode = 'invalid_parameter_value';
  end if;
  if nullif(p_max_leverage, '') is not null then
    if p_max_leverage !~ '^[1-9][0-9]{0,3}$' or p_max_leverage::integer > 1000 then
      raise exception 'The leverage is a whole number from 1 to 1000' using errcode = 'invalid_parameter_value';
    end if;
    leverage := p_max_leverage::integer;
  end if;
  if nullif(p_spread_percent, '') is not null then
    if p_spread_percent !~ '^(0|[1-9])(\.[0-9]{1,4})?$' then
      raise exception 'The spread is a percent below 10 with at most 4 decimals'
        using errcode = 'invalid_parameter_value';
    end if;
    spread := p_spread_percent::numeric;
  end if;
  if nullif(p_min_margin, '') is not null then
    min_amount := private.parse_positive(p_min_margin, 'The smallest margin', 6);
  end if;
  if nullif(p_max_margin, '') is not null then
    max_amount := private.parse_positive(p_max_margin, 'The largest margin', 6);
  end if;
  if nullif(p_exposure_cap, '') is not null then
    cap := private.parse_positive(p_exposure_cap, 'The exposure cap', 6);
  end if;

  if not private.house_record('instrument_set', p_symbol,
    pg_catalog.jsonb_build_object('enabled', coalesce(p_enabled, false), 'max_leverage', leverage,
      'spread_percent', spread::text, 'min_margin', min_amount::text, 'max_margin', max_amount::text,
      'exposure_cap', cap::text),
    p_reason, p_request_id)
  then
    return;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.house_instruments i
  set enabled = coalesce(p_enabled, false),
      max_leverage = leverage,
      spread_percent = spread,
      min_margin = min_amount,
      max_margin = max_amount,
      exposure_cap = cap,
      request_id = p_request_id,
      updated_by = auth.uid(),
      updated_at = pg_catalog.now()
  where i.symbol = p_symbol;
end;
$$;

-- Picks the second price source and the appropriateness test. An empty value clears one.
-- The test must be a published academy quiz.
create function public.admin_set_house_config(
  p_second_source text,
  p_appropriateness_quiz bigint,
  p_reason text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  source text := nullif(p_second_source, '');
begin
  perform private.house_admin_check(p_reason, p_request_id);
  if source is not null and source not in ('okx', 'coinbase') then
    raise exception 'Unknown price source: %', source using errcode = 'invalid_parameter_value';
  end if;
  if p_appropriateness_quiz is not null and not exists (
    select 1 from public.academy_quizzes q
    where q.id = p_appropriateness_quiz and q.published_at is not null
  ) then
    raise exception 'The appropriateness test must be a published academy quiz'
      using errcode = 'invalid_parameter_value', hint = 'quiz_not_published';
  end if;

  if not private.house_record('config_set', null,
    pg_catalog.jsonb_build_object('second_source', source, 'appropriateness_quiz', p_appropriateness_quiz),
    p_reason, p_request_id)
  then
    return;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.house_config c
  set second_source = source,
      appropriateness_quiz = p_appropriateness_quiz,
      updated_by = auth.uid(),
      updated_at = pg_catalog.now()
  where c.id;
end;
$$;

-- Moves owner capital into the house reserve. Recorded with its reason and an audit entry;
-- the same request id funds once. Owner capital may go below zero (owner's decision).
create function public.admin_fund_house_reserve(p_amount text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount numeric(20, 6);
  posted bigint;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  amount := private.parse_positive(p_amount, 'The amount', 6);

  posted := private.post_transaction('house_funding', 'house-funding:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('house_reserve'), 'amount', (-amount)::text)),
    p_reason, 'house_funding', p_request_id::text);

  if private.house_record('reserve_funded', null,
    pg_catalog.jsonb_build_object('amount', amount::text, 'transaction_id', posted), p_reason, p_request_id)
  then
    perform private.audit('house.reserve_funded', 'ledger_transaction', posted::text, null,
      pg_catalog.jsonb_build_object('amount', amount::text), p_reason);
  end if;
  return posted;
end;
$$;

-- Schedules a maintenance window (UTC). It cannot end in the past.
create function public.admin_add_house_maintenance(
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.house_actions;
  new_id bigint;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  select * into seen from public.house_actions a where a.request_id = p_request_id;
  if found and seen.action = 'maintenance_added' then
    return (seen.detail ->> 'id')::bigint;
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'A window ends after it starts' using errcode = 'invalid_parameter_value';
  end if;
  if p_ends_at <= pg_catalog.now() then
    raise exception 'A window cannot end in the past' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  insert into public.house_maintenance (starts_at, ends_at, reason, created_by)
  values (p_starts_at, p_ends_at, p_reason, auth.uid())
  returning id into new_id;
  perform private.house_record('maintenance_added', null,
    pg_catalog.jsonb_build_object('id', new_id, 'starts_at', p_starts_at, 'ends_at', p_ends_at),
    p_reason, p_request_id);
  return new_id;
end;
$$;

-- Cancels a maintenance window that has not ended.
create function public.admin_cancel_house_maintenance(p_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  window_row public.house_maintenance;
begin
  perform private.house_admin_check(p_reason, p_request_id);
  select * into window_row from public.house_maintenance m where m.id = p_id for update;
  if not found then
    raise exception 'No such maintenance window' using errcode = 'invalid_parameter_value';
  end if;
  if not private.house_record('maintenance_cancelled', null,
    pg_catalog.jsonb_build_object('id', p_id), p_reason, p_request_id)
  then
    return;
  end if;
  if window_row.cancelled_at is not null or window_row.ends_at <= pg_catalog.now() then
    raise exception 'This window is already over or cancelled' using errcode = 'PT409';
  end if;
  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.house_maintenance m
  set cancelled_at = pg_catalog.now(), cancel_reason = p_reason
  where m.id = p_id;
end;
$$;

-- Grants ---------------------------------------------------------------------------------

revoke all on function private.house_actions_append_only() from public, anon, authenticated, service_role;
revoke all on function private.guard_house_maintenance() from public, anon, authenticated, service_role;
revoke all on function private.house_in_maintenance(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.house_missing() from public, anon, authenticated, service_role;
revoke all on function private.house_record(text, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.house_admin_check(text, uuid) from public, anon, authenticated, service_role;

revoke all on function public.get_my_balances() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_house_master(boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_house_kill(boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_house_instrument(text, boolean, text, text, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_house_config(text, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_fund_house_reserve(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_add_house_maintenance(timestamptz, timestamptz, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_cancel_house_maintenance(bigint, text, uuid) from public, anon, authenticated, service_role;

grant execute on function public.get_my_balances() to authenticated;
grant execute on function public.admin_set_house_master(boolean, text, uuid) to authenticated;
grant execute on function public.admin_set_house_kill(boolean, text, uuid) to authenticated;
grant execute on function public.admin_set_house_instrument(text, boolean, text, text, text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_set_house_config(text, bigint, text, uuid) to authenticated;
grant execute on function public.admin_fund_house_reserve(text, text, uuid) to authenticated;
grant execute on function public.admin_add_house_maintenance(timestamptz, timestamptz, text, uuid) to authenticated;
grant execute on function public.admin_cancel_house_maintenance(bigint, text, uuid) to authenticated;
