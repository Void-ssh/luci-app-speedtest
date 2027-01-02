# Shared helpers for luci-app-speedtest. Sourced, not executed.

ST_VERSION="@VERSION@"    # stamped by build.sh

# ── Settings ────────────────────────────────────────────────────────────────
# Defaults, overridden by /etc/speedtest.conf. Edit that file (or use the
# Settings tab), not this one.
ST_CONF="/etc/speedtest.conf"
BB_SERVERS=""
WG_SERVERS=""
WG_IFACE="wgclient1"
MAX_ROWS=200
MAX_LOG_LINES=200
BB_TIMEOUT=90
WG_TIMEOUT=120
SCHEDULE_HOURS=0
SCHEDULE_TARGET="both"
ST_LIVE=1
ST_AUTH=1
[ -r "$ST_CONF" ] && . "$ST_CONF"

ST_LOCK="/tmp/speedtest.lock"
ST_CHILD="/tmp/speedtest.child"
ST_STREAM="/tmp/speedtest.stream"    # raw CLI output of the running test

# ── Lock ────────────────────────────────────────────────────────────────────
# One lock for both connections and for scheduled runs: two tests at once
# share the line and both report wrong figures.
#
# Line 1 is the worker pid ("0" until the worker has started), line 2 the start
# time, line 3 the type (bb|wg). Created with noclobber, so two concurrent
# requests cannot both win.
st_lock_create() {  # st_lock_create <pid> <type>
    ( set -C; printf '%s\n%s\n%s\n' "$1" "$(date +%s)" "$2" > "$ST_LOCK" ) 2>/dev/null
}

# Read the lock into ST_L_PID, ST_L_START, ST_L_TYPE and ST_L_AGE.
# Returns 0 while a test is really running, 1 when there is none or it is stale.
st_lock_active() {
    ST_L_PID=""; ST_L_START=""; ST_L_TYPE=""; ST_L_AGE=0
    [ -f "$ST_LOCK" ] || return 1
    { read -r ST_L_PID; read -r ST_L_START; read -r ST_L_TYPE; } < "$ST_LOCK" 2>/dev/null
    # Caught between creation and the write: somebody is just starting.
    [ -n "$ST_L_START" ] || { ST_L_TYPE="${ST_L_TYPE:-bb}"; return 0; }
    ST_L_AGE=$(( $(date +%s) - ST_L_START ))
    if [ "$ST_L_PID" = "0" ]; then
        [ "$ST_L_AGE" -lt 15 ]
        return
    fi
    if [ "$ST_L_TYPE" = "wg" ]; then _max=$(( WG_TIMEOUT + 30 )); else _max=$(( BB_TIMEOUT + 30 )); fi
    [ "$ST_L_AGE" -lt "$_max" ] && kill -0 "$ST_L_PID" 2>/dev/null
}

# Take the lock, clearing a stale one first. Returns 1 when a test is running.
st_lock_take() {  # st_lock_take <pid> <type>
    st_lock_create "$1" "$2" && return 0
    st_lock_active && return 1
    # Kill the worker and, separately, the speedtest binary it spawned:
    # killing the wrapper alone would orphan the child.
    [ -n "$ST_L_PID" ] && [ "$ST_L_PID" != "0" ] && kill "$ST_L_PID" 2>/dev/null
    _child=$(cat "$ST_CHILD" 2>/dev/null)
    [ -n "$_child" ] && kill "$_child" 2>/dev/null
    rm -f "$ST_LOCK" "$ST_CHILD"
    st_lock_create "$1" "$2" && return 0
    st_lock_active
    return 1
}

# ── IPv4 pinning ────────────────────────────────────────────────────────────
# See speedtest-log.sh. Every line we add to /etc/hosts carries the tag.
ST_HOSTS="/etc/hosts"
ST_HOSTS_TAG="# luci-app-speedtest"
ST_IPV4_HOSTS="/root/website/speedtest-ipv4-hosts"
st_unpin() {
    grep -q "$ST_HOSTS_TAG\$" "$ST_HOSTS" 2>/dev/null && sed -i "/$ST_HOSTS_TAG\$/d" "$ST_HOSTS"
    return 0
}

# ── WireGuard ───────────────────────────────────────────────────────────────
# List WireGuard interfaces. Three methods because none is universally
# available: wg(8) may not be installed, busybox ip may not support
# "type wireguard", and sysfs DEVTYPE depends on the kernel module.
st_wg_interfaces() {
    {
        wg show interfaces 2>/dev/null | tr ' ' '\n'
        ip -o link show type wireguard 2>/dev/null | awk -F': ' '{print $2}'
        for _d in /sys/class/net/*; do
            [ -r "$_d/uevent" ] || continue
            grep -q '^DEVTYPE=wireguard$' "$_d/uevent" 2>/dev/null && echo "${_d##*/}"
        done
    } | grep -v '^$' | sort -u
}

# ── CGI ─────────────────────────────────────────────────────────────────────

