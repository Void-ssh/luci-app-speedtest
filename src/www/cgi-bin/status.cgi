#!/bin/sh
# What the running test is doing right now. Polled while a test is in flight.
LOG="/tmp/speedtest-cgi.log"
. /root/website/st-common.sh
st_headers
st_require_auth read

if ! st_lock_active; then
    echo '{"status":"ok","running":false}'
    exit 0
fi

# The last complete event wins; the final line may still be half written.
LIVE=$(tail -n 4 "$ST_STREAM" 2>/dev/null | awk '
function num(k) {
    if (!match($0, "\"" k "\":-?[0-9][0-9.eE+-]*")) return 0
    return substr($0, RSTART + length(k) + 3, RLENGTH - length(k) - 3) + 0
}
!/}[ \t\r]*$/ { next }
/"type":"ping"/     { o = sprintf("\"phase\":\"ping\",\"progress\":%.3f,\"value\":%.2f", num("progress"), num("latency")) }
/"type":"download"/ { o = sprintf("\"phase\":\"download\",\"progress\":%.3f,\"value\":%.2f", num("progress"), num("bandwidth") / 125000) }
/"type":"upload"/   { o = sprintf("\"phase\":\"upload\",\"progress\":%.3f,\"value\":%.2f", num("progress"), num("bandwidth") / 125000) }
END { if (o != "") print "," o }')

printf '{"status":"ok","running":true,"type":"%s","age":%s%s}\n' "$ST_L_TYPE" "$ST_L_AGE" "$LIVE"
