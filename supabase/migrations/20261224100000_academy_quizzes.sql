-- Redesign step 8b-1: academy quizzes and their question bank. Certificates come with 8b-2.
-- Decisions approved by the owner (2026-12-10, "Approve all"):
--  1. A short quiz after a unit and a final quiz for a course, each drawn at random from its
--     own question bank. The admin sets how many questions an attempt draws (the editor
--     suggests 5 for a unit and 10 for a course), and a quiz is published only while its
--     bank holds at least twice that many questions.
--  2. Single-choice questions (2 to 6 answers) and true-or-false questions. No timer.
--  3. A quiz passes at academy.quiz_pass_percent (70%) and, once failed, can be tried again
--     after academy.quiz_retry_after (24 hours). Both are settings.
--  4. Leaving before submitting is not a fail: the same questions come back.
--  5. After submitting, the subscriber sees the score and which answers were wrong. The
--     right answers and their explanations show only once the quiz is passed.
--  6. A path is finished when every lesson is finished and every unit quiz and course final
--     is passed. That opens the path after it (and, with 8b-2, earns its certificate).
--     Quizzes never lock lessons.
--  7. New challenge tasks: pass N quizzes, finish N courses, learn N days in a row (UTC days
--     with a finished lesson or a passed quiz).
-- Content is not money: as in 8a, admin changes carry a request id and are audited, with no
-- fresh two-factor code. Grading happens here only: the right answers never reach the
-- browser before an attempt is submitted.

-- A fix to 8a ------------------------------------------------------------------------------

-- 8a checked links with a regular expression that repeats up to 500 times; Postgres allows
-- 255 at most, so every https link was refused. Same rule (https, no spaces or quotes, at
-- most 500 characters after the scheme), written so Postgres accepts it.
alter table public.academy_lessons drop constraint academy_lessons_video_url_check;
alter table public.academy_lessons add constraint academy_lessons_video_url_check
  check (video_url ~ '^https://[^\s<>"'']{4,}$' and pg_catalog.char_length(video_url) <= 508);

create or replace function private.academy_links(p_links jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  link jsonb;
  clean jsonb := '[]';
begin
  if p_links is null or p_links = 'null'::jsonb then
    return clean;
  end if;
  if pg_catalog.jsonb_typeof(p_links) <> 'array' or pg_catalog.jsonb_array_length(p_links) > 10 then
    raise exception 'A lesson has at most ten links' using errcode = 'invalid_parameter_value';
  end if;
  for link in select * from pg_catalog.jsonb_array_elements(p_links) loop
    if pg_catalog.char_length(pg_catalog.btrim(coalesce(link ->> 'title_ar', ''))) not between 2 and 120
      or pg_catalog.char_length(pg_catalog.btrim(coalesce(link ->> 'title_en', ''))) not between 2 and 120
      or coalesce(link ->> 'url', '') !~ '^https://[^\s<>"'']{4,}$'
      or pg_catalog.char_length(link ->> 'url') > 508 then
      raise exception 'Each link needs a title in both languages and an https address'
        using errcode = 'invalid_parameter_value';
    end if;
    clean := clean || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'title_ar', pg_catalog.btrim(link ->> 'title_ar'), 'title_en', pg_catalog.btrim(link ->> 'title_en'),
      'url', link ->> 'url'));
  end loop;
  return clean;
end;
$$;
revoke all on function private.academy_links(jsonb) from public, anon, authenticated, service_role;

-- Settings ---------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('academy.quiz_pass_percent', 'academy', 'integer', 'percent', 1, 100, false, false,
    'The share of right answers that passes an academy quiz.'),
  ('academy.quiz_retry_after', 'academy', 'duration', null, null, null, false, false,
    'How long a subscriber waits after failing an academy quiz before trying it again.');

insert into public.feature_requirements (feature, setting_key) values
  ('academy_quizzes', 'academy.quiz_pass_percent'),
  ('academy_quizzes', 'academy.quiz_retry_after');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('academy.quiz_pass_percent', '"70"', pg_catalog.now(),
    'Product spec, approved by the owner with the step 8b plan (2026-12-10)', '3a0e5f0c-0000-4000-8000-000000000081'),
  ('academy.quiz_retry_after', '"PT24H"', pg_catalog.now(),
    'Product spec, approved by the owner with the step 8b plan (2026-12-10)', '3a0e5f0c-0000-4000-8000-000000000082');

-- Tables -----------------------------------------------------------------------------------

-- A unit's quiz (unit_id) or a course's final quiz (course_id), one of each at most.
create table public.academy_quizzes (
  id bigint generated always as identity primary key,
  unit_id bigint unique references public.academy_units (id),
  course_id bigint unique references public.academy_courses (id),
  -- How many questions one attempt draws from the bank.
  question_count integer not null check (question_count between 1 and 50),
  published_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check ((unit_id is null) <> (course_id is null))
);
alter table public.academy_quizzes enable row level security;

create table public.academy_questions (
  id bigint generated always as identity primary key,
  quiz_id bigint not null references public.academy_quizzes (id),
  kind text not null check (kind in ('single', 'true_false')),
  text_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(text_ar)) between 3 and 1000),
  text_en text not null check (pg_catalog.char_length(pg_catalog.btrim(text_en)) between 3 and 1000),
  -- The answers, [{text_ar, text_en}]. A true-or-false question has none: 0 is true, 1 false.
  options jsonb not null default '[]' check (pg_catalog.jsonb_typeof(options) = 'array'),
  -- The right answer's place in the list.
  correct integer not null check (correct >= 0),
  explanation_ar text not null default '' check (pg_catalog.char_length(explanation_ar) <= 2000),
  explanation_en text not null default '' check (pg_catalog.char_length(explanation_en) <= 2000),
  -- A retired question stays for the attempts that drew it but is not drawn again.
  retired_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (
    (kind = 'true_false' and pg_catalog.jsonb_array_length(options) = 0 and correct in (0, 1))
    or (kind = 'single' and pg_catalog.jsonb_array_length(options) between 2 and 6
      and correct < pg_catalog.jsonb_array_length(options))
  )
);
alter table public.academy_questions enable row level security;
create index academy_questions_bank on public.academy_questions (quiz_id) where retired_at is null;

