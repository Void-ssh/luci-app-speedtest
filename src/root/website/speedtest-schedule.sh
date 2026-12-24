#!/bin/sh
# Make root's crontab match SCHEDULE_HOURS in /etc/speedtest.conf.
#   speedtest-schedule.sh            apply the configured schedule
#   speedtest-schedule.sh --remove   drop our entry (used on uninstall)
. /root/website/st-common.sh

CRONTAB="/etc/crontabs/root"
TAG="# luci-app-speedtest"

[ "$1" = "--remove" ] && SCHEDULE_HOURS=0

# Keep the minute we already have. A new one is derived from the clock, so
# routers do not all start testing on the hour.
MIN=$(sed -n "s/^\([0-9]\{1,2\}\) .*$TAG\$/\1/p" "$CRONTAB" 2>/dev/null | head -n 1)
[ -n "$MIN" ] || MIN=$(( $(date +%s) % 50 + 5 ))

case "$SCHEDULE_HOURS" in
    0)               LINE="" ;;
    1)               LINE="$MIN * * * *" ;;
    2|3|4|6|8|12)    LINE="$MIN */$SCHEDULE_HOURS * * *" ;;
    24)              LINE="$MIN 4 * * *" ;;
    *)               echo "speedtest-schedule: ignoring SCHEDULE_HOURS=$SCHEDULE_HOURS" >&2; exit 1 ;;
esac
[ -n "$LINE" ] && LINE="$LINE /root/website/speedtest-log.sh --scheduled $TAG"

OLD=$(grep "$TAG\$" "$CRONTAB" 2>/dev/null)
[ "$OLD" = "$LINE" ] && exit 0

mkdir -p /etc/crontabs
touch "$CRONTAB"
{ grep -v "$TAG\$" "$CRONTAB"; [ -z "$LINE" ] || echo "$LINE"; } > "$CRONTAB.st" || true
chmod 600 "$CRONTAB.st"
mv "$CRONTAB.st" "$CRONTAB" || exit 1

[ -z "$LINE" ] || /etc/init.d/cron enable 2>/dev/null
/etc/init.d/cron restart 2>/dev/null
exit 0
