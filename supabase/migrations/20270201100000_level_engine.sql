-- Task 2.1, part A: the investment level engine. Plan approved by the owner on 2026-12-22:
-- 1. Capital = available + in_trades + in_positions (the margin of personal positions), so
--    opening a position never lowers a level. Pending withdrawals and pending rewards are
--    not capital. Casino money is not either.
-- 2. The average is time-weighted over levels.capital_average_period, computed exactly from
--    the ledger: every second of the window counts with the capital held at that second,
--    and time before the account existed counts as zero. Cut toward zero at six decimals.
-- 3. Upgrade is immediate: private.user_level returns the higher of the stored level and
--    the level the live average reaches, so a join uses it the moment it is reached. The
--    stored level and its history catch up at the join itself, when the user opens their
--    level, and in the daily check.
-- 4. Downgrade only after the average stayed below the level for levels.downgrade_grace,
--    and never before the user was told levels.downgrade_notice in advance. Until the owner
--    sets the notice (feature level_downgrade), nobody moves down. Going back up to the
--    level, at any check, starts the count again.
-- 5. The admin can pin a level, with a reason, an optional end and a fresh two-factor code.
--    A pin is shown as such and recorded; it replaces the computed level while it lasts.
-- 6. The settings in force now apply. p_as_of moves only the averaging window and the
--    times recorded; it is now in production and lets the tests look at other days.
-- 7. Nothing here moves money. The fee stays the one fixed on a participation when it was
--    made (task 1.6).

-- Levels -------------------------------------------------------------------------------

-- The investment levels, lowest first. The settings and the screens use the same names.
create function private.level_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['bronze', 'silver', 'gold', 'platinum', 'diamond']::text[];
$$;

