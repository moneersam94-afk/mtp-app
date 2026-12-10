-- Redesign step 7b: challenge prizes paid from the marketing budget. Decisions approved by
-- the owner (2026-12-10):
--  1. The admin types one number, the monthly marketing budget, and saves it (fresh
--     two-factor code). Behind it the ledger sets that amount aside from the owner's
--     capital (marketing_funding: owner_capital -> marketing_budget). No money moves on
--     chain: the prizes are backed by the owner's real USDT, which the daily
--     reconciliation checks once it exists.
--  2. "Monthly" is a calendar month in UTC. What is not spent does not carry over: the
--     marketing_budget account always holds the month's budget minus what this month's
--     prizes took, and the difference goes back to owner_capital.
--  3. Publishing (or resuming) a challenge reserves its largest possible cost, the lower of
--     its budget and max winners x prize, minus what it already paid. It is refused when
--     that does not fit what is left of the month. The budget cannot be lowered below what
--     is spent and reserved.
--  4. A job every minute pays everyone who finished every task inside a running
--     challenge's window: one prize per person per challenge, from marketing_budget to
--     available. The challenge row is locked while paying, so max winners and the budget
--     hold under concurrency; the challenge closes when either is reached.
--  5. A winner without approved identity gets the prize in pending_rewards. It is released
--     to available the moment the identity is approved within the window
--     (challenges.unverified_reward_window, 14 days), and cancelled back to the marketing
--     budget after it. No deposit condition (owner, 2026-12-10).
--  6. The admin may cancel a pending prize, with a reason and a fresh two-factor code.
--     Taking back a paid prize belongs to the anti-abuse phase.
--  7. A repeating challenge that has ended gets its next copy as a draft, one week or one
--     month later, and the admins are told: publishing stays a decision with a fresh code.

insert into public.ledger_transaction_types (key, description, category) values
  ('challenge_prize', 'A challenge prize from the marketing budget.', 'challenge_reward'),
  ('challenge_prize_release', 'A pending challenge prize released once the identity is approved.', 'challenge_reward'),
  ('challenge_prize_cancel', 'A pending challenge prize cancelled back to the marketing budget.', 'challenge_reward');

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('challenge.won', 'money', true, true),
  ('challenge.prize_pending', 'money', true, true),
  ('challenge.prize_released', 'money', true, true),
  ('challenge.prize_cancelled', 'money', true, true),
  ('admin.challenge_repeated', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- A challenge also closes when its winners or its budget are used up.
alter table public.challenges drop constraint challenges_status_check;
alter table public.challenges
  add constraint challenges_status_check
    check (status in ('draft', 'published', 'paused', 'closed', 'cancelled')),
  add column closed_at timestamptz,
  -- The challenge this draft repeats; each challenge repeats once.
  add column repeated_from bigint unique references public.challenges (id),
  add constraint challenges_closed check ((status = 'closed') = (closed_at is not null));

create table public.challenge_prizes (
  id bigint generated always as identity primary key,
  challenge_id bigint not null references public.challenges (id),
  user_id uuid not null references public.profiles (id),
  amount numeric(20, 6) not null check (amount > 0),
  status text not null check (status in ('paid', 'pending', 'released', 'cancelled')),
  awarded_at timestamptz not null default pg_catalog.now(),
  transaction_id bigint not null references public.ledger_transactions (id),
  expires_at timestamptz,
  settled_at timestamptz,
  settle_transaction_id bigint references public.ledger_transactions (id),
  cancel_reason text,
  cancel_request_id uuid unique,
  -- One prize per person per challenge.
  unique (challenge_id, user_id),
  check ((status = 'pending') = (expires_at is not null and settled_at is null)),
  check ((status in ('released', 'cancelled')) = (settled_at is not null and settle_transaction_id is not null)),
  check ((status = 'cancelled') = (cancel_reason is not null))
);
alter table public.challenge_prizes enable row level security;
create index challenge_prizes_pending on public.challenge_prizes (user_id) where status = 'pending';
create index challenge_prizes_month on public.challenge_prizes (awarded_at);

-- A prize changes only from pending, and only to released or cancelled.
create function private.guard_challenge_prizes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Prizes are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.challenge_id, new.user_id, new.amount, new.awarded_at, new.transaction_id)
    is distinct from (old.id, old.challenge_id, old.user_id, old.amount, old.awarded_at, old.transaction_id)
    or old.status <> 'pending' or new.status not in ('released', 'cancelled')
  then
    raise exception 'A prize changes only from pending to released or cancelled'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.challenge_prizes
  for each row execute function private.guard_challenge_prizes();
