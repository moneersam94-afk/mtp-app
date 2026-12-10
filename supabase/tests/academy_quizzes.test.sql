begin;

create extension if not exists pgtap with schema extensions;

select plan(54);

create function pg_temp.sign_in(user_id uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', aal,
    'amr', case when aal = 'aal2' then jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10),
      jsonb_build_object('method', 'otp', 'timestamp', 1))
    else '[{"method": "otp", "timestamp": 1}]'::jsonb end)::text, true);
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2') $$;

create function pg_temp.student() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-000000000811', 'aal1') $$;

create function pg_temp.other() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-000000000812', 'aal1') $$;

create function pg_temp.save(p_kind text, p_parent bigint, p_item jsonb, p_id bigint default null)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_item(p_kind, p_id, p_parent, p_item, gen_random_uuid());
end;
$$;

create function pg_temp.act(p_kind text, p_id bigint, p_action text)
returns void language plpgsql as $$
begin
  perform pg_temp.owner();
  perform public.admin_academy_action(p_kind, p_id, p_action, null, gen_random_uuid());
end;
$$;

create function pg_temp.titled(t text, o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('title_ar', t || ' ع', 'title_en', t) || o
$$;

create function pg_temp.id(name text) returns bigint language sql as
  $$ select current_setting('test.' || name)::bigint $$;

create function pg_temp.keep(name text, value bigint) returns void language sql as
  $$ select set_config('test.' || name, value::text, true) $$;

create function pg_temp.mine() returns jsonb language plpgsql as $$
begin
  perform pg_temp.student();
  return public.get_academy();
end;
$$;

-- A quiz for a unit or a course, as the owner.
create function pg_temp.quiz(p_unit bigint, p_course bigint, p_count integer)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_quiz(null, p_unit, p_course, p_count, gen_random_uuid());
end;
$$;

create function pg_temp.requiz(p_id bigint, p_count integer)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_quiz(p_id, null, null, p_count, gen_random_uuid());
end;
$$;

-- A question with p_options answers (single) or a true-or-false one.
create function pg_temp.question(p_quiz bigint, p_text text, p_correct integer,
  p_kind text default 'single', p_options integer default 3)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_question(null, p_quiz, pg_temp.question_item(p_text, p_correct, p_kind, p_options),
    gen_random_uuid());
end;
$$;

create function pg_temp.question_item(p_text text, p_correct integer, p_kind text, p_options integer)
returns jsonb language sql as $$
  select jsonb_build_object('kind', p_kind, 'text_ar', p_text || ' ع', 'text_en', p_text,
    'correct', p_correct, 'explanation_ar', 'لأن', 'explanation_en', 'Because',
    'options', case when p_kind = 'single' then (select jsonb_agg(jsonb_build_object(
      'text_ar', 'خيار ' || n, 'text_en', 'Option ' || n) order by n) from generate_series(1, p_options) n)
      else '[]'::jsonb end)
$$;

create function pg_temp.qact(p_kind text, p_id bigint, p_action text)
returns void language plpgsql as $$
begin
  perform pg_temp.owner();
  perform public.admin_academy_quiz_action(p_kind, p_id, p_action, null, gen_random_uuid());
end;
$$;

-- The answers to an attempt, all right or all wrong, read from what it drew.
create function pg_temp.answers(p_attempt bigint, p_right boolean) returns jsonb language sql as $$
  select jsonb_agg(case when p_right then (e.q ->> 'correct')::integer
    else ((e.q ->> 'correct')::integer + 1) % (case e.q ->> 'kind' when 'true_false' then 2
      else jsonb_array_length(e.q -> 'options') end) end order by e.i)
  from public.academy_quiz_attempts a, jsonb_array_elements(a.questions) with ordinality e(q, i)
  where a.id = p_attempt
$$;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000811', 'learner@example.test'),
  ('00000000-0000-4000-8000-000000000812', 'other-learner@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Basics (free): a course, a unit, a published lesson and a draft one. Analysis opens after
-- Basics.
select pg_temp.keep('basics', pg_temp.save('path', null, pg_temp.titled('Basics')));
select pg_temp.keep('course', pg_temp.save('course', pg_temp.id('basics'), pg_temp.titled('What is trading')));
select pg_temp.keep('unit', pg_temp.save('unit', pg_temp.id('course'), pg_temp.titled('First steps')));
select pg_temp.keep('l1', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Markets')));
select pg_temp.keep('l2', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Charts')));
select pg_temp.keep('analysis', pg_temp.save('path', null, pg_temp.titled('Analysis',
  jsonb_build_object('unlock_after_path', pg_temp.id('basics')::text))));
select pg_temp.keep('c2', pg_temp.save('course', pg_temp.id('analysis'), pg_temp.titled('Technical')));
select pg_temp.keep('u2', pg_temp.save('unit', pg_temp.id('c2'), pg_temp.titled('Trends')));
select pg_temp.keep('l3', pg_temp.save('lesson', pg_temp.id('u2'), pg_temp.titled('Trend lines')));
select pg_temp.act('path', pg_temp.id('basics'), 'publish');
select pg_temp.act('course', pg_temp.id('course'), 'publish');
select pg_temp.act('lesson', pg_temp.id('l1'), 'publish');
select pg_temp.act('path', pg_temp.id('analysis'), 'publish');
select pg_temp.act('course', pg_temp.id('c2'), 'publish');
select pg_temp.act('lesson', pg_temp.id('l3'), 'publish');

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.get_academy_quiz(bigint)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.submit_academy_quiz(bigint, jsonb)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.academy_questions', 'SELECT')
    and not has_table_privilege('authenticated', 'public.academy_quiz_attempts', 'SELECT'),
  'subscribers reach quizzes through the functions only'
);
select pg_temp.student();
select throws_ok($$ select public.admin_save_academy_quiz(null, pg_temp.id('unit'), null, 2, gen_random_uuid()) $$,
  '42501', null, 'only the admin makes quizzes');

-- Building a quiz and its bank.

select pg_temp.keep('quiz', pg_temp.quiz(pg_temp.id('unit'), null, 2));
select throws_ok($$ select pg_temp.quiz(pg_temp.id('unit'), null, 3) $$, 'PT409', null, 'a unit has one quiz');
select throws_ok($$ select pg_temp.quiz(pg_temp.id('unit'), pg_temp.id('course'), 3) $$, '22023', null,
  'a quiz belongs to a unit or a course, not both');
select throws_ok($$ select pg_temp.question(pg_temp.id('quiz'), 'One answer', 0, 'single', 1) $$, '22023', null,
  'a question has at least two answers');
select throws_ok($$ select pg_temp.question(pg_temp.id('quiz'), 'Out of range', 3, 'single', 3) $$, '22023', null,
  'the right answer is one of them');
select throws_ok($$ select pg_temp.question(pg_temp.id('quiz'), 'True or not', 2, 'true_false') $$, '22023', null,
  'true or false has two answers');
select pg_temp.keep('q1', pg_temp.question(pg_temp.id('quiz'), 'Question one', 1));
select pg_temp.keep('q2', pg_temp.question(pg_temp.id('quiz'), 'Question two', 0, 'true_false'));
select pg_temp.keep('q3', pg_temp.question(pg_temp.id('quiz'), 'Question three', 0, 'single', 2));
select throws_ok($$ select pg_temp.qact('quiz', pg_temp.id('quiz'), 'publish') $$, 'PT409', null,
  'a quiz is published only with twice the questions it draws');
select pg_temp.keep('q4', pg_temp.question(pg_temp.id('quiz'), 'Question four', 2, 'single', 4));
select lives_ok($$ select pg_temp.qact('quiz', pg_temp.id('quiz'), 'publish') $$, 'four questions for two drawn is enough');
select throws_ok($$ select pg_temp.qact('question', pg_temp.id('q1'), 'retire') $$, 'PT409', null,
  'and the bank of a published quiz never drops below that');
select throws_ok($$ select pg_temp.requiz(pg_temp.id('quiz'), 3) $$, 'PT409', null,
  'nor does a published quiz draw more than half its bank');

select pg_temp.owner();
select set_config('test.req', gen_random_uuid()::text, true);
select is(
  public.admin_save_academy_question(null, pg_temp.id('quiz'), pg_temp.question_item('Twice', 0, 'true_false', 0),
    current_setting('test.req')::uuid),
  public.admin_save_academy_question(null, pg_temp.id('quiz'), pg_temp.question_item('Twice', 0, 'true_false', 0),
    current_setting('test.req')::uuid),
  'a repeated request saves one question');
select pg_temp.qact('question', (select id from public.academy_questions where text_en = 'Twice'), 'delete');

-- A quiz in a closed path stays closed.

select pg_temp.keep('quiz2', pg_temp.quiz(pg_temp.id('u2'), null, 1));
select pg_temp.question(pg_temp.id('quiz2'), 'Trend', 0, 'true_false');
select pg_temp.question(pg_temp.id('quiz2'), 'Trend again', 1, 'true_false');
select pg_temp.qact('quiz', pg_temp.id('quiz2'), 'publish');
select pg_temp.student();
select throws_ok($$ select public.get_academy_quiz(pg_temp.id('quiz2')) $$, '42501', null,
  'a quiz in a closed path cannot be opened');

-- Taking the unit quiz.

select public.save_lesson_progress(pg_temp.id('l1'), 0, true);
select is(pg_temp.mine() #>> '{paths,1,open}', 'false', 'finished lessons are not enough while the unit quiz waits');
select pg_temp.student();
select is(public.get_academy_lesson(pg_temp.id('l1')) #>> '{unit_quiz,id}', pg_temp.id('quiz')::text,
  'the unit''s last lesson leads to its quiz');
select is(public.get_academy_quiz(pg_temp.id('quiz')) ->> 'state', 'ready', 'the quiz is ready');
select is((public.get_academy_quiz(pg_temp.id('quiz')) ->> 'pass_percent')::integer, 70, 'and passes at 70%');
select pg_temp.keep('a1', public.start_academy_quiz(pg_temp.id('quiz')));
select is(public.start_academy_quiz(pg_temp.id('quiz')), pg_temp.id('a1'), 'starting again returns the open attempt');
select is(jsonb_array_length(public.get_academy_quiz(pg_temp.id('quiz')) #> '{attempt,questions}'), 2,
  'which drew two questions');
select ok(not (public.get_academy_quiz(pg_temp.id('quiz')) #> '{attempt,questions,0}' ? 'correct'),
  'shown without their answers');
select throws_ok($$ select public.submit_academy_quiz(pg_temp.id('a1'), '[0]') $$, '22023', null,
  'every question needs an answer');
select pg_temp.other();
select throws_ok($$ select public.submit_academy_quiz(pg_temp.id('a1'), '[0, 0]') $$, 'P0002', null,
  'nobody submits someone else''s attempt');
select pg_temp.student();
select is(public.submit_academy_quiz(pg_temp.id('a1'), pg_temp.answers(pg_temp.id('a1'), false)) ->> 'passed', 'false',
  'two wrong answers fail');
select ok(not (public.submit_academy_quiz(pg_temp.id('a1'), pg_temp.answers(pg_temp.id('a1'), true)) #> '{questions,0}' ? 'correct'),
  'a fail does not show the right answers');
select is((public.submit_academy_quiz(pg_temp.id('a1'), '[0, 0]') ->> 'correct_count')::integer, 0,
  'submitting again keeps the first result');
select is(public.get_academy_quiz(pg_temp.id('quiz')) ->> 'state', 'waiting', 'after a fail the quiz waits');
select throws_ok($$ select public.start_academy_quiz(pg_temp.id('quiz')) $$, 'PT409', null, 'for a day');
select throws_ok($$ update public.academy_quiz_attempts set passed = true where id = pg_temp.id('a1') $$, 'PT409', null,
  'a submitted attempt is a record');

-- A day later.

alter table public.academy_quiz_attempts disable trigger guard;
update public.academy_quiz_attempts set started_at = started_at - interval '25 hours',
  submitted_at = submitted_at - interval '25 hours' where id = pg_temp.id('a1');
alter table public.academy_quiz_attempts enable trigger guard;
select pg_temp.student();
select is(public.get_academy_quiz(pg_temp.id('quiz')) ->> 'state', 'ready', 'a day later it can be tried again');
select pg_temp.keep('a2', public.start_academy_quiz(pg_temp.id('quiz')));
select ok(not ((select question_ids from public.academy_quiz_attempts where id = pg_temp.id('a2'))
  && (select question_ids from public.academy_quiz_attempts where id = pg_temp.id('a1'))),
  'with the questions not seen last time');
select is(public.submit_academy_quiz(pg_temp.id('a2'), pg_temp.answers(pg_temp.id('a2'), true)) ->> 'passed', 'true',
  'right answers pass');
select ok(public.get_academy_quiz(pg_temp.id('quiz')) #> '{result,questions,0}' ?& array['correct', 'explanation_en'],
  'a pass shows the right answers and why');
select throws_ok($$ select public.start_academy_quiz(pg_temp.id('quiz')) $$, 'PT409', null, 'a passed quiz is not taken again');
select is(pg_temp.mine() #>> '{paths,1,open}', 'true', 'lessons and quiz done: Basics is finished and Analysis opens');
select pg_temp.student();
select is(public.get_academy_course(pg_temp.id('course')) #>> '{units,0,quiz,passed}', 'true',
  'the course page shows the passed quiz');

-- A course final.

select pg_temp.keep('final', pg_temp.quiz(null, pg_temp.id('course'), 1));
select pg_temp.question(pg_temp.id('final'), 'Final one', 0, 'true_false');
select pg_temp.question(pg_temp.id('final'), 'Final two', 1, 'true_false');
select pg_temp.qact('quiz', pg_temp.id('final'), 'publish');
select pg_temp.student();
select is(public.get_academy_course(pg_temp.id('course')) ->> 'finished', 'false', 'a new final reopens the course');
select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000811', 'courses_completed',
  now() - interval '1 hour', now() + interval '1 hour'), 0, 'a course counts only once its final is passed');
select pg_temp.keep('a3', public.start_academy_quiz(pg_temp.id('final')));
select public.submit_academy_quiz(pg_temp.id('a3'), pg_temp.answers(pg_temp.id('a3'), true));
select is(public.get_academy_course(pg_temp.id('course')) ->> 'finished', 'true', 'passing it finishes the course');

-- Challenges.

select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000811', 'courses_completed',
  now() - interval '1 hour', now() + interval '1 hour'), 1, 'a challenge counts finished courses');
select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000811', 'quizzes_passed',
  now() - interval '1 hour', now() + interval '1 hour'), 2, 'and passed quizzes, not failed ones');
insert into public.academy_progress (user_id, lesson_id, completed_at) values
  ('00000000-0000-4000-8000-000000000812', pg_temp.id('l1'), now() - interval '3 days'),
  ('00000000-0000-4000-8000-000000000812', pg_temp.id('l2'), now() - interval '2 days'),
  ('00000000-0000-4000-8000-000000000812', pg_temp.id('l3'), now());
select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000812', 'learning_streak',
  now() - interval '10 days', now() + interval '1 hour'), 2, 'the longest run of learning days counts');
