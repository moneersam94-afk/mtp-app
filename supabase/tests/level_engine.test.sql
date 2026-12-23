begin;

create extension if not exists pgtap with schema extensions;

select plan(60);

-- The owner's seven days are taken away inside this test, so the empty case is tested first.
alter table public.setting_versions disable trigger user;
delete from public.setting_versions where setting_key = 'levels.downgrade_notice';
alter table public.setting_versions enable trigger user;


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

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000002' || name)::uuid
$$;

-- Moves an amount and dates the movement at p_at, so the tests can lay out a history.
-- 'custody' is money arriving from outside; every other code is one of the user's balances.
create function pg_temp.move(p_key text, p_user uuid, p_from text, p_to text, p_amount text, p_at timestamptz)
returns void language plpgsql as $$
begin
  perform private.post_transaction(
    case when p_from = 'custody' then 'deposit' else 'trade_join' end, 'level-test:' || p_key,
    jsonb_build_array(
      jsonb_build_object('account', case when p_from = 'custody'
        then private.ledger_account('custody:self') else private.ledger_account(p_from, p_user) end,
        'amount', p_amount),
      jsonb_build_object('account', private.ledger_account(p_to, p_user), 'amount', '-' || p_amount)));
  alter table public.ledger_transactions disable trigger guard;
  update public.ledger_transactions set created_at = p_at where idempotency_key = 'level-test:' || p_key;
  alter table public.ledger_transactions enable trigger guard;
end;
$$;

create function pg_temp.changes(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(kind || ':' || from_level || '>' || to_level, ',' order by id), '')
  from public.level_changes where user_id = p_user
$$;

create function pg_temp.events(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(event, ',' order by id), '')
  from public.notification_outbox where user_id = p_user and event like 'level.%'
$$;

insert into auth.users (id) values
  (pg_temp.u('a1')), (pg_temp.u('b1')), (pg_temp.u('c1')), (pg_temp.u('d1')), (pg_temp.u('e1')),
  (pg_temp.u('f1')), (pg_temp.u('a2')), (pg_temp.u('a3')),
  ('00000000-0000-4000-8000-0000000002f0');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000002f0', 'Test owner');

-- What exists.

select ok(
  has_function_privilege('authenticated', 'public.get_my_level()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.set_user_level_pin(uuid, text, timestamptz, text, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_level()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.refresh_user_level(uuid, timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.run_level_checks(timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.capital_average(uuid, timestamptz)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.user_levels', 'SELECT')
    and not has_table_privilege('authenticated', 'public.level_changes', 'SELECT'),
  'users call the two functions; nobody reads the tables or runs the engine directly'
);

-- The average.

select is(private.capital_average(pg_temp.u('a1')), 0::numeric, 'an account with no money averages zero');

select pg_temp.move('a1', pg_temp.u('a1'), 'custody', 'available', '3500', now() - interval '10 days');
select is(private.capital_average(pg_temp.u('a1')), 3500::numeric,
  'money held for the whole window counts in full');

select pg_temp.move('b1', pg_temp.u('b1'), 'custody', 'available', '1000', now() - interval '84 hours');
select is(private.capital_average(pg_temp.u('b1')), 500::numeric,
  'money held for half the window counts for half: time before it arrived counts as zero');

select pg_temp.move('c1-in', pg_temp.u('c1'), 'custody', 'available', '2000', now() - interval '8 days');
select pg_temp.move('c1-trade', pg_temp.u('c1'), 'available', 'in_trades', '600', now() - interval '8 days');
select pg_temp.move('c1-pos', pg_temp.u('c1'), 'available', 'in_positions', '400', now() - interval '8 days');
select pg_temp.move('c1-out', pg_temp.u('c1'), 'available', 'pending_withdrawal', '500', now() - interval '8 days');
select is(private.capital_average(pg_temp.u('c1')), 1500::numeric,
  'available, in trades and in positions count; a pending withdrawal does not');
