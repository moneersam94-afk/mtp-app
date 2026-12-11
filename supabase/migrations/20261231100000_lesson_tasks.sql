-- Redesign step 9d-1: a practical task at the end of a lesson, checked from the demo account.
-- Decisions approved by the owner (2026-12-11):
--  1. The admin may give a lesson one task, from a fixed list of templates, with its number
--     where the template has one. Content is not money: no fresh two-factor code, but every
--     change carries a request id and is written to the audit log.
--  2. A task is checked by itself from the subscriber's own demo account. The competition
--     account never counts. Closes made by a reset or by the end of a competition never count.
--  3. Only what happens after the subscriber first opened the lesson counts.
--  4. A task never locks finishing the lesson. Once done it stays done, with the task as it
--     was, even if the admin changes it later; a notification says so.
--  5. "A stop loss of at most X%": the loss if the stop loss is hit, as a share of the whole
--     demo balance when the levels were set. "A return of X%": the closed results over the
--     demo starting balance (demo.starting_balance), so a reset cannot change it.
-- The checks take a least holding time, unused here (zero), for the challenge templates of
-- step 9d-2.

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('academy.task_done', 'academy', false, true);
alter table public.notification_events enable trigger guard;

alter table public.academy_actions drop constraint academy_actions_action_check;
alter table public.academy_actions add constraint academy_actions_action_check
  check (action in ('save', 'publish', 'unpublish', 'move_up', 'move_down', 'delete', 'retire', 'restore',
    'task'));

-- The templates ------------------------------------------------------------------------------

