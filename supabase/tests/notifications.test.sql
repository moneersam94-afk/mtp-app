begin;

create extension if not exists pgtap with schema extensions;

select plan(67);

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
  select ('00000000-0000-4000-8000-0000000009' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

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

-- An event for an account, written to the outbox as the operations do.
create sequence pg_temp.event_seq;
create function pg_temp.emit(p_user uuid, p_event text, p_payload jsonb default '{}')
returns bigint language sql as $$
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, p_event, p_payload, 'test-event-' || nextval('pg_temp.event_seq')::text)
  returning id
$$;

create function pg_temp.count(p_user uuid, p_event text default null) returns integer language sql as $$
  select count(*)::integer from public.notifications
  where user_id = p_user and (p_event is null or event = p_event)
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a1@example.test'), (pg_temp.u('b1'), 'b1@example.test'),
  (pg_temp.u('c1'), 'c1@example.test'), (pg_temp.u('d1'), 'd1@example.test'),
  (pg_temp.u('e1'), 'e1@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- What exists ----------------------------------------------------------------------------------

select is(private.setting_numeric('notifications.hourly_limit'), 30::numeric, 'at most 30 an hour');
select is(private.setting_duration('notifications.retention'), interval '12 months', 'read ones are kept 12 months');
select is((select language from public.profiles where id = pg_temp.u('a1')), 'ar', 'an account starts in Arabic');
select is(
  (select count(*)::integer from public.notification_events
   where category in ('security', 'money', 'admin') and not locked),
  0, 'security, money and the admin''s events are all locked'
);
select is(
  (select string_agg(event, ',' order by event) from public.notification_events where not in_app),
  'account.closed,account.email_changed_old,security.email_code',
  'only the withdrawal email code and the notices to an address being removed stay out of the app'
);
select is(
  (select string_agg(event, ',' order by event) from public.notification_events where not locked),
  'academy.task_done,announcement.broadcast,'
    || 'competition.ended,demo.auto_joined,demo.auto_skipped,demo.order_expired,demo.order_filled,demo.position_closed,'
    || 'demo.trade_cancelled,demo.trade_closed,house.order_cancelled,house.order_expired,house.order_filled,'
    || 'level.upgraded,rank.upgraded,referral.share,trade.auto_joined,trade.auto_skipped,trade.new', 'what may be muted'
);
select throws_ok(
  format('insert into public.notification_outbox (user_id, event, payload, dedupe_key) values (%L, ''trade.unknown'', ''{}'', ''unknown-1'')',
    pg_temp.u('a1')),
  '23503', null, 'an event outside the catalog cannot be written'
);
select throws_ok('insert into public.notification_events values (''x.y'', ''trades'', false, true)', '23001',
  'The notification catalog changes only through a migration', 'the catalog takes nothing new');
select throws_ok('update public.notification_events set locked = false where event = ''trade.closed''', '23001',
  'The notification catalog changes only through a migration', 'nor changes');
select throws_ok('delete from public.notification_events where event = ''trade.new''', '23001',
  'The notification catalog changes only through a migration', 'nor loses an event');
select ok(
  has_table_privilege('authenticated', 'public.notifications', 'SELECT')
    and not has_table_privilege('authenticated', 'public.notifications', 'INSERT')
    and not has_table_privilege('authenticated', 'public.notifications', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.notifications', 'DELETE')
    and not has_table_privilege('anon', 'public.notifications', 'SELECT')
    and not has_table_privilege('authenticated', 'public.notification_preferences', 'SELECT')
    and not has_table_privilege('authenticated', 'public.notification_events', 'SELECT'),
  'signed-in accounts may only read notifications (for the live update); nothing else is open'
);
select ok(
  (select qual like '%user_id = ( SELECT auth.uid()%' from pg_policies
   where schemaname = 'public' and tablename = 'notifications' and policyname = 'notifications_read_own'
     and cmd = 'SELECT'),
  'and only their own'
);
select ok(
  has_function_privilege('authenticated', 'public.get_my_notifications(text, bigint, integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_my_notification_preference(text, text, boolean)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_notifications(text, bigint, integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.set_my_language(text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.clear_old_notifications()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.deliver_in_app()', 'EXECUTE'),
  'the account functions are for signed-in callers; the rest stays private'
);

-- Delivery -------------------------------------------------------------------------------------

select pg_temp.emit(pg_temp.u('a1'), 'withdrawal.requested', '{"withdrawal_id": 7, "amount": "50"}');
select is(
  (select category || ' ' || (payload ->> 'amount') || ' ' || (read_at is null)::text
   from public.notifications where user_id = pg_temp.u('a1') and event = 'withdrawal.requested'),
  'money 50 true', 'an event arrives in the account''s center, unread, as written'
);
select ok(
  (select n.outbox_id = o.id from public.notifications n join public.notification_outbox o on o.id = n.outbox_id
   where n.user_id = pg_temp.u('a1') and n.event = 'withdrawal.requested'),
  'linked to its outbox row'
);
select pg_temp.emit(pg_temp.u('a1'), 'security.email_code', '{"code": "123456"}');
select is(pg_temp.count(pg_temp.u('a1'), 'security.email_code'), 0, 'the email code never shows in the app');
select is((select count(*)::integer from public.notifications where payload ? 'code' and event = 'security.email_code'), 0,
  'nor anywhere in the center');

-- b mutes trades in the app: news stops, what changes b's own trades does not.
select pg_temp.as_user(pg_temp.u('b1'));
select public.set_my_notification_preference('trades', 'in_app', false);
select pg_temp.emit(pg_temp.u('b1'), 'trade.new', '{"trade_id": 1}');
select pg_temp.emit(pg_temp.u('b1'), 'trade.auto_joined', '{"trade_id": 1}');
select pg_temp.emit(pg_temp.u('b1'), 'trade.closed', '{"trade_id": 1}');
select is(pg_temp.count(pg_temp.u('b1')), 1, 'a muted category is not shown');
select is(pg_temp.count(pg_temp.u('b1'), 'trade.closed'), 1, 'a locked event in it still is');
select public.set_my_notification_preference('trades', 'email', false);
select pg_temp.emit(pg_temp.u('b1'), 'referral.share', '{"generation": 1}');
select is(pg_temp.count(pg_temp.u('b1'), 'referral.share'), 1, 'another category is not affected');
select public.set_my_notification_preference('trades', 'in_app', true);
select pg_temp.emit(pg_temp.u('b1'), 'trade.new', '{"trade_id": 2}');
select is(pg_temp.count(pg_temp.u('b1'), 'trade.new'), 1, 'switched back on, it arrives again');

-- c reaches the hourly limit: 30 that may be muted, then nothing more of those.
select pg_temp.emit(pg_temp.u('c1'), 'trade.new', jsonb_build_object('trade_id', n)) from generate_series(1, 30) n;
select is(pg_temp.count(pg_temp.u('c1')), 30, '30 in an hour arrive');
select pg_temp.emit(pg_temp.u('c1'), 'trade.new', '{"trade_id": 31}');
select is(pg_temp.count(pg_temp.u('c1')), 30, 'the 31st does not');
select pg_temp.emit(pg_temp.u('c1'), 'withdrawal.approved', '{"withdrawal_id": 1}');
select pg_temp.emit(pg_temp.u('c1'), 'account.suspended', '{}');
select is(pg_temp.count(pg_temp.u('c1')), 32, 'money and security always do, and are not counted');
select pg_temp.emit(pg_temp.u('d1'), 'trade.new', jsonb_build_object('trade_id', n)) from generate_series(1, 29) n;
select pg_temp.emit(pg_temp.u('d1'), 'trade.new', '{"trade_id": 30}');
select is(pg_temp.count(pg_temp.u('d1')), 30, 'the limit is per account');
-- e has 30 money notices this hour: they do not use up the limit.
select pg_temp.emit(pg_temp.u('e1'), 'withdrawal.approved', jsonb_build_object('withdrawal_id', n))
  from generate_series(1, 30) n;
select pg_temp.emit(pg_temp.u('e1'), 'trade.new', '{"trade_id": 1}');
select is(pg_temp.count(pg_temp.u('e1'), 'trade.new'), 1, 'locked notices do not count toward the limit');
alter table public.notifications disable trigger guard;
update public.notifications set created_at = now() - interval '61 minutes' where user_id = pg_temp.u('c1');
alter table public.notifications enable trigger guard;
select pg_temp.emit(pg_temp.u('c1'), 'trade.new', '{"trade_id": 32}');
select is(pg_temp.count(pg_temp.u('c1'), 'trade.new'), 31, 'an hour later they arrive again');

-- New events -------------------------------------------------------------------------------------

-- A new trade: every account hears of it once, with its code.
insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap, min_per_user, max_per_user,
  stop_loss_level, max_loss_percent, allow_auto, created_by)
values ('XAU/USD', 'NOTIFY01', now(), now() + interval '1 hour', 1000, 10, 500, 1950.5, 5, true,
  '00000000-0000-4000-8000-0000000000f0');
select is(
  (select count(distinct user_id)::integer from public.notification_outbox
   where event = 'trade.new' and payload ->> 'code' = 'NOTIFY01'),
  (select count(*)::integer from public.profiles), 'every account is told of a new trade'
);
select is(
  (select payload ->> 'instrument' from public.notifications
   where user_id = pg_temp.u('a1') and event = 'trade.new' and payload ->> 'code' = 'NOTIFY01'),
  'XAU/USD', 'with its instrument and code'
);

-- A deposit credited, one held, and that one released by the admin.
insert into public.deposit_addresses (provider, currency, address, derivation_index, user_id, assigned_at)
values ('self', 'usdt_bep20', '0x' || repeat('b', 40), 900, pg_temp.u('a1'), now());
insert into public.deposits (provider, provider_payment_id, address, user_id, currency, amount, fee,
  reported_amount, status, ledger_transaction_id)
values ('self', 'notify-credited', '0x' || repeat('b', 40), pg_temp.u('a1'), 'usdt_bep20', 25, 0, '25',
  'credited', private.post_transaction('deposit', 'notify-credited', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '25'),
    jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '-25'))));
