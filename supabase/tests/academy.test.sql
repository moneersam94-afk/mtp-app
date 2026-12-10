begin;

create extension if not exists pgtap with schema extensions;

select plan(39);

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
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-000000000801', 'aal1') $$;

-- Saves an item as the owner and returns its id.
create function pg_temp.save(p_kind text, p_parent bigint, p_item jsonb, p_id bigint default null)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_item(p_kind, p_id, p_parent, p_item, gen_random_uuid());
end;
$$;

create function pg_temp.act(p_kind text, p_id bigint, p_action text, p_at timestamptz default null)
returns void language plpgsql as $$
begin
  perform pg_temp.owner();
  perform public.admin_academy_action(p_kind, p_id, p_action, p_at, gen_random_uuid());
end;
$$;

create function pg_temp.titled(t text, o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('title_ar', t || ' ع', 'title_en', t) || o
$$;

create function pg_temp.id(name text) returns bigint language sql as
  $$ select current_setting('test.' || name)::bigint $$;

create function pg_temp.keep(name text, value bigint) returns void language sql as
  $$ select set_config('test.' || name, value::text, true) $$;

-- The student's academy, as they read it.
create function pg_temp.mine() returns jsonb language plpgsql as $$
begin
  perform pg_temp.student();
  return public.get_academy();
end;
$$;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000801', 'student@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.get_academy()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_academy()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.save_lesson_progress(bigint, integer, boolean)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.academy_lessons', 'SELECT')
    and not has_table_privilege('authenticated', 'public.academy_progress', 'INSERT'),
  'subscribers go through the functions only'
);
select pg_temp.student();
select throws_ok($$ select public.admin_save_academy_item('path', null, null, pg_temp.titled('Basics'), gen_random_uuid()) $$,
  '42501', null, 'only the admin builds the academy');
select throws_ok($$ select public.admin_academy_tree() $$, '42501', null, 'or reads its drafts');

-- Building: a free path, a course, a unit and two lessons.

select pg_temp.keep('basics', pg_temp.save('path', null, pg_temp.titled('Basics')));
select pg_temp.keep('course', pg_temp.save('course', pg_temp.id('basics'), pg_temp.titled('What is trading')));
select pg_temp.keep('unit', pg_temp.save('unit', pg_temp.id('course'), pg_temp.titled('First steps')));
select pg_temp.keep('l1', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Markets', jsonb_build_object(
  'summary_ar', 'ملخص', 'summary_en', 'Summary', 'video_url', 'https://www.youtube.com/watch?v=abc123',
  'duration_minutes', '7',
  'links', jsonb_build_array(jsonb_build_object('title_ar', 'ملف', 'title_en', 'Sheet', 'url', 'https://example.test/a.pdf'))))));
select pg_temp.keep('l2', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Charts')));
select is((select count(*)::integer from public.academy_lessons), 2, 'two lessons are saved');
select is((select links -> 0 ->> 'url' from public.academy_lessons where id = pg_temp.id('l1')),
  'https://example.test/a.pdf', 'with their links');
select is((select position from public.academy_lessons where id = pg_temp.id('l2')), 2, 'in the order they were added');

select throws_ok($$ select pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Bad', '{"video_url": "http://plain.test/v"}')) $$,
  '22023', null, 'a video link must be https');
select throws_ok($$ select pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Bad',
  '{"links": [{"title_ar": "ملف", "title_en": "", "url": "https://example.test/x"}]}')) $$,
  '22023', null, 'a link needs a title in both languages');
select throws_ok($$ select pg_temp.save('course', null, pg_temp.titled('Orphan')) $$,
  '22023', null, 'a course needs its path');
select throws_ok($$ select pg_temp.save('path', null, pg_temp.titled('X')) $$,
  '22023', null, 'a title has at least three letters');

-- The same request twice creates one item.
select pg_temp.owner();
select set_config('test.req', gen_random_uuid()::text, true);
select is(
  public.admin_save_academy_item('unit', null, pg_temp.id('course'), pg_temp.titled('Twice'), current_setting('test.req')::uuid),
  public.admin_save_academy_item('unit', null, pg_temp.id('course'), pg_temp.titled('Twice'), current_setting('test.req')::uuid),
  'a repeated request changes nothing');
select is((select count(*)::integer from public.academy_units where title_en = 'Twice'), 1, 'one unit, not two');

-- Drafts stay with the admin.

