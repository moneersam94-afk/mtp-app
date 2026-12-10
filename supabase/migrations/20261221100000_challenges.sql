-- Redesign step 7a: challenges, without money. Decisions approved by the owner (2026-12-10):
--  1. The admin builds a challenge: a title and description in Arabic and English, an icon
--     from a fixed set, a window in UTC, one to five tasks from the template library with a
--     target each, a USDT prize per winner, a target segment, a cap (a maximum number of
--     winners and/or a budget, at least one) and a repeat choice.
--  2. Templates now are only those with a real source of data: identity approved,
--     two-factor switched on, auto-participation switched on, and N invited members who
--     become active. Academy and demo templates come with steps 8 and 9. No task rewards
--     joining real trades: that would reward putting money at risk.
--  3. Only activity inside the window counts.
--  4. A draft can be changed freely; a published challenge is paused, resumed or
--     cancelled, never rewritten. Publishing needs a fresh two-factor code and the
--     marketing_rewards feature (marketing.monthly_budget set). Paying the winners and the
--     automatic repeat are step 7b, so nothing reaches users before payouts exist.
--  5. Every admin action carries a request id and is written to the audit log.

insert into public.permissions (key, description) values
  ('challenges.manage', 'Create, publish, pause and cancel challenges. Publishing needs a fresh two-factor code.');

create table public.challenges (
  id bigint generated always as identity primary key,
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 80),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 80),
  description_ar text not null default '' check (pg_catalog.char_length(description_ar) <= 500),
  description_en text not null default '' check (pg_catalog.char_length(description_en) <= 500),
  icon text not null check (icon in ('trophy', 'star', 'target', 'rocket', 'flame', 'gift', 'medal', 'zap')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reward numeric(20, 6) not null check (reward > 0),
  segment text not null check (segment in ('everyone', 'non_depositors', 'level', 'rank')),
  segment_value text,
  max_winners integer check (max_winners > 0),
  budget numeric(20, 6) check (budget > 0),
  repeat text not null check (repeat in ('none', 'weekly', 'monthly')),
  status text not null default 'draft' check (status in ('draft', 'published', 'paused', 'cancelled')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  published_at timestamptz,
  check (ends_at > starts_at),
  check (max_winners is not null or budget is not null),
  check (budget is null or budget >= reward),
  check ((segment in ('level', 'rank')) = (segment_value is not null)),
  check (segment <> 'level' or segment_value in ('bronze', 'silver', 'gold', 'platinum', 'diamond')),
  check (segment <> 'rank' or segment_value in ('member', 'ambassador', 'gold_ambassador', 'partner')),
  check (status not in ('published', 'paused') or published_at is not null)
);
alter table public.challenges enable row level security;
create index challenges_status on public.challenges (status, ends_at);

create table public.challenge_tasks (
  challenge_id bigint not null references public.challenges (id),
  position smallint not null check (position between 1 and 5),
  template text not null check (template in ('kyc_approved', 'two_factor_on', 'auto_participation_on', 'invite_active')),
  target integer not null check (target between 1 and 1000),
  primary key (challenge_id, position),
  -- A switch is done once: only invitations count to more than one.
  check (template = 'invite_active' or target = 1)
);
alter table public.challenge_tasks enable row level security;

-- Every admin request, once: a repeated request changes nothing.
create table public.challenge_actions (
  request_id uuid primary key,
  challenge_id bigint not null references public.challenges (id),
  action text not null check (action in ('save', 'publish', 'pause', 'resume', 'cancel')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.challenge_actions enable row level security;

-- Whether a request was already applied; an id reused for something else is refused.
create function private.challenge_action_seen(p_request_id uuid, p_challenge_id bigint, p_action text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.challenge_actions;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.challenge_actions where request_id = p_request_id;
  if not found then
    return false;
  end if;
  if seen.action <> p_action or (p_challenge_id is not null and seen.challenge_id <> p_challenge_id) then
    raise exception 'This request id was already used for another action'
      using errcode = 'invalid_parameter_value';
  end if;
  return true;
end;
$$;

-- A challenge with its tasks, as the audit log and the admin read it.
create function private.challenge_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- Amounts as exact text: the browser never holds money as a float.
  select pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
    'reward', c.reward::text, 'budget', c.budget::text, 'tasks', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('template', k.template, 'target', k.target)
      order by k.position)
    from public.challenge_tasks k where k.challenge_id = c.id), '[]'::jsonb))
  from public.challenges c where c.id = p_id
$$;

