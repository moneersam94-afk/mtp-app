begin;

create extension if not exists pgtap with schema extensions;

select plan(130);

create function pg_temp.sign_in(user_id uuid, aal text, code_seconds_ago integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', user_id,
    'role', 'authenticated',
    'aal', aal,
    'amr', case
      when code_seconds_ago is null then '[{"method": "otp", "timestamp": 1}]'::jsonb
      else jsonb_build_array(
        jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - code_seconds_ago),
        jsonb_build_object('method', 'otp', 'timestamp', 1)
      )
    end
  )::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000005' || name)::uuid
$$;

-- A user signed in with an email code only: no second factor.
create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

-- The owner with a code older than the validity window.
create function pg_temp.stale_owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000) $$;

-- A folder id named in the test.
create function pg_temp.folder(p_name text) returns uuid language sql immutable as
  $$ select md5(p_name)::uuid $$;

create function pg_temp.path(p_user uuid, p_folder text, p_file text) returns text language sql immutable as
  $$ select p_user::text || '/' || pg_temp.folder(p_folder)::text || '/' || p_file $$;

-- A file as storage records it after an upload.
create function pg_temp.upload(p_user uuid, p_folder text, p_file text) returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner)
  values ('kyc-documents', pg_temp.path(p_user, p_folder, p_file), p_user);
$$;

create function pg_temp.can_upload(p_user uuid, p_name text) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.kyc_can_upload(p_name);
end;
$$;

create temporary table r (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from r where name = p_name $$;

-- The user's own submission of the files in a folder.
create function pg_temp.submit(p_name text, p_user uuid, p_folder text, p_type text default 'national_id',
  p_number text default 'AB-12 3456', p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.as_user(p_user);
  new_id := public.submit_kyc(pg_temp.folder(p_folder), p_type, '  Test   Person ', date '1990-02-03', 'SA',
    p_number, p_request);
  insert into r values (p_name, new_id) on conflict (name) do update set id = excluded.id;
  return new_id;
end;
$$;

-- A national ID's three files, then the submission.
create function pg_temp.full(p_name text, p_user uuid, p_number text default 'AB-12 3456') returns bigint
language plpgsql as $$
begin
  perform pg_temp.upload(p_user, p_name, 'front.jpg');
  perform pg_temp.upload(p_user, p_name, 'back.jpg');
  perform pg_temp.upload(p_user, p_name, 'selfie.jpg');
  return pg_temp.submit(p_name, p_user, p_name, 'national_id', p_number);
end;
$$;

create function pg_temp.decide(p_name text, p_approve boolean, p_reason text default null) returns text
language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.review_kyc(pg_temp.id(p_name), p_approve, p_reason, gen_random_uuid());
end;
$$;

create function pg_temp.kyc(p_user uuid) returns text language sql as
  $$ select status || coalesce(':' || reason, '') from public.kyc_status where user_id = p_user $$;

create function pg_temp.status(p_name text) returns text language sql as
  $$ select status from public.kyc_submissions where id = pg_temp.id(p_name) $$;

create function pg_temp.outbox(p_user uuid, p_event text) returns text language sql as $$
  select string_agg(coalesce(payload ->> 'reason', '-'), ',' order by id) from public.notification_outbox
  where user_id = p_user and event = p_event
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'), (pg_temp.u('d1'), 'd@example.test'),
  (pg_temp.u('e1'), 'e@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- The setting, the bucket, the storage rules -------------------------------------------------

select is(private.setting_numeric('kyc.daily_submissions'), 3::numeric,
  'three submissions a day, as the owner approved');
select is(
  (select file_size_limit::text || ' ' || public::text || ' ' || array_to_string(allowed_mime_types, ',')
   from storage.buckets where id = 'kyc-documents'),
  '10485760 false image/png,image/jpeg,image/webp,application/pdf',
  'documents: a private bucket, 10 MB, pictures and PDFs'
);
select is(
  (select array_agg(cmd::text order by cmd::text) from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname like 'kyc_documents%'),
  array['INSERT', 'SELECT'], 'files are uploaded and opened; nobody replaces or deletes one'
);
select ok(
  (select with_check like '%''kyc-documents''%kyc_can_upload(name)%' from pg_policies
   where schemaname = 'storage' and policyname = 'kyc_documents_upload'),
  'uploading goes through the user''s check'
);
select ok(
  (select qual like '%''kyc-documents''%kyc_can_open(name)%' from pg_policies
   where schemaname = 'storage' and policyname = 'kyc_documents_open'),
  'opening goes through the admin''s check'
);

select pg_temp.as_user(pg_temp.u('e1'));
select results_eq(
  $$ select status, reason, submitted_at, submissions_today, daily_limit, can_submit from public.get_my_kyc() $$,
  $$ values ('unverified'::text, null::text, null::timestamptz, 0, 3, true) $$,
  'a new user is unverified and may send'
);

-- Uploading -----------------------------------------------------------------------------------

select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'front.png')),
  'a user uploads a front into a folder of their own');
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'back.webp')), 'and a back');
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'front.pdf')),
  'a document may be a PDF');
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'selfie.jpeg')), 'and a selfie');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'selfie.pdf')),
  'a selfie is a picture, not a PDF');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('b1'), 'x', 'front.png')),
  'never into another user''s folder');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'notes.png')),
  'only the three files have names');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.u('a1')::text || '/front.png'),
  'every submission has its own folder');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'x', 'front.png.exe')),
  'the name ends with the kind of file');
