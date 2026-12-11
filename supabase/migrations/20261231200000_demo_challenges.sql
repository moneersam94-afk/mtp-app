-- Redesign step 9d-2: challenge tasks done in the demo. Decisions approved by the owner
-- (2026-12-11, "Approve all"):
--  1. Five new templates for challenges: close N demo positions, close N demo positions that
--     had a stop loss, reach a demo return of X% (a whole percent), join N of the manager's
--     trades in the demo, and join a competition. Prizes stay those of step 7b: real USDT
--     from the marketing budget, paid when the last task is done.
--  2. Because a real prize hangs on them, a closed position counts only if it stayed open at
--     least the number of minutes the admin sets (demo.challenge_min_hold_minutes). Until the
--     admin sets it, no challenge can take a demo task and demo tasks make no progress.
--  3. Only the personal demo account counts, as for lesson tasks: positions of a competition
--     account, and closes made by a reset or by a competition's end, never count.
--  4. The return is the closed results inside the challenge's window over
--     demo.starting_balance, rounded down to a whole percent: 4.99% does not reach 5%.
-- No money moves here: the checks only read demo tables. Paying is step 7b's, unchanged.

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('demo.challenge_min_hold_minutes', 'demo', 'integer', 'count', 1, null, false, false,
    'How many minutes a demo position must stay open before closing it counts in a challenge task.');

insert into public.feature_requirements (feature, setting_key) values
  ('demo_challenges', 'demo.challenge_min_hold_minutes'),
  ('demo_challenges', 'demo.starting_balance');

-- Templates --------------------------------------------------------------------------------

alter table public.challenge_tasks drop constraint challenge_tasks_template_check;
alter table public.challenge_tasks add constraint challenge_tasks_template_check check (template in
  ('kyc_approved', 'two_factor_on', 'auto_participation_on', 'invite_active', 'lessons_completed',
   'quizzes_passed', 'courses_completed', 'learning_streak', 'demo_positions_closed',
   'demo_positions_closed_sl', 'demo_return_min', 'demo_trades_joined', 'competition_joined'));
alter table public.challenge_tasks drop constraint challenge_tasks_check;
alter table public.challenge_tasks add constraint challenge_tasks_check
  check (template in ('invite_active', 'lessons_completed', 'quizzes_passed', 'courses_completed',
    'learning_streak', 'demo_positions_closed', 'demo_positions_closed_sl', 'demo_return_min',
    'demo_trades_joined') or target = 1);

create function private.is_demo_challenge_template(p_template text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_template in ('demo_positions_closed', 'demo_positions_closed_sl', 'demo_return_min',
    'demo_trades_joined', 'competition_joined')
$$;

-- A demo task needs the holding time set first. Every way a task is written (a saved draft,
-- a repeated challenge) passes here.
create function private.guard_demo_challenge_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_demo_challenge_template(new.template) then
    perform private.require_feature('demo_challenges');
  end if;
  return new;
end;
$$;
create trigger demo_task_guard before insert or update on public.challenge_tasks
  for each row execute function private.guard_demo_challenge_task();

-- How far a user is in one demo task: activity inside [p_from, p_to] only.
create function private.demo_challenge_progress(
  p_user uuid, p_template text, p_from timestamptz, p_to timestamptz
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  hold numeric;
begin
  if exists (select 1 from private.missing_settings('demo_challenges')) then
    return 0;
  end if;
  hold := private.setting_numeric('demo.challenge_min_hold_minutes');
  -- A loss is no progress: the card never shows less than nothing.
  return greatest(0, pg_catalog.floor(private.demo_task_progress(p_user,
    case p_template
      when 'demo_positions_closed' then 'positions_closed'
      when 'demo_positions_closed_sl' then 'positions_closed_sl'
      when 'demo_return_min' then 'return_min'
      else p_template
    end,
    null, p_from, p_to, pg_catalog.make_interval(mins => hold::integer))))::integer;
end;
$$;

create or replace function private.challenge_task_progress(
  p_user uuid, p_template text, p_from timestamptz, p_to timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.is_demo_challenge_template(p_template) then
      private.demo_challenge_progress(p_user, p_template, p_from, p_to)
    else case p_template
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
          where p.user_id = r.id and p.status <> 'refunded' and p.joined_at between p_from and p_to))
    when 'lessons_completed' then (
      select pg_catalog.count(*)::integer from public.academy_progress g
      where g.user_id = p_user and g.completed_at between p_from and p_to)
    when 'quizzes_passed' then (
      select pg_catalog.count(*)::integer from (
        select pg_catalog.min(a.submitted_at) as passed_at from public.academy_quiz_attempts a
        where a.user_id = p_user and a.passed group by a.quiz_id) x
      where x.passed_at between p_from and p_to)
    when 'courses_completed' then (
      select pg_catalog.count(*)::integer from public.academy_courses c
      where private.academy_course_finished_at(p_user, c.id) between p_from and p_to)
    when 'learning_streak' then private.academy_learning_streak(p_user, p_from, p_to)
    else 0
    end
  end
$$;

-- What a challenge card says about demo tasks: the holding time; null until it is set.
create function public.get_demo_challenge_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return pg_catalog.jsonb_build_object('hold_minutes',
    case when exists (select 1 from private.missing_settings('demo_challenges')) then null
      else private.setting_numeric('demo.challenge_min_hold_minutes')::integer end);
end;
$$;

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.is_demo_challenge_template(text) from public, anon, authenticated, service_role;
revoke all on function private.guard_demo_challenge_task() from public, anon, authenticated, service_role;
revoke all on function private.demo_challenge_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.challenge_task_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.get_demo_challenge_rules() from public, anon, authenticated, service_role;
grant execute on function public.get_demo_challenge_rules() to authenticated;
