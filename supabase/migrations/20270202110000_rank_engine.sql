-- Task 2.1, part B: the team rank engine and referral shares by rank. Plan approved by the
-- owner on 2026-12-22:
-- 1. Active member = joined a real trade (not refunded) within ranks.active_window, as on the
--    Team screen. A rank needs ranks.<rank>.direct_active active direct referees and
--    ranks.<rank>.gen2_active active second-generation ones. Never team capital.
-- 2. Upgrade is immediate: private.user_rank returns the higher of the stored rank and the
--    rank the live counts reach, so a trade closed the moment a rank is reached pays its
--    shares. The stored rank and its history catch up when a member of the team joins a
--    trade, when the user opens their rank, and in the daily check.
-- 3. Downgrade only after the counts stayed below the rank for ranks.downgrade_grace, and
--    never before the user was told ranks.downgrade_notice in advance. The owner has not
--    set the notice yet (new setting, empty), so nobody moves down until it is set
--    (feature rank_downgrade). Going back up to the rank, at any check, starts the count again.
-- 4. Closing a trade pays each referrer the share of their own rank at that moment:
--    ranks.<rank>.gen1_share for the direct referrer, ranks.<rank>.gen2_share for the one
--    above. Shares stay a percent of the platform's fee only, two generations only, and
--    only while referral.enabled is on. Shares are fixed on the result line at closing.
-- 5. The admin can pin a rank, and suspend or resume one referrer's rewards, each with a
--    reason and a fresh two-factor code, recorded and audited. A suspended referrer's share
--    is 0 and stays with the platform; nobody else gets it.
-- 6. Because a direct referrer and the one above may hold different ranks, the highest
--    gen-1 share plus the highest gen-2 share must stay under 100% (settings rule).
-- 7. The settings in force now apply. p_as_of moves only the activity window and the times
--    recorded; it is now in production and lets the tests look at other days.

-- Settings ----------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('ranks.downgrade_notice', 'ranks', 'duration', null, null, null, false, false,
    'How long before a rank downgrade the referrer is told.');

insert into public.feature_requirements (feature, setting_key) values
  ('rank_downgrade', 'ranks.downgrade_notice');

-- The rules between settings, with one more: different ranks meet on one trade.
create or replace function private.settings_problems(as_of timestamptz)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  levels text[] := array['bronze', 'silver', 'gold', 'platinum', 'diamond'];
  ranks text[] := array['member', 'ambassador', 'gold_ambassador', 'partner'];
  lower_value numeric;
  upper_value numeric;
  top_first numeric := 0;
  top_second numeric := 0;
  measure text;
