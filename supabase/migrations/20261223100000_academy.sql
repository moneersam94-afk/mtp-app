-- Redesign step 8a: the academy, without quizzes or certificates (8b) and without notes,
-- questions, live sessions or demo tasks (8c). Decisions approved by the owner (2026-12-10):
--  1. Path > course > unit > lesson, every text in Arabic and English.
--  2. A lesson has a video given by link (the player accepts any host; the host is decided
--     later), a written summary and links to download. Nothing is uploaded yet.
--  3. A path opens with the subscriber's level, or by finishing the path the admin names
--     before it, whichever comes first. A path, course or lesson can be published at a set
--     time. Courses and lessons inside an open path are all open.
--  4. Content comes from the owner: the migration creates no lesson.
--  5. Finished lessons count in a new challenge task, "finish N lessons".
-- Content is not money: no fresh two-factor code, but every admin change carries a request
-- id and is written to the audit log.

insert into public.permissions (key, description) values
  ('academy.manage', 'Create, change, publish and order the academy''s paths, courses, units and lessons.');

-- Levels in order, for "this path opens at Silver".
create function private.level_rank(p_level text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.array_position(array['bronze', 'silver', 'gold', 'platinum', 'diamond'], p_level)
$$;

create table public.academy_paths (
  id bigint generated always as identity primary key,
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 120),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 120),
  description_ar text not null default '' check (pg_catalog.char_length(description_ar) <= 1000),
  description_en text not null default '' check (pg_catalog.char_length(description_en) <= 1000),
  position integer not null,
  -- Null: open to every subscriber. Otherwise the level that opens it.
  unlock_level text check (unlock_level in ('silver', 'gold', 'platinum', 'diamond')),
  -- Finishing this path opens it too.
  unlock_after_path bigint references public.academy_paths (id),
  -- Null: a draft. In the future: scheduled.
  published_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (unlock_after_path is distinct from id)
);
alter table public.academy_paths enable row level security;

create table public.academy_courses (
  id bigint generated always as identity primary key,
  path_id bigint not null references public.academy_paths (id),
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 120),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 120),
  description_ar text not null default '' check (pg_catalog.char_length(description_ar) <= 1000),
  description_en text not null default '' check (pg_catalog.char_length(description_en) <= 1000),
  position integer not null,
  published_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.academy_courses enable row level security;
create index academy_courses_path on public.academy_courses (path_id, position);

-- A unit only groups lessons: it is shown when its course is.
create table public.academy_units (
  id bigint generated always as identity primary key,
  course_id bigint not null references public.academy_courses (id),
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 120),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 120),
  position integer not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.academy_units enable row level security;
create index academy_units_course on public.academy_units (course_id, position);

create table public.academy_lessons (
  id bigint generated always as identity primary key,
  unit_id bigint not null references public.academy_units (id),
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 120),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 120),
  -- Plain text: paragraphs are kept, nothing is read as markup.
  summary_ar text not null default '' check (pg_catalog.char_length(summary_ar) <= 10000),
  summary_en text not null default '' check (pg_catalog.char_length(summary_en) <= 10000),
  -- An https link to the video. Any host: the player decides how to show it.
  video_url text check (video_url ~ '^https://[^\s<>"'']{4,500}$'),
  duration_minutes integer check (duration_minutes between 1 and 600),
  -- Links to download: [{title_ar, title_en, url}], at most ten, checked when saved.
  links jsonb not null default '[]' check (pg_catalog.jsonb_typeof(links) = 'array'
    and pg_catalog.jsonb_array_length(links) <= 10),
  position integer not null,
  published_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.academy_lessons enable row level security;
create index academy_lessons_unit on public.academy_lessons (unit_id, position);

-- Where each subscriber is in each lesson.
create table public.academy_progress (
  user_id uuid not null references auth.users (id),
  lesson_id bigint not null references public.academy_lessons (id),
  -- Where the video stopped, for players that report it.
  position_seconds integer not null default 0 check (position_seconds between 0 and 86400),
  completed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, lesson_id)
);
alter table public.academy_progress enable row level security;
create index academy_progress_completed on public.academy_progress (user_id, completed_at)
  where completed_at is not null;