create table public.academy_quiz_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  quiz_id bigint not null references public.academy_quizzes (id),
  -- The questions as drawn, answers included: a later edit does not change an attempt.
  questions jsonb not null check (pg_catalog.jsonb_typeof(questions) = 'array'),
  question_ids bigint[] not null,
  -- The pass mark when the attempt started.
  pass_percent integer not null check (pass_percent between 1 and 100),
  started_at timestamptz not null default pg_catalog.now(),
  -- Filled together, once, when the attempt is submitted.
  answers jsonb,
  correct_count integer check (correct_count >= 0),
  passed boolean,
  submitted_at timestamptz,
  check (
    (submitted_at is null) = (answers is null)
    and (submitted_at is null) = (correct_count is null)
    and (submitted_at is null) = (passed is null)
  )
);
alter table public.academy_quiz_attempts enable row level security;
-- One open attempt per subscriber and quiz.
create unique index academy_quiz_attempts_open on public.academy_quiz_attempts (user_id, quiz_id)
  where submitted_at is null;
create index academy_quiz_attempts_user on public.academy_quiz_attempts (user_id, quiz_id, submitted_at);
create index academy_quiz_attempts_quiz on public.academy_quiz_attempts (quiz_id) where submitted_at is not null;

-- A submitted attempt is a record: it never changes and no attempt is ever deleted.
create function private.academy_attempt_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.submitted_at is not null then
    raise exception 'A quiz attempt is a record and cannot be changed' using errcode = 'PT409';
  end if;
  if new.user_id <> old.user_id or new.quiz_id <> old.quiz_id or new.questions <> old.questions
    or new.question_ids <> old.question_ids or new.pass_percent <> old.pass_percent
    or new.started_at <> old.started_at then
    raise exception 'Only the result of an attempt can be filled in' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.academy_quiz_attempts
  for each row execute function private.academy_attempt_guard();

-- The admin's requests now cover quizzes and questions too.
alter table public.academy_actions drop constraint academy_actions_kind_check;
alter table public.academy_actions add constraint academy_actions_kind_check
  check (kind in ('path', 'course', 'unit', 'lesson', 'quiz', 'question'));
alter table public.academy_actions drop constraint academy_actions_action_check;
alter table public.academy_actions add constraint academy_actions_action_check
  check (action in ('save', 'publish', 'unpublish', 'move_up', 'move_down', 'delete', 'retire', 'restore'));

-- Finishing ----------------------------------------------------------------------------------

-- The published quizzes that count in a course: its final, and the quizzes of its units that
-- have a published lesson.
create function private.academy_course_quizzes(p_course bigint)
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select q.id
  from public.academy_quizzes q
  where private.academy_published(q.published_at)
    and (q.course_id = p_course
      or exists (select 1 from public.academy_units u
        join public.academy_lessons l on l.unit_id = u.id and private.academy_published(l.published_at)
        where u.id = q.unit_id and u.course_id = p_course))
$$;

-- When a subscriber first passed a quiz, or null.
create function private.academy_quiz_passed_at(p_user uuid, p_quiz bigint)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.min(a.submitted_at) from public.academy_quiz_attempts a
  where a.user_id = p_user and a.quiz_id = p_quiz and a.passed
$$;

-- When a subscriber finished a course: every published lesson finished and every quiz that
-- counts passed. Null while something is left, or when the course has no lesson.
create function private.academy_course_finished_at(p_user uuid, p_course bigint)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  lessons_total integer;
  lessons_done integer;
  last_lesson timestamptz;
  quizzes_total integer;
  quizzes_passed integer;
  last_quiz timestamptz;
begin
  select pg_catalog.count(l.id), pg_catalog.count(g.completed_at), pg_catalog.max(g.completed_at)
  into lessons_total, lessons_done, last_lesson
  from public.academy_units u
  join public.academy_lessons l on l.unit_id = u.id and private.academy_published(l.published_at)
  left join public.academy_progress g on g.lesson_id = l.id and g.user_id = p_user
    and g.completed_at is not null
  where u.course_id = p_course;
  if lessons_total = 0 or lessons_done < lessons_total then
    return null;
  end if;
  select pg_catalog.count(*), pg_catalog.count(x.passed_at), pg_catalog.max(x.passed_at)
  into quizzes_total, quizzes_passed, last_quiz
  from (select private.academy_quiz_passed_at(p_user, q.id) as passed_at
    from private.academy_course_quizzes(p_course) q(id)) x;
  if quizzes_passed < quizzes_total then
    return null;
  end if;
  return greatest(last_lesson, last_quiz);
end;
$$;

