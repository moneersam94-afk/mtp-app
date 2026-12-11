begin;

create extension if not exists pgtap with schema extensions;

select plan(85);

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
  select ('00000000-0000-4000-8000-000000000c' || name)::uuid
$$;

create function pg_temp.owner(fresh boolean default true) returns void language sql as $$
  select pg_temp.sign_in('00000000-0000-4000-8000-0000000000f0', 'aal2', case when fresh then 10 else 3600 end)
$$;

create function pg_temp.as_user(p_user uuid) returns void language sql as
  $$ select pg_temp.sign_in(p_user, 'aal1', null) $$;

create function pg_temp.balance(p_code text, p_user uuid default null) returns numeric language sql as $$
  select balance from public.ledger_accounts where id = private.ledger_account(p_code, p_user)
$$;

create function pg_temp.entry(p_comp bigint, p_user uuid) returns public.competition_entries language sql as
  $$ select * from public.competition_entries where competition_id = p_comp and user_id = p_user $$;

create function pg_temp.body(o jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'title_ar', 'مسابقة الشهر', 'title_en', 'Monthly contest',
    'starts_at', (now() - interval '1 hour')::text, 'ends_at', (now() + interval '1 day')::text,
    'join_until', (now() + interval '1 hour')::text, 'start_balance', '1000', 'min_trades', 2,
    'repeats_monthly', true, 'places', jsonb_build_array('100', '50', '25')
  ) || o
$$;

-- Opens and closes in a competition (or the personal account) as the Edge Function would.
create function pg_temp.open(p_user uuid, p_comp bigint, p_side text, p_margin text, p_leverage integer, p_price text)
returns bigint language sql as $$
  select public.demo_open_position(p_user, 'BTC/USDT', p_side, p_margin, p_leverage, null, null, p_price,
    gen_random_uuid(), p_comp)
$$;
create function pg_temp.close(p_user uuid, p_position bigint, p_price text) returns bigint language sql as $$
  select public.demo_close_position(p_user, p_position, 'BTC/USDT', '100', p_price, gen_random_uuid())
$$;
-- Two trades: one at the given leverage closed at p_exit, one tiny one closed flat.
create function pg_temp.trade_twice(p_user uuid, p_comp bigint, p_leverage integer, p_exit text) returns void
language plpgsql as $$
begin
  perform pg_temp.close(p_user, pg_temp.open(p_user, p_comp, 'buy', '100', p_leverage, '100'), p_exit);
  perform pg_temp.close(p_user, pg_temp.open(p_user, p_comp, 'buy', '10', 1, '100'), '100');
end;
$$;

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

-- c1, c2, c3 have their identity approved; c4 does not yet; c5 never joins.
insert into auth.users (id, email) values
  (pg_temp.u('c1'), 'c1@example.test'), (pg_temp.u('c2'), 'c2@example.test'),
  (pg_temp.u('c3'), 'c3@example.test'), (pg_temp.u('c4'), 'c4@example.test'),
  (pg_temp.u('c5'), 'c5@example.test'),
  ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test');
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.kyc_status (user_id, status)
select pg_temp.u(n), 'approved' from unnest(array['c1', 'c2', 'c3']) n;

select pg_temp.owner();
select public.set_settings(
  '[{"key": "demo.stop_out_percent", "value": "50"}, {"key": "demo.max_open_positions", "value": "3"},
    {"key": "demo.pending_order_days", "value": "2"}]',
  'Test values', gen_random_uuid());
select public.admin_set_demo_instrument('BTC/USDT', true, '10', '0.1', '10', '5000', gen_random_uuid());
select public.admin_set_marketing_budget('1000', gen_random_uuid());

-- Who may call what ------------------------------------------------------------------------

