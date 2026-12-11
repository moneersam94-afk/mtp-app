begin;

create extension if not exists pgtap with schema extensions;

select plan(53);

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


create function pg_temp.staff_reply(p_ticket bigint, p_body text default 'We are checking it.',
  p_folder uuid default null, p_close boolean default false, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_reply_support_ticket(p_ticket, p_body, p_folder, p_close, p_request);
end;
$$;

create function pg_temp.owner_id() returns uuid language sql immutable as
  $$ select '00000000-0000-4000-8000-0000000000f0'::uuid $$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

create function pg_temp.audits(p_action text, p_target text) returns integer language sql as
  $$ select count(*)::integer from public.audit_log where action = p_action and target_id = p_target $$;

-- Three tickets: t1 (a1, a question), t2 (a1, a dispute about x, with a file), t3 (b1).
select pg_temp.upload(pg_temp.u('a1'), 'a1-files', 'shot');
select pg_temp.keep('t1', pg_temp.open(pg_temp.u('a1'), 'deposit', 'Deposit not credited'));
select pg_temp.keep('t2', pg_temp.open(pg_temp.u('a1'), 'trade_dispute', 'Gold result', 'The result looks wrong.',
  pg_temp.trade('x'), pg_temp.folder('a1-files')));
select pg_temp.keep('t3', pg_temp.open(pg_temp.u('b1'), 'withdrawal', 'Withdrawal pending'));

-- Who may use the team's side ---------------------------------------------------------------------

select ok(
  not has_function_privilege('anon', 'public.admin_list_support_tickets(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_reply_support_ticket(bigint, text, uuid, boolean, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_save_support_reply(bigint, text, text, text, text)', 'EXECUTE'),
  'visitors cannot call the team''s functions'
);
select ok(
  not has_table_privilege('authenticated', 'public.support_canned_replies', 'SELECT')
    and not has_table_privilege('authenticated', 'public.support_canned_replies', 'INSERT'),
  'canned replies are reached only through the functions'
);
select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select * from public.admin_list_support_tickets('waiting_us') $$, '42501', null,
  'a subscriber cannot read the inbox');
select throws_ok($$ select public.admin_reply_support_ticket(1, 'Hi', null, false, gen_random_uuid()) $$, '42501', null,
  'a subscriber cannot answer as the team');
select throws_ok($$ select public.admin_save_support_reply(null, 'T', null, 'B', null) $$, '42501', null,
  'a subscriber cannot write canned replies');
select pg_temp.sign_in(pg_temp.owner_id(), 'aal1', null);
select throws_ok($$ select * from public.admin_support_counts() $$, '42501', null,
  'the owner needs a two-factor session');

-- The inbox --------------------------------------------------------------------------------------

select pg_temp.owner();
select results_eq($$ select * from public.admin_support_counts() $$,
  $$ values (3, 0, 0, 0) $$, 'three tickets wait for the team, none overdue yet');
select results_eq(
  $$ select id from public.admin_list_support_tickets('waiting_us') $$,
  $$ values (pg_temp.id('t1')), (pg_temp.id('t2')), (pg_temp.id('t3')) $$,
  'waiting for the team: the longest wait first'
);
select is(
  (select email || ' ' || (files::text) from public.admin_list_support_tickets('waiting_us') where id = pg_temp.id('t2')),
  'a@example.test 1', 'each line says who wrote and how many files'
);
update public.support_tickets set updated_at = now() - interval '25 hours' where id = pg_temp.id('t3');
select results_eq(
  $$ select id, overdue from public.admin_list_support_tickets('waiting_us') $$,
  $$ values (pg_temp.id('t3'), true), (pg_temp.id('t1'), false), (pg_temp.id('t2'), false) $$,
  'past the 24-hour target: first, and marked'
);
select results_eq($$ select overdue from public.admin_support_counts() $$, $$ values (1) $$,
  'the counts say how many are overdue');
select throws_ok($$ select * from public.admin_list_support_tickets('open') $$, '22023', null,
  'an unknown state is refused');

-- One ticket -------------------------------------------------------------------------------------

