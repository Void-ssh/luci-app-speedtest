# Changelog

Notable changes to this project. Newest first.

## 1.4.2

- Show bufferbloat: how much the latency rises while the line is busy. It has
  its own strip with a grade from A+ to F, a column in the history table, and a dashed
  "Under load" line in the latency chart. Older results have no figure for it,
  and it needs "Live speeds" to be on.
- Colour latency, bufferbloat, jitter and packet loss by how good they are, from
  green through amber to red. The history table colours only what stands out.
- Fix VPN tests failing with "Cannot open socket" against pinned servers that
  have both IPv4 and IPv6 addresses. The CLI chose IPv6, which a tunnel with
  only an IPv4 address cannot use. Such a server is now tested over IPv4, using
  an `/etc/hosts` entry that exists only while the test runs. Speedtest CLI 1.3.0
  no longer has this problem; the fix is for 1.2.0.
- Count only the tests that report packet loss when saying how many saw any.
- Say so when Ookla refuses a test because there were too many, instead of
  reporting it as a failure of the server.
- Keep the VPN log readable. Every successful test could add dozens of harmless
  `bind(...)` lines, which pushed older tests out.
- Show upload in blue instead of blue to violet, and jitter in teal.
- Show the app and CLI versions at the foot of the page, with a note when the
  browser is still using an older copy of it.
- Point the install instructions to Speedtest CLI 1.3.0. 1.2.0 still works.

## 1.3.0

- Show download and upload on dials, which sweep live while a test runs.
- Mark the usual range (where four out of five tests land) and the average next
  to the latest result, so an unusual one stands out. Shown from five tests on.
- Show latency, jitter and packet loss as strips against their own usual range.
- Stronger colours in the charts, still mixed from the active theme's palette.
- Draw packet loss as bars, and say how many tests saw any.
- Add speed bars to the history table, so slow tests are easy to spot.
- Remove the page heading and the "Test complete" banner, which moved the page.

## 1.2.0

After upgrading, log out of LuCI and back in: permissions are fixed at login.

- Show download, upload and latency live while a test runs, with a progress bar
  driven by the test itself. `ST_LIVE=0` returns to the previous output format.
- Automatic tests, every 1 to 24 hours, on either connection or both.
- Settings tab for servers, interface, schedule, time limits and history size.
- Use one lock for broadband, VPN and scheduled tests. Two could previously run
  at once and distort each other's results.
- Check this app's own LuCI permission instead of accepting any login. Read
  access can view; write access is needed to test, clear or change settings.
- Pick up a test already in progress when the page is opened.
- Stop leaving a stray `sleep` process behind after every test.
- Keep `/etc/speedtest.conf` when `opkg` would replace an unedited copy.

## 1.1.0

- Redesign the page on stock LuCI cards, buttons, tables, alerts and dialogs,
  with colours taken from the theme. It now follows the active theme's palette,
  font and rounding, and charts recolour live when the theme changes.
- Fix tests never being reported as finished once the history reached
  `MAX_ROWS`. Completion was detected by row count, which stops growing when
  each new result trims an old one.
- Fix summary figures staying on screen after the results were cleared.
- Fix chart tooltips being unreadable on light themes.
- Scale charts to the data instead of fixed 2000 Mbps / 500 Mbps / 100% axes.
- Point broadband failures at the broadband log rather than the VPN one.
- Follow a test already started from another tab instead of refusing.
- Remove the CDN fallback for Chart.js; only the bundled copy is loaded.
- Show results without waiting for Chart.js, and skip redraws when nothing changed.

## 1.0.6

- Fix the "Clear both" button rendering as solid red with invisible text on
  some themes. Seven class names (`danger`, `cancel`, `dl`, `ul`, `lat`,
  `jit`, `srv`) were generic enough for a LuCI theme's own CSS to match them.
  All are now `st-` prefixed, and the modal buttons pin their background so no
  outside rule can repaint them.

## 1.0.5

- Reclaim wasted space in the chart panels. The series legend now sits on the
  panel's title line instead of inside the canvas, where Chart.js was reserving
  about a quarter of the plot area for it. Charts that plot a single series
  drop the legend entirely, since the panel title already names it. Net effect:
  plots are ~18% taller while each panel is 16px shorter.

## 1.0.4

- Fix the action buttons disappearing behind the new header on some themes.
  The header used a `<header>` element, and LuCI themes style bare semantic
  tags for their own page chrome — on the GL.iNet theme that gave it fixed
  positioning, covering the button row. It's a plain div now, with the
  properties that matter pinned so no theme can restyle it.

## 1.0.3

- Add a page header with a title and icon. The action buttons previously sat
  flush against the theme's navigation bar with nothing identifying the page.
- Move the last-run timestamps into the header, so the button row holds only
  actions.

## 1.0.2

- Fix unreadable text on dark LuCI themes. Theme detection relied on the
  `data-darkmode` attribute, which the stock OpenWrt dark theme doesn't set, so
  the light palette (near-black text) was rendering on a dark background.
  Detection now measures the page's actual background luminance and falls back
  to the OS preference, so it works whatever the theme does, and follows a
  theme switch without a reload.
- Raise contrast of muted and secondary text. Three colours were below the
  WCAG AA 4.5:1 threshold — worst was 2.29:1 — in both palettes.

## 1.0.1

- Detect the WireGuard interface automatically when the configured `WG_IFACE`
  has no IPv4 address. The name varies across firmware (GL.iNet uses
  `wgclient1` on some builds and `wgclient2` on others), which made VPN tests
  fail out of the box on affected routers. `WG_IFACE` is now an override for
  multi-tunnel setups rather than something you must get right.
- Report a missing VPN address as what it is, instead of "server unreachable" —
  in that case the test never ran at all.

## 1.0.0

First public release.

- Broadband and WireGuard speedtests run from a **Status → Speedtest** LuCI page
- Persistent CSV history with charts for speed, latency/jitter and packet loss
- Failures recorded as rows rather than silently dropped, so a gap in the chart
  always has a stated reason
- All endpoints require a valid LuCI session
- Chart.js bundled locally, so charts render when the WAN or VPN is down
- Settings in `/etc/speedtest.conf`, preserved across upgrades
- Ships as `.ipk` (OpenWrt 21.02–24.10) and `.apk` (25.12+) from one source tree
