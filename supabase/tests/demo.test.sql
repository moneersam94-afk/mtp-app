begin;

create extension if not exists pgtap with schema extensions;

select plan(49);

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

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.demo(p_user uuid) returns public.demo_accounts language sql as
  $$ select * from public.demo_accounts where user_id = p_user $$;

create function pg_temp.part(p_user uuid, p_trade bigint) returns public.demo_participations language sql as
  $$ select * from public.demo_participations where user_id = p_user and trade_id = p_trade $$;

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;

create function pg_temp.new_trade(p_name text, p_auto boolean) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
    '10000', '10', '5000', '1950.5', '20', p_auto, false, null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;

create function pg_temp.code(p_name text) returns text language sql as
  $$ select code from public.trades where id = pg_temp.id(p_name) $$;

create function pg_temp.join_demo(p_user uuid, p_name text, p_amount text, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.join_demo_trade(pg_temp.code(p_name), p_amount, p_request);
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'a@example.test'), (pg_temp.u('b1'), 'b@example.test'),
  (pg_temp.u('c1'), 'c@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Trades open: every setting they need gets a value.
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

select pg_temp.new_trade('one', false);
select pg_temp.new_trade('auto', true);

create temporary table real_before as
  select (select count(*) from public.ledger_transactions) as transactions,
    (select count(*) from public.trade_participations) as participations;

-- The account ------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select is((select available from public.get_my_demo_wallet()), '10000.000000',
  'the first visit opens the demo account with the starting balance');
select is((select count(*)::integer from public.get_my_demo_wallet()), 1, 'a second visit reads the same account');
select is((select count(*)::integer from public.demo_transactions where user_id = pg_temp.u('a1') and kind = 'start'), 1,
  'the starting balance is posted once');
select is((select total from public.get_my_demo_wallet()), '10000.000000', 'the total is free plus in trades');

-- Joining ------------------------------------------------------------------------------------

select is(public.join_demo_trade('NOPE1234', '100', gen_random_uuid()), null, 'an unknown code joins nothing');
select throws_ok($$ select pg_temp.join_demo(pg_temp.u('a1'), 'one', '5') $$, '22023', null,
  'an amount below the trade''s minimum is refused');
select throws_ok($$ select pg_temp.join_demo(pg_temp.u('a1'), 'one', '6000') $$, 'PT409', null,
  'an amount above the trade''s maximum per user is refused');
select throws_ok($$ select pg_temp.join_demo(pg_temp.u('a1'), 'one', 'abc') $$, '22023', null,
  'an amount that is not a number is refused');

create temporary table req (id uuid);
insert into req values (gen_random_uuid());
select isnt(pg_temp.join_demo(pg_temp.u('a1'), 'one', '1000', (select id from req)), null, 'a code joins the trade in demo');
select is((pg_temp.demo(pg_temp.u('a1'))).available, 9000.000000::numeric, 'joining takes the amount from the free balance');
select is((pg_temp.demo(pg_temp.u('a1'))).in_trades, 1000.000000::numeric, 'and puts it in trades');
select is(pg_temp.join_demo(pg_temp.u('a1'), 'one', '1000', (select id from req)),
  (pg_temp.part(pg_temp.u('a1'), pg_temp.id('one'))).id, 'the same request returns the same participation');
select is((pg_temp.demo(pg_temp.u('a1'))).available, 9000.000000::numeric, 'and moves nothing again');
select throws_ok($$ select pg_temp.join_demo(pg_temp.u('a1'), 'one', '100') $$, 'PT409', null,
  'a second participation in the same trade is refused');
select is((pg_temp.part(pg_temp.u('a1'), pg_temp.id('one'))).fee_percent, 15.00::numeric,
  'the demo fee is fixed at joining');

select is((select my_amount from public.get_demo_trade_cards() where id = pg_temp.id('one')), '1000.000000',
  'the card shows what the caller put in');
select is((select my_allowed from public.get_demo_trade_cards() where id = pg_temp.id('auto')), '5000.000000',
  'the card shows the most the caller may still put in');

-- Demo never touches real money.
select is((select count(*) from public.ledger_transactions), (select transactions from real_before),
  'demo joins post nothing to the real ledger');
select is((select count(*) from public.trade_participations), (select participations from real_before),
  'demo joins are not real participations and use no real quota');

-- Reset --------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select throws_ok($$ select public.reset_my_demo(gen_random_uuid()) $$, 'PT409', null,
  'a reset before the reset period has passed is refused');
update public.demo_accounts set created_at = now() - interval '8 days' where user_id = pg_temp.u('a1');
truncate req;
insert into req values (gen_random_uuid());
select lives_ok($$ select public.reset_my_demo((select id from req)) $$, 'a reset after the period works');
select is((pg_temp.demo(pg_temp.u('a1'))).available, 10000.000000::numeric, 'a reset puts the free balance back');
select is((pg_temp.demo(pg_temp.u('a1'))).in_trades, 1000.000000::numeric, 'a running trade carries on after a reset');
select lives_ok($$ select public.reset_my_demo((select id from req)) $$, 'the same reset request again is accepted');
select is((select count(*)::integer from public.demo_transactions where user_id = pg_temp.u('a1') and kind = 'reset'), 1,
  'and resets once');
select throws_ok($$ select public.reset_my_demo(gen_random_uuid()) $$, 'PT409', null,
  'the next reset waits for a new period');

-- Auto-participation ---------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('b1'));
select lives_ok($$ select public.set_my_demo_auto_participation(true, '10', null) $$,
  'demo auto-participation can be switched on');