select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000812', 'learning_streak',
  now() - interval '1 hour', now() + interval '1 hour'), 1, 'inside the challenge window only');

-- The admin's view.

select pg_temp.owner();
select is((public.admin_academy_quiz(pg_temp.id('quiz')) ->> 'attempts')::integer, 2, 'the admin sees the attempts');
select is((public.admin_academy_quiz(pg_temp.id('quiz')) ->> 'passes')::integer, 1, 'and the passes');
select is((select sum((x ->> 'wrong')::integer) from jsonb_array_elements(
  public.admin_academy_quiz(pg_temp.id('quiz')) -> 'questions') x)::integer, 2,
  'and how often each question was answered wrong');
select is(public.admin_academy_tree() #>> '{0,courses,0,units,0,quiz,bank}', '4', 'the tree shows each quiz and its bank');

-- Retiring and deleting.

select pg_temp.qact('quiz', pg_temp.id('quiz'), 'unpublish');
select throws_ok($$ select pg_temp.qact('question',
  (select question_ids[1] from public.academy_quiz_attempts where id = pg_temp.id('a1')), 'delete') $$,
  'PT409', 'A question an attempt drew can only be retired', 'a question an attempt drew is never deleted');
select lives_ok($$ select pg_temp.qact('question', pg_temp.id('q1'), 'retire') $$, 'it can be retired instead');
select pg_temp.owner();
select is((public.admin_academy_quiz(pg_temp.id('quiz')) ->> 'bank')::integer, 3, 'and is no longer drawn');
select throws_ok($$ select pg_temp.qact('quiz', pg_temp.id('quiz'), 'delete') $$, 'PT409', null,
  'a quiz someone tried is never deleted');
select pg_temp.keep('u3', pg_temp.save('unit', pg_temp.id('course'), pg_temp.titled('Later')));
select pg_temp.keep('quiz3', pg_temp.quiz(pg_temp.id('u3'), null, 1));
select throws_ok($$ select pg_temp.act('unit', pg_temp.id('u3'), 'delete') $$, 'PT409', null,
  'a unit with a quiz is not deleted');
select lives_ok($$ select pg_temp.qact('quiz', pg_temp.id('quiz3'), 'delete') $$, 'an untried quiz can be deleted');
select lives_ok($$ select pg_temp.act('unit', pg_temp.id('u3'), 'delete') $$, 'and then its unit');
select ok((select count(*) from public.audit_log
  where action like 'academy.quiz.%' or action like 'academy.question.%') >= 15, 'every quiz change is audited');

select * from finish();
rollback;
