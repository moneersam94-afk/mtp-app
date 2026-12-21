#!/usr/bin/env bash
# Two sessions write to the ledger at the same moment (task 1.2). pgTAP runs in a single
# session, so this needs real parallel connections. Runs in CI against the local database;
# the connection comes from the PG* environment variables.
#
#   1. Two spends of 60 from a balance of 100: exactly one succeeds, the balance ends at 40.
#   2. The same request twice at once: one transaction, and both callers get its id.
#   3. Two joins of 60 into a trade with a cap of 100 (task 1.6): one joins, the cap holds.
#   4. One user with one trade left this week joins two trades at once: one joins.
#   5. The admin closes the same trade twice at once (task 1.7): it pays out once.
#   6. Two withdrawals of 60 from a balance of 100 at once (task 1.8a): one is held.
#   7. The admin approves a withdrawal as the user cancels it (task 1.8b): one wins.
#   8. The chain watcher reports the same payment twice at once: it is booked once.
set -euo pipefail

user='00000000-0000-4000-8000-0000000000c1'
sql() { psql -v ON_ERROR_STOP=1 -qAt "$@"; }

# The first session holds its locks for two seconds before committing; the second starts
# half a second later, so it must wait for the first and then see its result.
slow_post() {
  local key=$1 amount=$2
  sql -c "begin;
    select private.post_transaction('concurrency_test', '$key', jsonb_build_array(
      jsonb_build_object('account', private.ledger_account('available', '$user'), 'amount', '$amount'),
      jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '-$amount')));
    select pg_sleep(2);
    commit;"
}

sql -c "insert into public.ledger_transaction_types (key, description, category)
          values ('concurrency_test', 'Concurrency test only.', 'platform');
        insert into auth.users (id) values ('$user');
        select private.post_transaction('concurrency_test', 'concurrency-fund', jsonb_build_array(
          jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', '100'),
          jsonb_build_object('account', private.ledger_account('available', '$user'), 'amount', '-100')));" >/dev/null

echo "1. Two spends of 60 from 100 at the same moment"
slow_post concurrency-spend-a 60 >/tmp/spend-a.out 2>&1 &
first=$!
sleep 0.5
slow_post concurrency-spend-b 60 >/tmp/spend-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/spend-a.out /tmp/spend-b.out
test "$a" -eq 0 || { echo "::error::The first spend failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::Both spends succeeded"; exit 1; }
grep -q 'Not enough balance' /tmp/spend-b.out || { echo "::error::The second spend failed for another reason"; exit 1; }
balance=$(sql -c "select balance from public.ledger_accounts where id = private.ledger_account('available', '$user')")
test "$balance" = "40.000000" || { echo "::error::The balance is $balance, not 40.000000"; exit 1; }
echo "   one spend posted, the other refused; balance $balance"

echo "2. The same request twice at the same moment"
slow_post concurrency-same 10 >/tmp/same-a.out 2>&1 &
first=$!
sleep 0.5
slow_post concurrency-same 10 >/tmp/same-b.out 2>&1 &
second=$!
wait "$first"
wait "$second"
ids=$(cat /tmp/same-a.out /tmp/same-b.out | grep -E '^[0-9]+$' | sort -u)
test "$(echo "$ids" | wc -l)" -eq 1 || { echo "::error::The two callers got different ids: $ids"; exit 1; }
count=$(sql -c "select count(*) from public.ledger_transactions where idempotency_key = 'concurrency-same'")
test "$count" -eq 1 || { echo "::error::$count transactions for one request"; exit 1; }
balance=$(sql -c "select balance from public.ledger_accounts where id = private.ledger_account('available', '$user')")
test "$balance" = "30.000000" || { echo "::error::The balance is $balance, not 30.000000"; exit 1; }
echo "   one transaction ($ids) for both callers; balance $balance"

