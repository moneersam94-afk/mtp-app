begin;

create extension if not exists pgtap with schema extensions;

select plan(43);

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
  select ('00000000-0000-4000-8000-000000000c' || name)::uuid
$$;

create function pg_temp.fresh(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal2', 10) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.fresh('00000000-0000-4000-8000-0000000000f0') $$;

-- The owner, signed in with a code typed an hour ago.
create function pg_temp.stale_owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3600) $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

-- The emails of the accounts a list call returns, in its order.
create function pg_temp.emails(p_sql text) returns text language plpgsql as $$
declare
  found text;
begin
  perform pg_temp.owner();
  execute format('select string_agg(email, '','' order by n) from (select email, row_number() over () as n from (%s) x) y',
    p_sql) into found;
  return found;
end;
$$;

create function pg_temp.message(p_user uuid, p_title_ar text, p_title_en text, p_body text,
  p_request uuid default gen_random_uuid()) returns text language plpgsql as $$
begin
  perform pg_temp.owner();
  return pg_temp.hint(format('select public.admin_message_subscriber(%L, %L, %L, %L, %L, %L)',
    p_user, p_title_ar, p_title_en, p_body, p_body, p_request));
end;
$$;

create function pg_temp.payload(p_user uuid, p_event text) returns jsonb language sql as
  $$ select payload from public.notification_outbox where user_id = p_user and event = p_event order by id desc limit 1 $$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

create function pg_temp.emailed(p_event text) returns integer language sql as $$
  select count(*)::integer from private.notification_email_deliveries d
  join public.notification_outbox o on o.id = d.outbox_id where o.event = p_event
$$;

insert into auth.users (id, email, email_confirmed_at, last_sign_in_at) values
  (pg_temp.u('a1'), 'a@example.test', now(), now() - interval '3 days'),
  (pg_temp.u('b1'), 'b@example.test', now(), now()),
  (pg_temp.u('c1'), 'c@example.test', now(), null),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now(), null);
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
update public.profiles set language = 'en' where id = pg_temp.u('b1');

-- a1 has money, part of it in the casino, and an approved identity; b1 has nothing and reads English; c1 is frozen.
select pg_temp.fund(pg_temp.u('a1'), '500');
select private.post_transaction('casino_transfer_in', 'casino-in-test:a1', jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '100'),
  jsonb_build_object('account', private.ledger_account('casino', pg_temp.u('a1')), 'amount', '-100')));
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
select pg_temp.owner();
select public.freeze_account(pg_temp.u('c1'), 'Account takeover suspected', null, gen_random_uuid());

-- What exists ---------------------------------------------------------------------------------

select ok(
  exists (select 1 from public.role_permissions
          where role_key = 'owner' and permission_key = 'subscribers.message'),
  'the owner holds subscribers.message'
);
select ok(
  not has_function_privilege('anon', 'public.admin_broadcast(text, text, text, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_list_subscribers(text, text, text, boolean, text, integer)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.subscriber_rows(text, text, text, boolean, text)', 'EXECUTE'),
  'visitors cannot call them; the helper stays private'
);

-- Who may act -----------------------------------------------------------------------------------

select pg_temp.fresh(pg_temp.u('b1'));
select throws_ok('select * from public.admin_list_subscribers()',
  '42501', 'Permission required: subscribers.read', 'a subscriber cannot list the others');
select throws_ok(format('select public.admin_message_subscriber(%L, null, ''Hi'', null, ''Hello'', gen_random_uuid())',
  pg_temp.u('a1')), '42501', 'Permission required: subscribers.message', 'nor write to them');
select throws_ok(format('select * from public.admin_subscriber_audit(%L)', pg_temp.u('a1')),
  '42501', 'Permission required: audit.read', 'nor read their audit trail');
select pg_temp.stale_owner();
select throws_ok('select * from public.admin_export_subscribers()',
  '42501', 'A fresh two-factor code is required', 'an export needs a fresh code');
select throws_ok('select public.admin_broadcast(null, ''Hi'', null, ''Hello'', gen_random_uuid())',
  '42501', 'A fresh two-factor code is required', 'and so does a message to everyone');
select is((select count(*)::integer from public.admin_list_subscribers()), 4,
  'the list itself needs no fresh code');

-- The list ------------------------------------------------------------------------------------

select is((select matches from public.admin_list_subscribers() limit 1), 4::bigint, 'four accounts in all');
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_kyc => ''approved'')'),
  'a@example.test', 'by identity check');
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_state => ''frozen'')'),
  'c@example.test', 'by standing');
-- Everyone was created in this transaction, at the same time: the account id decides.
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_state => ''active'', p_sort => ''oldest'')'),
  'owner@example.test,a@example.test,b@example.test', 'the active ones');
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_has_balance => true)'),
  'a@example.test', 'those holding money');
select is((select available || ' / ' || total from public.admin_list_subscribers(p_has_balance => true)),
  '400.000000 / 500.000000', 'with all they hold, the casino included');
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_sort => ''balance'') limit 1'),
  'a@example.test', 'most money first');
select is(pg_temp.emails('select * from public.admin_list_subscribers(p_sort => ''last_sign_in'') limit 2'),
  'b@example.test,a@example.test', 'latest sign-in first');