create trigger guard_truncate before truncate on public.challenge_prizes
  for each statement execute function private.guard_challenge_prizes();

-- The budget's arithmetic -------------------------------------------------------------------

create function private.marketing_month_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC') at time zone 'UTC'
$$;

-- The monthly budget, or null while the admin has not set it.
create function private.marketing_monthly()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select (private.setting_value('marketing.monthly_budget') #>> '{}')::numeric(20, 6)
$$;

-- What prizes awarded this month took from the budget (cancelled ones gave it back).
create function private.marketing_spent_this_month()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.sum(p.amount), 0)::numeric(20, 6) from public.challenge_prizes p
  where p.status <> 'cancelled' and p.awarded_at >= private.marketing_month_start()
$$;

-- The most a challenge can still pay: the lower of its budget and max winners x prize
-- (whichever it has), minus what it has paid. Zero once it can no longer pay.
create function private.challenge_left_to_pay(p_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when c.status not in ('published', 'paused') or c.ends_at <= pg_catalog.now() then 0
    else greatest(
      least(c.budget, c.max_winners * c.reward) - coalesce((
        select pg_catalog.sum(p.amount) from public.challenge_prizes p
        where p.challenge_id = c.id and p.status <> 'cancelled'), 0),
      0)
  end::numeric(20, 6)
  from public.challenges c where c.id = p_id
$$;

-- What the running challenges, other than p_except, may still pay.
create function private.marketing_reserved(p_except bigint default null)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.sum(private.challenge_left_to_pay(c.id)), 0)::numeric(20, 6)
  from public.challenges c
  where c.status in ('published', 'paused') and c.ends_at > pg_catalog.now()
    and c.id is distinct from p_except
$$;

-- Brings the marketing_budget account to this month's budget minus this month's prizes,
-- taking the difference from (or giving it back to) the owner's capital. Run before every
-- payout and after every change; with nothing to change it posts nothing.
create function private.sync_marketing_budget()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  monthly numeric(20, 6) := private.marketing_monthly();
  budget_account bigint := private.ledger_account('marketing_budget');
  capital_account bigint := private.ledger_account('owner_capital');
  current_balance numeric(20, 6);
  target numeric(20, 6);
  delta numeric(20, 6);
begin
  if monthly is null then
    return;
  end if;
  -- One sync at a time: the account is locked before its balance is read.
  select a.balance into current_balance from public.ledger_accounts a where a.id = budget_account for update;
  target := greatest(monthly - private.marketing_spent_this_month(), 0);
  delta := target - current_balance;
  if delta = 0 then
    return;
  end if;
  perform private.post_transaction('marketing_funding',
    'marketing-sync:' || pg_catalog.gen_random_uuid()::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', capital_account, 'amount', delta::text),
      pg_catalog.jsonb_build_object('account', budget_account, 'amount', (-delta)::text)),
    case when delta > 0 then 'Monthly marketing budget set aside' else 'Marketing budget returned to capital' end);
end;
$$;

-- The admin's number ------------------------------------------------------------------------

