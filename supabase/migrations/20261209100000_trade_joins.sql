-- Task 1.6: managed trades, the subscriber's side. Decisions approved by the owner on
-- 2026-12-04:
-- 1. Until task 2.1 computes levels, everyone is Bronze. The level and the performance fee
--    are fixed on the participation when it is made (the welcome fee when it is lower).
-- 2. The weekly trade quota is enforced now, inside the join, with the cap checks.
-- 3. Open trades are listed with their code.
-- 4. One participation per trade: no adding to it and no leaving it. The amount stays until
--    the trade closes or the admin cancels it.
-- 5. Auto-participation runs once per trade, when its entry opens: earliest switched on
--    first, a share of the available balance, skipped (with a notice) below the trade's
--    minimum or with no quota left.
-- 6. Wrong codes count against security.code_entry_attempts per security.code_entry_window.
-- 7. The kill switch stops joining and auto-participation at once.

-- Into a trade: from a user's available balance to their in-trades balance.
insert into public.ledger_transaction_types (key, description, category) values
  ('trade_join', 'A user puts an amount into a managed trade.', 'trade');

-- What a participation fixed when it was made. The table is empty until now.
alter table public.trade_participations
  add column source text not null check (source in ('code', 'auto')),
  -- The request a code join came with: the same request returns the same participation.
  add column join_request_id uuid unique,
  add column level text not null check (level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  add column fee_percent numeric(5, 2) not null check (fee_percent >= 0 and fee_percent <= 100),
  add column counts_in_quota boolean not null,
  -- The Monday (UTC) of the week the participation counts in.
  add column quota_week date not null check (extract(isodow from quota_week) = 1),
  add constraint trade_participations_request check ((source = 'code') = (join_request_id is not null));

create index trade_participations_quota on public.trade_participations (user_id, quota_week)
  where counts_in_quota and status = 'active';

-- The terms fixed at joining never change (the 1.5 guard covers the other columns).
create function private.guard_participation_terms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.source, new.join_request_id, new.level, new.fee_percent, new.counts_in_quota, new.quota_week)
    is distinct from
     (old.source, old.join_request_id, old.level, old.fee_percent, old.counts_in_quota, old.quota_week)
  then
    raise exception 'The terms of a participation never change' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard_terms before update on public.trade_participations
  for each row execute function private.guard_participation_terms();

-- Auto-participation: one row per user who has set it up.
create table public.auto_participation (
  user_id uuid primary key references auth.users (id),
  enabled boolean not null,
  -- The share of the available balance put into each trade.
  percent numeric(5, 2) not null check (percent > 0 and percent <= 100),
  -- Only these instruments; null means all of them.
  instruments text[] check (instruments is null or pg_catalog.cardinality(instruments) > 0),
  -- When it was last switched on: the earliest goes first when a cap runs out.
  enabled_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  check (enabled = (enabled_at is not null))
);
alter table public.auto_participation enable row level security;
create index auto_participation_queue on public.auto_participation (enabled_at, user_id) where enabled;

-- Trades auto-participation has already run for.
create table public.trade_auto_runs (
  trade_id bigint primary key references public.trades (id),
  ran_at timestamptz not null default pg_catalog.now()
);
alter table public.trade_auto_runs enable row level security;

-- Wrong trade codes, for the rate limit and for spotting abuse.
create table public.trade_code_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  code text not null check (char_length(code) <= 32),
  attempted_at timestamptz not null default pg_catalog.now()
);
alter table public.trade_code_attempts enable row level security;
create index trade_code_attempts_user on public.trade_code_attempts (user_id, attempted_at);

-- Levels -------------------------------------------------------------------------------