select is(private.capital_average(pg_temp.u('c1'), now() - interval '8 days 1 hour'), 0::numeric,
  'before the money arrived the average was zero');
select is(private.capital_average(pg_temp.u('c1'), now() - interval '4 days 12 hours'), 750::numeric,
  'half a window after it arrived, the average was half');

-- The thresholds.

select is(private.level_for_capital(0), 'bronze', 'zero is Bronze');
select is(private.level_for_capital(499.999999), 'bronze', 'just under Silver is Bronze');
select is(private.level_for_capital(500), 'silver', 'reaching the threshold is enough');
select is(private.level_for_capital(9999.999999), 'gold', 'just under Platinum is Gold');
select is(private.level_for_capital(10000), 'platinum', 'Platinum starts at its threshold');
select is(private.level_for_capital(50000), 'diamond', 'Diamond starts at its threshold');

-- Upgrade: at once, recorded once.

select is(private.user_level(pg_temp.u('a1')), 'gold', 'the live average decides the level before any check');
select ok(not exists (select 1 from public.user_levels where user_id = pg_temp.u('a1')),
  'reading the level writes nothing');
select is(private.refresh_user_level(pg_temp.u('a1')), 'gold', 'the check stores the level');
select is(pg_temp.changes(pg_temp.u('a1')), 'upgrade:bronze>gold', 'the upgrade is in the history');
select is(pg_temp.events(pg_temp.u('a1')), 'level.upgraded', 'the user is told');
select is(
  (select payload ->> 'level' from public.notification_outbox
   where user_id = pg_temp.u('a1') and event = 'level.upgraded'),
  'gold', 'the notice names the new level');
select private.refresh_user_level(pg_temp.u('a1'));
select is(pg_temp.changes(pg_temp.u('a1')) || '|' || pg_temp.events(pg_temp.u('a1')),
  'upgrade:bronze>gold|level.upgraded', 'checking again changes nothing');
select is(private.user_level(pg_temp.u('b1')), 'silver', 'half a window at 1,000 is Silver');

-- Downgrade: never while the notice is not set.

select pg_temp.move('d1-in', pg_temp.u('d1'), 'custody', 'available', '3000', now() - interval '30 days');
select pg_temp.move('d1-out', pg_temp.u('d1'), 'available', 'pending_withdrawal', '2900', now() - interval '1 day');
select is(private.refresh_user_level(pg_temp.u('d1'), now() - interval '2 days'), 'gold', 'd1 reached Gold');
select is(private.refresh_user_level(pg_temp.u('d1'), now() + interval '1 day'), 'gold',
  'one day below the level changes nothing yet');
select is((select below_since from public.user_levels where user_id = pg_temp.u('d1')),
  now() + interval '1 day', 'the first check below the level starts the count');
select is(private.refresh_user_level(pg_temp.u('d1'), now() + interval '30 days'), 'gold',
  'without a notice period set, nobody moves down');
select is((select notice_sent_at from public.user_levels where user_id = pg_temp.u('d1')), null,
  'and nobody is told of a downgrade');

-- The count starts again when the average comes back.

select pg_temp.move('e1-in', pg_temp.u('e1'), 'custody', 'available', '3000', now() - interval '30 days');
select pg_temp.move('e1-out', pg_temp.u('e1'), 'available', 'pending_withdrawal', '2900', now() - interval '1 day');
select private.refresh_user_level(pg_temp.u('e1'), now() - interval '2 days');
select private.refresh_user_level(pg_temp.u('e1'), now() + interval '1 day');
select pg_temp.move('e1-back', pg_temp.u('e1'), 'pending_withdrawal', 'available', '2900', now() + interval '2 days');
select is(private.refresh_user_level(pg_temp.u('e1'), now() + interval '9 days'), 'gold', 'e1 is back at Gold');
select is((select below_since from public.user_levels where user_id = pg_temp.u('e1')), null,
  'being back at the level starts the count again');

