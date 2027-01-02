#!/bin/sh
export HOME=/root
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/root

. /root/website/st-common.sh

HEADER="timestamp,server,latency_ms,jitter_ms,packet_loss,download_mbps,upload_mbps,result_url,download_latency_ms,upload_latency_ms"

#   speedtest-log.sh               test broadband
#   speedtest-log.sh --wg          test the WireGuard tunnel
#   speedtest-log.sh --scheduled   test whatever SCHEDULE_TARGET names (cron)
#   --locked                       the caller already holds the lock
WG=0
LOCKED=0
SCHEDULED=0
for arg in "$@"; do
    case "$arg" in
        --wg)        WG=1 ;;
        --locked)    LOCKED=1 ;;
        --scheduled) SCHEDULED=1 ;;
    esac
done

if [ "$SCHEDULED" = "1" ]; then
    case "$SCHEDULE_TARGET" in bb|both) "$0" ;; esac
    case "$SCHEDULE_TARGET" in wg|both) "$0" --wg ;; esac
    exit 0
fi

if [ "$WG" = "1" ]; then
    TYPE="wg"
    DATAFILE="/root/website/speedtest-wg-results.csv"
    LOG="/tmp/speedtest-wg-cgi.log"
    TIMEOUT="$WG_TIMEOUT"
    SERVER_LIST="$WG_SERVERS"
else
    TYPE="bb"
    DATAFILE="/root/website/speedtest-results.csv"
    LOG="/tmp/speedtest-cgi.log"
    TIMEOUT="$BB_TIMEOUT"
    SERVER_LIST="$BB_SERVERS"
fi

mkdir -p /root/website
[ -f "$DATAFILE" ] || echo "$HEADER" > "$DATAFILE"
# Files from before 1.4.0 lack the last two columns. Their rows stay as they are.
case "$(head -n 1 "$DATAFILE")" in
    "$HEADER")   ;;
    timestamp,*) sed -i "1s/.*/$HEADER/" "$DATAFILE" ;;
esac

