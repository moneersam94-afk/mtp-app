begin;

create extension if not exists pgtap with schema extensions;

select plan(21);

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

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.sign_out() returns void language sql as
  $$ select set_config('request.jwt.claims', '', true) $$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000003' || name)::uuid
$$;

create function pg_temp.owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

create function pg_temp.code_of(p_user uuid) returns text language sql as
  $$ select referral_code from public.profiles where id = p_user $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.refer(p_user uuid, p_referrer uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.settle_referral(pg_temp.code_of(p_referrer));
end;
$$;

create function pg_temp.name(p_user uuid, p_name text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.set_my_username(p_name, gen_random_uuid());
end;
$$;

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from t where name = p_name $$;

create function pg_temp.new_trade(p_name text) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
    '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;

-- A participation written directly, as in the trade-close tests.
create function pg_temp.put(p_user uuid, p_name text, p_amount text)
returns void language sql as $$
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (pg_temp.id(p_name), p_user, p_amount::numeric, private.post_transaction(
    'trade_join', 'test-join:' || pg_temp.id(p_name) || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week());
$$;

create function pg_temp.team(p_user uuid)
returns table (referral_code text, rewards_on boolean, team_rank text, direct_total integer,
  direct_active integer, second_total integer, second_active integer, active_days integer)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_my_team();
end;
$$;

create function pg_temp.members(p_user uuid, p_generation integer)
returns table (short_name text, joined_at timestamptz, is_active boolean, rewards text)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_my_team_members(p_generation);
end;
$$;

-- a invited d1, d2 and d3; d1 invited s1; s1 invited x (a third generation for a).
-- o is outside the team.
insert into auth.users (id, email) values
  (pg_temp.u('01'), 'a@example.test'),
  (pg_temp.u('11'), 'd1@example.test'), (pg_temp.u('12'), 'd2@example.test'),
  (pg_temp.u('13'), 'd3@example.test'), (pg_temp.u('21'), 's1@example.test'),
  (pg_temp.u('31'), 'x@example.test'), (pg_temp.u('41'), 'o@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- Trades open: every setting they need gets a value, the trade size limit a large one.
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

select pg_temp.fund(pg_temp.u('11'), '1000');
select pg_temp.fund(pg_temp.u('12'), '1000');
select pg_temp.fund(pg_temp.u('13'), '1000');
select pg_temp.fund(pg_temp.u('21'), '1000');

select pg_temp.refer(pg_temp.u('11'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('12'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('13'), pg_temp.u('01'));
select pg_temp.refer(pg_temp.u('21'), pg_temp.u('11'));
select pg_temp.refer(pg_temp.u('31'), pg_temp.u('21'));
select pg_temp.refer(pg_temp.u('41'), null);
select pg_temp.name(pg_temp.u('11'), 'mona.k');
select pg_temp.name(pg_temp.u('21'), 'sami_r');

-- Who may call what.

select ok(
  has_function_privilege('authenticated', 'public.get_my_team()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_team_members(integer, integer)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_team_ranks()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_team()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_my_team_members(integer, integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_team_ranks()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.team_member_active(uuid, timestamptz)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.team_short_name(text)', 'EXECUTE')
    and not has_table_privilege('authenticated', 'public.profiles', 'SELECT'),
  'signed-in users read their own team through the functions; nobody reads profiles directly'
);
select pg_temp.sign_out();
select throws_ok($$ select * from public.get_my_team() $$, '42501', 'Sign in first', 'a visitor has no team');
select throws_ok($$ select * from public.get_my_team_members(1) $$, '42501', 'Sign in first',
  'a visitor sees no members');
select throws_ok($$ select * from public.get_team_ranks() $$, '42501', 'Sign in first',
  'a visitor sees no ranks');

-- Before any trade.

select results_eq(
  $$ select * from pg_temp.team(pg_temp.u('01')) $$,
  $$ values (pg_temp.code_of(pg_temp.u('01')), false, 'member', 3, 0, 1, 0, 30) $$,
  'a reads their own code, rewards are off, every referrer is a Member, three direct and one second'
);
select results_eq(
  $$ select * from pg_temp.team(pg_temp.u('11')) $$,
  $$ values (pg_temp.code_of(pg_temp.u('11')), false, 'member', 1, 0, 1, 0, 30) $$,
  'd1''s team: s1 direct and x second'
);
select results_eq(
  $$ select * from pg_temp.team(pg_temp.u('41')) $$,
  $$ values (pg_temp.code_of(pg_temp.u('41')), false, 'member', 0, 0, 0, 0, 30) $$,
  'someone outside the team has an empty one and only their own code'
);
select results_eq(
  $$ select short_name from pg_temp.members(pg_temp.u('01'), 1) order by short_name nulls last $$,
  $$ values ('mo'::text), (null), (null) $$,
  'the first generation shows two letters of a username, or nothing without one'
);
select results_eq(
  $$ select short_name, is_active, rewards from pg_temp.members(pg_temp.u('01'), 2) $$,
  $$ values ('sa'::text, false, '0.000000'::text) $$,
  'the second generation is s1 only: x, a third generation, is never shown'
);
select throws_ok($$ select * from pg_temp.members(pg_temp.u('01'), 3) $$, '22023',
  'A team has two generations', 'no third generation can be asked for');
select pg_temp.as_user(pg_temp.u('01'));
select throws_ok(
  $$ select * from public.get_my_team_members(1, 0) $$,
  '22023', 'Between 1 and 200 members at a time', 'the page size is bounded');

-- Trades: d1 and s1 join one that closes in profit with referral rewards on; d2 joined
-- one more than 30 days ago; d3's trade was cancelled and refunded.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values ('referral.enabled', 'true', now(), 'Test', gen_random_uuid());

select pg_temp.new_trade('win');
select pg_temp.put(pg_temp.u('11'), 'win', '100');
select pg_temp.put(pg_temp.u('21'), 'win', '200');
select pg_temp.owner();
select public.mark_trade_executed(pg_temp.id('win'), gen_random_uuid());
select pg_temp.owner();
select public.close_trade(pg_temp.id('win'), '10', null, null, null, null, gen_random_uuid());

select pg_temp.new_trade('old');
select pg_temp.put(pg_temp.u('12'), 'old', '100');
alter table public.trade_participations disable trigger user;
update public.trade_participations set joined_at = now() - interval '40 days'
where trade_id = pg_temp.id('old');
alter table public.trade_participations enable trigger user;

select pg_temp.new_trade('cancelled');
select pg_temp.put(pg_temp.u('13'), 'cancelled', '50');
select pg_temp.owner();
select public.cancel_trade(pg_temp.id('cancelled'), 'Market closed early', gen_random_uuid());
select is(
  (select status from public.trade_participations where trade_id = pg_temp.id('cancelled')),
  'refunded', 'd3''s trade was refunded'
);

select results_eq(
  $$ select rewards_on, direct_total, direct_active, second_total, second_active from pg_temp.team(pg_temp.u('01')) $$,
  $$ values (true, 3, 1, 1, 1) $$,
  'active means a real trade within the window: d1 and s1 count, d2''s old trade and d3''s refund do not'
);
select results_eq(
  $$ select is_active, rewards from pg_temp.members(pg_temp.u('01'), 1) where short_name = 'mo' $$,
  $$ values (true, '0.150000'::text) $$,
  'from d1: 10% profit on 100 is 10, the fee 1.5, a Member''s first share 10% of it'
);
select results_eq(
  $$ select is_active, rewards from pg_temp.members(pg_temp.u('01'), 1) where short_name is null order by is_active $$,
  $$ values (false, '0.000000'::text), (false, '0.000000'::text) $$,
  'd2 and d3 are inactive and earned nothing'
);
select results_eq(
  $$ select is_active, rewards from pg_temp.members(pg_temp.u('01'), 2) $$,
  $$ values (true, '0.150000'::text) $$,
  'from s1 a earns the second share: 5% of the fee 3'
);
select results_eq(
  $$ select is_active, rewards from pg_temp.members(pg_temp.u('11'), 1) $$,
  $$ values (true, '0.300000'::text) $$,
  'from s1 d1 earns the first share: 10% of the fee 3'
);
select is(
  (select pg_catalog.sum(rewards::numeric) from pg_temp.members(pg_temp.u('01'), 1))
    + (select pg_catalog.sum(rewards::numeric) from pg_temp.members(pg_temp.u('01'), 2)),
  (select (referral_rewards_gen1::numeric + referral_rewards_gen2::numeric)
   from public.get_my_wallet_stats()),
  'the members'' rewards add up to the ledger''s referral totals'
);
select results_eq(
  $$ select short_name, is_active from pg_temp.members(pg_temp.u('21'), 1) $$,
  $$ values (null::text, false) $$,
  's1 sees x, who never traded'
);
select is_empty(
  $$ select * from pg_temp.members(pg_temp.u('41'), 1) $$,
  'someone outside the team sees no members'
);

-- The ladder comes from the settings.

select pg_temp.as_user(pg_temp.u('41'));
select results_eq(
  $$ select * from public.get_team_ranks() $$,
  $$ values ('member'::text, 0, 0, '10'::text, '5'::text), ('ambassador', 5, 0, '15', '5'),
            ('gold_ambassador', 20, 20, '20', '7'), ('partner', 50, 100, '25', '10') $$,
  'the four ranks, lowest first, with what each needs and pays'
);

select * from finish();
rollback;
