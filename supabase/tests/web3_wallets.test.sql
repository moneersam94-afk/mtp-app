begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

insert into auth.users(id,email,email_confirmed_at) values
 ('10000000-0000-4000-8000-000000000001','web3-a@example.test',now()),
 ('10000000-0000-4000-8000-000000000002','web3-b@example.test',now());
insert into auth.identities(user_id,provider_id,provider,identity_data) values
 ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','email',
 jsonb_build_object('sub','10000000-0000-4000-8000-000000000001','email','web3-a@example.test','email_verified',true)),
 ('10000000-0000-4000-8000-000000000002','web3:ethereum:0x'||repeat('c',40),'web3',
 jsonb_build_object('address','0x'||repeat('c',40)));
insert into auth.sessions(id,user_id) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001');

create function pg_temp.issue(n text, a text, u uuid) returns void language sql as $$
 select public.issue_web3_challenge(repeat(n,32),repeat('b',64),'message', '0x' || repeat(a,40),u)
$$;
create function pg_temp.consume(n text,u uuid) returns jsonb language sql as $$
 select public.consume_web3_challenge(repeat(n,32),repeat('b',64),u)
$$;
create function pg_temp.login(u uuid, s uuid, method text, aal text) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',s,'role','authenticated',
 'aal',aal,'amr',jsonb_build_array(jsonb_build_object('method',method,'timestamp',extract(epoch from now())::bigint)))::text,true)
$$;
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','otp','aal1');
select is(public.authorize_web3_change(),'10000000-0000-4000-8000-000000000001'::uuid,'fresh independent Auth session can link');
select is((select needs_password from public.get_my_account_setup()),true,'existing email onboarding continues before linking');
select pg_temp.issue('1','a','10000000-0000-4000-8000-000000000001');
select is_empty($$ select * from public.read_web3_challenge(repeat('1',32),repeat('c',64),'10000000-0000-4000-8000-000000000001') $$,'secret binds proof to its requester');
select is_empty($$ select * from public.read_web3_challenge(repeat('1',32),repeat('b',64),'10000000-0000-4000-8000-000000000002') $$,'another user cannot read link challenge');
select is(pg_temp.consume('1','10000000-0000-4000-8000-000000000001')->>'status','linked','first wallet is linked');
select is(pg_temp.consume('1','10000000-0000-4000-8000-000000000001')->>'status','expired','nonce cannot be consumed twice');
select is((select address from public.get_my_web3_wallet()),'0x'||repeat('a',40),'only own verified wallet is shown');
select is((select needs_password from public.get_my_account_setup()),false,'linked wallet onboarding keeps confirmed email as fallback without a mandatory password');
insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
values ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','totp','verified',now(),now());
select throws_ok('select public.authorize_web3_change()','42501','A fresh two-factor code is required','an enrolled TOTP account must verify its second factor');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','totp','aal2');
select is(public.authorize_web3_change(),'10000000-0000-4000-8000-000000000001'::uuid,'fresh TOTP permits a verified change');
delete from auth.mfa_factors where id='40000000-0000-4000-8000-000000000001';
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','otp','aal1');
select pg_temp.issue('6','c',null);
select is(pg_temp.consume('6',null)->>'status','collision','native Auth wallet identity cannot be shadowed at login');
select pg_temp.issue('7','c','10000000-0000-4000-8000-000000000001');
select is(pg_temp.consume('7','10000000-0000-4000-8000-000000000001')->>'status','collision','native Auth wallet identity cannot be claimed by another account');
select pg_temp.issue('2','a','10000000-0000-4000-8000-000000000002');
select is(pg_temp.consume('2','10000000-0000-4000-8000-000000000002')->>'status','collision','another user cannot take the linked address');
select pg_temp.issue('3','a',null);
select is(pg_temp.consume('3',null)->>'user_id','10000000-0000-4000-8000-000000000001','login resolves the original Auth user');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000001','0x'||repeat('A',40)),0::numeric,'exact linked address receives zero fee');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000002','0x'||repeat('a',40)),private.setting_numeric('withdrawals.fee'),'other user receives ordinary fee');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000001','0x'||repeat('b',40)),private.setting_numeric('withdrawals.fee'),'other destination receives ordinary fee');