-- Saves the monthly marketing budget (fresh two-factor code) and books it at once.
create function public.admin_set_marketing_budget(p_amount text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount numeric(20, 6);
  committed numeric(20, 6);
begin
  perform private.require_permission('settings.write', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.setting_versions v where v.request_id = p_request_id) then
    if not exists (select 1 from public.setting_versions v where v.request_id = p_request_id
        and v.setting_key = 'marketing.monthly_budget' and v.value = pg_catalog.to_jsonb(p_amount)) then
      raise exception 'This request id was already used for a different change' using errcode = 'PT409';
    end if;
    return;
  end if;
  if p_amount is null or p_amount !~ '^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$' then
    raise exception 'The budget is a number of USDT with at most six decimals'
      using errcode = 'invalid_parameter_value';
  end if;
  amount := p_amount::numeric(20, 6);
  -- The same number again changes nothing.
  if amount = private.marketing_monthly() then
    perform private.sync_marketing_budget();
    return;
  end if;

  -- Below what this month's prizes took and the running challenges may still pay, a
  -- promise already made could not be kept.
  perform 1 from public.settings where key = 'marketing.monthly_budget' for update;
  committed := private.marketing_spent_this_month() + private.marketing_reserved();
  if amount < committed then
    raise exception 'The budget cannot go below % USDT already spent or reserved this month', committed
      using errcode = 'invalid_parameter_value', hint = 'below_committed';
  end if;

  insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
  values ('marketing.monthly_budget', pg_catalog.to_jsonb(p_amount), pg_catalog.now(),
    'Set by the admin on the marketing budget page', p_request_id);
  perform private.sync_marketing_budget();
end;
$$;

-- The budget as the admin's page shows it. Amounts are exact text.
create function public.admin_marketing_budget()
returns table (monthly text, spent text, reserved text, free text, month_start timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m numeric(20, 6);
  s numeric(20, 6);
  r numeric(20, 6);
begin
  perform private.require_permission('challenges.manage');
  m := private.marketing_monthly();
  s := private.marketing_spent_this_month();
  r := private.marketing_reserved();
  return query select m::text, s::text, r::text,
    case when m is null then null else greatest(m - s - r, 0)::numeric(20, 6)::text end,
    private.marketing_month_start();
end;
$$;

-- Publishing within the budget ---------------------------------------------------------------

-- Publishing or resuming reserves what the challenge may still pay; refused when it does
-- not fit what is left of the month.
create function private.challenge_budget_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  monthly numeric(20, 6) := private.marketing_monthly();
  needs numeric(20, 6);
  free numeric(20, 6);
begin
  if new.status <> 'published' or old.status = 'published' then
    return new;
  end if;
  perform 1 from public.settings where key = 'marketing.monthly_budget' for update;
  needs := greatest(least(new.budget, new.max_winners * new.reward) - coalesce((
    select pg_catalog.sum(p.amount) from public.challenge_prizes p
    where p.challenge_id = new.id and p.status <> 'cancelled'), 0), 0);
  free := coalesce(monthly, 0) - private.marketing_spent_this_month() - private.marketing_reserved(new.id);
  if needs > free then
    raise exception 'This challenge may pay % USDT; % USDT is left in this month''s budget', needs,
      greatest(free, 0)
      using errcode = 'invalid_parameter_value', hint = 'over_budget';
  end if;
  return new;
end;
$$;
create trigger budget_guard before update of status on public.challenges
  for each row execute function private.challenge_budget_guard();

-- Paying ---------------------------------------------------------------------------------

-- Releases a pending prize to available, once the identity is approved.
create function private.release_challenge_prize(p_prize public.challenge_prizes)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('challenge_prize_release', 'challenge-prize-release:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_prize.user_id),
        'amount', (-p_prize.amount)::text)),
    null, 'challenge_prize', p_prize.id::text);
  update public.challenge_prizes set status = 'released', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, 'challenge.prize_released',
    pg_catalog.jsonb_build_object('challenge_id', p_prize.challenge_id, 'amount', p_prize.amount::text),
    'challenge.prize_released:' || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Cancels a pending prize back to the marketing budget; the month's sync then returns it
-- to capital when it came from an earlier month.
create function private.cancel_challenge_prize(p_prize public.challenge_prizes, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('challenge_prize_cancel', 'challenge-prize-cancel:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
        'amount', (-p_prize.amount)::text)),
    p_reason, 'challenge_prize', p_prize.id::text);
  update public.challenge_prizes set status = 'cancelled', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null, cancel_reason = p_reason, cancel_request_id = p_request_id
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, 'challenge.prize_cancelled',
    pg_catalog.jsonb_build_object('challenge_id', p_prize.challenge_id, 'amount', p_prize.amount::text,
      'reason', case when p_request_id is null then 'expired' else 'cancelled' end),
    'challenge.prize_cancelled:' || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- The moment an identity is approved (public.kyc_status, which the review keeps), its
