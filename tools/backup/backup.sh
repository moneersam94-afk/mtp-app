#!/usr/bin/env bash
# One encrypted backup (task 1.20): the database (roles, schema, data, scheduled jobs) and every Storage file,
# in one tar archive encrypted with age to the public keys in BACKUP_AGE_RECIPIENTS. Nothing
# is written unencrypted outside a temporary folder that is removed on exit, and nothing
# about the content is printed. Setup: docs/BACKUP_SETUP.md
#
#   BACKUP_DB_URL            the database, session pooler URL (secret)
#   BACKUP_AGE_RECIPIENTS    age public keys, separated by spaces (not secret)
#   STORAGE_S3_ENDPOINT, STORAGE_S3_REGION, STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY
#                            Supabase Storage's S3 connection (the keys are secret)
#
#   bash tools/backup/backup.sh <output file>
#
# Needs: the supabase CLI on PATH (it runs pg_dump in Docker), rclone, age, tar.
set -euo pipefail

out=${1:?Usage: backup.sh <output file>}
: "${BACKUP_DB_URL:?BACKUP_DB_URL is not set}"
: "${BACKUP_AGE_RECIPIENTS:?BACKUP_AGE_RECIPIENTS is not set}"
: "${STORAGE_S3_ENDPOINT:?STORAGE_S3_ENDPOINT is not set}"
: "${STORAGE_S3_REGION:?STORAGE_S3_REGION is not set}"
: "${STORAGE_S3_ACCESS_KEY_ID:?STORAGE_S3_ACCESS_KEY_ID is not set}"
: "${STORAGE_S3_SECRET_ACCESS_KEY:?STORAGE_S3_SECRET_ACCESS_KEY is not set}"

recipients=()
for key in $BACKUP_AGE_RECIPIENTS; do recipients+=(-r "$key"); done
test "${#recipients[@]}" -ge 2 || { echo "No age public key in BACKUP_AGE_RECIPIENTS" >&2; exit 1; }

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/backup"

# The database first, then the files: a file added in between is kept, never a row
# without its file.
supabase db dump --db-url "$BACKUP_DB_URL" --role-only -f "$work/backup/roles.sql"
supabase db dump --db-url "$BACKUP_DB_URL" -f "$work/backup/schema.sql"
# The scheduler's and pg_net's own tables are left out: only their owner may write them back.
# The jobs are kept instead as the cron.schedule calls that recreate them (cron.sql).
supabase db dump --db-url "$BACKUP_DB_URL" --data-only --use-copy -f "$work/backup/data.sql" \
  -x storage.buckets_vectors -x storage.vector_indexes \
  -x cron.job -x cron.job_run_details -x net.http_request_queue -x net._http_response
bash "$(dirname "$0")/psql.sh" -At "$BACKUP_DB_URL" > "$work/backup/cron.sql" <<'SQL'
-- cron.schedule returns the new job's id, so a job that was off is switched off again.
select format(case when active then 'select %s;' else 'select cron.alter_job(%s, active => false);' end,
  case when jobname is null then format('cron.schedule(%L, %L)', schedule, command)
  else format('cron.schedule(%L, %L, %L)', jobname, schedule, command) end)
from cron.job order by jobid;
SQL

# Every bucket, through Supabase Storage's S3 protocol. rclone reads its remote from these.
export RCLONE_CONFIG_SB_TYPE=s3
export RCLONE_CONFIG_SB_PROVIDER=Other
export RCLONE_CONFIG_SB_ENDPOINT=$STORAGE_S3_ENDPOINT
export RCLONE_CONFIG_SB_REGION=$STORAGE_S3_REGION
export RCLONE_CONFIG_SB_ACCESS_KEY_ID=$STORAGE_S3_ACCESS_KEY_ID
export RCLONE_CONFIG_SB_SECRET_ACCESS_KEY=$STORAGE_S3_SECRET_ACCESS_KEY
export RCLONE_CONFIG_SB_FORCE_PATH_STYLE=true
mkdir "$work/backup/storage"
rclone copy sb: "$work/backup/storage" --quiet --checksum

printf 'made_at=%s\ncommit=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${GITHUB_SHA:-local}" \
  > "$work/backup/manifest.txt"

tar -C "$work" -czf - backup | age "${recipients[@]}" > "$out"
