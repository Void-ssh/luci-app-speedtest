# luci-app-speedtest

A LuCI dashboard for OpenWrt that runs the Ookla Speedtest CLI against your
broadband connection **and** through a WireGuard tunnel, logs every result to
CSV, and plots the history — download, upload, latency, jitter and packet loss —
so you can see what your line actually does over time rather than at the moment
you happened to run a test.

Adds a **Status → Speedtest** page. No other LuCI pages are modified.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview-light.png" alt="Speedtest page with the latest broadband results and charts of speed, latency, jitter and packet loss">
</picture>

---

## Features

- One-click broadband and WireGuard tests from the LuCI status page
- Persistent CSV history with charts for speed, latency/jitter and packet loss
- Separate history and statistics for each connection, side by side
- Download and upload dials that sweep live while a test runs, with a
  server-side watchdog so a hung test can't wedge the UI
- Every result shown against your own usual range, so you can tell a bad day
  from a normal one
- Bufferbloat: how much the latency rises while the line is busy, graded A+ to F
- Latency, jitter, bufferbloat and packet loss coloured from green to red by how
  good they are
- Optional automatic tests, from hourly to once a day
- Settings tab for servers, schedule, time limits and history size
- Drawn with stock LuCI widgets and the active theme's own colours
- Failures are recorded, not silently dropped — timeouts and errors appear as
  rows with the server that was tried, so a gap in the chart always has a reason
- Chart.js is bundled locally, so the dashboard still renders when the WAN or
  the VPN is down — which is exactly when you want to look at it
- All endpoints require a valid LuCI session

## Screenshots

Shown with sample data and the Footstrap theme. The page takes its look from
whichever LuCI theme you use.

**Live speeds while a test runs**

![A broadband test in progress, showing the current download speed](docs/screenshots/live.png)

**Settings**

![Settings tab with schedule, servers and time limits](docs/screenshots/settings.png)

<details>
<summary><b>Full page and phone layout</b></summary>

![Full page with separate broadband and WireGuard sections](docs/screenshots/full-page.png)

<img src="docs/screenshots/phone.png" width="320" alt="The same page on a phone">

</details>

## Requirements

| | |
|---|---|
| OpenWrt | 21.02 – 24.10 (`.ipk`) or 25.12+ (`.apk`) |
| Web server | `uhttpd` (the OpenWrt default) |
| Packages | `luci-base`, `rpcd`, `ubus` |
| Ookla CLI | installed separately at `/root/speedtest` — see below |
| WireGuard | optional; only needed for the VPN half of the dashboard |

Architecture-independent — the package is all shell, JavaScript and JSON.

**Tested only on GL.iNet routers** — one running OpenWrt 21.02 (`.ipk`) and one
running 25.12 (`.apk`). It uses nothing GL.iNet-specific and should work on any
OpenWrt build with uhttpd and LuCI, but that is reasoning rather than evidence.
Reports from other hardware are welcome.

## Installing

Download the file matching your OpenWrt version from
[Releases](../../releases), copy it to the router, and install:

```sh
# OpenWrt 21.02 - 24.10
opkg install ./luci-app-speedtest_1.4.2_all.ipk

# OpenWrt 25.12 and newer
apk add --allow-untrusted ./luci-app-speedtest-1.4.2-r1.apk
```

`--allow-untrusted` is needed because the package isn't signed with a key your
router trusts. Inspect it first if you'd rather not take that on faith.

### Install the Ookla CLI

The package deliberately doesn't bundle the Speedtest binary — it's
closed-source, architecture-specific, and comes with its own licence terms.
Install it yourself, picking the right architecture:

```sh
cd /root
wget -qO st.tgz https://install.speedtest.net/app/cli/ookla-speedtest-1.3.0-linux-aarch64.tgz
tar -xzf st.tgz speedtest
chmod +x /root/speedtest
rm st.tgz

# accept the licence once, interactively
HOME=/root /root/speedtest --accept-license --accept-gdpr
```

