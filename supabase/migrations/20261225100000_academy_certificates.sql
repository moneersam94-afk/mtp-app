-- Redesign step 8b-2: academy certificates, their public check, and paths that stay finished.
-- Decisions approved by the owner (2026-12-10):
--  1. The subscriber claims the certificate and chooses the name on it: the username (the
--     default) or the name their identity check approved. No real name is public without
--     that choice, and the choice is final.
--  2. A path is finished when every lesson, every unit quiz and every course final in it is
--     done. The first time that happens is recorded, and a finished path stays finished: an
--     added lesson or quiz neither closes the next path again nor takes the certificate away.
--  3. Anyone with a certificate's code can check it: the name, the path and the date, nothing
--     else.

-- Paths that stay finished ---------------------------------------------------------------

create table public.academy_path_completions (
  user_id uuid not null references public.profiles (id),
  path_id bigint not null references public.academy_paths (id),
  completed_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, path_id)
);
alter table public.academy_path_completions enable row level security;
create index academy_path_completions_path on public.academy_path_completions (path_id);
revoke all on table public.academy_path_completions from public, anon, authenticated, service_role;

-- Whether a subscriber has done everything a path holds right now (the 8b-1 rule).
create function private.academy_path_finished_now(p_user uuid, p_path bigint)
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

-- Finished once, finished for good. Everything that reads "finished" (the next path's lock,
-- the academy's marks and the certificate) goes through here.
create or replace function private.academy_path_finished(p_user uuid, p_path bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.academy_path_completions
      where user_id = p_user and path_id = p_path)
    or private.academy_path_finished_now(p_user, p_path)
$$;

-- Records the first finish of a path, if the subscriber just reached it.
create function private.academy_record_completion(p_user uuid, p_path bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_path is null or exists (select 1 from public.academy_path_completions
      where user_id = p_user and path_id = p_path) then
    return;
  end if;
  if private.academy_path_finished_now(p_user, p_path) then
    insert into public.academy_path_completions (user_id, path_id) values (p_user, p_path)
    on conflict do nothing;
  end if;
end;
$$;

-- A finished lesson and a passed quiz are the two moments a path can become finished.
create function private.academy_lesson_finished()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.completed_at is not null then
    perform private.academy_record_completion(new.user_id, (
      select c.path_id from public.academy_lessons l
      join public.academy_units u on u.id = l.unit_id
      join public.academy_courses c on c.id = u.course_id
      where l.id = new.lesson_id));
  end if;
  return null;
end;
$$;

create trigger record_completion after insert or update of completed_at on public.academy_progress
  for each row execute function private.academy_lesson_finished();

create function private.academy_quiz_passed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.passed then
    perform private.academy_record_completion(new.user_id, (
      select c.path_id from public.academy_quizzes z
      left join public.academy_units u on u.id = z.unit_id
      join public.academy_courses c on c.id = coalesce(z.course_id, u.course_id)
      where z.id = new.quiz_id));
  end if;
  return null;
end;
$$;

create trigger record_completion after update of passed on public.academy_quiz_attempts
  for each row execute function private.academy_quiz_passed();

-- Subscribers who already finished a path before this step keep it.
insert into public.academy_path_completions (user_id, path_id)
select distinct g.user_id, c.path_id
from public.academy_progress g
join public.academy_lessons l on l.id = g.lesson_id
join public.academy_units u on u.id = l.unit_id
join public.academy_courses c on c.id = u.course_id
where g.completed_at is not null and private.academy_path_finished_now(g.user_id, c.path_id)
on conflict do nothing;

-- Certificates -----------------------------------------------------------------------------

-- One per subscriber and path. The path's title is kept as it was, so a renamed path does not
-- change a certificate already shared.
create table public.academy_certificates (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$'),
  user_id uuid not null references public.profiles (id),
  path_id bigint not null references public.academy_paths (id),
  name text not null check (pg_catalog.char_length(name) between 2 and 100),
  name_kind text not null check (name_kind in ('username', 'verified')),
  path_title_ar text not null,
  path_title_en text not null,
  issued_at timestamptz not null default pg_catalog.now(),
  unique (user_id, path_id)
);
alter table public.academy_certificates enable row level security;
create index academy_certificates_path on public.academy_certificates (path_id);
revoke all on table public.academy_certificates from public, anon, authenticated, service_role;

-- A certificate does not change once issued.
create function private.academy_certificate_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'A certificate cannot be changed or deleted' using errcode = 'PT409';
end;
$$;

create trigger guard before update or delete on public.academy_certificates
  for each row execute function private.academy_certificate_guard();

-- Ten characters without look-alikes (no 0, 1, I, L or O), each equally likely, in the same
-- way as referral codes: one random byte each, bytes from 248 up skipped.
create function private.new_certificate_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  code text := '';
  random_bytes bytea;
  byte_index integer;
  random_value integer;
begin
  while pg_catalog.length(code) < 10 loop
    random_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    foreach byte_index in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15] loop
      random_value := pg_catalog.get_byte(random_bytes, byte_index);
      if random_value < 248 and pg_catalog.length(code) < 10 then
        code := code || pg_catalog.substr(alphabet, random_value % 31 + 1, 1);
      end if;
    end loop;
  end loop;
  return code;
end;
$$;

-- The name the identity check approved, if there is one.
create function private.verified_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select k.full_name from public.kyc_submissions k
  where k.user_id = p_user and k.status = 'approved'
  order by k.reviewed_at desc nulls last, k.id desc
  limit 1
$$;

create function private.academy_certificate_json(c public.academy_certificates)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('code', c.code, 'name', c.name, 'name_kind', c.name_kind,
    'path_title_ar', c.path_title_ar, 'path_title_en', c.path_title_en, 'issued_at', c.issued_at)
$$;

-- The subscriber's certificates and the finished paths still waiting for one, with what is
-- needed to claim and share: the two names to choose from and the invitation code.
create function public.get_my_academy_certificates()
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
  return (
    select pg_catalog.jsonb_build_object(
      'username', p.username,
      'verified_name', private.verified_name(me),
      'referral_code', p.referral_code,
      'paths', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', a.id, 'title_ar', a.title_ar, 'title_en', a.title_en,
            'certificate', (select private.academy_certificate_json(c) from public.academy_certificates c
              where c.user_id = me and c.path_id = a.id))
          order by a.position, a.id)
        from public.academy_paths a
        where exists (select 1 from public.academy_certificates c where c.user_id = me and c.path_id = a.id)
          or (private.academy_published(a.published_at) and private.academy_path_finished(me, a.id))
      ), '[]'::jsonb))
    from public.profiles p
    where p.id = me
  );
