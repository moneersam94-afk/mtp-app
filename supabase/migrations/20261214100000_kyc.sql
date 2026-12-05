-- Task 1.9: identity verification (KYC), reviewed by hand. Decisions approved by the owner
-- (2026-12-05):
--  1. The user sends the front of the ID, its back (not for a passport) and a selfie holding
--     the ID. Passport, national ID card or driving licence. JPG, PNG, WebP or PDF (no PDF
--     for the selfie), 10 MB each.
--  2. The user types the full name as on the ID, the date of birth and the country of
--     residence.
--  3. Of the ID number only the last four characters and a keyed hash are kept. The same
--     number on another account is flagged to the admin, not refused.
--  4. At most kyc.daily_submissions submissions per UTC day (3), editable by the admin.
--  5. No two-factor code is needed to upload.
--  6. The files are in a private bucket. The user uploads but cannot read them back. The
--     admin opens a file through a signed link (10 minutes) only after asking for it here,
--     and every opening is recorded and audited.
--  7. Approving takes a fresh two-factor code. A rejection needs a reason, shown to the
--     user. An approval can be revoked (fresh code and reason), which stops withdrawals.
--  8. How long documents are kept, and deleting them, waits for the lawyer.
--
-- The life of a submission:
--   in_review -> approved -> revoked
--   in_review -> rejected
-- A user may send a new submission after a rejection or a revocation.

-- Settings ------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
) values
  ('kyc.daily_submissions', 'kyc', 'integer', 'count', 1, null, false, false,
    'How many identity submissions a user may send in one UTC day.');

insert into public.feature_requirements (feature, setting_key) values
  ('kyc', 'kyc.daily_submissions');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('kyc.daily_submissions', '"3"', pg_catalog.now(),
    'Approved by the owner with the task 1.9 plan (2026-12-05)', '3a0e5f0c-0000-4000-8000-000000000026');

insert into public.permissions (key, description) values
  ('kyc.review', 'Open identity documents and decide on them. Approving and revoking need a fresh two-factor code.');

-- Tables --------------------------------------------------------------------------------

-- The key of the ID number hash: drawn once, never leaves the database. A leaked list of
-- hashes cannot be checked against guessed numbers without it.
create table private.kyc_pepper (
  only_row boolean primary key default true check (only_row),
  pepper text not null
);
insert into private.kyc_pepper (pepper)
values (pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- Each identity submission and what was decided on it.
create table public.kyc_submissions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  request_id uuid not null unique,
  -- The folder of the files: <user>/<folder>/front|back|selfie.<ext>.
  folder uuid not null unique,
  document_type text not null check (document_type in ('passport', 'national_id', 'driving_licence')),
  full_name text not null check (char_length(full_name) between 2 and 100),
  birth_date date not null,
  country text not null check (country ~ '^[A-Z]{2}$'),
  id_number_last4 text not null check (id_number_last4 ~ '^[A-Z0-9]{4}$'),
  id_number_hash bytea not null check (octet_length(id_number_hash) = 32),
  status text not null default 'in_review' check (status in ('in_review', 'approved', 'rejected', 'revoked')),
  created_at timestamptz not null default pg_catalog.now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles (id),
  review_reason text,
  review_request_id uuid unique,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id),
  revoke_reason text,
  revoke_request_id uuid unique,
  check ((status = 'in_review') = (reviewed_at is null)),
  check (status <> 'rejected' or review_reason is not null),
  check ((status = 'revoked') = (revoked_at is not null)),
  check (status <> 'revoked' or revoke_reason is not null)
);
alter table public.kyc_submissions enable row level security;
create index kyc_submissions_user on public.kyc_submissions (user_id, created_at);
create index kyc_submissions_hash on public.kyc_submissions (id_number_hash);
-- One submission waiting, and one approval, per user at a time.
create unique index kyc_submissions_one_in_review on public.kyc_submissions (user_id) where status = 'in_review';
create unique index kyc_submissions_one_approved on public.kyc_submissions (user_id) where status = 'approved';

-- The files of a submission, found in storage when it was sent. Never changed.
create table public.kyc_documents (
  id bigint generated always as identity primary key,
  submission_id bigint not null references public.kyc_submissions (id),
  kind text not null check (kind in ('front', 'back', 'selfie')),
  object_path text not null unique,
  unique (submission_id, kind)
);
alter table public.kyc_documents enable row level security;