-- Whether a template takes this number: a share, a ratio, a whole count, or nothing.
create function private.lesson_task_value_ok(p_template text, p_value numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_template in ('risk_max', 'return_min') then
      p_value is not null and p_value >= 0.01 and p_value <= 100 and p_value = pg_catalog.round(p_value, 2)
    when p_template = 'reward_risk_min' then
      p_value is not null and p_value >= 0.1 and p_value <= 100 and p_value = pg_catalog.round(p_value, 2)
    when p_template in ('leverage_max', 'positions_closed', 'positions_closed_sl', 'demo_trades_joined') then
      p_value is not null and p_value >= 1 and p_value <= 1000 and p_value = pg_catalog.trunc(p_value)
    when p_template in ('sl_and_tp', 'pending_order', 'partial_close', 'demo_auto_on', 'competition_joined') then
      p_value is null
    else false
  end
$$;

-- How far is done: the count or the return for the templates that have one, otherwise one.
create function private.lesson_task_goal(p_template text, p_value numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_template in ('positions_closed', 'positions_closed_sl', 'demo_trades_joined', 'return_min')
    then pg_catalog.trim_scale(p_value) else 1 end
$$;

create table public.academy_lesson_tasks (
  lesson_id bigint primary key references public.academy_lessons (id),
  template text not null check (template in ('risk_max', 'sl_and_tp', 'reward_risk_min', 'leverage_max',
    'pending_order', 'partial_close', 'positions_closed', 'positions_closed_sl', 'return_min',
    'demo_trades_joined', 'demo_auto_on', 'competition_joined')),
  value numeric(9, 2),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default pg_catalog.now(),
  check (private.lesson_task_value_ok(template, value))
);
alter table public.academy_lesson_tasks enable row level security;

-- Where each subscriber is in a lesson's task.
create table public.academy_task_progress (
  user_id uuid not null references auth.users (id),
  lesson_id bigint not null references public.academy_lessons (id),
  -- The first time the subscriber saw the task: activity counts from here.
  started_at timestamptz not null default pg_catalog.now(),
  checked_at timestamptz not null default pg_catalog.now(),
  completed_at timestamptz,
  -- The task as it was when done.
  template text,
  value numeric(9, 2),
  primary key (user_id, lesson_id),
  check ((completed_at is null) = (template is null)),
  check (completed_at is null or private.lesson_task_value_ok(template, value))
);
alter table public.academy_task_progress enable row level security;
create index academy_task_progress_pending on public.academy_task_progress (checked_at)
  where completed_at is null;
create index academy_task_progress_lesson on public.academy_task_progress (lesson_id);

-- The start never moves, a done task stays as it was done, and nothing is deleted.
create function private.guard_academy_task_progress()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Task progress is never deleted' using errcode = 'restrict_violation';
  end if;
  if old.completed_at is not null then
    raise exception 'A done task stays as it was done' using errcode = 'restrict_violation';
  end if;
  if new.started_at <> old.started_at or new.user_id <> old.user_id or new.lesson_id <> old.lesson_id then
    raise exception 'A task keeps its start' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.academy_task_progress
  for each row execute function private.guard_academy_task_progress();
create trigger guard_truncate before truncate on public.academy_task_progress
  for each statement execute function private.guard_academy_task_progress();

-- A lesson someone has started a task in is kept; otherwise its task goes with it.
create function private.academy_lesson_task_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.academy_task_progress where lesson_id = old.id) then
    raise exception 'Only an item with nothing under it and no progress can be deleted'
      using errcode = 'PT409';
  end if;
  delete from public.academy_lesson_tasks where lesson_id = old.id;
  return old;
end;
$$;
create trigger lesson_task_cleanup before delete on public.academy_lessons
  for each row execute function private.academy_lesson_task_cleanup();

-- The checks ---------------------------------------------------------------------------------

-- The whole own demo balance (free and in use) right after a moment.
create function private.demo_balance_at(p_user uuid, p_at timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.sum(t.available_change + t.in_trades_change), 0)
  from public.demo_transactions t
  where t.user_id = p_user and t.competition_entry_id is null and t.created_at <= p_at
$$;

-- What a position would lose if its stop loss were hit, as a share of the balance when its
-- levels were set. Null without a stop loss or without a balance.
create function private.demo_position_risk(p_position bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with p as (select * from public.demo_positions where id = p_position),
  sized as (
    select p.size + coalesce((select pg_catalog.sum(c.size) from public.demo_position_closes c
      where c.position_id = p.id), 0) as size,
      private.demo_balance_at(p.user_id, p.levels_at) as balance
    from p
  )
  select case when p.stop_loss is null or s.balance <= 0 then null else
    least(s.size * greatest(case p.side when 'buy' then p.entry_price - p.stop_loss
      else p.stop_loss - p.entry_price end, 0), p.initial_margin) / s.balance * 100 end
  from p, sized s
$$;

-- How far a user is in a template, from the own demo account, inside [p_from, p_to]. A
-- position counts towards the closing templates only after p_min_hold open.
create function private.demo_task_progress(
  p_user uuid, p_template text, p_value numeric, p_from timestamptz, p_to timestamptz, p_min_hold interval
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select p.* from public.demo_positions p
    where p.user_id = p_user and p.competition_entry_id is null
  ),
  closed as (
    select m.* from mine m
    where m.status = 'closed' and m.closed_at between p_from and p_to
      and m.close_reason in ('manual', 'stop_loss', 'take_profit', 'stop_out')
      and m.closed_at - m.opened_at >= p_min_hold
  ),
  opened as (
    select m.* from mine m where m.opened_at between p_from and p_to
  )
  select case p_template
    when 'risk_max' then (select case when exists (select 1 from opened o
      where private.demo_position_risk(o.id) <= p_value) then 1 else 0 end)
    when 'sl_and_tp' then (select case when exists (select 1 from opened o
      where o.stop_loss is not null and o.take_profit is not null) then 1 else 0 end)
    when 'reward_risk_min' then (select case when exists (select 1 from opened o
      where o.stop_loss is not null and o.take_profit is not null
        and case o.side
          when 'buy' then o.stop_loss < o.entry_price and o.take_profit > o.entry_price
            and o.take_profit - o.entry_price >= p_value * (o.entry_price - o.stop_loss)
          else o.stop_loss > o.entry_price and o.take_profit < o.entry_price
            and o.entry_price - o.take_profit >= p_value * (o.stop_loss - o.entry_price)
        end) then 1 else 0 end)
    when 'leverage_max' then (select case when exists (select 1 from opened o where o.leverage <= p_value) then 1 else 0 end)
    when 'pending_order' then (select case when exists (select 1 from public.demo_orders d
      where d.user_id = p_user and d.competition_entry_id is null and d.placed_at between p_from and p_to) then 1 else 0 end)
    when 'partial_close' then (select case when exists (select 1 from public.demo_position_closes c
      join mine m on m.id = c.position_id
      where c.reason = 'manual' and c.created_at between p_from and p_to
        and (m.status = 'open' or exists (select 1 from public.demo_position_closes later
          where later.position_id = c.position_id and later.id > c.id))) then 1 else 0 end)
    when 'positions_closed' then (select pg_catalog.count(*) from closed)
    when 'positions_closed_sl' then (select pg_catalog.count(*) from closed where stop_loss is not null)
    when 'return_min' then (
      select case when b.amount > 0 then pg_catalog.round(coalesce(pg_catalog.sum(c.pnl), 0) / b.amount * 100, 2)
        else 0 end
      from (select (private.setting_value('demo.starting_balance') #>> '{}')::numeric as amount) b
      left join public.demo_position_closes c
        on c.created_at between p_from and p_to
        and c.reason in ('manual', 'stop_loss', 'take_profit', 'stop_out')
        and exists (select 1 from mine m where m.id = c.position_id and c.created_at - m.opened_at >= p_min_hold)
      group by b.amount)
    when 'demo_trades_joined' then (select pg_catalog.count(*) from public.demo_participations d
      where d.user_id = p_user and d.status <> 'refunded' and d.joined_at between p_from and p_to)
    when 'demo_auto_on' then (select pg_catalog.count(*) from public.demo_auto_participation a
      where a.user_id = p_user and a.enabled and a.enabled_at between p_from and p_to)
    when 'competition_joined' then (select case when exists (select 1 from public.competition_entries e
      where e.user_id = p_user and e.excluded_at is null and e.joined_at between p_from and p_to) then 1 else 0 end)
    else 0
  end::numeric
$$;

-- Checks one subscriber's task in one lesson against the lesson's task now, and records it
-- when done. Returns how far it is.
create function private.check_lesson_task(p_user uuid, p_lesson bigint)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.academy_task_progress;
  k public.academy_lesson_tasks;
  l public.academy_lessons;
  progress numeric;
begin
  select * into g from public.academy_task_progress where user_id = p_user and lesson_id = p_lesson for update;
  if not found then
    return null;
  end if;
  if g.completed_at is not null then
    return private.lesson_task_goal(g.template, g.value);
  end if;
  select * into k from public.academy_lesson_tasks where lesson_id = p_lesson;
  if not found then
    return 0;
  end if;
  progress := private.demo_task_progress(p_user, k.template, k.value, g.started_at, pg_catalog.now(),
    interval '0');
  if progress >= private.lesson_task_goal(k.template, k.value) then
    update public.academy_task_progress
    set completed_at = pg_catalog.now(), checked_at = pg_catalog.now(), template = k.template, value = k.value
    where user_id = p_user and lesson_id = p_lesson;
    select * into l from public.academy_lessons where id = p_lesson;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (p_user, 'academy.task_done', pg_catalog.jsonb_build_object('lesson_id', p_lesson,
      'title_ar', l.title_ar, 'title_en', l.title_en),
      'academy.task_done:' || p_lesson::text || ':' || p_user::text)
    on conflict (dedupe_key) do nothing;
  else
    update public.academy_task_progress set checked_at = pg_catalog.now()
    where user_id = p_user and lesson_id = p_lesson;
  end if;
  return progress;
end;
$$;

-- Every minute: the tasks waiting longest are checked first.
create function private.run_lesson_tasks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select g.user_id, g.lesson_id from public.academy_task_progress g
    join public.academy_lesson_tasks k on k.lesson_id = g.lesson_id
    where g.completed_at is null
    order by g.checked_at
    limit 1000
  loop
    perform private.check_lesson_task(r.user_id, r.lesson_id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The subscriber ---------------------------------------------------------------------------

-- A lesson's task for the signed-in subscriber: seeing it starts it, and it is checked now.
-- Null when the lesson has no task and none was done in it.
create function public.get_lesson_task(p_lesson_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  p public.academy_paths;
  k public.academy_lesson_tasks;
  g public.academy_task_progress;
  progress numeric;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  p := (select x.path_row from private.academy_lesson_place(p_lesson_id) x);
  if p.id is null then
    raise exception 'No such lesson' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_open(me, p) then
    raise exception 'This path is not open to you yet' using errcode = 'insufficient_privilege',
      hint = 'locked';
  end if;
  select * into k from public.academy_lesson_tasks where lesson_id = p_lesson_id;
  if found then
    insert into public.academy_task_progress (user_id, lesson_id) values (me, p_lesson_id)
    on conflict (user_id, lesson_id) do nothing;
  end if;
  progress := private.check_lesson_task(me, p_lesson_id);
  select * into g from public.academy_task_progress where user_id = me and lesson_id = p_lesson_id;
  if g.completed_at is not null then
    return pg_catalog.jsonb_build_object('template', g.template, 'value', pg_catalog.trim_scale(g.value)::text,
      'progress', private.lesson_task_goal(g.template, g.value)::text,
      'goal', private.lesson_task_goal(g.template, g.value)::text,
      'started_at', g.started_at, 'completed_at', g.completed_at);
  end if;
  if k.lesson_id is null then
    return null;
  end if;
  return pg_catalog.jsonb_build_object('template', k.template, 'value', pg_catalog.trim_scale(k.value)::text,
    'progress', pg_catalog.trim_scale(least(progress, private.lesson_task_goal(k.template, k.value)))::text,
    'goal', private.lesson_task_goal(k.template, k.value)::text,
    'started_at', g.started_at, 'completed_at', null);
end;
$$;

-- The admin ----------------------------------------------------------------------------------

-- Sets, changes or (with no template) removes a lesson's task. The number comes as text so
-- the browser never rounds it.
create function public.admin_set_lesson_task(
  p_lesson_id bigint, p_template text, p_value text, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  before jsonb;
  amount numeric;
begin
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, 'lesson', p_lesson_id, 'task') then
    return;
  end if;
  perform 1 from public.academy_lessons where id = p_lesson_id for update;
  if not found then
    raise exception 'No such lesson' using errcode = 'no_data_found';
  end if;
  select pg_catalog.to_jsonb(k) into before from public.academy_lesson_tasks k where k.lesson_id = p_lesson_id;

  if nullif(pg_catalog.btrim(coalesce(p_template, '')), '') is null then
    delete from public.academy_lesson_tasks where lesson_id = p_lesson_id;
  else
    begin
      amount := nullif(pg_catalog.btrim(coalesce(p_value, '')), '')::numeric;
    exception when others then
      raise exception 'The number is not valid' using errcode = 'invalid_parameter_value', hint = 'value';
    end;
    if p_template not in ('risk_max', 'sl_and_tp', 'reward_risk_min', 'leverage_max', 'pending_order',
        'partial_close', 'positions_closed', 'positions_closed_sl', 'return_min', 'demo_trades_joined',
        'demo_auto_on', 'competition_joined') then
      raise exception 'Unknown task' using errcode = 'invalid_parameter_value';
    end if;
    if not private.lesson_task_value_ok(p_template, amount) then
      raise exception 'The number does not fit this task' using errcode = 'invalid_parameter_value',
        hint = 'value';
    end if;
    insert into public.academy_lesson_tasks (lesson_id, template, value, updated_by)
    values (p_lesson_id, p_template, amount, me)
    on conflict (lesson_id) do update set template = excluded.template, value = excluded.value,
      updated_by = excluded.updated_by, updated_at = pg_catalog.now();
  end if;

  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, 'lesson', p_lesson_id, 'task', me);
  perform private.audit('academy.lesson.task', 'academy_lesson', p_lesson_id::text, before,
    (select pg_catalog.to_jsonb(k) from public.academy_lesson_tasks k where k.lesson_id = p_lesson_id), null);
end;
$$;

-- A lesson's task as the admin sees it, with how many started and finished it.
create function public.admin_lesson_task(p_lesson_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  k public.academy_lesson_tasks;
begin
  perform private.require_permission('academy.manage');
  select * into k from public.academy_lesson_tasks where lesson_id = p_lesson_id;
  return pg_catalog.jsonb_build_object(
    'template', k.template, 'value', pg_catalog.trim_scale(k.value)::text,
    'started', (select pg_catalog.count(*) from public.academy_task_progress g where g.lesson_id = p_lesson_id),
    'completed', (select pg_catalog.count(*) from public.academy_task_progress g
      where g.lesson_id = p_lesson_id and g.completed_at is not null));
end;
$$;

-- Privileges ---------------------------------------------------------------------------------

revoke all on function private.lesson_task_value_ok(text, numeric) from public, anon, authenticated, service_role;
revoke all on function private.lesson_task_goal(text, numeric) from public, anon, authenticated, service_role;
revoke all on function private.guard_academy_task_progress() from public, anon, authenticated, service_role;
revoke all on function private.academy_lesson_task_cleanup() from public, anon, authenticated, service_role;
revoke all on function private.demo_balance_at(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.demo_position_risk(bigint) from public, anon, authenticated, service_role;
revoke all on function private.demo_task_progress(uuid, text, numeric, timestamptz, timestamptz, interval)
  from public, anon, authenticated, service_role;
revoke all on function private.check_lesson_task(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.run_lesson_tasks() from public, anon, authenticated, service_role;
revoke all on function public.get_lesson_task(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_lesson_task(bigint, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_lesson_task(bigint) from public, anon, authenticated, service_role;
grant execute on function public.get_lesson_task(bigint) to authenticated;
grant execute on function public.admin_set_lesson_task(bigint, text, text, uuid) to authenticated;
grant execute on function public.admin_lesson_task(bigint) to authenticated;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lesson-tasks', '* * * * *', 'select private.run_lesson_tasks()');
  end if;
end;
$$;