-- A level's place, 1 for the lowest; null for an unknown name.
create function private.level_rank(p_level text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.array_position(private.level_names(), p_level);
$$;

-- The time-weighted average capital of a user over the period ending at p_as_of.
-- balance(t) = balance now + the sum of the amounts posted after t (a credit to a user's
-- account is a negative amount), so the integral over the window is the balance at its
-- start times its length, plus each change times the time it was held.
create function private.capital_average(p_user uuid, p_as_of timestamptz default pg_catalog.now())
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  period interval := private.setting_duration('levels.capital_average_period');
  window_start timestamptz := p_as_of - period;
  seconds numeric := extract(epoch from period);
  balance_now numeric;
  after_start numeric;
  held numeric;
begin
  if p_user is null or seconds <= 0 then
    return 0;
  end if;

  select coalesce(pg_catalog.sum(a.balance), 0) into balance_now
  from public.ledger_accounts a
  where a.owner_id = p_user and a.code in ('available', 'in_trades', 'in_positions');

  select
    coalesce(pg_catalog.sum(e.amount), 0),
    coalesce(pg_catalog.sum(-e.amount * extract(epoch from (p_as_of - t.created_at)))
      filter (where t.created_at <= p_as_of), 0)
  into after_start, held
  from public.ledger_entries e
  join public.ledger_transactions t on t.id = e.transaction_id
  join public.ledger_accounts a on a.id = e.account_id
  where a.owner_id = p_user and a.code in ('available', 'in_trades', 'in_positions')
    and t.created_at > window_start;

  -- The balance at the window's start: today's, with every later change taken back.
  return pg_catalog.trunc(((balance_now + after_start) * seconds + held) / seconds, 6);
end;
$$;

-- The highest level whose threshold the capital reaches.
create function private.level_for_capital(p_capital numeric)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  names text[] := private.level_names();
begin
  for i in reverse pg_catalog.array_length(names, 1) .. 2 loop
    if p_capital >= private.setting_numeric('levels.' || names[i] || '.min_capital') then
      return names[i];
    end if;
  end loop;
  return names[1];
end;
$$;

-- State ---------------------------------------------------------------------------------

-- Each account's stored level. No row means Bronze with nothing pending.
create table public.user_levels (
  user_id uuid primary key references public.profiles (id),
  level text not null check (level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  changed_at timestamptz not null,
  -- The first check that found the average below the level; null when it is not below.
  below_since timestamptz,
  -- When the user was told of the coming downgrade; null when no notice is out.
  notice_sent_at timestamptz check (notice_sent_at is null or below_since is not null),
  -- A level the admin pinned, and until when (null: until lifted).
  pinned_level text check (pinned_level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  pinned_until timestamptz check (pinned_until is null or pinned_level is not null)
);
alter table public.user_levels enable row level security;
create index user_levels_watch on public.user_levels (user_id)
  where level <> 'bronze' or below_since is not null or pinned_level is not null;

-- Every change of a stored level, and every pin, for the user's history and disputes.
create table public.level_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('upgrade', 'downgrade', 'pin', 'unpin', 'pin_ended')),
  from_level text not null check (from_level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  to_level text not null check (to_level in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  capital_average numeric(20, 6) not null,
  reason text,
  -- The admin's request, for pins: the same request twice changes nothing.
  request_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  check ((kind in ('pin', 'unpin')) = (request_id is not null and reason is not null))
);
alter table public.level_changes enable row level security;
create index level_changes_user on public.level_changes (user_id, id desc);

create function private.level_changes_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'level_changes is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.level_changes
  for each row execute function private.level_changes_append_only();
create trigger append_only_truncate before truncate on public.level_changes
  for each statement execute function private.level_changes_append_only();

-- The user's level now: a running pin, else the higher of the stored level and the level
-- the live average reaches. Replaces the Bronze-for-everyone version of task 1.6.
create or replace function private.user_level(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.user_levels;
  reached text;
begin
  if p_user is null then
    return null;
  end if;
  select * into state from public.user_levels s where s.user_id = p_user;
  if found and state.pinned_level is not null
    and (state.pinned_until is null or state.pinned_until > pg_catalog.now())
  then
    return state.pinned_level;
  end if;
  reached := private.level_for_capital(private.capital_average(p_user));
  if state.level is not null and private.level_rank(state.level) > private.level_rank(reached) then
    return state.level;
  end if;
  return reached;
end;
$$;

-- Engine --------------------------------------------------------------------------------

-- Brings one account's stored level up to date at p_as_of: ends a pin that ran out,
-- upgrades at once, and moves down only after the grace and the notice. Returns the level.
create function private.refresh_user_level(p_user uuid, p_as_of timestamptz default pg_catalog.now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  state public.user_levels;
  capital numeric(20, 6);
  reached text;
  grace interval;
  notice interval;
  due timestamptz;
begin
  insert into public.user_levels (user_id, level, changed_at)
  values (p_user, 'bronze', p_as_of)
  on conflict (user_id) do nothing;
  select * into state from public.user_levels s where s.user_id = p_user for update;

  capital := private.capital_average(p_user, p_as_of);
  reached := private.level_for_capital(capital);

  if state.pinned_level is not null then
    if state.pinned_until is null or state.pinned_until > p_as_of then
      return state.pinned_level;
    end if;
    -- The pin ran out: back to the stored level, or higher if the average reached it. A
    -- lower average then goes through the grace and the notice like any other.
    if private.level_rank(reached) > private.level_rank(state.level) then
      state.level := reached;
    end if;
    insert into public.level_changes (user_id, kind, from_level, to_level, capital_average, created_at)
    values (p_user, 'pin_ended', state.pinned_level, state.level, capital, p_as_of);
    update public.user_levels
    set level = state.level, changed_at = p_as_of, below_since = null, notice_sent_at = null,
      pinned_level = null, pinned_until = null
    where user_id = p_user;
    return state.level;
  end if;

  if private.level_rank(reached) > private.level_rank(state.level) then
    insert into public.level_changes (user_id, kind, from_level, to_level, capital_average, created_at)
    values (p_user, 'upgrade', state.level, reached, capital, p_as_of);
    update public.user_levels
    set level = reached, changed_at = p_as_of, below_since = null, notice_sent_at = null
    where user_id = p_user;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'level.upgraded', pg_catalog.jsonb_build_object('level', reached),
      'level-upgraded:' || p_user::text || ':' || reached || ':' || extract(epoch from p_as_of)::text)
    on conflict (dedupe_key) do nothing;
    return reached;
  end if;

  if reached = state.level then
    if state.below_since is not null then
      update public.user_levels set below_since = null, notice_sent_at = null where user_id = p_user;
    end if;
    return state.level;
  end if;

  -- Below the level.
  if state.below_since is null then
    state.below_since := p_as_of;
    update public.user_levels set below_since = p_as_of where user_id = p_user;
  end if;
  if exists (select private.missing_settings('level_downgrade')) then
    return state.level;
  end if;

  grace := private.setting_duration('levels.downgrade_grace');
  notice := private.setting_duration('levels.downgrade_notice');
  due := state.below_since + grace;

  if state.notice_sent_at is null then
    if p_as_of >= due - notice then
      update public.user_levels set notice_sent_at = p_as_of where user_id = p_user;
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (p_user, 'level.downgrade_notice',
        pg_catalog.jsonb_build_object('level', state.level, 'to_level', reached,
          'downgrade_at', greatest(due, p_as_of + notice)),
        'level-notice:' || p_user::text || ':' || extract(epoch from state.below_since)::text)
      on conflict (dedupe_key) do nothing;
    end if;
    return state.level;
  end if;

  if p_as_of >= greatest(due, state.notice_sent_at + notice) then
    insert into public.level_changes (user_id, kind, from_level, to_level, capital_average, created_at)
    values (p_user, 'downgrade', state.level, reached, capital, p_as_of);
    update public.user_levels
    set level = reached, changed_at = p_as_of, below_since = null, notice_sent_at = null
    where user_id = p_user;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'level.downgraded', pg_catalog.jsonb_build_object('level', reached),
      'level-downgraded:' || p_user::text || ':' || extract(epoch from state.below_since)::text)
    on conflict (dedupe_key) do nothing;
    return reached;
  end if;
  return state.level;
end;
$$;

-- The daily check: every account with capital, recent movements, a level above Bronze, a
-- pending downgrade or a pin. Returns how many accounts were checked.
create function private.run_level_checks(p_as_of timestamptz default pg_catalog.now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  window_start timestamptz := p_as_of - private.setting_duration('levels.capital_average_period');
  member uuid;
  checked integer := 0;
begin
  for member in
    select a.owner_id from public.ledger_accounts a
    where a.code in ('available', 'in_trades', 'in_positions') and a.balance <> 0
    union
    select a.owner_id from public.ledger_accounts a
    join public.ledger_entries e on e.account_id = a.id
    join public.ledger_transactions t on t.id = e.transaction_id
    where a.code in ('available', 'in_trades', 'in_positions') and t.created_at > window_start
    union
    select s.user_id from public.user_levels s
    where s.level <> 'bronze' or s.below_since is not null or s.pinned_level is not null
    order by 1
  loop
    perform private.refresh_user_level(member, p_as_of);
    checked := checked + 1;
  end loop;
  return checked;
end;
$$;

-- A join brings the stored level and its history up to date at once.
create function private.refresh_level_after_join()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_user_level(new.user_id);
  return null;
end;
$$;

create trigger refresh_level after insert on public.trade_participations
  for each row execute function private.refresh_level_after_join();

-- Notifications -------------------------------------------------------------------------

-- A downgrade and its notice change what the user pays, so they cannot be muted.
insert into public.notification_events (event, category, locked, in_app) values
  ('level.upgraded', 'levels', false, true),
  ('level.downgrade_notice', 'levels', true, true),
  ('level.downgraded', 'levels', true, true);

-- API -----------------------------------------------------------------------------------

-- The caller's level and where it stands. Brings the stored level up to date first, so
-- opening the levels screen records an upgrade at once. Amounts are strings.
create function public.get_my_level()
returns table (
  level text,
  capital_average text,
  next_level text,
  next_min_capital text,
  pinned boolean,
  pinned_until timestamptz,
  downgrade_to text,
  downgrade_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  names text[] := private.level_names();
  current_level text := private.refresh_user_level(me);
  state public.user_levels;
  capital numeric(20, 6) := private.capital_average(me);
  next_name text := names[private.level_rank(current_level) + 1];
  notice interval;
begin
  select * into state from public.user_levels s where s.user_id = me;
  if state.notice_sent_at is not null then
    notice := private.setting_duration('levels.downgrade_notice');
  end if;
  return query
    select current_level,
      capital::text,
      next_name,
      case when next_name is null then null
        else private.setting_numeric('levels.' || next_name || '.min_capital')::text end,
      state.pinned_level is not null,
      state.pinned_until,
      case when state.notice_sent_at is not null
        then private.level_for_capital(capital) end,
      case when state.notice_sent_at is not null
        then greatest(state.below_since + private.setting_duration('levels.downgrade_grace'),
          state.notice_sent_at + notice) end;
end;
$$;

-- Pins an account's level, or lifts the pin when p_level is null. Needs subscribers.manage,
-- a fresh two-factor code and a reason. The same request id changes nothing the second time.
create function public.set_user_level_pin(
  p_user uuid,
  p_level text,
  p_until timestamptz,
  p_reason text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  done public.level_changes;
  state public.user_levels;
  before_level text;
  after_level text;
  new_id bigint;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.level_changes c where c.request_id = p_request_id;
  if found then
    if done.user_id <> p_user or done.to_level is distinct from coalesce(p_level, done.to_level)
      or (p_level is null) <> (done.kind = 'unpin')
    then
      raise exception 'This request id was used for another change' using errcode = 'PT409';
    end if;
    return done.id;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  if p_level is not null and private.level_rank(p_level) is null then
    raise exception 'Unknown level: %', p_level using errcode = 'invalid_parameter_value', hint = 'level';
  end if;
  if p_until is not null and (p_level is null or p_until <= pg_catalog.now()) then
    raise exception 'The end must be in the future' using errcode = 'invalid_parameter_value', hint = 'until';
  end if;
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;

  before_level := private.refresh_user_level(p_user);
  select * into state from public.user_levels s where s.user_id = p_user for update;
  if p_level is null and state.pinned_level is null then
    raise exception 'This account has no pinned level' using errcode = 'PT409', hint = 'not_pinned';
  end if;

  if p_level is null then
    -- Back to the stored level, or higher if the average reached it; a lower average then
    -- goes through the grace and the notice like any other.
    after_level := private.level_for_capital(private.capital_average(p_user));
    if private.level_rank(state.level) > private.level_rank(after_level) then
      after_level := state.level;
    end if;
    update public.user_levels
    set level = after_level, changed_at = pg_catalog.now(), below_since = null,
      notice_sent_at = null, pinned_level = null, pinned_until = null
    where user_id = p_user;
  else
    after_level := p_level;
    update public.user_levels
    set pinned_level = p_level, pinned_until = p_until, below_since = null, notice_sent_at = null
    where user_id = p_user;
  end if;

  insert into public.level_changes (
    user_id, kind, from_level, to_level, capital_average, reason, request_id, created_by
  )
  values (p_user, case when p_level is null then 'unpin' else 'pin' end, before_level,
    after_level, private.capital_average(p_user), why, p_request_id, auth.uid())
  returning id into new_id;
  perform private.audit(
    case when p_level is null then 'level.unpin' else 'level.pin' end, 'user', p_user::text,
    pg_catalog.jsonb_build_object('level', before_level, 'pinned_level', state.pinned_level,
      'pinned_until', state.pinned_until),
    pg_catalog.jsonb_build_object('level', after_level, 'pinned_level', p_level, 'pinned_until', p_until),
    why);
  return new_id;
end;
$$;

-- Accounts as they stand today. Everyone is Bronze until now, so this only moves people up.
select private.run_level_checks();

-- The daily check, a few minutes after midnight UTC.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('level-checks', '10 0 * * *', 'select private.run_level_checks()');
  end if;
end;
$$;

revoke all on function private.level_names() from public, anon, authenticated, service_role;
revoke all on function private.level_rank(text) from public, anon, authenticated, service_role;
revoke all on function private.capital_average(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.level_for_capital(numeric) from public, anon, authenticated, service_role;
revoke all on function private.level_changes_append_only() from public, anon, authenticated, service_role;
revoke all on function private.user_level(uuid) from public, anon, authenticated, service_role;
revoke all on function private.refresh_user_level(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_level_checks(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.refresh_level_after_join() from public, anon, authenticated, service_role;
revoke all on function public.get_my_level() from public, anon, authenticated, service_role;
revoke all on function public.set_user_level_pin(uuid, text, timestamptz, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_level() to authenticated;
grant execute on function public.set_user_level_pin(uuid, text, timestamptz, text, uuid) to authenticated;
