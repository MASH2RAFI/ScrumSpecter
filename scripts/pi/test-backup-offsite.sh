#!/bin/sh
# Checks when backup-offsite.sh uploads (every TELEGRAM_BACKUP_EVERY_DAYS days), with a fake Telegram
# and a fake age. Run anywhere with GNU date:  sh scripts/pi/test-backup-offsite.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "${T:?}"' EXIT

cp "$HERE/backup-offsite.sh" "$T/"
cat > "$T/telegram.sh" <<'SH'
tg_send() { echo "$1" >> "$SENT"; }
tg_send_file() { echo "file-id-$(basename "$1")"; }
SH
mkdir -p "$T/bin"
printf '#!/bin/sh\n# fake age: -R key -o out in\ncp "$5" "$4"\n' > "$T/bin/age"
chmod +x "$T/bin/age"
echo "fake-public-key" > "$T/backup-age.pub"
echo "dump contents" > "$T/dump"

# Fake docker: pg_restore's text is $PGTEXT plus a comment and a \restrict key that differ every time, as in real life
cat > "$T/docker" <<'SH'
#!/bin/sh
cat > /dev/null
[ -n "${PGTEXT:-}" ] || exit 0
printf '%s\n-- Dumped at %s\n\\restrict %s\n' "$PGTEXT" "$(date +%N)" "$(date +%N)"
SH
chmod +x "$T/docker"

export PATH="$T/bin:$PATH" SCRUMSPECTER_PI_DIR="$T" SENT="$T/sent" DOCKER="$T/docker"
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (expected $3, got $2)"; fails=$((fails + 1)); fi; }
day_ago() { date -d "$1 days ago" +%F; }
uploads() { grep -c "	1/" "$T/telegram-backups.log" 2>/dev/null || true; }
run() { : > "$SENT"; sh "$T/backup-offsite.sh" "$T/dump" > "$T/out" 2>&1 || true; }

rm -f "$T/telegram-backups.log"; run
check "no log yet: uploads" "$(uploads)" 1

printf '%s\t1/1\thash\tid\n' "$(day_ago 1)" > "$T/telegram-backups.log"; run
check "uploaded yesterday: skipped" "$(uploads)" 1
check "skip is said" "$(grep -c skipped "$T/out")" 1

printf '%s\t1/1\thash\tid\n' "$(day_ago 16)" > "$T/telegram-backups.log"; run
check "16 days old, every 15: uploads" "$(uploads)" 2
check "latest line is today" "$(tail -n 1 "$T/telegram-backups.log" | cut -f1)" "$(date +%F)"

printf '%s\t1/1\thash\tid\n' "$(day_ago 16)" > "$T/telegram-backups.log"
TELEGRAM_BACKUP_EVERY_DAYS=30 run
check "16 days old, every 30: skipped" "$(uploads)" 1

printf '%s\t1/1\thash\tid\n' "$(day_ago 1)" > "$T/telegram-backups.log"
FORCE=1 run
check "FORCE uploads anyway" "$(uploads)" 2

TELEGRAM_BACKUP_EVERY_DAYS=often run
check "a bad setting fails" "$(grep -c 'failed' "$SENT")" 1

# Smart upload: what the dump holds decides, the calendar only sets the longest quiet stretch
rm -f "$T/telegram-backups.log" "$T/telegram-backup.fingerprint"
PGTEXT=data-A run
check "fingerprint: first backup uploads" "$(uploads)" 1
check "  and remembers what it held" "$(wc -c < "$T/telegram-backup.fingerprint" | tr -d ' ')" 17

printf '%s\t1/1\thash\tid\n' "$(day_ago 1)" > "$T/telegram-backups.log"
PGTEXT=data-A run
check "same data again, uploaded yesterday: skipped" "$(uploads)" 1
check "  and says nothing changed" "$(grep -c 'nothing changed' "$T/out")" 1

PGTEXT=data-B run
check "the data changed since yesterday: uploads now" "$(uploads)" 2
check "  and says why" "$(grep -c 'data changed' "$SENT")" 1

printf '%s\t1/1\thash\tid\n' "$(day_ago 16)" > "$T/telegram-backups.log"
PGTEXT=data-B run
check "same data but 16 days: uploads (every 15)" "$(uploads)" 2

PGTEXT=data-B TELEGRAM_BACKUP_EVERY_DAYS=30 run
check "same data, 30-day setting, 16 days: skipped" "$(uploads)" 2

[ "$fails" = 0 ] && echo "all passed"
exit "$fails"
