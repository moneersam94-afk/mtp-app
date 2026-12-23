begin;

create extension if not exists pgtap with schema extensions;

select plan(8);

-- The owner's seven days are taken away inside this test, so the empty case is tested first.
alter table public.setting_versions disable trigger user;
delete from public.setting_versions where setting_key = 'levels.downgrade_notice';
alter table public.setting_versions enable trigger user;


create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'amr', '[{"method": "otp", "timestamp": 1}]'::jsonb)::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.get_level_table()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_level_rules()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_level_table()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_level_rules()', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.get_level_table()', 'EXECUTE'),
  'signed-in users read the levels; visitors do not'
);
select pg_temp.sign_out();
select throws_ok($$ select * from public.get_level_table() $$, '42501', 'Sign in first',
  'a visitor sees no levels');
select throws_ok($$ select * from public.get_level_rules() $$, '42501', 'Sign in first',
  'a visitor sees no level rules');

-- The table comes from the settings, lowest level first.

select pg_temp.as_user('00000000-0000-4000-8000-000000000401');
select results_eq(
  $$ select * from public.get_level_table() $$,
  $$ values ('bronze'::text, '0'::text, '5'::text, '15'::text, '500'::text),
            ('silver', '500', '8', '14', '2500'),
            ('gold', '2500', '12', '13', '10000'),
            ('platinum', '10000', '20', '12', '50000'),
            ('diamond', '50000', 'unlimited', '10', 'unlimited') $$,
  'the five levels with what each starts at, allows and charges'
);
select results_eq(
  $$ select * from public.get_level_rules() $$,
  $$ values (7, 14, null::integer) $$,
  'capital is averaged over 7 days, a downgrade waits 14, the notice is not set yet'
);

-- A new value takes over from its effective time; the screen follows without a change.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('levels.silver.weekly_trades', '"9"', now(), 'level table test', gen_random_uuid()),
       ('levels.downgrade_notice', '"P3D"', now(), 'level table test', gen_random_uuid());
select results_eq(
  $$ select weekly_trades from public.get_level_table() where level = 'silver' $$,
  $$ values ('9'::text) $$,
  'a changed setting shows at once'
);
select results_eq(
  $$ select notice_days from public.get_level_rules() $$,
  $$ values (3) $$,
  'the notice shows once the owner sets it'
);

-- Reading the table changes nothing.

select is(
  (select count(*) from public.setting_versions where reason = 'level table test')::integer,
  2,
  'only the two test values were added'
);

select * from finish();
rollback;