select is(
  (select public.admin_get_support_ticket(pg_temp.id('t2')) -> 'user' ->> 'email'),
  'a@example.test', 'the ticket shows its subscriber'
);
select is(
  (select ((public.admin_get_support_ticket(pg_temp.id('t2')) -> 'user') ->> 'language')
    || ' ' || ((public.admin_get_support_ticket(pg_temp.id('t2')) -> 'user') ->> 'kyc')),
  'ar unverified', 'with the language and the identity status'
);
select is(
  (select (public.admin_get_support_ticket(pg_temp.id('t2')) -> 'trade') ->> 'code'),
  (select code from public.trades where id = pg_temp.trade('x')),
  'a dispute shows its trade'
);
select is(
  (select (public.admin_get_support_ticket(pg_temp.id('t2')) -> 'trade') ->> 'amount'),
  '100.000000', 'and the subscriber''s amount in it'
);
select ok(
  (select (public.admin_get_support_ticket(pg_temp.id('t2')) -> 'trade') ? 'net'),
  'and the subscriber''s result'
);
select is(
  (select public.admin_get_support_ticket(pg_temp.id('t1')) -> 'trade'),
  'null'::jsonb, 'any other ticket has no trade'
);
select is(
  (select jsonb_array_length(public.admin_get_support_ticket(pg_temp.id('t2')) -> 'messages' -> 0 -> 'files')),
  1, 'messages come with their files'
);
select throws_ok($$ select public.admin_get_support_ticket(-1) $$, 'P0002', null, 'an unknown ticket');

-- Answering ----------------------------------------------------------------------------------------

select pg_temp.keep('m1', pg_temp.staff_reply(pg_temp.id('t1'), p_request => md5('m1')::uuid));
select is(pg_temp.status('t1'), 'waiting_you', 'after the team''s answer the ticket waits for the subscriber');
select is(
  (select from_staff::text || ' ' || author_id::text from public.support_messages where id = pg_temp.id('m1')),
  'true ' || pg_temp.owner_id()::text, 'the answer is the team''s, and records who wrote it'
);
select is(pg_temp.outbox(pg_temp.u('a1'), 'support.replied'), 1, 'the subscriber is told');
select is(pg_temp.audits('support.reply', pg_temp.id('t1')::text), 1, 'the answer is in the audit log');
select is(pg_temp.staff_reply(pg_temp.id('t1'), p_request => md5('m1')::uuid), pg_temp.id('m1'),
  'the same request id returns the same answer');
select is((select count(*)::integer from public.support_messages where ticket_id = pg_temp.id('t1')), 2,
  'and writes nothing more');
select throws_ok($$ select pg_temp.staff_reply(pg_temp.id('t2'), p_request => md5('m1')::uuid) $$, '22023',
  'This request id was already used', 'a request id belongs to one answer');
select throws_ok($$ select pg_temp.staff_reply(pg_temp.id('t1'), '   ') $$, '22023', null, 'an empty answer is refused');
select throws_ok($$ select pg_temp.staff_reply(-1) $$, 'P0002', null, 'an answer needs a ticket');

select pg_temp.as_user(pg_temp.u('a1'));
select ok(
  (select (m -> 'from_staff')::boolean and not (m ? 'author')
   from jsonb_array_elements(public.get_my_support_ticket(pg_temp.id('t1')) -> 'messages') m
   where (m ->> 'id')::bigint = pg_temp.id('m1')),
  'the subscriber sees the team''s answer, never who wrote it'
);

-- Files from the team: its own folder, and no daily count.
insert into storage.objects (bucket_id, name, owner, metadata)
select 'support-attachments', pg_temp.path(pg_temp.owner_id(), 'old-' || n, 'f' || n), pg_temp.owner_id(),
  '{"mimetype": "image/png", "size": 10}'::jsonb
from generate_series(1, 95) n;
select pg_temp.owner();
select ok(public.support_can_upload(pg_temp.path(pg_temp.owner_id(), 'staff-files', 'one')),
  'the team may upload past a subscriber''s daily count');
insert into storage.objects (bucket_id, name, owner, metadata)
select 'support-attachments', pg_temp.path(pg_temp.u('c1'), 'old-' || n, 'f' || n), pg_temp.u('c1'),
  '{"mimetype": "image/png", "size": 10}'::jsonb
from generate_series(1, 95) n;
select pg_temp.as_user(pg_temp.u('c1'));
select ok(not public.support_can_upload(pg_temp.path(pg_temp.u('c1'), 'more-files', 'one')),
  'a subscriber still may not');
