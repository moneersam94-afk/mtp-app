begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

insert into auth.users(id,email,email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000fc01','push-a@example.test',now()),
  ('00000000-0000-4000-8000-00000000fc02','push-b@example.test',now());
insert into auth.sessions(id,user_id,created_at,updated_at) values
  ('00000000-0000-4000-8000-00000000fa01','00000000-0000-4000-8000-00000000fc01',now(),now()),
  ('00000000-0000-4000-8000-00000000fa02','00000000-0000-4000-8000-00000000fc02',now(),now()),
  ('00000000-0000-4000-8000-00000000fa03','00000000-0000-4000-8000-00000000fc01',now(),now());

create function pg_temp.push_user(p_user text,p_session text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',p_user,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'session_id',p_session)::text,true);
end;
$$;

insert into public.notification_outbox(user_id,event,dedupe_key)
values('00000000-0000-4000-8000-00000000fc01','deposit.credited','push-before-subscription');
select pg_temp.push_user('00000000-0000-4000-8000-00000000fc01','00000000-0000-4000-8000-00000000fa01');
select ok(public.register_my_push_subscription('https://fcm.googleapis.com/fcm/send/push-test-a', 'B'||repeat('A',86),repeat('A',22)), 'registers the current session');
select ok(public.has_my_push_subscription('https://fcm.googleapis.com/fcm/send/push-test-a'), 'can read its own subscription status');
select is((select count(*)::int from private.notification_push_deliveries),0,'no previous events are enqueued');
select throws_ok($$ select public.register_my_push_subscription('https://127.0.0.1/private','B'||repeat('A',86),repeat('A',22)) $$,'22023','Invalid browser subscription','arbitrary endpoint is refused');
select ok(not has_table_privilege('authenticated','private.notification_push_subscriptions','SELECT'),'subscription keys stay private');
select ok(not has_function_privilege('authenticated','public.claim_notification_push(integer)','EXECUTE')
  and has_function_privilege('service_role','public.claim_notification_push(integer)','EXECUTE'),'only the worker claims pushes');

select pg_temp.push_user('00000000-0000-4000-8000-00000000fc02','00000000-0000-4000-8000-00000000fa02');
select ok(not public.has_my_push_subscription('https://fcm.googleapis.com/fcm/send/push-test-a'),'other account cannot see subscription');
select ok(not public.register_my_push_subscription('https://fcm.googleapis.com/fcm/send/push-test-a','B'||repeat('A',86),repeat('A',22)),'another user cannot take the endpoint');
select public.remove_my_push_subscription('https://fcm.googleapis.com/fcm/send/push-test-a');

select pg_temp.push_user('00000000-0000-4000-8000-00000000fc01','00000000-0000-4000-8000-00000000fa03');
select ok(public.register_my_push_subscription('https://updates.push.services.mozilla.com/wpush/v2/push-test-b','B'||repeat('A',86),repeat('A',22)),'second device can subscribe');
insert into public.notification_outbox(user_id,event,dedupe_key) values
  ('00000000-0000-4000-8000-00000000fc01','deposit.credited','push-new-money'),
  ('00000000-0000-4000-8000-00000000fc01','security.email_code','push-code'),
  ('00000000-0000-4000-8000-00000000fc01','trade.new','push-new-trade');
select is((select count(*)::int from private.notification_push_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='push-new-money'),2,'money reaches both devices once');
select is((select count(*)::int from private.notification_push_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='push-code'),0,'codes never enter push queue');
select public.set_my_delivery_schedule('UTC','22:00','07:00','12:00');
select is(public.get_my_delivery_schedule()->>'quiet_start','22:00','schedule saved');
select ok(private.push_in_quiet_hours(auth.uid(),'2026-01-01T23:00Z'),'overnight quiet hours include evening');
select ok(private.push_in_quiet_hours(auth.uid(),'2026-01-02T06:59Z'),'overnight quiet hours include next morning');
select ok(not private.push_in_quiet_hours(auth.uid(),'2026-01-02T07:00Z'),'end is exclusive');
select throws_ok($$ select public.set_my_delivery_schedule('UTC','22:00','22:00','12:00') $$,'22023','Invalid notification schedule','equal times rejected');
-- Set a quiet period straddling the present minute independent of the test runner timezone.
select public.set_my_delivery_schedule('UTC',
  to_char((now() at time zone 'UTC')-interval '1 hour','HH24:MI'),
  to_char((now() at time zone 'UTC')+interval '1 hour','HH24:MI'),'12:00');
create temp table push_claim as select public.claim_notification_push(10) as jobs;
select is((select jsonb_array_length(jobs) from push_claim),2,'money bypasses quiet hours and trade news waits');
select ok(not ((select jobs->0 from push_claim) ? 'payload'),'push job carries no sensitive payload');
select is(public.finish_notification_push((select jobs->0->>'id' from push_claim),gen_random_uuid(),'sent'),false,'stale lease cannot acknowledge');
select ok(public.finish_notification_push((select jobs->0->>'id' from push_claim),(select (jobs->0->>'token')::uuid from push_claim),'sent'),'correct lease acknowledges delivery');
select ok(public.finish_notification_push((select jobs->1->>'id' from push_claim),(select (jobs->1->>'token')::uuid from push_claim),'expired_subscription'),'expired endpoint is removed');
select is((select count(*)::int from private.notification_push_subscriptions where user_id=auth.uid()),1,'only expired endpoint removed');
select public.set_my_notification_preference('team','email',true);
select public.set_my_delivery_schedule('UTC',null,null,'00:00');
insert into public.notification_outbox(user_id,event,dedupe_key) values
  ('00000000-0000-4000-8000-00000000fc01','referral.share','push-digest-team'),
  ('00000000-0000-4000-8000-00000000fc01','deposit.held','push-email-money');
select is((select count(*)::int from private.notification_digest_items i join public.notification_outbox o on o.id=i.outbox_id where o.dedupe_key='push-digest-team'),1,'optional nonurgent email enters the digest');
select is((select count(*)::int from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='push-digest-team'),0,'no duplicate individual email');
select is((select count(*)::int from private.notification_email_deliveries d join public.notification_outbox o on o.id=d.outbox_id where o.dedupe_key='push-email-money'),1,'money stays immediate');
update private.notification_digest_items set due_at=now()-interval '1 minute' where user_id=auth.uid();
create temp table digest_claim as select public.claim_notification_digest(3) as jobs;
select is((select jobs->0->'counts'->>'team' from digest_claim),'1','digest contains the eligible category count');
select ok(public.finish_notification_digest((select jobs->0->>'id' from digest_claim),(select (jobs->0->>'token')::uuid from digest_claim),'sent','test-digest-id'),'digest acknowledged');
select is(jsonb_array_length(public.claim_notification_digest(3)),0,'digest does not send twice');
delete from auth.sessions where user_id='00000000-0000-4000-8000-00000000fc01';
select is((select count(*)::int from private.notification_push_subscriptions where user_id=auth.uid()),0,'signing out deletes all revoked device subscriptions');
select * from finish();
rollback;

