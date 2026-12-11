-- Redesign step 9a: the demo wallet and the manager's trades in demo. Virtual money only:
-- nothing here reads or writes a real ledger account, and no demo amount can ever become
-- real money. Decisions approved by the owner (2026-12-11):
-- 1. Every user gets a demo balance (demo.starting_balance) the first time they open the
--    demo space. They may reset it themselves, at most once per demo.reset_period.
--    A reset puts the free balance back to the starting balance; trades still running
--    carry on and their result lands in the new period. Every period stays in the history.
-- 2. Every managed trade shows in demo with the same code and entry window. Joining in
--    demo uses the trade's minimum and maximum per user, with no total cap and no weekly
--    quota. The result is the trade's real result in percent, less demo.performance_fee
--    fixed at joining (the highest level fee, so demo never looks better than real). A
--    cancelled trade gives the amount back; a corrected result corrects demo too.
-- 3. Demo has its own auto-participation, set apart from the real one.
-- 4. The "if it were real" summary opens once the admin sets how many trades it waits for
--    (demo.summary_after_trades), the real amount it imagines (demo.summary_amount) and its
--    risk note in both languages (site_texts 'demo.summary_note').
-- 5. All of this runs on the server: results by a job every minute, never from the browser.
--
-- The demo ledger is double-entry too: each row of demo_transactions moves the user's
-- free and in-trades balances against a virtual house, and the three always sum to zero.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('demo.summary_after_trades', 'demo', 'integer', 'count', 1, null, false, false,
    'Closed demo trades of the manager before the "if it were real" summary shows.'),
  ('demo.summary_amount', 'demo', 'decimal', 'usdt', 0.000001, null, false, false,
    'The real amount per trade that the "if it were real" summary imagines.');

insert into public.feature_requirements (feature, setting_key) values
  ('demo', 'demo.starting_balance'),
  ('demo', 'demo.reset_period'),
  ('demo', 'demo.performance_fee'),
  ('demo_summary', 'demo.summary_after_trades'),
  ('demo_summary', 'demo.summary_amount');

-- Texts the admin writes in both languages. A text never given keeps its feature closed.
create table public.site_texts (
  key text primary key check (key in ('demo.summary_note')),
  text_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(text_ar)) between 1 and 1000),
  text_en text not null check (pg_catalog.char_length(pg_catalog.btrim(text_en)) between 1 and 1000),
  request_id uuid not null unique,
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.site_texts enable row level security;

-- Tables --------------------------------------------------------------------------------

create table public.demo_accounts (
  user_id uuid primary key references public.profiles (id),
  available numeric(20, 6) not null check (available >= 0),
  in_trades numeric(20, 6) not null check (in_trades >= 0),
  -- The current period began at the first visit or at the last reset.
  period_started_at timestamptz not null,
  last_reset_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.demo_accounts enable row level security;

create table public.demo_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.demo_accounts (user_id),
  kind text not null check (kind in ('start', 'reset', 'join', 'refund', 'result', 'correction')),
  available_change numeric(20, 6) not null,
  in_trades_change numeric(20, 6) not null,
  -- The virtual house on the other side: what the demo creates or takes back.
  house_change numeric(20, 6) not null,
  participation_id bigint,
  -- The same event twice is posted once.
  dedupe_key text not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  check (available_change + in_trades_change + house_change = 0),
  check ((kind in ('start', 'reset')) = (participation_id is null))
);
alter table public.demo_transactions enable row level security;
create index demo_transactions_user on public.demo_transactions (user_id, id desc);

