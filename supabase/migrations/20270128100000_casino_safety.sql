-- Step 5c-4: responsible play and eligibility for the demo casino (docs/rules/casino.md §6, §7).
-- Approved by the owner on 2026-12-22 with the recommendations of the 5c-4 proposal.
--
-- 1. Limits a person sets for themself: a session time limit and a shorter reminder interval.
--    Tightening takes effect at once; loosening (a higher value or none) after casino.limit_raise_wait
--    (V7). A later change always wins over an earlier one that is still waiting. Transfer and loss
--    limits come with real money (5c-5).
-- 2. Sessions: a session starts with the first bet after a pause of casino.session_gap. A bet is
--    refused once the session limit is reached, and while a reminder is due: the person must see
--    their session time and result and choose to go on (casino.reality_check_interval, V8).
-- 3. Breaks (casino.break_periods, V9) and self-exclusion (casino.exclusion_periods, V10) lock the
--    casino. Nobody can end them early, the owner included: the rows can never change. After an
--    exclusion ends, the person asks to reopen, and the casino reopens after V7.
-- 4. Demo eligibility (decision D9): a recorded confirmation of casino.min_age (L3), and no play
--    from a country in casino.demo_blocked_countries (L2) when the request carries a country.
--    A VPN gets around the country check; KYC is the basis for real money.
-- 5. A new setting type, duration_list: distinct ISO 8601 durations, plus "permanent".

-- 1. Settings --------------------------------------------------------------------------------

alter table public.settings drop constraint settings_value_type_check;
alter table public.settings add constraint settings_value_type_check
  check (value_type in ('decimal', 'integer', 'boolean', 'duration', 'country_list', 'duration_list'));

create or replace function private.check_setting_value(definition public.settings, value jsonb)
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
  text_value text;
  number numeric;
begin
  if definition.value_type in ('decimal', 'integer') then
    if value = '"unlimited"'::jsonb then
      if not definition.allows_unlimited then
        raise exception '% cannot be unlimited', definition.key using errcode = 'invalid_parameter_value';
      end if;
      return null;
    end if;
    text_value := case when pg_catalog.jsonb_typeof(value) = 'string' then value #>> '{}' end;
    if definition.value_type = 'integer' and text_value !~ '^(0|[1-9][0-9]*)$'
      or definition.value_type = 'decimal' and text_value !~ '^-?(0|[1-9][0-9]*)(\.[0-9]{1,6})?$'
      or text_value is null
    then
      raise exception '% needs a % written as a string, like "10" or "0.5"',
        definition.key, definition.value_type
        using errcode = 'invalid_parameter_value';
    end if;
    number := text_value::numeric;
    if number < definition.min_value or number > definition.max_value then
      raise exception '% must be between % and %',
        definition.key, definition.min_value, definition.max_value
        using errcode = 'invalid_parameter_value';
    end if;
    return number;
  elsif definition.value_type = 'boolean' then
    if pg_catalog.jsonb_typeof(value) <> 'boolean' then
      raise exception '% needs true or false', definition.key using errcode = 'invalid_parameter_value';
    end if;
  elsif definition.value_type = 'duration' then
    text_value := case when pg_catalog.jsonb_typeof(value) = 'string' then value #>> '{}' end;
    -- ISO 8601, for example P7D, P1M or PT5M.
    if text_value is null
      or text_value !~ '^P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?=[0-9])([0-9]+H)?([0-9]+M)?([0-9]+S)?)?$'
    then
      raise exception '% needs an ISO 8601 duration, like "P7D"', definition.key
        using errcode = 'invalid_parameter_value';
    end if;
    -- Postgres must be able to read it too.
    perform text_value::interval;
  elsif definition.value_type = 'country_list' then
    if pg_catalog.jsonb_typeof(value) <> 'array'
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(value) as item
        where pg_catalog.jsonb_typeof(item) <> 'string' or item #>> '{}' !~ '^[A-Z]{2}$'
      )
      or (select count(*) from pg_catalog.jsonb_array_elements_text(value))
        <> (select count(distinct item) from pg_catalog.jsonb_array_elements_text(value) as item)
    then
      raise exception '% needs a list of distinct two-letter country codes, like ["XX"]',
        definition.key
        using errcode = 'invalid_parameter_value';
    end if;
  elsif definition.value_type = 'duration_list' then
    -- At least one entry: ISO 8601 durations that are more than zero, or "permanent".
    if pg_catalog.jsonb_typeof(value) <> 'array'
      or pg_catalog.jsonb_array_length(value) = 0
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(value) as item
        where pg_catalog.jsonb_typeof(item) <> 'string'
          or (item #>> '{}' <> 'permanent' and item #>> '{}'
            !~ '^P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?=[0-9])([0-9]+H)?([0-9]+M)?([0-9]+S)?)?$')
      )
      or (select count(*) from pg_catalog.jsonb_array_elements_text(value))
        <> (select count(distinct item) from pg_catalog.jsonb_array_elements_text(value) as item)
    then
      raise exception '% needs a list of distinct ISO 8601 durations or "permanent", like ["P1D", "P7D"]',
        definition.key
        using errcode = 'invalid_parameter_value';
    end if;
    if exists (select 1 from pg_catalog.jsonb_array_elements_text(value) as item
               where item <> 'permanent' and item::interval <= interval '0') then
      raise exception '% needs durations longer than zero', definition.key
        using errcode = 'invalid_parameter_value';
    end if;
  end if;
  return null;
