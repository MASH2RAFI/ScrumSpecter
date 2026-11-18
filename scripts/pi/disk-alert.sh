#!/bin/sh
# Warns through the Telegram bot when the database disk is filling up, or stops working (not mounted, read-only,
# unreadable: a USB drive that dropped off leaves a mount that still shows free space). Run from cron, e.g. hourly:
#   0 * * * * sh /home/<ssh-user>/docker/postgres/disk-alert.sh
# Alerts at most once a day per disk, so a full disk doesn't send a message every hour.
set -eu

DIR="${SCRUMSPECTER_PI_DIR:-$HOME/docker/postgres}"
. "$(dirname "$0")/telegram.sh"

LIMIT="${DISK_ALERT_PERCENT:-80}"
STATE="$DIR/disk-alert.last"

# Says what is wrong with a mount, or nothing. Only the mount on top counts: a dead one can sit underneath a new one.
mount_problem() {
    mountpoint -q "$1" || { echo "is not mounted"; return; }
    if awk -v m="$1" '$2 == m { opts = $4 } END { n = split(opts, o, ","); for (i = 1; i <= n; i++) if (o[i] == "ro") exit 0; exit 1 }' "${PROC_MOUNTS:-/proc/mounts}"; then
        echo "is mounted read-only"
        return
    fi
    timeout 20 ls "$1" > /dev/null 2>&1 || echo "can't be read (I/O error, or no answer in 20 s)"
}

alert_once() { # key text
    grep -qxF "$1" "$STATE" 2>/dev/null || { tg_send "$2" && echo "$1" >> "$STATE"; }
}

for mount in ${DISK_ALERT_MOUNTS:-/mnt/pgdata /mnt/torrents}; do
    problem=$(mount_problem "$mount")
    if [ -n "$problem" ]; then
        alert_once "$(date +%F) $mount problem" "🚨 scrumspecter: $mount $problem"
        continue
    fi
    used=$(timeout 20 df -P "$mount" | awk 'NR == 2 { sub("%", "", $5); print $5 }')
    [ -n "$used" ] || continue
    if [ "$used" -ge "$LIMIT" ]; then
        alert_once "$(date +%F) $mount" "⚠️ scrumspecter: $mount is $used% full (limit $LIMIT%)"
    fi
done
