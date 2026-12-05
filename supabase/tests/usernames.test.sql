begin;

create extension if not exists pgtap with schema extensions;

select plan(87);

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000006' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'amr', '[{"method": "otp", "timestamp": 1}]'::jsonb
  )::text, true);
$$;

create function pg_temp.nobody() returns void language sql as
  $$ select set_config('request.jwt.claims', '{"role": "anon"}', true) $$;

create function pg_temp.check(p_user uuid, p_name text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.check_username(p_name);
end;
$$;

create function pg_temp.choose(p_user uuid, p_name text, p_request uuid default gen_random_uuid())
returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.set_my_username(p_name, p_request);
end;
$$;

create function pg_temp.profile(p_user uuid)
returns table (username text, changed_at timestamptz, next_change_at timestamptz, avatar_path text)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select p.username, p.username_changed_at, p.next_change_at, p.avatar_path from public.get_my_profile() p;
end;
$$;

-- The hint of the error a statement raises: what the screen reads to explain a refusal.
create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return found_hint;
end;
$$;

create function pg_temp.name_of(p_user uuid) returns text language sql as
  $$ select username from public.profiles where id = p_user $$;

create function pg_temp.changes(p_user uuid) returns text language sql as $$
  select string_agg(coalesce(old_username, '-') || '>' || new_username, ',' order by id)
  from public.username_changes where user_id = p_user
$$;

-- A picture file as storage records it after an upload.
create function pg_temp.picture(p_user uuid, p_name text, p_ext text default 'webp') returns text language sql immutable as
  $$ select p_user::text || '/' || md5(p_name)::uuid::text || '.' || p_ext $$;

create function pg_temp.upload(p_user uuid, p_name text, p_ext text default 'webp') returns text language sql as $$
  insert into storage.objects (bucket_id, name, owner)
  values ('avatars', pg_temp.picture(p_user, p_name, p_ext), p_user)
  returning name;
$$;

create function pg_temp.can_upload(p_user uuid, p_name text) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.avatar_can_upload(p_name);
end;
$$;

create function pg_temp.can_remove(p_user uuid, p_name text) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.avatar_can_remove(p_name);
end;
$$;

create function pg_temp.set_avatar(p_user uuid, p_path text) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  perform public.set_my_avatar(p_path);
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test');

-- The setting, the bucket, the storage rules -------------------------------------------------

select is(private.setting_duration('profile.username_change_period'), interval '30 days',
  'a username changes at most every 30 days, as the owner approved');
select is(
  (select file_size_limit::text || ' ' || public::text || ' ' || array_to_string(allowed_mime_types, ',')
   from storage.buckets where id = 'avatars'),
  '1048576 true image/webp,image/jpeg',
  'pictures: a public bucket, 1 MB, WebP or JPEG as the browser re-encodes them'
);
select is(
  (select array_agg(cmd::text order by cmd::text) from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars%'
     -- The admin's removal and the read it needs (task 1.9b) are checked with it.
     and policyname not in ('avatars_admin_remove', 'avatars_admin_read')),
  array['DELETE', 'INSERT', 'SELECT'],
  'pictures: the user uploads, reads and removes in their own folder; nothing updates'
);

-- What a name may be ---------------------------------------------------------------------

select is(pg_temp.check(pg_temp.u('a1'), 'Ali_99'), 'available', 'capitals are read as lowercase');
select is(pg_temp.check(pg_temp.u('a1'), '  ali  '), 'available', 'spaces around the name are dropped');
select is(pg_temp.check(pg_temp.u('a1'), 'abc'), 'available', 'three characters is the shortest');
select is(pg_temp.check(pg_temp.u('a1'), 'ab'), 'invalid', 'two characters are too few');
select is(pg_temp.check(pg_temp.u('a1'), repeat('a', 20)), 'available', 'twenty characters is the longest');
select is(pg_temp.check(pg_temp.u('a1'), repeat('a', 21)), 'invalid', 'twenty-one characters are too many');
select is(pg_temp.check(pg_temp.u('a1'), '1abc'), 'invalid', 'a name starts with a letter');
select is(pg_temp.check(pg_temp.u('a1'), '_abc'), 'invalid', 'not with an underscore either');
select is(pg_temp.check(pg_temp.u('a1'), 'a.b_c9'), 'available', 'dots, underscores and digits inside');
select is(pg_temp.check(pg_temp.u('a1'), 'ali..x'), 'invalid', 'no two dots in a row');
select is(pg_temp.check(pg_temp.u('a1'), 'ali.'), 'invalid', 'no dot at the end');
select is(pg_temp.check(pg_temp.u('a1'), 'ali-x'), 'invalid', 'no dash');
select is(pg_temp.check(pg_temp.u('a1'), 'ali x'), 'invalid', 'no space inside');
select is(pg_temp.check(pg_temp.u('a1'), 'عليabc'), 'invalid', 'Latin letters only: Arabic look-alikes cannot imitate a name');
select is(pg_temp.check(pg_temp.u('a1'), 'аli'), 'invalid', 'a Cyrillic letter that looks Latin is refused');
select is(pg_temp.check(pg_temp.u('a1'), null), 'invalid', 'no name is not a name');

select is(pg_temp.check(pg_temp.u('a1'), 'admin'), 'reserved', 'admin is reserved');
select is(pg_temp.check(pg_temp.u('a1'), 'Help'), 'reserved', 'help is reserved, in any case');
select is(pg_temp.check(pg_temp.u('a1'), 'real'), 'reserved', 'real is reserved');
select is(pg_temp.check(pg_temp.u('a1'), 'the.admin2'), 'reserved', 'a name containing admin is reserved');
select is(pg_temp.check(pg_temp.u('a1'), 'mysupport'), 'reserved', 'a name containing support is reserved');
select is(pg_temp.check(pg_temp.u('a1'), 'official_x'), 'reserved', 'a name containing official is reserved');
select is(pg_temp.check(pg_temp.u('a1'), 'helper'), 'available', 'help is reserved only as itself');

select pg_temp.nobody();
select throws_ok($$ select public.check_username('ali') $$, '42501', 'Sign in first',
  'checking a name needs an account');

-- Choosing the first name ------------------------------------------------------------------

select is((select username from pg_temp.profile(pg_temp.u('c1'))), null, 'an account starts without a name');

select is(pg_temp.choose(pg_temp.u('a1'), ' Ali.One ', '00000000-0000-4000-8000-00000000a001'), 'ali.one',
  'the first name is chosen, kept in lowercase');
select is(pg_temp.name_of(pg_temp.u('a1')), 'ali.one', 'the profile shows it');
select is((select username_changed_at from public.profiles where id = pg_temp.u('a1')), null,
  'choosing the first name is not a change');
select is(pg_temp.changes(pg_temp.u('a1')), '->ali.one', 'the choice is recorded');
select is(pg_temp.choose(pg_temp.u('a1'), 'ali.other', '00000000-0000-4000-8000-00000000a001'), 'ali.one',
  'the same request again answers the same, and changes nothing');
select is(pg_temp.changes(pg_temp.u('a1')), '->ali.one', 'nothing more is recorded');
select throws_ok(
  $$ select pg_temp.choose(pg_temp.u('b1'), 'bee', '00000000-0000-4000-8000-00000000a001') $$,
  '22023', 'This request id was used by another account',
  'another account cannot reuse a request id'
);
select throws_ok($$ select pg_temp.choose(pg_temp.u('b1'), 'bee', null) $$, '22023', 'A request id is needed',
  'a request id is needed');

select is(pg_temp.check(pg_temp.u('b1'), 'ALI.ONE'), 'taken', 'the name is taken for everyone else');
select is(pg_temp.check(pg_temp.u('a1'), 'ali.one'), 'yours', 'and its holder sees it as theirs');
select throws_ok($$ select pg_temp.choose(pg_temp.u('b1'), 'Ali.One') $$, 'PT409', 'This username cannot be used',
  'nobody else can take it');
select is(pg_temp.hint($$ select pg_temp.choose(pg_temp.u('b1'), 'ali.one') $$), 'taken',
  'the refusal says the name is taken');
select throws_ok($$ select pg_temp.choose(pg_temp.u('b1'), 'Admin') $$, 'PT409', 'This username cannot be used',
  'a reserved name cannot be chosen');
select is(pg_temp.hint($$ select pg_temp.choose(pg_temp.u('b1'), 'Admin') $$), 'reserved',
  'the refusal says the name is reserved');
select throws_ok($$ select pg_temp.choose(pg_temp.u('b1'), 'a') $$, '22023',
  'A username has 3 to 20 lowercase letters, digits, _ or .', 'nor an invalid one');
select is(pg_temp.hint($$ select pg_temp.choose(pg_temp.u('b1'), 'a') $$), 'invalid',
  'the refusal says the name is not valid');
select is(pg_temp.name_of(pg_temp.u('b1')), null, 'refusals leave the account without a name');
select is(pg_temp.choose(pg_temp.u('b1'), 'bee'), 'bee', 'another free name is chosen');

-- Changing it --------------------------------------------------------------------------------

select is(pg_temp.choose(pg_temp.u('a1'), 'ali.one'), 'ali.one', 'choosing the name in use changes nothing');
select is(pg_temp.changes(pg_temp.u('a1')), '->ali.one', 'and records nothing');
select is(pg_temp.choose(pg_temp.u('a1'), 'ali.two'), 'ali.two', 'the first change comes at once');
select is(pg_temp.changes(pg_temp.u('a1')), '->ali.one,ali.one>ali.two', 'the change is recorded with the old name');
select ok((select username_changed_at > now() - interval '1 minute' from public.profiles where id = pg_temp.u('a1')),
  'the change starts the waiting period');
select is((select next_change_at - changed_at from pg_temp.profile(pg_temp.u('a1'))),
  interval '30 days', 'the account is told when it may change again');
select throws_ok($$ select pg_temp.choose(pg_temp.u('a1'), 'ali.three') $$, 'PT429', 'The username was changed recently',
  'a second change waits for the period');
select is(pg_temp.hint($$ select pg_temp.choose(pg_temp.u('a1'), 'ali.three') $$), 'too_soon',
  'the refusal says it is too soon');
update public.profiles set username_changed_at = now() - interval '30 days' + interval '1 minute'
where id = pg_temp.u('a1');
select is(pg_temp.hint($$ select pg_temp.choose(pg_temp.u('a1'), 'ali.three') $$), 'too_soon',
  'still too soon a minute before the period ends');
select is(pg_temp.name_of(pg_temp.u('a1')), 'ali.two', 'and the name stays');
select is(pg_temp.check(pg_temp.u('b1'), 'ali.one'), 'taken', 'the old name stays its holder''s for good');
select throws_ok($$ select pg_temp.choose(pg_temp.u('b1'), 'ali.one') $$, 'PT409', 'This username cannot be used',
  'so nobody else can take it after the change');

update public.profiles set username_changed_at = now() - interval '30 days' - interval '1 second'
where id = pg_temp.u('a1');
select is(pg_temp.choose(pg_temp.u('a1'), 'ali.one'), 'ali.one', 'after the period the holder can go back to an old name');
select is((select count(*)::integer from public.username_claims where user_id = pg_temp.u('a1')), 2,
  'going back claims nothing new');
select is(pg_temp.check(pg_temp.u('b1'), 'ali.two'), 'taken', 'and the name left behind stays held too');

-- The records hold -----------------------------------------------------------------------------

select throws_ok($$ update public.profiles set username = null where id = pg_temp.u('a1') $$, '23001',
  'A chosen username is never removed', 'a chosen name is never removed');
select throws_ok($$ update public.profiles set username = 'stolen' where id = pg_temp.u('b1') $$, '23503', null,
  'a profile can only use a name its account holds');
select throws_ok($$ update public.profiles set username = 'ali.two' where id = pg_temp.u('b1') $$, '23503', null,
  'not even one another account holds');
select throws_ok($$ update public.username_claims set user_id = pg_temp.u('b1') where username = 'ali.two' $$, '23001',
  'username_claims rows never change', 'a claim never moves to another account');
select throws_ok($$ delete from public.username_claims where username = 'ali.two' $$, '23001',
  'username_claims rows never change', 'nor is it removed');
select throws_ok($$ delete from public.username_changes $$, '23001',
  'username_changes rows never change', 'the history is never removed');
select throws_ok($$ truncate public.username_changes cascade $$, '23001',
  'username_changes rows never change', 'nor emptied');

-- Pictures -----------------------------------------------------------------------------------

select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'p1')), 'a WebP picture in one''s own folder');
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'p1', 'jpg')), 'or a JPEG one');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'p1', 'png')), 'not a PNG');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('b1'), 'p1')), 'not in another account''s folder');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.u('a1')::text || '/x/' || md5('p')::uuid::text || '.webp'),
  'not in a folder inside it');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.u('a1')::text || '/me.webp'), 'not under a chosen name');