select is(pg_temp.emails('select * from public.admin_list_subscribers(''b@ex'')'), 'b@example.test',
  'a query still searches');
select is((select count(*)::integer from public.admin_list_subscribers(p_page => 2)), 0, 'pages of 50');
select is(pg_temp.hint('select * from public.admin_list_subscribers(p_state => ''gone'')'), '22023:filter',
  'an unknown filter is refused');
select is(pg_temp.hint('select * from public.admin_list_subscribers(''ab'')'), '22023:short',
  'and a query too short');

-- The export ----------------------------------------------------------------------------------

select pg_temp.owner();
select is((select count(*)::integer from public.admin_export_subscribers()), 4, 'the export has every match');
select is((select in_trades || ' ' || casino || ' ' || language from public.admin_export_subscribers(p_has_balance => true)),
  '0.000000 100.000000 ar', 'with each balance and the language');
select is((select after from public.audit_log where action = 'subscriber.export' order by id desc limit 1),
  '{"kyc": null, "rows": 1, "sort": "newest", "query": null, "state": null, "has_balance": true}'::jsonb,
  'each export is recorded with its filters and size');

-- A message to one ------------------------------------------------------------------------------

select is(pg_temp.message(pg_temp.u('b1'), null, 'About your ticket', 'We fixed it.',
  '00000000-0000-4000-8000-0000000000e1'), 'no error', 'the admin writes to b1');
select is(pg_temp.payload(pg_temp.u('b1'), 'account.message') - 'message_id',
  '{"title": "About your ticket", "body": "We fixed it."}'::jsonb, 'b1 is told in the app');
select is(pg_temp.emailed('account.message'), 1, 'and by email');
select is(pg_temp.message(pg_temp.u('b1'), null, 'About your ticket', 'We fixed it.',
  '00000000-0000-4000-8000-0000000000e1'), 'no error', 'sending the same request again');
select is(pg_temp.outbox(pg_temp.u('b1'), 'account.message'), 1, 'changes nothing');
select is(pg_temp.message(pg_temp.u('a1'), null, 'Hi', 'Hello', '00000000-0000-4000-8000-0000000000e1'),
  '22023:', 'the same request id for someone else is refused');
select is(pg_temp.message(pg_temp.u('a1'), 'مرحبا', 'Hello', 'Hi'), 'no error', 'a message in both languages');
select is(pg_temp.payload(pg_temp.u('a1'), 'account.message') ->> 'title', 'مرحبا',
  'reaches a1 in Arabic, the language of the account');
select is(pg_temp.message(pg_temp.u('a1'), ' ', null, 'Hi'), '22023:title', 'a title is needed');
select is(pg_temp.message(pg_temp.u('a1'), 'Hi', null, repeat('x', 2001)), '22023:body', 'a body has a limit');
select is((select count(*)::integer from public.audit_log
           where action = 'subscriber.message' and target_id = pg_temp.u('b1')::text), 1,
  'the message is recorded once');

-- A message to everyone -------------------------------------------------------------------------

select pg_temp.owner();
select is(pg_temp.hint('select public.admin_broadcast(''تحديث'', ''Update'', ''نص'', ''Text'', ''00000000-0000-4000-8000-0000000000e2'')'),
  'no error', 'the admin writes to everyone');
select is((select count(*)::integer from public.notification_outbox where event = 'announcement.broadcast'), 3,
  'everyone who can sign in is told, the frozen account is not');
select is(array[pg_temp.payload(pg_temp.u('a1'), 'announcement.broadcast') ->> 'title',
                pg_temp.payload(pg_temp.u('b1'), 'announcement.broadcast') ->> 'title'],
  array['تحديث', 'Update'], 'each in their language');
select is(pg_temp.emailed('announcement.broadcast'), 0, 'in the app only, never by email');
select is(pg_temp.hint('select public.admin_broadcast(''تحديث'', ''Update'', ''نص'', ''Text'', ''00000000-0000-4000-8000-0000000000e2'')')
  || ' ' || (select count(*) from public.notification_outbox where event = 'announcement.broadcast'),
  'no error 3', 'sending it again changes nothing');
select is((select (public.admin_list_messages() -> 0 ->> 'recipients')::integer), 3, 'the admin sees it with its reach');

-- One account -------------------------------------------------------------------------------------

select public.admin_open_subscriber(pg_temp.u('a1'));
select is((select string_agg(action, ',' order by id) from public.admin_subscriber_audit(pg_temp.u('a1'))),
  'subscriber.message', 'a1''s audit trail has what was done to it, not the profile openings');
insert into public.support_tickets (user_id, request_id, category, subject)
values (pg_temp.u('a1'), gen_random_uuid(), 'account', 'Change my name');
select is(public.admin_subscriber_activity(pg_temp.u('a1')) - 'tickets',
  '{"casino": "100.000000", "in_positions": "0.000000", "positions": []}'::jsonb,
  'the profile shows the margin in positions and the casino balance');
select is(jsonb_array_length(public.admin_subscriber_activity(pg_temp.u('a1')) -> 'tickets'), 1,
  'and the support tickets');

select * from finish();
rollback;
