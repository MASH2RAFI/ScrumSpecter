#!/bin/sh
# Nightly dump, keeps 14 days. Cron: 0 3 * * * sh /path/to/docker/postgres/backup.sh
# The dump is written under a temporary name and only takes its place once it is not empty and pg_restore can read it.
# A failure (the database down, the drive gone) sends "❌ scrumspecter backup failed" and leaves the older dumps alone.
set -eu
cd "$(dirname "$0")"
BACKUP_DIR="${BACKUP_DIR:-/mnt/torrents/scrumspecter/backups}"
DOCKER="${DOCKER:-docker}"
STAMP=$(date +%Y%m%d-%H%M%S)
DUMP="$BACKUP_DIR/scrumspecter-$STAMP.dump"
TMP="$DUMP.partial"

fail() { # step
    rm -f "$TMP"
    # A failed message must not hide the failure: the job still ends with an error
    if [ -r telegram.env ]; then ( . ./telegram.sh; tg_send "❌ scrumspecter backup failed: $1 ($(date +%F))" ) || true; fi
    echo "backup failed: $1" >&2
    exit 1
}

mkdir -p "$BACKUP_DIR" || fail "backup folder (is the drive mounted?)"
$DOCKER exec scrumspecter-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$TMP" || fail "pg_dump"
[ -s "$TMP" ] || fail "the dump is empty"
$DOCKER exec -i scrumspecter-postgres pg_restore -l < "$TMP" > /dev/null || fail "the dump can't be read back"
mv "$TMP" "$DUMP"
# The newest dump that passed the checks above (no symlink: the drive is exFAT)
basename "$DUMP" > "$BACKUP_DIR/latest.txt"

# Old ones go, and so do empty files and half-written dumps an earlier version of this script left behind
find "$BACKUP_DIR" -name 'scrumspecter-*.dump' -mtime +14 -delete
find "$BACKUP_DIR" -name 'scrumspecter-*.dump' -size 0 -delete
find "$BACKUP_DIR" -name 'scrumspecter-*.dump.partial' -mmin +60 -delete
if [ -r telegram.env ] && [ -r backup-age.pub ]; then sh ./backup-offsite.sh "$DUMP"; fi
