begin;

create extension if not exists pgtap with schema extensions;

select plan(61);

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
  select ('00000000-0000-4000-8000-0000000006' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

-- Named records of these tests.
create temporary table r (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from r where name = p_name $$;

create function pg_temp.folder(p_name text) returns uuid language sql immutable as
  $$ select md5(p_name)::uuid $$;

create function pg_temp.path(p_user uuid, p_folder text, p_file text, p_ext text default 'png')
returns text language sql immutable as
  $$ select p_user::text || '/' || pg_temp.folder(p_folder)::text || '/' || md5(p_file)::uuid::text || '.' || p_ext $$;

-- A file as storage records it after an upload.
create function pg_temp.upload(p_user uuid, p_folder text, p_file text, p_type text default 'image/png')
returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner, metadata)
  values ('support-attachments', pg_temp.path(p_user, p_folder, p_file), p_user,
    jsonb_build_object('mimetype', p_type, 'size', 2048));
$$;

create function pg_temp.open(p_user uuid, p_category text, p_subject text default 'A question',
  p_body text default 'Hello, I need help.', p_trade bigint default null, p_folder uuid default null,
  p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.open_support_ticket(p_category, p_subject, p_body, p_trade, p_folder, p_request);
end;
$$;

create function pg_temp.keep(p_name text, p_id bigint) returns bigint language sql as
  $$ insert into r values (p_name, p_id) returning id $$;

create function pg_temp.reply(p_user uuid, p_ticket bigint, p_body text default 'More details.',
  p_folder uuid default null, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.reply_my_support_ticket(p_ticket, p_body, p_folder, p_request);
end;
$$;

create function pg_temp.status(p_name text) returns text language sql as
  $$ select status from public.support_tickets where id = pg_temp.id(p_name) $$;

-- Trades: x closed and joined by a1, y executed and joined by a1, z closed without a1.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.trade(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.new_trade(p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.owner();
  insert into t values (p_name, public.create_trade('XAU/USD', null, now() - interval '1 minute',
    now() + interval '1 day', '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid()));
end;
$$;

create function pg_temp.put(p_user uuid, p_name text) returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (pg_temp.trade(p_name), p_user, 100, private.post_transaction(
    'trade_join', 'test-join:' || pg_temp.trade(p_name) || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '100'),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-100'))),
    'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week());
$$;

create function pg_temp.execute(p_name text) returns void language sql as $$
  select pg_temp.owner();
  select public.mark_trade_executed(pg_temp.trade(p_name), gen_random_uuid());
$$;

create function pg_temp.close(p_name text) returns void language sql as $$
  select pg_temp.owner();
  select public.close_trade(pg_temp.trade(p_name), '2', null, null, null, null, gen_random_uuid());
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('risk.max_trade_size', '"100000"', now(), 'Test values', gen_random_uuid());
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select s.key,
  case s.value_type
    when 'decimal' then to_jsonb(least(coalesce(s.max_value, 1000), 1000)::text)
    when 'integer' then '"5"'::jsonb
    when 'duration' then '"PT15M"'::jsonb
  end,
  now(), 'Test values', gen_random_uuid()
from public.settings s
where s.key in (select private.missing_settings('trades'));

select pg_temp.fund(pg_temp.u('a1'), '1000');
select pg_temp.fund(pg_temp.u('b1'), '1000');
select pg_temp.new_trade('x');
select pg_temp.put(pg_temp.u('a1'), 'x');
select pg_temp.execute('x');
select pg_temp.close('x');
select pg_temp.new_trade('y');
select pg_temp.put(pg_temp.u('a1'), 'y');
select pg_temp.execute('y');
select pg_temp.new_trade('z');
select pg_temp.put(pg_temp.u('b1'), 'z');
select pg_temp.execute('z');
select pg_temp.close('z');

-- The settings, the bucket, the storage rules, the permissions ------------------------------

select results_eq(
  $$ select setting_key, value #>> '{}' from public.setting_versions
     where setting_key like 'support.%' order by setting_key $$,
  $$ values ('support.daily_messages'::text, '30'::text), ('support.daily_tickets', '5'),
            ('support.files_per_message', '3'), ('support.open_tickets', '3'),
            ('support.response_target', 'PT24H') $$,
  'the values the owner approved'
);
select is(
  (select file_size_limit::text || ' ' || public::text || ' ' || array_to_string(allowed_mime_types, ',')
   from storage.buckets where id = 'support-attachments'),
  '10485760 false image/png,image/jpeg,image/webp,application/pdf',
  'attachments: a private bucket, 10 MB, pictures and PDFs'
);
select is(
  (select array_agg(cmd::text order by cmd::text) from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname like 'support_attachments%'),
  array['INSERT', 'SELECT'], 'files are uploaded and opened; nobody replaces or deletes one'
);
select is(
  (select count(*)::integer from public.role_permissions
   where role_key = 'owner' and permission_key in ('support.read', 'support.reply')),
  2, 'the owner reads and answers tickets'
);
select ok(
  has_function_privilege('authenticated', 'public.open_support_ticket(text, text, text, bigint, uuid, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_support_ticket(bigint)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.open_support_ticket(text, text, text, bigint, uuid, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_support_info()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.support_attach(bigint, uuid, uuid)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.support_tickets', 'SELECT')
    and not has_table_privilege('authenticated', 'public.support_messages', 'INSERT'),
  'signed-in users go through the functions; nobody touches the tables directly'
);

select pg_temp.sign_out();
select throws_ok($$ select * from public.get_my_support_tickets() $$, '42501', 'Sign in first',
  'a visitor has no tickets');
select throws_ok($$ select public.open_support_ticket('other', 'Hello there', 'Hi', null, null, gen_random_uuid()) $$,
  '42501', 'Sign in first', 'a visitor opens no ticket');

-- Opening a ticket ------------------------------------------------------------------------------

select set_config('test.r1', gen_random_uuid()::text, true);
select pg_temp.keep('t1', pg_temp.open(pg_temp.u('a1'), 'other', '  Where is   my code? ',
  E'  I cannot find the code.\nCan you help?  ', null, null, current_setting('test.r1')::uuid));
select results_eq(
  $$ select user_id, category, subject, status, trade_id from public.support_tickets where id = pg_temp.id('t1') $$,
  $$ values (pg_temp.u('a1'), 'other'::text, 'Where is my code?'::text, 'waiting_us'::text, null::bigint) $$,
  'the ticket opens waiting for us, its subject on one line'
);
select is(
  (select body from public.support_messages where ticket_id = pg_temp.id('t1')),
  E'I cannot find the code.\nCan you help?',
  'the first message keeps its lines, without the spaces around it'
);
select is(
  pg_temp.open(pg_temp.u('a1'), 'other', 'Where is my code?', 'Again', null, null, current_setting('test.r1')::uuid),
  pg_temp.id('t1'), 'the same request opens nothing new'
);
select is((select count(*)::integer from public.support_messages where ticket_id = pg_temp.id('t1')), 1,
  'and adds no message');
select throws_ok(
  format($$ select pg_temp.open(pg_temp.u('b1'), 'other', 'Hello there', 'Hi', null, null, %L) $$,
    current_setting('test.r1')),
  '22023', 'This request id was already used', 'another account cannot reuse the request'
);
select is(
  (select count(*)::integer from public.notification_outbox
   where event = 'admin.support_ticket' and user_id = '00000000-0000-4000-8000-0000000000f0'
     and (payload ->> 'ticket_id')::bigint = pg_temp.id('t1')),
  1, 'the owner is told about the new ticket'
);

select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'refund') $$, '22023',
  'Choose what the ticket is about', 'an unknown category is refused');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other', ' ab ') $$, '22023',
  'Write a subject of 3 to 120 characters', 'a subject is at least three characters');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other', repeat('x', 121)) $$, '22023',
  'Write a subject of 3 to 120 characters', 'and at most 120');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other', 'A question', E' \n ') $$, '22023',
  'Write a message of up to 4000 characters', 'an empty message is refused');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other', 'A question', 'bad' || chr(7) || 'bell') $$,
  '22023', 'Write a message of up to 4000 characters', 'a control character is refused');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other', 'A question', repeat('x', 4001)) $$, '22023',
  'Write a message of up to 4000 characters', 'a message is at most 4000 characters');

-- A dispute names a closed trade the account joined.

select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'trade_dispute') $$, '22023',
  'Choose a closed trade you joined', 'a dispute needs a trade');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'trade_dispute', p_trade => pg_temp.trade('y')) $$,
  '22023', 'Choose a closed trade you joined', 'not one still running');
