#!/usr/bin/env bash
# Restores one decrypted backup folder into an empty Supabase project, in one transaction:
# either all of it or nothing. The target is the database named by the PG* variables.
#
#   bash tools/backup/restore.sh <folder>
#
# Triggers stay off while the data loads (session_replication_role = replica): the rows were
# already checked when they were first written, and verify.sh checks them again after.
# Every scheduled job is paused before the transaction commits, so nothing runs on restored
# data before it is checked. The jobs that were on are listed in private.cron_paused_by_restore;
# docs/RUNBOOK.md says how to switch them back on.
set -euo pipefail

dir=$(cd "${1:?Usage: restore.sh <folder>}" && pwd)
here=$(dirname "$0")

BACKUP_DIR=$dir bash "$here/psql.sh" --quiet --single-transaction \
  -f /backup/roles.sql \
  -f /backup/schema.sql \
  -c 'set session_replication_role = replica' \
  -f /backup/data.sql \
  -c 'create table private.cron_paused_by_restore as select jobid, jobname from cron.job where active' \
  -c 'update cron.job set active = false' > /dev/null