-- Every time an admin asked to open a file. The storage policy lets the admin sign a link
-- only for a minute after asking, so no file is opened without a row here.
create table public.kyc_document_views (
  id bigint generated always as identity primary key,
  document_id bigint not null references public.kyc_documents (id),
  viewer uuid not null references public.profiles (id),
  viewed_at timestamptz not null default pg_catalog.now()
);
alter table public.kyc_document_views enable row level security;
create index kyc_document_views_document on public.kyc_document_views (document_id, viewer, viewed_at);

-- Where the user stands now: the latest submission and, after a rejection or a
-- revocation, the reason shown to the user.
alter table public.kyc_status
  add column submission_id bigint references public.kyc_submissions (id),
  add column reason text,
  drop constraint kyc_status_status_check,
  add constraint kyc_status_status_check
    check (status in ('unverified', 'in_review', 'approved', 'rejected', 'revoked'));

-- History is never removed, and a submission changes only as its life above allows.
create function private.guard_kyc_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Identity records are never deleted' using errcode = 'restrict_violation';
  end if;
  if tg_table_name = 'kyc_submissions' then
    if (new.id, new.user_id, new.request_id, new.folder, new.document_type, new.full_name, new.birth_date,
        new.country, new.id_number_last4, new.id_number_hash, new.created_at)
      is distinct from
       (old.id, old.user_id, old.request_id, old.folder, old.document_type, old.full_name, old.birth_date,
        old.country, old.id_number_last4, old.id_number_hash, old.created_at)
    then
      raise exception 'What a user sent never changes' using errcode = 'restrict_violation';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'in_review' and new.status in ('approved', 'rejected'))
      or (old.status = 'approved' and new.status = 'revoked')
    ) then
      raise exception 'A submission cannot go from % to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;
    if old.status in ('rejected', 'revoked') then
      raise exception 'A finished submission never changes' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  raise exception '% rows never change', tg_table_name using errcode = 'restrict_violation';
end;
$$;

create trigger guard before update or delete on public.kyc_submissions
  for each row execute function private.guard_kyc_records();
create trigger guard_truncate before truncate on public.kyc_submissions
  for each statement execute function private.guard_kyc_records();
create trigger guard before update or delete on public.kyc_documents
  for each row execute function private.guard_kyc_records();
create trigger guard_truncate before truncate on public.kyc_documents
  for each statement execute function private.guard_kyc_records();
create trigger guard before update or delete on public.kyc_document_views
  for each row execute function private.guard_kyc_records();
create trigger guard_truncate before truncate on public.kyc_document_views
  for each statement execute function private.guard_kyc_records();

-- A revoked identity stops withdrawals already approved from going into a batch. (Approving
-- checks it already; a withdrawal already in a batch may have been sent.)
create function private.withdrawal_batch_needs_kyc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'approved' and new.status = 'in_batch' and not private.kyc_approved(new.user_id) then
    raise exception 'The user of withdrawal % has no approved identity', new.id
      using errcode = 'PT409', hint = 'kyc';
  end if;
  return new;
end;
$$;

create trigger needs_kyc before update of status on public.withdrawals
  for each row execute function private.withdrawal_batch_needs_kyc();

-- Helpers -------------------------------------------------------------------------------

-- An ID number as typed: capitals and digits, spaces and dashes dropped.
create function private.normalize_id_number(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  value text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_value, ''), '[\s-]', '', 'g'));
begin
  if value !~ '^[A-Z0-9]{4,30}$' then
    raise exception 'An ID number is 4 to 30 letters and digits' using errcode = 'invalid_parameter_value',
      hint = 'id_number';
  end if;
  return value;
end;
$$;

create function private.id_number_hash(p_normalized text)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.sha256(pg_catalog.convert_to(p.pepper || ':' || p_normalized, 'UTF8'))
  from private.kyc_pepper p;
$$;

