-- Redesign step 9c-2: the monthly referral and academy boards, and their prizes. Decisions
-- approved by the owner (2026-12-11):
--  1. Two boards, each over one calendar month in UTC, moving every minute, inside the app
--     only: referral champions (on the Team screen) and academy champions (in the academy).
--     People appear by username and picture, with level and rank, and the number they are
--     ranked on. No money, no balance and no team member is shown.
--  2. Referral: a direct (first generation) member counts for the month in which they
--     qualified, with the joining reward's rule: an approved identity and a closed real
--     trade of at least referral.join_reward_min_trade. Each member counts once, ever: the
--     qualification is written once and never removed.
--  3. Academy: one point for each lesson finished for the first time in the month, and one
--     for each quiz passed for the first time in the month. Repeats add nothing.
--  4. Ties: whoever reached the number first. The admin sets the least number to be ranked
--     on each board (boards.referral_min, boards.academy_min); a board stays closed until
--     its value is set.
--  5. The boards always show. Prizes exist only for a month whose prizes the admin
--     published (a fresh two-factor code), which reserves them from the marketing budget.
--     An optional monthly repeat makes the next month's draft with the same prizes; it is
--     never published by itself.
--  6. After the month: the standings are fixed, the admin reviews them (shared device and
--     identity flags), may exclude someone with a reason (the next moves up) and pays with a
--     fresh two-factor code, as with competitions. An unapproved identity holds its prize
--     in pending_rewards for 14 days.
-- The referral prize rewards members who traded real money. The owner chose it after the
-- warning that it is close to rewarding deposits (CLAUDE.md §0b) and that legal review is
-- advised before the first one is published.

insert into public.permissions (key, description) values
  ('boards.manage', 'Set and publish the monthly referral and academy board prizes, review the winners and pay them. Publishing and paying need a fresh two-factor code.');

insert into public.ledger_transaction_types (key, description, category) values
  ('board_prize', 'A monthly board prize from the marketing budget.', 'challenge_reward'),
  ('board_prize_release', 'A pending board prize released once the identity is approved.', 'challenge_reward'),
  ('board_prize_cancel', 'A pending board prize cancelled back to the marketing budget.', 'challenge_reward');

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('board.won', 'money', true, true),
  ('board.prize_pending', 'money', true, true),
  ('board.prize_released', 'money', true, true),
  ('board.prize_cancelled', 'money', true, true),
  ('admin.board_review', 'admin', true, true),
  ('admin.board_repeated', 'admin', true, true);
alter table public.notification_events enable trigger guard;

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('boards.referral_min', 'boards', 'integer', 'count', 1, 10000, false, false,
    'The fewest members who qualified in the month to be ranked on the referral board.'),
  ('boards.academy_min', 'boards', 'integer', 'count', 1, 10000, false, false,
    'The fewest academy points in the month to be ranked on the academy board.');

insert into public.feature_requirements (feature, setting_key) values
  ('referral_board', 'boards.referral_min'),
  ('referral_board', 'referral.join_reward_min_trade'),
  ('academy_board', 'boards.academy_min');

-- Referral qualifications ---------------------------------------------------------------------

-- The moment each referred member first qualified. Written once by the minute job, never
-- changed or removed, so a member counts for one month only.
create table public.referral_qualifications (
  referee_id uuid primary key references public.profiles (id),
  referrer_id uuid not null references public.profiles (id),
  qualified_at timestamptz not null,
  -- The closed real trade that qualified them.
  trade_id bigint not null references public.trades (id),
  recorded_at timestamptz not null default pg_catalog.now(),
  check (referrer_id <> referee_id)
);
alter table public.referral_qualifications enable row level security;
create index referral_qualifications_month on public.referral_qualifications (qualified_at, referrer_id);

create function private.guard_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is never changed or deleted', tg_table_name using errcode = 'restrict_violation';
end;
$$;
create trigger guard before update or delete on public.referral_qualifications
  for each row execute function private.guard_append_only();
create trigger guard_truncate before truncate on public.referral_qualifications
  for each statement execute function private.guard_append_only();

-- When an identity was approved: its approved submission's review, or when its status
-- last changed for accounts approved without one.
create function private.kyc_approved_at(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.reviewed_at from public.kyc_submissions s where s.user_id = p_user and s.status = 'approved'),
    (select k.updated_at from public.kyc_status k where k.user_id = p_user and k.status = 'approved'))
$$;

