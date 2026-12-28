begin;

create extension if not exists pgtap with schema extensions;

select plan(50);

-- Owner's decision of 2026-12-24: the admin keeps their actions on a closed account, none of
-- them opens it by the way, and only the explicit reopening does. Then it can be closed again.

create function pg_temp.owner() returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', '00000000-0000-4000-8000-0000000000f0', 'role', 'authenticated', 'aal', 'aal2',
    'amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10),
      jsonb_build_object('method', 'otp', 'timestamp', 1)))::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000d' || name)::uuid
$$;

-- Runs one call as the owner with a fresh code: "no error", or the error's state and hint.
create function pg_temp.act(p_sql text) returns text language plpgsql as $$
declare
  found_hint text;
begin
  perform pg_temp.owner();
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics found_hint = pg_exception_hint;
  return sqlstate || ':' || coalesce(found_hint, '');
end;
$$;

-- The call's outcome, then whether the account is still shut: refused by Supabase Auth for
-- good, counted as frozen, and sent to the sign-in page.
create function pg_temp.still_shut(p_user uuid, p_sql text) returns text language plpgsql as $$
declare
  outcome text := pg_temp.act(p_sql);
  standing text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  standing := public.get_my_standing();
  return outcome || ' | ' || case when standing = 'signed_out' and private.is_frozen(p_user)
    and (select u.banned_until > now() + interval '1000 years' and u.deleted_at is not null
         from auth.users u where u.id = p_user)
    then 'shut' else 'OPEN' end;
end;
$$;

create function pg_temp.close(p_user uuid) returns text language plpgsql as $$
declare
  ticket bigint;
begin
  insert into public.support_tickets (user_id, request_id, category, subject)
  values (p_user, gen_random_uuid(), 'account', 'Please close my account') returning id into ticket;
  return pg_temp.act(format('select public.admin_close_account(%L, %s, ''Asked in their ticket'', gen_random_uuid())',
    p_user, ticket));
end;
$$;

create function pg_temp.reopen(p_user uuid, p_email text, p_request uuid default gen_random_uuid())
returns text language sql as $$
  select pg_temp.act(format('select public.admin_reopen_account(%L, %L, ''Asked to come back'', %L)',
    p_user, p_email, p_request))
$$;

insert into auth.users (id, email, email_confirmed_at) values
  (pg_temp.u('a1'), 'alpha@example.test', now()),
  (pg_temp.u('b1'), 'beta@example.test', now()),
  (pg_temp.u('c1'), 'taken@example.test', now()),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.username_claims (username, user_id) values ('alpha_two', pg_temp.u('a1'));
update public.profiles set username = 'alpha_two', show_in_activity = true where id = pg_temp.u('a1');
insert into public.kyc_status (user_id, status) values (pg_temp.u('a1'), 'approved');
create temp table tree_before as select referral_code, referrer_id from public.profiles where id = pg_temp.u('a1');

-- a1 is suspended from trading, frozen without an end, then closed: three reasons at once.
select is(pg_temp.act(format('select public.suspend_user(%L, ''Shared accounts'', null, gen_random_uuid())', pg_temp.u('a1'))),
  'no error', 'suspended from trading');
select is(pg_temp.act(format('select public.freeze_account(%L, ''Takeover suspected'', null, gen_random_uuid())', pg_temp.u('a1'))),
  'no error', 'then frozen');
select is(pg_temp.reopen(pg_temp.u('a1'), 'new@example.test'), 'PT409:not_closed', 'a frozen account is not reopened');
select is(pg_temp.close(pg_temp.u('a1')), 'no error', 'then closed');

-- Every admin action on the closed account ---------------------------------------------------

select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.lift_suspension(%L, ''All clear'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'lifting the old freeze leaves sign-in shut');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.lift_suspension(%L, ''All clear'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'so does lifting the trading suspension under it');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.freeze_account(%L, ''A short one'', now() + interval ''1 hour'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'a freeze of one hour gives the closure no end');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.lift_suspension(%L, ''All clear'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'nor does lifting it');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_change_email(%L, ''back@example.test'', ''Asked by phone'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'an email change leaves sign-in shut');
select ok(not (private.linked_sign_ins(pg_temp.u('a1')) ->> 'email_code')::boolean, 'an emailed code still does not work');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (pg_temp.u('f1'), pg_temp.u('a1'), 'phone', 'totp', 'verified', now(), now());
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_reset_two_factor(%L, true, ''Lost phone'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'a two-factor reset');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_unlink_sign_in(%L, ''google'', ''Old Google'', gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:not_linked | shut', 'unlinking Google: nothing is linked any more');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_unlink_sign_in(%L, ''wallet'', ''Old wallet'', gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:not_linked | shut', 'nor a wallet');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_sign_out_everywhere(%L, ''To be sure'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'signing out everywhere');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_change_username(%L, ''alpha_three'', ''Better name'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error | shut', 'a username change');
select ok(private.is_closed(pg_temp.u('a1')), 'after all of it the closure stands');
select is_empty('select * from public.get_recent_activity()',
  'the closed account''s new name is not in the public activity list, though a1 had chosen to appear');

-- Reopening ------------------------------------------------------------------------------------

select ok(not has_function_privilege('anon', 'public.admin_reopen_account(uuid, text, text, uuid)', 'EXECUTE'),
  'visitors cannot call it');
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u('b1'), 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10)))::text, true);
select throws_ok(format('select public.admin_reopen_account(%L, ''x@example.test'', ''Because'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'Permission required: accounts.close', 'a subscriber cannot reopen an account');
select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-0000000000f0', 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 3600)))::text, true);
select throws_ok(format('select public.admin_reopen_account(%L, ''x@example.test'', ''Because'', gen_random_uuid())', pg_temp.u('a1')),
  '42501', 'A fresh two-factor code is required', 'the owner needs a fresh code');
select is(pg_temp.act(format('select public.admin_reopen_account(%L, ''x@example.test'', '' '', gen_random_uuid())', pg_temp.u('a1'))),
  '22023:reason', 'and a reason');
select is(pg_temp.reopen('00000000-0000-4000-8000-0000000000f0', 'x@example.test'), 'PT409:self', 'not the admin''s own account');
select is(pg_temp.reopen(pg_temp.u('b1'), 'x@example.test'), 'PT409:not_closed', 'an open account is not reopened');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_reopen_account(%L, ''Taken@Example.test'', ''Because'', gen_random_uuid())', pg_temp.u('a1'))),
  'PT409:email_taken | shut', 'another account''s email is refused, in any letter case');