-- The owner sets the notice: three days.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('levels.downgrade_notice', '"P3D"', now(), 'Test value', gen_random_uuid());

select is(private.refresh_user_level(pg_temp.u('d1'), now() + interval '30 days'), 'gold',
  'past the grace, the user is first told');
select is(pg_temp.events(pg_temp.u('d1')), 'level.upgraded,level.downgrade_notice', 'the notice goes out');
select is(
  (select (payload ->> 'downgrade_at')::timestamptz from public.notification_outbox
   where user_id = pg_temp.u('d1') and event = 'level.downgrade_notice'),
  now() + interval '33 days', 'the downgrade comes a full notice period after the notice');
select is(
  (select payload ->> 'to_level' from public.notification_outbox
   where user_id = pg_temp.u('d1') and event = 'level.downgrade_notice'),
  'bronze', 'the notice says where the level goes');
select is(private.refresh_user_level(pg_temp.u('d1'), now() + interval '32 days'), 'gold',
  'inside the notice period the level stays');
select is(private.refresh_user_level(pg_temp.u('d1'), now() + interval '33 days'), 'bronze',
  'at the end of the notice the level moves down to where the average is');
select is(pg_temp.changes(pg_temp.u('d1')), 'upgrade:bronze>gold,downgrade:gold>bronze',
  'the downgrade is in the history');
select is(pg_temp.events(pg_temp.u('d1')), 'level.upgraded,level.downgrade_notice,level.downgraded',
  'the user is told it happened');
select is(
  (select row(below_since, notice_sent_at)::text from public.user_levels where user_id = pg_temp.u('d1')),
  '(,)', 'nothing is pending after the downgrade');

-- What the user sees, with a downgrade announced.

select pg_temp.move('g1-in', pg_temp.u('a2'), 'custody', 'available', '3000', now() - interval '40 days');
select pg_temp.move('g1-out', pg_temp.u('a2'), 'available', 'pending_withdrawal', '2900', now() - interval '20 days');
select private.refresh_user_level(pg_temp.u('a2'), now() - interval '25 days');
select private.refresh_user_level(pg_temp.u('a2'), now() - interval '12 days');
select pg_temp.sign_in(pg_temp.u('a2'), 'aal1', null);
select is(
  (select row(level, capital_average, next_level, next_min_capital, pinned, downgrade_to)::text
   from public.get_my_level()),
  '(gold,100.000000,platinum,10000,f,bronze)', 'the user sees the level, the average and the coming downgrade');
select is((select downgrade_at from public.get_my_level()), now() + interval '3 days',
  'and when it comes: the grace is over, so a full notice period from now');

select pg_temp.sign_in(pg_temp.u('a1'), 'aal1', null);
select is(
  (select row(level, capital_average, next_level, pinned, downgrade_to, downgrade_at)::text
   from public.get_my_level()),
  '(gold,3500.000000,platinum,f,,)', 'with nothing pending, the screen shows the level and the way up');
select pg_temp.sign_out();
select throws_ok($$ select * from public.get_my_level() $$, '42501', null, 'a visitor has no level');

-- Pins.

select pg_temp.sign_in(pg_temp.u('a1'), 'aal2', 10);
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), 'diamond', null, 'Friend', gen_random_uuid()) $$,
  '42501', null, 'a subscriber cannot pin a level');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000002f0', 'aal2', 100000);
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), 'platinum', null, 'Partner account', gen_random_uuid()) $$,
  '42501', 'A fresh two-factor code is required', 'pinning needs a fresh two-factor code');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000002f0', 'aal2', 10);
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), 'emerald', null, 'Partner account', gen_random_uuid()) $$,
  '22023', 'Unknown level: emerald', 'only the five levels can be pinned');
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), 'platinum', now() - interval '1 day', 'Partner account', gen_random_uuid()) $$,
  '22023', 'The end must be in the future', 'a pin cannot end in the past');
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), 'platinum', null, ' ', gen_random_uuid()) $$,
  '22023', 'A reason is required', 'a pin needs a reason');

