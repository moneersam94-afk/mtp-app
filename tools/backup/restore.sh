#!/usr/bin/env bash
# Restores one decrypted backup folder into an empty Supabase project, in one transaction:
# either all of it or nothing. The target is the database named by the PG* variables.
#
#   bash tools/backup/restore.sh <folder>
#
# Triggers stay off while the data loads (session_replication_role = replica): the rows were
# already checked when they were first written, and verify.sh checks them again after.
# The scheduled jobs are not restored here: backup/cron.sql recreates them once the secrets
# they need are back (docs/RUNBOOK.md), so nothing runs on restored data before it is checked.
set -euo pipefail

dir=$(cd "${1:?Usage: restore.sh <folder>}" && pwd)
here=$(dirname "$0")

# Grants on server parameters (GRANT SET ON PARAMETER ... TO supabase_realtime_admin) belong to
# Supabase's own roles: only a superuser may give them, and every new project already has them.
grep -Ev '^(GRANT|REVOKE) .* ON PARAMETER ' "$dir/roles.sql" > "$dir/roles.restore.sql" || true
# Hosted Supabase marks columns with its own option pg_attver (ALTER COLUMN ... SET (pg_attver=...)),
# which plain Postgres does not know. It carries no data, so the restore leaves it out.
grep -Ev 'ALTER COLUMN .* SET \(.*pg_attver.*\);$' "$dir/schema.sql" > "$dir/schema.restore.sql"

BACKUP_DIR=$dir bash "$here/psql.sh" --quiet --single-transaction \
  -f /backup/roles.restore.sql \
  -f /backup/schema.restore.sql \
  -c 'set session_replication_role = replica' \
  -f /backup/data.sql > /dev/null