-- A regular withdrawal still uses the currently approved address and existing hold.
insert into public.kyc_status(user_id,status) values ('10000000-0000-4000-8000-000000000001','approved');
insert into public.withdrawal_addresses(user_id,address,status,is_change,request_id,created_at,email_confirmed_at,reviewed_at)
values ('10000000-0000-4000-8000-000000000001','0x'||repeat('a',40),'approved',false,
gen_random_uuid(),now()-interval '2 hours',now()-interval '2 hours',now()-interval '2 hours');
select private.post_transaction('deposit','web3-test-fund:1',jsonb_build_array(
jsonb_build_object('account',private.ledger_account('custody:self'),'amount','100'),
jsonb_build_object('account',private.ledger_account('available','10000000-0000-4000-8000-000000000001'),'amount','-100')));
select is((select fee_percent from public.preview_reviewed_withdrawal('10')),'0','review shows the same effective percent');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','totp','aal2');
select throws_ok($$ select public.request_reviewed_withdrawal('10',gen_random_uuid(),'0x'||repeat('a',40),'4') $$,
 'PT409','The destination or fee changed; review again','a stale preview cannot charge a different fee');
select public.request_reviewed_withdrawal('10','30000000-0000-4000-8000-000000000001','0x'||repeat('a',40),'0');
select is((select fee from public.withdrawals where request_id='30000000-0000-4000-8000-000000000001'),0.000000::numeric,'the saved request is fee free');
select is((select net from public.withdrawals where request_id='30000000-0000-4000-8000-000000000001'),10.000000::numeric,'the entire amount goes to the approved address');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','otp','aal1');

select pg_temp.issue('4','a',null);
update private.web3_challenges set expires_at=now()-interval '1 second' where nonce=repeat('4',32);
select is(pg_temp.consume('4',null)->>'status','expired','expired proof cannot be consumed');
select is(public.record_web3_session('10000000-0000-4000-8000-000000000001','0x'||repeat('a',40),'20000000-0000-4000-8000-000000000002'),true,'the wallet session is tracked before token release');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','otp','aal1');
select throws_ok('select public.authorize_web3_change()','42501','Sign in again using an independent method','a wallet first factor cannot by itself change the wallet');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','otp','aal1');
select pg_temp.issue('5','b','10000000-0000-4000-8000-000000000001');
select is(pg_temp.consume('5','10000000-0000-4000-8000-000000000001')->>'status','linked','independent sign-in can replace the wallet');
select is_empty($$ select id from auth.sessions where id='20000000-0000-4000-8000-000000000002' $$,'the old wallet-issued session was revoked');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','totp','aal2');
select throws_ok('select private.require_fresh_code()','42501','Sign in first','a revoked wallet JWT cannot request a withdrawal');
select pg_temp.login('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','otp','aal1');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000001','0x'||repeat('a',40)),private.setting_numeric('withdrawals.fee'),'old destination returns to ordinary fee');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000001','0x'||repeat('b',40)),0::numeric,'replacement receives zero fee');
select is((select fee from public.withdrawals where request_id='30000000-0000-4000-8000-000000000001'),0.000000::numeric,'pending request retains its original zero fee');
select is((select address from public.withdrawals where request_id='30000000-0000-4000-8000-000000000001'),'0x'||repeat('a',40),'pending request retains its original approved destination');
select lives_ok('select public.remove_web3_wallet()','independent session can unlink');
select is_empty('select * from public.get_my_web3_wallet()','unlink removes the association');
select is(private.effective_withdrawal_fee('10000000-0000-4000-8000-000000000001','0x'||repeat('b',40)),private.setting_numeric('withdrawals.fee'),'unlinked address returns to ordinary fee');
select ok(not has_function_privilege('authenticated','public.consume_web3_challenge(text,text,uuid)','execute')
 and not has_function_privilege('anon','public.issue_web3_challenge(text,text,text,text,uuid)','execute'),'only the SIWE server can issue or consume challenges');
select * from finish();
rollback;

