-- Step 5c-5b: oversight of the real-money casino (rules: docs/rules/casino.md §5.7, §9.3, §10).
--
-- What this adds:
--   1. Monitoring for the admin: real rounds per game (today, this month, all time), the reserve,
--      what it can pay, today's drop, the biggest wins today, and one round in full.
--   2. Corrections of a proven system error (§10): one per round, within V11, with a reason and
--      evidence, in both directions. A correction in the player's favour comes from the casino
--      reserve; one against the player takes from their casino balance, then from available, and
--      never below zero (what cannot be taken is recorded as a shortfall).
--   3. The daily casino check (§5.7), every day at 00:10 UTC for the day before: per game the
--      rounds, bets, payouts and return, the reserve at the start and end of the day, and an alert
--      when a game's return over all time is further than V6 from the expected 100 − E.
--
-- Suspicion flags (§9.4) come in a later migration, once the owner sets their values.

-- 1. Ledger -------------------------------------------------------------------------------------

insert into public.ledger_transaction_types (key, description, category) values
  ('casino_correction', 'A correction of a real casino round after a proven system error, with its evidence.',
    'casino_round');

alter table public.casino_actions drop constraint casino_actions_action_check;
alter table public.casino_actions add constraint casino_actions_action_check
  check (action in ('kill_on', 'kill_off', 'game_on', 'game_off', 'wheel_add', 'wheel_on', 'wheel_off',
                    'real_on', 'real_off', 'real_paused', 'real_resume', 'reserve_funded', 'reserve_withdrawn',
                    'disclosure_published', 'round_corrected'));

-- 2. Corrections --------------------------------------------------------------------------------

create table public.casino_corrections (
  id bigint generated always as identity primary key,
  round_id bigint not null unique references public.casino_rounds (id),
  user_id uuid not null references public.profiles (id),
  old_payout numeric(20, 6) not null check (old_payout >= 0),
  true_payout numeric(20, 6) not null check (true_payout >= 0),
  -- true_payout − old_payout: above zero in the player's favour.
  difference numeric(20, 6) not null check (difference <> 0 and difference = true_payout - old_payout),
  -- What actually moved: the whole difference in the player's favour; against the player, what
  -- their casino and available balances held. The rest is the shortfall.
  moved numeric(20, 6) not null check (moved >= 0 and moved <= pg_catalog.abs(difference)),
  shortfall numeric(20, 6) not null check (shortfall = pg_catalog.abs(difference) - moved),
  ledger_transaction_id bigint unique references public.ledger_transactions (id),
  reason text not null,
  evidence text not null check (pg_catalog.char_length(pg_catalog.btrim(evidence)) between 10 and 4000),
  actor uuid not null references auth.users (id),
  request_id uuid not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  check ((ledger_transaction_id is null) = (moved = 0))
);
alter table public.casino_corrections enable row level security;
create index casino_corrections_user on public.casino_corrections (user_id, created_at desc);

create trigger append_only before update or delete on public.casino_corrections
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_corrections
  for each statement execute function private.casino_demo_append_only();

