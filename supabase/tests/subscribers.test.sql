begin;

create extension if not exists pgtap with schema extensions;

select plan(99);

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
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 10) $$;

-- The owner with a code older than the validity window.
create function pg_temp.stale_owner() returns void language sql as
  $$ select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', 3000) $$;

-- The owner signed in with the email code only.
create function pg_temp.owner_aal1() returns void language sql as
  $$ select pg_temp.as_user('00000000-0000-4000-8000-0000000000f0') $$;

create function pg_temp.fund(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
$$;

create function pg_temp.bal(p_code text, p_owner uuid) returns numeric language sql as
  $$ select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_owner) $$;

create function pg_temp.name_as(p_user uuid, p_name text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.set_my_username(p_name, gen_random_uuid());
end;
$$;

-- What the owner finds for a search, as a sorted list of usernames.
create function pg_temp.found(p_query text) returns text language plpgsql as $$
begin
  perform pg_temp.owner();
  return (select coalesce(string_agg(coalesce(username, '-'), ',' order by username), '')
          from public.admin_search_subscribers(p_query));
end;
$$;

create function pg_temp.open(p_user uuid) returns jsonb language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.admin_open_subscriber(p_user);
end;
$$;

create function pg_temp.suspend(p_user uuid, p_reason text default 'Shared accounts',
  p_ends timestamptz default null, p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.suspend_user(p_user, p_reason, p_ends, p_request);
end;
$$;

create function pg_temp.lift(p_user uuid, p_reason text default 'Checked with support',
  p_request uuid default gen_random_uuid())
returns bigint language plpgsql as $$
begin
  perform pg_temp.owner();
  return public.lift_suspension(p_user, p_reason, p_request);
end;
$$;

create function pg_temp.my_suspension(p_user uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return (select suspended::text || ':' || coalesce(ends_at::text, '-') from public.get_my_suspension());
end;
$$;

create function pg_temp.outbox(p_user uuid, p_event text) returns integer language sql as
  $$ select count(*)::integer from public.notification_outbox where user_id = p_user and event = p_event $$;

create function pg_temp.audits(p_action text, p_user uuid) returns integer language sql as $$
  select count(*)::integer from public.audit_log where action = p_action and target_id = p_user::text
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

-- The trades of these tests, by name.
create temporary table t (name text primary key, id bigint not null);
create function pg_temp.trade(p_name text, p_auto boolean default false) returns bigint language plpgsql as $$
declare
  new_id bigint;
begin
  perform pg_temp.owner();
  new_id := public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
    '1000', '10', '500', '1950.5', '5', p_auto, true, null, null, gen_random_uuid());
  insert into t values (p_name, new_id);
  return new_id;
end;
$$;
create function pg_temp.join(p_user uuid, p_name text) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return pg_temp.hint(format('select public.join_trade(%L, ''20'', gen_random_uuid())',
    (select code from public.trades where id = (select id from t where name = p_name))));
end;
$$;

insert into auth.users (id, email) values
  (pg_temp.u('a1'), 'alpha.one@example.test'), (pg_temp.u('b1'), 'beta@example.test'),
  (pg_temp.u('c1'), 'gamma@example.test'), (pg_temp.u('d1'), 'delta@example.test'),
  (pg_temp.u('e1'), 'echo@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');

-- b1 came through a1's link, c1 through b1's: a1 has one referee and one in the second generation.
select pg_temp.as_user(pg_temp.u('b1'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('a1')));
select pg_temp.as_user(pg_temp.u('c1'));
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('b1')));

select pg_temp.name_as(pg_temp.u('a1'), 'alpha_one');
select pg_temp.name_as(pg_temp.u('b1'), 'alphabet');
select pg_temp.name_as(pg_temp.u('c1'), 'gamma');
select pg_temp.name_as(pg_temp.u('d1'), 'delta');
select pg_temp.fund(pg_temp.u('a1'), '1000');

-- Trades open: every setting they need gets a value.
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

-- a1 and d1 sent the same ID number; a1 and d1 use the same withdrawal address.
insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
  id_number_last4, id_number_hash)
