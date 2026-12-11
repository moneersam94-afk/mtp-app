begin;

create extension if not exists pgtap with schema extensions;

select plan(59);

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
  select md5('monthly-board-' || name)::uuid
$$;

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.balance(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.refer(p_user uuid, p_referrer uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.settle_referral((select referral_code from public.profiles where id = p_referrer));
end;
$$;

-- Moments inside this month and the last one, so the tests do not depend on today's date.
create function pg_temp.this_month(p_minutes integer) returns timestamptz language sql as
  $$ select private.board_month()::timestamp at time zone 'UTC' + make_interval(mins => p_minutes) $$;
create function pg_temp.last_month(p_days integer) returns timestamptz language sql as
  $$ select private.board_month(true)::timestamp at time zone 'UTC' + make_interval(days => p_days) $$;

create function pg_temp.body(o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('kind', 'referral', 'month', private.board_month()::text,
    'repeats_monthly', true, 'places', jsonb_build_array('100', '50', '25')) || o
$$;

-- A board as one user sees it.
create function pg_temp.info(p_user uuid, p_kind text, p_previous boolean default false)
returns table (kind text, month date, starts_at timestamptz, ends_at timestamptz, is_open boolean,
  min_score integer, places text[], phase text, ranked integer, my_score integer, my_place integer,
  my_prize text, my_prize_status text)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_monthly_board_info(p_kind, p_previous);
end;
$$;
create function pg_temp.board(p_user uuid, p_kind text, p_previous boolean default false)
returns table (place integer, username text, avatar_path text, level text, team_rank text, score integer,
  qualified boolean, prize text, is_me boolean)
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select * from public.get_monthly_board(p_kind, p_previous);
end;
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

-- b1 invited r1, r2 and r3; b2 invited r4. a1, a2 and a3 study. q1 to q5 are members
-- whose qualifications of last month are written directly, for b2, b3 and b4.
insert into auth.users (id, email)
select pg_temp.u(n), n || '@example.test'
from unnest(array['b1', 'b2', 'b3', 'b4', 'r1', 'r2', 'r3', 'r4', 'a1', 'a2', 'a3',
                  'q1', 'q2', 'q3', 'q4', 'q5']) n;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
select pg_temp.refer(pg_temp.u('r1'), pg_temp.u('b1'));
select pg_temp.refer(pg_temp.u('r2'), pg_temp.u('b1'));
select pg_temp.refer(pg_temp.u('r3'), pg_temp.u('b1'));
select pg_temp.refer(pg_temp.u('r4'), pg_temp.u('b2'));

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

-- One real trade, closed at the second minute of this month. r1 and r3 joined with 100,
-- r2 with 20 (below the 50 that qualifies), r4 with 60.
select pg_temp.owner();
insert into p values ('trade', public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
  '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid()));
create function pg_temp.put(p_user uuid, p_amount text) returns void language sql as $$
  select private.post_transaction('deposit', 'fund:' || p_user, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', p_amount),
    jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', '-' || p_amount)));
  insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
    source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
  values (pg_temp.id('trade'), p_user, p_amount::numeric, private.post_transaction(
    'trade_join', 'test-join:' || pg_temp.id('trade') || ':' || p_user,
    jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', p_user), 'amount', p_amount),
      jsonb_build_object('account', private.ledger_account('in_trades', p_user), 'amount', '-' || p_amount))),
    'code', gen_random_uuid(), 'bronze', 15, true, private.quota_week());
$$;
select pg_temp.put(pg_temp.u('r1'), '100');
select pg_temp.put(pg_temp.u('r2'), '20');
select pg_temp.put(pg_temp.u('r3'), '100');
select pg_temp.put(pg_temp.u('r4'), '60');
alter table public.trades disable trigger user;
update public.trades set status = 'closed', executed_at = pg_temp.this_month(0), closed_at = pg_temp.this_month(2),
  result_percent = 0
where id = pg_temp.id('trade');
alter table public.trades enable trigger user;

-- r1, r2 and r4 have their identity approved at the first minute; r3 not yet.
insert into public.kyc_status (user_id, status, updated_at)
select pg_temp.u(n), 'approved', pg_temp.this_month(1) from unnest(array['r1', 'r2', 'r4']) n;

-- Who may call what ---------------------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'private.run_monthly_boards()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.record_referral_qualifications()', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.referral_qualifications', 'SELECT')
  and not has_table_privilege('authenticated', 'public.monthly_boards', 'SELECT')
  and not has_table_privilege('authenticated', 'public.monthly_board_results', 'SELECT'),
  'nobody reads the board tables directly or runs the minute job'
);
select pg_temp.as_user(pg_temp.u('b1'));
select throws_ok($$ select public.admin_save_monthly_board(null, pg_temp.body(), gen_random_uuid()) $$,
  '42501', null, 'only an admin sets board prizes');
select throws_ok($$ select public.get_monthly_board('team', false, 50) $$,
  '22023', null, 'there are two boards only');

-- Closed until the admin sets the least number ---------------------------------------------------

select is((select is_open from public.get_monthly_board_info('referral')), false,
  'the referral board is closed until its least number is set');
select is_empty($$ select * from public.get_monthly_board('referral') $$, 'a closed board has no rows');

select pg_temp.owner();
select public.set_settings('[{"key": "boards.referral_min", "value": "1"}, {"key": "boards.academy_min", "value": "2"}]',
  'Test values', gen_random_uuid());
select public.admin_set_marketing_budget('1000', gen_random_uuid());

-- Referral qualifications ----------------------------------------------------------------------

select is(private.record_referral_qualifications(), 2, 'r1 and r4 qualify; r2 traded too little, r3 has no identity yet');
select is((select qualified_at from public.referral_qualifications where referee_id = pg_temp.u('r1')),
  pg_temp.this_month(2), 'the moment is the later of the identity and the closed trade');
select is(private.record_referral_qualifications(), 0, 'a qualification is written once');
insert into public.kyc_status (user_id, status, updated_at) values (pg_temp.u('r3'), 'approved', pg_temp.this_month(3))
on conflict (user_id) do update set status = 'approved', updated_at = pg_temp.this_month(3);
select private.run_monthly_boards();
select is((select qualified_at from public.referral_qualifications where referee_id = pg_temp.u('r3')),
  pg_temp.this_month(3), 'r3 qualifies when the identity is approved, with the minute job');
select throws_ok($$ delete from public.referral_qualifications where referee_id = pg_temp.u('r1') $$,
  '23001', null, 'a qualification is never removed');
select throws_ok($$ update public.referral_qualifications set qualified_at = now() $$,
  '23001', null, 'a qualification is never changed');

-- The referral board this month -------------------------------------------------------------------

select is((select array_agg(format('%s/%s/%s/%s', place, score, qualified, is_me) order by place nulls last, score desc)
  from pg_temp.board(pg_temp.u('b1'), 'referral')),
  array['1/2/t/t', '2/1/t/f'],
  'b1 leads with two qualified members, b2 follows with one');
select is((select array[my_score, my_place, ranked] from public.get_monthly_board_info('referral')),
  array[2, 1, 2], 'b1 sees their number, place and how many are ranked');
select is((select phase from public.get_monthly_board_info('referral')), 'running', 'this month runs');
select is((select places from public.get_monthly_board_info('referral')), '{}'::text[],
  'no prizes are shown before the admin publishes them');
select is((select count(*)::integer from pg_temp.board(pg_temp.u('r1'), 'referral') where is_me),
  0, 'a member who invited nobody is not on the referral board');

-- The academy board ------------------------------------------------------------------------------------

-- Lessons and quiz attempts written directly: the board only reads their dates.
set local session_replication_role = replica;
insert into public.academy_progress (user_id, lesson_id, completed_at) values
  (pg_temp.u('a1'), 900001, pg_temp.this_month(5)),
  (pg_temp.u('a1'), 900002, pg_temp.this_month(6)),
  (pg_temp.u('a1'), 900003, pg_temp.last_month(3)),
  (pg_temp.u('a2'), 900001, pg_temp.this_month(4)),
  (pg_temp.u('a2'), 900002, pg_temp.this_month(9)),
  (pg_temp.u('a3'), 900001, pg_temp.this_month(4)),
  (pg_temp.u('a3'), 900004, null);
insert into public.academy_quiz_attempts (user_id, quiz_id, questions, question_ids, pass_percent, started_at,
  answers, correct_count, passed, submitted_at) values
  (pg_temp.u('a1'), 900010, '[]', '{}', 50, pg_temp.this_month(7), '[]', 1, true, pg_temp.this_month(7)),
  (pg_temp.u('a1'), 900010, '[]', '{}', 50, pg_temp.this_month(8), '[]', 1, true, pg_temp.this_month(8)),
  (pg_temp.u('a1'), 900011, '[]', '{}', 50, pg_temp.last_month(2), '[]', 1, true, pg_temp.last_month(2)),
  (pg_temp.u('a1'), 900011, '[]', '{}', 50, pg_temp.this_month(8), '[]', 1, true, pg_temp.this_month(8)),
  (pg_temp.u('a2'), 900010, '[]', '{}', 50, pg_temp.this_month(3), '[]', 0, false, pg_temp.this_month(3));
set local session_replication_role = origin;

select is((select array_agg(format('%s/%s/%s/%s', place, score, qualified, is_me) order by place nulls last, score desc)
  from pg_temp.board(pg_temp.u('a2'), 'academy')),
  array['1/3/t/f', '2/2/t/t', '/1/f/f'],
  'one point per lesson first finished and quiz first passed this month; a failed quiz and repeats add nothing');
select is((select score from pg_temp.board(pg_temp.u('a3'), 'academy') where is_me), 1,
  'a3 is below the least number, shown without a place');

-- Drafts -----------------------------------------------------------------------------------------------

select pg_temp.owner();
select throws_ok($$ select public.admin_save_monthly_board(null, pg_temp.body('{"kind": "team"}'), gen_random_uuid()) $$,
  '22023', null, 'a board is referral or academy');
select throws_ok($$ select public.admin_save_monthly_board(null,
  pg_temp.body(jsonb_build_object('month', private.board_month(true)::text)), gen_random_uuid()) $$,
  '22023', null, 'a month already over is refused');
select throws_ok($$ select public.admin_save_monthly_board(null, pg_temp.body('{"places": []}'), gen_random_uuid()) $$,
  '22023', null, 'a board has at least one prize');
insert into p values ('ref', public.admin_save_monthly_board(null, pg_temp.body('{"places": ["600"]}'),
  '00000000-0000-4000-8000-00000000b001'));
select is(public.admin_save_monthly_board(null, pg_temp.body(), '00000000-0000-4000-8000-00000000b001'),
  pg_temp.id('ref'), 'the same request saves once');
select throws_ok($$ select public.admin_save_monthly_board(null, pg_temp.body(), gen_random_uuid()) $$,
  'PT409', null, 'one set of prizes per board and month');
select public.admin_save_monthly_board(pg_temp.id('ref'), pg_temp.body(), gen_random_uuid());
select is((select places from public.admin_list_monthly_boards(pg_temp.id('ref'))),
  array['100.000000', '50.000000', '25.000000'], 'a draft can be changed');

-- Publishing -------------------------------------------------------------------------------------------

select pg_temp.owner(false);
select throws_ok($$ select public.admin_set_monthly_board_status(pg_temp.id('ref'), 'publish', null, gen_random_uuid()) $$,
  '42501', null, 'publishing needs a fresh two-factor code');
select pg_temp.owner();
insert into p values ('big', public.admin_save_monthly_board(null,
  pg_temp.body(jsonb_build_object('kind', 'academy', 'places', jsonb_build_array('1200'))), gen_random_uuid()));
select throws_ok($$ select public.admin_set_monthly_board_status(pg_temp.id('big'), 'publish', null, gen_random_uuid()) $$,
  '22023', null, 'prizes that do not fit the month''s budget are refused');
select public.admin_set_monthly_board_status(pg_temp.id('big'), 'cancel', null, gen_random_uuid());
select is((select status from public.admin_list_monthly_boards(pg_temp.id('big'))), 'cancelled', 'a draft is cancelled');

select public.admin_set_monthly_board_status(pg_temp.id('ref'), 'publish', null, gen_random_uuid());
select is(private.marketing_reserved(), 175.000000::numeric, 'publishing reserves the prizes from the budget');
select throws_ok($$ select public.admin_save_monthly_board(pg_temp.id('ref'), pg_temp.body(), gen_random_uuid()) $$,
  'PT409', null, 'published prizes do not change');
select is((select places from pg_temp.info(pg_temp.u('b1'), 'referral')),
  array['100.000000', '50.000000', '25.000000'], 'the board shows its published prizes');
select is((select prize from pg_temp.board(pg_temp.u('b1'), 'referral') where is_me), '100.000000',
  'b1 sees the prize of their place');

-- The month ends ----------------------------------------------------------------------------------------

-- Last month: b2 had q1 and q2 (reached on day 3), b3 had q3 and q4 (reached on day 5), b4
-- had q5. The published board is moved to last month, as if its month were over.
insert into public.referral_qualifications (referee_id, referrer_id, qualified_at, trade_id) values
  (pg_temp.u('q1'), pg_temp.u('b2'), pg_temp.last_month(1), pg_temp.id('trade')),
  (pg_temp.u('q2'), pg_temp.u('b2'), pg_temp.last_month(3), pg_temp.id('trade')),
  (pg_temp.u('q3'), pg_temp.u('b3'), pg_temp.last_month(2), pg_temp.id('trade')),
  (pg_temp.u('q4'), pg_temp.u('b3'), pg_temp.last_month(5), pg_temp.id('trade')),
  (pg_temp.u('q5'), pg_temp.u('b4'), pg_temp.last_month(4), pg_temp.id('trade'));
insert into public.kyc_status (user_id, status) values (pg_temp.u('b2'), 'approved'), (pg_temp.u('b3'), 'approved');
alter table public.monthly_boards disable trigger guard;
update public.monthly_boards set month = private.board_month(true) where id = pg_temp.id('ref');
alter table public.monthly_boards enable trigger guard;

select is(private.run_monthly_boards(), 1, 'the minute job ends the board whose month is over');
select pg_temp.owner();
select is((select array[status, min_score::text, results::text] from public.admin_list_monthly_boards(pg_temp.id('ref'))),
  array['ended', '1', '3'], 'its results and least number are fixed');
select ok(exists (select 1 from public.notification_outbox where event = 'admin.board_review'
  and user_id = '00000000-0000-4000-8000-0000000000f0'), 'the admin is told a review waits');
select is((select places from public.admin_list_monthly_boards() where repeated_from = pg_temp.id('ref') and status = 'draft'),
  array['100.000000', '50.000000', '25.000000'], 'a repeating board leaves next month''s draft, unpublished');
select is(private.run_monthly_boards(), 0, 'a board ends once');
select throws_ok($$ update public.monthly_board_results set score = 9 $$, '23001', null, 'results are fixed');
select is((select phase from pg_temp.info(pg_temp.u('b2'), 'referral', true)),
  'review', 'last month waits for the review');

-- Review --------------------------------------------------------------------------------------------------

select pg_temp.owner();
select is((select array_agg(format('%s/%s/%s/%s', place, prize, score, identity_approved) order by place)
  from public.admin_monthly_board_standings(pg_temp.id('ref'))),
  array['1/100.000000/2/t', '2/50.000000/2/t', '3/25.000000/1/f'],
  'the admin sees the places, with ties to whoever reached the number first');
select is((select place from public.admin_monthly_board_standings(pg_temp.id('ref')) where user_id = pg_temp.u('b2')), 1,
  'b2 reached two first');
select throws_ok($$ select public.admin_set_monthly_board_entry(pg_temp.id('ref'), pg_temp.u('b2'), true, '', gen_random_uuid()) $$,
  '22023', null, 'an exclusion needs a reason');
select public.admin_set_monthly_board_entry(pg_temp.id('ref'), pg_temp.u('b2'), true, 'Linked accounts',
  '00000000-0000-4000-8000-00000000b002');
select public.admin_set_monthly_board_entry(pg_temp.id('ref'), pg_temp.u('b2'), true, 'Linked accounts',
  '00000000-0000-4000-8000-00000000b002');
select is((select array_agg(user_id order by place) from public.admin_monthly_board_standings(pg_temp.id('ref'))
  where place is not null), array[pg_temp.u('b3'), pg_temp.u('b4')], 'the next ones move up');
select is((select count(*)::integer from public.audit_log where action = 'board.exclude'), 1,
  'the exclusion is audited once');

-- Paying ----------------------------------------------------------------------------------------------------

select pg_temp.owner(false);
select throws_ok($$ select public.admin_pay_monthly_board(pg_temp.id('ref'), gen_random_uuid()) $$,
  '42501', null, 'paying needs a fresh two-factor code');
select pg_temp.owner();
select is(public.admin_pay_monthly_board(pg_temp.id('ref'), '00000000-0000-4000-8000-00000000b003'), 2,
  'two places are paid; the third has nobody');
select is(public.admin_pay_monthly_board(pg_temp.id('ref'), '00000000-0000-4000-8000-00000000b003'), 2,
  'the same request pays once');
select throws_ok($$ select public.admin_pay_monthly_board(pg_temp.id('ref'), gen_random_uuid()) $$,
  'PT409', null, 'a board is paid once');
select is(pg_temp.balance('available', pg_temp.u('b3')), 100.000000::numeric, 'b3 gets 100 in available');
select is(pg_temp.balance('pending_rewards', pg_temp.u('b4')), 50.000000::numeric,
  'b4 has no approved identity: 50 waits in pending rewards');
select is(pg_temp.balance('marketing_budget'), 850.000000::numeric,
  'the budget paid 150; the third place paid nothing');
select ok(exists (select 1 from public.notification_outbox where user_id = pg_temp.u('b3') and event = 'board.won')
  and exists (select 1 from public.notification_outbox where user_id = pg_temp.u('b4') and event = 'board.prize_pending'),
  'the winners are told');
select throws_ok($$ select public.admin_set_monthly_board_entry(pg_temp.id('ref'), pg_temp.u('b2'), false, null, gen_random_uuid()) $$,
  'PT409', null, 'a paid board is not reviewed again');

select is((select array_agg(format('%s/%s/%s', place, prize, is_me) order by place)
  from pg_temp.board(pg_temp.u('b4'), 'referral', true)),
  array['1/100.000000/f', '2/50.000000/t'],
  'last month''s board hides the excluded person and shows the paid places');
select is((select array[phase, my_prize, my_prize_status] from pg_temp.info(pg_temp.u('b4'), 'referral', true)),
  array['final', '50.000000', 'pending'], 'b4 sees their prize waiting');

insert into public.kyc_status (user_id, status) values (pg_temp.u('b4'), 'approved');
select is(pg_temp.balance('available', pg_temp.u('b4')), 50.000000::numeric,
  'an approved identity releases the prize to available');
select ok(exists (select 1 from public.notification_outbox where user_id = pg_temp.u('b4') and event = 'board.prize_released'),
  'and b4 is told');

-- Cancelling a running board --------------------------------------------------------------------------------

select pg_temp.owner();
insert into p values ('acad', public.admin_save_monthly_board(null,
  pg_temp.body('{"kind": "academy", "places": ["10"]}'), gen_random_uuid()));
select public.admin_set_monthly_board_status(pg_temp.id('acad'), 'publish', null, gen_random_uuid());
select throws_ok($$ select public.admin_set_monthly_board_status(pg_temp.id('acad'), 'cancel', '', gen_random_uuid()) $$,
  '22023', null, 'cancelling published prizes needs a reason');
select public.admin_set_monthly_board_status(pg_temp.id('acad'), 'cancel', 'Wrong month', gen_random_uuid());
select is((select places from pg_temp.info(pg_temp.u('a1'), 'academy')),
  '{}'::text[], 'cancelled prizes disappear from the board, which stays');

select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every prize');

select * from finish();
rollback;