create function public.admin_correct_casino_round(
  p_round bigint,
  p_true_payout text,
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
  seen public.casino_corrections;
  round public.casino_rounds;
  window_text text;
  true_payout numeric(20, 6);
  difference numeric(20, 6);
  from_casino numeric(20, 6) := 0;
  from_available numeric(20, 6) := 0;
  have numeric;
  moved numeric(20, 6);
  entries jsonb;
  posted bigint;
  new_id bigint;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  select * into seen from public.casino_corrections c where c.request_id = p_request_id;
  if found then
    if seen.round_id is distinct from p_round then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return seen.id;
  end if;
  if p_evidence is null or pg_catalog.char_length(pg_catalog.btrim(p_evidence)) not between 10 and 4000 then
    raise exception 'The evidence needs 10 to 4000 characters' using errcode = 'invalid_parameter_value',
      hint = 'bad_evidence';
  end if;
  if p_true_payout is null or p_true_payout !~ '^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$' then
    raise exception 'The true payout is a number with up to 6 decimals' using errcode = 'invalid_parameter_value',
      hint = 'bad_input';
  end if;
  true_payout := p_true_payout::numeric;

  select * into round from public.casino_rounds r where r.id = p_round;
  if not found then
    raise exception 'No round with this id' using errcode = 'PT409', hint = 'not_found';
  end if;
  -- One person's money moves at a time.
  perform 1 from public.profiles p where p.id = round.user_id for update;
  if exists (select 1 from public.casino_corrections c where c.round_id = p_round) then
    raise exception 'This round was already corrected' using errcode = 'PT409', hint = 'already_corrected';
  end if;
  window_text := private.setting_value('casino.correction_window') #>> '{}';
  if window_text is null then
    raise exception 'The correction window is not set yet' using errcode = 'PT503', hint = 'missing';
  end if;
  if pg_catalog.now() - round.created_at > window_text::interval then
    raise exception 'The time for correcting this round has passed' using errcode = 'PT409', hint = 'too_late';
  end if;
  if true_payout > round.bet * private.setting_numeric('casino.max_multiplier') then
    raise exception 'No round can pay more than the bet times the largest multiplier'
      using errcode = 'invalid_parameter_value', hint = 'above_max_multiplier';
  end if;
  difference := true_payout - round.payout;
  if difference = 0 then
    raise exception 'This payout is the one already paid: nothing to correct' using errcode = 'PT409',
      hint = 'no_difference';
  end if;

  if difference > 0 then
    -- In the player's favour, from the casino reserve, to where the round was played.
    moved := difference;
    entries := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', difference::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino', round.user_id),
        'amount', (-difference)::text));
  else
    -- Against the player: from the casino balance first, then available, never below zero.
    select a.balance into have from public.ledger_accounts a
    where a.id = private.ledger_account('casino', round.user_id) for update;
    from_casino := least(-difference, greatest(coalesce(have, 0), 0));
    select a.balance into have from public.ledger_accounts a
    where a.id = private.ledger_account('available', round.user_id) for update;
    from_available := least(-difference - from_casino, greatest(coalesce(have, 0), 0));
    moved := from_casino + from_available;
    entries := '[]'::jsonb;
    if from_casino > 0 then
      entries := entries || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'account', private.ledger_account('casino', round.user_id), 'amount', from_casino::text));
    end if;
    if from_available > 0 then
      entries := entries || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'account', private.ledger_account('available', round.user_id), 'amount', from_available::text));
    end if;
    if moved > 0 then
      entries := entries || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'account', private.ledger_account('casino_reserve'), 'amount', (-moved)::text));
    end if;
  end if;

  if moved > 0 then
    posted := private.post_transaction('casino_correction', 'casino-correction:' || p_round::text, entries,
      p_reason, 'casino_round', p_round::text);
  end if;

  insert into public.casino_corrections (round_id, user_id, old_payout, true_payout, difference, moved, shortfall,
    ledger_transaction_id, reason, evidence, actor, request_id)
  values (p_round, round.user_id, round.payout, true_payout, difference, moved,
    pg_catalog.abs(difference) - moved, posted, p_reason, pg_catalog.btrim(p_evidence), auth.uid(), p_request_id)
  returning id into new_id;

  perform private.casino_record('round_corrected', round.game,
    pg_catalog.jsonb_build_object('round_id', p_round, 'correction_id', new_id, 'difference', difference::text,
      'moved', moved::text),
    p_reason, p_request_id);

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (round.user_id, 'casino.correction',
    pg_catalog.jsonb_build_object('round_id', p_round, 'difference', difference::text, 'moved', moved::text,
      'reason', p_reason),
    'casino.correction:' || new_id::text)
  on conflict (dedupe_key) do nothing;
  return new_id;
end;
$$;

-- 3. Monitoring ---------------------------------------------------------------------------------