-- pending prizes are released.
create function private.release_prizes_on_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.challenge_prizes;
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    for prize in select * from public.challenge_prizes p
      where p.user_id = new.user_id and p.status = 'pending' and p.expires_at > pg_catalog.now()
      order by p.id for update
    loop
      perform private.release_challenge_prize(prize);
    end loop;
  end if;
  return new;
end;
$$;
create trigger release_challenge_prizes after insert or update of status on public.kyc_status
  for each row execute function private.release_prizes_on_approval();

-- Pays one winner. Returns false when the marketing budget cannot pay it now.
create function private.pay_challenge_prize(p_challenge public.challenges, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  verified boolean := private.kyc_approved(p_user);
  tx bigint;
  prize_id bigint;
begin
  begin
    tx := private.post_transaction('challenge_prize', 'challenge-prize:' || p_challenge.id || ':' || p_user,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
          'amount', p_challenge.reward::text),
        pg_catalog.jsonb_build_object('account',
          private.ledger_account(case when verified then 'available' else 'pending_rewards' end, p_user),
          'amount', (-p_challenge.reward)::text)),
      null, 'challenge', p_challenge.id::text);
  exception when check_violation then
    return false;
  end;
  insert into public.challenge_prizes (challenge_id, user_id, amount, status, transaction_id, expires_at)
  values (p_challenge.id, p_user, p_challenge.reward, case when verified then 'paid' else 'pending' end, tx,
    case when not verified then pg_catalog.now() + private.setting_duration('challenges.unverified_reward_window') end)
  returning id into prize_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, case when verified then 'challenge.won' else 'challenge.prize_pending' end,
    pg_catalog.jsonb_build_object('challenge_id', p_challenge.id, 'amount', p_challenge.reward::text,
      'title_ar', p_challenge.title_ar, 'title_en', p_challenge.title_en,
      'expires_at', case when not verified then pg_catalog.now()
        + private.setting_duration('challenges.unverified_reward_window') end),
    'challenge.prize:' || prize_id)
  on conflict (dedupe_key) do nothing;
  return true;
end;
$$;

-- The next copy of a repeating challenge that has ended, as a draft.
create function private.repeat_challenge(p_challenge public.challenges)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  step interval := case p_challenge.repeat when 'weekly' then interval '7 days' else interval '1 month' end;
  new_id bigint;
begin
  insert into public.challenges (title_ar, title_en, description_ar, description_en, icon, starts_at, ends_at,
    reward, segment, segment_value, max_winners, budget, repeat, created_by, repeated_from)
  values (p_challenge.title_ar, p_challenge.title_en, p_challenge.description_ar, p_challenge.description_en,
    p_challenge.icon, p_challenge.starts_at + step, p_challenge.ends_at + step, p_challenge.reward,
    p_challenge.segment, p_challenge.segment_value, p_challenge.max_winners, p_challenge.budget,
    p_challenge.repeat, p_challenge.created_by, p_challenge.id)
  on conflict (repeated_from) do nothing
  returning id into new_id;
  if new_id is null then
    return;
  end if;
  insert into public.challenge_tasks (challenge_id, position, template, target)
  select new_id, k.position, k.template, k.target from public.challenge_tasks k where k.challenge_id = p_challenge.id;
  perform private.audit('challenge.repeat', 'challenge', new_id::text, null,
    private.challenge_json(new_id), 'Repeats challenge ' || p_challenge.id);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select distinct ur.user_id, 'admin.challenge_repeated',
    pg_catalog.jsonb_build_object('challenge_id', new_id, 'title_ar', p_challenge.title_ar,
      'title_en', p_challenge.title_en, 'starts_at', p_challenge.starts_at + step),
    'admin.challenge_repeated:' || new_id || ':' || ur.user_id
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.roles r on r.key = ur.role_key and r.is_active
  where rp.permission_key = 'challenges.manage'
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Every minute: expire, release, sync, pay, close and repeat. Returns the prizes paid.
create function private.run_challenge_payouts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.challenge_prizes;
  ch public.challenges;
  winner uuid;
  paid_count integer;
  paid_sum numeric(20, 6);
  done integer := 0;
