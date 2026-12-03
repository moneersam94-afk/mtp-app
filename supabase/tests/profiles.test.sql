begin;

create extension if not exists pgtap with schema extensions;

select plan(40);

create function pg_temp.sign_in(user_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id, 'role', 'authenticated', 'aal', 'aal1'
  )::text, true);
$$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.code_of(user_id uuid) returns text language sql as
  $$ select referral_code from public.profiles where id = user_id $$;

create function pg_temp.referrer_of(user_id uuid) returns uuid language sql as
  $$ select referrer_id from public.profiles where id = user_id $$;

-- a: an existing member. b, c, d, e, f: new sign-ups.
insert into auth.users (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-00000000000c'),
  ('00000000-0000-4000-8000-00000000000d'),
  ('00000000-0000-4000-8000-00000000000e'),
  ('00000000-0000-4000-8000-00000000000f');

-- A profile for every account.

select is(
  (select count(*)::integer from public.profiles where id::text like '00000000-0000-4000-8000-00000000000%'),
  6, 'every new account gets a profile'
);
select matches(
  pg_temp.code_of('00000000-0000-4000-8000-00000000000a'),
  '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$',
  'a code is eight characters without look-alikes'
);
select is(
  (select referral_settled_at from public.profiles where id = '00000000-0000-4000-8000-00000000000b'),
  null, 'a new account has not settled its referrer yet'
);

insert into auth.users (id) select gen_random_uuid() from generate_series(1, 300);
select is(
  (select count(distinct referral_code)::integer from public.profiles), (select count(*)::integer from public.profiles),
  'codes are unique'
);

create temporary table drawn on commit drop as
  select private.new_referral_code() as code from generate_series(1, 2000);
select is(
  (select count(distinct letter)::integer
   from drawn, regexp_split_to_table(code, '') as letter),
  31, 'every one of the 31 characters is used'
);
select is_empty(
  $$ select code from drawn where code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$' $$,
  'no code ever has another character or length'
);
select cmp_ok(
  (select max(n) - min(n) from (
    select count(*) as n from drawn, regexp_split_to_table(code, '') as letter group by letter
  ) as counts),
  '<', 200::bigint, 'characters are drawn evenly'
);

-- Settling the referrer.

select throws_ok(
  $$ select public.settle_referral('ABCDEFGH') $$,
  '42501', 'Sign in first', 'settling needs a signed-in account'
);

update public.profiles set referral_settled_at = now() where id = '00000000-0000-4000-8000-00000000000a';

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000b');
select is(
  public.settle_referral(' ' || lower(pg_temp.code_of('00000000-0000-4000-8000-00000000000a')) || ' '),
  'bound', 'a valid code binds the referrer, whatever its case and spaces'
);
select is(
  pg_temp.referrer_of('00000000-0000-4000-8000-00000000000b'), '00000000-0000-4000-8000-00000000000a'::uuid,
  'the referrer is stored'
);
select isnt(
  (select referral_settled_at from public.profiles where id = '00000000-0000-4000-8000-00000000000b'),
  null, 'a bound referrer is settled'
);
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000c')),
  'already_settled', 'a second call changes nothing'
);
select is(
  pg_temp.referrer_of('00000000-0000-4000-8000-00000000000b'), '00000000-0000-4000-8000-00000000000a'::uuid,
  'the first referrer stays'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000c');
select is(public.settle_referral(null), 'none', 'no code means no referrer');
select is(pg_temp.referrer_of('00000000-0000-4000-8000-00000000000c'), null, 'no referrer is stored');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000a')),
  'already_settled', 'a code cannot be added after signing up without one'
);
select is(pg_temp.referrer_of('00000000-0000-4000-8000-00000000000c'), null, 'still no referrer');

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000d');
select is(public.settle_referral('ZZZZZZZZ'), 'invalid', 'an unknown code is reported');
select is(pg_temp.referrer_of('00000000-0000-4000-8000-00000000000d'), null, 'an unknown code binds nobody');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000a')),
  'already_settled', 'an unknown code still settles the question'
);

select pg_temp.sign_in('00000000-0000-4000-8000-00000000000e');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000e')),
  'self', 'an account cannot refer itself'
);
select is(pg_temp.referrer_of('00000000-0000-4000-8000-00000000000e'), null, 'its own code binds nobody');