end;
$$;

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('casino.break_periods', 'casino', 'duration_list', null, null, null, false, false,
    '[V9] The break lengths a person may choose. A break locks the casino until it ends.'),
  ('casino.exclusion_periods', 'casino', 'duration_list', null, null, null, false, false,
    '[V10] The self-exclusion lengths a person may choose, "permanent" included. Only the person can reopen, after it ends and V7.'),
  ('casino.session_gap', 'casino', 'duration', null, null, null, false, false,
    '[V13] A pause in play this long ends a session; the next bet starts a new one.'),
  ('casino.min_age', 'casino', 'integer', 'count', 1, 120, false, false,
    '[L3] The minimum age to play the demo casino; the demo asks the person to confirm it. Real money gets its own minimum age in 5c-5.'),
  ('casino.demo_blocked_countries', 'casino', 'country_list', null, null, null, false, false,
    '[L2] Countries of connection where the demo casino is not offered.');

insert into public.feature_requirements (feature, setting_key) values
  ('casino_demo', 'casino.limit_raise_wait'),
  ('casino_demo', 'casino.reality_check_interval'),
  ('casino_demo', 'casino.break_periods'),
  ('casino_demo', 'casino.exclusion_periods'),
  ('casino_demo', 'casino.session_gap'),
  ('casino_demo', 'casino.min_age'),
  ('casino_demo', 'casino.demo_blocked_countries'),
  ('casino_real', 'casino.break_periods'),
  ('casino_real', 'casino.exclusion_periods'),
  ('casino_real', 'casino.session_gap');

-- The owner set these on 2026-12-22: 16 for the demo, with virtual chips only, and no blocked
-- countries for the demo. Real money waits for the lawyer (L2, L3) and its own values.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('casino.min_age', '"16"', pg_catalog.now(),
    'Set by the owner on 2026-12-22 for the demo casino: L3', '3a0e5f0c-0000-4000-8000-0000000c0401'),
  ('casino.demo_blocked_countries', '[]', pg_catalog.now(),
    'Set by the owner on 2026-12-22: no blocked countries for the demo casino (L2)',
    '3a0e5f0c-0000-4000-8000-0000000c0402');

-- 2. Limits ----------------------------------------------------------------------------------

-- Every change a person makes to a limit. The limit in force is the most recent change whose
-- effective_at has come; a loosening change waits for V7.
create table public.casino_limit_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('session_minutes', 'reminder_minutes')),
  -- Minutes; null removes the limit (never for the reminder).
  minutes integer check (minutes between 1 and 1440),
  effective_at timestamptz not null,
  request_id uuid not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  check (kind <> 'reminder_minutes' or minutes is not null),
  check (effective_at >= created_at)
);
alter table public.casino_limit_changes enable row level security;
create index casino_limit_changes_user on public.casino_limit_changes (user_id, kind, id desc);