select set_config('request.jwt.claims', '', true);
select ok(not public.kyc_can_upload(pg_temp.path(pg_temp.u('a1'), 'x', 'front.png')), 'nobody uploads signed out');

-- Sending ---------------------------------------------------------------------------------------

select pg_temp.full('sa', pg_temp.u('a1'));
select is(pg_temp.status('sa'), 'in_review', 'the files and the data wait for the admin');
select is(pg_temp.kyc(pg_temp.u('a1')), 'in_review', 'and the user is in review');
select results_eq(
  $$ select full_name, birth_date, country, document_type, id_number_last4, folder
     from public.kyc_submissions where id = pg_temp.id('sa') $$,
  $$ values ('Test Person'::text, date '1990-02-03', 'SA'::text, 'national_id'::text, '3456'::text,
     pg_temp.folder('sa')) $$,
  'the name is kept without extra spaces; of the number only the last four characters'
);
select is(
  (select id_number_hash from public.kyc_submissions where id = pg_temp.id('sa')),
  (select sha256(convert_to(pepper || ':AB123456', 'UTF8')) from private.kyc_pepper),
  'the number is kept as a keyed hash, in capitals without spaces or dashes'
);
select isnt(
  (select id_number_hash from public.kyc_submissions where id = pg_temp.id('sa')),
  sha256(convert_to('AB123456', 'UTF8')),
  'the key is part of the hash'
);
select is(
  (select string_agg(kind || '=' || split_part(object_path, '/', 3), ',' order by kind)
   from public.kyc_documents where submission_id = pg_temp.id('sa')),
  'back=back.jpg,front=front.jpg,selfie=selfie.jpg',
  'each file is recorded with its kind'
);
select is(
  (select public.submit_kyc(pg_temp.folder('other'), 'passport', 'Other Name', date '1980-01-01', 'AE', 'ZZ9999',
     request_id) from public.kyc_submissions where id = pg_temp.id('sa')),
  pg_temp.id('sa'),
  'the same request id returns the same submission'
);
select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ9999'', %L)',
    pg_temp.folder('b-any'), (select request_id from public.kyc_submissions where id = pg_temp.id('sa'))),
  '22023', 'This request id was already used', 'and is never another user''s'
);

select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'y', 'front.png')),
  'no uploads while a submission waits');
select pg_temp.upload(pg_temp.u('a1'), 'sa2', 'front.jpg');
select throws_ok(
  $$ select pg_temp.submit('sa2', pg_temp.u('a1'), 'sa2', 'passport') $$,
  'PT409', 'Your identity is already being reviewed', 'and no second submission'
);
select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select status, submissions_today, daily_limit, can_submit from public.get_my_kyc() $$,
  $$ values ('in_review'::text, 1, 3, false) $$,
  'the user sees the submission in review'
);

-- What a submission needs ------------------------------------------------------------------------