-- A path is finished when each of its published courses with a lesson is finished (and it
-- has one). Replaces 8a's "every lesson finished".
create or replace function private.academy_path_finished(p_user uuid, p_path bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with courses as (
    select c.id from public.academy_courses c
    where c.path_id = p_path and private.academy_published(c.published_at)
      and exists (select 1 from public.academy_units u
        join public.academy_lessons l on l.unit_id = u.id and private.academy_published(l.published_at)
        where u.course_id = c.id)
  )
  select exists (select 1 from courses)
    and not exists (select 1 from courses where private.academy_course_finished_at(p_user, courses.id) is null)
$$;

-- A published quiz with its course and path, when everything above it is published.
create function private.academy_quiz_place(p_quiz bigint)
returns table (quiz_row public.academy_quizzes, unit_row public.academy_units,
  course_row public.academy_courses, path_row public.academy_paths)
language sql
stable
security definer
set search_path = ''
as $$
  select q, u, c, p
  from public.academy_quizzes q
  left join public.academy_units u on u.id = q.unit_id
  join public.academy_courses c on c.id = coalesce(q.course_id, u.course_id)
  join public.academy_paths p on p.id = c.path_id
  where q.id = p_quiz and private.academy_published(q.published_at)
    and private.academy_published(c.published_at) and private.academy_published(p.published_at)
$$;

-- What a subscriber sees of a quiz on a course page: its id and whether it is passed.
create function private.academy_quiz_brief(p_user uuid, p_quiz bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_quiz is not null then pg_catalog.jsonb_build_object(
    'id', p_quiz, 'passed', private.academy_quiz_passed_at(p_user, p_quiz) is not null) end
$$;

-- Attempts -----------------------------------------------------------------------------------

-- The questions of an attempt, without their answers.
create function private.academy_attempt_questions(p_questions jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(
    (q - 'correct' - 'explanation_ar' - 'explanation_en') order by i), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(p_questions) with ordinality e(q, i)
$$;

-- A submitted attempt: its score and which answers were wrong. With p_reveal, the right
-- answers and their explanations too.
create function private.academy_attempt_review(p_attempt public.academy_quiz_attempts, p_reveal boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', p_attempt.id, 'submitted_at', p_attempt.submitted_at,
    'correct_count', p_attempt.correct_count,
    'total', pg_catalog.jsonb_array_length(p_attempt.questions),
    'passed', p_attempt.passed, 'pass_percent', p_attempt.pass_percent,
    'questions', coalesce((
      select pg_catalog.jsonb_agg(
        (e.q - 'correct' - 'explanation_ar' - 'explanation_en')
        || pg_catalog.jsonb_build_object(
          'chosen', (p_attempt.answers ->> (e.i - 1)::integer)::integer,
          'right', (p_attempt.answers ->> (e.i - 1)::integer)::integer = (e.q ->> 'correct')::integer)
        || case when p_reveal then pg_catalog.jsonb_build_object('correct', (e.q ->> 'correct')::integer,
          'explanation_ar', e.q ->> 'explanation_ar', 'explanation_en', e.q ->> 'explanation_en')
          else '{}'::jsonb end
        order by e.i)
      from pg_catalog.jsonb_array_elements(p_attempt.questions) with ordinality e(q, i)), '[]'::jsonb))
$$;

-- The questions a quiz can draw now.
create function private.academy_bank_size(p_quiz bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.count(*)::integer from public.academy_questions
  where quiz_id = p_quiz and retired_at is null
$$;

-- One quiz, when its path is open to the caller, and where the caller stands in it:
--  passed  - the passing attempt, with the right answers and explanations;
--  open    - an attempt started and not submitted, with its questions (no answers);
--  waiting - failed, with the last result and when it can be tried again;
--  ready   - can start (with the last failed result, if any);
--  unavailable - the bank holds fewer questions than an attempt draws.
create function public.get_academy_quiz(p_quiz_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  q public.academy_quizzes;
  u public.academy_units;
  c public.academy_courses;
  p public.academy_paths;
  passing public.academy_quiz_attempts;
  open_attempt public.academy_quiz_attempts;
  last_attempt public.academy_quiz_attempts;
  retry_at timestamptz;
  state text;
  body jsonb;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  q := (select x.quiz_row from private.academy_quiz_place(p_quiz_id) x);
  u := (select x.unit_row from private.academy_quiz_place(p_quiz_id) x);
  c := (select x.course_row from private.academy_quiz_place(p_quiz_id) x);
  p := (select x.path_row from private.academy_quiz_place(p_quiz_id) x);
  if q.id is null then
    raise exception 'No such quiz' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_open(me, p) then
    raise exception 'This path is not open to you yet' using errcode = 'insufficient_privilege',
      hint = 'locked';
  end if;

  select * into passing from public.academy_quiz_attempts
  where user_id = me and quiz_id = q.id and passed order by submitted_at limit 1;
  select * into open_attempt from public.academy_quiz_attempts
  where user_id = me and quiz_id = q.id and submitted_at is null;
  select * into last_attempt from public.academy_quiz_attempts
  where user_id = me and quiz_id = q.id and submitted_at is not null order by submitted_at desc limit 1;

  if passing.id is not null then
    state := 'passed';
  elsif open_attempt.id is not null then
    state := 'open';
  else
    retry_at := last_attempt.submitted_at + private.setting_duration('academy.quiz_retry_after');
    if retry_at > pg_catalog.now() then
      state := 'waiting';
    elsif private.academy_bank_size(q.id) < q.question_count then
      state := 'unavailable';
    else
      state := 'ready';
    end if;
  end if;

  body := pg_catalog.jsonb_build_object(
    'id', q.id, 'kind', case when q.unit_id is null then 'course' else 'unit' end,
    'title_ar', coalesce(u.title_ar, c.title_ar), 'title_en', coalesce(u.title_en, c.title_en),
    'course', pg_catalog.jsonb_build_object('id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en),
    'question_count', q.question_count,
    'pass_percent', private.setting_numeric('academy.quiz_pass_percent')::integer,
    'state', state, 'retry_at', case when state = 'waiting' then retry_at end);
  if state = 'passed' then
    body := body || pg_catalog.jsonb_build_object('result', private.academy_attempt_review(passing, true));
  elsif state = 'open' then
    body := body || pg_catalog.jsonb_build_object('attempt', pg_catalog.jsonb_build_object(
      'id', open_attempt.id, 'started_at', open_attempt.started_at,
      'pass_percent', open_attempt.pass_percent,
      'questions', private.academy_attempt_questions(open_attempt.questions)));
  elsif last_attempt.id is not null then
    body := body || pg_catalog.jsonb_build_object('result', private.academy_attempt_review(last_attempt, false));
  end if;
  return body;
end;
$$;

-- Starts an attempt, or returns the one already open. Draws the questions the caller did not
-- see in their last attempt first, then at random.
create function public.start_academy_quiz(p_quiz_id bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  q public.academy_quizzes;
  p public.academy_paths;
  open_id bigint;
  last_attempt public.academy_quiz_attempts;
  seen bigint[];
  drawn jsonb;
  drawn_ids bigint[];
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  q := (select x.quiz_row from private.academy_quiz_place(p_quiz_id) x);
  p := (select x.path_row from private.academy_quiz_place(p_quiz_id) x);
  if q.id is null then
    raise exception 'No such quiz' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_open(me, p) then
    raise exception 'This path is not open to you yet' using errcode = 'insufficient_privilege',
      hint = 'locked';
  end if;
  -- One start at a time for this subscriber and quiz.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text || ':quiz:' || q.id, 0));

  select id into open_id from public.academy_quiz_attempts
  where user_id = me and quiz_id = q.id and submitted_at is null;
  if open_id is not null then
    return open_id;
  end if;
  if private.academy_quiz_passed_at(me, q.id) is not null then
    raise exception 'This quiz is already passed' using errcode = 'PT409', hint = 'passed';
  end if;
  select * into last_attempt from public.academy_quiz_attempts
  where user_id = me and quiz_id = q.id order by submitted_at desc limit 1;
  if last_attempt.id is not null and last_attempt.submitted_at
      + private.setting_duration('academy.quiz_retry_after') > pg_catalog.now() then
    raise exception 'This quiz can be tried again later' using errcode = 'PT409', hint = 'waiting';
  end if;
  if private.academy_bank_size(q.id) < q.question_count then
    raise exception 'This quiz is not ready' using errcode = 'PT409', hint = 'unavailable';
  end if;
  seen := coalesce(last_attempt.question_ids, '{}');

  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', x.id, 'kind', x.kind, 'text_ar', x.text_ar, 'text_en', x.text_en, 'options', x.options,
      'correct', x.correct, 'explanation_ar', x.explanation_ar, 'explanation_en', x.explanation_en)
      order by x.draw),
    pg_catalog.array_agg(x.id order by x.draw)
  into drawn, drawn_ids
  from (
    select b.*, pg_catalog.row_number() over (order by b.id = any (seen), pg_catalog.random()) as draw
    from public.academy_questions b
    where b.quiz_id = q.id and b.retired_at is null
  ) x
  where x.draw <= q.question_count;

  insert into public.academy_quiz_attempts (user_id, quiz_id, questions, question_ids, pass_percent)
  values (me, q.id, drawn, drawn_ids, private.setting_numeric('academy.quiz_pass_percent')::integer)
  returning id into open_id;
  return open_id;
end;
$$;

-- Grades an attempt: p_answers holds the place of the chosen answer for each question, in
-- the order they were drawn. Submitting again returns the same result.
create function public.submit_academy_quiz(p_attempt_id bigint, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a public.academy_quiz_attempts;
  question jsonb;
  answer jsonb;
  options integer;
  i integer := 0;
  right_count integer := 0;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.academy_quiz_attempts where id = p_attempt_id and user_id = me for update;
  if a.id is null then
    raise exception 'No such attempt' using errcode = 'no_data_found';
  end if;
  if a.submitted_at is not null then
    return private.academy_attempt_review(a, a.passed);
  end if;
  if p_answers is null or pg_catalog.jsonb_typeof(p_answers) <> 'array'
    or pg_catalog.jsonb_array_length(p_answers) <> pg_catalog.jsonb_array_length(a.questions) then
    raise exception 'Answer every question' using errcode = 'invalid_parameter_value';
  end if;
  for question in select * from pg_catalog.jsonb_array_elements(a.questions) loop
    answer := p_answers -> i;
    options := case question ->> 'kind' when 'true_false' then 2
      else pg_catalog.jsonb_array_length(question -> 'options') end;
    if pg_catalog.jsonb_typeof(answer) <> 'number' or (answer #>> '{}') !~ '^[0-9]$'
      or (answer #>> '{}')::integer >= options then
      raise exception 'Answer every question' using errcode = 'invalid_parameter_value';
    end if;
    if (answer #>> '{}')::integer = (question ->> 'correct')::integer then
      right_count := right_count + 1;
    end if;
    i := i + 1;
  end loop;

  update public.academy_quiz_attempts set
    answers = p_answers, correct_count = right_count,
    passed = right_count * 100 >= a.pass_percent * pg_catalog.jsonb_array_length(a.questions),
    submitted_at = pg_catalog.now()
  where id = a.id
  returning * into a;
  return private.academy_attempt_review(a, a.passed);
end;
$$;

-- Reading, with quizzes ------------------------------------------------------------------------

-- 8a's academy, now with whether each course is finished.
create or replace function public.get_academy()
returns jsonb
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
  return pg_catalog.jsonb_build_object(
    'level', private.user_level(me),
    'paths', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'title_ar', p.title_ar, 'title_en', p.title_en,
        'description_ar', p.description_ar, 'description_en', p.description_en,
        'unlock_level', p.unlock_level,
        'after', (select pg_catalog.jsonb_build_object('id', b.id, 'title_ar', b.title_ar, 'title_en', b.title_en)
          from public.academy_paths b where b.id = p.unlock_after_path),
        'open', private.academy_path_open(me, p),
        'finished', private.academy_path_finished(me, p.id),
        'courses', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en,
            'description_ar', c.description_ar, 'description_en', c.description_en,
            'finished', private.academy_course_finished_at(me, c.id) is not null)
            || private.academy_lesson_count(me, c.id) order by c.position, c.id)
          from public.academy_courses c
          where c.path_id = p.id and private.academy_published(c.published_at)), '[]'::jsonb))
        order by p.position, p.id)
      from public.academy_paths p where private.academy_published(p.published_at)), '[]'::jsonb));