select ok(
  not has_function_privilege('authenticated', 'public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid, bigint)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid, bigint)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.run_competitions()', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.competition_entries', 'SELECT')
  and not has_table_privilege('authenticated', 'public.leaderboard_prizes', 'SELECT'),
  'only the Edge Function trades with a price; nobody reads the tables directly'
);
select pg_temp.as_user(pg_temp.u('c1'));
select throws_ok($$ select public.admin_save_competition(null, pg_temp.body(), gen_random_uuid()) $$,
  '42501', null, 'only an admin creates a competition');

-- Drafts ---------------------------------------------------------------------------------------

select pg_temp.owner();
select throws_ok($$ select public.admin_save_competition(null, pg_temp.body('{"places": []}'), gen_random_uuid()) $$,
  '22023', null, 'a competition has at least one prize');
select throws_ok($$ select public.admin_save_competition(null,
  pg_temp.body(jsonb_build_object('join_until', (now() - interval '2 hours')::text)), gen_random_uuid()) $$,
  '22023', null, 'joining cannot close before the start');
select throws_ok($$ select public.admin_save_competition(null, pg_temp.body('{"start_balance": "0"}'), gen_random_uuid()) $$,
  '22023', null, 'the starting balance is positive');

insert into p values ('m', public.admin_save_competition(null,
  pg_temp.body('{"places": ["600", "500"]}'), '00000000-0000-4000-8000-00000000c001'));
select is(public.admin_save_competition(null, pg_temp.body(), '00000000-0000-4000-8000-00000000c001'),
  pg_temp.id('m'), 'the same request saves once');
select public.admin_save_competition(pg_temp.id('m'), pg_temp.body(), gen_random_uuid());
select is((select places from public.admin_list_competitions(pg_temp.id('m'))),
  array['100.000000', '50.000000', '25.000000'], 'a draft can be changed, prizes included');

-- Publishing -------------------------------------------------------------------------------------

select pg_temp.owner(false);
select throws_ok($$ select public.admin_set_competition_status(pg_temp.id('m'), 'publish', null, gen_random_uuid()) $$,
  '42501', null, 'publishing needs a fresh two-factor code');
select pg_temp.owner();
insert into p values ('big', public.admin_save_competition(null,
  pg_temp.body(jsonb_build_object('starts_at', (now() + interval '3 days')::text,
    'ends_at', (now() + interval '4 days')::text, 'join_until', (now() + interval '3 days')::text,
    'places', jsonb_build_array('1200'))), gen_random_uuid()));
select throws_ok($$ select public.admin_set_competition_status(pg_temp.id('big'), 'publish', null, gen_random_uuid()) $$,
  '22023', null, 'a competition whose prizes do not fit the month''s budget is refused');

select public.admin_set_competition_status(pg_temp.id('m'), 'publish', null, gen_random_uuid());
select is((select status from public.admin_list_competitions(pg_temp.id('m'))), 'published', 'it is published');
select is(private.marketing_reserved(), 175.000000::numeric, 'its prizes are reserved from the budget');
select throws_ok($$ select public.admin_set_marketing_budget('100', gen_random_uuid()) $$,
  '22023', null, 'the budget cannot go below what competitions reserved');
select throws_ok($$ update public.competitions set start_balance = 5 where id = pg_temp.id('m') $$,
  '23001', null, 'a published competition never changes');
select throws_ok($$ update public.competition_places set amount = 1 where competition_id = pg_temp.id('m') $$,
  '23001', null, 'nor do its prizes');

insert into p values ('overlap', public.admin_save_competition(null,
  pg_temp.body('{"places": ["1"]}'), gen_random_uuid()));
select throws_ok($$ select public.admin_set_competition_status(pg_temp.id('overlap'), 'publish', null, gen_random_uuid()) $$,
  'PT409', null, 'two competitions never run at the same time');
select public.admin_set_competition_status(pg_temp.id('overlap'), 'cancel', null, gen_random_uuid());

-- Joining ------------------------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('c1'));
insert into p values ('e1', public.join_competition(pg_temp.id('m')));
select is(public.join_competition(pg_temp.id('m')), pg_temp.id('e1'), 'joining twice keeps one entry');
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c1'))).available, 1000.000000::numeric,
  'the competition account starts with the competition''s balance');
select is((select available from public.demo_accounts where user_id = pg_temp.u('c1')), 10000.000000::numeric,
  'the personal demo account is apart');
select throws_ok($$ select public.join_competition(pg_temp.id('big')) $$, 'PT409', null,
  'a draft cannot be joined');
select pg_temp.as_user(pg_temp.u('c2'));
select public.join_competition(pg_temp.id('m'));
select pg_temp.as_user(pg_temp.u('c3'));
select public.join_competition(pg_temp.id('m'));
select pg_temp.as_user(pg_temp.u('c4'));
select public.join_competition(pg_temp.id('m'));

-- Trading on the competition's book -----------------------------------------------------------

select throws_ok($$ select pg_temp.open(pg_temp.u('c5'), pg_temp.id('m'), 'buy', '100', 10, '100') $$,
  'PT409', null, 'only those who joined trade in the competition');