select pg_temp.upload(pg_temp.u('b1'), 'sb', 'front.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb', 'selfie.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb', 'national_id') $$,
  '22023', 'Upload every file the document needs', 'an ID card needs its back'
);
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb', 'driving_licence') $$,
  '22023', 'Upload every file the document needs', 'and so does a driving licence'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-no-selfie', 'front.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-no-selfie', 'passport') $$,
  '22023', 'Upload every file the document needs', 'every document needs a selfie'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-no-front', 'selfie.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-no-front', 'passport') $$,
  '22023', 'Upload every file the document needs', 'and its front'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-back', 'front.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-back', 'back.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-back', 'selfie.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-back', 'passport') $$,
  '22023', 'The folder holds a file this document does not need', 'a passport has no back'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-pdf', 'front.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-pdf', 'selfie.pdf');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-pdf', 'passport') $$,
  '22023', 'The folder holds a file this document does not need', 'a selfie sent as a PDF is refused'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-two', 'front.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-two', 'front.jpg');
select pg_temp.upload(pg_temp.u('b1'), 'sb-two', 'selfie.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-two', 'passport') $$,
  '22023', 'The folder holds a file this document does not need', 'one file of each kind'
);
select pg_temp.upload(pg_temp.u('b1'), 'sb-odd', 'front.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-odd', 'selfie.png');
select pg_temp.upload(pg_temp.u('b1'), 'sb-odd', 'notes.png');
select throws_ok(
  $$ select pg_temp.submit('sb', pg_temp.u('b1'), 'sb-odd', 'passport') $$,
  '22023', 'The folder holds a file this document does not need', 'and nothing else'
);
select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok(
  format('select public.submit_kyc(%L, ''visa'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'Choose the kind of document', 'only the three kinds of document'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', '' S '', ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'Type the full name as on the document', 'a name of two characters at least'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', %L, ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb'), repeat('n', 101)),
  '22023', 'Type the full name as on the document', 'and a hundred at most'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', %L, ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb'), 'Some' || chr(1) || 'Name'),
  '22023', 'Type the full name as on the document', 'without control characters'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', current_date + 1, ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'Type the date of birth', 'a date of birth in the past'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1899-12-31'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'Type the date of birth', 'and not before 1900'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''ae'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'Choose the country of residence', 'a country is two capital letters'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''Z-9 9'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'An ID number is 4 to 30 letters and digits', 'an ID number of four characters at least'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', %L, gen_random_uuid())',
    pg_temp.folder('sb'), repeat('9', 31)),
  '22023', 'An ID number is 4 to 30 letters and digits', 'and thirty at most'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ/999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '22023', 'An ID number is 4 to 30 letters and digits', 'of letters and digits only'
);
select throws_ok(
  'select public.submit_kyc(null, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
  '22023', 'Upload the files first', 'a submission names its folder'
);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ9999'', null)',
    pg_temp.folder('sb')),
  '22023', 'A request id is required', 'and its request id'
);
select set_config('request.jwt.claims', '', true);
select throws_ok(
  format('select public.submit_kyc(%L, ''passport'', ''Some Name'', ''1980-01-01'', ''AE'', ''ZZ9999'', gen_random_uuid())',
    pg_temp.folder('sb')),
  '42501', 'Sign in first', 'nobody sends signed out'
);
select is(
  (select count(*)::integer from public.kyc_submissions where user_id = pg_temp.u('b1')), 0,
  'nothing refused was recorded'
);

select pg_temp.submit('sb', pg_temp.u('b1'), 'sb', 'passport', 'p 1234 5678');
select is(pg_temp.status('sb'), 'in_review', 'a passport needs no back');
select throws_ok(
  $$ select pg_temp.submit('sc-other', pg_temp.u('c1'), 'sb-back', 'national_id') $$,
  '22023', 'Upload every file the document needs', 'files in another user''s folder are not the user''s'
);
select throws_ok(
  $$ select pg_temp.submit('sb-again', pg_temp.u('c1'), 'sb', 'passport') $$,
  '22023', 'These files were already sent; upload them again', 'a folder is sent once'
);

-- The admin's list and the files -------------------------------------------------------------------

select pg_temp.full('sc', pg_temp.u('c1'), 'ab1234-56');
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok('select * from public.admin_list_kyc()', '42501', 'Permission required: kyc.review',
  'a user cannot list submissions');
select throws_ok(format('select public.admin_open_kyc_document(%s)',
  (select min(id) from public.kyc_documents)), '42501', 'Permission required: kyc.review',
  'or open a file');