-- 3. Breaks and self-exclusion ---------------------------------------------------------------

create table public.casino_blocks (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('break', 'exclusion')),
  -- The period the person chose, as offered: an ISO 8601 duration or "permanent".
  period text not null,
  starts_at timestamptz not null default pg_catalog.now(),
  -- Null: permanent.
  ends_at timestamptz,
  request_id uuid not null unique,
  check (ends_at is null or ends_at > starts_at),
  check (kind = 'exclusion' or ends_at is not null)
);
alter table public.casino_blocks enable row level security;
create index casino_blocks_user on public.casino_blocks (user_id, id desc);

-- A request to reopen after an exclusion has ended. It takes effect after V7.
create table public.casino_reopen_requests (
  block_id bigint primary key references public.casino_blocks (id),
  requested_at timestamptz not null default pg_catalog.now(),
  effective_at timestamptz not null,
  request_id uuid not null unique
);
alter table public.casino_reopen_requests enable row level security;

-- 4. Eligibility and sessions ----------------------------------------------------------------

-- A person's confirmation that they are at least min_age. A higher casino.min_age asks again.
create table public.casino_age_confirmations (
  user_id uuid not null references public.profiles (id),
  min_age integer not null check (min_age between 1 and 120),
  confirmed_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, min_age)
);
alter table public.casino_age_confirmations enable row level security;

create table public.casino_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  started_at timestamptz not null default pg_catalog.now(),
  last_bet_at timestamptz not null default pg_catalog.now(),
  -- The last time the person saw the reminder and chose to go on (or the start).
  checked_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_sessions enable row level security;
create index casino_sessions_user on public.casino_sessions (user_id, id desc);

-- None of the history above ever changes, for anyone. Sessions only move forward in time.
create trigger append_only before update or delete on public.casino_limit_changes
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_limit_changes
  for each statement execute function private.casino_demo_append_only();
create trigger append_only before update or delete on public.casino_blocks
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_blocks
  for each statement execute function private.casino_demo_append_only();
create trigger append_only before update or delete on public.casino_reopen_requests
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_reopen_requests
  for each statement execute function private.casino_demo_append_only();
create trigger append_only before update or delete on public.casino_age_confirmations
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_age_confirmations
  for each statement execute function private.casino_demo_append_only();

create function private.casino_session_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or new.id <> old.id or new.user_id <> old.user_id or new.started_at <> old.started_at
     or new.last_bet_at < old.last_bet_at or new.checked_at < old.checked_at then
    raise exception 'A casino session only moves forward' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.casino_sessions
  for each row execute function private.casino_session_guard();
create trigger append_only_truncate before truncate on public.casino_sessions
  for each statement execute function private.casino_demo_append_only();

-- 5. Reading the rules -----------------------------------------------------------------------

create function private.casino_minutes(p_interval interval)
returns integer
language sql
immutable
set search_path = ''
as $$ select pg_catalog.ceil(extract(epoch from p_interval) / 60)::integer $$;

