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
                    'disclosure_published', 'round_corrected', 'flag_reviewed'));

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
  reserve_now numeric;
  since timestamptz;
  loss numeric;
begin
  perform private.require_permission('casino.manage');
  select * into state from public.casino_state s where s.id;
  select a.balance into reserve_now from public.ledger_accounts a where a.id = reserve_id;
  since := greatest(private.casino_period_start('day'), coalesce(state.real_resumed_at, '-infinity'::timestamptz));
  -- The same measure as the reserve watch (C7, C8): the reserve is equity, a positive entry lowers it.
  select coalesce(pg_catalog.sum(e.amount), 0) into loss
  from public.ledger_transactions t
  join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
  where t.type = 'casino_round' and t.created_at >= since;
  return query select
    state.real_on, state.real_paused_at, state.real_resumed_at,
    array(select private.casino_real_missing()),
    reserve_now::numeric(20, 6)::text,
    pg_catalog.trunc(least(reserve_now, reserve_now * private.setting_numeric('casino.max_payout_reserve_percent') / 100), 6)::text,
    (select coalesce(-pg_catalog.sum(e.amount), 0) from public.ledger_transactions t
     join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
     where t.type = 'casino_funding')::numeric(20, 6)::text,
    (select coalesce(pg_catalog.sum(e.amount), 0) from public.ledger_transactions t
     join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
     where t.type = 'casino_defunding')::numeric(20, 6)::text,
    case when loss > 0 and reserve_now + loss > 0
      then pg_catalog.round(loss / (reserve_now + loss) * 100, 2)::text else '0' end,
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

-- 4b. Suspicion flags (rules §9.4) ---------------------------------------------------------------
--
-- A scan every hour raises flags for the admin to review. A flag only alerts: it blocks nothing
-- (D11). The values were approved by the owner on 2026-12-22 and stay editable in settings.

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('casino.flag_luck_min_rounds', 'casino', 'integer', 'count', 10, 100000, false, false,
    'Real rounds a player needs before their wins are tested against chance.'),
  ('casino.flag_luck_odds', 'casino', 'integer', 'count', 100, 1000000000, false, false,
    'A player is flagged when winning as often as they did has a chance below 1 in this number.'),
  ('casino.flag_bot_bets', 'casino', 'integer', 'count', 5, 1000, false, false,
    'Consecutive real bets looked at together for machine-like timing.'),
  ('casino.flag_bot_spread_ms', 'casino', 'integer', 'count', 1, 60000, false, false,
    'Those bets are flagged when the gaps between them differ by less than this many milliseconds.'),
  ('casino.flag_wash_window', 'casino', 'duration', null, null, null, false, false,
    'The period the money moved in and out of the casino is looked at over.'),
  ('casino.flag_wash_min_in', 'casino', 'decimal', 'usdt', 1, 1000000000, false, false,
    'Money moved into the casino within the period that is large enough to look at.'),
  ('casino.flag_wash_out_percent', 'casino', 'decimal', 'percent', 1, 100, false, false,
    'A player is flagged when they moved out at least this share of it and bet less than they moved in.');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('casino.flag_luck_min_rounds', '"200"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000001'),
  ('casino.flag_luck_odds', '"30000"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000002'),
  ('casino.flag_bot_bets', '"30"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000003'),
  ('casino.flag_bot_spread_ms', '"50"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000004'),
  ('casino.flag_wash_window', '"P7D"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000005'),
  ('casino.flag_wash_min_in', '"500"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000006'),
  ('casino.flag_wash_out_percent', '"90"', pg_catalog.now(), 'Approved by the owner (2026-12-22)',
    '5c5b0000-0000-4000-8000-000000000007');

-- Real money needs them set, like every other casino value (they are set above).
insert into public.feature_requirements (feature, setting_key)
select 'casino_real', s.key from public.settings s where s.key like 'casino.flag\_%';

-- A flag as raised; it is never changed or deleted.
create table public.casino_flags (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('luck', 'bot', 'wash', 'shared_device')),
  -- The device id for shared_device; empty otherwise.
  subject text not null default '' check (char_length(subject) <= 100),
  detail jsonb not null,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_flags enable row level security;