log()    { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
record() { echo "$(date '+%Y-%m-%d %H:%M:%S'),$1,0,0,0,0,0,,," >> "$DATAFILE"; }

if [ "$LOCKED" = "1" ]; then
    # The CGI reserved the lock with pid 0; put the real pid in it.
    printf '%s\n%s\n%s\n' "$$" "$(date +%s)" "$TYPE" > "$ST_LOCK"
elif ! st_lock_take "$$" "$TYPE"; then
    log "skipped: a $ST_L_TYPE test is already running"
    exit 0
fi

FIFO="/tmp/st_fifo_$$"
ERRFILE="/tmp/st_err_$$"
# Only while the lock is still ours: a worker reaped as stale must not take
# down the lock of the test that replaced it.
cleanup() {
    rm -f "$FIFO" "$ERRFILE"
    [ "$(head -n 1 "$ST_LOCK" 2>/dev/null)" = "$$" ] || return
    st_unpin
    rm -f "$ST_STREAM" "$ST_CHILD" "$ST_LOCK"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# ── Bind address (VPN only) ─────────────────────────────────────────────────
BIND_OPT=""
if [ "$WG" = "1" ]; then
    # Detect the WG client's local IP. Ookla's CLI fails to bind if the
    # address passed to -i isn't assigned to a local interface.
    #
    # The interface name is not consistent across firmware: GL.iNet uses
    # wgclient1 on some builds and wgclient2 on others, and a second tunnel
    # shifts the numbering again. So the configured name is tried first, then
    # any WireGuard interface that actually has an IPv4 address. WG_IFACE is
    # therefore an override for multi-tunnel setups rather than a requirement.
    iface_ip() {
        ip -4 addr show "$1" 2>/dev/null | awk '/inet /{print $2; exit}' | cut -d/ -f1
    }

    WG_IP=$(iface_ip "$WG_IFACE")

    if [ -z "$WG_IP" ]; then
        for _if in $(st_wg_interfaces); do
            _ip=$(iface_ip "$_if")
            if [ -n "$_ip" ]; then
                log "note: $WG_IFACE has no IPv4 address, using $_if instead"
                WG_IFACE="$_if"
                WG_IP="$_ip"
                break
            fi
        done
    fi

    if [ -z "$WG_IP" ]; then
        record "ERROR [no-wg-ip]"
        _found=$(st_wg_interfaces | tr '\n' ' ')
        log "ERROR: no WireGuard interface has an IPv4 address."
        log "       configured WG_IFACE=$WG_IFACE; interfaces present: ${_found:-none}"
        log "       Is the tunnel connected? Set WG_IFACE in /etc/speedtest.conf."
        exit 1
    fi

    BIND_OPT="-i $WG_IP"
fi

# ── Server selection ────────────────────────────────────────────────────────
# Seeded with the pid as well as the clock, so two runs inside the same
# second don't pick the same server.
if [ -n "$SERVER_LIST" ]; then
    RANDOM_ID=$(echo "$SERVER_LIST" | tr ' ' '\n' | \
        awk -v s=$$ 'BEGIN{srand(); srand(int(rand()*100000)+s)} NF{a[++n]=$0} END{if(n) print a[int(rand()*n)+1]}')
    SERVER_OPT="--server-id=$RANDOM_ID"
else
    SERVER_OPT=""
    RANDOM_ID="auto"
fi

[ -x /root/speedtest ] || {
    record "ERROR [svr:$RANDOM_ID]"
    log "ERROR: /root/speedtest not found or not executable"
    exit 1
}

log "starting: WG=$WG server=$RANDOM_ID timeout=${TIMEOUT}s"

# ── Run ─────────────────────────────────────────────────────────────────────
# The Ookla CLI aborts via SIGABRT after printing its result, so stdout is
# drained through a FIFO with an explicit reader that we kill ourselves.

# With ST_LIVE the CLI streams one JSON event per line, which status.cgi reads
# while the test runs; the last event is the result. ST_LIVE=0 is the plain
# CSV output used up to 1.0.6, for CLI builds where streaming misbehaves.
if [ "$ST_LIVE" = "1" ]; then
    FORMAT_OPT="--format=jsonl --progress=yes"
else
    FORMAT_OPT="--format=csv --progress=no"
fi

# Run the CLI with stdout in $ST_STREAM and stderr in $ERRFILE. Sets EXIT.
start_cli() {  # start_cli <timeout> <options...>
    _limit="$1"; shift
    rm -f "$FIFO"
    if ! mkfifo "$FIFO" 2>/dev/null; then
        record "ERROR [svr:$RANDOM_ID]"
        log "ERROR: could not create FIFO $FIFO"
        exit 1
    fi

    cat < "$FIFO" > "$ST_STREAM" &
    READER=$!

    /root/speedtest --accept-license --accept-gdpr \
        $BIND_OPT $SERVER_OPT "$@" > "$FIFO" 2> "$ERRFILE" &
    ST_PID=$!

    # Publish the child pid so a stale lock can reap it.
    echo "$ST_PID" > "$ST_CHILD"

    # Watchdog - shell-based, no reliance on the BusyBox timeout applet. The trap
    # takes the sleep down with it; otherwise every test leaves one behind.
    ( trap 'kill "$_s" 2>/dev/null; exit 0' TERM
      sleep "$_limit" &
      _s=$!
      wait "$_s"
      if kill -0 "$ST_PID" 2>/dev/null; then
          log "watchdog: killing $ST_PID after ${_limit}s"
          kill "$ST_PID" 2>/dev/null
      fi
    ) > /dev/null 2>&1 &
    WD_PID=$!
}

finish_cli() {
    wait "$ST_PID"
    EXIT=$?
    kill "$WD_PID" 2>/dev/null
    wait "$WD_PID" 2>/dev/null
}

stop_reader() {
    kill "$READER" 2>/dev/null
    wait "$READER" 2>/dev/null
}

run_test() {  # run_test <timeout>; sets EXIT and RAW
    start_cli "$1" $FORMAT_OPT
    finish_cli

    # Let the reader drain what is left in the pipe before stopping it.
    if [ "$ST_LIVE" = "1" ]; then
        for _i in 1 2; do
            grep -q '"type":"result"' "$ST_STREAM" 2>/dev/null && break
            kill -0 "$READER" 2>/dev/null || break
            [ "$EXIT" = "143" ] && break
            sleep 1
        done
    fi
    stop_reader

    if [ "$ST_LIVE" = "1" ]; then
        RAW=$(grep '"type":"result"' "$ST_STREAM" 2>/dev/null | tail -n 1)
        [ -n "$RAW" ] || grep '"level":"error"' "$ST_STREAM" 2>/dev/null | tail -n 3 >> "$LOG"
    else
        RAW=$(cat "$ST_STREAM" 2>/dev/null)
    fi
    # Through an IPv4-only tunnel, a test that works still reports a failed bind
    # for every IPv6 attempt: dozens of lines, which would push older tests out.
    if [ -n "$RAW" ]; then
        grep -v 'bind(' "$ERRFILE" >> "$LOG" 2>/dev/null
    else
        cat "$ERRFILE" >> "$LOG" 2>/dev/null
    fi
    log "exit=$EXIT raw=$RAW"
}

# ── IPv4 pinning (VPN only) ─────────────────────────────────────────────────
# A tunnel usually has only an IPv4 address. When a server also has an IPv6
# one, the CLI prefers it, cannot open an IPv6 socket bound to the tunnel's
# IPv4 address, and gives up ("bind(...)", "Cannot open socket"). It has no
# IPv4-only option, but it does read /etc/hosts, so the server's IPv4 address
# goes in there for the length of the test and cleanup() takes it out again.
#
# Servers that needed this are remembered, one "ID hostname" per line, so that
# later tests get it right first time. The address itself is looked up fresh.
#
# Bind errors alone prove nothing, as tests that work report them too. What
# matters is that the test gave up within seconds, in the latency stage.
ipv6_failed() {  # ipv6_failed <seconds the test ran>
    [ -z "$RAW" ] && [ "$1" -le 15 ] && [ "$EXIT" != "143" ] && ! rate_limited &&
        grep -qiE 'bind\(|cannot open socket' "$ERRFILE" "$ST_STREAM" 2>/dev/null
}

# Ookla refuses tests for a while after too many of them (exit code 173).
rate_limited() {
    [ "$EXIT" = "173" ] || grep -qi 'limit reached' "$ERRFILE" "$ST_STREAM" 2>/dev/null
}

# Only the verbose log names the host, before anything is transferred, so the
# CLI is stopped as soon as the name is there.
find_host() {
    _exit="$EXIT"
    start_cli 15 --format=csv --progress=no -v -v
    HOST=""
    for _n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
        kill -0 "$ST_PID" 2>/dev/null; _gone=$?
        HOST=$(cat "$ERRFILE" "$ST_STREAM" 2>/dev/null | \
            sed -n 's/.*against host:port \([A-Za-z0-9.-]\{1,\}\):[0-9].*/\1/p' | head -n 1)
        [ -n "$HOST" ] || [ "$_gone" != "0" ] && break
        sleep 1
    done
    kill "$ST_PID" 2>/dev/null
    finish_cli
    stop_reader
    EXIT="$_exit"    # the test's own exit code is the one to report
    [ -n "$HOST" ]
}

pin_ipv4() {  # pin_ipv4 <hostname>
    # An entry somebody added by hand stays in charge.
    awk -v h="$1" '{ sub(/#.*/, ""); for (i = 2; i <= NF; i++) if ($i == h) f = 1 } END { exit !f }' \
        "$ST_HOSTS" 2>/dev/null && return 1
    _ip=$(nslookup "$1" 2>/dev/null | awk '
        /^Name:/ { n = 1 }
        n && /^Address/ {
            for (i = 2; i <= NF; i++)
                if ($i ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ && $i != "0.0.0.0") { print $i; exit }
        }')
    [ -n "$_ip" ] || { log "note: no IPv4 address found for $1"; return 1; }
    # The file may lack a final newline.
    [ -z "$(tail -c 1 "$ST_HOSTS" 2>/dev/null)" ] || echo >> "$ST_HOSTS"
    echo "$_ip $1 $ST_HOSTS_TAG" >> "$ST_HOSTS" || return 1
    log "using IPv4 for $1 ($_ip)"
}

st_unpin    # left behind if the last test was cut off by a reboot

PIN=0
[ "$WG" = "1" ] && [ "$RANDOM_ID" != "auto" ] && PIN=1

if [ "$PIN" = "1" ]; then
    HOST=$(awk -v id="$RANDOM_ID" '$1 == id && $2 ~ /^[A-Za-z0-9.-]+$/ { print $2; exit }' "$ST_IPV4_HOSTS" 2>/dev/null)
    [ -n "$HOST" ] && pin_ipv4 "$HOST"
fi

START=$(date +%s)
run_test "$TIMEOUT"

if [ "$PIN" = "1" ] && ipv6_failed $(( $(date +%s) - START )); then
    log "server $RANDOM_ID could not be reached from $WG_IP, trying again over IPv4"
    st_unpin
    if ! find_host; then
        log "note: could not find the hostname of server $RANDOM_ID"
    elif pin_ipv4 "$HOST"; then
        # Both attempts together stay within the limit the lock allows for.
        run_test $(( TIMEOUT - $(date +%s) + START ))
        if [ -n "$RAW" ]; then
            { awk -v id="$RANDOM_ID" '$1 != id' "$ST_IPV4_HOSTS" 2>/dev/null
              echo "$RANDOM_ID $HOST"; } > "$ST_IPV4_HOSTS.tmp" && mv "$ST_IPV4_HOSTS.tmp" "$ST_IPV4_HOSTS"
        fi
    fi
fi

TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S')

if [ -z "$RAW" ]; then
    if rate_limited; then
        record "ERROR [ookla-limit]"
        log "ERROR: Ookla is refusing tests from here for now (too many requests)"
    elif [ "$EXIT" = "143" ] || [ "$EXIT" = "137" ]; then
        record "TIMEOUT [svr:$RANDOM_ID]"
        log "ERROR: timed out after ${TIMEOUT}s (server=$RANDOM_ID)"
    else
        record "ERROR [svr:$RANDOM_ID]"
        log "ERROR: no output (exit $EXIT, server=$RANDOM_ID)"
    fi
    exit 1
fi

# ── Parse ───────────────────────────────────────────────────────────────────
# One awk pass emits each field on its own line; a here-doc feeds them into
# read. Nothing is eval'd or sourced, so a hostile server name cannot inject
# shell code, and field values may contain spaces without special handling.
# The splitter is quote-aware: commas inside quoted fields are protected
# first (US separator \037), then folded to spaces so they cannot corrupt
# our own flat CSV.
parse_csv() {
    awk -F',' '
NR==1 {
    line=""; inq=0; n=length($0)
    for (i = 1; i <= n; i++) {
        c = substr($0, i, 1)
        if (c == "\"") { inq = 1 - inq; continue }
        if (c == "," && inq == 1) c = "\037"
        line = line c
    }
    split(line, f, ",")
    gsub(/\037/, " ", f[1]); gsub(/\037/, "", f[10])
    printf "%s\n%s\n%s\n%s\n%.2f\n%.2f\n%s\n",
        f[1], f[3], f[4],
        (length(f[5]) ? f[5] : "N/A"),
        (f[6] + 0) / 125000, (f[7] + 0) / 125000,
        f[10]
    exit
}'
}

# The same seven lines out of a jsonl result event, then two more: the latency
# during the download and during the upload. They are not read in CSV mode,
# where the order of the later columns is undocumented. Every object read here is
# cut out by its own key first, so equal field names elsewhere in the event
# (there are several "name" and "latency") cannot be picked up by mistake.
parse_json() {
    awk '
function obj(t, k,   p, i, c, d, q) {        # body of "k":{...}, nesting-aware
    p = index(t, "\"" k "\":{")
    if (!p) return ""
    t = substr(t, p + length(k) + 3)
    d = 0; q = 0
    for (i = 1; i <= length(t); i++) {
        c = substr(t, i, 1)
        if (q) { if (c == "\\") i++; else if (c == "\"") q = 0; continue }
        if (c == "\"") q = 1
        else if (c == "{") d++
        else if (c == "}" && --d == 0) return substr(t, 1, i)
    }
    return ""
}
function num(t, k) {
    if (!match(t, "\"" k "\":-?[0-9][0-9.eE+-]*")) return ""
    return substr(t, RSTART + length(k) + 3, RLENGTH - length(k) - 3)
}
function str(t, k,   p, i, c, o) {
    p = index(t, "\"" k "\":\"")
    if (!p) return ""
    t = substr(t, p + length(k) + 4)
    o = ""
    for (i = 1; i <= length(t); i++) {
        c = substr(t, i, 1)
        if (c == "\"") break
        if (c == "\\") {
            c = substr(t, ++i, 1)
            if (c == "u") { i += 4; c = "?" }
            else if (c != "/") c = " "
        }
        o = o ((c == ",") ? " " : c)
    }
    return o
}
function ms(v) { return length(v) ? sprintf("%.2f", v) : "" }
NR==1 {
    ping = obj($0, "ping"); srv = obj($0, "server"); res = obj($0, "result")
    down = obj($0, "download"); up = obj($0, "upload")
    name = str(srv, "name"); loc = str(srv, "location")
    if (name != "" && loc != "") name = name " - " loc
    loss = num($0, "packetLoss")
    printf "%s\n%.2f\n%.2f\n%s\n%.2f\n%.2f\n%s\n%s\n%s\n",
        name, num(ping, "latency"), num(ping, "jitter"),
        (length(loss) ? sprintf("%.2f", loss) : "N/A"),
        (num(down, "bandwidth") + 0) / 125000,
        (num(up, "bandwidth") + 0) / 125000,
        str(res, "url"),
        ms(num(obj(down, "latency"), "iqm")), ms(num(obj(up, "latency"), "iqm"))
    exit
}'
}

if [ "$ST_LIVE" = "1" ]; then
    PARSED=$(printf '%s\n' "$RAW" | tr -d '\r' | parse_json)
else
    PARSED=$(printf '%s\n' "$RAW" | tr -d '\r' | parse_csv)
fi

{ IFS= read -r SERVER
  IFS= read -r LATENCY
  IFS= read -r JITTER
  IFS= read -r PKT_LOSS
  IFS= read -r DL_MBPS
  IFS= read -r UL_MBPS
  IFS= read -r RESULT_URL
  IFS= read -r DL_LATENCY
  IFS= read -r UL_LATENCY
} <<PARSE_EOF
$PARSED
PARSE_EOF

if [ -z "$SERVER" ]; then
    record "ERROR [svr:$RANDOM_ID]"
    log "ERROR: unparseable output (server=$RANDOM_ID)"
    exit 1
fi

echo "$TIMESTAMP,$SERVER,$LATENCY,$JITTER,$PKT_LOSS,$DL_MBPS,$UL_MBPS,$RESULT_URL,$DL_LATENCY,$UL_LATENCY" >> "$DATAFILE"
log "OK: $SERVER DL=${DL_MBPS} UL=${UL_MBPS} lat=${LATENCY} loss=${PKT_LOSS} loaded=${DL_LATENCY:--}/${UL_LATENCY:--}"

# ── Trim ────────────────────────────────────────────────────────────────────
trim() {  # trim <file> <max-data-rows> <keep-header:0|1>
    _lines=$(wc -l < "$1")
    _limit=$(( $2 + $3 ))
    [ "$_lines" -gt "$_limit" ] || return 0
    _tmp="$1.tmp"
    [ "$3" = "1" ] && head -n 1 "$1" > "$_tmp" || : > "$_tmp"
    tail -n "$2" "$1" >> "$_tmp"
    mv "$_tmp" "$1"
}

trim "$DATAFILE" "$MAX_ROWS" 1
trim "$LOG" "$MAX_LOG_LINES" 0