insert into p values ('c1_win', pg_temp.open(pg_temp.u('c1'), pg_temp.id('m'), 'buy', '100', 10, '100'));
select is((select competition_entry_id from public.demo_positions where id = pg_temp.id('c1_win')), pg_temp.id('e1'),
  'the position belongs to the competition entry');
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c1'))).available, 900.000000::numeric,
  'its margin leaves the competition account');
select is((select available from public.demo_accounts where user_id = pg_temp.u('c1')), 10000.000000::numeric,
  'and not the personal one');
select throws_ok($$ select pg_temp.open(pg_temp.u('c1'), pg_temp.id('m'), 'buy', '1000', 1, '100') $$,
  'PT409', null, 'the competition account''s own free balance is the limit');

select pg_temp.as_user(pg_temp.u('c1'));
select is((select count(*)::integer from public.get_my_demo_positions()), 0, 'the personal screen does not show it');
select is((select count(*)::integer from public.get_my_demo_positions(pg_temp.id('m'))), 1,
  'the competition screen does');
select is((select count(*)::integer from public.get_my_demo_positions(pg_temp.id('big'))), 0,
  'a competition not joined shows nothing');

-- The personal book keeps its own slots: three personal positions, and the competition still trades.
insert into p values ('c1_personal', pg_temp.open(pg_temp.u('c1'), null, 'buy', '100', 10, '100'));
select pg_temp.open(pg_temp.u('c1'), null, 'buy', '10', 1, '100');
select pg_temp.open(pg_temp.u('c1'), null, 'buy', '10', 1, '100');
select throws_ok($$ select pg_temp.open(pg_temp.u('c1'), null, 'buy', '10', 1, '100') $$,
  'PT409', null, 'the personal book is full');
select pg_temp.close(pg_temp.u('c1'), pg_temp.id('c1_win'), '120');
select pg_temp.close(pg_temp.u('c1'), pg_temp.open(pg_temp.u('c1'), pg_temp.id('m'), 'buy', '10', 1, '100'), '100');
insert into p values ('c1_open', pg_temp.open(pg_temp.u('c1'), pg_temp.id('m'), 'buy', '50', 1, '100'));
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c1'))).in_trades, 50.000000::numeric,
  'while the competition book trades on');

select pg_temp.trade_twice(pg_temp.u('c3'), pg_temp.id('m'), 10, '110');
select pg_temp.trade_twice(pg_temp.u('c4'), pg_temp.id('m'), 2, '105');
select pg_temp.close(pg_temp.u('c2'), pg_temp.open(pg_temp.u('c2'), pg_temp.id('m'), 'buy', '100', 10, '100'), '130');
insert into p values ('c3_order', public.demo_place_order(pg_temp.u('c3'), 'BTC/USDT', 'buy', 'limit', '90', '20', 1,
  null, null, '100', gen_random_uuid(), pg_temp.id('m')));
select is((select competition_entry_id from public.demo_orders where id = pg_temp.id('c3_order')),
  (pg_temp.entry(pg_temp.id('m'), pg_temp.u('c3'))).id, 'a pending order belongs to the entry too');
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c3'))).in_trades, 20.000000::numeric,
  'and holds its margin there');

-- The board while it runs ---------------------------------------------------------------------------

select pg_temp.as_user(pg_temp.u('c3'));
select is((select count(*)::integer from public.get_competition_board(pg_temp.id('m'))), 4,
  'everyone who joined is on the board');
select is((select array_agg(coalesce(place::text, '') || ':' || trades::text || ':' || qualified::text)
           from public.get_competition_board(pg_temp.id('m'))),
  array['1:3:true', '2:2:true', '3:2:true', ':1:false'],
  'places go to enough trades, best return first; one trade is not ranked yet');
select is((select is_me from public.get_competition_board(pg_temp.id('m')) where place = 2), true,
  'the caller''s row is marked');
select is((select my_place from public.get_competitions() where id = pg_temp.id('m')), 2,
  'the caller sees their place');
select is((select row(phase, can_join)::text from public.get_competitions() where id = pg_temp.id('m')), '(running,t)',
  'the competition runs and can still be joined');
select is((select row(place, min_trades)::text from public.get_my_competition_account(pg_temp.id('m'))), '(2,2)',
  'and their competition account');
select is((select prize from public.get_competition_board(pg_temp.id('m')) where place = 1), '100.000000',
  'each place shows its prize');

-- The end ------------------------------------------------------------------------------------------