select pg_temp.owner();
select results_eq(
  $$ select id, email, same_number_users, earlier_submissions, jsonb_array_length(documents)
     from public.admin_list_kyc() $$,
  $$ values (pg_temp.id('sa'), 'a@example.test'::text, 1, 0, 3),
            (pg_temp.id('sb'), 'b@example.test'::text, 0, 0, 2),
            (pg_temp.id('sc'), 'c@example.test'::text, 1, 0, 3) $$,
  'oldest first; the same ID number on another account is flagged'
);
select throws_ok('select * from public.admin_list_kyc(''waiting'')', '22023', 'Unknown status',
  'only the four statuses');
select is((select count(*)::integer from public.admin_list_kyc('approved')), 0, 'nothing approved yet');

create temporary table doc as
  select d.id, d.kind, d.object_path from public.kyc_documents d where d.submission_id = pg_temp.id('sa');
select ok(not public.kyc_can_open((select object_path from doc where kind = 'front')),
  'even the admin cannot sign a link before asking');
select is(public.admin_open_kyc_document((select id from doc where kind = 'front')),
  (select object_path from doc where kind = 'front'), 'asking returns the file''s path');
select ok(public.kyc_can_open((select object_path from doc where kind = 'front')),
  'and the admin may sign a link for it now');
select ok(not public.kyc_can_open((select object_path from doc where kind = 'back')),
  'only for the file asked for');
select results_eq(
  $$ select action, target_type, target_id, after ->> 'kind' from public.audit_log order by id desc limit 1 $$,
  $$ values ('kyc.open_document'::text, 'kyc_submission'::text, pg_temp.id('sa')::text, 'front'::text) $$,
  'every opening is in the audit log'
);
insert into public.kyc_document_views (document_id, viewer, viewed_at)
values ((select id from doc where kind = 'back'), '00000000-0000-4000-8000-0000000000f0', now() - interval '61 seconds');
select ok(not public.kyc_can_open((select object_path from doc where kind = 'back')),
  'a minute after asking, no new link');
insert into public.kyc_document_views (document_id, viewer)
values ((select id from doc where kind = 'selfie'), pg_temp.u('a1'));
select ok(not public.kyc_can_open((select object_path from doc where kind = 'selfie')),
  'another person''s asking does not count');
select pg_temp.fresh(pg_temp.u('a1'));
select ok(not public.kyc_can_open((select object_path from doc where kind = 'selfie')),
  'and a user without the permission never opens a file, whatever is recorded');
select pg_temp.fresh(pg_temp.u('a1'));
select ok(not public.kyc_can_open((select object_path from doc where kind = 'front')),
  'the user never reads the files back');
select pg_temp.owner();
select throws_ok('select public.admin_open_kyc_document(-1)', 'P0002', 'No such document',
  'an unknown file is refused');

-- Deciding ---------------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok(format('select public.review_kyc(%s, true, null, gen_random_uuid())', pg_temp.id('sa')),
  '42501', 'Permission required: kyc.review', 'a user cannot approve');
select pg_temp.stale_owner();
select throws_ok(format('select public.review_kyc(%s, true, null, gen_random_uuid())', pg_temp.id('sa')),
  '42501', 'A fresh two-factor code is required', 'approving needs a fresh code');
select throws_ok(format('select public.review_kyc(%s, false, '' no '', gen_random_uuid())', pg_temp.id('sb')),
  '22023', 'A reason is required', 'a rejection needs a reason');
select throws_ok(format('select public.review_kyc(%s, null, ''why'', gen_random_uuid())', pg_temp.id('sb')),
  '22023', 'A request id and a decision are required', 'and a decision');
select throws_ok('select public.review_kyc(-1, false, ''Blurred photo'', gen_random_uuid())', 'P0002',
  'No such submission', 'an unknown submission is refused');
select is(public.review_kyc(pg_temp.id('sb'), false, ' The photo is blurred ', gen_random_uuid()), 'rejected',
  'rejecting needs no fresh code');
select results_eq(
  $$ select status, review_reason, reviewed_by from public.kyc_submissions where id = pg_temp.id('sb') $$,
  $$ values ('rejected'::text, 'The photo is blurred'::text, '00000000-0000-4000-8000-0000000000f0'::uuid) $$,
  'the rejection keeps the reason and who decided'
);
select is(pg_temp.kyc(pg_temp.u('b1')), 'rejected:The photo is blurred', 'the user sees the reason');
select is(pg_temp.outbox(pg_temp.u('b1'), 'kyc.rejected'), 'The photo is blurred', 'and is told');

