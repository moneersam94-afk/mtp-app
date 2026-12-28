begin;

create extension if not exists pgtap with schema extensions;

select plan(39);

-- Owner's decisions of 2026-12-24 on money reaching a closed account: it wins no prize, the
-- prize stays in the marketing budget and the others keep their places; a correction in the
-- person's favour and the admin's own adjustment are credited, and theirs after a reopening.

create function pg_temp.owner() returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', '00000000-0000-4000-8000-0000000000f0', 'role', 'authenticated', 'aal', 'aal2',
    'amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10),
      jsonb_build_object('method', 'otp', 'timestamp', 1)))::text, true);
$$;

create function pg_temp.u(name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000000e' || name)::uuid
$$;

create function pg_temp.bal(p_code text, p_user uuid default null) returns numeric language sql as $$
  select -coalesce(sum(e.amount), 0) from public.ledger_entries e
  where e.account_id = private.ledger_account(p_code, p_user)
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

create temporary table p (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$ select id from p where name = p_name $$;

-- A competition waiting for its review: a1 first, a2 second, a3 third.
create function pg_temp.contest(p_name text) returns void language plpgsql as $$
declare
  new_id bigint;
begin
  insert into public.competitions (title_ar, title_en, starts_at, ends_at, join_until, start_balance, min_trades, created_by)
  values ('مسابقة', 'Contest', now() - interval '2 days', now() - interval '1 day', now() - interval '1 day',
    1000, 0, '00000000-0000-4000-8000-0000000000f0') returning id into new_id;
  insert into public.competition_places (competition_id, place, amount)
  values (new_id, 1, 100), (new_id, 2, 50), (new_id, 3, 25);
  insert into public.competition_entries (competition_id, user_id, available, in_trades, final_balance, trades)
  values (new_id, pg_temp.u('a1'), 1300, 0, 1300, 5), (new_id, pg_temp.u('a2'), 1200, 0, 1200, 5),
    (new_id, pg_temp.u('a3'), 1100, 0, 1100, 5);
  update public.competitions set status = 'ended', published_at = starts_at, ended_at = ends_at where id = new_id;
  insert into p values (p_name, new_id);
end;
$$;

-- An academy board of a past month waiting for its review, with the same places.
create function pg_temp.month_board(p_name text, p_months_ago integer) returns void language plpgsql as $$
declare
  new_id bigint;
begin
  insert into public.monthly_boards (kind, month, created_by)
  values ('academy', (private.board_month() - make_interval(months => p_months_ago))::date,
    '00000000-0000-4000-8000-0000000000f0') returning id into new_id;
  insert into public.monthly_board_places (board_id, place, amount)
  values (new_id, 1, 100), (new_id, 2, 50), (new_id, 3, 25);
  insert into public.monthly_board_results (board_id, user_id, score, reached_at)
  values (new_id, pg_temp.u('a1'), 9, now() - interval '40 days'), (new_id, pg_temp.u('a2'), 8, now() - interval '40 days'),
    (new_id, pg_temp.u('a3'), 7, now() - interval '40 days');
  update public.monthly_boards set status = 'ended', published_at = now(), ended_at = now(), min_score = 1 where id = new_id;
  insert into p values (p_name, new_id);
end;
$$;

-- Who holds which prize of a competition or a board.
create function pg_temp.prizes(p_board text, p_name text) returns text language sql as $$
  select string_agg(right(user_id::text, 2) || '=' || place || ':' || amount::numeric(20, 0) || ':' || status, ' ' order by place)
  from public.leaderboard_prizes where board = p_board and board_id = pg_temp.id(p_name)
$$;

-- The places and prizes as a2, a subscriber, sees them.
create function pg_temp.public_contest() returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.u('a2'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
  return (select string_agg(place || ':' || coalesce(prize, 'none'), ' ' order by place)
    from public.get_competition_board(pg_temp.id('contest')));
end;
$$;
create function pg_temp.public_month() returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', pg_temp.u('a2'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
  return (select string_agg(place || ':' || coalesce(prize, 'none'), ' ' order by place)
    from public.get_monthly_board('academy', true));
end;
$$;

-- a1 closes its account; a2 and a3 stay. b1 was invited by a1. All have an approved identity.
insert into auth.users (id, email, email_confirmed_at)
select pg_temp.u(n), n || '@example.test', now() from unnest(array['a1', 'a2', 'a3', 'b1']) n;
insert into auth.users (id, email, email_confirmed_at)
values ('00000000-0000-4000-8000-0000000000f0', 'owner@example.test', now());
select private.bootstrap_owner('00000000-0000-4000-8000-0000000000f0', 'Test owner');
insert into public.kyc_status (user_id, status)
select pg_temp.u(n), 'approved' from unnest(array['a1', 'a2', 'a3', 'b1']) n;
insert into public.demo_accounts (user_id, available, in_trades, period_started_at)
select pg_temp.u(n), 10000, 0, now() from unnest(array['a1', 'a2', 'a3']) n;

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id) values
  ('risk.max_trade_size', '"100000"', now(), 'Test values', gen_random_uuid()),
  ('referral.enabled', 'true', now(), 'Test values', gen_random_uuid());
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
select pg_temp.owner();
select public.admin_set_marketing_budget('1000', gen_random_uuid());

select set_config('request.jwt.claims',
  jsonb_build_object('sub', pg_temp.u('b1'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
select public.settle_referral((select referral_code from public.profiles where id = pg_temp.u('a1')));

-- a1 and b1 each put 1000 in a trade at a 10% fee, and it makes 10%. a1 then takes its money
-- out, so its account can be closed.
select pg_temp.owner();
insert into p values ('trade', public.create_trade('XAU/USD', null, now() - interval '1 minute', now() + interval '1 day',
  '10000', '1', '5000', '1950.5', '5', false, false, null, null, gen_random_uuid()));
select private.post_transaction('deposit', 'fund:' || u, jsonb_build_array(
  jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '1000'),
  jsonb_build_object('account', private.ledger_account('available', u), 'amount', '-1000')))
from unnest(array[pg_temp.u('a1'), pg_temp.u('b1')]) as u;
insert into public.trade_participations (trade_id, user_id, amount, join_transaction_id,
  source, join_request_id, level, fee_percent, counts_in_quota, quota_week)
select pg_temp.id('trade'), u, 1000, private.post_transaction('trade_join', 'test-join:' || u, jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('available', u), 'amount', '1000'),
    jsonb_build_object('account', private.ledger_account('in_trades', u), 'amount', '-1000'))),
  'code', gen_random_uuid(), 'bronze', 10, true, private.quota_week()
from unnest(array[pg_temp.u('a1'), pg_temp.u('b1')]) as u;
select public.mark_trade_executed(pg_temp.id('trade'), gen_random_uuid());
select public.close_trade(pg_temp.id('trade'), '10', null, null, null, null, gen_random_uuid());
select is(pg_temp.bal('available', pg_temp.u('a1')),
  1090 + 10 * private.setting_numeric('ranks.member.gen1_share') / 100, 'a1 has its result and its share of b1''s fee');
select is(pg_temp.act(format('select public.admin_adjust_balance(%L, ''debit'', %L, ''owner_capital'', ''Paid out'', gen_random_uuid())',
  pg_temp.u('a1'), pg_temp.bal('available', pg_temp.u('a1')))), 'no error', 'and takes everything out');

-- What waits for a1 when it closes: a finished challenge, a competition and a board to review.
select pg_temp.owner();
insert into p values ('challenge', public.admin_save_challenge(null, jsonb_build_object(
  'title_ar', 'تحدي', 'title_en', 'Challenge', 'icon', 'trophy',
  'starts_at', (now() - interval '1 day')::text, 'ends_at', (now() + interval '6 days')::text,
  'reward', '10', 'segment', 'everyone', 'max_winners', '3', 'budget', '', 'repeat', 'none',
  'tasks', jsonb_build_array(jsonb_build_object('template', 'auto_participation_on', 'target', 1))), gen_random_uuid()));
select public.admin_set_challenge_status(pg_temp.id('challenge'), 'publish', null, gen_random_uuid());
select pg_temp.contest('contest');
select pg_temp.month_board('board', 1);

select is(pg_temp.public_contest() || ' | ' || pg_temp.public_month(),
  '1:100.000000 2:50.000000 3:25.000000 | 1:100.000000 2:50.000000 3:25.000000',
  'subscribers see each place''s prize while a1 is open');
select is(pg_temp.close(pg_temp.u('a1')), 'no error', 'a1''s account is closed');
select is(pg_temp.public_contest(), '1:none 2:50.000000 3:25.000000',
  'once it is closed, the competition keeps its place and shows no prize there');
select is(pg_temp.public_month(), '1:none 2:50.000000 3:25.000000', 'and so does the monthly board');
-- Closing turns auto-participation off; on again here, so a1 has finished the challenge too.
insert into public.auto_participation (user_id, enabled, percent, enabled_at)
select pg_temp.u(n), true, 10, now() from unnest(array['a1', 'a2']) n
on conflict (user_id) do update set enabled = true, enabled_at = now();

-- Prizes while the account is closed ----------------------------------------------------------

select is(private.run_challenge_payouts(), 1, 'of the two who finished the challenge, one is paid');
select is((select array_agg(user_id) from public.challenge_prizes where challenge_id = pg_temp.id('challenge')),
  array[pg_temp.u('a2')], 'the open account');
select is(pg_temp.bal('marketing_budget'), 990::numeric, 'a1''s 10 stays in the budget');
select is(private.run_challenge_payouts(), 0, 'and the next minute passes it over again');

select pg_temp.owner();
select is((select string_agg(place || ':' || coalesce(prize, 'none'), ' ' order by place)
  from public.admin_competition_standings(pg_temp.id('contest'))), '1:none 2:50.000000 3:25.000000',
  'before paying, the admin sees no prize beside the closed account, which keeps its place');
select is(public.admin_pay_competition(pg_temp.id('contest'), '00000000-0000-4000-8000-00000000e0a1'), 2, 'two prizes are paid');
select is(pg_temp.prizes('competition', 'contest'), 'a2=2:50:paid a3=3:25:paid', 'nobody moves up into the first place');
select is(public.admin_pay_competition(pg_temp.id('contest'), '00000000-0000-4000-8000-00000000e0a1'), 2, 'the same request pays once');
select is(pg_temp.bal('marketing_budget'), 915::numeric, 'the first prize of 100 stays in the budget');

select is((select string_agg(place || ':' || coalesce(prize, 'none'), ' ' order by place)
  from public.admin_monthly_board_standings(pg_temp.id('board'))), '1:none 2:50.000000 3:25.000000',
  'the monthly board shows the same');
select is(public.admin_pay_monthly_board(pg_temp.id('board'), gen_random_uuid()), 2, 'and pays two prizes');
select is(pg_temp.prizes('academy', 'board'), 'a2=2:50:paid a3=3:25:paid', 'with the places as they were');
select is(pg_temp.bal('marketing_budget'), 840::numeric, 'its first prize stays in the budget too');
select is(pg_temp.public_contest() || ' | ' || pg_temp.public_month(),
  '1:none 2:50.000000 3:25.000000 | 1:none 2:50.000000 3:25.000000', 'subscribers see the same after paying');
select is((select coalesce(sum(abs(a.balance)), 0) from public.ledger_accounts a where a.owner_id = pg_temp.u('a1')),
  0::numeric, 'nothing reached the closed account');
select is((select count(*)::integer from public.notification_outbox
           where user_id = pg_temp.u('a1') and event in ('challenge.won', 'competition.won', 'board.won')), 0,
  'and it is told of no prize');

-- Corrections in the person's favour ----------------------------------------------------------

select is(pg_temp.act(format('select public.correct_trade_result(%s, ''20'', ''Wrong price typed'', gen_random_uuid())',
  pg_temp.id('trade'))), 'no error', 'the trade''s result is corrected from 10% to 20%');
select is(pg_temp.bal('available', pg_temp.u('a1')),
  90 + 10 * private.setting_numeric('ranks.member.gen1_share') / 100,
  'the closed account gets the rest of its profit, and of its share of b1''s fee');
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy');
select set_config('test.owed', pg_temp.bal('available', pg_temp.u('a1'))::text, true);
select is(pg_temp.act(format('select public.admin_adjust_balance(%L, ''credit'', ''7'', ''owner_capital'', ''Goodwill'', gen_random_uuid())',
  pg_temp.u('a1'))), 'no error', 'the admin can still adjust its balance');
select is(pg_temp.bal('available', pg_temp.u('a1')), current_setting('test.owed')::numeric + 7, 'which it receives');
select ok(private.is_closed(pg_temp.u('a1')), 'the account is closed all the same');

-- After the reopening -------------------------------------------------------------------------

select pg_temp.contest('contest2');
select pg_temp.month_board('board2', 2);
select is(pg_temp.act(format('select public.admin_reopen_account(%L, ''a1-again@example.test'', ''Asked to come back'', gen_random_uuid())',
  pg_temp.u('a1'))), 'no error', 'a1''s account is reopened');
select is(pg_temp.bal('available', pg_temp.u('a1')), current_setting('test.owed')::numeric + 7, 'with the money it was owed');
select lives_ok($$ select private.post_transaction('trade_join', 'test-spend:a1', jsonb_build_array(
    jsonb_build_object('account', private.ledger_account('available', pg_temp.u('a1')), 'amount', '50'),
    jsonb_build_object('account', private.ledger_account('in_trades', pg_temp.u('a1')), 'amount', '-50'))) $$,
  'which it can spend, on a trade for example');

select pg_temp.owner();
select is((select prize from public.admin_competition_standings(pg_temp.id('contest')) where place = 1), null,
  'a prize it was passed over for does not come back');
select is(pg_temp.public_contest(), '1:none 2:50.000000 3:25.000000', 'nor does it show to subscribers');
select is(pg_temp.public_month(), '1:none 2:50.000000 3:25.000000', 'on either list');
select is(private.run_challenge_payouts(), 1, 'the challenge still running pays it now');
select pg_temp.owner();
select public.admin_pay_competition(pg_temp.id('contest2'), gen_random_uuid());
select is(pg_temp.prizes('competition', 'contest2'), 'a1=1:100:paid a2=2:50:paid a3=3:25:paid',
  'a competition reviewed after the reopening pays it as usual');
select public.admin_pay_monthly_board(pg_temp.id('board2'), gen_random_uuid());
select is(pg_temp.prizes('academy', 'board2'), 'a1=1:100:paid a2=2:50:paid a3=3:25:paid', 'and so does a monthly board');
select is(pg_temp.bal('available', pg_temp.u('a1')), current_setting('test.owed')::numeric + 7 - 50 + 210,
  'three prizes and what it was owed, less what it spent');
select is_empty($$ select * from private.ledger_problems() $$, 'the ledger is healthy after all of it');

select * from finish();
rollback;