end;
$$;

-- 8a's course, now with each unit's quiz, the course's final and whether it is finished.
create or replace function public.get_academy_course(p_course_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  c public.academy_courses;
  p public.academy_paths;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into c from public.academy_courses where id = p_course_id;
  select * into p from public.academy_paths where id = c.path_id;
  if c.id is null or not private.academy_published(c.published_at)
    or not private.academy_published(p.published_at) then
    raise exception 'No such course' using errcode = 'no_data_found';
  end if;
  return pg_catalog.jsonb_build_object(
    'id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en,
    'description_ar', c.description_ar, 'description_en', c.description_en,
    'path', pg_catalog.jsonb_build_object('id', p.id, 'title_ar', p.title_ar, 'title_en', p.title_en,
      'unlock_level', p.unlock_level,
      'after', (select pg_catalog.jsonb_build_object('id', b.id, 'title_ar', b.title_ar, 'title_en', b.title_en)
        from public.academy_paths b where b.id = p.unlock_after_path)),
    'open', private.academy_path_open(me, p),
    'finished', private.academy_course_finished_at(me, c.id) is not null,
    'final', private.academy_quiz_brief(me, (select q.id from public.academy_quizzes q
      where q.course_id = c.id and private.academy_published(q.published_at))),
    'units', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', u.id, 'title_ar', u.title_ar, 'title_en', u.title_en,
        'quiz', private.academy_quiz_brief(me, (select q.id from public.academy_quizzes q
          where q.unit_id = u.id and private.academy_published(q.published_at))),
        'lessons', (
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', l.id, 'title_ar', l.title_ar, 'title_en', l.title_en,
            'minutes', l.duration_minutes,
            'done', exists (select 1 from public.academy_progress g
              where g.user_id = me and g.lesson_id = l.id and g.completed_at is not null))
            order by l.position, l.id)
          from public.academy_lessons l
          where l.unit_id = u.id and private.academy_published(l.published_at)))
        order by u.position, u.id)
      from public.academy_units u
      where u.course_id = c.id and exists (select 1 from public.academy_lessons l
        where l.unit_id = u.id and private.academy_published(l.published_at))), '[]'::jsonb))
    || private.academy_lesson_count(me, c.id);