st_headers() {
    echo "Content-Type: application/json"
    echo "Cache-Control: no-store"
    echo ""
}

st_deny() {
    printf '{"status":"error","message":"%s"}\n' "$1"
    exit 0
}

# A LuCI session id is exactly 32 hex characters.
st_valid_sid() {
    [ ${#1} -eq 32 ] || return 1
    case "$1" in
        *[!a-fA-F0-9]*) return 1 ;;
    esac
    return 0
}

# Pull a named cookie value out of the request.
st_cookie() {
    printf '%s' "$HTTP_COOKIE" | tr ';' '\n' | \
        sed -n "s/^[[:space:]]*$1=\\([a-fA-F0-9]\\{32\\}\\)[[:space:]]*\$/\\1/p" | head -n 1
}

# Locate the caller's LuCI session id, setting ST_SID_SRC to the channel used.
#
# uhttpd exports only a fixed whitelist of request headers to CGI processes
# (proc_header_env[] in uhttpd/proc.c) - a custom header such as X-LuCI-Session
# is silently discarded and never reaches us. Authorization and Cookie are on
# that list, so those are the only two channels available.
#
# LuCI's own sysauth cookie cannot be used on its own: it is scoped to
# Path=/cgi-bin/luci and marked HttpOnly, so the browser never sends it to a
# sibling script and page JS cannot read it either. The view therefore sets a
# separate st_sid cookie scoped to /cgi-bin, and also sends the token as a
# bearer credential. Both are SameSite=Strict / preflight-protected, so the
# CSRF property the cookie check was meant to provide is preserved.
st_locate_sid() {
    _sid=$(printf '%s' "$HTTP_AUTHORIZATION" | sed -n 's/^[Bb]earer[[:space:]]\{1,\}\([a-fA-F0-9]\{32\}\)[[:space:]]*$/\1/p')
    if [ -n "$_sid" ]; then ST_SID_SRC="authorization"; return 0; fi

    _sid=$(st_cookie st_sid)
    if [ -n "$_sid" ]; then ST_SID_SRC="st_sid cookie"; return 0; fi

    _sid=$(st_cookie 'sysauth[[:alnum:]_]*')
    if [ -n "$_sid" ]; then ST_SID_SRC="sysauth cookie"; return 0; fi

    ST_SID_SRC="none"
    return 1
}

# Session check as a predicate: returns 0 when the caller holds a live LuCI
# session that was granted this app's ACL, otherwise 1 with the reason in
# $ST_AUTH_ERR. <perm> is "read" or "write", matching
# /usr/share/rpcd/acl.d/luci-app-speedtest.json.
# Set ST_AUTH=0 in /etc/speedtest.conf to bypass.
st_authorised() {  # st_authorised <read|write>
    ST_AUTH_ERR=""
    ST_SID_SRC="none"
    [ "${ST_AUTH:-1}" = "1" ] || return 0

    if ! command -v ubus >/dev/null 2>&1; then
        ST_AUTH_ERR="Session check unavailable (ubus missing)"
    elif ! st_locate_sid; then
        ST_AUTH_ERR="No session token presented - reload the Speedtest page"
    elif ! st_valid_sid "$_sid"; then
        ST_AUTH_ERR="Malformed session token"
    elif [ "$_sid" = "00000000000000000000000000000000" ]; then
        # LuCI's placeholder for "not logged in".
        ST_AUTH_ERR="Not logged in to LuCI"
    else
        _acc=$(ubus -S call session access "{\"ubus_rpc_session\":\"$_sid\",\"scope\":\"cgi-io\",\"object\":\"speedtest\",\"function\":\"$1\"}" 2>/dev/null)
        case "$_acc" in
            *'"access":true'*) return 0 ;;
            # A session's rights are fixed at login, so the first page load
            # after an upgrade lands here until the user logs in again.
            *'"access":false'*) ST_AUTH_ERR="No permission for this action - log out of LuCI and back in" ;;
            *) ST_AUTH_ERR="Session expired - log in to LuCI again" ;;
        esac
    fi

    echo "[$(date)] auth: $ST_AUTH_ERR (token source: $ST_SID_SRC)" >> "${LOG:-/dev/null}"
    return 1
}

# Fail-closed wrapper for the JSON endpoints.
st_require_auth() {  # st_require_auth <read|write>
    st_authorised "$1" || st_deny "$ST_AUTH_ERR"
}

# State-changing endpoints must not be reachable from a plain GET
# (an <img src=...> on any page the admin visits would otherwise fire them).
st_require_post() {
    [ "$REQUEST_METHOD" = "POST" ] || st_deny "POST required"
}

# Read a whitelisted key=value pair out of QUERY_STRING.
# Anchored so that e.g. "foo_type=wg" cannot satisfy a lookup for "type".
st_query() {
    printf '%s' "$QUERY_STRING" | tr '&' '\n' | \
        sed -n "s/^$1=\([A-Za-z0-9_-]*\)\$/\1/p" | head -n 1
}