-- f is still unsettled. A new account g binds to f; f then tries g's code: that would be a
-- loop of two accounts paying each other.
insert into auth.users (id) values ('00000000-0000-4000-8000-000000000010');
select pg_temp.sign_in('00000000-0000-4000-8000-000000000010');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000f')),
  'bound', 'a new account can bind to an account that is still settling'
);
select pg_temp.sign_in('00000000-0000-4000-8000-00000000000f');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-000000000010')),
  'invalid', 'a referrer below the caller would form a loop'
);
select is(pg_temp.referrer_of('00000000-0000-4000-8000-00000000000f'), null, 'no loop is stored');

-- The window: a first call long after sign-up binds nobody.
insert into auth.users (id) values ('00000000-0000-4000-8000-000000000011');
alter table public.profiles disable trigger protect_profile;
update public.profiles
set created_at = now() - private.referral_binding_window() - interval '1 second'
where id = '00000000-0000-4000-8000-000000000011';
alter table public.profiles enable trigger protect_profile;
select pg_temp.sign_in('00000000-0000-4000-8000-000000000011');
select is(
  public.settle_referral(pg_temp.code_of('00000000-0000-4000-8000-00000000000a')),
  'too_late', 'after the window, a code binds nobody'
);
select is(pg_temp.referrer_of('00000000-0000-4000-8000-000000000011'), null, 'a late code is not stored');
select is(private.referral_binding_window(), interval '1 hour', 'the window is one hour');

select pg_temp.sign_out();

-- Nothing changes a settled profile, not even the database owner.

select throws_ok(
  $$ update public.profiles set referrer_id = null where id = '00000000-0000-4000-8000-00000000000b' $$,
  '23001', 'The referrer is settled once, at sign-up', 'a bound referrer cannot be removed'
);
select throws_ok(
  $$ update public.profiles set referrer_id = '00000000-0000-4000-8000-00000000000a'
     where id = '00000000-0000-4000-8000-00000000000c' $$,
  '23001', 'The referrer is settled once, at sign-up', 'a referrer cannot be added later'
);
select throws_ok(
  $$ update public.profiles set referral_code = 'AAAAAAAA' where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23001', 'A profile''s account, code and creation time never change', 'a code never changes'
);
select throws_ok(
  $$ delete from public.profiles where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23001', 'Profiles are never deleted; closed accounts are anonymized', 'a profile is never deleted'
);
select throws_ok(
  $$ truncate public.profiles cascade $$,
  '23001', 'Profiles are never deleted; closed accounts are anonymized', 'profiles cannot be truncated'
);
select throws_ok(
  $$ delete from auth.users where id = '00000000-0000-4000-8000-00000000000a' $$,
  '23503', null, 'an account with a profile cannot be deleted'
);
insert into auth.users (id) values ('00000000-0000-4000-8000-000000000013');
select throws_ok(
  $$ update public.profiles set referrer_id = id, referral_settled_at = now()
     where id = '00000000-0000-4000-8000-000000000013' $$,
  '23514', null, 'the table itself refuses a self-referral'
);
select throws_ok(
  $$ insert into public.profiles (id, referral_code, referrer_id)
     values ('00000000-0000-4000-8000-0000000000ff', 'BBBBBBBB', '00000000-0000-4000-8000-00000000000a') $$,
  '23514', null, 'a referrer is never stored unsettled'
);

-- The API roles reach profiles only through settle_referral.

select ok(
  not has_table_privilege('authenticated', 'public.profiles', 'SELECT')
    and not has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    and not has_table_privilege('anon', 'public.profiles', 'SELECT'),
  'signed-in users and visitors cannot read or write profiles directly'
);
select ok(
  has_function_privilege('authenticated', 'public.settle_referral(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.settle_referral(text)', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.settle_referral(text)', 'EXECUTE'),
  'only signed-in users can settle a referrer'
);

insert into auth.users (id) values ('00000000-0000-4000-8000-000000000012');
select pg_temp.sign_in('00000000-0000-4000-8000-000000000012');
set local role authenticated;
select is(
  public.settle_referral(null),
  'none', 'a signed-in user settles through the API role'
);
reset role;
select is(
  (select referral_settled_at is not null from public.profiles where id = '00000000-0000-4000-8000-000000000012'),
  true, 'the call settled only the caller''s profile'
);

select * from finish();
rollback;