values
  (pg_temp.u('a1'), gen_random_uuid(), gen_random_uuid(), 'national_id', 'Sara Haddad', '1990-01-01', 'JO', '3456',
   sha256('same number')),
  (pg_temp.u('d1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Omar Haddad', '1991-01-01', 'JO', '3456',
   sha256('same number')),
  (pg_temp.u('b1'), gen_random_uuid(), gen_random_uuid(), 'passport', 'Lina Saleh', '1992-01-01', 'SA', '7777',
   sha256('another number'));
insert into public.withdrawal_addresses (user_id, address, is_change, request_id) values
  (pg_temp.u('a1'), '0x' || repeat('ab', 20), false, gen_random_uuid()),
  (pg_temp.u('d1'), '0x' || repeat('ab', 20), false, gen_random_uuid());
insert into public.deposit_addresses (provider, currency, derivation_index, address, user_id, assigned_at)
values ('self', 'usdt_bep20', 7001, '0x' || repeat('cd', 20), pg_temp.u('c1'), now());

-- What exists ---------------------------------------------------------------------------------

select is(
  (select array_agg(permission_key order by permission_key) from public.role_permissions
   where role_key = 'owner' and permission_key in ('subscribers.manage', 'subscribers.read')),
  array['subscribers.manage', 'subscribers.read'], 'the owner holds both new permissions'
);
select ok(
  (select bool_and(c.relrowsecurity) from pg_class c
   where c.oid in ('public.user_suspensions'::regclass, 'public.avatar_removals'::regclass))
    and not has_table_privilege('authenticated', 'public.user_suspensions', 'SELECT')
    and not has_table_privilege('authenticated', 'public.avatar_removals', 'SELECT'),
  'suspensions and removals are read only through the functions'
);
select ok(
  has_function_privilege('authenticated', 'public.admin_open_subscriber(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.get_my_suspension()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.admin_search_subscribers(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.suspend_user(uuid, text, timestamptz, uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'private.is_suspended(uuid)', 'EXECUTE'),
  'signed-in callers reach the functions; visitors do not; the helpers stay private'
);
select ok(
  (select cmd = 'DELETE' and qual like '%''avatars''%avatar_admin_can_remove(name)%' from pg_policies
   where schemaname = 'storage' and policyname = 'avatars_admin_remove'),
  'the admin deletes a picture''s file through its own check'
);
select ok(
  (select cmd = 'SELECT' and qual like '%''avatars''%avatar_admin_can_remove(name)%' from pg_policies
   where schemaname = 'storage' and policyname = 'avatars_admin_read'),
  'the storage API may read that file first, under the same check'
);

-- Only with the permission and both factors ---------------------------------------------------

select pg_temp.as_user(pg_temp.u('e1'));
select throws_ok('select * from public.admin_search_subscribers()', '42501', 'Permission required: subscribers.read',
  'a user cannot search');
select throws_ok(format('select public.admin_open_subscriber(%L)', pg_temp.u('a1')), '42501',
  'Permission required: subscribers.read', 'a user cannot open a profile');
select throws_ok(format('select public.suspend_user(%L, ''x reason'', null, gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.manage', 'a user cannot suspend');
select throws_ok(format('select public.lift_suspension(%L, ''x reason'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.manage', 'a user cannot lift');
select throws_ok(format('select public.admin_remove_avatar(%L, ''x reason'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.manage', 'a user cannot remove a picture');
select pg_temp.owner_aal1();
select throws_ok('select * from public.admin_search_subscribers()', '42501', 'Permission required: subscribers.read',
  'the owner without the second factor cannot search either');
select throws_ok(format('select public.admin_open_subscriber(%L)', pg_temp.u('a1')), '42501',
  'Permission required: subscribers.read', 'nor open a profile');

-- Searching -----------------------------------------------------------------------------------

select is(pg_temp.found(null), 'alpha_one,alphabet,delta,gamma,-,-', 'without a query: every account');
select pg_temp.owner();
select is((select username from public.admin_search_subscribers() limit 1), null::text,
  'newest first: the owner, made last, leads the list');
select is(pg_temp.hint('select * from public.admin_search_subscribers(''ab'')'), '22023:short',
  'a search needs at least 3 characters');
select is(pg_temp.found('Alpha'), 'alpha_one,alphabet', 'the start of a username, in any case');
select is(pg_temp.found('alpha_'), 'alpha_one', 'an underscore is a letter, not a wildcard');
select is(pg_temp.found('%%%'), '', 'a percent sign is a letter too');
select is(pg_temp.found('beta@'), 'alphabet', 'the start of an email');
select is(pg_temp.found('example.test'), '', 'not the middle of an email');
select is(pg_temp.found(lower((select referral_code from public.profiles where id = pg_temp.u('d1')))), 'delta',
  'the exact referral code, typed in any case');
select is(pg_temp.found('0x' || repeat('CD', 20)), 'gamma', 'the exact deposit address');
select is(pg_temp.found('0x' || repeat('cd', 19)), '', 'not part of an address');
select is(pg_temp.found('haddad'), 'alpha_one,delta', 'part of the name on an identity submission');
-- Accounts made in one transaction share a creation time; two are set apart here, with the
-- guard on creation times off for this rolled-back test only.
alter table public.profiles disable trigger protect_profile;
update public.profiles set created_at = now() - interval '2 days' where id = pg_temp.u('a1');
update public.profiles set created_at = now() - interval '1 day' where id = pg_temp.u('d1');
alter table public.profiles enable trigger protect_profile;
select pg_temp.owner();
select is((select string_agg(username, ',') from public.admin_search_subscribers('haddad')), 'delta,alpha_one',
  'the newest account comes first');
select pg_temp.owner();
select is(
  (select full_name || ':' || kyc_status || ':' || suspended::text
   from public.admin_search_subscribers('alpha_one')),
  'Sara Haddad:unverified:false', 'a result says the name, the identity status and the suspension'
);

-- A profile -----------------------------------------------------------------------------------

select is(pg_temp.audits('subscriber.open', pg_temp.u('a1')), 0, 'no profile opened yet');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{account,username}', 'alpha_one', 'the owner opens a profile');
select is(pg_temp.audits('subscriber.open', pg_temp.u('a1')), 1, 'the opening is in the audit log');
select is(
  (select actor_id from public.audit_log where action = 'subscriber.open' order by id desc limit 1),
  '00000000-0000-4000-8000-0000000000f0'::uuid, 'with who opened it'
);
select is(pg_temp.hint(format('select public.admin_open_subscriber(%L)', gen_random_uuid())), 'P0002:',
  'an unknown account is not found');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{account,email}', 'alpha.one@example.test', 'the email');
select is(pg_temp.open(pg_temp.u('a1')) -> 'balances',
  '{"available": "1000.000000", "in_trades": "0.000000", "pending_withdrawal": "0.000000", "pending_rewards": "0.000000"}'::jsonb,
  'the four balances, exact text');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{history,0,amount}', '1000.000000',
  'the ledger history, from the user''s side');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{history,0,category}', 'deposit', 'with its category');
select is(
  (select jsonb_agg(x ->> 'username') from jsonb_array_elements(pg_temp.open(pg_temp.u('a1')) -> 'referees') x),
  '["alphabet"]'::jsonb, 'the referees');
select is(pg_temp.open(pg_temp.u('a1')) ->> 'referee_count', '1', 'how many');
select is(pg_temp.open(pg_temp.u('a1')) ->> 'second_generation_count', '1', 'and the second generation');
select is(pg_temp.open(pg_temp.u('b1')) #>> '{referrer,username}', 'alpha_one', 'the referrer');
select is(pg_temp.open(pg_temp.u('a1')) -> 'referrer', 'null'::jsonb, 'or none');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{kyc,full_name}', 'Sara Haddad', 'the latest identity submission');
select is(
  (select jsonb_agg(x ->> 'username') from jsonb_array_elements(pg_temp.open(pg_temp.u('a1')) #> '{flags,same_id_number}') x),
  '["delta"]'::jsonb, 'another account sent the same ID number');
select is(
  (select jsonb_agg(x ->> 'username') from jsonb_array_elements(pg_temp.open(pg_temp.u('a1')) #> '{flags,same_withdrawal_address}') x),
  '["delta"]'::jsonb, 'another account uses the same withdrawal address');
select is(pg_temp.open(pg_temp.u('b1')) -> 'flags', '{"same_id_number": [], "same_withdrawal_address": []}'::jsonb,
  'no flags for an account that shares nothing');
select is(pg_temp.open(pg_temp.u('c1')) ->> 'deposit_address', '0x' || repeat('cd', 20), 'the deposit address');
select is(pg_temp.open(pg_temp.u('a1')) #>> '{account,two_factor}', 'false', 'no authenticator app');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), pg_temp.u('a1'), 'first', 'totp', 'unverified', now(), now());
select is(pg_temp.open(pg_temp.u('a1')) #>> '{account,two_factor}', 'false', 'one not yet confirmed does not count');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), pg_temp.u('a1'), 'second', 'totp', 'verified', now(), now());
select is(pg_temp.open(pg_temp.u('a1')) #>> '{account,two_factor}', 'true', 'a confirmed one does');
select is(pg_temp.open('00000000-0000-4000-8000-0000000000f0') #> '{account,roles}', '["owner"]'::jsonb, 'the roles');

-- Suspension ----------------------------------------------------------------------------------

select pg_temp.trade('first');
select is(pg_temp.join(pg_temp.u('a1'), 'first'), 'no error', 'before: a1 joins a trade');
select is(jsonb_array_length(pg_temp.open(pg_temp.u('a1')) -> 'trades'), 1, 'the profile lists it');

select pg_temp.stale_owner();
select throws_ok(format('select public.suspend_user(%L, ''Shared accounts'', null, gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'suspending needs a fresh code');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.suspend_user(%L, '' x '', null, gen_random_uuid())', pg_temp.u('a1'))),
  '22023:reason', 'and a reason');
select is(pg_temp.hint(format('select public.suspend_user(%L, ''Shared accounts'', now() - interval ''1 minute'', gen_random_uuid())',
  pg_temp.u('a1'))), '22023:ends_at', 'an end in the past is refused');
select is(pg_temp.hint(format('select public.suspend_user(%L, ''Shared accounts'', null, gen_random_uuid())',
  gen_random_uuid())), 'P0002:', 'an unknown account is not found');

select is(pg_temp.my_suspension(pg_temp.u('a1')), 'false:-', 'not suspended yet');
select pg_temp.suspend(pg_temp.u('a1'), 'Shared accounts', null, '00000000-0000-4000-8000-00000000a001');
select is(pg_temp.my_suspension(pg_temp.u('a1')), 'true:-', 'suspended, with no end');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.suspended'), 1, 'the user is notified');
select is(
  (select reason from public.audit_log where action = 'subscriber.suspend' and target_id = pg_temp.u('a1')::text),
  'Shared accounts', 'the suspension and its reason are in the audit log');
select is(
  pg_temp.suspend(pg_temp.u('a1'), 'Shared accounts', null, '00000000-0000-4000-8000-00000000a001'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000a001'),
  'the same request returns the same suspension');
select is((select count(*)::integer from public.user_suspensions where user_id = pg_temp.u('a1')), 1,
  'and records nothing more');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.suspend_user(%L, ''Shared accounts'', null, %L)', pg_temp.u('b1'),
  '00000000-0000-4000-8000-00000000a001')), '22023:', 'a request id belongs to one account');
select is(pg_temp.hint(format('select public.suspend_user(%L, ''Again'', null, gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:already_suspended', 'one suspension at a time');
select is(pg_temp.found('alpha_one'), 'alpha_one', 'the search still finds the account');
select pg_temp.owner();
select is((select suspended from public.admin_search_subscribers('alpha_one')), true, 'marked as suspended');

select pg_temp.trade('second');
select is(pg_temp.join(pg_temp.u('a1'), 'second'), 'PT409:suspended', 'a suspended account cannot join by code');
select is(pg_temp.bal('available', pg_temp.u('a1')), 980.000000::numeric, 'and no money moved');
select is(
  (select count(*)::integer from public.trade_participations where user_id = pg_temp.u('a1')),
  1, 'the trade joined before stays');

select pg_temp.as_user(pg_temp.u('a1'));
select public.set_my_auto_participation(true, '10', null);
select pg_temp.trade('automatic', true);
select private.run_auto_participation();
select is(
  (select count(*)::integer from public.trade_participations
   where user_id = pg_temp.u('a1') and trade_id = (select id from t where name = 'automatic')),
  0, 'nor through auto-participation');
select is(
  (select payload ->> 'reason' from public.notification_outbox
   where user_id = pg_temp.u('a1') and event = 'trade.auto_skipped'),
  'refused', 'the user is told the trade was skipped');

select pg_temp.as_user(pg_temp.u('e1'));
select throws_ok(format('select public.lift_suspension(%L, ''Checked'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: subscribers.manage', 'a user cannot lift it');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.lift_suspension(%L, null, gen_random_uuid())', pg_temp.u('a1'))),
  '22023:reason', 'lifting needs a reason');
select is(pg_temp.lift(pg_temp.u('a1'), 'Checked with support', '00000000-0000-4000-8000-00000000a002'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000a001'),
  'the owner lifts it');
select is(pg_temp.my_suspension(pg_temp.u('a1')), 'false:-', 'the account is free again');
select is(pg_temp.outbox(pg_temp.u('a1'), 'account.unsuspended'), 1, 'and told so');
select is(pg_temp.audits('subscriber.lift_suspension', pg_temp.u('a1')), 1, 'the lift is in the audit log');
select is(pg_temp.lift(pg_temp.u('a1'), 'Checked with support', '00000000-0000-4000-8000-00000000a002'),
  (select id from public.user_suspensions where request_id = '00000000-0000-4000-8000-00000000a001'),
  'the same lift returns the same suspension');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.lift_suspension(%L, ''Again'', gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:not_suspended', 'nothing left to lift');
select is(pg_temp.join(pg_temp.u('a1'), 'second'), 'no error', 'a1 joins trades again');

-- A suspension with an end.
select pg_temp.suspend(pg_temp.u('b1'), 'Until the check', now() + interval '1 hour');
select is(pg_temp.my_suspension(pg_temp.u('b1')), 'true:' || (now() + interval '1 hour')::text,
  'the user sees when it ends');
insert into public.user_suspensions (user_id, request_id, reason, ends_at, created_by, created_at)
values (pg_temp.u('c1'), gen_random_uuid(), 'Ended already', now() - interval '1 hour',
  '00000000-0000-4000-8000-0000000000f0', now() - interval '2 hours');
select is(pg_temp.my_suspension(pg_temp.u('c1')), 'false:-', 'past its end, a suspension stops on its own');
select pg_temp.owner();
select is(pg_temp.hint(format('select public.lift_suspension(%L, ''Again'', gen_random_uuid())', pg_temp.u('c1'))),
  'PT409:not_suspended', 'and needs no lift');
select ok(pg_temp.suspend(pg_temp.u('c1'), 'A new one') is not null, 'a new suspension may follow it');

-- Kept as decided.
select throws_ok(format('update public.user_suspensions set reason = ''Changed'', lifted_at = now(),
  lifted_by = %L, lift_reason = ''Lifted'', lift_request_id = gen_random_uuid() where user_id = %L',
  '00000000-0000-4000-8000-0000000000f0', pg_temp.u('b1')), '23001', null,
  'a suspension''s reason never changes, not even with its lift');
select throws_ok(format('update public.user_suspensions set lift_reason = ''Changed'' where user_id = %L',
  pg_temp.u('a1')), '23001', null, 'a lift is recorded once');
select throws_ok('delete from public.user_suspensions', '23001', null, 'nothing is deleted');
select throws_ok('truncate public.user_suspensions', '23001', null, 'or emptied');
select is(pg_get_function_result('public.get_my_suspension()'::regprocedure),
  'TABLE(suspended boolean, ends_at timestamp with time zone)', 'the user is told nothing of the reason');

-- Pictures ------------------------------------------------------------------------------------

insert into storage.objects (bucket_id, name, owner)
values ('avatars', pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp', pg_temp.u('a1'));
select pg_temp.as_user(pg_temp.u('a1'));
select public.set_my_avatar(pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp');

select pg_temp.owner();
select is(public.avatar_admin_can_remove(pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp'),
  false, 'a picture in use keeps its file');
select is(pg_temp.hint(format('select public.admin_remove_avatar(%L, ''x'', gen_random_uuid())', pg_temp.u('a1'))),
  '22023:reason', 'removing needs a reason');
select is(
  public.admin_remove_avatar(pg_temp.u('a1'), 'Not a photo of a person', '00000000-0000-4000-8000-00000000a003'),
  pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp', 'the owner removes the picture');
select is((select avatar_path from public.profiles where id = pg_temp.u('a1')), null, 'the account has none now');
select is((select reason from public.avatar_removals where user_id = pg_temp.u('a1')), 'Not a photo of a person',
  'the removal is recorded');
select is(pg_temp.audits('subscriber.remove_avatar', pg_temp.u('a1')), 1, 'and in the audit log');
select is(
  public.admin_remove_avatar(pg_temp.u('a1'), 'Not a photo of a person', '00000000-0000-4000-8000-00000000a003'),
  pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp', 'the same request returns the same file');
select is(pg_temp.hint(format('select public.admin_remove_avatar(%L, ''Again'', gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:no_picture', 'nothing left to remove');
select is(public.avatar_admin_can_remove(pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp'),
  true, 'the owner may now delete the file');
select pg_temp.as_user(pg_temp.u('e1'));
select is(public.avatar_admin_can_remove(pg_temp.u('a1')::text || '/00000000-0000-4000-8000-00000000b001.webp'),
  false, 'another user may not');
select throws_ok('update public.avatar_removals set reason = ''Changed''', '23001', null,
  'a removal is kept as recorded');

select * from finish();
rollback;