begin
  -- Pending prizes whose identity was approved (in case the trigger did not see it), then
  -- the ones past their window.
  for prize in select * from public.challenge_prizes p where p.status = 'pending' order by p.id for update loop
    if private.kyc_approved(prize.user_id) and prize.expires_at > pg_catalog.now() then
      perform private.release_challenge_prize(prize);
    elsif prize.expires_at <= pg_catalog.now() then
      perform private.cancel_challenge_prize(prize, 'The identity was not approved in time', null);
    end if;
  end loop;

  -- Ended repeating challenges get their next draft, paid or not.
  for ch in select * from public.challenges c
    where c.repeat <> 'none' and c.status in ('published', 'paused', 'closed') and c.ends_at <= pg_catalog.now()
      and not exists (select 1 from public.challenges n where n.repeated_from = c.id)
    order by c.id
  loop
    perform private.repeat_challenge(ch);
  end loop;

  if exists (select private.missing_settings('marketing_rewards')) then
    return 0;
  end if;
  perform private.sync_marketing_budget();

  for ch in select * from public.challenges c
    where c.status = 'published' and c.starts_at <= pg_catalog.now() and c.ends_at > pg_catalog.now()
    order by c.id for update
  loop
    select pg_catalog.count(*)::integer, coalesce(pg_catalog.sum(p.amount), 0)
    into paid_count, paid_sum
    from public.challenge_prizes p where p.challenge_id = ch.id and p.status <> 'cancelled';

    for winner in
      select pr.id from public.profiles pr
      where not exists (select 1 from public.challenge_prizes p where p.challenge_id = ch.id and p.user_id = pr.id)
        and private.challenge_for(pr.id, ch.segment, ch.segment_value)
        and not exists (select 1 from public.challenge_tasks k where k.challenge_id = ch.id
          and private.challenge_task_progress(pr.id, k.template, ch.starts_at, pg_catalog.now()) < k.target)
      order by pr.id
    loop
      exit when (ch.max_winners is not null and paid_count >= ch.max_winners)
        or (ch.budget is not null and paid_sum + ch.reward > ch.budget);
      -- The marketing budget is empty for now: try again next minute.
      exit when not private.pay_challenge_prize(ch, winner);
      paid_count := paid_count + 1;
      paid_sum := paid_sum + ch.reward;
      done := done + 1;
    end loop;

    if (ch.max_winners is not null and paid_count >= ch.max_winners)
      or (ch.budget is not null and paid_sum + ch.reward > ch.budget) then
      update public.challenges set status = 'closed', closed_at = pg_catalog.now(), updated_at = pg_catalog.now()
      where id = ch.id;
      perform private.audit('challenge.close', 'challenge', ch.id::text,
        pg_catalog.jsonb_build_object('status', 'published'), pg_catalog.jsonb_build_object('status', 'closed'),
        'Its winners or its budget are used up');
    end if;
  end loop;
  return done;
end;
$$;

-- The admin's side ---------------------------------------------------------------------------