begin
  -- Each level starts above the one before it. A level has a lower bound only, so every
  -- capital belongs to exactly one level.
  for i in 2 .. pg_catalog.array_length(levels, 1) loop
    lower_value := (private.setting_value('levels.' || levels[i - 1] || '.min_capital', as_of) #>> '{}')::numeric;
    upper_value := (private.setting_value('levels.' || levels[i] || '.min_capital', as_of) #>> '{}')::numeric;
    if lower_value >= upper_value then
      return next pg_catalog.format('Level %s must start above level %s', levels[i], levels[i - 1]);
    end if;
  end loop;

  -- A higher rank never asks for fewer active members.
  foreach measure in array array['direct_active', 'gen2_active'] loop
    for i in 2 .. pg_catalog.array_length(ranks, 1) loop
      lower_value := (private.setting_value('ranks.' || ranks[i - 1] || '.' || measure, as_of) #>> '{}')::numeric;
      upper_value := (private.setting_value('ranks.' || ranks[i] || '.' || measure, as_of) #>> '{}')::numeric;
      if lower_value > upper_value then
        return next pg_catalog.format('Rank %s must not need fewer %s than rank %s', ranks[i], measure, ranks[i - 1]);
      end if;
    end loop;
  end loop;

  -- Referral shares come out of the platform's fee and must leave part of it.
  for i in 1 .. pg_catalog.array_length(ranks, 1) loop
    lower_value := (private.setting_value('ranks.' || ranks[i] || '.gen1_share', as_of) #>> '{}')::numeric;
    upper_value := (private.setting_value('ranks.' || ranks[i] || '.gen2_share', as_of) #>> '{}')::numeric;
    if lower_value + upper_value >= 100 then
      return next pg_catalog.format('The two referral shares of rank %s must stay under 100%%', ranks[i]);
    end if;
    top_first := greatest(top_first, coalesce(lower_value, 0));
    top_second := greatest(top_second, coalesce(upper_value, 0));
  end loop;
  -- A direct referrer and the one above may hold different ranks on the same trade.
  if top_first + top_second >= 100 then
    return next 'The highest first-generation share plus the highest second-generation share must stay under 100%';
  end if;
end;
$$;

-- Ranks --------------------------------------------------------------------------------

-- The team ranks, lowest first. The settings and the screens use the same names.
create function private.rank_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['member', 'ambassador', 'gold_ambassador', 'partner']::text[];
$$;

-- A rank's place, 1 for the lowest; null for an unknown name.
create function private.rank_position(p_rank text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.array_position(private.rank_names(), p_rank);
$$;

-- How many of a user's direct and second-generation referees were active at p_as_of.
create function private.team_active_counts(p_user uuid, p_as_of timestamptz default pg_catalog.now())
returns table (direct_active integer, second_active integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := p_as_of - private.setting_duration('ranks.active_window');
begin
  return query
  with first_gen as (
    select p.id from public.profiles p where p.referrer_id = p_user
  ),
  second_gen as (
    select p.id from public.profiles p join first_gen f on p.referrer_id = f.id
  ),
  active as (
    select distinct t.user_id from public.trade_participations t
    where t.status <> 'refunded' and t.joined_at >= since and t.joined_at <= p_as_of
      and t.user_id in (select f.id from first_gen f union all select s.id from second_gen s)
  )
  select
    (select pg_catalog.count(*)::integer from first_gen f join active a on a.user_id = f.id),
    (select pg_catalog.count(*)::integer from second_gen s join active a on a.user_id = s.id);
end;
$$;

-- The highest rank whose two counts the team reaches.
create function private.rank_for_counts(p_direct integer, p_second integer)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  names text[] := private.rank_names();
begin
  for i in reverse pg_catalog.array_length(names, 1) .. 2 loop
    if p_direct >= private.setting_numeric('ranks.' || names[i] || '.direct_active')
      and p_second >= private.setting_numeric('ranks.' || names[i] || '.gen2_active')
    then
      return names[i];
    end if;
  end loop;
  return names[1];
end;
$$;

-- State ---------------------------------------------------------------------------------

-- Each account's stored rank. No row means Member with nothing pending and rewards on.
create table public.user_ranks (
  user_id uuid primary key references public.profiles (id),
  team_rank text not null check (team_rank in ('member', 'ambassador', 'gold_ambassador', 'partner')),
  changed_at timestamptz not null,
  -- The first check that found the counts below the rank; null when they are not below.
  below_since timestamptz,
  -- When the user was told of the coming downgrade; null when no notice is out.
  notice_sent_at timestamptz check (notice_sent_at is null or below_since is not null),
  -- A rank the admin pinned, and until when (null: until lifted).
  pinned_rank text check (pinned_rank in ('member', 'ambassador', 'gold_ambassador', 'partner')),
  pinned_until timestamptz check (pinned_until is null or pinned_rank is not null),
  -- The admin stopped this referrer's rewards: their shares are 0 until resumed.
  rewards_suspended boolean not null default false
);
alter table public.user_ranks enable row level security;
create index user_ranks_watch on public.user_ranks (user_id)
  where team_rank <> 'member' or below_since is not null or pinned_rank is not null;

-- Every change of a stored rank, every pin and every suspension, for history and disputes.
create table public.rank_changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  kind text not null
    check (kind in ('upgrade', 'downgrade', 'pin', 'unpin', 'pin_ended', 'suspend', 'resume')),
  from_rank text not null check (from_rank in ('member', 'ambassador', 'gold_ambassador', 'partner')),
  to_rank text not null check (to_rank in ('member', 'ambassador', 'gold_ambassador', 'partner')),
  direct_active integer not null,
  second_active integer not null,
  reason text,
  -- The admin's request: the same request twice changes nothing.
  request_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  check ((kind in ('pin', 'unpin', 'suspend', 'resume')) = (request_id is not null and reason is not null))
);
alter table public.rank_changes enable row level security;
create index rank_changes_user on public.rank_changes (user_id, id desc);

create function private.rank_changes_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'rank_changes is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.rank_changes
  for each row execute function private.rank_changes_append_only();
create trigger append_only_truncate before truncate on public.rank_changes
  for each statement execute function private.rank_changes_append_only();

-- The user's rank now: a running pin, else the higher of the stored rank and the rank the
-- live counts reach.
create function private.user_rank(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.user_ranks;
  counts record;
  reached text;
begin
  if p_user is null then
    return null;
  end if;
  select * into state from public.user_ranks s where s.user_id = p_user;
  if state.pinned_rank is not null
    and (state.pinned_until is null or state.pinned_until > pg_catalog.now())
  then
    return state.pinned_rank;
  end if;
  select * into counts from private.team_active_counts(p_user);
  reached := private.rank_for_counts(counts.direct_active, counts.second_active);
  if state.team_rank is not null and private.rank_position(state.team_rank) > private.rank_position(reached) then
    return state.team_rank;
  end if;
  return reached;
end;
$$;

-- The percent of the platform's fee a referrer gets for generation 1 or 2: their rank's
-- share, or 0 while their rewards are suspended.
create function private.referral_share(p_user uuid, p_generation integer)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user is null or p_generation not in (1, 2) then
    return 0;
  end if;
  if exists (select 1 from public.user_ranks s where s.user_id = p_user and s.rewards_suspended) then
    return 0;
  end if;
  return private.setting_numeric(
    'ranks.' || private.user_rank(p_user) || '.gen' || p_generation::text || '_share');
end;
$$;

-- Engine --------------------------------------------------------------------------------

-- Brings one account's stored rank up to date at p_as_of: ends a pin that ran out,
-- upgrades at once, and moves down only after the grace and the notice. Returns the rank.
create function private.refresh_user_rank(p_user uuid, p_as_of timestamptz default pg_catalog.now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  state public.user_ranks;
  counts record;
  reached text;
  grace interval;
  notice interval;
  due timestamptz;
begin
  insert into public.user_ranks (user_id, team_rank, changed_at)
  values (p_user, 'member', p_as_of)
  on conflict (user_id) do nothing;
  select * into state from public.user_ranks s where s.user_id = p_user for update;

  select * into counts from private.team_active_counts(p_user, p_as_of);
  reached := private.rank_for_counts(counts.direct_active, counts.second_active);

  if state.pinned_rank is not null then
    if state.pinned_until is null or state.pinned_until > p_as_of then
      return state.pinned_rank;
    end if;
    -- The pin ran out: back to the stored rank, or higher if the counts reached it. Lower
    -- counts then go through the grace and the notice like any other.
    if private.rank_position(reached) > private.rank_position(state.team_rank) then
      state.team_rank := reached;
    end if;
    insert into public.rank_changes (
      user_id, kind, from_rank, to_rank, direct_active, second_active, created_at
    )
    values (p_user, 'pin_ended', state.pinned_rank, state.team_rank, counts.direct_active,
      counts.second_active, p_as_of);
    update public.user_ranks
    set team_rank = state.team_rank, changed_at = p_as_of, below_since = null, notice_sent_at = null,
      pinned_rank = null, pinned_until = null
    where user_id = p_user;
    return state.team_rank;
  end if;

  if private.rank_position(reached) > private.rank_position(state.team_rank) then
    insert into public.rank_changes (
      user_id, kind, from_rank, to_rank, direct_active, second_active, created_at
    )
    values (p_user, 'upgrade', state.team_rank, reached, counts.direct_active, counts.second_active, p_as_of);
    update public.user_ranks
    set team_rank = reached, changed_at = p_as_of, below_since = null, notice_sent_at = null
    where user_id = p_user;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'rank.upgraded', pg_catalog.jsonb_build_object('rank', reached),
      'rank-upgraded:' || p_user::text || ':' || reached || ':' || extract(epoch from p_as_of)::text)
    on conflict (dedupe_key) do nothing;
    return reached;
  end if;

  if reached = state.team_rank then
    if state.below_since is not null then
      update public.user_ranks set below_since = null, notice_sent_at = null where user_id = p_user;
    end if;
    return state.team_rank;
  end if;

  -- Below the rank.
  if state.below_since is null then
    state.below_since := p_as_of;
    update public.user_ranks set below_since = p_as_of where user_id = p_user;
  end if;
  if exists (select private.missing_settings('rank_downgrade')) then
    return state.team_rank;
  end if;

  grace := private.setting_duration('ranks.downgrade_grace');
  notice := private.setting_duration('ranks.downgrade_notice');
  due := state.below_since + grace;

  if state.notice_sent_at is null then
    if p_as_of >= due - notice then
      update public.user_ranks set notice_sent_at = p_as_of where user_id = p_user;
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (p_user, 'rank.downgrade_notice',
        pg_catalog.jsonb_build_object('rank', state.team_rank, 'to_rank', reached,
          'downgrade_at', greatest(due, p_as_of + notice)),
        'rank-notice:' || p_user::text || ':' || extract(epoch from state.below_since)::text)
      on conflict (dedupe_key) do nothing;
    end if;
    return state.team_rank;
  end if;

  if p_as_of >= greatest(due, state.notice_sent_at + notice) then
    insert into public.rank_changes (
      user_id, kind, from_rank, to_rank, direct_active, second_active, created_at
    )
    values (p_user, 'downgrade', state.team_rank, reached, counts.direct_active, counts.second_active, p_as_of);
    update public.user_ranks
    set team_rank = reached, changed_at = p_as_of, below_since = null, notice_sent_at = null
    where user_id = p_user;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'rank.downgraded', pg_catalog.jsonb_build_object('rank', reached),
      'rank-downgraded:' || p_user::text || ':' || extract(epoch from state.below_since)::text)
    on conflict (dedupe_key) do nothing;
    return reached;
  end if;
  return state.team_rank;
end;
$$;

-- The daily check: every account with a referee, a rank above Member, a pending downgrade
-- or a pin. Returns how many accounts were checked.
create function private.run_rank_checks(p_as_of timestamptz default pg_catalog.now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  member uuid;
  checked integer := 0;
begin
  for member in
    select p.referrer_id from public.profiles p where p.referrer_id is not null
    union
    select s.user_id from public.user_ranks s
    where s.team_rank <> 'member' or s.below_since is not null or s.pinned_rank is not null
    order by 1
  loop
    perform private.refresh_user_rank(member, p_as_of);
    checked := checked + 1;
  end loop;
  return checked;
end;
$$;

-- A join can lift the joiner's two referrers: record it at once.
create function private.refresh_ranks_after_join()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  first_up uuid;
  second_up uuid;
begin
  select p.referrer_id into first_up from public.profiles p where p.id = new.user_id;
  if first_up is null then
    return null;
  end if;
  perform private.refresh_user_rank(first_up);
  select p.referrer_id into second_up from public.profiles p where p.id = first_up;
  if second_up is not null then
    perform private.refresh_user_rank(second_up);
  end if;
  return null;
end;
$$;

create trigger refresh_ranks after insert on public.trade_participations
  for each row execute function private.refresh_ranks_after_join();

-- Shares by rank ------------------------------------------------------------------------

-- Every participant's line for a result. A trade being closed takes the referrers and their
-- percents from now, each referrer at their own rank; a closed trade keeps the ones fixed
-- when it closed. Replaces the Member-for-everyone version of task 1.7.
create or replace function private.compute_lines(p_trade public.trades, p_result_percent numeric)
returns table (
  participation_id bigint,
  user_id uuid,
  amount numeric,
  fee_percent numeric,
  profit numeric,
  loss numeric,
  fee numeric,
  first_user uuid,
  first_percent numeric,
  first_amount numeric,
  second_user uuid,
  second_percent numeric,
  second_amount numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  referral_on boolean;
begin
  if p_trade.status = 'closed' then
    return query
      select l.participation_id, l.user_id, l.amount, l.fee_percent, s.profit, s.loss, s.fee,
        l.first_user, l.first_percent, s.first_amount, l.second_user, l.second_percent, s.second_amount
      from public.trade_settlement_lines l
      cross join lateral private.settle_amounts(
        l.amount, l.fee_percent, p_result_percent, l.first_percent, l.second_percent) s
      where l.trade_id = p_trade.id and l.version = 0
      order by l.participation_id;
    return;
  end if;

  -- Read first: a setting call inside the query would also be run by the planner.
  referral_on := private.setting_boolean('referral.enabled');

  return query
    select p.id, p.user_id, p.amount, p.fee_percent, s.profit, s.loss, s.fee,
      r.first_user, r.first_percent, s.first_amount, r.second_user, r.second_percent, s.second_amount
    from public.trade_participations p
    left join public.profiles me on me.id = p.user_id
    left join public.profiles up on up.id = me.referrer_id
    cross join lateral (
      select
        case when referral_on then me.referrer_id end as first_user,
        case when referral_on and me.referrer_id is not null
          then private.referral_share(me.referrer_id, 1) else 0 end as first_percent,
        case when referral_on then up.referrer_id end as second_user,
        case when referral_on and up.referrer_id is not null
          then private.referral_share(up.referrer_id, 2) else 0 end as second_percent
    ) r
    cross join lateral private.settle_amounts(
      p.amount, p.fee_percent, p_result_percent, r.first_percent, r.second_percent) s
    where p.trade_id = p_trade.id and p.status = 'active'
    order by p.id;
end;
$$;

-- The Team screen shows the real rank now (it showed Member for everyone).
create or replace function public.get_my_team()
returns table (
  referral_code text,
  rewards_on boolean,
  team_rank text,
  direct_total integer,
  direct_active integer,
  second_total integer,
  second_active integer,
  active_days integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  active_window interval;
  since timestamptz;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  active_window := private.setting_duration('ranks.active_window');
  since := pg_catalog.now() - active_window;

  return query
  with first_gen as (
    select p.id from public.profiles p where p.referrer_id = me
  ),
  second_gen as (
    select p.id from public.profiles p join first_gen f on p.referrer_id = f.id
  )
  select
    mine.referral_code,
    private.setting_boolean('referral.enabled'),
    private.user_rank(me),
    (select pg_catalog.count(*)::integer from first_gen),
    (select pg_catalog.count(*)::integer from first_gen f where private.team_member_active(f.id, since)),
    (select pg_catalog.count(*)::integer from second_gen),
    (select pg_catalog.count(*)::integer from second_gen s where private.team_member_active(s.id, since)),
    -- The window in whole days, for the screen's "active" explanation.
    (pg_catalog.date_part('epoch', active_window) / 86400)::integer
  from public.profiles mine
  where mine.id = me;
end;
$$;

-- Notifications -------------------------------------------------------------------------

-- A downgrade and its notice change what the referrer earns, so they cannot be muted.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('rank.upgraded', 'team', false, true),
  ('rank.downgrade_notice', 'team', true, true),
  ('rank.downgraded', 'team', true, true);
alter table public.notification_events enable trigger guard;

-- API -----------------------------------------------------------------------------------

-- The caller's rank and where it stands. Brings the stored rank up to date first, so
-- opening the screen records an upgrade at once.
create function public.get_my_rank()
returns table (
  team_rank text,
  direct_active integer,
  second_active integer,
  next_rank text,
  next_direct_active integer,
  next_second_active integer,
  pinned boolean,
  pinned_until timestamptz,
  downgrade_to text,
  downgrade_at timestamptz,
  rewards_suspended boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  names text[] := private.rank_names();
  current_rank text := private.refresh_user_rank(me);
  state public.user_ranks;
  counts record;
  next_name text := names[private.rank_position(current_rank) + 1];
begin
  select * into state from public.user_ranks s where s.user_id = me;
  select * into counts from private.team_active_counts(me);
  return query
    select current_rank,
      counts.direct_active,
      counts.second_active,
      next_name,
      case when next_name is null then null
        else private.setting_numeric('ranks.' || next_name || '.direct_active')::integer end,
      case when next_name is null then null
        else private.setting_numeric('ranks.' || next_name || '.gen2_active')::integer end,
      state.pinned_rank is not null,
      state.pinned_until,
      case when state.notice_sent_at is not null
        then private.rank_for_counts(counts.direct_active, counts.second_active) end,
      case when state.notice_sent_at is not null
        then greatest(state.below_since + private.setting_duration('ranks.downgrade_grace'),
          state.notice_sent_at + private.setting_duration('ranks.downgrade_notice')) end,
      coalesce(state.rewards_suspended, false);
end;
$$;

-- Pins an account's rank, or lifts the pin when p_rank is null. Needs subscribers.manage,
-- a fresh two-factor code and a reason. The same request id changes nothing the second time.
create function public.set_user_rank_pin(
  p_user uuid,
  p_rank text,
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
  done public.rank_changes;
  state public.user_ranks;
  counts record;
  before_rank text;
  after_rank text;
  new_id bigint;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_user is null then
    raise exception 'A user and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.rank_changes c where c.request_id = p_request_id;
  if found then
    if done.user_id <> p_user or done.kind not in ('pin', 'unpin')
      or done.to_rank is distinct from coalesce(p_rank, done.to_rank)
      or (p_rank is null) <> (done.kind = 'unpin')
    then
      raise exception 'This request id was used for another change' using errcode = 'PT409';
    end if;
    return done.id;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  if p_rank is not null and private.rank_position(p_rank) is null then
    raise exception 'Unknown rank: %', p_rank using errcode = 'invalid_parameter_value', hint = 'rank';
  end if;
  if p_until is not null and (p_rank is null or p_until <= pg_catalog.now()) then
    raise exception 'The end must be in the future' using errcode = 'invalid_parameter_value', hint = 'until';
  end if;
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;

  before_rank := private.refresh_user_rank(p_user);
  select * into state from public.user_ranks s where s.user_id = p_user for update;
  if p_rank is null and state.pinned_rank is null then
    raise exception 'This account has no pinned rank' using errcode = 'PT409', hint = 'not_pinned';
  end if;
  select * into counts from private.team_active_counts(p_user);

  if p_rank is null then
    -- Back to the stored rank, or higher if the counts reached it; lower counts then go
    -- through the grace and the notice like any other.
    after_rank := private.rank_for_counts(counts.direct_active, counts.second_active);
    if private.rank_position(state.team_rank) > private.rank_position(after_rank) then
      after_rank := state.team_rank;
    end if;
    update public.user_ranks
    set team_rank = after_rank, changed_at = pg_catalog.now(), below_since = null,
      notice_sent_at = null, pinned_rank = null, pinned_until = null
    where user_id = p_user;
  else
    after_rank := p_rank;
    update public.user_ranks
    set pinned_rank = p_rank, pinned_until = p_until, below_since = null, notice_sent_at = null
    where user_id = p_user;
  end if;

  insert into public.rank_changes (
    user_id, kind, from_rank, to_rank, direct_active, second_active, reason, request_id, created_by
  )
  values (p_user, case when p_rank is null then 'unpin' else 'pin' end, before_rank, after_rank,
    counts.direct_active, counts.second_active, why, p_request_id, auth.uid())
  returning id into new_id;
  perform private.audit(
    case when p_rank is null then 'rank.unpin' else 'rank.pin' end, 'user', p_user::text,
    pg_catalog.jsonb_build_object('rank', before_rank, 'pinned_rank', state.pinned_rank,
      'pinned_until', state.pinned_until),
    pg_catalog.jsonb_build_object('rank', after_rank, 'pinned_rank', p_rank, 'pinned_until', p_until),
    why);
  return new_id;
end;
$$;

-- Suspends (p_suspend true) or resumes one referrer's referral rewards. Needs
-- subscribers.manage, a fresh two-factor code and a reason. Shares already paid stay paid;
-- taking one back is a separate recorded transaction. The same request id changes nothing
-- the second time.
create function public.set_referral_rewards_suspended(
  p_user uuid,
  p_suspend boolean,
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
  done public.rank_changes;
  state public.user_ranks;
  counts record;
  current_rank text;
  new_id bigint;
begin
  perform private.require_permission('subscribers.manage', true);
  if p_request_id is null or p_user is null or p_suspend is null then
    raise exception 'A user, a choice and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.rank_changes c where c.request_id = p_request_id;
  if found then
    if done.user_id <> p_user or done.kind <> (case when p_suspend then 'suspend' else 'resume' end) then
      raise exception 'This request id was used for another change' using errcode = 'PT409';
    end if;
    return done.id;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;
  perform 1 from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;

  current_rank := private.refresh_user_rank(p_user);
  select * into state from public.user_ranks s where s.user_id = p_user for update;
  if state.rewards_suspended = p_suspend then
    raise exception 'The rewards are already %', case when p_suspend then 'suspended' else 'on' end
      using errcode = 'PT409', hint = case when p_suspend then 'already_suspended' else 'not_suspended' end;
  end if;
  select * into counts from private.team_active_counts(p_user);

  update public.user_ranks set rewards_suspended = p_suspend where user_id = p_user;
  insert into public.rank_changes (
    user_id, kind, from_rank, to_rank, direct_active, second_active, reason, request_id, created_by
  )
  values (p_user, case when p_suspend then 'suspend' else 'resume' end, current_rank, current_rank,
    counts.direct_active, counts.second_active, why, p_request_id, auth.uid())
  returning id into new_id;
  perform private.audit(
    case when p_suspend then 'referral.rewards_suspend' else 'referral.rewards_resume' end,
    'user', p_user::text,
    pg_catalog.jsonb_build_object('rewards_suspended', state.rewards_suspended),
    pg_catalog.jsonb_build_object('rewards_suspended', p_suspend),
    why);
  return new_id;
end;
$$;

-- Accounts as they stand today. Everyone is a Member until now, so this only moves people up.
select private.run_rank_checks();

-- The daily check, a few minutes after the level check.
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rank-checks', '20 0 * * *', 'select private.run_rank_checks()');
  end if;
end;
$$;

revoke all on function private.rank_names() from public, anon, authenticated, service_role;
revoke all on function private.rank_position(text) from public, anon, authenticated, service_role;
revoke all on function private.team_active_counts(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.rank_for_counts(integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.rank_changes_append_only() from public, anon, authenticated, service_role;
revoke all on function private.user_rank(uuid) from public, anon, authenticated, service_role;
revoke all on function private.referral_share(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function private.refresh_user_rank(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_rank_checks(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.refresh_ranks_after_join() from public, anon, authenticated, service_role;
revoke all on function public.get_my_rank() from public, anon, authenticated, service_role;
revoke all on function public.set_user_rank_pin(uuid, text, timestamptz, text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.set_referral_rewards_suspended(uuid, boolean, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_rank() to authenticated;
grant execute on function public.set_user_rank_pin(uuid, text, timestamptz, text, uuid) to authenticated;
grant execute on function public.set_referral_rewards_suspended(uuid, boolean, text, uuid) to authenticated;
