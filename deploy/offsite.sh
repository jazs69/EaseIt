#!/bin/sh
# Encrypted off-server copies of the verified database backups (BR-05).
# Runs in the `offsite` service (rclone image), beside `backup`, on the same
# BACKUP_DIR. A backup on the server's own disk does not survive losing the
# disk; this is what does.
#
#   schedule          (default) every OFFSITE_INTERVAL_MIN minutes, upload each
#                     verified backup not yet copied, then prune the remote
#   now               one pass; exit non-zero on failure
#   list              what the remote holds
#   fetch STAMP       download easeit-STAMP.* from the remote into BACKUP_DIR,
#                     ready for `backup restore` (recovery on a new server)
#   fetch-pitr        download every base backup and the whole WAL archive,
#                     ready for `backup pitr TIME` on a new server
#
# Point-in-time recovery (BR-04) is copied too: each verified base backup
# (BACKUP_DIR/base/base-*, marked `.offsite` once checked like a dump) and the
# WAL archive (BACKUP_DIR/wal), incrementally and with --immutable, so a
# segment already copied can never be replaced by a different one.
#
# Encryption is not optional. OFFSITE_REMOTE must name an rclone `crypt`
# remote (contents and file names encrypted on this server, before upload,
# with a password the storage provider never sees), and every pass refuses to
# run otherwise: these files hold guests' names, contacts and identity
# document numbers. Create it with `rclone config` (deploy/README.md §6).
#
# Only backups whose restore rehearsal passed (`.verified`) are copied, and a
# backup is marked `.offsite` only after rclone has checked the upload against
# the local files. The service turns unhealthy when no pass has succeeded for
# 26 hours, like `backup`.
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
OFFSITE_REMOTE="${OFFSITE_REMOTE:?OFFSITE_REMOTE is required (an rclone crypt remote, e.g. easeit-crypt:)}"
OFFSITE_RETENTION_DAYS="${OFFSITE_RETENTION_DAYS:-90}"
OFFSITE_INTERVAL_MIN="${OFFSITE_INTERVAL_MIN:-60}"

log() { echo "[offsite] $(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# `easeit-crypt:` or `easeit-crypt:some/path` -> `easeit-crypt`
remote_name() { echo "${OFFSITE_REMOTE%%:*}"; }

require_crypt() {
  case "$OFFSITE_REMOTE" in *:*) ;; *) die "OFFSITE_REMOTE must look like name: or name:path" ;; esac
  type="$(rclone config show "$(remote_name)" 2>/dev/null | sed -n 's/^type *= *//p' | head -n 1)"
  [ -n "$type" ] || die "rclone has no remote named '$(remote_name)' (is rclone.conf mounted?)"
  [ "$type" = "crypt" ] || die "remote '$(remote_name)' is type '$type', not crypt: refusing to upload unencrypted guest data"
}

upload_pending() {
  uploaded=0
  for verified in $(ls -1 "$BACKUP_DIR"/easeit-*.verified 2>/dev/null | sort); do
    base="${verified%.verified}"
    name="$(basename "$base")"
    [ -f "$base.offsite" ] && continue
    for part in "$base.dump" "$base.dump.sha256" "$base.manifest"; do
      [ -f "$part" ] || die "$name is incomplete locally ($(basename "$part") missing)"
    done
    log "upload $name"
    # This one backup's files and nothing else; `copy` never deletes.
    rclone copy "$BACKUP_DIR" "$OFFSITE_REMOTE" \
      --filter "- *.offsite" --filter "+ $name.*" --filter "- *" \
      --retries 3 --low-level-retries 10 --stats 0
    # Compare what landed with what is here before claiming it is safe. A crypt
    # remote cannot compare hashes directly, so the copy is read back.
    rclone check "$BACKUP_DIR" "$OFFSITE_REMOTE" \
      --filter "- *.offsite" --filter "+ $name.*" --filter "- *" \
      --one-way --download >/dev/null 2>&1 || die "$name: the remote copy does not match the local files"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$base.offsite"
    uploaded=$((uploaded + 1))
  done
  log "pass complete: $uploaded uploaded"
}