alter table public.competitions disable trigger guard;
update public.competitions set ends_at = now() - interval '1 second', join_until = now() - interval '2 seconds'
where id = pg_temp.id('m');
alter table public.competitions enable trigger guard;

select throws_ok($$ select pg_temp.open(pg_temp.u('c1'), pg_temp.id('m'), 'buy', '10', 1, '100') $$,
  'PT409', null, 'nothing opens after the window');
select throws_ok($$ select pg_temp.close(pg_temp.u('c1'), pg_temp.id('c1_open'), '200') $$,
  'PT409', null, 'nor closes by hand: the end closes it');
select pg_temp.as_user(pg_temp.u('c5'));
select throws_ok($$ select public.join_competition(pg_temp.id('m')) $$, 'PT409', null, 'joining has closed');

-- A price that would stop out every buy at leverage 10 and fill the order.
select public.demo_apply_market('BTC/USDT', '50', '[]');
select is((select status from public.demo_positions where id = pg_temp.id('c1_personal')), 'closed',
  'the personal book still meets the market');
select is((select status from public.demo_positions where id = pg_temp.id('c1_open')), 'open',
  'a competition that is over does not');
select is((select status from public.demo_orders where id = pg_temp.id('c3_order')), 'pending',
  'nor its pending orders');

select pg_temp.owner();
select is(private.run_competitions(), 1, 'the job ends the competition');
select is((select status from public.admin_list_competitions(pg_temp.id('m'))), 'ended', 'it waits for its review');
select is((select close_reason from public.demo_positions where id = pg_temp.id('c1_open')), 'competition_end',
  'open positions are closed by the end');
select is((select status from public.demo_orders where id = pg_temp.id('c3_order')), 'cancelled',
  'pending orders are cancelled');
select is((select count(*)::integer from public.competition_entries
           where competition_id = pg_temp.id('m') and in_trades = 0 and final_balance = available), 4,
  'every result is fixed with nothing left in trades');
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c1'))).trades, 3, 'a trade is a position opened');
select is(private.run_competitions(), 0, 'it ends once');
select is((select count(*)::integer from public.notification_outbox
           where event = 'competition.ended' and payload ->> 'competition_id' = pg_temp.id('m')::text), 4,
  'each participant hears it ended');
select is((select count(*)::integer from public.notification_outbox where event = 'admin.competition_review'), 1,
  'the admin hears a review waits');
select is((select count(*)::integer from public.competitions where repeated_from = pg_temp.id('m') and status = 'draft'), 1,
  'a repeating competition gets next month''s draft');
select is((select places from public.admin_list_competitions((select id from public.competitions where repeated_from = pg_temp.id('m')))),
  array['100.000000', '50.000000', '25.000000'], 'with the same prizes');
select pg_temp.as_user(pg_temp.u('c1'));
select is((select row(status, my_place, phase, can_join)::text from public.get_competitions() where id = pg_temp.id('m')),
  '(ended,,review,f)', 'during the review the place is not shown yet');

-- Review ---------------------------------------------------------------------------------------------

select pg_temp.owner();
select is((select array_agg(place order by place) from public.admin_competition_standings(pg_temp.id('m'))
           where place is not null), array[1, 2, 3], 'the admin sees the places');
select is((select shared_device from public.admin_competition_standings(pg_temp.id('m')) where place = 1), false,
  'and who shares a device');
select throws_ok($$ select public.admin_set_competition_entry(pg_temp.id('e1'), true, '', gen_random_uuid()) $$,
  '22023', null, 'excluding needs a reason');
select public.admin_set_competition_entry(pg_temp.id('e1'), true, 'Linked accounts', gen_random_uuid());
select is((select place from public.admin_competition_standings(pg_temp.id('m'))
           where entry_id = (pg_temp.entry(pg_temp.id('m'), pg_temp.u('c3'))).id), 1, 'the next moves up');
select is((select count(*)::integer from public.audit_log where action = 'competition.exclude'), 1, 'it is audited');

select pg_temp.owner(false);
select throws_ok($$ select public.admin_pay_competition(pg_temp.id('m'), gen_random_uuid()) $$,
  '42501', null, 'paying needs a fresh two-factor code');
select pg_temp.owner();
select is(public.admin_pay_competition(pg_temp.id('m'), '00000000-0000-4000-8000-00000000c0a1'), 2,
  'two places had someone to pay');
select is(public.admin_pay_competition(pg_temp.id('m'), '00000000-0000-4000-8000-00000000c0a1'), 2,
  'the same request pays once');