select is(pg_temp.still_shut(pg_temp.u('a1'), format('select public.admin_reopen_account(%L, ''not an email'', ''Because'', gen_random_uuid())', pg_temp.u('a1'))),
  '22023:email | shut', 'and what is not an email');

-- With a freeze in force that ends in two days.
select pg_temp.act(format('select public.freeze_account(%L, ''Still under review'', now() + interval ''2 days'', gen_random_uuid())', pg_temp.u('a1')));
select is(pg_temp.reopen(pg_temp.u('a1'), ' New@Example.test ', '00000000-0000-4000-8000-00000000d001'), 'no error', 'the owner reopens a1');
select is(pg_temp.reopen(pg_temp.u('a1'), 'new@example.test', '00000000-0000-4000-8000-00000000d001'), 'no error', 'the same request again');
select is((select count(*)::integer from public.account_reopenings), 1, 'is recorded once');
select ok(not private.is_closed(pg_temp.u('a1')), 'a1 is no longer closed');
select is((select banned_until from auth.users where id = pg_temp.u('a1')), now() + interval '2 days',
  'but the freeze stands, until its own end');
select ok(private.is_frozen(pg_temp.u('a1')), 'and a1 counts as frozen');
select is(pg_temp.act(format('select public.lift_suspension(%L, ''Review done'', gen_random_uuid())', pg_temp.u('a1'))),
  'no error', 'the freeze is lifted');
select is(
  (select row(email, email_confirmed_at is not null, deleted_at, banned_until)::text from auth.users where id = pg_temp.u('a1')),
  row('new@example.test'::text, true, null::timestamptz, null::timestamptz)::text, 'a1 can sign in with the new email');
select is(
  (select array_agg(provider || ':' || (identity_data ->> 'email')) from auth.identities where user_id = pg_temp.u('a1')),
  array['email:new@example.test'], 'by an emailed code');
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u('a1'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.get_my_standing(), 'ok', 'and use the app');
select is_empty('select * from public.get_recent_activity()', 'the reopened account is still not in the activity list');
select public.set_my_activity_visibility(true);
select is((select string_agg(username, ',') from public.get_recent_activity()), 'alpha_three',
  'until the person chooses to appear again');

-- What is there again, what is not, and what follows.
select is((select count(*)::integer from public.profiles p, tree_before b
  where p.id = pg_temp.u('a1') and p.referral_code = b.referral_code and p.referrer_id is not distinct from b.referrer_id), 1,
  'its place in the referral tree');
select is((select status::text from public.kyc_status where user_id = pg_temp.u('a1')), 'approved', 'its identity check');
select is(private.withdrawal_hold_until(pg_temp.u('a1')), now() + private.setting_duration('withdrawals.address_change_freeze'),
  'withdrawals are held as after any security change');
select is(
  (select string_agg(distinct d.recipient, ',') from private.notification_email_deliveries d
   join public.notification_outbox o on o.id = d.outbox_id
   where o.user_id = pg_temp.u('a1') and o.event = 'account.reopened'),
  'new@example.test', 'the notice goes to the new address');
select is(
  (select row(before ->> 'closure_id' is not null, after ->> 'email', reason)::text from public.audit_log where action = 'subscriber.reopen'),
  row(true, 'new@example.test'::text, 'Asked to come back'::text)::text, 'the audit log keeps the reopening');
select pg_temp.owner();
select is(public.admin_account_closure(pg_temp.u('a1')), null, 'the profile shows no closure');
select throws_ok('update public.account_reopenings set reopened_at = now()', '23001', null, 'a reopening is never changed');

-- Closed again -----------------------------------------------------------------------------------

select is(pg_temp.close(pg_temp.u('a1')), 'no error', 'the account is closed a second time');
select is((select count(*)::integer from public.account_closures where user_id = pg_temp.u('a1')), 2, 'both closures are kept');
select ok(private.is_closed(pg_temp.u('a1')) and private.is_frozen(pg_temp.u('a1')), 'and the second is in force');
select is(
  (select string_agg(d.recipient, ',' order by o.id) from private.notification_email_deliveries d
   join public.notification_outbox o on o.id = d.outbox_id
   where o.user_id = pg_temp.u('a1') and o.event = 'account.closed'),
  'alpha@example.test,new@example.test', 'each closure told the address it removed');
select is(pg_temp.reopen(pg_temp.u('a1'), 'third@example.test'), 'no error', 'and it can be reopened again');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');

select * from finish();
rollback;
