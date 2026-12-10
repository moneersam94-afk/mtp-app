begin;

create extension if not exists pgtap with schema extensions;

select plan(26);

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
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-000000000821', 'aal1') $$;

create function pg_temp.other() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-000000000822', 'aal1') $$;

create function pg_temp.save(p_kind text, p_parent bigint, p_item jsonb)
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_save_academy_item(p_kind, null, p_parent, p_item, gen_random_uuid());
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

create function pg_temp.text_of(name text) returns text language sql as
  $$ select current_setting('test.' || name) $$;

-- Whether a path is open, as the subscriber's academy shows it.
create function pg_temp.open_for(p_path bigint) returns boolean language plpgsql as $$
begin
  return (select (e ->> 'open')::boolean from jsonb_array_elements(public.get_academy() -> 'paths') e
    where (e ->> 'id')::bigint = p_path);
end;
$$;

-- The answers to an attempt, all right, read from what it drew.
create function pg_temp.right_answers(p_attempt bigint) returns jsonb language sql as $$
  select jsonb_agg((e.q ->> 'correct')::integer order by e.i)
  from public.academy_quiz_attempts a, jsonb_array_elements(a.questions) with ordinality e(q, i)
  where a.id = p_attempt
$$;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000821', 'graduate@example.test'),
  ('00000000-0000-4000-8000-000000000822', 'beginner@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Basics: one lesson and a unit quiz that draws one question of two. Analysis opens after
-- Basics.
select pg_temp.keep('basics', pg_temp.save('path', null, pg_temp.titled('Basics')));
select pg_temp.keep('course', pg_temp.save('course', pg_temp.id('basics'), pg_temp.titled('What is trading')));
select pg_temp.keep('unit', pg_temp.save('unit', pg_temp.id('course'), pg_temp.titled('First steps')));
select pg_temp.keep('l1', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Markets')));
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

select pg_temp.owner();
select pg_temp.keep('quiz', public.admin_save_academy_quiz(null, pg_temp.id('unit'), null, 1, gen_random_uuid()));
select public.admin_save_academy_question(null, pg_temp.id('quiz'), jsonb_build_object('kind', 'true_false',
  'text_ar', 'سؤال ' || n, 'text_en', 'Question ' || n, 'correct', 0, 'options', '[]'::jsonb), gen_random_uuid())
from generate_series(1, 2) n;
select public.admin_academy_quiz_action('quiz', pg_temp.id('quiz'), 'publish', null, gen_random_uuid());

-- Who may call what.

select ok(
  has_function_privilege('anon', 'public.get_academy_certificate(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.claim_academy_certificate(bigint, text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_academy_certificates()', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.academy_certificates', 'SELECT')
    and not has_table_privilege('authenticated', 'public.academy_path_completions', 'SELECT'),
  'anyone may check a certificate; the rest goes through the functions, signed in'
);

-- Finishing a path takes every lesson and every quiz.

select pg_temp.student();
select throws_ok($$ select public.claim_academy_certificate(pg_temp.id('basics'), 'username') $$,
  'PT409', 'Finish the path first', 'no certificate before the path is finished');
select public.save_lesson_progress(pg_temp.id('l1'), 0, true);
select is(pg_temp.open_for(pg_temp.id('analysis')), false, 'the lessons alone do not finish the path');
select ok(not exists (select 1 from public.academy_path_completions), 'and nothing is recorded yet');

select pg_temp.keep('attempt', public.start_academy_quiz(pg_temp.id('quiz')));
select public.submit_academy_quiz(pg_temp.id('attempt'), pg_temp.right_answers(pg_temp.id('attempt')));
select ok(exists (select 1 from public.academy_path_completions
    where user_id = '00000000-0000-4000-8000-000000000821' and path_id = pg_temp.id('basics')),
  'passing the last quiz records the finish');
select is(pg_temp.open_for(pg_temp.id('analysis')), true, 'and opens the next path');
select pg_temp.other();
select is(pg_temp.open_for(pg_temp.id('analysis')), false, 'only for the one who finished');

-- A finished path stays finished.

select pg_temp.keep('l2', pg_temp.save('lesson', pg_temp.id('unit'), pg_temp.titled('Charts')));
select pg_temp.act('lesson', pg_temp.id('l2'), 'publish');
select ok(not private.academy_path_finished_now('00000000-0000-4000-8000-000000000821', pg_temp.id('basics')),
  'a new lesson is still to do');
select pg_temp.student();
select is(pg_temp.open_for(pg_temp.id('analysis')), true, 'but the next path stays open');
select is(jsonb_array_length(public.get_my_academy_certificates() -> 'paths'), 1,
  'and the certificate can still be claimed');

-- Claiming: the subscriber picks the name.

select throws_ok($$ select public.claim_academy_certificate(pg_temp.id('basics'), 'username') $$,
  '22023', 'Choose a username first', 'the username needs a username');
select throws_ok($$ select public.claim_academy_certificate(pg_temp.id('basics'), 'verified') $$,
  '22023', 'Verify your identity first', 'the verified name needs an approved identity check');
select throws_ok($$ select public.claim_academy_certificate(pg_temp.id('basics'), 'nickname') $$,
  '22023', null, 'there is no third kind of name');
select throws_ok($$ select public.claim_academy_certificate(pg_temp.id('analysis'), 'verified') $$,
  'PT409', null, 'a path not finished has no certificate');
select throws_ok($$ select public.claim_academy_certificate(-1, 'verified') $$,
  'P0002', null, 'nor does a path that does not exist');

insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
values ('00000000-0000-4000-8000-000000000821', gen_random_uuid(), gen_random_uuid(), 'passport',
  'Layla Haddad', '1990-01-01', 'AE', '1234', sha256('x'), 'approved', now(),
  '00000000-0000-4000-8000-0000000000f0');

select pg_temp.student();
select is(public.get_my_academy_certificates() ->> 'verified_name', 'Layla Haddad',
  'the subscriber sees the verified name before choosing it');
select set_config('test.code', public.claim_academy_certificate(pg_temp.id('basics'), 'verified'), true);
select matches(pg_temp.text_of('code'), '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$', 'a ten-character code');
select is(public.claim_academy_certificate(pg_temp.id('basics'), 'username'), pg_temp.text_of('code'),
  'claiming again returns the same certificate, with the name first chosen');
select is((public.get_my_academy_certificates() -> 'paths' -> 0 -> 'certificate' ->> 'code'),
  pg_temp.text_of('code'), 'the certificate shows in the list');
select pg_temp.other();
select is(jsonb_array_length(public.get_my_academy_certificates() -> 'paths'), 0,
  'another subscriber does not see it');

-- The public check.

set local role anon;
select is(public.get_academy_certificate(lower(substr(current_setting('test.code'), 1, 5)) || '-'
    || substr(current_setting('test.code'), 6)) ->> 'name',
  'Layla Haddad', 'anyone checks a certificate by its code, dashes and case aside');
select is(public.get_academy_certificate('2345678923'), null, 'an unknown code finds nothing');
select is(public.get_academy_certificate('not a code; select 1'), null, 'and anything else finds nothing');
reset role;

-- A certificate does not change.

select pg_temp.owner();
select public.admin_save_academy_item('path', pg_temp.id('basics'), null, pg_temp.titled('Foundations'), gen_random_uuid());
select is(public.get_academy_certificate(pg_temp.text_of('code')) ->> 'path_title_en', 'Basics',
  'renaming the path keeps the title on the certificate');
select throws_ok($$ update public.academy_certificates set name = 'Someone else' $$,
  'PT409', 'A certificate cannot be changed or deleted', 'its name cannot be changed');
select throws_ok($$ delete from public.academy_certificates $$,
  'PT409', 'A certificate cannot be changed or deleted', 'nor can it be deleted');

select * from finish();
rollback;
