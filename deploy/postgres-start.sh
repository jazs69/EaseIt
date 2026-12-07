#!/bin/bash
# PostgreSQL with continuous WAL archiving, for point-in-time recovery (BR-04).
#
# Runs as the `postgres` service's entrypoint, as root, then hands over to the
# image's own docker-entrypoint.sh (which drops to the postgres user). The only
# additions to a stock postgres:17 are:
#
#   archive_mode=on        every finished WAL segment goes to archive_command
#   archive_command        deploy/wal-archive.sh: gzip into /wal-archive
#                          (BACKUP_DIR/wal on the host), never overwriting
#   archive_timeout        a segment is closed and archived at least this
#                          often (WAL_ARCHIVE_TIMEOUT, default 300 s): the most
#                          committed work a lost disk can take with it
#   hba_file               deploy/pg_hba.conf: the image's rules plus
#                          replication from the compose network, for
#                          pg_basebackup in the `backup` service
#
# Changing any of these needs a restart of postgres (docker compose up -d).
set -euo pipefail

# The archive directory belongs to postgres; the backup and offsite services
# read it as root.
mkdir -p /wal-archive
chown postgres:postgres /wal-archive
chmod 700 /wal-archive

timeout="${WAL_ARCHIVE_TIMEOUT:-300}"
[[ "$timeout" =~ ^[0-9]+$ ]] && [ "$timeout" -ge 30 ] || { echo "WAL_ARCHIVE_TIMEOUT must be a number of seconds, at least 30" >&2; exit 64; }

exec docker-entrypoint.sh postgres \
  -c wal_level=replica \
  -c archive_mode=on \
  -c "archive_command=sh /pitr/wal-archive.sh %p %f" \
  -c "archive_timeout=${timeout}" \
  -c max_wal_senders=4 \
  -c hba_file=/pitr/pg_hba.conf \
  "$@"