select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'trade_dispute', p_trade => pg_temp.trade('z')) $$,
  '22023', 'Choose a closed trade you joined', 'not one the account did not join');
select pg_temp.keep('t2', pg_temp.open(pg_temp.u('a1'), 'trade_dispute', 'The result of XAU/USD',
  p_trade => pg_temp.trade('x')));
select is((select trade_id from public.support_tickets where id = pg_temp.id('t2')), pg_temp.trade('x'),
  'a dispute keeps its trade');
select pg_temp.keep('t3', pg_temp.open(pg_temp.u('a1'), 'deposit', 'My deposit', p_trade => pg_temp.trade('x')));
select is((select trade_id from public.support_tickets where id = pg_temp.id('t3')), null::bigint,
  'any other ticket names no trade');

select throws_ok($$ select pg_temp.open(pg_temp.u('a1'), 'other') $$, 'PT429', 'Too many open tickets',
  'three open tickets at a time');

-- Closing, replying, reopening ------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok(format($$ select public.close_my_support_ticket(%s) $$, pg_temp.id('t1')), 'P0002',
  'No such ticket', 'another account cannot close it');
select throws_ok(format($$ select public.get_my_support_ticket(%s) $$, pg_temp.id('t1')), 'P0002',
  'No such ticket', 'nor read it');
