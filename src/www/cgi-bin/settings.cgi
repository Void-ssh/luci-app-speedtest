#!/bin/sh
# GET returns the current settings, POST validates and saves them.
#
# speedtest.conf is sourced by root shells, so nothing reaches it that has not
# matched one of the patterns below. ST_AUTH is deliberately not settable here.
LOG="/tmp/speedtest-cgi.log"
. /root/website/st-common.sh
st_headers

if [ "$REQUEST_METHOD" != "POST" ]; then
    st_require_auth read
    # The file may have been edited by hand; emit only what is safe in JSON.
    j() { printf '%s' "$1" | tr -cd 'A-Za-z0-9_. @-'; }
    IFS_JSON=$(st_wg_interfaces | tr -cd 'A-Za-z0-9_.@\n-' | awk 'NF { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
    printf '{"status":"ok","bb_servers":"%s","wg_servers":"%s","wg_iface":"%s",' \
        "$(j "$BB_SERVERS")" "$(j "$WG_SERVERS")" "$(j "$WG_IFACE")"
    printf '"schedule_hours":"%s","schedule_target":"%s","live":"%s",' \
        "$(j "$SCHEDULE_HOURS")" "$(j "$SCHEDULE_TARGET")" "$(j "$ST_LIVE")"
    printf '"max_rows":"%s","max_log_lines":"%s","bb_timeout":"%s","wg_timeout":"%s",' \
        "$(j "$MAX_ROWS")" "$(j "$MAX_LOG_LINES")" "$(j "$BB_TIMEOUT")" "$(j "$WG_TIMEOUT")"
    printf '"interfaces":[%s]}\n' "$IFS_JSON"
    exit 0
fi

st_require_auth write

case "$CONTENT_LENGTH" in ''|*[!0-9]*) st_deny "Empty request" ;; esac
[ "$CONTENT_LENGTH" -le 4096 ] || st_deny "Request too large"
BODY=$(head -c "$CONTENT_LENGTH")

# Server IDs travel comma-separated, so no value ever needs URL-decoding.
# Anything outside this character set makes the whole field come back empty.
field() {
    printf '%s' "$BODY" | tr '&' '\n' | sed -n "s/^$1=\([A-Za-z0-9_.,@-]*\)\$/\1/p" | head -n 1
}
int() {  # int <field> <min> <max> <label>
    V=$(field "$1")
    case "$V" in ''|*[!0-9]*|??????*) st_deny "$4 must be a number" ;; esac
    [ "$V" -ge "$2" ] && [ "$V" -le "$3" ] || st_deny "$4 must be between $2 and $3"
}
ids() {  # ids <field> <label>
    printf '%s' "$BODY" | tr '&' '\n' | grep -q "^$1=[0-9,]*\$" || st_deny "$2 must be numeric server IDs"
    V=$(field "$1" | tr ',' ' ')
}

ids bb_servers "Broadband servers";      N_BB_SERVERS="$V"
ids wg_servers "VPN servers";            N_WG_SERVERS="$V"
N_IFACE=$(field wg_iface)
case "$N_IFACE" in ''|*,*|????????????????*) st_deny "Invalid interface name" ;; esac
int max_rows 10 5000 "History size";     N_ROWS="$V"
int max_log_lines 10 5000 "Log size";    N_LOG="$V"
int bb_timeout 30 600 "Broadband timeout"; N_BBT="$V"
int wg_timeout 30 600 "VPN timeout";     N_WGT="$V"
N_HOURS=$(field schedule_hours)
case "$N_HOURS" in 0|1|2|3|4|6|8|12|24) ;; *) st_deny "Invalid schedule" ;; esac
N_TARGET=$(field schedule_target)
case "$N_TARGET" in bb|wg|both) ;; *) st_deny "Invalid schedule target" ;; esac
N_LIVE=$(field live)
case "$N_LIVE" in 0|1) ;; *) st_deny "Invalid live setting" ;; esac

# Replace values in place, keeping the file's comments; append what is missing.
[ -f "$ST_CONF" ] || : > "$ST_CONF"
TMP="$ST_CONF.new"
{
    echo "BB_SERVERS=\"$N_BB_SERVERS\""
    echo "WG_SERVERS=\"$N_WG_SERVERS\""
    echo "WG_IFACE=\"$N_IFACE\""
    echo "SCHEDULE_HOURS=$N_HOURS"
    echo "SCHEDULE_TARGET=\"$N_TARGET\""
    echo "ST_LIVE=$N_LIVE"
    echo "MAX_ROWS=$N_ROWS"
    echo "MAX_LOG_LINES=$N_LOG"
    echo "BB_TIMEOUT=$N_BBT"
    echo "WG_TIMEOUT=$N_WGT"
} | awk '
    NR == FNR { k = $0; sub(/=.*/, "", k); v[k] = $0; order[++n] = k; next }
    match($0, /^[A-Z_]+=/) {
        k = substr($0, 1, RLENGTH - 1)
        if (k in v) {
            if (k in done) next
            done[k] = 1
            c = match($0, /[ \t]+#.*$/) ? substr($0, RSTART) : ""
            print v[k] c
            next
        }
    }
    { print }
    END { for (i = 1; i <= n; i++) if (!(order[i] in done)) print v[order[i]] }
' - "$ST_CONF" > "$TMP" && sh -n "$TMP" 2>/dev/null || { rm -f "$TMP"; st_deny "Could not write the settings"; }
chmod 644 "$TMP"
mv "$TMP" "$ST_CONF" || st_deny "Could not write the settings"

/root/website/speedtest-schedule.sh >> "$LOG" 2>&1 || st_deny "Settings saved, but the schedule could not be applied"
echo '{"status":"ok"}'