-- Writes the qualification of every referred member who qualifies now and was not written
-- yet. The moment is the later of the identity approval and the first qualifying trade's
-- close. Returns how many were written.
create function private.record_referral_qualifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  least_trade numeric := (private.setting_value('referral.join_reward_min_trade') #>> '{}')::numeric;
  written integer;
begin
  if least_trade is null then
    return 0;
  end if;
  insert into public.referral_qualifications (referee_id, referrer_id, qualified_at, trade_id)
  select p.id, p.referrer_id, greatest(private.kyc_approved_at(p.id), first_trade.closed_at), first_trade.trade_id
  from public.profiles p
  cross join lateral (
    select t.id as trade_id, t.closed_at
    from public.trade_participations tp
    join public.trades t on t.id = tp.trade_id
    where tp.user_id = p.id and tp.status <> 'refunded' and t.status = 'closed' and tp.amount >= least_trade
    order by t.closed_at, t.id
    limit 1
  ) first_trade
  where p.referrer_id is not null
    and private.kyc_approved(p.id)
    and not exists (select 1 from public.referral_qualifications q where q.referee_id = p.id)
  on conflict (referee_id) do nothing;
  get diagnostics written = row_count;
  return written;
end;
$$;

-- Monthly prize boards --------------------------------------------------------------------------

-- The prizes of one board for one month. Without a published row the month's board is
-- shown with no prizes.
create table public.monthly_boards (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('referral', 'academy')),
  -- The first day of the month, in UTC.
  month date not null check (pg_catalog.date_part('day', month) = 1),
  repeats_monthly boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'cancelled', 'ended', 'paid')),
  repeated_from bigint unique references public.monthly_boards (id),
  -- The least number to be ranked, fixed with the results.
  min_score integer check (min_score >= 1),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  published_at timestamptz,
  ended_at timestamptz,
  paid_at timestamptz,
  check ((status in ('ended', 'paid')) = (ended_at is not null)),
  check ((status in ('ended', 'paid')) = (min_score is not null)),
  check ((status = 'paid') = (paid_at is not null))
);
alter table public.monthly_boards enable row level security;
-- One set of prizes per board and month.
create unique index monthly_boards_one on public.monthly_boards (kind, month) where status <> 'cancelled';

create table public.monthly_board_places (
  board_id bigint not null references public.monthly_boards (id),
  place smallint not null check (place between 1 and 50),
  amount numeric(20, 6) not null check (amount > 0),
  primary key (board_id, place)
);
alter table public.monthly_board_places enable row level security;

