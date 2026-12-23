#!/usr/bin/env bash
# Checks a restored database against the backup folder it came from (task 1.20):
#   1. every table holds exactly the rows the backup file holds;
#   2. the ledger, demo, house and casino-demo invariants report no problem;
#   3. the audit log's hash chain is intact;
#   4. the backup holds Storage files when the database lists any (fewer files than rows is
#      a warning only: a file can be deleted between the database dump and the file copy).
# Prints no counts and no data: the Actions logs of a public repository are public.
#
#   bash tools/backup/verify.sh <folder>      (target: the PG* variables)
set -euo pipefail

dir=$(cd "${1:?Usage: verify.sh <folder>}" && pwd)
here=$(dirname "$0")
pg() { bash "$here/psql.sh" -At "$@"; }

failed=0
fail() { echo "::error::$1"; failed=1; }

expected=$(node "$here/copy-counts.ts" "$dir/data.sql" | sort)
test -n "$expected" || { echo "::error::The backup holds no table data"; exit 1; }
# One query for every table, answering "table<TAB>rows" per line as copy-counts prints them.
query=$(cut -f1 <<< "$expected" |
  sed "s/.*/select '&' || chr(9) || count(*) from &/" |
  sed '$!s/$/ union all/')
actual=$(pg -c "$query" | sort)
mismatched=$(comm -23 <(echo "$expected") <(echo "$actual") | cut -f1 | paste -sd' ')
test -z "$mismatched" || fail "These tables do not hold the rows of the backup: $mismatched"
echo "Tables checked against the backup: $(wc -l <<< "$expected")"

problems=$(pg -c "
  select coalesce(string_agg(name, ', '), '') from unnest(array[
    'ledger_problems', 'demo_problems', 'house_problems', 'casino_demo_problems']) as name
  where to_regprocedure('private.' || name || '()') is not null
    and (xpath('/row/n/text()', query_to_xml(
      'select count(*) as n from private.' || name || '()', false, false, '')))[1]::text <> '0'")
test -z "$problems" || fail "These invariant checks report a problem: $problems"
echo "Invariants checked"

intact=$(pg -c "select private.audit_log_broken_at() is null")
test "$intact" = t || fail "The audit log's hash chain is broken"
echo "Audit chain checked"

objects=$(pg -c "select count(*) from storage.objects")
files=$(find "$dir/storage" -type f | wc -l)
if [ "$objects" -gt 0 ] && [ "$files" -eq 0 ]; then
  fail "The backup holds no Storage file"
elif [ "$files" -lt "$objects" ]; then
  echo "::warning::Fewer Storage files than objects in the database (deleted in between?)"
fi
echo "Storage files checked"

exit "$failed"
