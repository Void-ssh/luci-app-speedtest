#!/bin/sh
LOG="/tmp/speedtest-cgi.log"
. /root/website/st-common.sh
st_headers
st_require_post
st_require_auth write

HEADER="timestamp,server,latency_ms,jitter_ms,packet_loss,download_mbps,upload_mbps,result_url,download_latency_ms,upload_latency_ms"

# Refuse while a test is in flight - truncating mid-run would drop the result.
st_lock_active && st_deny "A test is currently running"

TARGET=$(st_query target)

case "$TARGET" in
    broadband)
        echo "$HEADER" > /root/website/speedtest-results.csv
        ;;
    vpn)
        echo "$HEADER" > /root/website/speedtest-wg-results.csv
        ;;
    both)
        echo "$HEADER" > /root/website/speedtest-results.csv
        echo "$HEADER" > /root/website/speedtest-wg-results.csv
        ;;
    *)
        st_deny "Invalid target"
        ;;
esac

printf '{"status":"ok","target":"%s"}\n' "$TARGET"