select throws_ok($$ select public.admin_pay_competition(pg_temp.id('m'), gen_random_uuid()) $$,
  'PT409', null, 'a paid competition is not paid again');
select throws_ok($$ select public.admin_set_competition_entry(pg_temp.id('e1'), false, null, gen_random_uuid()) $$,
  'PT409', null, 'entries stay as reviewed after the payment');
select is(pg_temp.balance('available', pg_temp.u('c3')), 100.000000::numeric, 'the first place is paid to available');
select is(pg_temp.balance('pending_rewards', pg_temp.u('c4')), 50.000000::numeric,
  'a winner without approved identity waits in pending rewards');
select is(pg_temp.balance('available', pg_temp.u('c1')), 0::numeric, 'the excluded entry gets nothing');
select is(pg_temp.balance('marketing_budget'), 850.000000::numeric, 'the budget paid 150; the third place paid nothing');
select is(private.marketing_reserved(), 0::numeric, 'nothing stays reserved');
select is((select count(*)::integer from public.notification_outbox
           where event in ('competition.won', 'competition.prize_pending')), 2, 'both winners are told');

select pg_temp.as_user(pg_temp.u('c3'));
select is((select row(my_place, my_prize, my_prize_status)::text from public.get_competitions() where id = pg_temp.id('m')),
  '(1,100.000000,paid)', 'the winner sees the place and the prize');
select is((select phase from public.get_competitions() where id = pg_temp.id('m')), 'final', 'the results are final');
select is((select count(*)::integer from public.get_competition_board(pg_temp.id('m'))), 3,
  'the excluded entry is not on the board');

update public.kyc_status set status = 'approved' where user_id = pg_temp.u('c4');
insert into public.kyc_status (user_id, status) select pg_temp.u('c4'), 'approved'
where not exists (select 1 from public.kyc_status where user_id = pg_temp.u('c4'));
select is(pg_temp.balance('available', pg_temp.u('c4')), 50.000000::numeric,
  'the pending prize is released when the identity is approved');

-- Cancelling a running competition closes every book ----------------------------------------------

select pg_temp.owner();
insert into p values ('next', (select id from public.competitions where repeated_from = pg_temp.id('m')));
alter table public.competitions disable trigger guard;
update public.competitions set starts_at = now() - interval '1 hour', ends_at = now() + interval '2 hours',
  join_until = now() + interval '1 hour'
where id = pg_temp.id('next');
alter table public.competitions enable trigger guard;
select public.admin_set_competition_status(pg_temp.id('next'), 'publish', null, gen_random_uuid());
select pg_temp.as_user(pg_temp.u('c2'));
select public.join_competition(pg_temp.id('next'));
insert into p values ('c2_next', pg_temp.open(pg_temp.u('c2'), pg_temp.id('next'), 'buy', '100', 2, '100'));
select pg_temp.owner();
select throws_ok($$ select public.admin_set_competition_status(pg_temp.id('next'), 'cancel', '', gen_random_uuid()) $$,
  '22023', null, 'cancelling a running competition needs a reason');
select public.admin_set_competition_status(pg_temp.id('next'), 'cancel', 'Market outage', gen_random_uuid());
select is((select close_reason from public.demo_positions where id = pg_temp.id('c2_next')), 'competition_end',
  'its open positions are closed');
select is(private.marketing_reserved(), 0::numeric, 'and its prizes are no longer reserved');

-- The personal account never mixes with competitions ----------------------------------------------

select pg_temp.as_user(pg_temp.u('c1'));
select is((select count(*)::integer from public.get_my_demo_history(100) where kind = 'competition_start'), 0,
  'the personal history shows no competition movement');
select is((select closed_count from public.get_my_demo_stats()), 3,
  'the personal figures count the three personal trades only');
update public.demo_accounts set created_at = now() - interval '30 days' where user_id = pg_temp.u('c1');
select public.reset_my_demo(gen_random_uuid());
select is((select available from public.demo_accounts where user_id = pg_temp.u('c1')), 10000.000000::numeric,
  'a reset touches the personal account');
select is((pg_temp.entry(pg_temp.id('m'), pg_temp.u('c1'))).final_balance,
  (select final_balance from public.competition_entries where id = pg_temp.id('e1')), 'and not a competition''s result');

select is_empty($$ select private.demo_problems() $$, 'every book matches its history');
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after every prize');

select * from finish();
rollback;