select pg_temp.upload(pg_temp.u('a1'), 'n' || i) from generate_series(1, 19) i;
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'last')), 'nineteen pictures today, one more allowed');
select pg_temp.upload(pg_temp.u('a1'), 'n20');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'last')), 'twenty a day at most');
select ok(pg_temp.can_upload(pg_temp.u('b1'), pg_temp.picture(pg_temp.u('b1'), 'p1')), 'counted for each account alone');

select throws_ok(format($$ select pg_temp.set_avatar(%L, %L) $$, pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'never')),
  '22023', 'The picture was not found', 'a picture that was not uploaded cannot be set');
select pg_temp.upload(pg_temp.u('b1'), 'theirs');
select throws_ok(format($$ select pg_temp.set_avatar(%L, %L) $$, pg_temp.u('a1'), pg_temp.picture(pg_temp.u('b1'), 'theirs')),
  '22023', 'The picture was not found', 'nor another account''s picture');
select lives_ok(format($$ select pg_temp.set_avatar(%L, %L) $$, pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'n1')),
  'an uploaded picture is set');
select is((select avatar_path from pg_temp.profile(pg_temp.u('a1'))),
  pg_temp.picture(pg_temp.u('a1'), 'n1'), 'and the profile shows it');
select ok(not pg_temp.can_remove(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'n1')), 'the picture in use cannot be removed');
select ok(pg_temp.can_remove(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'n2')), 'an old one can');
select ok(not pg_temp.can_remove(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('b1'), 'theirs')), 'never another account''s');
select throws_ok(format($$ update public.profiles set avatar_path = %L where id = %L $$,
  pg_temp.picture(pg_temp.u('b1'), 'theirs'), pg_temp.u('a1')), '23514', null,
  'a profile''s picture is always in its own folder');
select lives_ok(format($$ select pg_temp.set_avatar(%L, null) $$, pg_temp.u('a1')), 'the picture is taken off');
select ok(pg_temp.can_remove(pg_temp.u('a1'), pg_temp.picture(pg_temp.u('a1'), 'n1')), 'and can then be removed');

select * from finish();

rollback;