end;
$$;

-- 8a's lesson, now with its unit's quiz when it is the unit's last lesson, and the course's
-- final when it is the course's last.
create or replace function public.get_academy_lesson(p_lesson_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  l public.academy_lessons;
  c public.academy_courses;
  p public.academy_paths;
  g public.academy_progress;
  ordered bigint[];
  idx integer;
  unit_last bigint;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  l := (select x.lesson_row from private.academy_lesson_place(p_lesson_id) x);
  c := (select x.course_row from private.academy_lesson_place(p_lesson_id) x);
  p := (select x.path_row from private.academy_lesson_place(p_lesson_id) x);
  if l.id is null then
    raise exception 'No such lesson' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_open(me, p) then
    raise exception 'This path is not open to you yet' using errcode = 'insufficient_privilege',
      hint = 'locked';
  end if;
  select * into g from public.academy_progress where user_id = me and lesson_id = l.id;

  select pg_catalog.array_agg(x.id order by u.position, u.id, x.position, x.id) into ordered
  from public.academy_units u
  join public.academy_lessons x on x.unit_id = u.id and private.academy_published(x.published_at)
  where u.course_id = c.id;
  idx := pg_catalog.array_position(ordered, l.id);
  select x.id into unit_last from public.academy_lessons x
  where x.unit_id = l.unit_id and private.academy_published(x.published_at)
  order by x.position desc, x.id desc limit 1;

  return pg_catalog.jsonb_build_object(
    'id', l.id, 'title_ar', l.title_ar, 'title_en', l.title_en,
    'summary_ar', l.summary_ar, 'summary_en', l.summary_en,
    'video_url', l.video_url, 'minutes', l.duration_minutes, 'links', l.links,
    'course', pg_catalog.jsonb_build_object('id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en),
    'path', pg_catalog.jsonb_build_object('id', p.id, 'title_ar', p.title_ar, 'title_en', p.title_en),
    'number', idx, 'count', pg_catalog.cardinality(ordered),
    'previous', ordered[idx - 1], 'next', ordered[idx + 1],
    'unit_quiz', case when unit_last = l.id then private.academy_quiz_brief(me, (select q.id
      from public.academy_quizzes q where q.unit_id = l.unit_id and private.academy_published(q.published_at))) end,
    'final', case when idx = pg_catalog.cardinality(ordered) then private.academy_quiz_brief(me, (select q.id
      from public.academy_quizzes q where q.course_id = c.id and private.academy_published(q.published_at))) end,
    'position_seconds', coalesce(g.position_seconds, 0), 'completed_at', g.completed_at);
end;
$$;

-- The admin ----------------------------------------------------------------------------------

create function private.academy_quiz_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(q) from public.academy_quizzes q where q.id = p_id
$$;

create function private.academy_question_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(q) from public.academy_questions q where q.id = p_id
$$;

-- Refuses when a published quiz would hold fewer than twice the questions it draws.
create function private.academy_check_bank(p_quiz bigint, p_count integer, p_bank integer)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_bank < 2 * p_count then
    raise exception 'A published quiz needs at least % questions in its bank', 2 * p_count
      using errcode = 'PT409', hint = 'bank';
  end if;
end;
$$;

-- Creates a quiz for a unit (p_unit_id) or a course (p_course_id), or changes how many
-- questions one attempt draws. Returns its id.
create function public.admin_save_academy_quiz(
  p_id bigint, p_unit_id bigint, p_course_id bigint, p_question_count integer, p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.academy_quizzes;
  saved_id bigint;
begin
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, 'quiz', p_id, 'save') then
    return (select item_id from public.academy_actions where request_id = p_request_id);
  end if;
  if p_question_count is null or p_question_count not between 1 and 50 then
    raise exception 'An attempt draws 1 to 50 questions' using errcode = 'invalid_parameter_value';
  end if;
  if p_id is null then
    if (p_unit_id is null) = (p_course_id is null) then
      raise exception 'A quiz belongs to a unit or to a course' using errcode = 'invalid_parameter_value';
    end if;
    if p_unit_id is not null and not exists (select 1 from public.academy_units where id = p_unit_id)
      or p_course_id is not null and not exists (select 1 from public.academy_courses where id = p_course_id) then
      raise exception 'No such unit or course' using errcode = 'no_data_found';
    end if;
    if exists (select 1 from public.academy_quizzes where unit_id = p_unit_id or course_id = p_course_id) then
      raise exception 'It already has a quiz' using errcode = 'PT409';
    end if;
    insert into public.academy_quizzes (unit_id, course_id, question_count)
    values (p_unit_id, p_course_id, p_question_count) returning id into saved_id;
  else
    select * into q from public.academy_quizzes where id = p_id for update;
    if q.id is null then
      raise exception 'No such quiz' using errcode = 'no_data_found';
    end if;
    if q.published_at is not null then
      perform private.academy_check_bank(q.id, p_question_count, private.academy_bank_size(q.id));
    end if;
    update public.academy_quizzes set question_count = p_question_count, updated_at = pg_catalog.now()
    where id = p_id returning id into saved_id;
  end if;

  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, 'quiz', saved_id, 'save', auth.uid());
  perform private.audit('academy.quiz.save', 'academy_quiz', saved_id::text,
    case when p_id is not null then pg_catalog.to_jsonb(q) end, private.academy_quiz_json(saved_id), null);
  return saved_id;
end;
$$;

-- Creates a question in a quiz's bank (p_id null) or changes one. Attempts keep the question
-- as it was drawn, so a change never alters a result. Returns its id.
create function public.admin_save_academy_question(
  p_id bigint, p_quiz_id bigint, p_item jsonb, p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  before jsonb;
  quiz bigint;
  kind text := p_item ->> 'kind';
  options jsonb := '[]';
  answer_option jsonb;
  correct integer;
  saved_id bigint;
begin
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, 'question', p_id, 'save') then
    return (select item_id from public.academy_actions where request_id = p_request_id);
  end if;
  if p_id is not null then
    before := private.academy_question_json(p_id);
    if before is null then
      raise exception 'No such question' using errcode = 'no_data_found';
    end if;
    quiz := (before ->> 'quiz_id')::bigint;
  else
    quiz := p_quiz_id;
    if not exists (select 1 from public.academy_quizzes where id = quiz) then
      raise exception 'No such quiz' using errcode = 'no_data_found';
    end if;
  end if;

  if kind is null or kind not in ('single', 'true_false') then
    raise exception 'Unknown kind of question' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(p_item ->> 'correct', '') !~ '^[0-9]$' then
    raise exception 'Mark the right answer' using errcode = 'invalid_parameter_value';
  end if;
  correct := (p_item ->> 'correct')::integer;
  if kind = 'single' then
    if pg_catalog.jsonb_typeof(p_item -> 'options') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p_item -> 'options') not between 2 and 6 then
      raise exception 'A question has 2 to 6 answers' using errcode = 'invalid_parameter_value';
    end if;
    for answer_option in select * from pg_catalog.jsonb_array_elements(p_item -> 'options') loop
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(answer_option ->> 'text_ar', ''))) not between 1 and 300
        or pg_catalog.char_length(pg_catalog.btrim(coalesce(answer_option ->> 'text_en', ''))) not between 1 and 300 then
        raise exception 'Each answer needs a text in both languages' using errcode = 'invalid_parameter_value';
      end if;
      options := options || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'text_ar', pg_catalog.btrim(answer_option ->> 'text_ar'), 'text_en', pg_catalog.btrim(answer_option ->> 'text_en')));
    end loop;
    if correct >= pg_catalog.jsonb_array_length(options) then
      raise exception 'Mark the right answer' using errcode = 'invalid_parameter_value';
    end if;
  elsif correct > 1 then
    raise exception 'Mark the right answer' using errcode = 'invalid_parameter_value';
  end if;

  begin
    if p_id is null then
      insert into public.academy_questions (quiz_id, kind, text_ar, text_en, options, correct,
        explanation_ar, explanation_en)
      values (quiz, kind, pg_catalog.btrim(p_item ->> 'text_ar'), pg_catalog.btrim(p_item ->> 'text_en'),
        options, correct, coalesce(pg_catalog.btrim(p_item ->> 'explanation_ar'), ''),
        coalesce(pg_catalog.btrim(p_item ->> 'explanation_en'), ''))
      returning id into saved_id;
    else
      update public.academy_questions set
        kind = admin_save_academy_question.kind,
        text_ar = pg_catalog.btrim(p_item ->> 'text_ar'), text_en = pg_catalog.btrim(p_item ->> 'text_en'),
        options = admin_save_academy_question.options, correct = admin_save_academy_question.correct,
        explanation_ar = coalesce(pg_catalog.btrim(p_item ->> 'explanation_ar'), ''),
        explanation_en = coalesce(pg_catalog.btrim(p_item ->> 'explanation_en'), ''),
        updated_at = pg_catalog.now()
      where id = p_id returning id into saved_id;
    end if;
  exception when check_violation or not_null_violation then
    raise exception 'The question is not complete: % ', sqlerrm using errcode = 'invalid_parameter_value';
  end;

  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, 'question', saved_id, 'save', auth.uid());
  perform private.audit('academy.question.save', 'academy_question', saved_id::text, before,
    private.academy_question_json(saved_id), null);
  return saved_id;