create index casino_flags_user on public.casino_flags (user_id, kind, subject, created_at);
create trigger append_only before update or delete on public.casino_flags
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_flags
  for each statement execute function private.casino_demo_append_only();

-- The admin's conclusion on a flag, once, with the reason.
create table public.casino_flag_reviews (
  id bigint generated always as identity primary key,
  flag_id bigint not null unique references public.casino_flags (id),
  decision text not null check (decision in ('cleared', 'confirmed')),
  reason text not null,
  actor uuid not null references public.profiles (id),
  request_id uuid not null unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_flag_reviews enable row level security;
create trigger append_only before update or delete on public.casino_flag_reviews
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_flag_reviews
  for each statement execute function private.casino_demo_append_only();

-- Raises a flag unless the same one (person, kind, subject) is still unreviewed or was raised in
-- the last 7 days, and tells the admins. True when it raised one.
create function private.casino_raise_flag(p_user uuid, p_kind text, p_subject text, p_detail jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
begin
  if exists (
    select 1 from public.casino_flags f
    where f.user_id = p_user and f.kind = p_kind and f.subject = p_subject
      and (f.created_at > pg_catalog.now() - interval '7 days'
           or not exists (select 1 from public.casino_flag_reviews r where r.flag_id = f.id))
  ) then
    return false;
  end if;
  insert into public.casino_flags (user_id, kind, subject, detail)
  values (p_user, p_kind, p_subject, p_detail)
  returning id into new_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.casino_flag',
    pg_catalog.jsonb_build_object('kind', p_kind, 'flag', new_id,
      'username', (select p.username from public.profiles p where p.id = p_user)),
    'admin.casino_flag:' || new_id || ':' || a
  from private.casino_admins() a
  on conflict (dedupe_key) do nothing;
  return true;
end;
$$;

-- Looks at real-money activity since p_since (the last two hours by default, so an hourly run
-- overlaps itself) and raises the flags it finds. Returns how many it raised. A kind whose
-- values are not set is skipped.
create function private.casino_flag_scan(p_since timestamptz default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  since timestamptz := coalesce(p_since, pg_catalog.now() - interval '2 hours');
  luck_rounds numeric := private.setting_numeric('casino.flag_luck_min_rounds');
  luck_odds numeric := private.setting_numeric('casino.flag_luck_odds');
  bot_bets integer := private.setting_numeric('casino.flag_bot_bets')::integer;
  bot_spread numeric := private.setting_numeric('casino.flag_bot_spread_ms');
  wash_window text := private.setting_value('casino.flag_wash_window') #>> '{}';
  wash_min numeric := private.setting_numeric('casino.flag_wash_min_in');
  wash_out numeric := private.setting_numeric('casino.flag_wash_out_percent');
  shared_limit numeric := private.setting_numeric('devices.shared_device_accounts');
  raised integer := 0;
  x record;
begin
  -- Wins far above chance: over all of the player's real rounds, with a continuity correction.
  if luck_rounds is not null and luck_odds is not null then
    for x in
      select s.user_id, s.rounds, s.wins, s.expected, s.z,
        0.5 * pg_catalog.erfc(s.z / pg_catalog.sqrt(2::double precision)) as chance
      from (
        select r.user_id, count(*) as rounds, count(*) filter (where r.won) as wins,
          pg_catalog.sum(r.win_chance / 100) as expected,
          ((count(*) filter (where r.won) - pg_catalog.sum(r.win_chance / 100) - 0.5)
            / pg_catalog.sqrt(pg_catalog.sum((r.win_chance / 100) * (1 - r.win_chance / 100))))::double precision as z
        from public.casino_rounds r
        where r.user_id in (select c.user_id from public.casino_rounds c where c.created_at >= since)
        group by r.user_id
      ) s
      where s.rounds >= luck_rounds and s.z > 0
    loop
      if x.chance < 1 / luck_odds then
        if private.casino_raise_flag(x.user_id, 'luck', '', pg_catalog.jsonb_build_object(
            'rounds', x.rounds, 'wins', x.wins, 'expected', pg_catalog.round(x.expected, 2),
            'chance', x.chance)) then
          raised := raised + 1;
        end if;
      end if;
    end loop;
  end if;

  -- Machine-like timing: bot_bets bets in a row whose gaps differ by less than bot_spread ms.
  if bot_bets is not null and bot_spread is not null then
    for x in
      with r as (
        select c.user_id, c.id,
          pg_catalog.row_number() over w as rn,
          extract(epoch from c.created_at - pg_catalog.lag(c.created_at) over w) * 1000 as gap_ms
        from public.casino_rounds c
        where c.created_at >= since
        window w as (partition by c.user_id order by c.created_at, c.id)
      ),
      runs as (
        select e.user_id, e.id as last_round,
          pg_catalog.max(g.gap_ms) - pg_catalog.min(g.gap_ms) as spread,
          pg_catalog.avg(g.gap_ms) as average, count(g.gap_ms) as gaps
        from r e
        join r g on g.user_id = e.user_id and g.rn between e.rn - (bot_bets - 2) and e.rn
        group by e.user_id, e.id
      )
      select distinct on (runs.user_id) runs.*
      from runs
      where runs.gaps = bot_bets - 1 and runs.spread < bot_spread
      order by runs.user_id, runs.spread
    loop
      if private.casino_raise_flag(x.user_id, 'bot', '', pg_catalog.jsonb_build_object(
          'bets', bot_bets, 'last_round', x.last_round, 'spread_ms', pg_catalog.round(x.spread, 1),
          'average_gap_ms', pg_catalog.round(x.average, 1))) then
        raised := raised + 1;
      end if;
    end loop;
  end if;

  -- Money passed through: moved in, mostly moved out again, with less bet than moved in.
  if wash_window is not null and wash_min is not null and wash_out is not null then
    for x in
      select m.user_id, m.moved_in, m.moved_out,
        (select coalesce(pg_catalog.sum(c.bet), 0) from public.casino_rounds c
         where c.user_id = m.user_id and c.created_at >= pg_catalog.now() - wash_window::interval) as wagered
      from (
        select a.owner_id as user_id,
          coalesce(-pg_catalog.sum(e.amount) filter (where t.type = 'casino_transfer_in'), 0) as moved_in,
          coalesce(pg_catalog.sum(e.amount) filter (where t.type = 'casino_transfer_out'), 0) as moved_out
        from public.ledger_transactions t
        join public.ledger_entries e on e.transaction_id = t.id
        join public.ledger_accounts a on a.id = e.account_id and a.code = 'casino'
        where t.type in ('casino_transfer_in', 'casino_transfer_out')
          and t.created_at >= pg_catalog.now() - wash_window::interval
          and a.owner_id in (
            select a2.owner_id from public.ledger_transactions t2
            join public.ledger_entries e2 on e2.transaction_id = t2.id
            join public.ledger_accounts a2 on a2.id = e2.account_id and a2.code = 'casino'
            where t2.type = 'casino_transfer_out' and t2.created_at >= since)
        group by a.owner_id
      ) m
    loop
      if x.moved_in >= wash_min and x.moved_out >= x.moved_in * wash_out / 100 and x.wagered < x.moved_in then
        if private.casino_raise_flag(x.user_id, 'wash', '', pg_catalog.jsonb_build_object(
            'window', wash_window, 'moved_in', x.moved_in::text, 'moved_out', x.moved_out::text,
            'wagered', x.wagered::text)) then
          raised := raised + 1;
        end if;
      end if;
    end loop;
  end if;

  -- A device shared with other accounts (the device system, step 1.9d), for real players.
  if shared_limit is not null then
    for x in
      select mine.user_id, mine.device_id,
        (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', o.user_id, 'username', p.username)
                order by p.username)
         from (select distinct s.user_id from public.device_sightings s
               where s.device_id = mine.device_id and s.user_id <> mine.user_id) o
         join public.profiles p on p.id = o.user_id) as others
      from (select distinct s.user_id, s.device_id from public.device_sightings s
            where s.user_id in (select c.user_id from public.casino_rounds c where c.created_at >= since)) mine
      where (select count(distinct s.user_id) from public.device_sightings s
             where s.device_id = mine.device_id) >= shared_limit
    loop
      if private.casino_raise_flag(x.user_id, 'shared_device', x.device_id::text,
          pg_catalog.jsonb_build_object('accounts', x.others)) then
        raised := raised + 1;
      end if;
    end loop;
  end if;

  return raised;
end;
$$;

-- The flags, newest first, with their review when there is one.
create function public.admin_get_casino_flags(p_open_only boolean, p_limit integer)
returns table (id bigint, user_id uuid, username text, kind text, subject text, detail jsonb,
               created_at timestamptz, decision text, review_reason text, reviewer_username text,
               reviewed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'The limit is 1 to 200' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select f.id, f.user_id, p.username, f.kind, f.subject, f.detail, f.created_at,
      r.decision, r.reason, rp.username, r.created_at
    from public.casino_flags f
    join public.profiles p on p.id = f.user_id
    left join public.casino_flag_reviews r on r.flag_id = f.id
    left join public.profiles rp on rp.id = r.actor
    where not coalesce(p_open_only, false) or r.id is null
    order by f.created_at desc, f.id desc
    limit p_limit;
end;
$$;

-- Records the admin's conclusion on a flag. It changes nothing else: any action on the account
-- is taken separately.
create function public.admin_review_casino_flag(
  p_flag bigint,
  p_decision text,
  p_reason text,
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.casino_flag_reviews;
  flag public.casino_flags;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  select * into seen from public.casino_flag_reviews r where r.request_id = p_request_id;
  if found then
    if seen.flag_id is distinct from p_flag or seen.decision is distinct from p_decision then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return;
  end if;
  if p_decision is null or p_decision not in ('cleared', 'confirmed') then
    raise exception 'The decision is cleared or confirmed' using errcode = 'invalid_parameter_value',
      hint = 'bad_input';
  end if;
  select * into flag from public.casino_flags f where f.id = p_flag for update;
  if not found then
    raise exception 'No flag with this id' using errcode = 'PT409', hint = 'not_found';
  end if;
  if exists (select 1 from public.casino_flag_reviews r where r.flag_id = p_flag) then
    raise exception 'This flag was already reviewed' using errcode = 'PT409', hint = 'already_reviewed';
  end if;
  insert into public.casino_flag_reviews (flag_id, decision, reason, actor, request_id)
  values (p_flag, p_decision, pg_catalog.btrim(p_reason), auth.uid(), p_request_id);
  perform private.casino_record('flag_reviewed', null, pg_catalog.jsonb_build_object(
    'flag', p_flag, 'kind', flag.kind, 'user', flag.user_id, 'decision', p_decision), p_reason, p_request_id);
end;
$$;

do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('casino-flag-scan', '5 * * * *', 'select private.casino_flag_scan()');
  end if;
end;
$$;

-- 5. Notifications ------------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('casino.correction', 'money', true, true),
  ('admin.casino_check', 'admin', true, true),
  ('admin.casino_flag', 'admin', true, true);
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
revoke all on function private.casino_raise_flag(uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.casino_flag_scan(timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_flags(boolean, integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_review_casino_flag(bigint, text, text, uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_correct_casino_round(bigint, text, text, text, uuid) to authenticated;
grant execute on function public.admin_get_casino_real_stats() to authenticated;
grant execute on function public.admin_get_casino_real_overview() to authenticated;
grant execute on function public.admin_get_casino_top_wins(integer) to authenticated;
grant execute on function public.admin_get_casino_round(bigint) to authenticated;
grant execute on function public.admin_get_casino_corrections(integer, bigint) to authenticated;
grant execute on function public.admin_get_casino_daily_checks(integer) to authenticated;
grant execute on function public.admin_get_casino_flags(boolean, integer) to authenticated;
grant execute on function public.admin_review_casino_flag(bigint, text, text, uuid) to authenticated;