-- Every admin request, once: a repeated request changes nothing.
create table public.academy_actions (
  request_id uuid primary key,
  kind text not null check (kind in ('path', 'course', 'unit', 'lesson')),
  item_id bigint not null,
  action text not null check (action in ('save', 'publish', 'unpublish', 'move_up', 'move_down', 'delete')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.academy_actions enable row level security;

-- Reading ---------------------------------------------------------------------------------

create function private.academy_published(p_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_at is not null and p_at <= pg_catalog.now()
$$;

-- Lessons a subscriber can see in a path: the path, course and lesson are published.
create function private.academy_path_lessons(p_path bigint)
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.academy_courses c
  join public.academy_units u on u.course_id = c.id
  join public.academy_lessons l on l.unit_id = u.id
  where c.path_id = p_path and private.academy_published(c.published_at)
    and private.academy_published(l.published_at)
$$;

-- Whether a subscriber finished every published lesson of a path (and it has one).
create function private.academy_path_finished(p_user uuid, p_path bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.academy_path_lessons(p_path))
    and not exists (
      select 1 from private.academy_path_lessons(p_path) l(id)
      where not exists (select 1 from public.academy_progress g
        where g.user_id = p_user and g.lesson_id = l.id and g.completed_at is not null))
$$;

-- Whether a path is open to a subscriber: it has no condition, or the subscriber reached
-- its level, or finished the path before it.
create function private.academy_path_open(p_user uuid, p_path public.academy_paths)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_path.unlock_level is null and p_path.unlock_after_path is null)
    or (p_path.unlock_level is not null
      and private.level_rank(private.user_level(p_user)) >= private.level_rank(p_path.unlock_level))
    or (p_path.unlock_after_path is not null
      and private.academy_path_finished(p_user, p_path.unlock_after_path))
$$;

-- The lesson's course and path, when everything above it is published.
create function private.academy_lesson_place(p_lesson bigint)
returns table (lesson_row public.academy_lessons, course_row public.academy_courses, path_row public.academy_paths)
language sql
stable
security definer
set search_path = ''
as $$
  select l, c, p
  from public.academy_lessons l
  join public.academy_units u on u.id = l.unit_id
  join public.academy_courses c on c.id = u.course_id
  join public.academy_paths p on p.id = c.path_id
  where l.id = p_lesson and private.academy_published(l.published_at)
    and private.academy_published(c.published_at) and private.academy_published(p.published_at)
$$;

create function private.academy_lesson_count(p_user uuid, p_course bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'lessons', pg_catalog.count(l.id),
    'done', pg_catalog.count(g.completed_at),
    'minutes', coalesce(pg_catalog.sum(l.duration_minutes), 0))
  from public.academy_units u
  join public.academy_lessons l on l.unit_id = u.id and private.academy_published(l.published_at)
  left join public.academy_progress g on g.lesson_id = l.id and g.user_id = p_user
    and g.completed_at is not null
  where u.course_id = p_course
$$;

-- The caller's academy: published paths in order, each with its courses and progress.
create function public.get_academy()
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
        'courses', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en,
            'description_ar', c.description_ar, 'description_en', c.description_en)
            || private.academy_lesson_count(me, c.id) order by c.position, c.id)
          from public.academy_courses c
          where c.path_id = p.id and private.academy_published(c.published_at)), '[]'::jsonb))
        order by p.position, p.id)
      from public.academy_paths p where private.academy_published(p.published_at)), '[]'::jsonb));
end;
$$;

-- One published course: its path, whether it is open, and its units with their lessons.
create function public.get_academy_course(p_course_id bigint)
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
    'units', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', u.id, 'title_ar', u.title_ar, 'title_en', u.title_en,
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