create table public.demo_participations (
  id bigint generated always as identity primary key,
  trade_id bigint not null references public.trades (id),
  user_id uuid not null references public.demo_accounts (user_id),
  amount numeric(20, 6) not null check (amount > 0),
  source text not null check (source in ('code', 'auto')),
  -- The request a code join came with: the same request returns the same participation.
  request_id uuid unique,
  -- demo.performance_fee when joining.
  fee_percent numeric(5, 2) not null check (fee_percent >= 0 and fee_percent <= 100),
  status text not null default 'active' check (status in ('active', 'refunded', 'closed')),
  -- The result in force, after any correction of the real trade.
  result_percent numeric(9, 4),
  profit numeric(20, 6),
  loss numeric(20, 6),
  fee numeric(20, 6),
  returned numeric(20, 6),
  joined_at timestamptz not null default pg_catalog.now(),
  settled_at timestamptz,
  unique (trade_id, user_id),
  check ((source = 'code') = (request_id is not null)),
  check ((status = 'closed') = (result_percent is not null and profit is not null and loss is not null
    and fee is not null and returned is not null)),
  check ((status = 'active') = (settled_at is null))
);
alter table public.demo_participations enable row level security;
create index demo_participations_user on public.demo_participations (user_id, joined_at desc);
create index demo_participations_active on public.demo_participations (trade_id) where status = 'active';

alter table public.demo_transactions
  add constraint demo_transactions_participation
  foreign key (participation_id) references public.demo_participations (id);

create table public.demo_auto_participation (
  user_id uuid primary key references public.demo_accounts (user_id),
  enabled boolean not null,
  percent numeric(5, 2) not null check (percent > 0 and percent <= 100),
  -- Null means every instrument.
  instruments text[],
  enabled_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  check (enabled = (enabled_at is not null))
);
alter table public.demo_auto_participation enable row level security;

-- Auto-participation runs once per trade.
create table public.demo_auto_runs (
  trade_id bigint primary key references public.trades (id),
  ran_at timestamptz not null default pg_catalog.now()
);
alter table public.demo_auto_runs enable row level security;

-- The demo history is append-only, like the real one.
create function private.demo_transactions_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'demo_transactions is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.demo_transactions
  for each row execute function private.demo_transactions_append_only();
create trigger append_only_truncate before truncate on public.demo_transactions
  for each statement execute function private.demo_transactions_append_only();

-- What a participation fixed when it was made never changes.
create function private.guard_demo_participation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.trade_id, new.user_id, new.amount, new.source, new.request_id, new.fee_percent, new.joined_at)
    is distinct from
     (old.trade_id, old.user_id, old.amount, old.source, old.request_id, old.fee_percent, old.joined_at)
  then
    raise exception 'The terms of a demo participation never change' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'active' and new.status <> old.status then
    raise exception 'A settled demo participation stays settled' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update on public.demo_participations
  for each row execute function private.guard_demo_participation();

-- Every admin change of a text is in the audit log.
create trigger audit after insert or update or delete on public.site_texts
  for each row execute function private.audit_row_change('key');

-- Notifications of the demo space; the person may mute them.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('demo.auto_joined', 'demo', false, true),
  ('demo.auto_skipped', 'demo', false, true),
  ('demo.trade_closed', 'demo', false, true),
  ('demo.trade_cancelled', 'demo', false, true);
alter table public.notification_events enable trigger guard;

-- The ledger ------------------------------------------------------------------------------