end;
$$;

-- A quiz: publish (now or at a set time), unpublish or delete (only before anyone tried it).
-- A question: retire, restore or delete (only if no attempt drew it). A published quiz always
-- keeps at least twice the questions it draws.
create function public.admin_academy_quiz_action(
  p_kind text, p_id bigint, p_action text, p_publish_at timestamptz, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before jsonb;
  q public.academy_quizzes;
  question public.academy_questions;
begin
  if p_kind is null or p_kind not in ('quiz', 'question') then
    raise exception 'Unknown kind' using errcode = 'invalid_parameter_value';
  end if;
  if p_action is null or (p_kind = 'quiz' and p_action not in ('publish', 'unpublish', 'delete'))
    or (p_kind = 'question' and p_action not in ('retire', 'restore', 'delete')) then
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, p_kind, p_id, p_action) then
    return;
  end if;

  if p_kind = 'quiz' then
    select * into q from public.academy_quizzes where id = p_id for update;
    if q.id is null then
      raise exception 'No such quiz' using errcode = 'no_data_found';
    end if;
    before := pg_catalog.to_jsonb(q);
    if p_action = 'publish' then
      if p_publish_at is not null and p_publish_at < pg_catalog.now() - interval '1 minute' then
        raise exception 'A publish time cannot be in the past' using errcode = 'invalid_parameter_value';
      end if;
      perform private.academy_check_bank(q.id, q.question_count, private.academy_bank_size(q.id));
      update public.academy_quizzes set published_at = coalesce(p_publish_at, pg_catalog.now()),
        updated_at = pg_catalog.now() where id = q.id;
    elsif p_action = 'unpublish' then
      update public.academy_quizzes set published_at = null, updated_at = pg_catalog.now() where id = q.id;
    else
      if exists (select 1 from public.academy_quiz_attempts where quiz_id = q.id) then
        raise exception 'A quiz someone tried cannot be deleted' using errcode = 'PT409';
      end if;
      delete from public.academy_questions where quiz_id = q.id;
      delete from public.academy_quizzes where id = q.id;
    end if;
    insert into public.academy_actions (request_id, kind, item_id, action, created_by)
    values (p_request_id, 'quiz', p_id, p_action, auth.uid());
    perform private.audit('academy.quiz.' || p_action, 'academy_quiz', p_id::text, before,
      private.academy_quiz_json(p_id), null);
    return;
  end if;

  select * into question from public.academy_questions where id = p_id;
  if question.id is null then
    raise exception 'No such question' using errcode = 'no_data_found';
  end if;
  select * into q from public.academy_quizzes where id = question.quiz_id for update;
  before := pg_catalog.to_jsonb(question);
  if p_action in ('retire', 'delete') and question.retired_at is null and q.published_at is not null then
    perform private.academy_check_bank(q.id, q.question_count, private.academy_bank_size(q.id) - 1);
  end if;
  if p_action = 'retire' then
    update public.academy_questions set retired_at = coalesce(retired_at, pg_catalog.now()),
      updated_at = pg_catalog.now() where id = p_id;
  elsif p_action = 'restore' then
    update public.academy_questions set retired_at = null, updated_at = pg_catalog.now() where id = p_id;
  else
    if exists (select 1 from public.academy_quiz_attempts where quiz_id = q.id and p_id = any (question_ids)) then
      raise exception 'A question an attempt drew can only be retired' using errcode = 'PT409';
    end if;
    delete from public.academy_questions where id = p_id;
  end if;
  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, 'question', p_id, p_action, auth.uid());
  perform private.audit('academy.question.' || p_action, 'academy_question', p_id::text, before,
    private.academy_question_json(p_id), null);