# Trades for sections 3 and 4, written directly: this tests the join, not trade creation.
owner='00000000-0000-4000-8000-0000000000c0'
sql -c "insert into auth.users (id) values ('$owner');" >/dev/null
new_trade() {
  sql -c "insert into public.trades (instrument, code, entry_opens_at, entry_closes_at, cap, min_per_user,
            max_per_user, stop_loss_level, max_loss_percent, allow_auto, created_by)
          values ('XAU/USD', '$1', now() - interval '1 minute', now() + interval '1 day', $2, 10, $2, 1950, 5,
            false, '$owner') returning id;" | head -n 1
}
fund() {
  sql -c "insert into auth.users (id) values ('$1');
          select private.post_transaction('deposit', 'concurrency-fund-$1', jsonb_build_array(
            jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', '$2'),
            jsonb_build_object('account', private.ledger_account('available', '$1'), 'amount', '-$2')));" >/dev/null
}
# Joins, holding the locks for two seconds before committing.
slow_join() {
  sql -c "begin;
    select private.join_trade_as($1, '$2', $3, 'code', gen_random_uuid());
    select pg_sleep(2);
    commit;"
}

echo "3. Two joins of 60 into a trade with a cap of 100"
trade=$(new_trade CONCUR3 100)
joiner_a='00000000-0000-4000-8000-0000000000c2'
joiner_b='00000000-0000-4000-8000-0000000000c3'
fund "$joiner_a" 100
fund "$joiner_b" 100
slow_join "$trade" "$joiner_a" 60 >/tmp/join-a.out 2>&1 &
first=$!
sleep 0.5
slow_join "$trade" "$joiner_b" 60 >/tmp/join-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/join-a.out /tmp/join-b.out
test "$a" -eq 0 || { echo "::error::The first join failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::Both joins succeeded"; exit 1; }
grep -q 'The most you can put into this trade now is 40.000000' /tmp/join-b.out   || { echo "::error::The second join failed for another reason"; exit 1; }
joined=$(sql -c "select sum(amount) from public.trade_participations where trade_id = $trade")
test "$joined" = "60.000000" || { echo "::error::$joined joined a trade with a cap of 100"; exit 1; }
echo "   one join, the other refused; $joined joined"

echo "4. One trade left this week, two joins at once"
joiner='00000000-0000-4000-8000-0000000000c4'
fund "$joiner" 1000
for n in 1 2 3 4; do
  sql -c "select private.join_trade_as($(new_trade CONCUR4$n 100), '$joiner', 10, 'code', gen_random_uuid());" >/dev/null
done
left_a=$(new_trade CONCUR4A 100)
left_b=$(new_trade CONCUR4B 100)
slow_join "$left_a" "$joiner" 10 >/tmp/quota-a.out 2>&1 &
first=$!
sleep 0.5
slow_join "$left_b" "$joiner" 10 >/tmp/quota-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/quota-a.out /tmp/quota-b.out
test "$a" -eq 0 || { echo "::error::The first join failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::Both joins succeeded past the weekly quota"; exit 1; }
grep -q 'No trades left this week' /tmp/quota-b.out || { echo "::error::The second join failed for another reason"; exit 1; }
used=$(sql -c "select private.quota_used('$joiner')")
test "$used" = "5" || { echo "::error::$used trades used of 5"; exit 1; }
echo "   one join, the other refused; $used of 5 used"

echo "5. The same trade closed twice at the same moment"
sql -c "select private.bootstrap_owner('$owner', 'Concurrency test owner');" >/dev/null
closer='00000000-0000-4000-8000-0000000000c5'
fund "$closer" 100
closing=$(new_trade CONCUR5 100)
sql -c "select private.join_trade_as($closing, '$closer', 50, 'code', gen_random_uuid());
        update public.trades set status = 'executed', executed_at = now() where id = $closing;" >/dev/null