create temporary table req as select gen_random_uuid() as id;
select pg_temp.owner();
select is(public.review_kyc(pg_temp.id('sa'), true, null, (select id from req)), 'approved', 'approving');
select is(pg_temp.kyc(pg_temp.u('a1')), 'approved', 'the user is verified');
select ok(private.kyc_approved(pg_temp.u('a1')), 'and may withdraw');
select is(pg_temp.outbox(pg_temp.u('a1'), 'kyc.approved'), '-', 'and is told');
select results_eq(
  $$ select action, before ->> 'status', after ->> 'status' from public.audit_log order by id desc limit 1 $$,
  $$ values ('kyc.approve'::text, 'in_review'::text, 'approved'::text) $$,
  'the decision is in the audit log'
);
select is(public.review_kyc(pg_temp.id('sa'), true, null, (select id from req)), 'approved',
  'the same request id decides once');
select is((select count(*)::integer from public.notification_outbox where user_id = pg_temp.u('a1')), 1,
  'and tells the user once');
select throws_ok(format('select public.review_kyc(%s, false, ''Too late'', gen_random_uuid())', pg_temp.id('sa')),
  'PT409', format('Submission %s is approved, not in review', pg_temp.id('sa')), 'a decision is final');
select throws_ok(format('select public.review_kyc(%s, true, null, gen_random_uuid())', pg_temp.id('sb')),
  'PT409', format('Submission %s is rejected, not in review', pg_temp.id('sb')), 'a rejection too');

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select status, reason, document_type, can_submit from public.get_my_kyc() $$,
  $$ values ('approved'::text, null::text, 'national_id'::text, false) $$,
  'a verified user sends nothing more'
);
select throws_ok($$ select pg_temp.submit('sa3', pg_temp.u('a1'), 'sa3', 'passport') $$,
  'PT409', 'Your identity is already verified', 'and no new submission is accepted');
select ok(not pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'z', 'front.png')),
  'and uploads nothing more');
select pg_temp.as_user(pg_temp.u('b1'));
select results_eq(
  $$ select status, reason, can_submit from public.get_my_kyc() $$,
  $$ values ('rejected'::text, 'The photo is blurred'::text, true) $$,
  'after a rejection the user may send again'
);
select ok(pg_temp.can_upload(pg_temp.u('b1'), pg_temp.path(pg_temp.u('b1'), 'z', 'front.png')),
  'and upload again');

-- Revoking ---------------------------------------------------------------------------------------

select pg_temp.stale_owner();
select throws_ok(format('select public.revoke_kyc(%s, ''Forged document'', gen_random_uuid())', pg_temp.id('sa')),
  '42501', 'A fresh two-factor code is required', 'revoking needs a fresh code');
select pg_temp.owner();
select throws_ok(format('select public.revoke_kyc(%s, ''no'', gen_random_uuid())', pg_temp.id('sa')),
  '22023', 'A reason is required', 'and a reason');
select throws_ok(format('select public.revoke_kyc(%s, ''Forged document'', null)', pg_temp.id('sa')),
  '22023', 'A request id is required', 'and a request id');
select throws_ok(format('select public.revoke_kyc(%s, ''Forged document'', gen_random_uuid())', pg_temp.id('sb')),
  'PT409', format('Submission %s is rejected, not approved', pg_temp.id('sb')), 'only an approval is revoked');
select throws_ok('select public.revoke_kyc(-1, ''Forged document'', gen_random_uuid())', 'P0002',
  'No such submission', 'an unknown submission is refused');

-- A withdrawal approved before the revocation does not go into a batch after it.
select private.post_transaction('deposit', 'fund:' || pg_temp.u('a1'), jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '100'),
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '-100')));
insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id, created_at,
  email_confirmed_at, reviewed_at)
values (pg_temp.u('a1'), '0x' || repeat('a1', 20), 'approved', false, gen_random_uuid(), now() - interval '2 hours',
  now() - interval '2 hours', now() - interval '2 hours');