-- Every admin request, once: a repeated request changes nothing.
create table public.monthly_board_actions (
  request_id uuid primary key,
  board_id bigint not null references public.monthly_boards (id),
  action text not null check (action in ('save', 'publish', 'cancel', 'exclude', 'include', 'pay')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.monthly_board_actions enable row level security;

-- The month's standings, fixed when it ends. Only an exclusion changes afterwards.
create table public.monthly_board_results (
  board_id bigint not null references public.monthly_boards (id),
  user_id uuid not null references public.profiles (id),
  score integer not null check (score >= 0),
  reached_at timestamptz not null,
  excluded_at timestamptz,
  exclude_reason text,
  primary key (board_id, user_id),
  check ((excluded_at is null) = (exclude_reason is null))
);
alter table public.monthly_board_results enable row level security;

-- A board's month and prizes never change once published, and nothing is deleted.
create function private.guard_monthly_board()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Monthly boards are never deleted' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'draft'
    and (to_jsonb(new) - 'status' - 'updated_at' - 'published_at' - 'ended_at' - 'paid_at' - 'min_score')
      is distinct from (to_jsonb(old) - 'status' - 'updated_at' - 'published_at' - 'ended_at' - 'paid_at' - 'min_score')
  then
    raise exception 'Only a draft board can be changed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.monthly_boards
  for each row execute function private.guard_monthly_board();
create trigger guard_truncate before truncate on public.monthly_boards
  for each statement execute function private.guard_monthly_board();

-- Places change only with their draft.
create function private.guard_monthly_board_places()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'Board prizes are never truncated' using errcode = 'restrict_violation';
  end if;
  if (select b.status from public.monthly_boards b
      where b.id = case when tg_op = 'INSERT' then new.board_id else old.board_id end) <> 'draft' then
    raise exception 'Only a draft board''s prizes can be changed' using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger guard before insert or update or delete on public.monthly_board_places
  for each row execute function private.guard_monthly_board_places();
create trigger guard_truncate before truncate on public.monthly_board_places
  for each statement execute function private.guard_monthly_board_places();

-- Results keep their numbers; only the exclusion moves, and nothing is deleted.
create function private.guard_monthly_board_results()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Board results are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.board_id, new.user_id, new.score, new.reached_at)
    is distinct from (old.board_id, old.user_id, old.score, old.reached_at) then
    raise exception 'Board results are fixed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.monthly_board_results
  for each row execute function private.guard_monthly_board_results();
create trigger guard_truncate before truncate on public.monthly_board_results
  for each statement execute function private.guard_monthly_board_results();

-- Scores ------------------------------------------------------------------------------------------

-- Each person's number on a board between two moments, and when they reached it.
create function private.board_scores(p_kind text, p_from timestamptz, p_to timestamptz)
returns table (user_id uuid, score integer, reached_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select q.referrer_id, pg_catalog.count(*)::integer, pg_catalog.max(q.qualified_at)
  from public.referral_qualifications q
  where p_kind = 'referral' and q.qualified_at >= p_from and q.qualified_at < p_to
  group by q.referrer_id
  union all
  select e.user_id, pg_catalog.count(*)::integer, pg_catalog.max(e.done_at)
  from (
    select g.user_id, g.completed_at as done_at
    from public.academy_progress g
    where g.completed_at >= p_from and g.completed_at < p_to
    union all
    select a.user_id, pg_catalog.min(a.submitted_at)
    from public.academy_quiz_attempts a
    where a.passed
    group by a.user_id, a.quiz_id
    having pg_catalog.min(a.submitted_at) >= p_from and pg_catalog.min(a.submitted_at) < p_to
  ) e
  where p_kind = 'academy'
  group by e.user_id
$$;

-- The least number to be ranked on a board, or null while it is not set.
create function private.board_min(p_kind text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (private.setting_value(case p_kind when 'referral' then 'boards.referral_min' else 'boards.academy_min' end)
    #>> '{}')::integer
$$;

-- The standings of a board for a month. A month with fixed results reads them (exclusions
-- included); any other month is counted from the activity. Places go to the ranked people
-- in order: the higher number first, then whoever reached it first.
create function private.board_standings(p_kind text, p_month date)
returns table (
  user_id uuid,
  score integer,
  reached_at timestamptz,
  qualified boolean,
  excluded boolean,
  place integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  fixed public.monthly_boards;
  min_needed integer;
  month_start timestamptz := p_month::timestamp at time zone 'UTC';
begin
  select * into fixed from public.monthly_boards b
  where b.kind = p_kind and b.month = p_month and b.status in ('ended', 'paid');
  if found then
    return query
    with r as (
      select x.user_id, x.score, x.reached_at, x.score >= fixed.min_score as qualified,
        x.excluded_at is not null as excluded
      from public.monthly_board_results x where x.board_id = fixed.id
    )
    select r.user_id, r.score, r.reached_at, r.qualified, r.excluded,
      case when r.qualified and not r.excluded then
        (pg_catalog.row_number() over (
          partition by (r.qualified and not r.excluded)
          order by r.score desc, r.reached_at, r.user_id))::integer
      end
    from r;
    return;
  end if;
  min_needed := private.board_min(p_kind);
  if min_needed is null then
    return;
  end if;
  return query
  with s as (select * from private.board_scores(p_kind, month_start, month_start + interval '1 month'))
  select s.user_id, s.score, s.reached_at, s.score >= min_needed, false,
    case when s.score >= min_needed then
      (pg_catalog.row_number() over (partition by s.score >= min_needed order by s.score desc, s.reached_at, s.user_id))::integer
    end
  from s;
end;
$$;

-- The current month in UTC, as its first day.
create function private.board_month(p_previous boolean default false)
returns date
language sql
stable
set search_path = ''
as $$
  select (pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')
    - case when p_previous then interval '1 month' else interval '0' end)::date
$$;

-- The marketing budget learns the boards -----------------------------------------------------

create or replace function private.board_left_to_pay(p_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when b.status in ('published', 'ended') then
    coalesce((select pg_catalog.sum(l.amount) from public.monthly_board_places l where l.board_id = b.id), 0)
    else 0 end::numeric(20, 6)
  from public.monthly_boards b where b.id = p_id
$$;

-- What running challenges (other than p_except), competitions and boards may still pay.
create or replace function private.marketing_reserved(p_except bigint default null)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce((select pg_catalog.sum(private.challenge_left_to_pay(c.id)) from public.challenges c
                    where c.status in ('published', 'paused') and c.ends_at > pg_catalog.now()
                      and c.id is distinct from p_except), 0)
        + coalesce((select pg_catalog.sum(private.competition_left_to_pay(c.id)) from public.competitions c
                    where c.status in ('published', 'ended')), 0)
        + coalesce((select pg_catalog.sum(private.board_left_to_pay(b.id)) from public.monthly_boards b
                    where b.status in ('published', 'ended')), 0))::numeric(20, 6)
$$;

-- Prizes: the shared table learns the two boards ------------------------------------------------

alter table public.leaderboard_prizes drop constraint leaderboard_prizes_board_check;
alter table public.leaderboard_prizes add constraint leaderboard_prizes_board_check
  check (board in ('competition', 'referral', 'academy'));

-- Releases a pending prize to available, once the identity is approved.
create or replace function private.release_leaderboard_prize(p_prize public.leaderboard_prizes)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
  competition boolean := p_prize.board = 'competition';
begin
  tx := private.post_transaction(case when competition then 'competition_prize_release' else 'board_prize_release' end,
    'leaderboard-prize-release:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_prize.user_id),
        'amount', (-p_prize.amount)::text)),
    null, 'leaderboard_prize', p_prize.id::text);
  update public.leaderboard_prizes set status = 'released', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, case when competition then 'competition.prize_released' else 'board.prize_released' end,
    case when competition then
      pg_catalog.jsonb_build_object('competition_id', p_prize.board_id, 'amount', p_prize.amount::text)
    else
      pg_catalog.jsonb_build_object('board', p_prize.board, 'month', private.board_month_of(p_prize.board_id),
        'place', p_prize.place, 'amount', p_prize.amount::text)
    end,
    case when competition then 'competition.prize_released:' else 'board.prize_released:' end || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Cancels a pending prize back to the marketing budget.
create or replace function private.cancel_leaderboard_prize(p_prize public.leaderboard_prizes, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
  competition boolean := p_prize.board = 'competition';
  why text := case when p_request_id is null then 'expired' else 'cancelled' end;
begin
  tx := private.post_transaction(case when competition then 'competition_prize_cancel' else 'board_prize_cancel' end,
    'leaderboard-prize-cancel:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
        'amount', (-p_prize.amount)::text)),
    p_reason, 'leaderboard_prize', p_prize.id::text);
  update public.leaderboard_prizes set status = 'cancelled', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null, cancel_reason = p_reason, cancel_request_id = p_request_id
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, case when competition then 'competition.prize_cancelled' else 'board.prize_cancelled' end,
    case when competition then
      pg_catalog.jsonb_build_object('competition_id', p_prize.board_id, 'amount', p_prize.amount::text, 'reason', why)
    else
      pg_catalog.jsonb_build_object('board', p_prize.board, 'month', private.board_month_of(p_prize.board_id),
        'amount', p_prize.amount::text, 'reason', why)
    end,
    case when competition then 'competition.prize_cancelled:' else 'board.prize_cancelled:' end || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- The month of a board's prizes, as "YYYY-MM", for notices.
create function private.board_month_of(p_board_id bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_char(b.month, 'YYYY-MM') from public.monthly_boards b where b.id = p_board_id
$$;

-- Ending ------------------------------------------------------------------------------------------

-- The admins who manage the boards, for their notices.
create function private.board_admins()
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
  where rp.permission_key = 'boards.manage'
$$;

-- A board and its prizes, as the audit log and the admin read it. Amounts as text.
create function private.board_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(b) || pg_catalog.jsonb_build_object(
    'places', coalesce((select pg_catalog.jsonb_agg(l.amount::text order by l.place)
      from public.monthly_board_places l where l.board_id = b.id), '[]'::jsonb))
  from public.monthly_boards b where b.id = p_id
$$;

-- The next month's draft of a repeating board, with the same prizes.
create function private.repeat_monthly_board(p_board public.monthly_boards)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
  next_month date := (p_board.month + interval '1 month')::date;
begin
  if exists (select 1 from public.monthly_boards b
             where b.kind = p_board.kind and b.month = next_month and b.status <> 'cancelled') then
    return;
  end if;
  insert into public.monthly_boards (kind, month, repeats_monthly, created_by, repeated_from)
  values (p_board.kind, next_month, true, p_board.created_by, p_board.id)
  on conflict do nothing
  returning id into new_id;
  if new_id is null then
    return;
  end if;
  insert into public.monthly_board_places (board_id, place, amount)
  select new_id, l.place, l.amount from public.monthly_board_places l where l.board_id = p_board.id;
  perform private.audit('board.repeat', 'monthly_board', new_id::text, null,
    private.board_json(new_id), 'Repeats board ' || p_board.id);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.board_repeated',
    pg_catalog.jsonb_build_object('board_id', new_id, 'board', p_board.kind,
      'month', pg_catalog.to_char(next_month, 'YYYY-MM')),
    'admin.board_repeated:' || new_id || ':' || a
  from private.board_admins() a
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Fixes the results of a board whose month is over and tells the admins a review waits.
create function private.end_monthly_board(p_board public.monthly_boards)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  month_start timestamptz := p_board.month::timestamp at time zone 'UTC';
  min_needed integer := coalesce(private.board_min(p_board.kind), 1);
begin
  insert into public.monthly_board_results (board_id, user_id, score, reached_at)
  select p_board.id, s.user_id, s.score, s.reached_at
  from private.board_scores(p_board.kind, month_start, month_start + interval '1 month') s
  where s.score >= 1
  on conflict (board_id, user_id) do nothing;
  update public.monthly_boards set status = 'ended', ended_at = pg_catalog.now(), min_score = min_needed,
    updated_at = pg_catalog.now()
  where id = p_board.id;
  perform private.audit('board.end', 'monthly_board', p_board.id::text,
    pg_catalog.jsonb_build_object('status', 'published'),
    pg_catalog.jsonb_build_object('status', 'ended', 'min_score', min_needed), 'Its month is over');
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.board_review',
    pg_catalog.jsonb_build_object('board_id', p_board.id, 'board', p_board.kind,
      'month', pg_catalog.to_char(p_board.month, 'YYYY-MM')),
    'admin.board_review:' || p_board.id || ':' || a
  from private.board_admins() a
  on conflict (dedupe_key) do nothing;
  if p_board.repeats_monthly then
    perform private.repeat_monthly_board(p_board);
  end if;
end;
$$;

-- Every minute: write new referral qualifications first (so the last minute of a month
-- counts), then end the published boards whose month is over. Pending prizes are released
-- or expired by run_competitions, for every board.
create function private.run_monthly_boards()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
  done integer := 0;
begin
  perform private.record_referral_qualifications();
  for board in
    select * from public.monthly_boards b
    where b.status = 'published' and (b.month + interval '1 month')::timestamp at time zone 'UTC' <= pg_catalog.now()
    order by b.id for update
  loop
    perform private.end_monthly_board(board);
    done := done + 1;
  end loop;
  return done;
end;
$$;

-- The admin's side ----------------------------------------------------------------------------------

create function private.board_action_seen(p_request_id uuid, p_board_id bigint, p_action text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.monthly_board_actions;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.monthly_board_actions where request_id = p_request_id;
  if not found then
    return false;
  end if;
  if seen.action <> p_action or (p_board_id is not null and seen.board_id <> p_board_id) then
    raise exception 'This request id was already used for another action'
      using errcode = 'invalid_parameter_value';
  end if;
  return true;
end;
$$;

-- Creates a draft (p_id null) or changes one. Returns its id. p_board holds kind, month
-- ("YYYY-MM-01" or "YYYY-MM"), places (amounts, the first for the first place) and
-- repeats_monthly. A month already over is refused.
create function public.admin_save_monthly_board(p_id bigint, p_board jsonb, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved_id bigint;
  board public.monthly_boards;
  before jsonb;
  places jsonb := p_board -> 'places';
  amount text;
  n integer := 0;
  new_kind text := p_board ->> 'kind';
  new_month date;
begin
  perform private.require_permission('boards.manage');
  if private.board_action_seen(p_request_id, p_id, 'save') then
    return (select board_id from public.monthly_board_actions where request_id = p_request_id);
  end if;
  if p_id is not null then
    select * into board from public.monthly_boards where id = p_id for update;
    if not found then
      raise exception 'No such board' using errcode = 'no_data_found';
    end if;
    if board.status <> 'draft' then
      raise exception 'Only a draft can be changed' using errcode = 'PT409';
    end if;
    before := private.board_json(p_id);
  end if;
  if new_kind is null or new_kind not in ('referral', 'academy') then
    raise exception 'A board is referral or academy' using errcode = 'invalid_parameter_value';
  end if;
  begin
    new_month := pg_catalog.date_trunc('month', (p_board ->> 'month')::date)::date;
  exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
    raise exception 'The month is not valid' using errcode = 'invalid_parameter_value';
  end;
  if new_month is null or new_month < private.board_month() then
    raise exception 'Choose this month or a later one' using errcode = 'invalid_parameter_value';
  end if;
  if places is null or pg_catalog.jsonb_typeof(places) <> 'array'
    or pg_catalog.jsonb_array_length(places) not between 1 and 50 then
    raise exception 'A board has one to fifty prizes' using errcode = 'invalid_parameter_value';
  end if;

  begin
    if p_id is null then
      insert into public.monthly_boards (kind, month, repeats_monthly, created_by)
      values (new_kind, new_month, coalesce((p_board ->> 'repeats_monthly')::boolean, false), me)
      returning id into saved_id;
    else
      update public.monthly_boards set kind = new_kind, month = new_month,
        repeats_monthly = coalesce((p_board ->> 'repeats_monthly')::boolean, false),
        updated_at = pg_catalog.now()
      where id = p_id;
      saved_id := p_id;
      delete from public.monthly_board_places where board_id = p_id;
    end if;
    for amount in select pg_catalog.jsonb_array_elements_text(places) loop
      n := n + 1;
      insert into public.monthly_board_places (board_id, place, amount)
      values (saved_id, n, private.parse_positive(amount, 'A prize', 6));
    end loop;
  exception
    when unique_violation then
      raise exception 'This board already has prizes for that month' using errcode = 'PT409', hint = 'month_taken';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'The board is not valid: %', sqlerrm using errcode = 'invalid_parameter_value';
  end;

  insert into public.monthly_board_actions (request_id, board_id, action, created_by)
  values (p_request_id, saved_id, 'save', me);
  perform private.audit(case when p_id is null then 'board.create' else 'board.update' end,
    'monthly_board', saved_id::text, before, private.board_json(saved_id), null);
  return saved_id;
end;
$$;

-- Publishes a draft (fresh two-factor code; reserves its prizes from this month's
-- marketing budget) or cancels a draft or a published board (with a reason once published:
-- nothing is paid).
create function public.admin_set_monthly_board_status(p_id bigint, p_action text, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
  next_status text;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  needs numeric;
  free numeric;
begin
  if p_action is null or p_action not in ('publish', 'cancel') then
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('boards.manage', p_action = 'publish');
  if private.board_action_seen(p_request_id, p_id, p_action) then
    return;
  end if;
  select * into board from public.monthly_boards where id = p_id for update;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  next_status := case
    when p_action = 'publish' and board.status = 'draft' then 'published'
    when p_action = 'cancel' and board.status in ('draft', 'published') then 'cancelled'
  end;
  if next_status is null then
    raise exception 'The board is %', board.status using errcode = 'PT409';
  end if;

  if p_action = 'publish' then
    perform private.require_feature(board.kind || '_board');
    perform private.require_feature('marketing_rewards');
    if (board.month + interval '1 month')::timestamp at time zone 'UTC' <= pg_catalog.now() then
      raise exception 'That month is over' using errcode = 'invalid_parameter_value';
    end if;
    perform private.sync_marketing_budget();
    needs := coalesce((select pg_catalog.sum(l.amount) from public.monthly_board_places l where l.board_id = board.id), 0);
    free := coalesce(private.marketing_monthly(), 0) - private.marketing_spent_this_month() - private.marketing_reserved();
    if needs > free then
      raise exception 'This board may pay % USDT; % USDT is left in this month''s budget', needs,
        greatest(free, 0)
        using errcode = 'invalid_parameter_value', hint = 'over_budget';
    end if;
  end if;
  if p_action = 'cancel' and board.status = 'published' and coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the board''s prizes are cancelled' using errcode = 'invalid_parameter_value';
  end if;

  update public.monthly_boards set status = next_status, updated_at = pg_catalog.now(),
    published_at = case when p_action = 'publish' then pg_catalog.now() else published_at end
  where id = p_id;
  insert into public.monthly_board_actions (request_id, board_id, action, created_by)
  values (p_request_id, p_id, p_action, auth.uid());
  perform private.audit('board.' || p_action, 'monthly_board', p_id::text,
    pg_catalog.jsonb_build_object('status', board.status),
    pg_catalog.jsonb_build_object('status', next_status), reason);
end;
$$;

-- Every board's prizes, or one, newest month first.
create function public.admin_list_monthly_boards(p_id bigint default null)
returns table (
  id bigint,
  kind text,
  month date,
  status text,
  repeats_monthly boolean,
  places text[],
  prize_total text,
  min_score integer,
  results integer,
  repeated_from bigint,
  created_at timestamptz,
  ended_at timestamptz,
  paid_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('boards.manage');
  return query
  select b.id, b.kind, b.month, b.status, b.repeats_monthly,
    coalesce((select pg_catalog.array_agg(l.amount::text order by l.place)
      from public.monthly_board_places l where l.board_id = b.id), '{}'::text[]),
    coalesce((select pg_catalog.sum(l.amount) from public.monthly_board_places l where l.board_id = b.id), 0)::numeric(20, 6)::text,
    b.min_score,
    (select pg_catalog.count(*)::integer from public.monthly_board_results r where r.board_id = b.id),
    b.repeated_from, b.created_at, b.ended_at, b.paid_at
  from public.monthly_boards b
  where p_id is null or b.id = p_id
  order by b.month desc, b.kind, b.id desc
  limit 200;
end;
$$;

-- The standings of a board's month for the review, with whether each person shares a
-- device with another account, whether their identity is approved, and their prize.
create function public.admin_monthly_board_standings(p_id bigint)
returns table (
  user_id uuid,
  username text,
  place integer,
  prize text,
  score integer,
  reached_at timestamptz,
  qualified boolean,
  excluded boolean,
  exclude_reason text,
  shared_device boolean,
  identity_approved boolean,
  paid_prize text,
  paid_status text,
  paid_prize_id bigint,
  paid_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
begin
  perform private.require_permission('boards.manage');
  select * into board from public.monthly_boards b where b.id = p_id;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  return query
  select s.user_id, pr.username, s.place,
    (select l.amount::text from public.monthly_board_places l where l.board_id = p_id and l.place = s.place),
    s.score, s.reached_at, s.qualified, s.excluded,
    (select r.exclude_reason from public.monthly_board_results r where r.board_id = p_id and r.user_id = s.user_id),
    exists (select 1 from public.device_sightings a join public.device_sightings d on d.device_id = a.device_id
            where a.user_id = s.user_id and d.user_id <> s.user_id),
    private.kyc_approved(s.user_id),
    p.amount::text, p.status, p.id, p.expires_at
  from private.board_standings(board.kind, board.month) s
  join public.profiles pr on pr.id = s.user_id
  left join public.leaderboard_prizes p on p.board = board.kind and p.board_id = p_id and p.user_id = s.user_id
  order by s.excluded, s.place nulls last, s.score desc, s.reached_at, s.user_id
  limit 1000;
end;
$$;

-- Excludes someone from the places (with a reason) or brings them back, while the review
-- waits. The next ones move up.
create function public.admin_set_monthly_board_entry(p_id bigint, p_user uuid, p_excluded boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
  result public.monthly_board_results;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  action text := case when p_excluded then 'exclude' else 'include' end;
begin
  perform private.require_permission('boards.manage');
  if p_excluded is null then
    raise exception 'Say whether the person is excluded' using errcode = 'invalid_parameter_value';
  end if;
  if private.board_action_seen(p_request_id, p_id, action) then
    return;
  end if;
  select * into board from public.monthly_boards where id = p_id for update;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  if board.status <> 'ended' then
    raise exception 'A board is reviewed after its month and before the payment' using errcode = 'PT409';
  end if;
  select * into result from public.monthly_board_results r where r.board_id = p_id and r.user_id = p_user for update;
  if not found then
    raise exception 'This person is not on the board' using errcode = 'no_data_found';
  end if;
  if p_excluded and coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the person is excluded' using errcode = 'invalid_parameter_value';
  end if;
  update public.monthly_board_results
  set excluded_at = case when p_excluded then pg_catalog.now() end,
      exclude_reason = case when p_excluded then reason end
  where board_id = p_id and user_id = p_user;
  insert into public.monthly_board_actions (request_id, board_id, action, created_by)
  values (p_request_id, p_id, action, auth.uid());
  perform private.audit('board.' || action, 'monthly_board_result', p_id || ':' || p_user,
    pg_catalog.jsonb_build_object('excluded', result.excluded_at is not null),
    pg_catalog.jsonb_build_object('excluded', p_excluded), reason);
end;
$$;

-- Pays the places (fresh two-factor code): each prize from the marketing budget to the
-- person at that place, available or pending_rewards. All or nothing.
create function public.admin_pay_monthly_board(p_id bigint, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  board public.monthly_boards;
  winner record;
  verified boolean;
  tx bigint;
  prize_id bigint;
  window_length interval;
  paid integer := 0;
begin
  perform private.require_permission('boards.manage', true);
  select * into board from public.monthly_boards where id = p_id;
  if private.board_action_seen(p_request_id, p_id, 'pay') then
    return (select pg_catalog.count(*)::integer from public.leaderboard_prizes p
            where p.board = board.kind and p.board_id = p_id);
  end if;
  perform private.require_feature('marketing_rewards');
  select * into board from public.monthly_boards where id = p_id for update;
  if not found then
    raise exception 'No such board' using errcode = 'no_data_found';
  end if;
  if board.status <> 'ended' then
    raise exception 'The board is %', board.status using errcode = 'PT409';
  end if;
  window_length := private.setting_duration('challenges.unverified_reward_window');
  perform private.sync_marketing_budget();

  for winner in
    select s.user_id, s.place, l.amount
    from private.board_standings(board.kind, board.month) s
    join public.monthly_board_places l on l.board_id = p_id and l.place = s.place
    order by s.place
  loop
    verified := private.kyc_approved(winner.user_id);
    begin
      tx := private.post_transaction('board_prize', 'board-prize:' || p_id || ':' || winner.place,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', winner.amount::text),
          pg_catalog.jsonb_build_object('account',
            private.ledger_account(case when verified then 'available' else 'pending_rewards' end, winner.user_id),
            'amount', (-winner.amount)::text)),
        null, 'monthly_board', p_id::text);
    exception when check_violation then
      raise exception 'The marketing budget cannot pay these prizes now' using errcode = 'PT409',
        hint = 'over_budget';
    end;
    insert into public.leaderboard_prizes (board, board_id, place, user_id, amount, status, transaction_id, expires_at)
    values (board.kind, p_id, winner.place, winner.user_id, winner.amount,
      case when verified then 'paid' else 'pending' end, tx,
      case when not verified then pg_catalog.now() + window_length end)
    returning id into prize_id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (winner.user_id, case when verified then 'board.won' else 'board.prize_pending' end,
      pg_catalog.jsonb_build_object('board', board.kind, 'month', pg_catalog.to_char(board.month, 'YYYY-MM'),
        'place', winner.place, 'amount', winner.amount::text,
        'expires_at', case when not verified then pg_catalog.now() + window_length end),
      'board.prize:' || prize_id)
    on conflict (dedupe_key) do nothing;
    paid := paid + 1;
  end loop;

  update public.monthly_boards set status = 'paid', paid_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_id;
  insert into public.monthly_board_actions (request_id, board_id, action, created_by)
  values (p_request_id, p_id, 'pay', auth.uid());
  perform private.audit('board.pay', 'monthly_board', p_id::text,
    pg_catalog.jsonb_build_object('status', 'ended'),
    pg_catalog.jsonb_build_object('status', 'paid', 'prizes', paid), null);
  -- What no place took goes back to capital with the month's sync.
  perform private.sync_marketing_budget();
  return paid;
end;
$$;

-- Cancels a pending prize (fresh two-factor code, with a reason). The permission follows
-- the board the prize came from.
create or replace function public.admin_cancel_leaderboard_prize(p_prize_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.leaderboard_prizes;
  reason text := pg_catalog.btrim(p_reason);
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into prize from public.leaderboard_prizes where id = p_prize_id;
  if not found then
    perform private.require_permission('competitions.manage', true);
    raise exception 'No such prize' using errcode = 'no_data_found';
  end if;
  perform private.require_permission(
    case when prize.board = 'competition' then 'competitions.manage' else 'boards.manage' end, true);
  select * into prize from public.leaderboard_prizes where id = p_prize_id for update;
  if prize.cancel_request_id = p_request_id then
    return;
  end if;
  if prize.status <> 'pending' then
    raise exception 'Only a pending prize can be cancelled' using errcode = 'PT409';
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the prize is cancelled' using errcode = 'invalid_parameter_value';
  end if;
  perform private.cancel_leaderboard_prize(prize, reason, p_request_id);
  perform private.audit(case when prize.board = 'competition' then 'competition.prize_cancel' else 'board.prize_cancel' end,
    'leaderboard_prize', prize.id::text,
    pg_catalog.jsonb_build_object('status', 'pending'), pg_catalog.jsonb_build_object('status', 'cancelled'), reason);
  perform private.sync_marketing_budget();
end;
$$;

-- The user's side -------------------------------------------------------------------------------------

-- A board's month (this one, or the previous one): whether it is open, its window, the
-- least number to be ranked, its prizes if published, how many are ranked, and the caller's
-- number, place and prize. phase: running (this month), review (prizes waiting for the
-- admin) or final.
create function public.get_monthly_board_info(p_kind text, p_previous boolean default false)
returns table (
  kind text,
  month date,
  starts_at timestamptz,
  ends_at timestamptz,
  is_open boolean,
  min_score integer,
  places text[],
  phase text,
  ranked integer,
  my_score integer,
  my_place integer,
  my_prize text,
  my_prize_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  board_month date := private.board_month(coalesce(p_previous, false));
  board public.monthly_boards;
  min_needed integer;
  rank_row record;
begin
  if p_kind is null or p_kind not in ('referral', 'academy') then
    raise exception 'A board is referral or academy' using errcode = 'invalid_parameter_value';
  end if;
  select * into board from public.monthly_boards b
  where b.kind = p_kind and b.month = board_month and b.status in ('published', 'ended', 'paid');
  min_needed := coalesce(board.min_score, private.board_min(p_kind));
  select s.score, s.place into rank_row
  from private.board_standings(p_kind, board_month) s where s.user_id = me and not s.excluded;
  return query
  select p_kind, board_month,
    board_month::timestamp at time zone 'UTC',
    (board_month + interval '1 month')::timestamp at time zone 'UTC',
    not exists (select 1 from private.missing_settings(p_kind || '_board')),
    min_needed,
    coalesce((select pg_catalog.array_agg(l.amount::text order by l.place)
      from public.monthly_board_places l where l.board_id = board.id), '{}'::text[]),
    case
      when not coalesce(p_previous, false) then 'running'
      when board.status = 'ended' then 'review'
      when board.status = 'published' then 'review'
      else 'final'
    end,
    (select pg_catalog.count(*)::integer from private.board_standings(p_kind, board_month) s where s.place is not null),
    coalesce(rank_row.score, 0),
    rank_row.place,
    p.amount::text,
    p.status
  from (select 1) one
  left join public.leaderboard_prizes p on p.board = p_kind and p.board_id = board.id and p.user_id = me;
end;
$$;

-- A board's rows: the first places, then the caller's own row if further down. People
-- appear by username and picture, with level and rank; excluded people are not shown.
create function public.get_monthly_board(p_kind text, p_previous boolean default false, p_limit integer default 50)
returns table (
  place integer,
  username text,
  avatar_path text,
  level text,
  team_rank text,
  score integer,
  qualified boolean,
  prize text,
  is_me boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  board_month date := private.board_month(coalesce(p_previous, false));
  prize_board bigint;
begin
  if p_kind is null or p_kind not in ('referral', 'academy') then
    raise exception 'A board is referral or academy' using errcode = 'invalid_parameter_value';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 places' using errcode = 'invalid_parameter_value';
  end if;
  select b.id into prize_board from public.monthly_boards b
  where b.kind = p_kind and b.month = board_month and b.status in ('published', 'ended', 'paid');
  return query
  with s as (
    select x.*, pg_catalog.row_number() over (
      order by x.place is null, x.place, x.score desc, x.reached_at, x.user_id) as n
    from private.board_standings(p_kind, board_month) x where not x.excluded
  )
  select s.place, pr.username, pr.avatar_path, private.user_level(s.user_id), 'member'::text,
    s.score, s.qualified,
    (select l.amount::text from public.monthly_board_places l where l.board_id = prize_board and l.place = s.place),
    s.user_id = me
  from s
  join public.profiles pr on pr.id = s.user_id
  where s.n <= p_limit or s.user_id = me
  order by s.n;
end;
$$;

-- Grants ------------------------------------------------------------------------------------------------

revoke all on function private.guard_append_only() from public, anon, authenticated, service_role;
revoke all on function private.kyc_approved_at(uuid) from public, anon, authenticated, service_role;
revoke all on function private.record_referral_qualifications() from public, anon, authenticated, service_role;
revoke all on function private.guard_monthly_board() from public, anon, authenticated, service_role;
revoke all on function private.guard_monthly_board_places() from public, anon, authenticated, service_role;
revoke all on function private.guard_monthly_board_results() from public, anon, authenticated, service_role;
revoke all on function private.board_scores(text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.board_min(text) from public, anon, authenticated, service_role;
revoke all on function private.board_standings(text, date) from public, anon, authenticated, service_role;
revoke all on function private.board_month(boolean) from public, anon, authenticated, service_role;
revoke all on function private.board_left_to_pay(bigint) from public, anon, authenticated, service_role;
revoke all on function private.board_month_of(bigint) from public, anon, authenticated, service_role;
revoke all on function private.board_admins() from public, anon, authenticated, service_role;
revoke all on function private.board_json(bigint) from public, anon, authenticated, service_role;
revoke all on function private.repeat_monthly_board(public.monthly_boards) from public, anon, authenticated, service_role;
revoke all on function private.end_monthly_board(public.monthly_boards) from public, anon, authenticated, service_role;
revoke all on function private.run_monthly_boards() from public, anon, authenticated, service_role;
revoke all on function private.board_action_seen(uuid, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_monthly_board(bigint, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_monthly_board_status(bigint, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_monthly_boards(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_monthly_board_standings(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_monthly_board_entry(bigint, uuid, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_pay_monthly_board(bigint, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_monthly_board_info(text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.get_monthly_board(text, boolean, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_save_monthly_board(bigint, jsonb, uuid) to authenticated;
grant execute on function public.admin_set_monthly_board_status(bigint, text, text, uuid) to authenticated;
grant execute on function public.admin_list_monthly_boards(bigint) to authenticated;
grant execute on function public.admin_monthly_board_standings(bigint) to authenticated;
grant execute on function public.admin_set_monthly_board_entry(bigint, uuid, boolean, text, uuid) to authenticated;
grant execute on function public.admin_pay_monthly_board(bigint, uuid) to authenticated;
grant execute on function public.get_monthly_board_info(text, boolean) to authenticated;
grant execute on function public.get_monthly_board(text, boolean, integer) to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('monthly-boards', '* * * * *', 'select private.run_monthly_boards()');
  end if;
end;
$$;