end;
$$;

-- One quiz as the admin edits it: where it belongs, its bank with the right answers, and how
-- subscribers did: attempts, passes, and how often each question was answered wrong.
create function public.admin_academy_quiz(p_quiz_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q public.academy_quizzes;
begin
  perform private.require_permission('academy.manage');
  select * into q from public.academy_quizzes where id = p_quiz_id;
  if q.id is null then
    raise exception 'No such quiz' using errcode = 'no_data_found';
  end if;
  return pg_catalog.to_jsonb(q) || pg_catalog.jsonb_build_object(
    'unit', (select pg_catalog.jsonb_build_object('id', u.id, 'title_ar', u.title_ar, 'title_en', u.title_en,
      'course_id', u.course_id) from public.academy_units u where u.id = q.unit_id),
    'course', (select pg_catalog.jsonb_build_object('id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en)
      from public.academy_courses c where c.id = coalesce(q.course_id,
        (select u.course_id from public.academy_units u where u.id = q.unit_id))),
    'bank', private.academy_bank_size(q.id),
    'attempts', (select pg_catalog.count(*) from public.academy_quiz_attempts a
      where a.quiz_id = q.id and a.submitted_at is not null),
    'passes', (select pg_catalog.count(*) from public.academy_quiz_attempts a
      where a.quiz_id = q.id and a.passed),
    'questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) || pg_catalog.jsonb_build_object(
        'drawn', coalesce(s.drawn, 0), 'wrong', coalesce(s.wrong, 0)) order by x.retired_at nulls first, x.id)
      from public.academy_questions x
      left join (
        select (e.item ->> 'id')::bigint as id, pg_catalog.count(*) as drawn,
          pg_catalog.count(*) filter (where (a.answers ->> (e.i - 1)::integer)::integer
            <> (e.item ->> 'correct')::integer) as wrong
        from public.academy_quiz_attempts a,
          pg_catalog.jsonb_array_elements(a.questions) with ordinality e(item, i)
        where a.quiz_id = q.id and a.submitted_at is not null
        group by 1
      ) s on s.id = x.id
      where x.quiz_id = q.id), '[]'::jsonb));