create function pg_temp.withdrawal(p_user uuid) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.fresh(p_user);
  new_id := public.request_withdrawal('20', gen_random_uuid());
  perform public.confirm_email_code('withdrawal', new_id, (
    select o.payload ->> 'code' from public.notification_outbox o
    join public.email_challenges c on o.dedupe_key = 'email-code:' || c.id
    where c.purpose = 'withdrawal' and c.target_id = new_id));
  perform pg_temp.owner();
  perform public.review_withdrawals(array[new_id], true, null, gen_random_uuid());
  insert into r values ('w-' || p_user, new_id);
  return new_id;
end;
$$;
select pg_temp.withdrawal(pg_temp.u('a1'));
select is((select status from public.withdrawals where id = pg_temp.id('w-' || pg_temp.u('a1'))), 'approved',
  'a withdrawal approved while the identity is');

create temporary table revoke_req as select gen_random_uuid() as id;
select pg_temp.owner();
select is(public.revoke_kyc(pg_temp.id('sa'), ' Forged document ', (select id from revoke_req)), 'revoked',
  'the owner revokes the approval');
select results_eq(
  $$ select status, revoke_reason, revoked_by, reviewed_by from public.kyc_submissions where id = pg_temp.id('sa') $$,
  $$ values ('revoked'::text, 'Forged document'::text, '00000000-0000-4000-8000-0000000000f0'::uuid,
     '00000000-0000-4000-8000-0000000000f0'::uuid) $$,
  'with the reason and who revoked'
);
select is(pg_temp.kyc(pg_temp.u('a1')), 'revoked:Forged document', 'the user sees the reason');
select ok(not private.kyc_approved(pg_temp.u('a1')), 'and may no longer withdraw');
select is(pg_temp.outbox(pg_temp.u('a1'), 'kyc.revoked'), 'Forged document', 'and is told');
select results_eq(
  $$ select action, reason, after ->> 'status' from public.audit_log order by id desc limit 1 $$,
  $$ values ('kyc.revoke'::text, 'Forged document'::text, 'revoked'::text) $$,
  'the revocation is in the audit log'
);
select is(public.revoke_kyc(pg_temp.id('sa'), 'Forged document', (select id from revoke_req)), 'revoked',
  'the same request id revokes once');
select is(pg_temp.outbox(pg_temp.u('a1'), 'kyc.revoked'), 'Forged document', 'and tells the user once');
select throws_ok(
  format('select public.create_withdrawal_batch(array[%s], gen_random_uuid())', pg_temp.id('w-' || pg_temp.u('a1'))),
  'PT409', format('The user of withdrawal %s has no approved identity', pg_temp.id('w-' || pg_temp.u('a1'))),
  'the approved withdrawal does not go into a batch'
);
select pg_temp.fresh(pg_temp.u('a1'));
select throws_ok($$ select public.request_withdrawal('20', gen_random_uuid()) $$,
  'PT409', 'Verify your identity before your first withdrawal', 'and no new withdrawal is requested');
select ok(pg_temp.can_upload(pg_temp.u('a1'), pg_temp.path(pg_temp.u('a1'), 'z', 'front.png')),
  'the user may verify again');

-- How many a day -------------------------------------------------------------------------------

select pg_temp.full('sd1', pg_temp.u('d1'));
select pg_temp.decide('sd1', false, 'Blurred');
select pg_temp.full('sd2', pg_temp.u('d1'));
select pg_temp.decide('sd2', false, 'Blurred');
select pg_temp.full('sd3', pg_temp.u('d1'));
select pg_temp.decide('sd3', false, 'Blurred');
select pg_temp.as_user(pg_temp.u('d1'));
select results_eq(
  $$ select submissions_today, can_submit from public.get_my_kyc() $$,
  $$ values (3, false) $$,
  'three submissions today use the day'
);
select throws_ok($$ select pg_temp.full('sd4', pg_temp.u('d1')) $$,
  'PT429', 'No submissions left today', 'a fourth waits for tomorrow');