-- One lesson, when its path is open to the caller, with the lessons before and after it in
-- the course.
create function public.get_academy_lesson(p_lesson_id bigint)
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

  return pg_catalog.jsonb_build_object(
    'id', l.id, 'title_ar', l.title_ar, 'title_en', l.title_en,
    'summary_ar', l.summary_ar, 'summary_en', l.summary_en,
    'video_url', l.video_url, 'minutes', l.duration_minutes, 'links', l.links,
    'course', pg_catalog.jsonb_build_object('id', c.id, 'title_ar', c.title_ar, 'title_en', c.title_en),
    'path', pg_catalog.jsonb_build_object('id', p.id, 'title_ar', p.title_ar, 'title_en', p.title_en),
    'number', idx, 'count', pg_catalog.cardinality(ordered),
    'previous', ordered[idx - 1], 'next', ordered[idx + 1],
    'position_seconds', coalesce(g.position_seconds, 0), 'completed_at', g.completed_at);
end;
$$;

-- Keeps where the video stopped and, once, that the lesson is finished. Finishing is never
-- undone.
create function public.save_lesson_progress(p_lesson_id bigint, p_position_seconds integer, p_completed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  p public.academy_paths;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  p := (select x.path_row from private.academy_lesson_place(p_lesson_id) x);
  if p.id is null then
    raise exception 'No such lesson' using errcode = 'no_data_found';
  end if;
  if not private.academy_path_open(me, p) then
    raise exception 'This path is not open to you yet' using errcode = 'insufficient_privilege',
      hint = 'locked';
  end if;
  if p_position_seconds is null or p_position_seconds not between 0 and 86400 then
    raise exception 'The position is not valid' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.academy_progress (user_id, lesson_id, position_seconds, completed_at)
  values (me, p_lesson_id, p_position_seconds, case when p_completed then pg_catalog.now() end)
  on conflict (user_id, lesson_id) do update set
    position_seconds = excluded.position_seconds,
    completed_at = coalesce(public.academy_progress.completed_at, excluded.completed_at),
    updated_at = pg_catalog.now();
end;
$$;

-- The admin --------------------------------------------------------------------------------

-- Whether a request was already applied; an id reused for something else is refused.
create function private.academy_action_seen(p_request_id uuid, p_kind text, p_id bigint, p_action text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.academy_actions;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.academy_actions where request_id = p_request_id;
  if not found then
    return false;
  end if;
  if seen.action <> p_action or seen.kind <> p_kind or (p_id is not null and seen.item_id <> p_id) then
    raise exception 'This request id was already used for another action'
      using errcode = 'invalid_parameter_value';
  end if;
  return true;
end;
$$;

create function private.academy_item_json(p_kind text, p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case p_kind
    when 'path' then (select pg_catalog.to_jsonb(x) from public.academy_paths x where x.id = p_id)
    when 'course' then (select pg_catalog.to_jsonb(x) from public.academy_courses x where x.id = p_id)
    when 'unit' then (select pg_catalog.to_jsonb(x) from public.academy_units x where x.id = p_id)
    when 'lesson' then (select pg_catalog.to_jsonb(x) from public.academy_lessons x where x.id = p_id)
  end
$$;

-- The links of a lesson, checked: a title in each language and an https address.
create function private.academy_links(p_links jsonb)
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
      or coalesce(link ->> 'url', '') !~ '^https://[^\s<>"'']{4,500}$' then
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

-- Creates an item (p_id null, under p_parent_id) or changes one. Returns its id.
create function public.admin_save_academy_item(
  p_kind text, p_id bigint, p_parent_id bigint, p_item jsonb, p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved_id bigint;
  before jsonb;
  next_position integer;
  after_path bigint;
begin
  if p_kind is null or p_kind not in ('path', 'course', 'unit', 'lesson') then
    raise exception 'Unknown kind' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, p_kind, p_id, 'save') then
    return (select item_id from public.academy_actions where request_id = p_request_id);
  end if;
  if p_id is not null then
    before := private.academy_item_json(p_kind, p_id);
    if before is null then
      raise exception 'No such item' using errcode = 'no_data_found';
    end if;
  elsif p_kind <> 'path' and p_parent_id is null then
    raise exception 'The item needs a parent' using errcode = 'invalid_parameter_value';
  end if;

  begin
    after_path := nullif(p_item ->> 'unlock_after_path', '')::bigint;
    if p_kind = 'path' then
      if after_path is not null and not exists (select 1 from public.academy_paths where id = after_path) then
        raise exception 'No such path to follow' using errcode = 'invalid_parameter_value';
      end if;
      if p_id is null then
        select coalesce(pg_catalog.max(position), 0) + 1 into next_position from public.academy_paths;
        insert into public.academy_paths (title_ar, title_en, description_ar, description_en, position,
          unlock_level, unlock_after_path)
        values (pg_catalog.btrim(p_item ->> 'title_ar'), pg_catalog.btrim(p_item ->> 'title_en'),
          coalesce(pg_catalog.btrim(p_item ->> 'description_ar'), ''),
          coalesce(pg_catalog.btrim(p_item ->> 'description_en'), ''), next_position,
          nullif(p_item ->> 'unlock_level', ''), after_path)
        returning id into saved_id;
      else
        update public.academy_paths set
          title_ar = pg_catalog.btrim(p_item ->> 'title_ar'), title_en = pg_catalog.btrim(p_item ->> 'title_en'),
          description_ar = coalesce(pg_catalog.btrim(p_item ->> 'description_ar'), ''),
          description_en = coalesce(pg_catalog.btrim(p_item ->> 'description_en'), ''),
          unlock_level = nullif(p_item ->> 'unlock_level', ''), unlock_after_path = after_path,
          updated_at = pg_catalog.now()
        where id = p_id returning id into saved_id;
      end if;
    elsif p_kind = 'course' then
      if p_id is null then
        if not exists (select 1 from public.academy_paths where id = p_parent_id) then
          raise exception 'No such path' using errcode = 'no_data_found';
        end if;
        select coalesce(pg_catalog.max(position), 0) + 1 into next_position
        from public.academy_courses where path_id = p_parent_id;
        insert into public.academy_courses (path_id, title_ar, title_en, description_ar, description_en, position)
        values (p_parent_id, pg_catalog.btrim(p_item ->> 'title_ar'), pg_catalog.btrim(p_item ->> 'title_en'),
          coalesce(pg_catalog.btrim(p_item ->> 'description_ar'), ''),
          coalesce(pg_catalog.btrim(p_item ->> 'description_en'), ''), next_position)
        returning id into saved_id;
      else
        update public.academy_courses set
          title_ar = pg_catalog.btrim(p_item ->> 'title_ar'), title_en = pg_catalog.btrim(p_item ->> 'title_en'),
          description_ar = coalesce(pg_catalog.btrim(p_item ->> 'description_ar'), ''),
          description_en = coalesce(pg_catalog.btrim(p_item ->> 'description_en'), ''),
          updated_at = pg_catalog.now()
        where id = p_id returning id into saved_id;
      end if;
    elsif p_kind = 'unit' then
      if p_id is null then
        if not exists (select 1 from public.academy_courses where id = p_parent_id) then
          raise exception 'No such course' using errcode = 'no_data_found';
        end if;
        select coalesce(pg_catalog.max(position), 0) + 1 into next_position
        from public.academy_units where course_id = p_parent_id;
        insert into public.academy_units (course_id, title_ar, title_en, position)
        values (p_parent_id, pg_catalog.btrim(p_item ->> 'title_ar'), pg_catalog.btrim(p_item ->> 'title_en'),
          next_position)
        returning id into saved_id;
      else
        update public.academy_units set
          title_ar = pg_catalog.btrim(p_item ->> 'title_ar'), title_en = pg_catalog.btrim(p_item ->> 'title_en'),
          updated_at = pg_catalog.now()
        where id = p_id returning id into saved_id;
      end if;
    else
      if p_id is null then
        if not exists (select 1 from public.academy_units where id = p_parent_id) then
          raise exception 'No such unit' using errcode = 'no_data_found';
        end if;
        select coalesce(pg_catalog.max(position), 0) + 1 into next_position
        from public.academy_lessons where unit_id = p_parent_id;
        insert into public.academy_lessons (unit_id, title_ar, title_en, summary_ar, summary_en, video_url,
          duration_minutes, links, position)
        values (p_parent_id, pg_catalog.btrim(p_item ->> 'title_ar'), pg_catalog.btrim(p_item ->> 'title_en'),
          coalesce(pg_catalog.btrim(p_item ->> 'summary_ar'), ''), coalesce(pg_catalog.btrim(p_item ->> 'summary_en'), ''),
          nullif(pg_catalog.btrim(p_item ->> 'video_url'), ''), nullif(p_item ->> 'duration_minutes', '')::integer,
          private.academy_links(p_item -> 'links'), next_position)
        returning id into saved_id;
      else
        update public.academy_lessons set
          title_ar = pg_catalog.btrim(p_item ->> 'title_ar'), title_en = pg_catalog.btrim(p_item ->> 'title_en'),
          summary_ar = coalesce(pg_catalog.btrim(p_item ->> 'summary_ar'), ''),
          summary_en = coalesce(pg_catalog.btrim(p_item ->> 'summary_en'), ''),
          video_url = nullif(pg_catalog.btrim(p_item ->> 'video_url'), ''),
          duration_minutes = nullif(p_item ->> 'duration_minutes', '')::integer,
          links = private.academy_links(p_item -> 'links'),
          updated_at = pg_catalog.now()
        where id = p_id returning id into saved_id;
      end if;
    end if;
  exception
    when check_violation or not_null_violation or foreign_key_violation
      or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'The item is not valid: %', sqlerrm using errcode = 'invalid_parameter_value';
  end;

  -- A path cannot wait for itself through others.
  if p_kind = 'path' and exists (
    with recursive chain(id, depth) as (
      select unlock_after_path, 1 from public.academy_paths where id = saved_id
      union all
      select p.unlock_after_path, chain.depth + 1 from public.academy_paths p
      join chain on p.id = chain.id where chain.depth < 50)
    select 1 from chain where id = saved_id) then
    raise exception 'The paths would wait for each other in a circle' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, p_kind, saved_id, 'save', me);
  perform private.audit('academy.' || p_kind || case when p_id is null then '.create' else '.update' end,
    'academy_' || p_kind, saved_id::text, before, private.academy_item_json(p_kind, saved_id), null);
  return saved_id;
end;
$$;

-- Publishes (now or at a set time), unpublishes, moves up or down among its siblings, or
-- deletes an item that has nothing under it and no subscriber progress.
create function public.admin_academy_action(
  p_kind text, p_id bigint, p_action text, p_publish_at timestamptz, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before jsonb;
  tbl text;
  parent_col text;
  parent_id bigint;
  my_position integer;
  other_id bigint;
  other_position integer;
begin
  if p_kind is null or p_kind not in ('path', 'course', 'unit', 'lesson') then
    raise exception 'Unknown kind' using errcode = 'invalid_parameter_value';
  end if;
  if p_action is null or p_action not in ('publish', 'unpublish', 'move_up', 'move_down', 'delete') then
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  if p_kind = 'unit' and p_action in ('publish', 'unpublish') then
    raise exception 'A unit is shown with its course' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('academy.manage');
  if private.academy_action_seen(p_request_id, p_kind, p_id, p_action) then
    return;
  end if;
  before := private.academy_item_json(p_kind, p_id);
  if before is null then
    raise exception 'No such item' using errcode = 'no_data_found';
  end if;

  tbl := case p_kind when 'path' then 'academy_paths' when 'course' then 'academy_courses'
    when 'unit' then 'academy_units' else 'academy_lessons' end;
  parent_col := case p_kind when 'course' then 'path_id' when 'unit' then 'course_id'
    when 'lesson' then 'unit_id' end;
  parent_id := case when parent_col is not null then (before ->> parent_col)::bigint end;
  my_position := (before ->> 'position')::integer;

  if p_action = 'publish' then
    if p_publish_at is not null and p_publish_at < pg_catalog.now() - interval '1 minute' then
      raise exception 'A publish time cannot be in the past' using errcode = 'invalid_parameter_value';
    end if;
    execute pg_catalog.format('update public.%I set published_at = $1, updated_at = now() where id = $2', tbl)
      using coalesce(p_publish_at, pg_catalog.now()), p_id;
  elsif p_action = 'unpublish' then
    execute pg_catalog.format('update public.%I set published_at = null, updated_at = now() where id = $1', tbl)
      using p_id;
  elsif p_action in ('move_up', 'move_down') then
    -- Swap places with the neighbour, under the same parent.
    execute pg_catalog.format(
      'select id, position from public.%I where %s and position %s $1 order by position %s, id limit 1 for update',
      tbl, case when parent_col is null then 'true' else pg_catalog.format('%I = %s', parent_col, parent_id) end,
      case p_action when 'move_up' then '<' else '>' end,
      case p_action when 'move_up' then 'desc' else 'asc' end)
      into other_id, other_position using my_position;
    if other_id is null then
      raise exception 'The item is already at the %', case p_action when 'move_up' then 'top' else 'bottom' end
        using errcode = 'PT409';
    end if;
    execute pg_catalog.format('update public.%I set position = $1, updated_at = now() where id = $2', tbl)
      using other_position, p_id;
    execute pg_catalog.format('update public.%I set position = $1, updated_at = now() where id = $2', tbl)
      using my_position, other_id;
  else
    if (p_kind = 'path' and (exists (select 1 from public.academy_courses where path_id = p_id)
          or exists (select 1 from public.academy_paths where unlock_after_path = p_id)))
      or (p_kind = 'course' and exists (select 1 from public.academy_units where course_id = p_id))
      or (p_kind = 'unit' and exists (select 1 from public.academy_lessons where unit_id = p_id))
      or (p_kind = 'lesson' and exists (select 1 from public.academy_progress where lesson_id = p_id)) then
      raise exception 'Only an item with nothing under it and no progress can be deleted'
        using errcode = 'PT409';
    end if;
    execute pg_catalog.format('delete from public.%I where id = $1', tbl) using p_id;
  end if;

  insert into public.academy_actions (request_id, kind, item_id, action, created_by)
  values (p_request_id, p_kind, p_id, p_action, auth.uid());
  perform private.audit('academy.' || p_kind || '.' || p_action, 'academy_' || p_kind, p_id::text,
    before, private.academy_item_json(p_kind, p_id), null);
end;
$$;

-- The whole academy as the admin edits it, drafts included, with how many subscribers
-- finished each lesson.
create function public.admin_academy_tree()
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
          'units', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(u) || pg_catalog.jsonb_build_object(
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

-- Challenges: "finish N lessons" -------------------------------------------------------------

alter table public.challenge_tasks drop constraint challenge_tasks_template_check;
alter table public.challenge_tasks add constraint challenge_tasks_template_check check (template in
  ('kyc_approved', 'two_factor_on', 'auto_participation_on', 'invite_active', 'lessons_completed'));
alter table public.challenge_tasks drop constraint challenge_tasks_check;
alter table public.challenge_tasks add constraint challenge_tasks_check
  check (template in ('invite_active', 'lessons_completed') or target = 1);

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
    else 0
  end
$$;

-- Grants -----------------------------------------------------------------------------------

revoke all on function private.level_rank(text) from public, anon, authenticated, service_role;
revoke all on function private.academy_published(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.academy_path_lessons(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_path_finished(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_path_open(uuid, public.academy_paths) from public, anon, authenticated, service_role;
revoke all on function private.academy_lesson_place(bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_lesson_count(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_action_seen(uuid, text, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.academy_item_json(text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.academy_links(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.challenge_task_progress(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.get_academy() from public, anon, authenticated, service_role;
revoke all on function public.get_academy_course(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_academy_lesson(bigint) from public, anon, authenticated, service_role;
revoke all on function public.save_lesson_progress(bigint, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_academy_item(text, bigint, bigint, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_academy_action(text, bigint, text, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_academy_tree() from public, anon, authenticated, service_role;
grant execute on function public.get_academy() to authenticated;
grant execute on function public.get_academy_course(bigint) to authenticated;
grant execute on function public.get_academy_lesson(bigint) to authenticated;
grant execute on function public.save_lesson_progress(bigint, integer, boolean) to authenticated;
grant execute on function public.admin_save_academy_item(text, bigint, bigint, jsonb, uuid) to authenticated;
grant execute on function public.admin_academy_action(text, bigint, text, timestamptz, uuid) to authenticated;
grant execute on function public.admin_academy_tree() to authenticated;