select is(pg_temp.mine() -> 'paths', '[]'::jsonb, 'subscribers see no draft');
select pg_temp.act('path', pg_temp.id('basics'), 'publish');
select pg_temp.act('course', pg_temp.id('course'), 'publish');
select pg_temp.act('lesson', pg_temp.id('l1'), 'publish');
select pg_temp.act('lesson', pg_temp.id('l2'), 'publish', now() + interval '2 days');
select is(pg_temp.mine() #>> '{paths,0,courses,0,lessons}', '1', 'a lesson scheduled for later is not shown yet');
select is(pg_temp.mine() #>> '{paths,0,open}', 'true', 'a path without a condition is open');
select throws_ok($$ select pg_temp.act('path', pg_temp.id('basics'), 'publish', now() - interval '1 day') $$,
  '22023', null, 'a publish time is not in the past');

-- Learning.

update public.academy_lessons set published_at = now() where id = pg_temp.id('l2');
select pg_temp.student();
select is(public.get_academy_lesson(pg_temp.id('l1')) ->> 'next', pg_temp.id('l2')::text, 'a lesson knows the next one');
select is(public.get_academy_lesson(pg_temp.id('l2')) ->> 'previous', pg_temp.id('l1')::text, 'and the one before');
select is(public.get_academy_lesson(pg_temp.id('l1')) ->> 'video_url', 'https://www.youtube.com/watch?v=abc123',
  'an open lesson gives its video');
select lives_ok($$ select public.save_lesson_progress(pg_temp.id('l1'), 95, false) $$, 'the video position is kept');
select is((public.get_academy_lesson(pg_temp.id('l1')) ->> 'position_seconds')::integer, 95, 'to resume from');
select lives_ok($$ select public.save_lesson_progress(pg_temp.id('l1'), 420, true) $$, 'the lesson is finished');
select public.save_lesson_progress(pg_temp.id('l1'), 10, false);
select isnt(public.get_academy_lesson(pg_temp.id('l1')) ->> 'completed_at', null, 'finishing is never undone');
select is(pg_temp.mine() #>> '{paths,0,courses,0,done}', '1', 'the course counts it');
select throws_ok($$ select public.save_lesson_progress(pg_temp.id('l1'), -1, false) $$, '22023', null,
  'a position is not negative');

-- A path that opens at Silver, or after Basics.

select pg_temp.keep('analysis', pg_temp.save('path', null, pg_temp.titled('Analysis',
  jsonb_build_object('unlock_level', 'silver', 'unlock_after_path', pg_temp.id('basics')::text))));
select pg_temp.keep('c2', pg_temp.save('course', pg_temp.id('analysis'), pg_temp.titled('Technical')));
select pg_temp.keep('u2', pg_temp.save('unit', pg_temp.id('c2'), pg_temp.titled('Trends')));
select pg_temp.keep('l3', pg_temp.save('lesson', pg_temp.id('u2'), pg_temp.titled('Trend lines')));
select pg_temp.act('path', pg_temp.id('analysis'), 'publish');
select pg_temp.act('course', pg_temp.id('c2'), 'publish');
select pg_temp.act('lesson', pg_temp.id('l3'), 'publish');
select is(pg_temp.mine() #>> '{paths,1,open}', 'false', 'a Bronze subscriber halfway through Basics waits');
select pg_temp.student();
select throws_ok($$ select public.get_academy_lesson(pg_temp.id('l3')) $$, '42501', null,
  'and cannot open its lessons');
select is(public.get_academy_course(pg_temp.id('c2')) ->> 'open', 'false', 'the course page says it is closed');
select public.save_lesson_progress(pg_temp.id('l2'), 0, true);
select is(pg_temp.mine() #>> '{paths,1,open}', 'true', 'finishing Basics opens it');

select throws_ok($$ select pg_temp.save('path', null, pg_temp.titled('Basics',
  jsonb_build_object('unlock_level', 'gold', 'unlock_after_path', pg_temp.id('analysis')::text)), pg_temp.id('basics')) $$,
  '22023', null, 'two paths cannot wait for each other');

-- Ordering and deleting.

select pg_temp.act('lesson', pg_temp.id('l2'), 'move_up');
select is((select array_agg(id order by position) from public.academy_lessons where unit_id = pg_temp.id('unit')),
  array[pg_temp.id('l2'), pg_temp.id('l1')], 'moving up swaps two lessons');
select throws_ok($$ select pg_temp.act('lesson', pg_temp.id('l2'), 'move_up') $$, 'PT409', null,
  'the first lesson cannot move up');
select throws_ok($$ select pg_temp.act('lesson', pg_temp.id('l1'), 'delete') $$, 'PT409', null,
  'a lesson someone studied is never deleted');
select throws_ok($$ select pg_temp.act('unit', pg_temp.id('unit'), 'delete') $$, 'PT409', null,
  'nor a unit with lessons');
select lives_ok($$ select pg_temp.act('unit', (select id from public.academy_units where title_en = 'Twice'), 'delete') $$,
  'an empty unit can be deleted');

-- The admin's view and the audit log.

select pg_temp.owner();
select is(public.admin_academy_tree() #>> '{0,courses,0,units,0,lessons,1,finished}', '1',
  'the admin sees how many finished each lesson');
select ok((select count(*) from public.audit_log where action like 'academy.%') >= 15, 'every change is audited');

-- Challenges count finished lessons.

select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000801', 'lessons_completed',
  now() - interval '1 hour', now()), 2, 'a challenge counts the lessons finished in its window');
select is(private.challenge_task_progress('00000000-0000-4000-8000-000000000801', 'lessons_completed',
  now() + interval '1 hour', now() + interval '2 hours'), 0, 'and only those');

select * from finish();
rollback;