select is(private.kyc_submissions_today(pg_temp.u('d1')), 3, 'today counts from midnight UTC');
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, created_at, reviewed_at, review_reason)
values (pg_temp.u('e1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Name', '1980-01-01', 'AE', '9999',
  sha256('y'), 'rejected', date_trunc('day', now(), 'UTC') - interval '1 second', now(), 'Blurred');
select is(private.kyc_submissions_today(pg_temp.u('e1')), 0, 'a submission a second before midnight UTC was yesterday''s');

-- Uploads: three files a submission, twice over.
insert into storage.objects (bucket_id, name, owner)
select 'kyc-documents', pg_temp.path(pg_temp.u('e1'), 'spare-' || n, 'front.png'), pg_temp.u('e1')
from generate_series(1, 17) n;
select ok(pg_temp.can_upload(pg_temp.u('e1'), pg_temp.path(pg_temp.u('e1'), 'last', 'front.png')),
  'seventeen files in a day leave room for one more');
select pg_temp.upload(pg_temp.u('e1'), 'last', 'front.png');
select ok(not pg_temp.can_upload(pg_temp.u('e1'), pg_temp.path(pg_temp.u('e1'), 'more', 'front.png')),
  'eighteen fill the day');
update storage.objects set created_at = now() - interval '25 hours'
where name = pg_temp.path(pg_temp.u('e1'), 'spare-1', 'front.png');
select ok(pg_temp.can_upload(pg_temp.u('e1'), pg_temp.path(pg_temp.u('e1'), 'more', 'front.png')),
  'files older than a day do not count');

-- History stays -------------------------------------------------------------------------------------

select throws_ok(
  format('update public.kyc_submissions set full_name = ''Other'' where id = %s', pg_temp.id('sb')),
  '23001', 'What a user sent never changes', 'what the user sent never changes'
);
select throws_ok(
  format('update public.kyc_submissions set id_number_hash = sha256(''x'') where id = %s', pg_temp.id('sc')),
  '23001', 'What a user sent never changes', 'nor its number'
);
select throws_ok(
  format('update public.kyc_submissions set status = ''approved'' where id = %s', pg_temp.id('sb')),
  '23001', 'A submission cannot go from rejected to approved', 'a rejection is final'
);
select throws_ok(
  format('update public.kyc_submissions set status = ''in_review'' where id = %s', pg_temp.id('sa')),
  '23001', 'A submission cannot go from revoked to in_review', 'a revocation too'
);
select throws_ok(
  format('update public.kyc_submissions set review_reason = ''Other'' where id = %s', pg_temp.id('sb')),
  '23001', 'A finished submission never changes', 'and its reason'
);
select throws_ok(
  format('update public.kyc_submissions set status = ''revoked'', revoked_at = now(), revoke_reason = ''x'' where id = %s',
    pg_temp.id('sc')),
  '23001', 'A submission cannot go from in_review to revoked', 'only an approval is revoked'
);
select throws_ok(
  format('delete from public.kyc_submissions where id = %s', pg_temp.id('sb')),
  '23001', 'Identity records are never deleted', 'a submission is never deleted'
);
select throws_ok('truncate public.kyc_submissions cascade', '23001', 'Identity records are never deleted',
  'or truncated');
select throws_ok(
  'update public.kyc_documents set object_path = object_path || ''x''',
  '23001', 'kyc_documents rows never change', 'a file record never changes'
);
select throws_ok('delete from public.kyc_documents', '23001', 'Identity records are never deleted',
  'or goes');
select throws_ok('truncate public.kyc_documents cascade', '23001', 'Identity records are never deleted',
  'even all at once');
select throws_ok(
  'update public.kyc_document_views set viewed_at = now()',
  '23001', 'kyc_document_views rows never change', 'an opening never changes'
);
select throws_ok('delete from public.kyc_document_views', '23001', 'Identity records are never deleted',
  'or goes');
select throws_ok('truncate public.kyc_document_views', '23001', 'Identity records are never deleted',
  'even all at once');
select throws_ok(
  format($$ insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date,
    country, id_number_last4, id_number_hash) values (%L, gen_random_uuid(), gen_random_uuid(), 'passport', 'Name',
    '1980-01-01', 'AE', '9999', sha256('y')) $$, pg_temp.u('c1')),
  '23505', null, 'one submission in review per user'
);

insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash, status, reviewed_at)
values (pg_temp.u('e1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Name', '1980-01-01', 'AE', '9999',
  sha256('y'), 'approved', now());
select throws_ok(
  format($$ insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date,
    country, id_number_last4, id_number_hash, status, reviewed_at) values (%L, gen_random_uuid(), gen_random_uuid(),
    'passport', 'Name', '1980-01-01', 'AE', '9999', sha256('y'), 'approved', now()) $$, pg_temp.u('e1')),
  '23505', null, 'one approval per user'
);

select * from finish();

rollback;