prune_remote() {
  # Only while uploads are succeeding: a backup copied off within the last two
  # days. If backups stop, the remote keeps everything it has rather than
  # ageing out the last good copies one by one.
  if [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -name 'easeit-*.offsite' -mtime -2 2>/dev/null | head -n 1)" ]; then
    log "no backup copied off in the last 2 days: remote prune skipped"
    return 0
  fi
  rclone delete "$OFFSITE_REMOTE" --min-age "${OFFSITE_RETENTION_DAYS}d" \
    --filter "+ easeit-*" --filter "- *" \
    --stats 0 || log "remote prune failed (copies are kept; will retry next pass)"
}

upload_pitr() {
  for verified in $(ls -1 "$BACKUP_DIR"/base/base-*/.verified 2>/dev/null | sort); do
    dir="$(dirname "$verified")"
    name="$(basename "$dir")"
    [ -f "$dir/.offsite" ] && continue
    log "upload $name"
    rclone copy "$dir" "$OFFSITE_REMOTE/base/$name" --filter "- .offsite" \
      --retries 3 --low-level-retries 10 --stats 0
    rclone check "$dir" "$OFFSITE_REMOTE/base/$name" --filter "- .offsite" \
      --one-way --download >/dev/null 2>&1 || die "$name: the remote copy does not match the local files"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$dir/.offsite"
  done
  if [ -d "$BACKUP_DIR/wal" ]; then
    # Finished segments only; a `.partial` is still being written.
    rclone copy "$BACKUP_DIR/wal" "$OFFSITE_REMOTE/wal" --filter "- *.partial*" --immutable \
      --retries 3 --low-level-retries 10 --stats 0
    log "WAL archive copied ($(find "$BACKUP_DIR/wal" -maxdepth 1 -name '*.gz' | wc -l) segment(s) here)"
  fi
}

prune_remote_pitr() {
  # Same rule as the dumps: only while copies are succeeding.
  [ -n "$(find "$BACKUP_DIR" -maxdepth 1 -name 'easeit-*.offsite' -mtime -2 2>/dev/null | head -n 1)" ] || return 0
  rclone delete "$OFFSITE_REMOTE/base" --min-age "${OFFSITE_RETENTION_DAYS}d" --stats 0 2>/dev/null || true
  rclone rmdirs "$OFFSITE_REMOTE/base" --leave-root --stats 0 2>/dev/null || true
  rclone delete "$OFFSITE_REMOTE/wal" --min-age "${OFFSITE_RETENTION_DAYS}d" --stats 0 2>/dev/null || true
}

run_once() {
  require_crypt
  mkdir -p "$BACKUP_DIR"
  upload_pending
  upload_pitr
  prune_remote
  prune_remote_pitr
  date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/last-offsite-success"
}

schedule() {
  trap 'log "stopping"; exit 0' TERM INT
  while true; do
    (run_once) || log "OFFSITE COPY FAILED (service turns unhealthy after 26 hours without a good pass)"
    sleep "$((OFFSITE_INTERVAL_MIN * 60))" &
    wait $!
  done
}

cmd="${1:-schedule}"
[ $# -gt 0 ] && shift
case "$cmd" in
  schedule) schedule ;;
  now) run_once ;;
  list)
    require_crypt
    rclone lsl "$OFFSITE_REMOTE" --filter "+ easeit-*" --filter "- *"
    ;;
  fetch)
    require_crypt
    stamp="${1:?usage: offsite.sh fetch STAMP (e.g. 20261117T013110Z)}"
    rclone copy "$OFFSITE_REMOTE" "$BACKUP_DIR" --filter "+ easeit-$stamp.*" --filter "- *" --stats 0
    [ -f "$BACKUP_DIR/easeit-$stamp.dump" ] || die "no backup easeit-$stamp on the remote"
    log "fetched easeit-$stamp into $BACKUP_DIR; now: docker compose run --rm backup restore $BACKUP_DIR/easeit-$stamp.dump"
    ;;
  fetch-pitr)
    require_crypt
    rclone copy "$OFFSITE_REMOTE/base" "$BACKUP_DIR/base" --stats 0
    rclone copy "$OFFSITE_REMOTE/wal" "$BACKUP_DIR/wal" --stats 0
    log "fetched base backups and WAL into $BACKUP_DIR; now: docker compose run --rm backup pitr '<time with zone>'"
    ;;
  *) echo "usage: offsite.sh [schedule|now|list|fetch STAMP|fetch-pitr]" >&2; exit 2 ;;
esac
