begin;

create extension if not exists pgtap with schema extensions;
select plan(16);

create function pg_temp.u(suffix text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000d' || suffix)::uuid
$$;

create function pg_temp.sign_in(p_user uuid, p_staff boolean default false)
returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated',
    'aal', case when p_staff then 'aal2' else 'aal1' end,
    'amr', jsonb_build_array(jsonb_build_object(
      'method', case when p_staff then 'totp' else 'otp' end,
      'timestamp', extract(epoch from now())::bigint))
  )::text, true)
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'house-dispute-a@example.test'),
  (pg_temp.u('b1'), 'house-dispute-b@example.test'),
  (pg_temp.u('f0'), 'house-dispute-owner@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');

-- Isolated recorded positions for support testing; no balances, fills or market calls.
create temporary table records (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$
  select id from records where name = p_name
$$;
with evidence as (
  insert into public.house_price_checks (symbol, purpose, primary_price, primary_at,
    second_source, second_price, second_at, agreed_price)
  values ('BTC/USDT', 'open', 100, now(), 'okx', 100, now(), 100)
  returning id
)
insert into records select 'check', id from evidence;

with positions as (
  insert into public.house_positions (user_id, symbol, side, leverage,
    initial_margin, margin, size, entry_price, spread_percent, stop_out_percent,
    stop_out_price, open_check_id, status, close_reason, closed_at, request_id)
  values
    (pg_temp.u('a1'), 'BTC/USDT', 'buy', 1, 100, 100, 1, 100, 0, 20, 20, pg_temp.id('check'),
      'open', null, null, gen_random_uuid()),
    (pg_temp.u('a1'), 'BTC/USDT', 'buy', 1, 100, 0, 0, 100, 0, 20, 20, pg_temp.id('check'),
      'closed', 'manual', now(), gen_random_uuid()),
    (pg_temp.u('b1'), 'BTC/USDT', 'buy', 1, 100, 100, 1, 100, 0, 20, 20, pg_temp.id('check'),
      'open', null, null, gen_random_uuid())
  returning id, user_id, status
)
insert into records
select case when user_id = pg_temp.u('b1') then 'foreign' else status end, id
from positions;

create function pg_temp.open(
  p_position bigint, p_request uuid default gen_random_uuid()
) returns bigint language sql as $$
  select public.open_house_support_ticket('Disputed position', 'Please check the evidence.',
    p_position, null, p_request)
$$;

select ok(
  has_function_privilege('authenticated', 'public.open_house_support_ticket(text,text,bigint,uuid,uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_support_house_positions()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.open_house_support_ticket(text,text,bigint,uuid,uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_support_house_positions()', 'EXECUTE')
    and not has_function_privilege('authenticated',
      'private.open_support_ticket(text,text,text,bigint,uuid,uuid,bigint)', 'EXECUTE'),
  'only signed-in users access the two new support RPCs, not the private helper');

select pg_temp.sign_in(pg_temp.u('a1'));
select results_eq(
  $$ select id from public.get_my_support_house_positions() order by id $$,
  $$ select id from records where name in ('open', 'closed') order by id $$,
  'the dispute selector lists the subscriber''s open and closed positions only');
select throws_ok($$ select pg_temp.open(pg_temp.id('foreign')) $$, '22023',
  'Choose a personal trading position you own', 'another subscriber''s position cannot be linked');
select throws_ok($$ select pg_temp.open(null) $$, '22023',
  'Choose a personal trading position you own', 'a personal dispute must name a position');
select throws_ok(
  $$ select public.open_support_ticket('house_trade_dispute', 'Subject', 'Message',
      pg_temp.id('open'), null, gen_random_uuid()) $$,
  '22023', 'Choose a personal trading position you own', 'managed-trade RPC cannot supply a personal position');

insert into records values ('ticket', pg_temp.open(pg_temp.id('open'), md5('house-dispute')::uuid));
select is(pg_temp.open(pg_temp.id('open'), md5('house-dispute')::uuid), pg_temp.id('ticket'),
  'a retry with the same request id opens no second ticket');
select throws_ok(
  $$ select pg_temp.open(pg_temp.id('closed'), md5('house-dispute')::uuid) $$, '22023',
  'This request id was already used', 'a request id cannot switch the disputed position');
select is(
  (select house_position_id from public.support_tickets where id = pg_temp.id('ticket')),
  pg_temp.id('open'), 'the ticket persists its immutable position reference');
select is(
  (public.get_my_support_ticket(pg_temp.id('ticket')) -> 'house_position' ->> 'id')::bigint,
  pg_temp.id('open'), 'the subscriber sees the linked position');
select ok(exists (
  select 1 from public.notification_outbox
  where event = 'admin.support_ticket' and (payload ->> 'ticket_id')::bigint = pg_temp.id('ticket')
    and payload ->> 'category' = 'house_trade_dispute'
), 'the existing support notification carries the personal dispute');
select lives_ok($$ select pg_temp.open(pg_temp.id('closed')) $$, 'a closed position can also be disputed');
select throws_ok(
  $$ update public.support_tickets set house_position_id = pg_temp.id('closed') where id = pg_temp.id('ticket') $$,
  '23001', 'A ticket changes only its state', 'the disputed position cannot change');

select pg_temp.sign_in(pg_temp.u('b1'));
select throws_ok(
  $$ select public.get_my_support_ticket(pg_temp.id('ticket')) $$,
  'P0002', 'No such ticket', 'another subscriber cannot read the dispute');
select throws_ok(
  $$ select public.admin_get_support_ticket(pg_temp.id('ticket')) $$,
  '42501', null, 'a subscriber cannot read the staff view');

select pg_temp.sign_in(pg_temp.u('f0'), true);
select is(
  (public.admin_get_support_ticket(pg_temp.id('ticket')) -> 'house_position' ->> 'id')::bigint,
  pg_temp.id('open'), 'the support team sees the evidence link');
select is(
  (public.admin_get_house_position(pg_temp.id('open')) -> 'open_check' ->> 'id')::bigint,
  pg_temp.id('check'), 'the owner can open the stored execution evidence from that link');

select * from finish();
rollback;