-- Real rounds per game: today, this month and all time (UTC).
create function public.admin_get_casino_real_stats()
returns table (game text, period text, rounds bigint, players bigint, bet_total text, paid_total text,
               house_net text, rtp_percent text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');
  month_start timestamptz := pg_catalog.date_trunc('month', pg_catalog.now(), 'UTC');
begin
  perform private.require_permission('casino.manage');
  return query
    select g.key, p.period, pg_catalog.count(r.id), pg_catalog.count(distinct r.user_id),
      coalesce(pg_catalog.sum(r.bet), 0)::numeric(20, 6)::text,
      coalesce(pg_catalog.sum(r.payout), 0)::numeric(20, 6)::text,
      coalesce(pg_catalog.sum(r.bet - r.payout), 0)::numeric(20, 6)::text,
      pg_catalog.trim_scale(pg_catalog.round(pg_catalog.sum(r.payout) * 100 / nullif(pg_catalog.sum(r.bet), 0), 4))::text
    from public.casino_games g
    cross join (values ('today', day_start, 1), ('month', month_start, 2), ('all', '-infinity'::timestamptz, 3))
      as p(period, since, ord)
    left join public.casino_rounds r on r.game = g.key and r.created_at >= p.since
    group by g.key, p.period, p.ord
    order by array_position(array['roll', 'rise', 'wheel'], g.key), g.key, p.ord;
end;
$$;

-- The reserve and the master switch at a glance.
create function public.admin_get_casino_real_overview()
returns table (real_on boolean, paused_at timestamptz, resumed_at timestamptz, missing text[], reserve text,
               max_payout text, funded_total text, withdrawn_total text, drop_today_percent text,
               players_today bigint, casino_balances text, corrections_shortfall text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.casino_state;
  reserve_id bigint := private.ledger_account('casino_reserve');
  reserve numeric;
  since timestamptz;
  loss numeric;
begin
  perform private.require_permission('casino.manage');
  select * into state from public.casino_state s where s.id;
  select a.balance into reserve from public.ledger_accounts a where a.id = reserve_id;
  since := greatest(private.casino_period_start('day'), coalesce(state.real_resumed_at, '-infinity'::timestamptz));
  -- The same measure as the reserve watch (C7, C8): the reserve is equity, a positive entry lowers it.
  select coalesce(pg_catalog.sum(e.amount), 0) into loss
  from public.ledger_transactions t
  join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
  where t.type = 'casino_round' and t.created_at >= since;
  return query select
    state.real_on, state.real_paused_at, state.real_resumed_at,
    array(select private.casino_real_missing()),
    reserve::numeric(20, 6)::text,
    pg_catalog.trunc(least(reserve, reserve * private.setting_numeric('casino.max_payout_reserve_percent') / 100), 6)::text,
    (select coalesce(-pg_catalog.sum(e.amount), 0) from public.ledger_transactions t
     join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
     where t.type = 'casino_funding')::numeric(20, 6)::text,
    (select coalesce(pg_catalog.sum(e.amount), 0) from public.ledger_transactions t
     join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
     where t.type = 'casino_defunding')::numeric(20, 6)::text,
    case when loss > 0 and reserve + loss > 0
      then pg_catalog.round(loss / (reserve + loss) * 100, 2)::text else '0' end,
    (select pg_catalog.count(distinct r.user_id) from public.casino_rounds r
     where r.created_at >= private.casino_period_start('day')),
    (select coalesce(pg_catalog.sum(a.balance), 0) from public.ledger_accounts a
     where a.code = 'casino' and a.owner_id is not null)::numeric(20, 6)::text,
    (select coalesce(pg_catalog.sum(c.shortfall), 0) from public.casino_corrections c)::numeric(20, 6)::text;
end;
$$;

-- Today's biggest wins (payout above the bet), largest first.
create function public.admin_get_casino_top_wins(p_limit integer)
returns table (round_id bigint, username text, game text, bet text, payout text, net text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'The limit is 1 to 100' using errcode = 'invalid_parameter_value';
  end if;
  return query select r.id, p.username, r.game, r.bet::text, r.payout::text, (r.payout - r.bet)::text, r.created_at
    from public.casino_rounds r
    join public.profiles p on p.id = r.user_id
    where r.created_at >= private.casino_period_start('day') and r.payout > r.bet
    order by r.payout - r.bet desc, r.id desc
    limit p_limit;
end;
$$;

-- One real round in full, for a dispute or a correction.
create function public.admin_get_casino_round(p_round bigint)
returns table (id bigint, user_id uuid, username text, game text, bet text, threshold integer, roll_over boolean,
               win_chance text, multiplier text, result integer, won boolean, payout text, rise_target text,
               rise_stop text, wheel_table_id bigint, wheel_segment integer, seed_id bigint, nonce bigint,
               server_seed_hash text, client_seed text, server_seed text, created_at timestamptz,
               correction_id bigint, true_payout text, correctable_until timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  window_text text := private.setting_value('casino.correction_window') #>> '{}';
begin
  perform private.require_permission('casino.manage');
  return query select r.id, r.user_id, p.username, r.game, r.bet::text, r.threshold, r.roll_over,
      r.win_chance::text, r.multiplier::text, r.result, r.won, r.payout::text, r.rise_target::text,
      r.rise_stop::text, r.wheel_table_id, r.wheel_segment, r.seed_id, r.nonce, s.server_seed_hash, s.client_seed,
      s.revealed_server_seed, r.created_at, c.id, c.true_payout::text,
      case when window_text is null then null else r.created_at + window_text::interval end
    from public.casino_rounds r
    join public.profiles p on p.id = r.user_id
    join private.casino_seeds s on s.id = r.seed_id
    left join public.casino_corrections c on c.round_id = r.id
    where r.id = p_round;
end;
$$;

-- The corrections, newest first, a page at a time.
create function public.admin_get_casino_corrections(p_limit integer, p_before bigint default null)
returns table (id bigint, round_id bigint, username text, game text, old_payout text, true_payout text,
               difference text, moved text, shortfall text, reason text, evidence text, actor_username text,
               created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'The limit is 1 to 100' using errcode = 'invalid_parameter_value';
  end if;
  return query select c.id, c.round_id, p.username, r.game, c.old_payout::text, c.true_payout::text,
      c.difference::text, c.moved::text, c.shortfall::text, c.reason, c.evidence,
      (select q.username from public.profiles q where q.id = c.actor), c.created_at
    from public.casino_corrections c
    join public.casino_rounds r on r.id = c.round_id
    join public.profiles p on p.id = c.user_id
    where p_before is null or c.id < p_before
    order by c.id desc
    limit p_limit;
end;
$$;

-- 4. The daily check ----------------------------------------------------------------------------

create table public.casino_daily_checks (
  day date primary key,
  -- Per game: rounds, players, bet, paid, house_net, rtp (the day), rtp_all (to the end of the day).
  games jsonb not null,
  reserve_start numeric(20, 6) not null,
  reserve_end numeric(20, 6) not null,
  expected_rtp numeric(20, 6) not null,
  problems text[] not null default '{}',
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_daily_checks enable row level security;

create trigger append_only before update or delete on public.casino_daily_checks
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_daily_checks
  for each statement execute function private.casino_demo_append_only();

-- The casino reserve as it stood at a moment, from the ledger.
create function private.casino_reserve_at(p_at timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(-pg_catalog.sum(e.amount), 0)
  from public.ledger_entries e
  join public.ledger_transactions t on t.id = e.transaction_id
  where e.account_id = private.ledger_account('casino_reserve') and t.created_at < p_at
$$;

-- Checks a finished UTC day (yesterday by default). Runs once per day; a second call returns the
-- first result. Alerts the casino admins when a game's return over all time is further than V6
-- from the expected 100 − E (an unset V6 checks nothing).
create function private.casino_daily_check(p_day date default null)
returns public.casino_daily_checks
language plpgsql
security definer
set search_path = ''
as $$
declare
  check_day date := coalesce(p_day, (pg_catalog.now() at time zone 'UTC')::date - 1);
  day_start timestamptz := (check_day::timestamp at time zone 'UTC');
  day_end timestamptz := ((check_day + 1)::timestamp at time zone 'UTC');
  done public.casino_daily_checks;
  expected numeric := 100 - private.setting_numeric('casino.house_edge_percent');
  drift numeric;
  found_problems text[] := '{}'::text[];
  per_game jsonb;
begin
  if check_day >= (pg_catalog.now() at time zone 'UTC')::date then
    raise exception 'Only a finished day can be checked' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.casino_daily_checks c where c.day = check_day;
  if found then
    return done;
  end if;
  if private.setting_value('casino.rtp_alert_drift_percent') is not null then
    drift := private.setting_numeric('casino.rtp_alert_drift_percent');
  end if;

  select coalesce(pg_catalog.jsonb_object_agg(g.key, pg_catalog.jsonb_build_object(
      'rounds', d.rounds, 'players', d.players, 'bet', d.bet::text, 'paid', d.paid::text,
      'house_net', (d.bet - d.paid)::text,
      'rtp', case when d.bet > 0 then pg_catalog.round(d.paid * 100 / d.bet, 4)::text end,
      'rtp_all', case when a.bet > 0 then pg_catalog.round(a.paid * 100 / a.bet, 4)::text end)), '{}'::jsonb),
    coalesce(pg_catalog.array_agg('rtp_drift:' || g.key order by g.key)
      filter (where drift is not null and a.bet > 0 and pg_catalog.abs(a.paid * 100 / a.bet - expected) > drift),
      '{}'::text[])
  into per_game, found_problems
  from public.casino_games g
  cross join lateral (
    select pg_catalog.count(*) as rounds, pg_catalog.count(distinct r.user_id) as players,
      coalesce(pg_catalog.sum(r.bet), 0)::numeric(20, 6) as bet, coalesce(pg_catalog.sum(r.payout), 0)::numeric(20, 6) as paid
    from public.casino_rounds r
    where r.game = g.key and r.created_at >= day_start and r.created_at < day_end
  ) d
  cross join lateral (
    select coalesce(pg_catalog.sum(r.bet), 0) as bet, coalesce(pg_catalog.sum(r.payout), 0) as paid
    from public.casino_rounds r
    where r.game = g.key and r.created_at < day_end
  ) a;

  insert into public.casino_daily_checks (day, games, reserve_start, reserve_end, expected_rtp, problems)
  values (check_day, per_game, private.casino_reserve_at(day_start), private.casino_reserve_at(day_end), expected,
    found_problems)
  returning * into done;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.casino_check',
    pg_catalog.jsonb_build_object('game', pg_catalog.split_part(p, ':', 2), 'day', check_day,
      'rtp', per_game -> pg_catalog.split_part(p, ':', 2) ->> 'rtp_all', 'expected', expected::text),
    'admin.casino_check:' || check_day || ':' || p || ':' || a
  from private.casino_admins() a, pg_catalog.unnest(found_problems) p
  on conflict (dedupe_key) do nothing;
  return done;
end;
$$;

create function public.admin_get_casino_daily_checks(p_limit integer)
returns table (day date, games jsonb, reserve_start text, reserve_end text, expected_rtp text, problems text[],
               created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  if p_limit is null or p_limit not between 1 and 366 then
    raise exception 'The limit is 1 to 366' using errcode = 'invalid_parameter_value';
  end if;
  return query select c.day, c.games, c.reserve_start::text, c.reserve_end::text, c.expected_rtp::text, c.problems,
      c.created_at
    from public.casino_daily_checks c order by c.day desc limit p_limit;
end;
$$;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('casino-daily-check', '10 0 * * *', 'select private.casino_daily_check()');
  end if;
end;
$$;

-- 5. Notifications ------------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('casino.correction', 'money', true, true),
  ('admin.casino_check', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- 6. What must always be true -------------------------------------------------------------------

-- Each correction agrees with its ledger transaction, and the corrections leave no round with two.
create function private.casino_correction_problems()
returns table (problem text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'correction ' || c.id || ' moved ' || c.moved || ' but its transaction moves '
         || coalesce(pg_catalog.abs(e.amount)::text, 'nothing')
  from public.casino_corrections c
  left join public.ledger_entries e on e.transaction_id = c.ledger_transaction_id
    and e.account_id = private.ledger_account('casino_reserve')
  where c.moved <> coalesce(pg_catalog.abs(e.amount), 0)
  union all
  select 'casino_correction transaction ' || t.id || ' has no correction'
  from public.ledger_transactions t
  where t.type = 'casino_correction'
    and not exists (select 1 from public.casino_corrections c where c.ledger_transaction_id = t.id)
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on function public.admin_correct_casino_round(bigint, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_real_stats() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_real_overview() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_top_wins(integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_round(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_corrections(integer, bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_daily_checks(integer) from public, anon, authenticated, service_role;
revoke all on function private.casino_reserve_at(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.casino_daily_check(date) from public, anon, authenticated, service_role;
revoke all on function private.casino_correction_problems() from public, anon, authenticated, service_role;

grant execute on function public.admin_correct_casino_round(bigint, text, text, text, uuid) to authenticated;
grant execute on function public.admin_get_casino_real_stats() to authenticated;
grant execute on function public.admin_get_casino_real_overview() to authenticated;
grant execute on function public.admin_get_casino_top_wins(integer) to authenticated;
grant execute on function public.admin_get_casino_round(bigint) to authenticated;
grant execute on function public.admin_get_casino_corrections(integer, bigint) to authenticated;
grant execute on function public.admin_get_casino_daily_checks(integer) to authenticated;
