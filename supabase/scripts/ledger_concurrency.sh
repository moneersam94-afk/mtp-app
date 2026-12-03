#!/usr/bin/env bash
# Two sessions write to the ledger at the same moment (task 1.2). pgTAP runs in a single
# session, so this needs real parallel connections. Runs in CI against the local database;
# the connection comes from the PG* environment variables.
#
#   1. Two spends of 60 from a balance of 100: exactly one succeeds, the balance ends at 40.
#   2. The same request twice at once: one transaction, and both callers get its id.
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

problems=$(sql -c "select count(*) from private.ledger_problems()")
test "$problems" -eq 0 || { echo "::error::The ledger has $problems problem(s)"; exit 1; }
echo "The ledger is healthy."