-- Posts one movement and updates the balances in the same transaction. Returns null when
-- the same event was already posted.
create function private.demo_post(
  p_user uuid,
  p_kind text,
  p_available numeric,
  p_in_trades numeric,
  p_participation bigint,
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
    user_id, kind, available_change, in_trades_change, house_change, participation_id, dedupe_key
  ) values (
    p_user, p_kind, p_available, p_in_trades, -(p_available + p_in_trades), p_participation, p_dedupe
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

-- The user's demo account, locked, made with the starting balance on the first visit.
create function private.demo_account(p_user uuid)
returns public.demo_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts;
begin
  perform private.require_feature('demo');
  select * into account from public.demo_accounts a where a.user_id = p_user for update;
  if not found then
    insert into public.demo_accounts (user_id, available, in_trades, period_started_at)
    values (p_user, 0, 0, pg_catalog.now())
    on conflict (user_id) do nothing;
    perform private.demo_post(p_user, 'start', private.setting_numeric('demo.starting_balance'), 0, null,
      'demo-start:' || p_user::text);
    select * into account from public.demo_accounts a where a.user_id = p_user for update;
  end if;
  return account;
end;
$$;

-- What the demo balances owe to their history. Empty when everything agrees.
create function private.demo_problems()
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
  select pg_catalog.format('Demo in-trades of %s do not match the running participations', a.user_id)
  from public.demo_accounts a
  where a.in_trades <> coalesce((select sum(p.amount) from public.demo_participations p
                                 where p.user_id = a.user_id and p.status = 'active'), 0);
$$;

-- The wallet ------------------------------------------------------------------------------

create function private.demo_next_reset(account public.demo_accounts)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(account.last_reset_at, account.created_at) + private.setting_duration('demo.reset_period');
$$;

-- The caller's demo balances. Opens the account on the first visit.
create function public.get_my_demo_wallet()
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
                where x.user_id = account.user_id and x.kind in ('result', 'correction')
                  and x.created_at >= account.period_started_at), 0)::numeric(20, 6)::text,
      private.demo_next_reset(account),
      private.setting_numeric('demo.performance_fee')::text;
end;
$$;

-- Puts the free balance back to the starting balance. Trades still running carry on.
create function public.reset_my_demo(p_request_id uuid)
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
  perform private.demo_post(me, 'reset',
    private.setting_numeric('demo.starting_balance') - account.available, 0, null, dedupe);
  update public.demo_accounts a
  set period_started_at = pg_catalog.now(), last_reset_at = pg_catalog.now()
  where a.user_id = me;
end;
$$;

-- The caller's demo movements, newest first, a page at a time.
create function public.get_my_demo_history(p_limit integer, p_before bigint default null)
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
      t.instrument, t.code, x.created_at
    from public.demo_transactions x
    left join public.demo_participations p on p.id = x.participation_id
    left join public.trades t on t.id = p.trade_id
    where x.user_id = me and (p_before is null or x.id < p_before)
    order by x.id desc
    limit p_limit;
end;
$$;

-- The manager's trades in demo ----------------------------------------------------------------

