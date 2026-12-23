-- Only the disposable CI ledger database. Already bootstrapped by ledger_concurrency.sh.
begin;
select set_config('request.jwt.claims',json_build_object('sub', :'owner', 'role','authenticated',
  'aal','aal2','amr', json_build_array(json_build_object('method','totp',
  'timestamp',extract(epoch from now())::bigint)))::text,true);
insert into public.academy_paths (title_ar, title_en, position) values ('مسار', 'Path', 1);
insert into public.academy_courses (path_id, title_ar, title_en, position)
values ((select max(id) from public.academy_paths), 'دورة', 'Course', 1);
insert into public.academy_quizzes (course_id, question_count, published_at)
values ((select max(id) from public.academy_courses), 1, now());


select public.admin_set_house_config('okx', (select max(id) from public.academy_quizzes), 'Source and test', gen_random_uuid());
select public.admin_set_house_instrument('BTC/USDT', true, '10', '0.1', '10', '1000', '3000', 'Open BTC', gen_random_uuid());
select public.set_settings('[
  {"key": "house.stop_out_percent", "value": "20"},
  {"key": "house.margin_call_percent", "value": "50"},
  {"key": "house.max_open_items", "value": "10"},
  {"key": "house.pending_order_days", "value": "unlimited"},
  {"key": "house.max_user_margin", "value": "5000"},
  {"key": "house.total_exposure_cap", "value": "100000"},
  {"key": "house.warning_percent", "value": "80"},
  {"key": "house.stress_move_percent", "value": "10"},
  {"key": "house.price_tolerance_percent", "value": "0.5"},
  {"key": "house.price_max_age_seconds", "value": "5"},
  {"key": "house.correction_window", "value": "P7D"},
  {"key": "house.max_deviation_percent", "value": "unlimited"},
  {"key": "house.losing_share_period", "value": "P1M"},
  {"key": "house.allowed_countries", "value": ["XX"]},
  {"key": "house.min_age", "value": "18"},
  {"key": "house.outage_alert_minutes", "value": "5"}
]', 'Test values', gen_random_uuid());
select public.admin_publish_house_disclosure(repeat('نص المخاطر ', 5), repeat('Risk text ', 5), 'First risk text', gen_random_uuid());
select public.admin_set_house_master(true, 'Throwaway local fixture only', gen_random_uuid());
select public.admin_fund_house_reserve('150', 'Test reserve', gen_random_uuid());


select set_config('request.jwt.claims', '', true);
do $$
declare
  person uuid;
begin
  foreach person in array array['00000000-0000-4000-8000-0000000009a1','00000000-0000-4000-8000-0000000009a2']::uuid[] loop
    insert into auth.users (id) values (person);
    insert into public.kyc_status(user_id,status) values(person,'approved');
    insert into public.kyc_submissions (user_id, request_id, folder, document_type, full_name, birth_date, country,
      id_number_last4, id_number_hash, status, reviewed_at, reviewed_by)
    values (person, gen_random_uuid(), gen_random_uuid(), 'passport', 'Test Only', '1990-01-01', 'XX', '1111',
      sha256(person::text::bytea),'approved',now(),'00000000-0000-4000-8000-0000000000c0');
    insert into public.academy_quiz_attempts (user_id, quiz_id, questions, question_ids, pass_percent, answers,
      correct_count, passed, submitted_at)
    values (person,(select max(id) from public.academy_quizzes),'[]','{}',50,'[]',1,true,now());
    insert into public.house_acknowledgements(user_id,version) values(person,1);
    perform private.post_transaction('deposit','house-race:'||person,jsonb_build_array(
      jsonb_build_object('account',private.ledger_account('custody:self'),'amount','100'),
      jsonb_build_object('account',private.ledger_account('available',person),'amount','-100')));
  end loop;
end;
$$;
commit;