end;
$$;

-- Issues the certificate of a finished path with the chosen name, and returns its code.
-- Claiming again returns the same certificate.
create function public.claim_academy_certificate(p_path_id bigint, p_name_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  path_row public.academy_paths;
  chosen_name text;
  new_code text;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('academy_certificate:' || me::text), p_path_id::integer);
  select c.code into new_code from public.academy_certificates c
  where c.user_id = me and c.path_id = p_path_id;
  if new_code is not null then
    return new_code;
  end if;

  select * into path_row from public.academy_paths where id = p_path_id;
  if path_row.id is null or not private.academy_published(path_row.published_at) then
    raise exception 'No such path' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_finished(me, p_path_id) then
    raise exception 'Finish the path first' using errcode = 'PT409', hint = 'not_finished';
  end if;

  if p_name_kind = 'username' then
    select p.username into chosen_name from public.profiles p where p.id = me;
    if chosen_name is null then
      raise exception 'Choose a username first' using errcode = 'invalid_parameter_value', hint = 'no_username';
    end if;
  elsif p_name_kind = 'verified' then
    chosen_name := private.verified_name(me);
    if chosen_name is null then
      raise exception 'Verify your identity first' using errcode = 'invalid_parameter_value', hint = 'not_verified';
    end if;
  else
    raise exception 'Choose the username or the verified name' using errcode = 'invalid_parameter_value';
  end if;

  loop
    new_code := private.new_certificate_code();
    begin
      insert into public.academy_certificates (code, user_id, path_id, name, name_kind,
        path_title_ar, path_title_en)
      values (new_code, me, p_path_id, chosen_name, p_name_kind, path_row.title_ar, path_row.title_en);
      exit;
    exception when unique_violation then
      -- Another certificate drew the same code: draw again.
      null;
    end;
  end loop;
  return new_code;
end;
$$;

-- The public check of a certificate, by its code (dashes, spaces and case do not matter).
-- Null when there is no such certificate.
create function public.get_academy_certificate(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  clean text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
begin
  if clean !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$' then
    return null;
  end if;
  return (select private.academy_certificate_json(c) from public.academy_certificates c where c.code = clean);
end;
$$;

-- Privileges ------------------------------------------------------------------------------

revoke all on function private.academy_path_finished_now(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_path_finished(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_record_completion(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_lesson_finished() from public, anon, authenticated, service_role;
revoke all on function private.academy_quiz_passed() from public, anon, authenticated, service_role;
revoke all on function private.academy_certificate_guard() from public, anon, authenticated, service_role;
revoke all on function private.new_certificate_code() from public, anon, authenticated, service_role;
revoke all on function private.verified_name(uuid) from public, anon, authenticated, service_role;
revoke all on function private.academy_certificate_json(public.academy_certificates) from public, anon, authenticated, service_role;
revoke all on function public.get_my_academy_certificates() from public, anon, authenticated, service_role;
revoke all on function public.claim_academy_certificate(bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.get_academy_certificate(text) from public, anon, authenticated, service_role;

grant execute on function public.get_my_academy_certificates() to authenticated;
grant execute on function public.claim_academy_certificate(bigint, text) to authenticated;
-- The certificate check is public: a shared link opens without an account.
grant execute on function public.get_academy_certificate(text) to anon, authenticated;