select pg_temp.as_user(pg_temp.u('c1'));
select public.set_my_demo_auto_participation(true, '0.05', array['XAU/USD']);
select ok(private.run_demo_trades() >= 1, 'the job runs auto-participation');
select is((pg_temp.part(pg_temp.u('b1'), pg_temp.id('auto'))).amount, 1000.000000::numeric,
  'auto-participation puts in its share of the free balance');
select is((pg_temp.part(pg_temp.u('c1'), pg_temp.id('auto'))).id, null::bigint,
  'a share below the trade''s minimum joins nothing');
select is((select event from public.notification_outbox where dedupe_key = 'demo-auto:' || pg_temp.id('auto') || ':' || pg_temp.u('c1')),
  'demo.auto_skipped', 'and says so');
select private.run_demo_trades();
select is((select count(*)::integer from public.demo_participations where trade_id = pg_temp.id('auto')), 1,
  'auto-participation runs once per trade');

-- Results ----------------------------------------------------------------------------------------

select pg_temp.owner();
select public.mark_trade_executed(pg_temp.id('one'), gen_random_uuid());
select public.close_trade(pg_temp.id('one'), '10', null, null, null, null, gen_random_uuid());
select public.cancel_trade(pg_temp.id('auto'), 'Test cancel', gen_random_uuid());
select private.run_demo_trades();

-- 1,000 at +10%: profit 100, fee 15% of it, 1,085 back.
select is((pg_temp.part(pg_temp.u('a1'), pg_temp.id('one'))).returned, 1085.000000::numeric,
  'a closed trade settles with its real result less the demo fee');
select is((pg_temp.demo(pg_temp.u('a1'))).available, 11085.000000::numeric, 'the result reaches the free balance');
select is((pg_temp.demo(pg_temp.u('a1'))).in_trades, 0.000000::numeric, 'and leaves nothing in trades');
select pg_temp.as_user(pg_temp.u('a1'));
select is((select period_result from public.get_my_demo_wallet()), '85.000000',
  'a trade that carried over counts in the new period');
select is((pg_temp.part(pg_temp.u('b1'), pg_temp.id('auto'))).status, 'refunded', 'a cancelled trade gives the amount back');
select is((pg_temp.demo(pg_temp.u('b1'))).available, 10000.000000::numeric, 'all of it');

select pg_temp.owner();
select public.correct_trade_result(pg_temp.id('one'), '-10', 'Wrong figure typed', gen_random_uuid());
select private.run_demo_trades();
select is((pg_temp.part(pg_temp.u('a1'), pg_temp.id('one'))).returned, 900.000000::numeric,
  'a corrected result settles demo again; a loss carries no fee');
select is((pg_temp.demo(pg_temp.u('a1'))).available, 10900.000000::numeric, 'the correction moves the difference');

select pg_temp.as_user(pg_temp.u('a1'));
select is((select m.corrected from public.get_my_demo_trades() m where m.trade_id = pg_temp.id('one')), true,
  'the person sees that a demo result was corrected');
select is((select m.net from public.get_my_demo_trades() m where m.trade_id = pg_temp.id('one')), '-100.000000',
  'the demo trade shows its net result after the correction');
select is((select h.kind from public.get_my_demo_history(1) h), 'correction',
  'the newest demo movement comes first');
select throws_ok($$ select * from public.get_my_demo_history(0) $$, '22023', null,
  'the history page size is bounded');

-- "If it were real" ----------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('a1'));
select is((select summary_open from public.get_my_demo_summary()), false,
  'the summary stays closed until the admin sets its values and note');
select pg_temp.owner();
select public.set_settings(
  '[{"key": "demo.summary_after_trades", "value": "1"}, {"key": "demo.summary_amount", "value": "1000"}]',
  'Test values', gen_random_uuid());
select pg_temp.owner(false);
select throws_ok($$ select public.admin_set_site_text('demo.summary_note', 'ملاحظة', 'Note', gen_random_uuid()) $$,
  null, null, 'writing the note needs a fresh code');
select pg_temp.owner();
select public.admin_set_site_text('demo.summary_note', 'ملاحظة', 'Note', gen_random_uuid());
select pg_temp.as_user(pg_temp.u('a1'));
select is((select if_real_net from public.get_my_demo_summary()), '-100.000000',
  'the summary applies each closed result to the real amount');

-- The demo books ---------------------------------------------------------------------------------------

select is_empty($$ select private.demo_problems() $$, 'demo balances match their history and running trades');
select throws_ok($$ update public.demo_transactions set available_change = 0 $$, '42501', null,
  'the demo history is append-only');

select * from finish();
rollback;