Swap `aarch64` for `armhf`, `x86_64` or `mips` (see
[speedtest.net/apps/cli](https://www.speedtest.net/apps/cli)). Run it once by
hand before using the dashboard — the first run prints licence text that would
otherwise confuse the parser.

## Configuration

Use **Status → Speedtest → Settings**, or edit `/etc/speedtest.conf` directly;
both change the same file. `ST_AUTH` can only be changed in the file. After
changing the schedule by hand, run `/root/website/speedtest-schedule.sh` to
update cron.

Every automatic test transfers real data, often more than 1 GB on a fast line.

Your edits survive package upgrades:
on `.ipk` it's registered as a conffile, and on `.apk` the package owns
`speedtest.conf.default` and only seeds the live file when it's missing.

```sh
BB_SERVERS=""              # Ookla server IDs; empty "" = auto-select
WG_SERVERS=""              # same, for tests through the tunnel
WG_IFACE="wgclient1"       # override; auto-detected if this has no IP
MAX_ROWS=200               # CSV rows kept per connection
MAX_LOG_LINES=200
BB_TIMEOUT=90              # seconds before a broadband test is killed
WG_TIMEOUT=120
SCHEDULE_HOURS=0           # 0 = off, or 1 2 3 4 6 8 12 24
SCHEDULE_TARGET="both"     # bb, wg or both
ST_LIVE=1                  # 0 = no live speeds, plain CLI output
ST_AUTH=1                  # 1 = require a LuCI login with access to this app
```

Both server lists default to empty, which lets the CLI pick the nearest server
automatically. That's the right choice for most setups. Pinning IDs is worth
doing if auto-selection keeps landing on a congested server, or if you want a
consistent reference point across months of history — one ID is picked at random
per run, which spreads load and stops a single busy server from skewing the
picture. List candidates with:

```sh
HOME=/root /root/speedtest --servers   # older builds: -L
```

Note that `--servers` only lists the closest handful. A server missing from that
list may still be reachable and fast, so it's worth testing IDs directly before
ruling them out.

For the VPN half, auto-selection is usually the better choice regardless: VPN
providers often block or throttle specific Ookla endpoints, and a pinned ID that
stops responding shows up as repeated timeouts rather than an obvious error.

After editing, reload the page — the config is read at the start of each test.

## How it works

The LuCI view is a client-side JavaScript page that talks to CGI scripts
under `/www/cgi-bin`. Those scripts validate the caller's LuCI session, then
hand off to `speedtest-log.sh`, which runs the Ookla binary, parses its CSV
output and appends a row.

```
LuCI view (speedtest.js)
    │  fetch() + session token
    ▼
/www/cgi-bin/{run-speedtest,status,get-results,clear-results,settings}.cgi
    │  st-common.sh: session check, POST enforcement, input whitelisting
    ▼
/root/website/speedtest-log.sh
    │  named FIFO (the CLI exits via SIGABRT after printing)
    ▼
/root/website/speedtest-{,wg-}results.csv
```

A few implementation details that are less obvious than they look:

- **The Ookla CLI aborts via `SIGABRT` after printing its result**, so naive
  command substitution or a plain redirect loses the output. Results are drained
  through a named FIFO with an explicit reader.
- **One lock covers both connections and scheduled runs.** Two tests at once
  would share the line and both report wrong figures. A scheduled test that finds
  the lock taken is skipped and logged.
- **Live speeds come from `--format=jsonl`**, which streams one event per line.
  If your CLI build misbehaves with it, turn off "Live speeds" in Settings.
- **Its throughput fields are bytes per second**, not bits — divide by 125000
  for Mbps, not 1000000.
- **Pinned VPN servers are tested over IPv4 when they have to be.** Given a
  server with both kinds of address, CLI 1.2.0 picks IPv6, which a tunnel with only
  an IPv4 address can't carry. It has no IPv4-only option, so the worker puts the
  server's IPv4 address in `/etc/hosts` for the length of the test, tagged
  `# luci-app-speedtest`, and remembers the server in
  `/root/website/speedtest-ipv4-hosts`.
- **Tests outlive the CGI process** that started them. uhttpd reaps CGI children
  quickly, so the worker is detached and tracked through a lock file, with the
  Ookla process's own PID recorded separately so a stale lock can reap it.
- **Results are never served from `/www` directly.** They're read back through
  an authenticated endpoint, so your history isn't world-readable on the LAN.

### Bufferbloat

The Ookla CLI measures latency three times: on the idle line, during the
download and during the upload. Bufferbloat is the worse of the two loaded
figures minus the idle one. The grades are the ones Waveform's test and others
use:

| Added latency | Grade | Effect |
|---|---|---|
| under 5 ms | A+ | none |
| 5 to 30 ms | A | hard to notice |
| 30 to 60 ms | B | calls and games may suffer a little |
| 60 to 200 ms | C | worth fixing, for example with SQM |
| 200 to 400 ms | D | calls and games suffer badly |
| 400 ms or more | F | the line is hard to use while busy |

The test runs on the router, so this covers the line and not your Wi-Fi. On very
fast lines the router's own load can add a little. The figures come with the
detailed output, so they are missing when `ST_LIVE=0`.

### Colours

A strip's position shows how a figure compares with your own history. Its colour
shows how good it is in itself, on a continuous scale:

| | Green | Amber | Red |
|---|---|---|---|
| Latency | up to 50 ms | 100 ms | from 200 ms |
| Bufferbloat | up to 30 ms | 60 ms | from 400 ms |
| Jitter | up to 10 ms | 20 ms | from 50 ms |
| Packet loss | none | 1% | from 5% |

These limits are rules of thumb for calls and games. A VPN to another country
can't reach the green range for latency if the distance is too great.

### Authentication

Every endpoint requires a LuCI session holding this app's ACL, checked with
`ubus call session access`. Viewing needs the `read` permission; running tests,
clearing results and saving settings need `write`, and also require `POST`. LuCI
fixes a session's permissions at login, so after installing or upgrading, log
out and back in once.

Getting a session token to a bare CGI script under uhttpd is more awkward than
it looks: LuCI's `sysauth` cookie is scoped to `Path=/cgi-bin/luci` and marked
`HttpOnly`, so it is neither sent to sibling scripts nor readable from page
JavaScript; and uhttpd forwards only a fixed whitelist of request headers to CGI
processes, so a custom header never arrives. The view therefore sends the
session id as `Authorization: Bearer` with a `SameSite=Strict` cookie as a
second channel — both are on uhttpd's whitelist, and both keep the CSRF
protection that the original cookie provided.

If session validation misbehaves on your build, `ST_AUTH=0` disables it. Check
`/tmp/speedtest-cgi.log` first — it records why each rejection happened and
which channel the token arrived on.

## Building from source

```sh
git clone https://github.com/YOUR-USERNAME/luci-app-speedtest.git
cd luci-app-speedtest
./build.sh          # or: ./build.sh ipk   /   ./build.sh apk
```

Both packages land in `dist/`. The `.apk` build needs `python3`; the `.ipk`
build needs only a POSIX shell and `tar`. Builds are reproducible — timestamps
are pinned to `SOURCE_DATE_EPOCH`, so the same source always yields
byte-identical output.

To build with your own server IDs baked in, so a fresh install comes up
pre-configured:

```sh
ST_LOCAL_CONF=~/speedtest-local.conf ./build.sh
```

Keep that file **outside** the repository. `.gitignore` covers the obvious
names, but GitHub's web upload page ignores `.gitignore` entirely — anything
sitting inside the folder when you drag it in gets published.

```
src/                    files as installed on the router
packaging/ipk/          control, conffiles, postinst, prerm
packaging/apk/          post-install, post-upgrade, pre-deinstall
tools/mkapk.py          apk writer (format notes are in the docstring)
```

Both formats install the same `src/` tree; only the config-preservation
mechanism differs, because apk has no direct equivalent of opkg's `conffiles`.

The apk lifecycle scripts are stored without their leading dot and renamed
during the build. apk requires them dotted inside the package, but hidden files
are invisible to most file pickers and get dropped by GitHub's web uploader,
which produces a package that installs without ever running its scripts.

## Troubleshooting

**Buttons do nothing, or "session may have expired"** — hard-reload the page
(`Ctrl-Shift-R`); a cached copy of `speedtest.js` won't send the session token.
Then check `/tmp/speedtest-cgi.log`.

**Every test records `ERROR`** — check the CLI works standalone:
`HOME=/root /root/speedtest --accept-license --accept-gdpr`. Nine times out of
ten the licence hasn't been accepted, or the binary is the wrong architecture.

**VPN tests record `ERROR [no-wg-ip]`** — no WireGuard interface has an IPv4
address, so there was nothing to bind the test to. Usually the tunnel simply
isn't connected. List what exists with `ip link show type wireguard`; if an
interface is up and addressed but still not used, set `WG_IFACE` to its name.

**Tests record `ERROR [ookla-limit]`** — Ookla is refusing them because there
were too many. It doesn't publish the limit, and it can take hours to clear.
Testing again meanwhile may prolong it, so wait, and schedule tests less often.

**VPN tests time out against specific servers** — many VPN providers block or
throttle particular Ookla endpoints. Set `WG_SERVERS=""` to auto-select.

**Charts are blank but the table has rows** — the browser failed to load
Chart.js. It's bundled at
`/www/luci-static/resources/speedtest/chart.umd.min.js`; check it exists.

Logs: `/tmp/speedtest-cgi.log` and `/tmp/speedtest-wg-cgi.log`.
Data: `/root/website/speedtest-results.csv` and `speedtest-wg-results.csv`.
Both CSVs survive package removal.

## Licence

GPL-2.0. Chart.js is bundled under the MIT licence.

The Ookla Speedtest CLI is **not** included and is not covered by this licence —
it's proprietary software with its own terms, which you accept when you run it.