select is(
  (select payload ->> 'amount' from public.notifications where user_id = pg_temp.u('a1') and event = 'deposit.credited'),
  '25.000000', 'a credited deposit is announced with its amount'
);
insert into public.deposits (provider, provider_payment_id, address, user_id, currency, amount, fee,
  reported_amount, status, hold_reason, ledger_transaction_id)
values ('self', 'notify-held', '0x' || repeat('b', 40), pg_temp.u('a1'), 'usdt_bep20', 4, 0, '4', 'held',
  'below_minimum', private.post_transaction('deposit_held', 'notify-held', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '4'),
    jsonb_build_object('account', private.ledger_account('pending_deposits'), 'amount', '-4'))));
select is(
  (select (payload ->> 'reason') || ' ' || (payload ->> 'amount') from public.notifications
   where user_id = pg_temp.u('a1') and event = 'deposit.held'),
  'below_minimum 4.000000', 'a held one, with the reason'
);
insert into public.deposits (provider, provider_payment_id, address, currency, reported_amount, status, hold_reason)
values ('self', 'notify-unknown', '0x' || repeat('c', 40), 'usdt_bep20', '9', 'held', 'unknown_address');
select is((select count(*)::integer from public.notification_outbox where payload ->> 'deposit_id' =
  (select id::text from public.deposits where provider_payment_id = 'notify-unknown')), 0,
  'money to an unknown address has no one to tell yet');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10);