-- How many submissions the user sent since the start of this UTC day.
create function private.kyc_submissions_today(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.kyc_submissions s
  where s.user_id = p_user and s.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');
$$;

-- Storage --------------------------------------------------------------------------------

-- Private. The user uploads into their own folder while no submission waits or is
-- approved, within a daily number of files: three per submission allowed, twice over for
-- a submission that failed after its upload. Nobody replaces or deletes a file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

create function public.kyc_can_upload(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null
    or p_name is null
    or p_name !~ ('^' || me::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
      || '(front|back)\.(png|jpg|jpeg|webp|pdf)$|^' || me::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/selfie\.(png|jpg|jpeg|webp)$')
    or exists (select private.missing_settings('kyc'))
    or exists (select 1 from public.kyc_status k where k.user_id = me and k.status in ('in_review', 'approved'))
  then
    return false;
  end if;
  return (
    select count(*) from storage.objects o
    where o.bucket_id = 'kyc-documents'
      and pg_catalog.split_part(o.name, '/', 1) = me::text
      and o.created_at > pg_catalog.now() - interval '1 day'
  ) < 6 * private.setting_numeric('kyc.daily_submissions');
end;
$$;

create function public.kyc_can_open(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('kyc.review')
    and exists (
      select 1 from public.kyc_document_views v
      join public.kyc_documents d on d.id = v.document_id
      where d.object_path = p_name
        and v.viewer = auth.uid()
        and v.viewed_at > pg_catalog.now() - interval '1 minute'
    );
$$;

create policy kyc_documents_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'kyc-documents' and public.kyc_can_upload(name));
create policy kyc_documents_open on storage.objects for select to authenticated
  using (bucket_id = 'kyc-documents' and public.kyc_can_open(name));

-- The user's side -------------------------------------------------------------------------

-- Sends the files already uploaded to <user>/<folder>/ and the typed data for review.
-- Returns the submission's id; the same request id returns the same submission.
create function public.submit_kyc(
  p_folder uuid,
  p_document_type text,
  p_full_name text,
  p_birth_date date,
  p_country text,
  p_id_number text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  seen public.kyc_submissions;
  current_status text;
  typed_number text;
  clean_name text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  prefix text;
  file record;
  kinds text[] := '{}'::text[];
  new_id bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.kyc_submissions s where s.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('kyc');
  insert into public.kyc_status (user_id, status) values (me, 'unverified') on conflict (user_id) do nothing;
  select k.status into current_status from public.kyc_status k where k.user_id = me for update;
  if current_status = 'in_review' then
    raise exception 'Your identity is already being reviewed' using errcode = 'PT409', hint = 'in_review';
  end if;
  if current_status = 'approved' then
    raise exception 'Your identity is already verified' using errcode = 'PT409', hint = 'approved';
  end if;
  if private.kyc_submissions_today(me) >= private.setting_numeric('kyc.daily_submissions') then
    raise exception 'No submissions left today' using errcode = 'PT429', hint = 'daily_limit';
  end if;

  if p_document_type is null or p_document_type not in ('passport', 'national_id', 'driving_licence') then
    raise exception 'Choose the kind of document' using errcode = 'invalid_parameter_value', hint = 'document_type';
  end if;
  if pg_catalog.char_length(clean_name) not between 2 and 100 or clean_name ~ '[[:cntrl:]]' then
    raise exception 'Type the full name as on the document' using errcode = 'invalid_parameter_value',
      hint = 'full_name';
  end if;
  if p_birth_date is null or p_birth_date < date '1900-01-01'
    or p_birth_date >= (pg_catalog.now() at time zone 'UTC')::date
  then
    raise exception 'Type the date of birth' using errcode = 'invalid_parameter_value', hint = 'birth_date';
  end if;
  if p_country is null or p_country !~ '^[A-Z]{2}$' then
    raise exception 'Choose the country of residence' using errcode = 'invalid_parameter_value', hint = 'country';
  end if;
  typed_number := private.normalize_id_number(p_id_number);
  if p_folder is null then
    raise exception 'Upload the files first' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;
  if exists (select 1 from public.kyc_submissions s where s.folder = p_folder) then
    raise exception 'These files were already sent; upload them again' using errcode = 'invalid_parameter_value',
      hint = 'files';
  end if;

  -- The files: exactly the ones this document needs, nothing else in the folder.
  prefix := me::text || '/' || p_folder::text || '/';
  for file in
    select o.name, pg_catalog.split_part(pg_catalog.split_part(o.name, '/', 3), '.', 1) as kind
    from storage.objects o
    where o.bucket_id = 'kyc-documents' and pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix
  loop
    if file.kind = any (kinds)
      or file.kind not in ('front', 'back', 'selfie')
      or (file.kind = 'back' and p_document_type = 'passport')
      or (file.kind = 'selfie' and file.name ~ '\.pdf$')
    then
      raise exception 'The folder holds a file this document does not need' using errcode = 'invalid_parameter_value',
        hint = 'files';
    end if;
    kinds := kinds || file.kind;
  end loop;
  if not ('front' = any (kinds)) or not ('selfie' = any (kinds))
    or (p_document_type <> 'passport' and not ('back' = any (kinds)))
  then
    raise exception 'Upload every file the document needs' using errcode = 'invalid_parameter_value', hint = 'files';
  end if;

  insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
    id_number_last4, id_number_hash)
  values (me, p_request_id, p_folder, p_document_type, clean_name, p_birth_date, p_country,
    pg_catalog.right(typed_number, 4), private.id_number_hash(typed_number))
  returning id into new_id;
  insert into public.kyc_documents (submission_id, kind, object_path)
  select new_id, pg_catalog.split_part(pg_catalog.split_part(o.name, '/', 3), '.', 1), o.name
  from storage.objects o
  where o.bucket_id = 'kyc-documents' and pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix;
  update public.kyc_status
  set status = 'in_review', submission_id = new_id, reason = null, updated_at = pg_catalog.now()
  where user_id = me;
  return new_id;
end;
$$;

-- Where the user stands, and whether a new submission can be sent now.
create function public.get_my_kyc()
returns table (
  status text,
  reason text,
  submitted_at timestamptz,
  document_type text,
  submissions_today integer,
  daily_limit integer,
  can_submit boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  feature_open boolean := not exists (select private.missing_settings('kyc'));
  k public.kyc_status;
  s public.kyc_submissions;
  used integer := private.kyc_submissions_today(me);
  allowed integer;
begin
  select * into k from public.kyc_status x where x.user_id = me;
  select * into s from public.kyc_submissions x where x.id = k.submission_id;
  if feature_open then
    allowed := private.setting_numeric('kyc.daily_submissions')::integer;
  end if;
  return query select coalesce(k.status, 'unverified'), k.reason, s.created_at, s.document_type, used, allowed,
    feature_open and coalesce(k.status, 'unverified') not in ('in_review', 'approved') and used < allowed;
end;
$$;

-- The admin's side -------------------------------------------------------------------------

-- Submissions with what the reviewer needs to compare: how many other accounts sent the same
-- ID number, and how many times this user sent before. In review: oldest first.
create function public.admin_list_kyc(p_status text default 'in_review')
returns table (
  id bigint,
  user_id uuid,
  email text,
  document_type text,
  full_name text,
  birth_date date,
  country text,
  id_number_last4 text,
  status text,
  created_at timestamptz,
  reviewed_at timestamptz,
  review_reason text,
  revoked_at timestamptz,
  revoke_reason text,
  same_number_users integer,
  earlier_submissions integer,
  documents jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('kyc.review');
  if p_status is null or p_status not in ('in_review', 'approved', 'rejected', 'revoked') then
    raise exception 'Unknown status' using errcode = 'invalid_parameter_value';
  end if;
  return query
  select s.id, s.user_id, u.email::text, s.document_type, s.full_name, s.birth_date, s.country,
    s.id_number_last4, s.status, s.created_at, s.reviewed_at, s.review_reason, s.revoked_at, s.revoke_reason,
    (select count(distinct o.user_id)::integer from public.kyc_submissions o
     where o.id_number_hash = s.id_number_hash and o.user_id <> s.user_id),
    (select count(*)::integer from public.kyc_submissions o where o.user_id = s.user_id and o.id < s.id),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', d.id, 'kind', d.kind) order by d.id)
     from public.kyc_documents d where d.submission_id = s.id)
  from public.kyc_submissions s
  join auth.users u on u.id = s.user_id
  where s.status = p_status
  order by case when p_status = 'in_review' then s.id else -s.id end
  limit 200;
end;
$$;

-- Records that the admin opens a file, and returns its path for a signed link. The link
-- must be signed within a minute.
create function public.admin_open_kyc_document(p_document_id bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.kyc_documents;
begin
  perform private.require_permission('kyc.review');
  select * into d from public.kyc_documents x where x.id = p_document_id;
  if not found then
    raise exception 'No such document' using errcode = 'no_data_found';
  end if;
  insert into public.kyc_document_views (document_id, viewer) values (d.id, auth.uid());
  perform private.audit('kyc.open_document', 'kyc_submission', d.submission_id::text, null,
    pg_catalog.jsonb_build_object('document_id', d.id, 'kind', d.kind), null);
  return d.object_path;
end;
$$;

-- Approves (fresh two-factor code) or rejects (a reason, shown to the user) a submission
-- in review. Returns the new status; the same request id returns it again.
create function public.review_kyc(p_submission_id bigint, p_approve boolean, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.kyc_submissions;
  changed public.kyc_submissions;
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  perform private.require_permission('kyc.review', coalesce(p_approve, false));
  if p_request_id is null or p_approve is null then
    raise exception 'A request id and a decision are required' using errcode = 'invalid_parameter_value';
  end if;
  select * into s from public.kyc_submissions x where x.review_request_id = p_request_id;
  if found then
    return s.status;
  end if;
  if not p_approve and coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  select * into s from public.kyc_submissions x where x.id = p_submission_id for update;
  if not found then
    raise exception 'No such submission' using errcode = 'no_data_found';
  end if;
  if s.status <> 'in_review' then
    raise exception 'Submission % is %, not in review', s.id, s.status using errcode = 'PT409', hint = 'not_in_review';
  end if;

  update public.kyc_submissions
  set status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_at = pg_catalog.now(), reviewed_by = auth.uid(), review_reason = why, review_request_id = p_request_id
  where id = s.id
  returning * into changed;
  update public.kyc_status
  set status = changed.status, submission_id = changed.id,
    reason = case when p_approve then null else why end, updated_at = pg_catalog.now()
  where user_id = s.user_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (s.user_id, 'kyc.' || changed.status,
    case when p_approve then '{}'::jsonb else pg_catalog.jsonb_build_object('reason', why) end,
    'kyc.' || changed.status || ':' || s.id);
  perform private.audit('kyc.' || case when p_approve then 'approve' else 'reject' end, 'kyc_submission',
    s.id::text, pg_catalog.jsonb_build_object('status', s.status),
    pg_catalog.jsonb_build_object('status', changed.status, 'user_id', s.user_id), why);
  return changed.status;
end;
$$;

-- Takes back an approval (fresh two-factor code and a reason, shown to the user). New
-- withdrawals stop; the user may send a new submission.
create function public.revoke_kyc(p_submission_id bigint, p_reason text, p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.kyc_submissions;
  why text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  perform private.require_permission('kyc.review', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into s from public.kyc_submissions x where x.revoke_request_id = p_request_id;
  if found then
    return s.status;
  end if;
  if coalesce(pg_catalog.char_length(why), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value', hint = 'reason';
  end if;

  select * into s from public.kyc_submissions x where x.id = p_submission_id for update;
  if not found then
    raise exception 'No such submission' using errcode = 'no_data_found';
  end if;
  if s.status <> 'approved' then
    raise exception 'Submission % is %, not approved', s.id, s.status using errcode = 'PT409', hint = 'not_approved';
  end if;

  update public.kyc_submissions
  set status = 'revoked', revoked_at = pg_catalog.now(), revoked_by = auth.uid(), revoke_reason = why,
    revoke_request_id = p_request_id
  where id = s.id;
  update public.kyc_status
  set status = 'revoked', submission_id = s.id, reason = why, updated_at = pg_catalog.now()
  where user_id = s.user_id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (s.user_id, 'kyc.revoked', pg_catalog.jsonb_build_object('reason', why), 'kyc.revoked:' || s.id);
  perform private.audit('kyc.revoke', 'kyc_submission', s.id::text, pg_catalog.jsonb_build_object('status', s.status),
    pg_catalog.jsonb_build_object('status', 'revoked', 'user_id', s.user_id), why);
  return 'revoked';
end;
$$;

-- Privileges -----------------------------------------------------------------------------

revoke all on function private.guard_kyc_records() from public, anon, authenticated, service_role;
revoke all on function private.withdrawal_batch_needs_kyc() from public, anon, authenticated, service_role;
revoke all on function private.normalize_id_number(text) from public, anon, authenticated, service_role;
revoke all on function private.id_number_hash(text) from public, anon, authenticated, service_role;
revoke all on function private.kyc_submissions_today(uuid) from public, anon, authenticated, service_role;
revoke all on function public.kyc_can_upload(text) from public, anon, authenticated, service_role;
revoke all on function public.kyc_can_open(text) from public, anon, authenticated, service_role;
revoke all on function public.submit_kyc(uuid, text, text, date, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_kyc() from public, anon, authenticated, service_role;
revoke all on function public.admin_list_kyc(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_open_kyc_document(bigint) from public, anon, authenticated, service_role;
revoke all on function public.review_kyc(bigint, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.revoke_kyc(bigint, text, uuid) from public, anon, authenticated, service_role;
-- Signed-in users; each function checks who may do what. The two storage checks are
-- called by the storage policies, as the user.
grant execute on function public.kyc_can_upload(text) to authenticated;
grant execute on function public.kyc_can_open(text) to authenticated;
grant execute on function public.submit_kyc(uuid, text, text, date, text, text, uuid) to authenticated;
grant execute on function public.get_my_kyc() to authenticated;
grant execute on function public.admin_list_kyc(text) to authenticated;
grant execute on function public.admin_open_kyc_document(bigint) to authenticated;
grant execute on function public.review_kyc(bigint, boolean, text, uuid) to authenticated;
grant execute on function public.revoke_kyc(bigint, text, uuid) to authenticated;
