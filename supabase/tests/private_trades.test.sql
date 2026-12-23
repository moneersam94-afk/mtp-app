begin;

create extension if not exists pgtap with schema extensions;

select plan(20);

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
  select ('00000000-0000-4000-8000-0000000007' || name)::uuid
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in(pg_temp.u('f0'), 'aal2', 10) $$;

-- Money that arrived at p_at, so the 7-day average sees it.
create function pg_temp.fund(p_user uuid, p_amount text, p_at timestamptz) returns void language plpgsql as $$
begin
  perform private.post_transaction('deposit', 'private-test:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
  alter table public.ledger_transactions disable trigger guard;
  update public.ledger_transactions set created_at = p_at where idempotency_key = 'private-test:' || p_user;
  alter table public.ledger_transactions enable trigger guard;
end;
$$;

create function pg_temp.available(p_user uuid) returns numeric language sql as $$
  select -coalesce(sum(e.amount), 0) from public.ledger_entries e
  where e.account_id = private.ledger_account('available', p_user)
$$;

-- p1 holds 20,000 (Platinum), b1 holds 1,000 since today (Bronze).
insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'p1@example.test'), (pg_temp.u('b1'), 'b1@example.test'),
  (pg_temp.u('f0'), 'owner@example.test');
select private.bootstrap_owner(pg_temp.u('f0'), 'Test owner');
select pg_temp.fund(pg_temp.u('a1'), '20000', now() - interval '10 days');
select pg_temp.fund(pg_temp.u('b1'), '1000', now());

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

-- What exists.

select ok(
  has_function_privilege('authenticated',
    'public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)',
    'EXECUTE')
    and to_regprocedure(
      'public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid)')
      is null
    and not has_function_privilege('authenticated', 'private.check_trade_min_level()', 'EXECUTE'),
  'create_trade takes the minimum level; the old form is gone and the check stays private'
);
select is(private.user_level(pg_temp.u('a1')), 'platinum', 'p1 is Platinum');
select is(private.user_level(pg_temp.u('b1')), 'bronze', 'b1 is Bronze');

-- The admin creates a private trade and a public one.

select pg_temp.owner();
select throws_ok($$ select public.create_trade('XAU/USD', 'NOPE1', null, now() + interval '1 day', '10000', '1', '5000',
  '1950.5', '5', false, false, null, null, gen_random_uuid(), 'bronze') $$,
  '22023', 'A private trade is open from silver, gold, platinum or diamond', 'Bronze is not a minimum');
create temporary table t (name text, id bigint);
insert into t select 'private', public.create_trade('XAU/USD', 'PRIV1', null, now() + interval '1 day', '10000', '1',
  '5000', '1950.5', '5', true, false, null, null, gen_random_uuid(), 'platinum');
insert into t select 'public', public.create_trade('XAU/USD', 'PUB01', null, now() + interval '1 day', '10000', '1',
  '5000', '1950.5', '5', false, false, null, null, gen_random_uuid());
select is((select min_level from public.admin_list_trades((select id from t where name = 'private'))), 'platinum',
  'the admin sees the minimum level');
select is((select min_level from public.admin_list_trades((select id from t where name = 'public'))), null,
  'a trade without one is public');
select is((select after->>'min_level' from public.audit_log
  where action = 'trade.create' and target_id = (select id from t where name = 'private')::text), 'platinum',
  'the audit log records it');

-- A lower level sees a locked card without the code.

select pg_temp.as_user(pg_temp.u('b1'));
select is(
  (select row(code, locked, min_level, my_allowed)::text from public.get_trade_cards()
   where id = (select id from t where name = 'private')),
  '(,t,platinum,)', 'below the level: locked, no code, no amount');
select is(
  (select row(code, locked)::text from public.get_trade_cards() where id = (select id from t where name = 'public')),
  '(PUB01,f)', 'a public trade is open to everyone');
select is((select code from public.get_demo_trade_cards() where id = (select id from t where name = 'private')), null,
  'the demo mirror hides the code too');
select throws_ok($$ select public.join_trade('PRIV1', '10', gen_random_uuid()) $$,
  'PT409', 'This trade is open from the platinum level', 'joining with the code is refused');
select is(pg_temp.available(pg_temp.u('b1')), 1000::numeric, 'and nothing moved');

-- The level sees and joins it.

select pg_temp.as_user(pg_temp.u('a1'));
select is(
  (select row(code, locked)::text from public.get_trade_cards() where id = (select id from t where name = 'private')),
  '(PRIV1,f)', 'at the level: the card shows the code');
select is((select code from public.get_demo_trade_cards() where id = (select id from t where name = 'private')),
  'PRIV1', 'in demo too');
select isnt(public.join_trade('PRIV1', '10', gen_random_uuid()), null, 'and joining works');
select is((select level from public.trade_participations
  where trade_id = (select id from t where name = 'private') and user_id = pg_temp.u('a1')), 'platinum',
  'the participation records the level');

-- Auto-participation passes over a lower level, silently.

select set_config('request.jwt.claims', '', true);
insert into public.auto_participation (user_id, enabled, percent, enabled_at)
values (pg_temp.u('b1'), true, 10, now());
select private.run_auto_participation();
select is((select count(*)::integer from public.trade_participations
  where trade_id = (select id from t where name = 'private') and user_id = pg_temp.u('b1')), 0,
  'the private trade was not joined');
select is((select count(*)::integer from public.notification_outbox
  where user_id = pg_temp.u('b1') and payload->>'trade_id' = (select id from t where name = 'private')::text), 0,
  'and the subscriber is not told about it, nor given its code');
select is((select count(*)::integer from public.notification_outbox where event = 'trade.new'
  and user_id = pg_temp.u('a1') and payload->>'code' = 'PRIV1'), 1, 'the level is told, with the code');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger still balances');

select * from finish();
rollback;