end;
$$;

-- 8a's tree for the admin, now with each unit's quiz and each course's final.
create function private.academy_admin_quiz(p_quiz public.academy_quizzes)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_quiz.id is not null then pg_catalog.jsonb_build_object(
    'id', p_quiz.id, 'question_count', p_quiz.question_count, 'published_at', p_quiz.published_at,
    'bank', private.academy_bank_size(p_quiz.id)) end
$$;

create or replace function public.admin_academy_tree()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('academy.manage');
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) || pg_catalog.jsonb_build_object(
      'courses', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
          'final', (select private.academy_admin_quiz(q) from public.academy_quizzes q where q.course_id = c.id),
          'units', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(u) || pg_catalog.jsonb_build_object(
              'quiz', (select private.academy_admin_quiz(q) from public.academy_quizzes q where q.unit_id = u.id),
              'lessons', coalesce((
                select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l) || pg_catalog.jsonb_build_object(
                  'finished', (select pg_catalog.count(*) from public.academy_progress g
                    where g.lesson_id = l.id and g.completed_at is not null))
                  order by l.position, l.id)
                from public.academy_lessons l where l.unit_id = u.id), '[]'::jsonb))
              order by u.position, u.id)
            from public.academy_units u where u.course_id = c.id), '[]'::jsonb))
          order by c.position, c.id)
        from public.academy_courses c where c.path_id = p.id), '[]'::jsonb))
      order by p.position, p.id)
    from public.academy_paths p), '[]'::jsonb);
end;
$$;

-- 8a deletes a unit or course only when nothing is under it: a quiz counts too.
create function private.academy_quiz_parent_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'academy_units' and exists (select 1 from public.academy_quizzes where unit_id = old.id)
    or tg_table_name = 'academy_courses' and exists (select 1 from public.academy_quizzes where course_id = old.id) then
    raise exception 'Delete its quiz first' using errcode = 'PT409';
  end if;
  return old;
end;
$$;
create trigger quiz_guard before delete on public.academy_units
  for each row execute function private.academy_quiz_parent_guard();
create trigger quiz_guard before delete on public.academy_courses
  for each row execute function private.academy_quiz_parent_guard();

-- Challenges: quizzes, courses and learning days ---------------------------------------------

alter table public.challenge_tasks drop constraint challenge_tasks_template_check;
alter table public.challenge_tasks add constraint challenge_tasks_template_check check (template in
  ('kyc_approved', 'two_factor_on', 'auto_participation_on', 'invite_active', 'lessons_completed',
   'quizzes_passed', 'courses_completed', 'learning_streak'));
alter table public.challenge_tasks drop constraint challenge_tasks_check;
alter table public.challenge_tasks add constraint challenge_tasks_check
  check (template in ('invite_active', 'lessons_completed', 'quizzes_passed', 'courses_completed',
    'learning_streak') or target = 1);

-- The longest run of UTC days, inside the window, with a finished lesson or a passed quiz.
create function private.academy_learning_streak(p_user uuid, p_from timestamptz, p_to timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with days as (
    select (g.completed_at at time zone 'UTC')::date as d from public.academy_progress g
    where g.user_id = p_user and g.completed_at between p_from and p_to
    union
    select (a.submitted_at at time zone 'UTC')::date from public.academy_quiz_attempts a
    where a.user_id = p_user and a.passed and a.submitted_at between p_from and p_to
  ),
  runs as (
    select d - (pg_catalog.row_number() over (order by d))::integer as run from days
  )
  select coalesce(pg_catalog.max(n), 0)::integer
  from (select pg_catalog.count(*) as n from runs group by run) x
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
$$;

-- Grants -------------------------------------------------------------------------------------

revoke all on function private.academy_attempt_guard() from public, anon, authenticated, service_role;
revoke all on function private.academy_course_quizzes(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_passed_at(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_course_finished_at(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_path_finished(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_place(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_brief(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_attempt_questions(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.academy_attempt_review(public.academy_quiz_attempts, boolean) from public, anon, authenticated, service_role;
revoke all on function private.academy_bank_size(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_json(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_question_json(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_check_bank(bigint, integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.academy_admin_quiz(public.academy_quizzes) from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_parent_guard() from public, anon, authenticated, service_role;
revoke all on function private.academy_learning_streak(uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.challenge_task_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.get_academy() from public, anon, authenticated, service_role;
revoke all on function public.get_academy_course(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_academy_lesson(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_academy_tree() from public, anon, authenticated, service_role;
revoke all on function public.get_academy_quiz(bigint) from public, anon, authenticated, service_role;
revoke all on function public.start_academy_quiz(bigint) from public, anon, authenticated, service_role;
revoke all on function public.submit_academy_quiz(bigint, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_academy_quiz(bigint, bigint, bigint, integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_academy_question(bigint, bigint, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_academy_quiz_action(text, bigint, text, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_academy_quiz(bigint) from public, anon, authenticated, service_role;
grant execute on function public.get_academy() to authenticated;
grant execute on function public.get_academy_course(bigint) to authenticated;
grant execute on function public.get_academy_lesson(bigint) to authenticated;
grant execute on function public.admin_academy_tree() to authenticated;
grant execute on function public.get_academy_quiz(bigint) to authenticated;
grant execute on function public.start_academy_quiz(bigint) to authenticated;
grant execute on function public.submit_academy_quiz(bigint, jsonb) to authenticated;
grant execute on function public.admin_save_academy_quiz(bigint, bigint, bigint, integer, uuid) to authenticated;
grant execute on function public.admin_save_academy_question(bigint, bigint, jsonb, uuid) to authenticated;
grant execute on function public.admin_academy_quiz_action(text, bigint, text, timestamptz, uuid) to authenticated;
grant execute on function public.admin_academy_quiz(bigint) to authenticated;
