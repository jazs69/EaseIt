#!/bin/sh
# archive_command for point-in-time recovery (BR-04), run by PostgreSQL as
# the postgres user:  wal-archive.sh <path of segment> <segment file name>
#
# Exit 0 only once the segment is safely in the archive: PostgreSQL then may
# recycle it, so a false success loses WAL. A non-zero exit makes PostgreSQL
# keep the segment and retry (pg_stat_archiver.failed_count; the nightly
# backup run fails while archiving does).
#
#   - gzip to a temporary name, flush it to disk, then rename: the archive never
#     holds a half-written segment under its real name;
#   - never overwrite: a segment that is already archived is accepted only if
#     it is byte-for-byte the same (a retry after a crash between the rename
#     and PostgreSQL recording the success); anything else is refused.
set -eu

src="$1"
name="$2"
dir=/wal-archive
dest="$dir/$name.gz"

if [ -f "$dest" ]; then
  if gzip -cd "$dest" | cmp -s - "$src"; then
    exit 0
  fi
  echo "wal-archive: $dest already exists with different contents; refusing to overwrite" >&2
  exit 1
fi

tmp="$dest.partial.$$"
trap 'rm -f "$tmp"' EXIT
gzip -c "$src" > "$tmp"
sync "$tmp"
mv "$tmp" "$dest"
trap - EXIT
sync "$dir"