select public.set_user_level_pin(pg_temp.u('f1'), 'platinum', null, 'Partner account',
  '00000000-0000-4000-8000-00000000a001');
select is(private.user_level(pg_temp.u('f1')), 'platinum', 'a pinned level replaces the computed one');
select is(
  public.set_user_level_pin(pg_temp.u('f1'), 'platinum', null, 'Partner account',
    '00000000-0000-4000-8000-00000000a001'),
  (select id from public.level_changes where request_id = '00000000-0000-4000-8000-00000000a001'),
  'the same request again returns the first result');
select is(pg_temp.changes(pg_temp.u('f1')), 'pin:bronze>platinum', 'and records it once');
select ok(exists (
  select 1 from public.audit_log
  where action = 'level.pin' and target_id = pg_temp.u('f1')::text and reason = 'Partner account'),
  'the pin is in the audit log with its reason');
select public.set_user_level_pin(pg_temp.u('f1'), null, null, 'Partnership ended', gen_random_uuid());
select is(private.user_level(pg_temp.u('f1')), 'bronze', 'lifting the pin returns to the computed level');
select throws_ok(
  $$ select public.set_user_level_pin(pg_temp.u('f1'), null, null, 'Again', gen_random_uuid()) $$,
  'PT409', 'This account has no pinned level', 'there is nothing to lift twice');
select public.set_user_level_pin(pg_temp.u('f1'), 'silver', now() + interval '1 day', 'Trial month',
  gen_random_uuid());
select is(private.refresh_user_level(pg_temp.u('f1'), now() + interval '2 days'), 'bronze',
  'a pin with an end runs out by itself');
select is(pg_temp.changes(pg_temp.u('f1')),
  'pin:bronze>platinum,unpin:platinum>bronze,pin:bronze>silver,pin_ended:silver>bronze',
  'every pin and its end are in the history');

-- A join uses the level at once and records it.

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

select pg_temp.move('j1', pg_temp.u('a3'), 'custody', 'available', '3500', now() - interval '10 days');
select pg_temp.sign_in('00000000-0000-4000-8000-0000000002f0', 'aal2', 10);
create temporary table trade_made as
select public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
  '1000', '10', '500', '1950.5', '5', false, false, null, null, gen_random_uuid()) as id;
select pg_temp.sign_in(pg_temp.u('a3'), 'aal1', null);
select public.join_trade((select code from public.trades where id = (select id from trade_made)), '100',
  gen_random_uuid());
select is(
  (select level || ' ' || fee_percent::text from public.trade_participations where user_id = pg_temp.u('a3')),
  'gold 13.00', 'the participation fixes the Gold level and its fee');
select is(pg_temp.changes(pg_temp.u('a3')), 'upgrade:bronze>gold', 'the join records the upgrade at once');

-- The daily check.

select ok(private.run_level_checks(now() + interval '50 days') >= 6, 'the daily check looks at every account with money or a level');
create temporary table counted as
select (select count(*) from public.level_changes) as changes,
  (select count(*) from public.notification_outbox where event like 'level.%') as events;
select private.run_level_checks(now() + interval '50 days');
select is(
  (select row(count(*), (select count(*) from public.notification_outbox where event like 'level.%'))::text
   from public.level_changes),
  (select row(changes, events)::text from counted),
  'running it again changes nothing');

-- The history cannot be rewritten.

select throws_ok(
  $$ update public.level_changes set to_level = 'diamond' where user_id = pg_temp.u('a1') $$,
  '42501', 'level_changes is append-only', 'nobody edits the history');
select throws_ok(
  $$ delete from public.level_changes where user_id = pg_temp.u('a1') $$,
  '42501', 'level_changes is append-only', 'nobody deletes it');

select * from finish();
rollback;