select pg_temp.upload(pg_temp.owner_id(), 'staff-files', 'one');
select pg_temp.upload(pg_temp.owner_id(), 'staff-files', 'two', 'application/pdf');
select pg_temp.keep('m2', pg_temp.staff_reply(pg_temp.id('t2'), 'See the attached proof.', pg_temp.folder('staff-files')));
select is((select count(*)::integer from public.support_attachments where message_id = pg_temp.id('m2')), 2,
  'the answer carries the team''s files');
select pg_temp.as_user(pg_temp.u('a1'));
select ok(public.support_can_open(pg_temp.path(pg_temp.owner_id(), 'staff-files', 'one')),
  'the ticket''s subscriber opens them');
select pg_temp.as_user(pg_temp.u('b1'));
select ok(not public.support_can_open(pg_temp.path(pg_temp.owner_id(), 'staff-files', 'one')),
  'nobody else does');

-- Answer and close at once, and close alone.
select pg_temp.staff_reply(pg_temp.id('t3'), 'Sent today. Closing this ticket.', p_close => true);
select is(
  (select status || ' ' || closed_by::text from public.support_tickets where id = pg_temp.id('t3')),
  'closed ' || pg_temp.owner_id()::text, 'an answer can close the ticket'
);
select is(pg_temp.outbox(pg_temp.u('b1'), 'support.closed'), 1, 'and the subscriber is told it closed');
select pg_temp.owner();
select public.admin_close_support_ticket(pg_temp.id('t2'));
select is(pg_temp.status('t2'), 'closed', 'the team closes a ticket without an answer');
select is(pg_temp.audits('support.close', pg_temp.id('t2')::text), 1, 'which is in the audit log');
select public.admin_close_support_ticket(pg_temp.id('t2'));
select is(pg_temp.audits('support.close', pg_temp.id('t2')::text), 1, 'closing it again changes nothing');
select results_eq($$ select * from public.admin_support_counts() $$,
  $$ values (0, 1, 2, 0) $$, 'the counts follow');
select is(pg_temp.reply(pg_temp.u('a1'), pg_temp.id('t2'), 'One more thing.') > 0, true,
  'the subscriber can still write');
select is(pg_temp.status('t2'), 'waiting_us', 'which opens it for the team again');

-- Canned replies ----------------------------------------------------------------------------------

select pg_temp.owner();
select is_empty($$ select * from public.admin_list_support_replies() $$, 'no canned replies are shipped');
select pg_temp.keep('c1', public.admin_save_support_reply(null, ' Deposit received ', null,
  'وصل إيداعك وهو في رصيدك.', null));
select results_eq(
  $$ select title_ar, title_en, body_en from public.admin_list_support_replies() $$,
  $$ values ('Deposit received'::text, null::text, null::text) $$,
  'one language is enough; the other stays missing until written'
);
select public.admin_save_support_reply(pg_temp.id('c1'), 'وصل الإيداع', 'Deposit received',
  'وصل إيداعك وهو في رصيدك.', 'Your deposit arrived and is in your balance.');
select results_eq(
  $$ select title_en, body_en from public.admin_list_support_replies() $$,
  $$ values ('Deposit received'::text, 'Your deposit arrived and is in your balance.'::text) $$,
  'a canned reply is edited'
);
select is(pg_temp.audits('support.canned_reply.save', pg_temp.id('c1')::text), 2,
  'writing and editing are in the audit log');
select throws_ok($$ select public.admin_save_support_reply(null, '  ', null, 'Text', null) $$, '22023',
  'Write a title of up to 80 characters', 'a title is required');
select throws_ok($$ select public.admin_save_support_reply(null, 'Title', null, null, ' ') $$, '22023',
  'Write a text of up to 4000 characters', 'a text is required');
select throws_ok($$ select public.admin_save_support_reply(-1, 'Title', null, 'Text', null) $$, 'P0002', null,
  'editing needs a canned reply');
select public.admin_delete_support_reply(pg_temp.id('c1'));
select is_empty($$ select * from public.admin_list_support_replies() $$, 'a canned reply is deleted');
select is(
  (select before ->> 'title_en' from public.audit_log
   where action = 'support.canned_reply.delete' and target_id = pg_temp.id('c1')::text),
  'Deposit received', 'and the audit log keeps what it said'
);
select throws_ok($$ select public.admin_delete_support_reply(-1) $$, 'P0002', null, 'deleting needs a canned reply');

select * from finish();
rollback;