-- A user's investment level. Everyone is Bronze until task 2.1 computes it from the
-- 7-day average capital.
create function private.user_level(p_user uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select 'bronze'::text where p_user is not null;
$$;

-- The most a level may put in one trade; null when unlimited.
create function private.level_trade_cap(p_level text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.setting_is_unlimited('levels.' || p_level || '.trade_cap') then null
    else private.setting_numeric('levels.' || p_level || '.trade_cap')
  end;
$$;

-- How many real trades a level may join per week; null when unlimited.
create function private.level_weekly_trades(p_level text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.setting_is_unlimited('levels.' || p_level || '.weekly_trades') then null
    else private.setting_numeric('levels.' || p_level || '.weekly_trades')::integer
  end;
$$;

-- The Monday, in UTC, of the week now falls in.
create function private.quota_week()
returns date
language sql
stable
set search_path = ''
as $$
  select pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'UTC')::date;
$$;

-- Trades a user has joined this week that count in the quota. A cancelled trade gives
-- its slot back.
create function private.quota_used(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.trade_participations p
  where p.user_id = p_user and p.quota_week = private.quota_week()
    and p.counts_in_quota and p.status = 'active';
$$;

-- The performance fee a participation made now fixes: the level's, or the welcome fee
-- when the user came through a referral link, is inside the welcome period, and it is lower.
create function private.join_fee(p_user uuid, p_level text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  fee numeric := private.setting_numeric('levels.' || p_level || '.performance_fee');
begin
  if exists (
    select 1 from public.profiles p
    where p.id = p_user and p.referrer_id is not null
      and p.created_at + private.setting_duration('referral.welcome_period') > pg_catalog.now()
  ) then
    fee := least(fee, private.setting_numeric('referral.welcome_fee'));
  end if;
  return fee;
end;
$$;

-- What a user can still put into a trade now: the least of the level cap, what is left
-- of the trade's cap, the trade's maximum per user and the available balance.
create function private.allowed_amount(t public.trades, p_user uuid, p_level text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, least(
    coalesce(private.level_trade_cap(p_level), t.cap),
    t.cap - coalesce((select sum(p.amount) from public.trade_participations p
                      where p.trade_id = t.id and p.status = 'active'), 0),
    t.max_per_user,
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', p_user))
  ))::numeric(20, 6);
$$;

-- Joining ------------------------------------------------------------------------------

-- Puts an amount into a trade for a user, after every check. The trade is locked first,
-- then the user, the order every join takes, so joins wait for each other instead of
-- passing the cap or the quota together.
create function private.join_trade_as(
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
  trade public.trades;
  existing public.trade_participations;
  level text := private.user_level(p_user);
  quota integer;
  allowed numeric(20, 6);
  transaction_id bigint;
  participation_id bigint;
begin
  select * into trade from public.trades where id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  perform 1 from public.profiles where id = p_user for update;

  select * into existing from public.trade_participations
  where trade_id = trade.id and user_id = p_user;
  if found then
    if p_request_id is not null and existing.join_request_id = p_request_id then
      return existing.id;
    end if;
    raise exception 'You already joined this trade' using errcode = 'PT409', hint = 'already_joined';
  end if;

  if trade.status <> 'open' or pg_catalog.now() >= trade.entry_closes_at then
    raise exception 'Entry to this trade is closed' using errcode = 'PT409', hint = 'entry_closed';
  end if;
  if pg_catalog.now() < trade.entry_opens_at then
    raise exception 'Entry to this trade has not opened yet' using errcode = 'PT409', hint = 'not_open_yet';
  end if;

  if not trade.quota_exempt then
    quota := private.level_weekly_trades(level);
    if quota is not null and private.quota_used(p_user) >= quota then
      raise exception 'No trades left this week' using errcode = 'PT409', hint = 'quota';
    end if;
  end if;

  if p_amount < trade.min_per_user then
    raise exception 'The amount is below this trade''s minimum (%)', trade.min_per_user
      using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;
  allowed := private.allowed_amount(trade, p_user, level);
  if p_amount > allowed then
    raise exception 'The most you can put into this trade now is %', allowed
      using errcode = 'PT409', hint = 'above_allowed';
  end if;

  transaction_id := private.post_transaction(
    'trade_join',
    'trade-join:' || trade.id::text || ':' || p_user::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', (-p_amount)::text)
    ),
    null,
    'trade',
    trade.id::text
  );

  insert into public.trade_participations (
    trade_id, user_id, amount, join_transaction_id, source, join_request_id,
    level, fee_percent, counts_in_quota, quota_week
  ) values (
    trade.id, p_user, p_amount, transaction_id, p_source, p_request_id,
    level, private.join_fee(p_user, level), not trade.quota_exempt, private.quota_week()
  )
  returning id into participation_id;
  return participation_id;
end;
$$;

-- Refuses a user who typed too many wrong codes lately.
create function private.check_code_attempts(p_user uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Read first: a setting call inside the query would be run by the planner, too.
  since timestamptz := pg_catalog.now() - private.setting_duration('security.code_entry_window');
  allowed numeric := private.setting_numeric('security.code_entry_attempts');
begin
  if (select count(*) from public.trade_code_attempts a
      where a.user_id = p_user and a.attempted_at > since) >= allowed
  then
    raise exception 'Too many wrong codes. Try again later.' using errcode = 'PT429', hint = 'too_many_codes';
  end if;
end;
$$;

-- The open trade a code names, or null after recording the wrong attempt. Not raising
-- keeps the attempt: an error would roll it back.
create function private.trade_for_code(p_user uuid, p_code text)
returns public.trades
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  trade public.trades;
begin
  perform private.check_code_attempts(p_user);
  select * into trade from public.trades t where t.code = normalized and t.status = 'open';
  if not found then
    insert into public.trade_code_attempts (user_id, code)
    values (p_user, pg_catalog.left(normalized, 32));
    return null;
  end if;
  return trade;
end;
$$;

create function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return auth.uid();
end;
$$;

-- Joins the open trade a code names with an amount. Returns the participation's id, or
-- null when no open trade has this code. The same request id returns the same participation.
create function public.join_trade(p_code text, p_amount text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  seen public.trade_participations;
  trade public.trades;
  amount numeric(20, 6);
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.trade_participations where join_request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('trades');
  if private.setting_boolean('risk.kill_switch') then
    raise exception 'Joining trades is paused' using errcode = 'PT503', hint = 'paused';
  end if;
  amount := private.parse_positive(p_amount, 'The amount', 6);

  trade := private.trade_for_code(me, p_code);
  if trade.id is null then
    return null;
  end if;
  return private.join_trade_as(trade.id, me, amount, 'code', p_request_id);
end;
$$;

-- Auto-participation --------------------------------------------------------------------

create function public.get_my_auto_participation()
returns table (enabled boolean, percent text, instruments text[], enabled_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.enabled, a.percent::text, a.instruments, a.enabled_at
  from public.auto_participation a
  where a.user_id = private.require_user();
$$;

-- Switches auto-participation on or off, with its share and instruments. Changing the
-- share or the instruments keeps the user's place in the queue.
create function public.set_my_auto_participation(p_enabled boolean, p_percent text, p_instruments text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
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

  insert into public.auto_participation (user_id, enabled, percent, instruments, enabled_at)
  values (me, p_enabled, share,
    (select array_agg(distinct i order by i) from pg_catalog.unnest(p_instruments) i),
    case when p_enabled then pg_catalog.now() end)
  on conflict (user_id) do update
  set enabled = excluded.enabled,
    percent = excluded.percent,
    instruments = excluded.instruments,
    enabled_at = case
      when not excluded.enabled then null
      else coalesce(public.auto_participation.enabled_at, excluded.enabled_at)
    end,
    updated_at = pg_catalog.now();
end;
$$;

-- Runs auto-participation for every trade whose entry has opened and that allows it, once
-- per trade. Called every minute by the scheduler. Returns how many trades it ran for.
create function private.run_auto_participation()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  member public.auto_participation;
  level text;
  quota integer;
  amount numeric(20, 6);
  reason text;
  done integer := 0;
begin
  if exists (select private.missing_settings('trades')) or private.setting_boolean('risk.kill_switch') then
    return 0;
  end if;

  -- Every trade due, locked in id order before any user: the order joins take.
  perform 1 from public.trades t
  where t.status = 'open' and t.allow_auto
    and t.entry_opens_at <= pg_catalog.now() and t.entry_closes_at > pg_catalog.now()
    and not exists (select 1 from public.trade_auto_runs r where r.trade_id = t.id)
  order by t.id
  for update;

  for trade in
    select * from public.trades t
    where t.status = 'open' and t.allow_auto
      and t.entry_opens_at <= pg_catalog.now() and t.entry_closes_at > pg_catalog.now()
      and not exists (select 1 from public.trade_auto_runs r where r.trade_id = t.id)
    order by t.id
  loop
    insert into public.trade_auto_runs (trade_id) values (trade.id);

    for member in
      select a.* from public.auto_participation a
      where a.enabled
        and (a.instruments is null or trade.instrument = any (a.instruments))
        and not exists (select 1 from public.trade_participations p
                        where p.trade_id = trade.id and p.user_id = a.user_id)
      order by a.enabled_at, a.user_id
    loop
      reason := null;
      begin
        level := private.user_level(member.user_id);
        quota := case when trade.quota_exempt then null else private.level_weekly_trades(level) end;
        if quota is not null and private.quota_used(member.user_id) >= quota then
          reason := 'quota';
        else
          amount := least(
            pg_catalog.trunc(
              (select a.balance from public.ledger_accounts a
               where a.id = private.ledger_account('available', member.user_id)) * member.percent / 100, 6),
            private.allowed_amount(trade, member.user_id, level));
          if amount < trade.min_per_user then
            reason := case
              when trade.cap - coalesce((select sum(p.amount) from public.trade_participations p
                                         where p.trade_id = trade.id and p.status = 'active'), 0)
                   < trade.min_per_user then 'cap_full'
              else 'below_min'
            end;
          else
            perform private.join_trade_as(trade.id, member.user_id, amount, 'auto', null);
          end if;
        end if;
      exception when others then
        raise warning 'Auto-participation refused user % in trade %: %', member.user_id, trade.id, sqlerrm;
        reason := 'refused';
      end;

      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (
        member.user_id,
        case when reason is null then 'trade.auto_joined' else 'trade.auto_skipped' end,
        case when reason is null
          then pg_catalog.jsonb_build_object('trade_id', trade.id, 'amount', amount::text)
          else pg_catalog.jsonb_build_object('trade_id', trade.id, 'reason', reason)
        end,
        'trade-auto:' || trade.id::text || ':' || member.user_id::text
      )
      on conflict (dedupe_key) do nothing;
    end loop;
    done := done + 1;
  end loop;
  return done;
end;
$$;

-- Reading --------------------------------------------------------------------------------

-- The user's level, quota and fee as joining would see them now.
create function public.get_my_trading_limits()
returns table (
  level text,
  weekly_trades integer,
  used_this_week integer,
  performance_fee text,
  level_trade_cap text,
  available text,
  kill_switch boolean,
  trades_open boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  my_level text := private.user_level(me);
begin
  return query
    select my_level,
      private.level_weekly_trades(my_level),
      private.quota_used(me),
      private.join_fee(me, my_level)::text,
      private.level_trade_cap(my_level)::text,
      (select a.balance::text from public.ledger_accounts a where a.id = private.ledger_account('available', me)),
      private.setting_boolean('risk.kill_switch'),
      not exists (select private.missing_settings('trades'));
end;
$$;

-- Trades whose entry is open or about to open, newest first, with what this user may
-- still put in and what they already did.
create function public.get_trade_cards()
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  cap text,
  remaining text,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  quota_exempt boolean,
  note_ar text,
  note_en text,
  my_amount text,
  my_allowed text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  my_level text := private.user_level(me);
begin
  return query
    select t.id, t.instrument, t.code, private.trade_phase(t), t.entry_opens_at, t.entry_closes_at,
      t.cap::text,
      greatest(0, t.cap - coalesce(j.joined, 0))::numeric(20, 6)::text,
      t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.quota_exempt, t.note_ar, t.note_en,
      mine.amount::text,
      case when mine.amount is null then private.allowed_amount(t, me, my_level)::text end
    from public.trades t
    left join lateral (
      select sum(p.amount) as joined from public.trade_participations p
      where p.trade_id = t.id and p.status = 'active'
    ) j on true
    left join public.trade_participations mine on mine.trade_id = t.id and mine.user_id = me
    where t.status = 'open' and t.entry_closes_at > pg_catalog.now()
    order by t.id desc;
end;
$$;

-- The trade a code names, as a card, without joining. Records a wrong code.
create function public.find_trade_by_code(p_code text)
returns table (id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades := private.trade_for_code(private.require_user(), p_code);
begin
  if trade.id is not null then
    return query select trade.id;
  end if;
end;
$$;

-- Every trade the user joined, newest first.
create function public.get_my_trades()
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
  entry_closes_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, t.id, t.instrument, t.code, private.trade_phase(t), p.amount::text, p.status, p.source,
    p.fee_percent::text, p.joined_at,
    pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
    t.max_loss_percent::text, t.entry_closes_at
  from public.trade_participations p
  join public.trades t on t.id = p.trade_id
  where p.user_id = private.require_user()
  order by p.joined_at desc, p.id desc;
$$;

revoke all on function private.guard_participation_terms() from public, anon, authenticated, service_role;
revoke all on function private.user_level(uuid) from public, anon, authenticated, service_role;
revoke all on function private.level_trade_cap(text) from public, anon, authenticated, service_role;
revoke all on function private.level_weekly_trades(text) from public, anon, authenticated, service_role;
revoke all on function private.quota_week() from public, anon, authenticated, service_role;
revoke all on function private.quota_used(uuid) from public, anon, authenticated, service_role;
revoke all on function private.join_fee(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.allowed_amount(public.trades, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.join_trade_as(bigint, uuid, numeric, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.check_code_attempts(uuid) from public, anon, authenticated, service_role;
revoke all on function private.trade_for_code(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.require_user() from public, anon, authenticated, service_role;
revoke all on function private.run_auto_participation() from public, anon, authenticated, service_role;
revoke all on function public.join_trade(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_auto_participation() from public, anon, authenticated, service_role;
revoke all on function public.set_my_auto_participation(boolean, text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.get_my_trading_limits() from public, anon, authenticated, service_role;
revoke all on function public.get_trade_cards() from public, anon, authenticated, service_role;
revoke all on function public.find_trade_by_code(text) from public, anon, authenticated, service_role;
revoke all on function public.get_my_trades() from public, anon, authenticated, service_role;
-- Every signed-in user, for themselves.
grant execute on function public.join_trade(text, text, uuid) to authenticated;
grant execute on function public.get_my_auto_participation() to authenticated;
grant execute on function public.set_my_auto_participation(boolean, text, text[]) to authenticated;
grant execute on function public.get_my_trading_limits() to authenticated;
grant execute on function public.get_trade_cards() to authenticated;
grant execute on function public.find_trade_by_code(text) to authenticated;
grant execute on function public.get_my_trades() to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('auto-participation', '* * * * *', 'select private.run_auto_participation()');
  end if;
end;
$$;
