#!/bin/sh
# Checks backup.sh (a bad dump never replaces anything and sends an alert) and disk-alert.sh (a missing or read-only mount
# sends one), with a fake docker and a fake Telegram. Run anywhere:  sh scripts/pi/test-backup-health.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "${T:?}"' EXIT
export SENT="$T/sent" BACKUP_DIR="$T/backups" DOCKER="$T/docker" SCRUMSPECTER_PI_DIR="$T" PROC_MOUNTS="$T/mounts"

cp "$HERE/backup.sh" "$HERE/disk-alert.sh" "$T/"
printf 'tg_send() { echo "$1" >> "$SENT"; }\n' > "$T/telegram.sh"
: > "$T/telegram.env"
# Fake docker: pg_dump prints $DUMP_TEXT (nothing = an empty dump); pg_restore -l succeeds unless $RESTORE_FAILS
cat > "$DOCKER" <<'SH'
#!/bin/sh
case "$*" in
    *pg_dump*) [ "${DUMP_FAILS:-0}" = 1 ] && exit 1; printf '%s' "${DUMP_TEXT:-}" ;;
    *pg_restore*) cat > /dev/null; [ "${RESTORE_FAILS:-0}" = 1 ] && exit 1; exit 0 ;;
esac
SH
chmod +x "$DOCKER"

fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (expected $3, got $2)"; fails=$((fails + 1)); fi; }
dumps() { find "$BACKUP_DIR" -name 'scrumspecter-*.dump' -size +0 | wc -l | tr -d ' '; }
backup() { : > "$SENT"; sh "$T/backup.sh" > /dev/null 2>&1 && echo ran || echo failed; }
sent() { grep -c "$1" "$SENT" || true; }

mkdir -p "$BACKUP_DIR"
touch -d "20 days ago" "$BACKUP_DIR/scrumspecter-old.dump"
echo good > "$BACKUP_DIR/scrumspecter-good.dump"

check "a good dump" "$(DUMP_TEXT=data backup)" ran
check "  and is named in latest.txt" "$(cat "$BACKUP_DIR/latest.txt")" "$(ls -t "$BACKUP_DIR"/scrumspecter-2*.dump 2>/dev/null | head -1 | xargs -n1 basename)"
check "  is kept next to the older good one" "$(dumps)" 2
check "  and the 20-day-old one is gone" "$(ls "$BACKUP_DIR"/scrumspecter-old.dump 2>/dev/null | wc -l | tr -d ' ')" 0

: > "$BACKUP_DIR/scrumspecter-empty.dump"
check "an empty dump fails" "$(DUMP_TEXT= backup)" failed
check "  and says so" "$(sent 'backup failed: the dump is empty')" 1
check "  leaving no partial file" "$(find "$BACKUP_DIR" -name '*.partial' | wc -l | tr -d ' ')" 0
check "  and the good dumps alone" "$(dumps)" 2
check "  and latest.txt unchanged" "$(wc -l < "$BACKUP_DIR/latest.txt" | tr -d ' ')" 1

check "an unreadable dump fails" "$(DUMP_TEXT=data RESTORE_FAILS=1 backup)" failed
check "  and says so" "$(sent "can't be read back")" 1
check "pg_dump failing fails" "$(DUMP_FAILS=1 backup)" failed
check "  and says so" "$(sent 'backup failed: pg_dump')" 1
DUMP_TEXT=data backup > /dev/null
check "the next good night clears the empty file" "$(ls "$BACKUP_DIR"/scrumspecter-empty.dump 2>/dev/null | wc -l | tr -d ' ')" 0

# disk-alert.sh: mounts as /proc/mounts lists them (the last line for a mountpoint is the one on top)
mount_dir="$T/mnt"
mkdir -p "$mount_dir"
alert() { : > "$SENT"; rm -f "$T/disk-alert.last"; DISK_ALERT_MOUNTS="$mount_dir" PATH="$T/bin:$PATH" sh "$T/disk-alert.sh" > /dev/null 2>&1 || true; }
mkdir -p "$T/bin"
printf '#!/bin/sh\nexit %s\n' '"${MOUNTED:-0}"' > "$T/bin/mountpoint"
chmod +x "$T/bin/mountpoint"

printf 'x %s ext4 rw,relatime 0 0\n' "$mount_dir" > "$PROC_MOUNTS"
MOUNTED=0 alert
check "a healthy mount: no message" "$(sent scrumspecter)" 0

MOUNTED=1 alert
check "not mounted: alerts" "$(sent 'is not mounted')" 1

printf 'x %s ext4 ro,relatime 0 0\n' "$mount_dir" > "$PROC_MOUNTS"
MOUNTED=0 alert
check "mounted read-only: alerts" "$(sent 'read-only')" 1

printf 'x %s ext4 ro,relatime 0 0\nx %s ext4 rw,relatime 0 0\n' "$mount_dir" "$mount_dir" > "$PROC_MOUNTS"
MOUNTED=0 alert
check "a dead read-only mount under a good one: no message" "$(sent scrumspecter)" 0

[ "$fails" = 0 ] && echo "all passed"
exit "$fails"