-- Joins a trade in demo after every check. The user's demo account is locked first.
create function private.demo_join_as(
  p_trade_id bigint,
  p_user uuid,
  p_amount numeric,
  p_source text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(p_user);
  trade public.trades;
  existing public.demo_participations;
  participation_id bigint;
begin
  select * into trade from public.trades t where t.id = p_trade_id;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;

  select * into existing from public.demo_participations p
  where p.trade_id = trade.id and p.user_id = p_user;
  if found then
    if p_request_id is not null and existing.request_id = p_request_id then
      return existing.id;
    end if;
    raise exception 'You already joined this trade in demo' using errcode = 'PT409', hint = 'already_joined';
  end if;

  if trade.status <> 'open' or pg_catalog.now() >= trade.entry_closes_at then
    raise exception 'Entry to this trade is closed' using errcode = 'PT409', hint = 'entry_closed';
  end if;
  if pg_catalog.now() < trade.entry_opens_at then
    raise exception 'Entry to this trade has not opened yet' using errcode = 'PT409', hint = 'not_open_yet';
  end if;
  if p_amount < trade.min_per_user then
    raise exception 'The amount is below this trade''s minimum (%)', trade.min_per_user
      using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;
  if p_amount > least(trade.max_per_user, account.available) then
    raise exception 'The most you can put into this trade now is %', least(trade.max_per_user, account.available)
      using errcode = 'PT409', hint = 'above_allowed';
  end if;

  insert into public.demo_participations (trade_id, user_id, amount, source, request_id, fee_percent)
  values (trade.id, p_user, p_amount, p_source, p_request_id, private.setting_numeric('demo.performance_fee'))
  returning id into participation_id;
  perform private.demo_post(p_user, 'join', -p_amount, p_amount, participation_id,
    'demo-join:' || participation_id::text);
  return participation_id;
end;
$$;

-- Joins in demo the open trade a code names. Returns the participation's id, or null when
-- no open trade has this code (the wrong code counts, as in real). The same request id
-- returns the same participation.
create function public.join_demo_trade(p_code text, p_amount text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  seen public.demo_participations;
  trade public.trades;
  amount numeric(20, 6);
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.demo_participations p where p.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('demo');
  amount := private.parse_positive(p_amount, 'The amount', 6);
  trade := private.trade_for_code(me, p_code);
  if trade.id is null then
    return null;
  end if;
  return private.demo_join_as(trade.id, me, amount, 'code', p_request_id);
end;
$$;

-- Trades whose entry is open or about to open, newest first, with what the caller put in
-- demo or may still put in.
create function public.get_demo_trade_cards()
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  note_ar text,
  note_en text,
  my_amount text,
  my_allowed text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(private.require_user());
begin
  return query
    select t.id, t.instrument, t.code, private.trade_phase(t), t.entry_opens_at, t.entry_closes_at,
      t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.note_ar, t.note_en,
      mine.amount::text,
      case when mine.amount is null then least(t.max_per_user, account.available)::text end
    from public.trades t
    left join public.demo_participations mine on mine.trade_id = t.id and mine.user_id = account.user_id
    where t.status = 'open' and t.entry_closes_at > pg_catalog.now()
    order by t.id desc;
end;
$$;

-- Every trade the caller joined in demo, newest first, with its result once settled. The
-- same columns as public.get_my_trades(), so both spaces show trades the same way.
create function public.get_my_demo_trades()
returns table (
  participation_id bigint,
  trade_id bigint,
  instrument text,
  code text,
  phase text,
  amount text,
  status text,
  source text,
  fee_percent text,
  joined_at timestamptz,
  stop_loss_level text,
  max_loss_percent text,
  entry_closes_at timestamptz,
  closed_at timestamptz,
  result_percent text,
  profit text,
  loss text,
  fee text,
  net text,
  returned text,
  corrected boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, t.id, t.instrument, t.code, private.trade_phase(t), p.amount::text, p.status, p.source,
    p.fee_percent::text, p.joined_at,
    pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
    t.max_loss_percent::text, t.entry_closes_at,
    case when p.status = 'closed' then t.closed_at end,
    p.result_percent::text, p.profit::text, p.loss::text, p.fee::text,
    (p.returned - p.amount)::numeric(20, 6)::text,
    p.returned::text,
    p.status = 'closed' and private.trade_version(t.id) > 0
  from public.demo_participations p
  join public.trades t on t.id = p.trade_id
  where p.user_id = private.require_user()
  order by p.joined_at desc, p.id desc;
$$;

-- Demo auto-participation -----------------------------------------------------------------------

create function public.get_my_demo_auto_participation()
returns table (enabled boolean, percent text, instruments text[], enabled_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.enabled, a.percent::text, a.instruments, a.enabled_at
  from public.demo_auto_participation a
  where a.user_id = private.require_user();
$$;

-- Switches demo auto-participation on or off, with its share and instruments. Changing the
-- share or the instruments keeps the user's place in the queue.
create function public.set_my_demo_auto_participation(p_enabled boolean, p_percent text, p_instruments text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(private.require_user());
  share numeric(5, 2);
  unknown text;
begin
  if p_enabled is null then
    raise exception 'Say whether auto-participation is on' using errcode = 'invalid_parameter_value';
  end if;
  share := private.parse_positive(p_percent, 'The share', 2);
  if share > 100 then
    raise exception 'The share is at most 100%%' using errcode = 'invalid_parameter_value';
  end if;
  if p_instruments is not null then
    if pg_catalog.cardinality(p_instruments) = 0 then
      raise exception 'Choose at least one instrument, or all of them' using errcode = 'invalid_parameter_value';
    end if;
    select i into unknown from pg_catalog.unnest(p_instruments) i
    where not exists (select 1 from public.instruments x where x.key = i)
    limit 1;
    if found then
      raise exception 'Unknown instrument: %', unknown using errcode = 'invalid_parameter_value';
    end if;
  end if;

  insert into public.demo_auto_participation (user_id, enabled, percent, instruments, enabled_at)
  values (account.user_id, p_enabled, share,
    (select array_agg(distinct i order by i) from pg_catalog.unnest(p_instruments) i),
    case when p_enabled then pg_catalog.now() end)
  on conflict (user_id) do update
  set enabled = excluded.enabled,
    percent = excluded.percent,
    instruments = excluded.instruments,
    enabled_at = case
      when not excluded.enabled then null
      else coalesce(public.demo_auto_participation.enabled_at, excluded.enabled_at)
    end,
    updated_at = pg_catalog.now();
end;
$$;

-- The job ------------------------------------------------------------------------------------------

-- Runs demo auto-participation for trades whose entry opened, gives back the amounts of
-- cancelled trades, and settles closed trades with their real result (and again when the
-- result is corrected). Called every minute. Returns how many things it did.
create function private.run_demo_trades()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  member public.demo_auto_participation;
  account public.demo_accounts;
  part public.demo_participations;
  part_id bigint;
  percent numeric;
  amounts record;
  new_returned numeric(20, 6);
  change numeric(20, 6);
  amount numeric(20, 6);
  reason text;
  done integer := 0;
begin
  if exists (select private.missing_settings('demo')) then
    return 0;
  end if;

  -- Auto-participation, once per trade, earliest switched on first.
  for trade in
    select * from public.trades t
    where t.status = 'open' and t.allow_auto
      and t.entry_opens_at <= pg_catalog.now() and t.entry_closes_at > pg_catalog.now()
      and not exists (select 1 from public.demo_auto_runs r where r.trade_id = t.id)
    order by t.id
  loop
    insert into public.demo_auto_runs (trade_id) values (trade.id) on conflict do nothing;
    if not found then
      continue;
    end if;
    for member in
      select a.* from public.demo_auto_participation a
      where a.enabled
        and (a.instruments is null or trade.instrument = any (a.instruments))
        and not exists (select 1 from public.demo_participations p
                        where p.trade_id = trade.id and p.user_id = a.user_id)
      order by a.enabled_at, a.user_id
    loop
      reason := null;
      amount := null;
      begin
        account := private.demo_account(member.user_id);
        amount := least(pg_catalog.trunc(account.available * member.percent / 100, 6), trade.max_per_user);
        if amount < trade.min_per_user then
          reason := 'below_min';
        else
          perform private.demo_join_as(trade.id, member.user_id, amount, 'auto', null);
        end if;
      exception when others then
        raise warning 'Demo auto-participation refused user % in trade %: %', member.user_id, trade.id, sqlerrm;
        reason := 'refused';
      end;
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (
        member.user_id,
        case when reason is null then 'demo.auto_joined' else 'demo.auto_skipped' end,
        case when reason is null
          then pg_catalog.jsonb_build_object('trade_id', trade.id, 'instrument', trade.instrument,
            'amount', amount::text)
          else pg_catalog.jsonb_build_object('trade_id', trade.id, 'instrument', trade.instrument,
            'reason', reason)
        end,
        'demo-auto:' || trade.id::text || ':' || member.user_id::text
      )
      on conflict (dedupe_key) do nothing;
    end loop;
    done := done + 1;
  end loop;

  -- A cancelled trade gives every demo amount back.
  for part in
    select p.* from public.demo_participations p
    join public.trades t on t.id = p.trade_id
    where p.status = 'active' and t.status = 'cancelled'
    order by p.id
  loop
    perform 1 from public.demo_accounts a where a.user_id = part.user_id for update;
    update public.demo_participations p set status = 'refunded', settled_at = pg_catalog.now()
    where p.id = part.id;
    perform private.demo_post(part.user_id, 'refund', part.amount, -part.amount, part.id,
      'demo-refund:' || part.id::text);
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (part.user_id, 'demo.trade_cancelled',
      pg_catalog.jsonb_build_object('trade_id', part.trade_id,
        'instrument', (select t.instrument from public.trades t where t.id = part.trade_id),
        'amount', part.amount::text),
      'demo-cancelled:' || part.id::text)
    on conflict (dedupe_key) do nothing;
    done := done + 1;
  end loop;

  -- A closed trade settles with its result in force; a later correction settles again.
  for part_id, percent in
    select p.id, private.trade_result_percent(t) from public.demo_participations p
    join public.trades t on t.id = p.trade_id
    where t.status = 'closed'
      and (p.status = 'active'
        or (p.status = 'closed' and p.result_percent <> private.trade_result_percent(t)))
    order by p.id
  loop
    select * into part from public.demo_participations p where p.id = part_id;
    select * into account from public.demo_accounts a where a.user_id = part.user_id for update;
    select * into amounts from private.settle_amounts(part.amount, part.fee_percent, percent, 0, 0);
    new_returned := part.amount + amounts.profit - amounts.loss - amounts.fee;
    update public.demo_participations p
    set status = 'closed', result_percent = percent, profit = amounts.profit, loss = amounts.loss,
      fee = amounts.fee, returned = new_returned, settled_at = coalesce(p.settled_at, pg_catalog.now())
    where p.id = part.id;
    if part.status = 'active' then
      perform private.demo_post(part.user_id, 'result', new_returned, -part.amount, part.id,
        'demo-result:' || part.id::text);
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (part.user_id, 'demo.trade_closed',
        pg_catalog.jsonb_build_object('trade_id', part.trade_id,
          'instrument', (select t.instrument from public.trades t where t.id = part.trade_id),
          'result_percent', percent::text, 'net', (new_returned - part.amount)::text),
        'demo-closed:' || part.id::text)
      on conflict (dedupe_key) do nothing;
    else
      -- Virtual money never goes below zero: a correction takes at most what is free.
      change := greatest(new_returned - part.returned, -account.available);
      perform private.demo_post(part.user_id, 'correction', change, 0, part.id,
        'demo-correction:' || part.id::text || ':' || private.trade_version(part.trade_id)::text);
    end if;
    done := done + 1;
  end loop;
  return done;
end;
$$;

-- "If it were real" -----------------------------------------------------------------------------------

-- What the caller's closed demo trades would have given with a real amount, and how many
-- of this week's demo trades their real level would have let them join.
create function public.get_my_demo_summary()
returns table (
  summary_open boolean,
  needed integer,
  closed_trades integer,
  wins integer,
  losses integer,
  amount text,
  if_real_net text,
  note_ar text,
  note_en text,
  week_joined integer,
  level text,
  level_weekly_trades integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  is_open boolean := not exists (select private.missing_settings('demo_summary'))
    and exists (select 1 from public.site_texts s where s.key = 'demo.summary_note');
  imagined numeric(20, 6);
  my_level text := private.user_level(me);
  quota integer;
begin
  if is_open then
    imagined := private.setting_numeric('demo.summary_amount');
  end if;
  -- The weekly comparison needs the level settings; without them it is left out.
  begin
    quota := private.level_weekly_trades(my_level);
  exception when others then
    quota := null;
    my_level := null;
  end;
  return query
    select is_open,
      case when is_open then private.setting_numeric('demo.summary_after_trades')::integer end,
      (select count(*)::integer from public.demo_participations p where p.user_id = me and p.status = 'closed'),
      (select count(*)::integer from public.demo_participations p
       where p.user_id = me and p.status = 'closed' and p.result_percent > 0),
      (select count(*)::integer from public.demo_participations p
       where p.user_id = me and p.status = 'closed' and p.result_percent < 0),
      imagined::text,
      case when is_open then (
        select coalesce(sum(s.profit - s.loss - s.fee), 0)::numeric(20, 6)::text
        from public.demo_participations p
        cross join lateral private.settle_amounts(imagined, p.fee_percent, p.result_percent, 0, 0) s
        where p.user_id = me and p.status = 'closed'
      ) end,
      case when is_open then (select s.text_ar from public.site_texts s where s.key = 'demo.summary_note') end,
      case when is_open then (select s.text_en from public.site_texts s where s.key = 'demo.summary_note') end,
      (select count(*)::integer from public.demo_participations p
       where p.user_id = me and p.status <> 'refunded'
         and p.joined_at >= (private.quota_week()::timestamp at time zone 'UTC')),
      my_level,
      quota;
end;
$$;

-- The admin --------------------------------------------------------------------------------------------

-- The texts the admin wrote. Needs settings.read.
create function public.admin_site_texts()
returns table (key text, text_ar text, text_en text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('settings.read');
  return query select s.key, s.text_ar, s.text_en, s.updated_at from public.site_texts s order by s.key;
end;
$$;

-- Writes a text in both languages. Needs settings.write and a fresh code. The same request
-- again changes nothing.
create function public.admin_set_site_text(p_key text, p_text_ar text, p_text_en text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid;
begin
  perform private.require_permission('settings.write', true);
  me := auth.uid();
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.site_texts s where s.request_id = p_request_id) then
    return;
  end if;
  if p_key is null or p_key not in ('demo.summary_note') then
    raise exception 'Unknown text: %', p_key using errcode = 'invalid_parameter_value';
  end if;
  insert into public.site_texts (key, text_ar, text_en, request_id, updated_by)
  values (p_key, pg_catalog.btrim(p_text_ar), pg_catalog.btrim(p_text_en), p_request_id, me)
  on conflict (key) do update
  set text_ar = excluded.text_ar, text_en = excluded.text_en, request_id = excluded.request_id,
    updated_by = excluded.updated_by, updated_at = pg_catalog.now();
end;
$$;

-- Grants --------------------------------------------------------------------------------------------------

revoke all on function private.demo_transactions_append_only() from public, anon, authenticated, service_role;
revoke all on function private.guard_demo_participation() from public, anon, authenticated, service_role;
revoke all on function private.demo_post(uuid, text, numeric, numeric, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.demo_account(uuid) from public, anon, authenticated, service_role;
revoke all on function private.demo_problems() from public, anon, authenticated, service_role;
revoke all on function private.demo_next_reset(public.demo_accounts) from public, anon, authenticated, service_role;
revoke all on function private.demo_join_as(bigint, uuid, numeric, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.run_demo_trades() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_wallet() from public, anon, authenticated, service_role;
revoke all on function public.reset_my_demo(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_history(integer, bigint) from public, anon, authenticated, service_role;
revoke all on function public.join_demo_trade(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_demo_trade_cards() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_trades() from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_auto_participation() from public, anon, authenticated, service_role;
revoke all on function public.set_my_demo_auto_participation(boolean, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_summary() from public, anon, authenticated, service_role;
revoke all on function public.admin_site_texts() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_site_text(text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_my_demo_wallet() to authenticated;
grant execute on function public.reset_my_demo(uuid) to authenticated;
grant execute on function public.get_my_demo_history(integer, bigint) to authenticated;
grant execute on function public.join_demo_trade(text, text, uuid) to authenticated;
grant execute on function public.get_demo_trade_cards() to authenticated;
grant execute on function public.get_my_demo_trades() to authenticated;
grant execute on function public.get_my_demo_auto_participation() to authenticated;
grant execute on function public.set_my_demo_auto_participation(boolean, text, text[]) to authenticated;
grant execute on function public.get_my_demo_summary() to authenticated;
grant execute on function public.admin_site_texts() to authenticated;
grant execute on function public.admin_set_site_text(text, text, text, uuid) to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('demo-trades', '* * * * *', 'select private.run_demo_trades()');
  end if;
end;
$$;