-- Creates a draft (p_id null) or changes one. Returns its id.
create function public.admin_save_challenge(p_id bigint, p_challenge jsonb, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved_id bigint;
  ch public.challenges;
  before jsonb;
  tasks jsonb := p_challenge -> 'tasks';
  task jsonb;
  n integer := 0;
  new_reward numeric(20, 6);
  new_budget numeric(20, 6);
  new_segment text := p_challenge ->> 'segment';
begin
  perform private.require_permission('challenges.manage');
  if private.challenge_action_seen(p_request_id, p_id, 'save') then
    return (select challenge_id from public.challenge_actions where request_id = p_request_id);
  end if;

  if p_id is not null then
    select * into ch from public.challenges where id = p_id for update;
    if not found then
      raise exception 'No such challenge' using errcode = 'no_data_found';
    end if;
    if ch.status <> 'draft' then
      raise exception 'Only a draft can be changed' using errcode = 'PT409';
    end if;
    before := private.challenge_json(p_id);
  end if;

  if tasks is null or pg_catalog.jsonb_typeof(tasks) <> 'array'
    or pg_catalog.jsonb_array_length(tasks) not between 1 and 5 then
    raise exception 'A challenge has one to five tasks' using errcode = 'invalid_parameter_value';
  end if;
  if (select pg_catalog.count(distinct t ->> 'template') from pg_catalog.jsonb_array_elements(tasks) t)
    <> pg_catalog.jsonb_array_length(tasks) then
    raise exception 'Each task template is used once' using errcode = 'invalid_parameter_value';
  end if;
  new_reward := private.parse_positive(p_challenge ->> 'reward', 'The prize', 6);
  if nullif(p_challenge ->> 'budget', '') is not null then
    new_budget := private.parse_positive(p_challenge ->> 'budget', 'The budget', 6);
  end if;

  begin
    if p_id is null then
      insert into public.challenges (title_ar, title_en, description_ar, description_en, icon,
        starts_at, ends_at, reward, segment, segment_value, max_winners, budget, repeat, created_by)
      values (pg_catalog.btrim(p_challenge ->> 'title_ar'), pg_catalog.btrim(p_challenge ->> 'title_en'),
        coalesce(pg_catalog.btrim(p_challenge ->> 'description_ar'), ''),
        coalesce(pg_catalog.btrim(p_challenge ->> 'description_en'), ''),
        p_challenge ->> 'icon', (p_challenge ->> 'starts_at')::timestamptz,
        (p_challenge ->> 'ends_at')::timestamptz, new_reward, new_segment,
        case when new_segment in ('level', 'rank') then nullif(p_challenge ->> 'segment_value', '') end,
        nullif(p_challenge ->> 'max_winners', '')::integer, new_budget,
        coalesce(p_challenge ->> 'repeat', 'none'), me)
      returning id into saved_id;
    else
      update public.challenges set
        title_ar = pg_catalog.btrim(p_challenge ->> 'title_ar'),
        title_en = pg_catalog.btrim(p_challenge ->> 'title_en'),
        description_ar = coalesce(pg_catalog.btrim(p_challenge ->> 'description_ar'), ''),
        description_en = coalesce(pg_catalog.btrim(p_challenge ->> 'description_en'), ''),
        icon = p_challenge ->> 'icon',
        starts_at = (p_challenge ->> 'starts_at')::timestamptz,
        ends_at = (p_challenge ->> 'ends_at')::timestamptz,
        reward = new_reward,
        segment = new_segment,
        segment_value = case when new_segment in ('level', 'rank') then nullif(p_challenge ->> 'segment_value', '') end,
        max_winners = nullif(p_challenge ->> 'max_winners', '')::integer,
        budget = new_budget,
        repeat = coalesce(p_challenge ->> 'repeat', 'none'),
        updated_at = pg_catalog.now()
      where id = p_id;
      saved_id := p_id;
      delete from public.challenge_tasks where challenge_id = p_id;
    end if;

    for task in select * from pg_catalog.jsonb_array_elements(tasks) loop
      n := n + 1;
      insert into public.challenge_tasks (challenge_id, position, template, target)
      values (saved_id, n, task ->> 'template', coalesce(nullif(task ->> 'target', '')::integer, 1));
    end loop;
  exception
    when check_violation or not_null_violation or invalid_datetime_format
      or invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
      raise exception 'The challenge is not valid: %', sqlerrm using errcode = 'invalid_parameter_value';
  end;

  insert into public.challenge_actions (request_id, challenge_id, action, created_by)
  values (p_request_id, saved_id, 'save', me);
  perform private.audit(case when p_id is null then 'challenge.create' else 'challenge.update' end,
    'challenge', saved_id::text, before, private.challenge_json(saved_id), null);
  return saved_id;
end;
$$;

-- Publish (fresh two-factor code, marketing budget set), pause, resume or cancel.
create function public.admin_set_challenge_status(
  p_id bigint, p_action text, p_reason text, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ch public.challenges;
  next_status text;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  if p_action is null or p_action not in ('publish', 'pause', 'resume', 'cancel') then
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('challenges.manage', p_action = 'publish');
  if private.challenge_action_seen(p_request_id, p_id, p_action) then
    return;
  end if;

  select * into ch from public.challenges where id = p_id for update;
  if not found then
    raise exception 'No such challenge' using errcode = 'no_data_found';
  end if;

  next_status := case
    when p_action = 'publish' and ch.status = 'draft' then 'published'
    when p_action = 'pause' and ch.status = 'published' then 'paused'
    when p_action = 'resume' and ch.status = 'paused' then 'published'
    when p_action = 'cancel' and ch.status <> 'cancelled' then 'cancelled'
  end;
  if next_status is null then
    raise exception 'The challenge is %', ch.status using errcode = 'PT409';
  end if;

  if p_action = 'publish' then
    -- Prizes come from the marketing budget: no challenge before it has a value.
    perform private.require_feature('marketing_rewards');
    if ch.ends_at <= pg_catalog.now() then
      raise exception 'The challenge has already ended' using errcode = 'invalid_parameter_value';
    end if;
  end if;
  if p_action = 'cancel' and ch.status <> 'draft'
    and coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the challenge is cancelled' using errcode = 'invalid_parameter_value';
  end if;

  update public.challenges set status = next_status, updated_at = pg_catalog.now(),
    published_at = case when p_action = 'publish' then pg_catalog.now() else published_at end
  where id = p_id;
  insert into public.challenge_actions (request_id, challenge_id, action, created_by)
  values (p_request_id, p_id, p_action, auth.uid());
  perform private.audit('challenge.' || p_action, 'challenge', p_id::text,
    pg_catalog.jsonb_build_object('status', ch.status),
    pg_catalog.jsonb_build_object('status', next_status), reason);
end;
$$;

-- Every challenge, or one, newest first, with its tasks.
create function public.admin_list_challenges(p_id bigint default null)
returns table (challenge jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('challenges.manage');
  return query
  select private.challenge_json(c.id) from public.challenges c
  where p_id is null or c.id = p_id
  order by c.created_at desc, c.id desc;
end;
$$;

-- How far a user is in one task: activity inside [p_from, p_to] only.
create function private.challenge_task_progress(
  p_user uuid, p_template text, p_from timestamptz, p_to timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_template
    when 'kyc_approved' then (
      select least(pg_catalog.count(*), 1)::integer from public.kyc_submissions k
      where k.user_id = p_user and k.status = 'approved' and k.reviewed_at between p_from and p_to)
    when 'two_factor_on' then (
      select least(pg_catalog.count(*), 1)::integer from auth.mfa_factors f
      where f.user_id = p_user and f.status = 'verified'
        and coalesce(f.updated_at, f.created_at) between p_from and p_to)
    when 'auto_participation_on' then (
      select pg_catalog.count(*)::integer from public.auto_participation a
      where a.user_id = p_user and a.enabled and a.enabled_at between p_from and p_to)
    when 'invite_active' then (
      select pg_catalog.count(*)::integer from public.profiles r
      where r.referrer_id = p_user and r.created_at between p_from and p_to
        and exists (select 1 from public.trade_participations p
          where p.user_id = r.id and p.status = 'active' and p.joined_at between p_from and p_to))
    else 0
  end
$$;

-- Whether a challenge's segment includes a user.
create function private.challenge_for(p_user uuid, p_segment text, p_value text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_segment
    when 'everyone' then true
    when 'non_depositors' then not exists (
      select 1 from public.ledger_entries e
      join public.ledger_accounts a on a.id = e.account_id and a.owner_id = p_user
      join public.ledger_transactions t on t.id = e.transaction_id
      join public.ledger_transaction_types ty on ty.key = t.type
      where ty.category = 'deposit')
    when 'level' then private.user_level(p_user) = p_value
    -- Every referrer is a Member until the rank engine exists (step 6).
    when 'rank' then p_value = 'member'
    else false
  end
$$;

-- The caller's challenges: running, coming and ended in the last 7 days, with progress.
create function public.get_my_challenges()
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
      when c.ends_at <= pg_catalog.now() then 'ended'
      when c.status = 'paused' then 'paused'
      when c.starts_at > pg_catalog.now() then 'upcoming'
      else 'active'
    end,
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'template', k.template, 'target', k.target,
        'progress', case when c.starts_at > pg_catalog.now() then 0 else least(k.target,
          private.challenge_task_progress(me, k.template, c.starts_at, least(c.ends_at, pg_catalog.now()))) end)
      order by k.position)
     from public.challenge_tasks k where k.challenge_id = c.id)
  from public.challenges c
  where c.status in ('published', 'paused')
    and c.ends_at > pg_catalog.now() - interval '7 days'
    and private.challenge_for(me, c.segment, c.segment_value)
  order by c.ends_at, c.id;
end;
$$;

revoke all on function private.challenge_action_seen(uuid, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.challenge_json(bigint) from public, anon, authenticated, service_role;
revoke all on function private.challenge_task_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.challenge_for(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_challenge(bigint, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_challenge_status(bigint, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_challenges(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_challenges() from public, anon, authenticated, service_role;
grant execute on function public.admin_save_challenge(bigint, jsonb, uuid) to authenticated;
grant execute on function public.admin_set_challenge_status(bigint, text, text, uuid) to authenticated;
grant execute on function public.admin_list_challenges(bigint) to authenticated;
grant execute on function public.get_my_challenges() to authenticated;