-- Cancels a pending prize (fresh two-factor code, with a reason).
create function public.admin_cancel_challenge_prize(p_prize_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.challenge_prizes;
  reason text := pg_catalog.btrim(p_reason);
begin
  perform private.require_permission('challenges.manage', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into prize from public.challenge_prizes where id = p_prize_id for update;
  if not found then
    raise exception 'No such prize' using errcode = 'no_data_found';
  end if;
  if prize.cancel_request_id = p_request_id then
    return;
  end if;
  if prize.status <> 'pending' then
    raise exception 'Only a pending prize can be cancelled' using errcode = 'PT409';
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the prize is cancelled' using errcode = 'invalid_parameter_value';
  end if;
  perform private.cancel_challenge_prize(prize, reason, p_request_id);
  perform private.audit('challenge.prize_cancel', 'challenge_prize', prize.id::text,
    pg_catalog.jsonb_build_object('status', 'pending'), pg_catalog.jsonb_build_object('status', 'cancelled'), reason);
  perform private.sync_marketing_budget();
end;
$$;

-- A challenge's winners, newest first. Names are short, as on the team screen.
create function public.admin_list_challenge_prizes(p_challenge_id bigint)
returns table (id bigint, username text, amount text, status text, awarded_at timestamptz, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('challenges.manage');
  return query
  select p.id, pr.username, p.amount::text, p.status, p.awarded_at, p.expires_at
  from public.challenge_prizes p
  join public.profiles pr on pr.id = p.user_id
  where p.challenge_id = p_challenge_id
  order by p.id desc
  limit 500;
end;
$$;

-- The user's side: their own prizes, by challenge, for the cards.
create function public.get_my_challenge_prizes()
returns table (challenge_id bigint, amount text, status text, expires_at timestamptz)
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
  select p.challenge_id, p.amount::text, p.status, p.expires_at
  from public.challenge_prizes p where p.user_id = me;
end;
$$;

-- A challenge the caller won stays on their screen after it closes; a closed one is
-- shown as ended to everyone else.
create or replace function public.get_my_challenges()
returns table (
  id bigint,
  title_ar text,
  title_en text,
  description_ar text,
  description_en text,
  icon text,
  starts_at timestamptz,
  ends_at timestamptz,
  reward text,
  state text,
  tasks jsonb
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
  select c.id, c.title_ar, c.title_en, c.description_ar, c.description_en, c.icon,
    c.starts_at, c.ends_at, c.reward::text,
    case
      when c.ends_at <= pg_catalog.now() or c.status = 'closed' then 'ended'
      when c.status = 'paused' then 'paused'
      when c.starts_at > pg_catalog.now() then 'upcoming'
      else 'active'
    end,
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'template', k.template, 'target', k.target,
        'progress', case when c.starts_at > pg_catalog.now() then 0 else least(k.target,
          private.challenge_task_progress(me, k.template, c.starts_at,
            least(c.ends_at, coalesce(c.closed_at, c.ends_at), pg_catalog.now()))) end)
      order by k.position)
     from public.challenge_tasks k where k.challenge_id = c.id)
  from public.challenges c
  where c.status in ('published', 'paused', 'closed')
    and least(c.ends_at, coalesce(c.closed_at, c.ends_at)) > pg_catalog.now() - interval '7 days'
    and private.challenge_for(me, c.segment, c.segment_value)
  order by c.ends_at, c.id;
end;
$$;

revoke all on function private.guard_challenge_prizes() from public, anon, authenticated, service_role;
revoke all on function private.marketing_monthly() from public, anon, authenticated, service_role;
revoke all on function private.marketing_month_start() from public, anon, authenticated, service_role;
revoke all on function private.marketing_spent_this_month() from public, anon, authenticated, service_role;
revoke all on function private.challenge_left_to_pay(bigint) from public, anon, authenticated, service_role;
revoke all on function private.marketing_reserved(bigint) from public, anon, authenticated, service_role;
revoke all on function private.sync_marketing_budget() from public, anon, authenticated, service_role;
revoke all on function private.challenge_budget_guard() from public, anon, authenticated, service_role;
revoke all on function private.release_challenge_prize(public.challenge_prizes) from public, anon, authenticated, service_role;
revoke all on function private.cancel_challenge_prize(public.challenge_prizes, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.release_prizes_on_approval() from public, anon, authenticated, service_role;
revoke all on function private.pay_challenge_prize(public.challenges, uuid) from public, anon, authenticated, service_role;
revoke all on function private.repeat_challenge(public.challenges) from public, anon, authenticated, service_role;
revoke all on function private.run_challenge_payouts() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_marketing_budget(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_marketing_budget() from public, anon, authenticated, service_role;
revoke all on function public.admin_cancel_challenge_prize(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_challenge_prizes(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_challenge_prizes() from public, anon, authenticated, service_role;
revoke all on function public.get_my_challenges() from public, anon, authenticated, service_role;
grant execute on function public.admin_set_marketing_budget(text, uuid) to authenticated;
grant execute on function public.admin_marketing_budget() to authenticated;
grant execute on function public.admin_cancel_challenge_prize(bigint, text, uuid) to authenticated;
grant execute on function public.admin_list_challenge_prizes(bigint) to authenticated;
grant execute on function public.get_my_challenge_prizes() to authenticated;
grant execute on function public.get_my_challenges() to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('challenge-payouts', '* * * * *', 'select private.run_challenge_payouts()');
  end if;
end;
$$;
