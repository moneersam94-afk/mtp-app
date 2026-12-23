#!/usr/bin/env bash
# psql from the official PostgreSQL 17 image, so the client always understands what the
# supabase CLI's pg_dump writes (17.6 added \restrict). It reaches the database named by the
# standard PG* variables; the folder given as BACKUP_DIR is mounted read-only at /backup.
#
#   PGHOST=... PGPORT=... PGUSER=... PGPASSWORD=... PGDATABASE=... BACKUP_DIR=... \
#     bash tools/backup/psql.sh -c 'select 1'
set -euo pipefail

exec docker run --rm -i --network host \
  -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
  ${BACKUP_DIR:+-v "$BACKUP_DIR:/backup:ro"} \
  postgres:17 psql -X -v ON_ERROR_STOP=1 "$@"