-- The limit in force now and the change still waiting, if any.
create function private.casino_limit(p_user uuid, p_kind text,
  out minutes integer, out pending_minutes integer, out pending_removal boolean, out pending_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_change public.casino_limit_changes;
  waiting public.casino_limit_changes;
begin
  select * into current_change from public.casino_limit_changes c
  where c.user_id = p_user and c.kind = p_kind and c.effective_at <= pg_catalog.now()
  order by c.id desc limit 1;
  if found then
    minutes := current_change.minutes;
  end if;
  if p_kind = 'reminder_minutes' then
    minutes := least(coalesce(minutes, 1440),
      private.casino_minutes(private.setting_duration('casino.reality_check_interval')), 1440);
  end if;
  select * into waiting from public.casino_limit_changes c
  where c.user_id = p_user and c.kind = p_kind and c.effective_at > pg_catalog.now()
    and c.id > coalesce(current_change.id, 0)
  order by c.id desc limit 1;
  if found then
    pending_minutes := waiting.minutes;
    pending_removal := waiting.minutes is null;
    pending_at := waiting.effective_at;
  else
    pending_removal := false;
  end if;
end;
$$;

-- The block in force now, if any: a break or exclusion running, or an exclusion that has ended
-- but has not been reopened yet (rules §7.4).
create function private.casino_active_block(p_user uuid)
returns public.casino_blocks
language sql
stable
security definer
set search_path = ''
as $$
  select b.* from public.casino_blocks b
  left join public.casino_reopen_requests r on r.block_id = b.id
  where b.user_id = p_user
    and (b.ends_at is null or b.ends_at > pg_catalog.now()
         or (b.kind = 'exclusion' and (r.block_id is null or r.effective_at > pg_catalog.now())))
  order by b.ends_at desc nulls first
  limit 1;
$$;

-- The country the request came from, when the network in front of the database says so.
create function private.request_country()
returns text
language sql
stable
set search_path = ''
as $$
  select pg_catalog.upper(coalesce(
    nullif(pg_catalog.current_setting('request.headers', true), '')::jsonb ->> 'cf-ipcountry', ''))
$$;

-- The checks every demo bet passes before its game's own: not locked, the age confirmed, not from
-- a blocked country, within the session limit, and no reminder due. Opens or extends the session.
create function private.casino_demo_safety(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  block public.casino_blocks := private.casino_active_block(p_user);
  cur_session public.casino_sessions;
  session_limit integer := (private.casino_limit(p_user, 'session_minutes')).minutes;
  reminder integer := (private.casino_limit(p_user, 'reminder_minutes')).minutes;
  need_age integer;
begin
  if block.id is not null then
    raise exception 'The casino is locked for you until %', coalesce(block.ends_at::text, 'you reopen it')
      using errcode = 'PT409', hint = 'locked';
  end if;
  -- Read before the query: a setting inside a WHERE clause would be evaluated when it is planned.
  need_age := private.setting_numeric('casino.min_age');
  if not exists (select 1 from public.casino_age_confirmations a
                 where a.user_id = p_user and a.min_age >= need_age) then
    raise exception 'Confirm your age first' using errcode = 'PT409', hint = 'age_required';
  end if;
  if private.request_country() <> '' and private.setting_value('casino.demo_blocked_countries')
       ? private.request_country() then
    raise exception 'The casino is not offered in your country' using errcode = 'PT409', hint = 'country_blocked';
  end if;

  select * into cur_session from public.casino_sessions s where s.user_id = p_user order by s.id desc limit 1 for update;
  if not found or cur_session.last_bet_at <= pg_catalog.now() - private.setting_duration('casino.session_gap') then
    insert into public.casino_sessions (user_id) values (p_user) returning * into cur_session;
  end if;
  if session_limit is not null and pg_catalog.now() >= cur_session.started_at + pg_catalog.make_interval(mins => session_limit) then
    raise exception 'Your session time limit is reached' using errcode = 'PT409', hint = 'session_limit';
  end if;
  if pg_catalog.now() >= cur_session.checked_at + pg_catalog.make_interval(mins => reminder) then
    raise exception 'Time for a reminder' using errcode = 'PT409', hint = 'reminder_due';
  end if;
  update public.casino_sessions s set last_bet_at = pg_catalog.now() where s.id = cur_session.id;
end;
$$;

-- 6. Every demo bet passes the safety checks -------------------------------------------------

create or replace function private.casino_demo_bet(p_user uuid, p_game text, p_bet text, p_chips numeric)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  bet numeric;
begin
  perform private.casino_demo_safety(p_user);
  if not private.casino_game_open(p_game) then
    raise exception '% is closed', case p_game when 'rise' then 'Crown Rise' when 'wheel' then 'Royal Wheel'
      else 'Crown Roll' end using errcode = 'PT409', hint = 'game_closed';
  end if;
  if (select pg_catalog.count(*) from public.casino_demo_rounds r
      where r.user_id = p_user and r.created_at > pg_catalog.now() - interval '1 second')
     >= private.setting_numeric('casino.max_bets_per_second')
  then
    raise exception 'Too many bets in one second' using errcode = 'PT429', hint = 'too_fast';
  end if;
  begin
    bet := p_bet::numeric;
  exception when others then
    raise exception 'The bet is a number' using errcode = 'invalid_parameter_value';
  end;
  if bet is null or bet <> pg_catalog.round(bet, 6) or bet < private.setting_numeric('casino.min_bet') then
    raise exception 'The bet is at least % with up to 6 decimals', private.setting_numeric('casino.min_bet')
      using errcode = 'invalid_parameter_value', hint = 'bet_too_small';
  end if;
  if bet > p_chips then
    raise exception 'Not enough chips' using errcode = 'invalid_parameter_value', hint = 'not_enough_chips';
  end if;
  return bet;
end;
$$;

-- Crown Roll now shares the checks of the other two games (same order, same errors as 5c-2).
create or replace function public.play_casino_demo_roll(p_bet text, p_threshold integer, p_over boolean, p_request_id uuid)
returns table (round_id bigint, result integer, won boolean, payout text, chips text, win_chance text,
               multiplier text, seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.casino_demo_accounts;
  bet numeric;
  terms record;
  draw record;
  outcome integer;
  is_win boolean;
  pay numeric;
  new_round bigint;
  done public.casino_demo_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.casino_demo_account(me);

  select * into done from public.casino_demo_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'roll' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.result, done.won, done.payout::text, account.chips::text,
      done.win_chance::text, done.multiplier::text, done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_demo_bet(me, 'roll', p_bet, account.chips);
  select * into terms from private.casino_roll_terms(p_threshold, p_over);
  select * into draw from private.casino_demo_draw(me);
  outcome := private.casino_roll_result(draw.draw);
  is_win := case when p_over then outcome > p_threshold else outcome < p_threshold end;
  pay := case when is_win then pg_catalog.round(bet * terms.multiplier, 6) else 0 end;

  insert into public.casino_demo_rounds (user_id, game, seed_id, nonce, bet, threshold, roll_over, win_chance,
    multiplier, result, won, payout, request_id)
  values (me, 'roll', draw.seed_id, draw.nonce, bet, p_threshold, p_over, terms.win_chance,
    pg_catalog.round(terms.multiplier, 6), outcome, is_win, pay, p_request_id)
  returning id into new_round;
  perform private.casino_demo_post(me, 'round', pay - bet, new_round, 'casino-demo-round:' || new_round::text);

  return query select new_round, outcome, is_win, pay::numeric(20, 6)::text,
    (account.chips + pay - bet)::numeric(20, 6)::text, terms.win_chance::numeric(20, 6)::text,
    pg_catalog.round(terms.multiplier, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- 7. What the person sees and does -----------------------------------------------------------

-- Everything the "My limits" screen and the casino need about the caller's safety tools.
create function public.get_my_casino_safety()
returns table (age_confirmed boolean, min_age integer, locked_kind text, locked_until timestamptz,
               locked_permanent boolean, can_reopen boolean, reopens_at timestamptz,
               session_minutes integer, session_pending_minutes integer, session_pending_removal boolean,
               session_pending_at timestamptz, reminder_minutes integer, reminder_default_minutes integer,
               reminder_pending_minutes integer, reminder_pending_at timestamptz,
               break_periods text[], exclusion_periods text[], raise_wait text,
               session_started_at timestamptz, session_result text, reminder_due boolean,
               country_blocked boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  block public.casino_blocks;
  reopen public.casino_reopen_requests;
  limit_session record;
  limit_reminder record;
  cur_session public.casino_sessions;
  live boolean;
  need_age integer;
begin
  perform private.require_feature('casino_demo');
  need_age := private.setting_numeric('casino.min_age');
  block := private.casino_active_block(me);
  if block.id is not null then
    select * into reopen from public.casino_reopen_requests r where r.block_id = block.id;
  end if;
  limit_session := private.casino_limit(me, 'session_minutes');
  limit_reminder := private.casino_limit(me, 'reminder_minutes');
  select * into cur_session from public.casino_sessions s where s.user_id = me order by s.id desc limit 1;
  live := cur_session.id is not null
    and cur_session.last_bet_at > pg_catalog.now() - private.setting_duration('casino.session_gap');

  return query select
    exists (select 1 from public.casino_age_confirmations a where a.user_id = me and a.min_age >= need_age),
    need_age,
    block.kind, block.ends_at, block.id is not null and block.ends_at is null,
    coalesce(block.kind = 'exclusion' and block.ends_at <= pg_catalog.now() and reopen.block_id is null, false),
    reopen.effective_at,
    limit_session.minutes, limit_session.pending_minutes, limit_session.pending_removal, limit_session.pending_at,
    limit_reminder.minutes, private.casino_minutes(private.setting_duration('casino.reality_check_interval')),
    limit_reminder.pending_minutes, limit_reminder.pending_at,
    (select pg_catalog.array_agg(p order by p::interval)
     from pg_catalog.jsonb_array_elements_text(private.setting_value('casino.break_periods')) p
     where p <> 'permanent'),
    (select pg_catalog.array_agg(p order by p = 'permanent', case when p <> 'permanent' then p::interval end)
     from pg_catalog.jsonb_array_elements_text(private.setting_value('casino.exclusion_periods')) p),
    private.setting_value('casino.limit_raise_wait') #>> '{}',
    case when live then cur_session.started_at end,
    case when live then coalesce((select pg_catalog.sum(r.payout - r.bet) from public.casino_demo_rounds r
                                  where r.user_id = me and r.created_at >= cur_session.started_at), 0)::numeric(20, 6)::text end,
    live and pg_catalog.now() >= cur_session.checked_at + pg_catalog.make_interval(mins => limit_reminder.minutes),
    private.request_country() <> ''
      and private.setting_value('casino.demo_blocked_countries') ? private.request_country();
end;
$$;

-- Confirms the age the screen showed. It must be the current casino.min_age.
create function public.confirm_my_casino_age(p_min_age integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  perform private.require_feature('casino_demo');
  if p_min_age is distinct from private.setting_numeric('casino.min_age')::integer then
    raise exception 'The minimum age has changed; read it again' using errcode = 'invalid_parameter_value',
      hint = 'age_changed';
  end if;
  insert into public.casino_age_confirmations (user_id, min_age) values (me, p_min_age)
  on conflict do nothing;
end;
$$;

-- Sets a limit in minutes, or removes the session limit (null). Tightening is immediate;
-- loosening waits V7. Returns when it takes effect.
create function public.set_my_casino_limit(p_kind text, p_minutes integer, p_request_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  now_limit integer;
  max_minutes integer;
  starts timestamptz;
  earlier public.casino_limit_changes;
begin
  perform private.require_feature('casino_demo');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into earlier from public.casino_limit_changes c where c.request_id = p_request_id;
  if found then
    if earlier.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return earlier.effective_at;
  end if;
  if p_kind not in ('session_minutes', 'reminder_minutes') then
    raise exception 'Unknown limit' using errcode = 'invalid_parameter_value';
  end if;
  max_minutes := case when p_kind = 'reminder_minutes'
    then least(private.casino_minutes(private.setting_duration('casino.reality_check_interval')), 1440) else 1440 end;
  if (p_minutes is null and p_kind = 'reminder_minutes') or p_minutes < 1 or p_minutes > max_minutes then
    raise exception 'The limit is 1 to % minutes', max_minutes using errcode = 'invalid_parameter_value',
      hint = 'limit_out_of_range';
  end if;

  now_limit := (private.casino_limit(me, p_kind)).minutes;
  -- Loosening: a higher value, or none where there was one.
  if (p_minutes is null and now_limit is not null) or p_minutes > now_limit then
    starts := pg_catalog.now() + private.setting_duration('casino.limit_raise_wait');
  else
    starts := pg_catalog.now();
  end if;
  insert into public.casino_limit_changes (user_id, kind, minutes, effective_at, request_id)
  values (me, p_kind, p_minutes, starts, p_request_id);
  return starts;
end;
$$;

-- Starts a break or a self-exclusion for one of the offered periods. It cannot be undone.
create function public.start_my_casino_block(p_kind text, p_period text, p_request_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  offered jsonb;
  earlier public.casino_blocks;
  ends timestamptz;
begin
  perform private.require_feature('casino_demo');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into earlier from public.casino_blocks b where b.request_id = p_request_id;
  if found then
    if earlier.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return earlier.ends_at;
  end if;
  offered := case p_kind when 'break' then private.setting_value('casino.break_periods')
                         when 'exclusion' then private.setting_value('casino.exclusion_periods') end;
  if offered is null or not offered ? p_period or (p_kind = 'break' and p_period = 'permanent') then
    raise exception 'Choose one of the offered periods' using errcode = 'invalid_parameter_value',
      hint = 'period_not_offered';
  end if;
  ends := case when p_period = 'permanent' then null else pg_catalog.now() + p_period::interval end;
  insert into public.casino_blocks (user_id, kind, period, ends_at, request_id)
  values (me, p_kind, p_period, ends, p_request_id);
  return ends;
end;
$$;

-- After a self-exclusion has ended: asks to reopen. The casino reopens after V7.
create function public.request_my_casino_reopen(p_request_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  block public.casino_blocks;
  earlier public.casino_reopen_requests;
  starts timestamptz;
begin
  perform private.require_feature('casino_demo');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into earlier from public.casino_reopen_requests r where r.request_id = p_request_id;
  if found then
    if (select b.user_id from public.casino_blocks b where b.id = earlier.block_id) <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return earlier.effective_at;
  end if;
  block := private.casino_active_block(me);
  if block.id is null or block.kind <> 'exclusion' or block.ends_at is null or block.ends_at > pg_catalog.now()
     or exists (select 1 from public.casino_reopen_requests r where r.block_id = block.id) then
    raise exception 'There is no ended self-exclusion to reopen' using errcode = 'PT409', hint = 'nothing_to_reopen';
  end if;
  starts := pg_catalog.now() + private.setting_duration('casino.limit_raise_wait');
  insert into public.casino_reopen_requests (block_id, effective_at, request_id)
  values (block.id, starts, p_request_id);
  return starts;
end;
$$;

-- The person saw their session time and result and chose to go on.
create function public.continue_my_casino_session()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  update public.casino_sessions s set checked_at = pg_catalog.now()
  where s.id = (select s2.id from public.casino_sessions s2 where s2.user_id = me order by s2.id desc limit 1);
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on table public.casino_limit_changes, public.casino_blocks, public.casino_reopen_requests,
  public.casino_age_confirmations, public.casino_sessions
  from public, anon, authenticated, service_role;

revoke all on function private.casino_session_guard() from public, anon, authenticated, service_role;
revoke all on function private.casino_minutes(interval) from public, anon, authenticated, service_role;
revoke all on function private.casino_limit(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.casino_active_block(uuid) from public, anon, authenticated, service_role;
revoke all on function private.request_country() from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_safety(uuid) from public, anon, authenticated, service_role;

revoke all on function public.get_my_casino_safety() from public, anon, authenticated, service_role;
revoke all on function public.confirm_my_casino_age(integer) from public, anon, authenticated, service_role;
revoke all on function public.set_my_casino_limit(text, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.start_my_casino_block(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.request_my_casino_reopen(uuid) from public, anon, authenticated, service_role;
revoke all on function public.continue_my_casino_session() from public, anon, authenticated, service_role;

grant execute on function public.get_my_casino_safety() to authenticated;
grant execute on function public.confirm_my_casino_age(integer) to authenticated;
grant execute on function public.set_my_casino_limit(text, integer, uuid) to authenticated;
grant execute on function public.start_my_casino_block(text, text, uuid) to authenticated;
grant execute on function public.request_my_casino_reopen(uuid) to authenticated;
grant execute on function public.continue_my_casino_session() to authenticated;