select public.release_held_deposit((select id from public.deposits where provider_payment_id = 'notify-held'),
  'Below the minimum, accepted once', gen_random_uuid(), null, null);
select is(
  (select payload ->> 'amount' from public.notifications where user_id = pg_temp.u('a1') and event = 'deposit.released'),
  '4.000000', 'releasing it is announced'
);
select pg_temp.sign_out();

-- The account's side -----------------------------------------------------------------------------

select is(pg_temp.hint('select * from public.get_my_notifications()'), '42501:', 'a visitor reads nothing');
select is(pg_temp.hint('select public.get_my_unread_count()'), '42501:', 'nor counts');
select is(pg_temp.hint('select public.mark_my_notifications_read()'), '42501:', 'nor marks anything');
select is(pg_temp.hint('select public.set_my_language(''en'')'), '42501:', 'nor sets a language');

select pg_temp.as_user(pg_temp.u('a1'));
select is(
  (select array_agg(id order by id desc) from public.get_my_notifications()),
  (select array_agg(id order by id desc) from public.notifications where user_id = pg_temp.u('a1')),
  'an account reads its own notifications, newest first'
);
select is((select count(*)::integer from public.get_my_notifications('money')),
  (select count(*)::integer from public.notifications where user_id = pg_temp.u('a1') and category = 'money'),
  'by category');
select is(
  (select array_agg(id) from public.get_my_notifications(null, null, 2)),
  (select array_agg(id) from (select id from public.notifications where user_id = pg_temp.u('a1')
    order by id desc limit 2) x),
  'a page at a time'
);
select is(
  (select max(id) from public.get_my_notifications(null, (select min(id) from public.get_my_notifications(null, null, 2)))),
  (select id from public.notifications where user_id = pg_temp.u('a1') order by id desc offset 2 limit 1),
  'the next page starts after the last one seen'
);
select is(pg_temp.hint('select * from public.get_my_notifications(''gossip'')'), '22023:category', 'an unknown category is refused');
select is(pg_temp.hint('select * from public.get_my_notifications(null, null, 101)'), '22023:limit', 'at most 100 at a time');
select is(public.get_my_unread_count(), pg_temp.count(pg_temp.u('a1')), 'everything starts unread');

