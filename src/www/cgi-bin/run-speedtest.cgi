#!/bin/sh
LOG="/tmp/speedtest-cgi.log"
. /root/website/st-common.sh
st_headers

# Whitelist: only accept known type values
case "$(st_query type)" in
    wg)    TYPE="wg"; ARG="--wg"; LOG="/tmp/speedtest-wg-cgi.log" ;;
    ""|bb) TYPE="bb"; ARG="" ;;
    *)     st_deny "Invalid type" ;;
esac

st_require_post
st_require_auth write

# Reserve the lock here, so the reply is truthful; the worker takes it over.
if ! st_lock_take 0 "$TYPE"; then
    printf '{"status":"already_running","type":"%s","age":%s}\n' "$ST_L_TYPE" "$ST_L_AGE"
    exit 0
fi

# Detached: uhttpd reaps CGI children long before a test finishes.
( /root/website/speedtest-log.sh $ARG --locked >> "$LOG" 2>&1 ) < /dev/null > /dev/null 2>&1 &

echo '{"status":"started"}'