# As the owner, with a two-factor code passed just now.
slow_close() {
  sql -c "begin;
    select set_config('request.jwt.claims', json_build_object('sub', '$owner', 'role', 'authenticated',
      'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp',
      'timestamp', extract(epoch from now())::bigint)))::text, true);
    select public.close_trade($closing, '$1', null, null, null, null, gen_random_uuid());
    select pg_sleep(2);
    commit;"
}
slow_close 10 >/tmp/close-a.out 2>&1 &
first=$!
sleep 0.5
slow_close 20 >/tmp/close-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/close-a.out /tmp/close-b.out
test "$a" -eq 0 || { echo "::error::The first close failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::Both closes succeeded"; exit 1; }
grep -q 'Only an executed trade can be closed' /tmp/close-b.out || { echo "::error::The second close failed for another reason"; exit 1; }
paid=$(sql -c "select count(*) from public.ledger_transactions where reference_type = 'trade'
  and reference_id = '$closing' and type = 'trade_profit'")
test "$paid" = "1" || { echo "::error::The profit was paid $paid times"; exit 1; }
balance=$(sql -c "select balance from public.ledger_accounts where id = private.ledger_account('available', '$closer')")
test "$balance" = "104.250000" || { echo "::error::The balance is $balance, not 104.250000"; exit 1; }
echo "   one close at +10%, the other refused; balance $balance"

echo "6. Two withdrawals of 60 from 100 at the same moment"
withdrawer='00000000-0000-4000-8000-0000000000c6'
fund "$withdrawer" 100
sql -c "insert into public.kyc_status (user_id, status) values ('$withdrawer', 'approved');
        insert into public.withdrawal_addresses (user_id, address, status, is_change, request_id,
          created_at, email_confirmed_at, reviewed_at)
        values ('$withdrawer', '0x' || repeat('c6', 20), 'approved', false, gen_random_uuid(),
          now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours');" >/dev/null
# As the user, with a two-factor code passed just now.
slow_withdraw() {
  sql -c "begin;
    select set_config('request.jwt.claims', json_build_object('sub', '$withdrawer', 'role', 'authenticated',
      'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp',
      'timestamp', extract(epoch from now())::bigint)))::text, true);
    select public.request_withdrawal('$1', gen_random_uuid());
    select pg_sleep(2);
    commit;"
}
slow_withdraw 60 >/tmp/withdraw-a.out 2>&1 &
first=$!
sleep 0.5
slow_withdraw 60 >/tmp/withdraw-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/withdraw-a.out /tmp/withdraw-b.out
test "$a" -eq 0 || { echo "::error::The first withdrawal failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::Both withdrawals were held"; exit 1; }
grep -q 'The amount is more than your available balance' /tmp/withdraw-b.out   || { echo "::error::The second withdrawal failed for another reason"; exit 1; }
held=$(sql -c "select balance from public.ledger_accounts where id = private.ledger_account('pending_withdrawal', '$withdrawer')")
test "$held" = "60.000000" || { echo "::error::$held held for withdrawal, not 60.000000"; exit 1; }
echo "   one withdrawal held, the other refused; $held held"

echo "7. The admin approves a withdrawal as the user cancels it"
pending=$(sql -c "select id from public.withdrawals where user_id = '$withdrawer'")
sql -c "update public.withdrawals set status = 'pending', email_confirmed_at = now() where id = $pending;" >/dev/null
sql -c "begin;
  select set_config('request.jwt.claims', json_build_object('sub', '$owner', 'role', 'authenticated',
    'aal', 'aal2', 'amr', json_build_array(json_build_object('method', 'totp',
    'timestamp', extract(epoch from now())::bigint)))::text, true);
  select public.review_withdrawals(array[$pending::bigint], true, null, gen_random_uuid());
  select pg_sleep(2);
  commit;" >/tmp/approve.out 2>&1 &
first=$!
sleep 0.5
sql -c "begin;
  select set_config('request.jwt.claims', json_build_object('sub', '$withdrawer', 'role', 'authenticated',
    'aal', 'aal1')::text, true);
  select public.cancel_withdrawal($pending);
  commit;" >/tmp/cancel.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/approve.out /tmp/cancel.out