select is(public.mark_my_notifications_read(array[
  (select max(id) from public.notifications where user_id = pg_temp.u('a1')),
  (select max(id) from public.notifications where user_id = pg_temp.u('b1'))]), 1,
  'marking another account''s notification changes nothing');
select is(pg_temp.count(pg_temp.u('b1')) - (select count(*)::integer from public.notifications
  where user_id = pg_temp.u('b1') and read_at is null), 0, 'b''s stay unread');
select is(public.get_my_unread_count(), pg_temp.count(pg_temp.u('a1')) - 1, 'one read');
select is(public.mark_my_notifications_read(), pg_temp.count(pg_temp.u('a1')) - 1, 'then all the rest');
select is(public.get_my_unread_count(), 0, 'nothing unread');
select is(public.mark_my_notifications_read(), 0, 'marking again changes nothing');

-- Read straight from the table, as the live update does: only one's own rows.
select set_config('test.own', pg_temp.count(pg_temp.u('a1'))::text, true);
set local role authenticated;
select is((select count(*)::integer from public.notifications), current_setting('test.own')::integer,
  'the table shows an account only its own rows');
reset role;

select throws_ok(
  format('update public.notifications set read_at = now() where user_id = %L', pg_temp.u('a1')),
  '23001', 'A notification changes only once, when it is read', 'read once'
);
select throws_ok(
  format('update public.notifications set payload = ''{}'' where user_id = %L', pg_temp.u('b1')),
  '23001', 'A notification changes only once, when it is read', 'its content never changes'
);
select throws_ok(
  format('update public.notifications set read_at = now(), payload = ''{}'' where user_id = %L and read_at is null',
    pg_temp.u('b1')),
  '23001', 'A notification changes only once, when it is read', 'nor when it is read'
);

-- Preferences and language.
select is((select count(*)::integer from public.get_my_notification_preferences()), 27,
  'nine categories by three channels');
select is(
  (select string_agg(category, ',' order by category) from public.get_my_notification_preferences()
   where channel = 'in_app' and locked),
  'money,security,support', 'security, money and support are locked'
);
select is(pg_temp.hint('select public.set_my_notification_preference(''money'', ''in_app'', false)'),
  'PT409:locked', 'and cannot be switched off');
select is(pg_temp.hint('select public.set_my_notification_preference(''trades'', ''sms'', false)'),
  '22023:preference', 'an unknown channel is refused');
select public.set_my_notification_preference('academy', 'push', false);
select is(
  (select enabled from public.get_my_notification_preferences() where category = 'academy' and channel = 'push'),
  false, 'a choice is kept'
);
select is(pg_temp.hint('select public.set_my_language(''fr'')'), '22023:language', 'Arabic or English only');
select public.set_my_language('en');
select is((select language from public.profiles where id = pg_temp.u('a1')), 'en', 'the language is kept');
select pg_temp.sign_out();

-- Retention --------------------------------------------------------------------------------------

alter table public.notifications disable trigger guard;
update public.notifications set created_at = now() - interval '13 months' where user_id in (pg_temp.u('a1'), pg_temp.u('b1'));
alter table public.notifications enable trigger guard;
select throws_ok(
  format('delete from public.notifications where user_id = %L', pg_temp.u('b1')),
  '23001', 'Only read notifications older than the retention period are deleted', 'an unread one is never deleted'
);
select throws_ok(
  format('delete from public.notifications where user_id = %L', pg_temp.u('c1')),
  '23001', 'Only read notifications older than the retention period are deleted', 'nor a recent one'
);
select set_config('test.old', pg_temp.count(pg_temp.u('a1'))::text, true);
select is(private.clear_old_notifications(), current_setting('test.old')::integer, 'the daily clean-up removes old read ones');
select is(pg_temp.count(pg_temp.u('a1')), 0, 'a''s are gone');
select ok(pg_temp.count(pg_temp.u('b1')) > 0, 'b''s unread ones stay');
select is((select count(*)::integer from public.notification_outbox where user_id = pg_temp.u('a1')) > 0, true,
  'the outbox itself is kept');

select * from finish();
rollback;