select throws_ok(format($$ select pg_temp.reply(pg_temp.u('b1'), %s) $$, pg_temp.id('t1')), 'P0002',
  'No such ticket', 'nor write to it');

select pg_temp.as_user(pg_temp.u('a1'));
select lives_ok(format($$ select public.close_my_support_ticket(%s) $$, pg_temp.id('t1')),
  'the owner closes the ticket');
select results_eq(
  $$ select status, closed_by, closed_at is not null from public.support_tickets where id = pg_temp.id('t1') $$,
  $$ values ('closed'::text, pg_temp.u('a1'), true) $$,
  'closed by the account'
);
select lives_ok(format($$ select public.close_my_support_ticket(%s) $$, pg_temp.id('t1')),
  'closing it again changes nothing');
select lives_ok($$ select pg_temp.keep('t4', pg_temp.open(pg_temp.u('a1'), 'account', 'Close my account')) $$,
  'a closed ticket frees a place');

select set_config('test.m1', gen_random_uuid()::text, true);
select pg_temp.keep('m1', pg_temp.reply(pg_temp.u('a1'), pg_temp.id('t1'), 'One more thing.', null,
  current_setting('test.m1')::uuid));
select results_eq(
  $$ select status, closed_at, closed_by from public.support_tickets where id = pg_temp.id('t1') $$,
  $$ values ('waiting_us'::text, null::timestamptz, null::uuid) $$,
  'a reply opens a closed ticket again, waiting for us'
);
select is(
  pg_temp.reply(pg_temp.u('a1'), pg_temp.id('t1'), 'One more thing.', null, current_setting('test.m1')::uuid),
  pg_temp.id('m1'), 'the same reply is sent once'
);
select throws_ok(
  format($$ select pg_temp.reply(pg_temp.u('a1'), %s, 'x', null, %L) $$, pg_temp.id('t2'), current_setting('test.m1')),
  '22023', 'This request id was already used', 'a request id belongs to one ticket'
);
select is(
  (select count(*)::integer from public.notification_outbox
   where event = 'admin.support_reply' and (payload ->> 'ticket_id')::bigint = pg_temp.id('t1')),
  1, 'the owner is told about the reply'
);

-- Reading ----------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select id, status, messages from public.get_my_support_tickets() $$,
  $$ values (pg_temp.id('t4'), 'waiting_us'::text, 1), (pg_temp.id('t3'), 'waiting_us', 1),
            (pg_temp.id('t2'), 'waiting_us', 1), (pg_temp.id('t1'), 'waiting_us', 2) $$,
  'the account sees its tickets, the latest first (one transaction: same time, newest id first)'
);
select is(
  public.get_my_support_ticket(pg_temp.id('t2')) -> 'trade' ->> 'instrument', 'XAU/USD',
  'a dispute shows its trade'
);
select results_eq(
  $$ select (m ->> 'from_staff')::boolean, m ->> 'body', jsonb_array_length(m -> 'files')
     from jsonb_array_elements(public.get_my_support_ticket(pg_temp.id('t1')) -> 'messages') m $$,
  $$ values (false, E'I cannot find the code.\nCan you help?'::text, 0), (false, 'One more thing.', 0) $$,
  'every message in order, with its files'
);
select results_eq(
  $$ select accepting, response_hours, daily_tickets, daily_messages, open_tickets, files_per_message,
       tickets_today, messages_today, open_now from public.get_support_info() $$,
  $$ values (true, 24, 5, 30, 3, 3, 4, 5, 4) $$,
  'what the support screen shows, with what the account used today'
);