test "$a" -eq 0 || { echo "::error::The approval failed"; exit 1; }
test "$b" -ne 0 || { echo "::error::The withdrawal was cancelled after its approval"; exit 1; }
grep -q 'This withdrawal can no longer be cancelled; it is approved' /tmp/cancel.out || { echo "::error::The cancel failed for another reason"; exit 1; }
state=$(sql -c "select status from public.withdrawals where id = $pending")
test "$state" = "approved" || { echo "::error::The withdrawal is $state, not approved"; exit 1; }
echo "   approved, the late cancel refused"

echo "8. The same payment reported twice at the same moment"
sql -c "insert into public.withdrawal_senders (address, label) values ('0x' || repeat('5e', 20), 'Payout');
        update public.withdrawals set status = 'broadcast', tx_hash = '0x' || repeat('c8', 32), broadcast_at = now()
        where id = $pending;" >/dev/null
slow_report() {
  sql -c "begin;
    select public.record_withdrawal_check($pending, '0x' || repeat('c8', 32), 'sent', '1000',
      '0x' || repeat('5e', 20), '0x' || repeat('c6', 20), '57.6', null);
    select pg_sleep(2);
    commit;"
}
slow_report >/tmp/report-a.out 2>&1 &
first=$!
sleep 0.5
slow_report >/tmp/report-b.out 2>&1 &
second=$!
a=0; wait "$first" || a=$?
b=0; wait "$second" || b=$?
cat /tmp/report-a.out /tmp/report-b.out
test "$a" -eq 0 && test "$b" -eq 0 || { echo "::error::A report failed"; exit 1; }
grep -qx 'sent' /tmp/report-a.out || { echo "::error::The first report did not book the payment"; exit 1; }
grep -qx 'stale' /tmp/report-b.out || { echo "::error::The second report was not a no-op"; exit 1; }
booked=$(sql -c "select count(*) from public.ledger_transactions where reference_type = 'withdrawal'
  and reference_id = '$pending' and type = 'withdrawal_sent'")
test "$booked" = "1" || { echo "::error::The payment was booked $booked times"; exit 1; }
held=$(sql -c "select balance from public.ledger_accounts where id = private.ledger_account('pending_withdrawal', '$withdrawer')")
test "$held" = "0.000000" || { echo "::error::$held still held, not 0.000000"; exit 1; }
echo "   booked once, the second report changed nothing"

# Each buyer independently fits a 150 USDT test reserve, the two together do not.
# Only run on the disposable local stack, never against a linked project.
if [[ "$PGHOST" == '127.0.0.1' && "$PGPORT" == '54322' && "$PGDATABASE" == 'postgres' && "${CI:-}" == 'true' ]]; then
  echo "9. Two different subscribers compete for the same remaining house reserve"
  sql -v owner="$owner" -f supabase/scripts/house_concurrency.sql >/dev/null
  slow_open() {
    sql -c "begin;
      with quote as (select jsonb_build_object('price','100000','at',
        (extract(epoch from now())*1000)::bigint) as v)
      select public.house_open_position('00000000-0000-4000-8000-0000000009$1',
        'BTC/USDT','buy','100',10,null,null,null,null,
        jsonb_build_object('binance',v,'okx',v),gen_random_uuid()) from quote;
      select pg_sleep(2);
      commit;"
  }
  slow_open a1 >/tmp/house-a.out 2>&1 &
  first=$!
  sleep 0.5
  slow_open a2 >/tmp/house-b.out 2>&1 &
  second=$!
  a=0; wait "$first" || a=$?
  b=0; wait "$second" || b=$?
  cat /tmp/house-a.out /tmp/house-b.out
  test "$a" -eq 0 && test "$b" -ne 0 || { echo "::error::Expected exactly one opening"; exit 1; }
  grep -q 'solvency' /tmp/house-b.out
  test "$(sql -c "select count(*) from public.house_positions")" = 1
  test "$(sql -c "select count(*) from private.house_problems()")" = 0
fi

problems=$(sql -c "select count(*) from private.ledger_problems()")
test "$problems" -eq 0 || { echo "::error::The ledger has $problems problem(s)"; exit 1; }
echo "The ledger is healthy."
