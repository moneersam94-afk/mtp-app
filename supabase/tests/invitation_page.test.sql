begin;

create extension if not exists pgtap with schema extensions;

select plan(8);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000009' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'amr', '[{"method": "otp", "timestamp": 1}]'::jsonb
  )::text, true);
$$;

create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '{"role": "anon"}', true) $$;

create function pg_temp.code(p_user uuid) returns text language sql as
  $$ select referral_code from public.profiles where id = p_user $$;

create function pg_temp.inviter(p_code text) returns text language plpgsql as $$
declare
  result text;
begin
  perform pg_temp.nobody();
  select string_agg(username || '/' || coalesce(avatar_path, '-'), ',') into result
  from public.get_inviter(p_code);
  return coalesce(result, '');
end;
$$;

-- a1: a chosen name. b1: no name yet. c1: a name, then suspended. f0: the owner.
insert into auth.users (id) values
  (pg_temp.u('a1')), (pg_temp.u('b1')), (pg_temp.u('c1')), (pg_temp.u('f0'));
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
select pg_temp.as_user(pg_temp.u('a1'));
select public.set_my_username('inviter_a', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('c1'));
select public.set_my_username('inviter_c', gen_random_uuid());

select is(pg_temp.inviter(pg_temp.code(pg_temp.u('a1'))), 'inviter_a/-',
  'a visitor sees the chosen name of the person who invited them');
select is(pg_temp.inviter(' ' || lower(pg_temp.code(pg_temp.u('a1'))) || ' '), 'inviter_a/-',
  'the code is read as the link carries it: any case, stray spaces');
select is(pg_temp.inviter(pg_temp.code(pg_temp.u('b1'))), '',
  'an account without a chosen name shows no name');
select is(pg_temp.inviter('ZZZZZZZZ'), '', 'an unknown code shows nothing');
select is(pg_temp.inviter(null), '', 'no code shows nothing');

insert into public.user_suspensions (user_id, request_id, reason, created_by)
values (pg_temp.u('c1'), gen_random_uuid(), 'Test suspension', pg_temp.u('f0'));
select is(pg_temp.inviter(pg_temp.code(pg_temp.u('c1'))), '', 'a suspended account shows nothing');

select results_eq(
  $$ select string_agg(a.parameter_name::text, ',' order by a.ordinal_position)
     from information_schema.parameters a
     join information_schema.routines r on r.specific_name = a.specific_name
     where r.routine_schema = 'public' and r.routine_name = 'get_inviter' and a.parameter_mode = 'OUT' $$,
  $$ values ('username,avatar_path') $$,
  'only the name and the picture leave the database'
);
select ok(
  has_function_privilege('anon', 'public.get_inviter(text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_inviter(text)', 'EXECUTE'),
  'anyone with the link may read it'
);

select * from finish();
rollback;