-- Files -------------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('c1'));
select ok(public.support_can_upload(pg_temp.path(pg_temp.u('c1'), 'f1', 'a')), 'a file into a new folder');
select ok(not public.support_can_upload(pg_temp.path(pg_temp.u('a1'), 'f1', 'a')), 'not into another account''s folder');
select ok(not public.support_can_upload(pg_temp.path(pg_temp.u('c1'), 'f1', 'a', 'exe')), 'not another kind of file');
select ok(not public.support_can_upload(pg_temp.u('c1')::text || '/front.png'), 'not outside a folder');
select pg_temp.upload(pg_temp.u('c1'), 'f1', 'a');
select pg_temp.upload(pg_temp.u('c1'), 'f1', 'b', 'application/pdf');
select pg_temp.upload(pg_temp.u('c1'), 'f1', 'c');
select pg_temp.as_user(pg_temp.u('c1'));
select ok(not public.support_can_upload(pg_temp.path(pg_temp.u('c1'), 'f1', 'd')), 'three files a message at most');

select throws_ok(format($$ select pg_temp.open(pg_temp.u('c1'), 'withdrawal', p_folder => %L) $$, pg_temp.folder('empty')),
  '22023', 'Upload the files again', 'an empty folder is refused');
select pg_temp.keep('c1', pg_temp.open(pg_temp.u('c1'), 'withdrawal', 'My withdrawal', p_folder => pg_temp.folder('f1')));
select results_eq(
  $$ select a.content_type, a.size_bytes from public.support_attachments a
     join public.support_messages m on m.id = a.message_id
     where m.ticket_id = pg_temp.id('c1') order by a.object_path $$,
  $$ select x.content_type, 2048::bigint from (
       select o.name, o.metadata ->> 'mimetype' as content_type from storage.objects o
       where o.bucket_id = 'support-attachments' and o.name like pg_temp.u('c1')::text || '/%'
     ) x order by x.name $$,
  'the message carries the three files'
);
select pg_temp.as_user(pg_temp.u('c1'));
select ok(not public.support_can_upload(pg_temp.path(pg_temp.u('c1'), 'f1', 'e')),
  'a folder a message took receives nothing more');
select throws_ok(format($$ select pg_temp.reply(pg_temp.u('c1'), %s, 'x', %L) $$, pg_temp.id('c1'), pg_temp.folder('f1')),
  '22023', 'Upload the files again', 'and is never sent twice');

select pg_temp.as_user(pg_temp.u('c1'));
select ok(public.support_can_open(pg_temp.path(pg_temp.u('c1'), 'f1', 'a')), 'the ticket''s owner opens its files');
select pg_temp.as_user(pg_temp.u('b1'));
select ok(not public.support_can_open(pg_temp.path(pg_temp.u('c1'), 'f1', 'a')), 'another account does not');
select pg_temp.owner();
select ok(public.support_can_open(pg_temp.path(pg_temp.u('c1'), 'f1', 'a')), 'support staff does');

-- Daily limits ------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('c1'));
select public.close_my_support_ticket(pg_temp.id('c1'));
select public.close_my_support_ticket(pg_temp.open(pg_temp.u('c1'), 'other'))
from generate_series(1, 4);
select throws_ok($$ select pg_temp.open(pg_temp.u('c1'), 'other') $$, 'PT429', 'No new tickets left today',
  'five new tickets a day');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('support.daily_messages', '"5"', now(), 'Test values', gen_random_uuid());
select throws_ok(format($$ select pg_temp.reply(pg_temp.u('c1'), %s) $$, pg_temp.id('c1')), 'PT429',
  'No messages left today', 'and a limit on messages');

-- What was said stays -----------------------------------------------------------------------------

select throws_ok($$ update public.support_messages set body = 'changed' where id = pg_temp.id('m1') $$,
  '23001', 'A support message or attachment never changes', 'a message never changes');
select throws_ok($$ delete from public.support_tickets where id = pg_temp.id('t1') $$,
  '23001', 'Support records are never deleted', 'a ticket is never deleted');
select throws_ok($$ update public.support_tickets set subject = 'Other' where id = pg_temp.id('t1') $$,
  '23001', 'A ticket changes only its state', 'a ticket changes only its state');
select throws_ok($$ delete from public.support_attachments $$,
  '23001', 'Support records are never deleted', 'a file record is never deleted');

-- Notifications -----------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select results_eq(
  $$ select distinct enabled, locked from public.get_my_notification_preferences() where category = 'support' $$,
  $$ values (true, true) $$,
  'support notifications are always on'
);
select throws_ok($$ select public.set_my_notification_preference('support', 'in_app', false) $$, 'PT409',
  'Security, money and support notifications cannot be switched off', 'and cannot be switched off');
select lives_ok($$ select * from public.get_my_notifications('support') $$, 'the center filters by support');

select * from finish();
rollback;
