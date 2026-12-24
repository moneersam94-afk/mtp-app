#!/usr/bin/env bash
# The restore test (task 1.20): decrypts one backup, restores it into a throwaway local
# Supabase stack made from nothing (no migration of this repository), and checks it.
#
#   bash tools/backup/test-restore.sh <encrypted file> <age identity file> <work folder>
#
# The work folder holds decrypted data afterwards: use a temporary one on a throwaway machine
# (an Actions runner). The scratch stack listens on the default local ports, so no other
# local stack may be running. Needs: supabase CLI, age, tar, docker, node.
set -euo pipefail

file=${1:?Usage: test-restore.sh <encrypted file> <age identity file> <work folder>}
identity=${2:?Usage: test-restore.sh <encrypted file> <age identity file> <work folder>}
work=${3:?Usage: test-restore.sh <encrypted file> <age identity file> <work folder>}
here=$(cd "$(dirname "$0")" && pwd)

umask 077
mkdir -p "$work/scratch"
age -d -i "$identity" "$file" | tar -xzf - -C "$work"
test -f "$work/backup/data.sql" || { echo "::error::The archive holds no data.sql"; exit 1; }

# Only what a restore needs: the database, Auth and Storage (their own tables), and the gateway.
# RESTORE_AUTH_VERSION and RESTORE_STORAGE_VERSION (tags such as v2.200.0) run the scratch stack on
# hosted Supabase's Auth and Storage: their tables in the backup follow those versions, which are
# newer than the ones the CLI pins.
(cd "$work/scratch" && supabase init < /dev/null > /dev/null &&
  mkdir -p supabase/.temp &&
  { [ -z "${RESTORE_AUTH_VERSION:-}" ] || printf '%s' "$RESTORE_AUTH_VERSION" > supabase/.temp/gotrue-version; } &&
  { [ -z "${RESTORE_STORAGE_VERSION:-}" ] || printf '%s' "$RESTORE_STORAGE_VERSION" > supabase/.temp/storage-version; } &&
  supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > /dev/null)

export PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGDATABASE=postgres
export PGPASSWORD=postgres # The fixed password of the throwaway local database.
bash "$here/restore.sh" "$work/backup"
echo "Restored into the scratch database"
bash "$here/verify.sh" "$work/backup"
# The jobs file must apply cleanly; rolled back, so no job runs in the scratch database.
grep -q 'cron.schedule' "$work/backup/cron.sql" || { echo "::error::The backup holds no scheduled job"; exit 1; }
BACKUP_DIR="$work/backup" bash "$here/psql.sh" --quiet -c begin -f /backup/cron.sql -c rollback > /dev/null
echo "Scheduled jobs checked"
