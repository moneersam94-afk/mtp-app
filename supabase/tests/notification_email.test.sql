begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000ee01', 'email-test-a@example.test', now()),
  ('00000000-0000-4000-8000-00000000ee02', 'email-test-b@example.test', now()),
  ('00000000-0000-4000-8000-00000000ee03', 'email-test-c@example.test', null);

insert into public.notification_outbox (user_id, event, dedupe_key) values
  ('00000000-0000-4000-8000-00000000ee01', 'deposit.credited', 'email-test-deposit-1'),
  ('00000000-0000-4000-8000-00000000ee01', 'trade.new', 'email-test-trade-1'),
  ('00000000-0000-4000-8000-00000000ee03', 'deposit.credited', 'email-test-unverified-1');
select is((select count(*)::int from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key like 'email-test-%'), 1, 'money is queued, optional trades and unconfirmed users are not');
select ok(not has_table_privilege('authenticated', 'private.notification_email_deliveries', 'SELECT'), 'private delivery data cannot be read by users');
select ok(not has_function_privilege('authenticated','public.claim_notification_email(integer)','EXECUTE') and has_function_privilege('service_role','public.claim_notification_email(integer)','EXECUTE'), 'only the service role claims emails');

insert into public.notification_preferences (user_id, category, channel, enabled) values
  ('00000000-0000-4000-8000-00000000ee01', 'trades', 'email', true);
insert into public.notification_outbox (user_id,event,dedupe_key) values
  ('00000000-0000-4000-8000-00000000ee01','trade.new','email-test-trade-2');
select ok(exists(select 1 from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='email-test-trade-2'), 'opted-in trade is queued');
update public.notification_preferences set enabled=false where user_id='00000000-0000-4000-8000-00000000ee01' and category='trades' and channel='email';

insert into public.withdrawal_addresses (user_id, address, is_change, request_id) values
  ('00000000-0000-4000-8000-00000000ee02','0x1111111111111111111111111111111111111111',false,'00000000-0000-4000-8000-00000000ee22');
select private.new_email_challenge('00000000-0000-4000-8000-00000000ee02','withdrawal_address',(select id from public.withdrawal_addresses where request_id='00000000-0000-4000-8000-00000000ee22'));
insert into public.notification_outbox (user_id,event,payload,dedupe_key) values
  ('00000000-0000-4000-8000-00000000ee02','security.email_code','{"code":"000000"}','email-test-old-code');
create temp table email_claims as select public.claim_notification_email(10) as jobs;
select is((select jsonb_array_length(jobs) from email_claims),2,'only locked money and active code claimed');
select is((select jobs -> 0 ->> 'event' from email_claims),'security.email_code','verification code prioritized');
select ok((select (jobs -> 0 -> 'payload' ->> 'code') ~ '^[0-9]{6}$' from email_claims),'active code delivered to worker');
select is((select count(*)::int from public.notifications where event='security.email_code' and user_id='00000000-0000-4000-8000-00000000ee02'),0,'codes never exposed in app');
select is((select d.status from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='email-test-trade-2'),'skipped','updated opt-out is honored');
select is((select d.status from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='email-test-old-code'),'skipped','invalid/expired challenge is not sent');
select is(jsonb_array_length(public.claim_notification_email(10)),0,'active leases prevent duplicate claims');
select is(public.finish_notification_email((select jobs->0->>'id' from email_claims),gen_random_uuid(),'sent','wrong'),false,'wrong lease cannot acknowledge');
select ok(public.finish_notification_email((select jobs->0->>'id' from email_claims),(select (jobs->0->>'token')::uuid from email_claims),'sent','provider-test-id'),'correct lease acknowledges sent email');
select is((select d.status from private.notification_email_deliveries d where d.outbox_id=(select (jobs->0->>'id')::bigint from email_claims)),'sent','sent status persisted');
select ok(public.finish_notification_email((select jobs->1->>'id' from email_claims),(select (jobs->1->>'token')::uuid from email_claims),'retry'),'retry releases lease and keeps logical event');
update private.notification_email_deliveries set next_attempt_at=now()
  where outbox_id=(select (jobs->1->>'id')::bigint from email_claims);
create temp table email_retry as select public.claim_notification_email(10) as jobs;
select is((select jobs->0->>'id' from email_retry),(select jobs->1->>'id' from email_claims),'retry retains the logical idempotency key');
select isnt((select jobs->0->>'token' from email_retry),(select jobs->1->>'token' from email_claims),'retry receives a fresh lease');
select is(public.finish_notification_email((select jobs->1->>'id' from email_claims),(select (jobs->1->>'token')::uuid from email_claims),'sent','old-lease'),false,'stale lease cannot acknowledge');
select ok(public.finish_notification_email((select jobs->0->>'id' from email_retry),(select (jobs->0->>'token')::uuid from email_retry),'sent','provider-retry-id'),'retried email can be acknowledged');
update public.notification_preferences set enabled=true where user_id='00000000-0000-4000-8000-00000000ee01' and category='trades' and channel='email';
insert into public.notification_outbox(user_id,event,dedupe_key)
  select '00000000-0000-4000-8000-00000000ee01','trade.new','email-rate-' || n from generate_series(1,31) n;
update private.notification_email_deliveries d set status='sent', first_attempt_at=now()
  from public.notification_outbox o where o.id=d.outbox_id and o.dedupe_key like 'email-rate-%' and o.dedupe_key <> 'email-rate-31';
select public.claim_notification_email(10);
select is((select d.failure_reason from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='email-rate-31'),'hourly_limit','optional email beyond the hourly limit is skipped');
select * from finish();
rollback;
