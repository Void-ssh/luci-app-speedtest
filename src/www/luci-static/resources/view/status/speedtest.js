'use strict';
'require view';
'require poll';
'require ui';
'require speedtest.api as api';

// Bundled copy only. Falling back to a CDN would run third-party script inside
// an authenticated router page, and the file always ships with the package.
var chartJsPromise = null;
function loadChartJs() {
  if (window.Chart) return Promise.resolve();
  if (chartJsPromise) return chartJsPromise;
  chartJsPromise = new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = L.resource('speedtest/chart.umd.min.js');
    s.onload = resolve;
    s.onerror = function() {
      s.remove();
      chartJsPromise = null;
      reject(new Error('Chart.js unavailable'));
    };
    document.head.appendChild(s);
  });
  return chartJsPromise;
}

// ── CSS ───────────────────────────────────────────────────────────────────
// Rendered inside the view tree, so it disappears with the page.
//
// Cards, buttons, tables, alerts and dialogs are stock LuCI classes and are
// drawn by the theme. This sheet only lays out what LuCI has no widget for.
// Colours come from the --*-color-* names LuCI themes export; the literals are
// fallbacks for older themes that export none, picked by .st-dark.
var CSS = `
.st-root {
  container-type: inline-size;
  --st-text:   var(--text-color-high, #1f2328);
  --st-dim:    var(--text-color-medium, #57606a);
  --st-inset:  var(--background-color-low, #f6f8fa);
  --st-line:   var(--border-color-medium, #d0d7de);
  --st-hair:   var(--border-color-low, #e4e8ec);
  --st-panel:  var(--background-color-high, #ffffff);
  --st-accent: var(--primary-color-high, #0969da);
  --st-dl:     var(--success-color-high, #197c36);
  --st-ul:     var(--primary-color-high, #0969da);
  --st-lat:    var(--warn-color-high, #946300);
  --st-bad:    var(--error-color-high, #cf222e);
  --st-jit:    #8250df;
  --st-r: 8px;
}
.st-root.st-dark {
  --st-text:   var(--text-color-high, #d5dde6);
  --st-dim:    var(--text-color-medium, #9aa6b4);
  --st-inset:  var(--background-color-low, #2d333b);
  --st-line:   var(--border-color-medium, #444c56);
  --st-hair:   var(--border-color-low, #363d46);
  --st-panel:  var(--background-color-high, #22272e);
  --st-accent: var(--primary-color-high, #569df5);
  --st-dl:     var(--success-color-high, #5aad5d);
  --st-ul:     var(--primary-color-high, #569df5);
  --st-lat:    var(--warn-color-high, #c79128);
  --st-bad:    var(--error-color-high, #ea7a74);
  --st-jit:    #b48cf2;
}
/* No purple in the export set: mix one, so it follows the palette too. */
@supports (color: color-mix(in oklch, red, blue)) {
  .st-root, .st-root.st-dark { --st-jit: color-mix(in oklch, var(--st-ul), var(--st-bad)); }
}

/* Only when the theme does not draw .cbi-section as a card itself. */
.st-root.st-bare .st-sec {
  background: var(--st-panel); border: 1px solid var(--st-line);
  border-radius: 10px; padding: 16px; margin: 0 0 16px;
}

.st-hd { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.st-hd-txt { flex: 1 1 14rem; min-width: 0; }
.st-hd-txt h3 { margin: 0; padding: 0; border: 0; }
.st-sub { color: var(--st-dim); margin-top: 3px; overflow-wrap: anywhere; }
.st-hd .cbi-button { margin: 0; min-width: 9.5rem; font-variant-numeric: tabular-nums; }

.st-bar { height: 4px; border-radius: 4px; background: var(--st-inset); overflow: hidden; margin: 0 0 14px; }
.st-bar[hidden], .st-tiles[hidden], .st-msg[hidden], .st-empty[hidden], .st-body[hidden] { display: none; }
.st-bar-fill { height: 100%; width: 100%; background: var(--st-accent); border-radius: inherit;
  transform: scaleX(0); transform-origin: left; transition: transform 1s linear; }
.st-msg.alert-message { margin: 0 0 14px; }

.st-tiles { display: grid; grid-template-columns: 1.5fr 1.5fr 1fr 1fr 1fr; gap: 10px; }
.st-tile { background: var(--st-inset); border-radius: var(--st-r); padding: 12px 14px; min-width: 0; }
.st-lbl { display: flex; align-items: center; gap: 7px; color: var(--st-dim); }
.st-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--st-c); }
.st-val { color: var(--st-text); font-size: 1.35rem; font-weight: 700; line-height: 1.2;
  margin: 5px 0 3px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.st-tile.st-big .st-val { font-size: 1.95rem; letter-spacing: -.02em; }
.st-unit { font-size: .8rem; font-weight: 500; color: var(--st-dim); margin-left: 4px; letter-spacing: 0; }
.st-rng { color: var(--st-dim); font-size: .92em; font-variant-numeric: tabular-nums; }

.st-running .st-val, .st-running .st-rng { opacity: .4; }
.st-running .st-tile.st-live .st-val, .st-running .st-tile.st-live .st-rng,
.st-running .st-tile.st-done .st-val { opacity: 1; }
.st-tile.st-live { box-shadow: inset 0 0 0 1px var(--st-c); }
.st-tile.st-live .st-dot { animation: st-pulse 1.2s ease-in-out infinite; }
@keyframes st-pulse { 50% { transform: scale(1.7); opacity: .5; } }

.st-charts { display: grid; grid-template-columns: 1fr 1fr; gap: 20px 24px; margin-top: 20px; }
.st-chart { min-width: 0; }
.st-chart.st-wide { grid-column: 1 / -1; }
.st-chart-hd { display: flex; justify-content: space-between; gap: 4px 14px; flex-wrap: wrap; margin-bottom: 8px; }
.st-chart-t { color: var(--st-text); font-weight: 600; }
.st-key { display: inline-flex; align-items: center; gap: 6px; color: var(--st-dim); margin-left: 14px; }
.st-cv { position: relative; height: 130px; }
.st-wide .st-cv { height: 210px; }

.st-res { margin-top: 18px; border-top: 1px solid var(--st-hair); padding-top: 12px; }
.st-res-hd { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.st-res-hd .cbi-button { margin: 0; }
.st-toggle { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 9px;
  color: var(--st-text); font-weight: 600; padding: 4px 2px; }
.st-toggle:focus-visible, .st-sort:focus-visible { outline: 2px solid var(--st-accent); outline-offset: 2px; border-radius: 4px; }
.st-toggle::before { content: ""; width: 6px; height: 6px; border: solid var(--st-dim); border-width: 0 2px 2px 0;
  transform: rotate(-45deg); transition: transform .2s; }
.st-toggle[aria-expanded="true"]::before { transform: rotate(45deg); }
.st-count { color: var(--st-dim); font-weight: 400; }
.st-scroll { overflow: auto; max-height: 27rem; margin-top: 10px; border: 1px solid var(--st-line); border-radius: var(--st-r); }
.st-scroll[hidden] { display: none; }
.st-scroll .st-table { display: table; width: 100%; margin: 0; border: 0; border-radius: 0; }
.st-table .tr { display: table-row; }
.st-table .th, .st-table .td { display: table-cell; white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
.st-table .st-l { text-align: left; }
.st-table .td.st-srv { white-space: normal; min-width: 13rem; }
.st-table .tr.table-titles .th { position: sticky; top: 0; z-index: 1; background: var(--st-inset); border-radius: 0; }
.st-table .tr:last-child .td { border-radius: 0; }
.st-table .tr.st-err .td { color: var(--st-dim); }
.st-table .st-fail { color: var(--st-bad); }
.st-table .st-warn { color: var(--st-lat); }
.st-sort { all: unset; cursor: pointer; }
.st-l > .st-sort::after, .th:not(.st-l) > .st-sort::before { content: "\\2193"; margin: 0 5px; opacity: 0; }
.st-table .st-sort:hover::after, .st-table .th > .st-sort:hover::before { opacity: .45; }
.st-sort.st-on { color: var(--st-text); }
.st-table .st-sort.st-on::after, .st-table .th > .st-sort.st-on::before { opacity: 1; }
.st-l > .st-sort.st-asc::after, .th:not(.st-l) > .st-sort.st-asc::before { content: "\\2191"; }
.st-empty { color: var(--st-dim); padding: 26px 16px; text-align: center; background: var(--st-inset); border-radius: var(--st-r); }

@container (max-width: 760px) {
  .st-tiles { grid-template-columns: repeat(6, 1fr); }
  .st-tile { grid-column: span 2; }
  .st-tile.st-big { grid-column: span 3; }
}
@container (max-width: 560px) {
  .st-charts { grid-template-columns: 1fr; }
  .st-wide .st-cv { height: 170px; }
  .st-tiles { gap: 8px; }
  .st-tile { padding: 10px; }
  .st-tile.st-big .st-val { font-size: 1.45rem; }
  .st-val { font-size: 1.05rem; }
  .st-unit { font-size: .72rem; margin-left: 3px; }
  .st-tile:not(.st-big) .st-rng { display: none; }
  .st-hd .cbi-button { flex: 1 1 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .st-bar-fill, .st-toggle::before { transition: none; }
  .st-tile.st-live .st-dot { animation: none; }
}
`;

// ── Data ──────────────────────────────────────────────────────────────────
// CSV columns, as written by speedtest-log.sh.
var TIME = 0, SERVER = 1, LAT = 2, JIT = 3, LOSS = 4, DL = 5, UL = 6, URL_ = 7;

// Some Ookla servers repeat the city: "Name - City - City".
var SVR_NAME_RE = /^(.*)\s[-\u2013\u2014]\s(.*)\s[-\u2013\u2014]\s\2$/;
var FAIL_RE = /^(ERROR|TIMEOUT)/;

function safeHref(url) {
  return /^https:\/\/www\.speedtest\.net\/result\/[\w\/.-]+$/.test(url || '') ? url : null;
}
function serverName(p) { return (p[SERVER] || '').replace(SVR_NAME_RE, '$1 - $2'); }
function isFail(p) { return FAIL_RE.test(p[SERVER]); }
function num(v) { var n = parseFloat(v); return isNaN(n) ? null : n; }

// speedtest-log.sh folds commas out of server names, so no quoting is needed.
function parseCsv(text) {
  return (text || '').trim().split('\n').slice(1)
    .map(function(l) { return l.trim().split(','); })
    .filter(function(p) { return p.length >= 7; })
    .sort(function(a, b) { return a[TIME] < b[TIME] ? -1 : a[TIME] > b[TIME] ? 1 : 0; });
}

// Identifies the newest row. Comparing row counts does not work: once the file
// reaches MAX_ROWS every new result also trims an old one.
function newestKey(rows) { return rows.length ? rows[rows.length - 1].join(',') : ''; }

// Timestamps are the router's local time, which need not be the browser's
// zone, so they are reformatted as text and never turned into "x hours ago".
var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtDay(ts)  { return (+ts.slice(8, 10)) + ' ' + (MONTHS[+ts.slice(5, 7) - 1] || '?'); }
function fmtWhen(ts) { return fmtDay(ts) + ', ' + ts.slice(11, 16); }

function fmtNum(v, digits) {
  if (v === null || v === undefined) return '\u2014';
  return v.toFixed(digits);
}
function speedDigits(v) { return v >= 100 ? 0 : 1; }

// ── Theme ─────────────────────────────────────────────────────────────────
// Only used to pick fallbacks for themes that export no colours.
function isDark() {
  var d = document.documentElement.dataset;
  if (d.darkmode) return d.darkmode === 'true';
  if (d.theme)    return d.theme === 'dark';
  if (d.bsTheme)  return d.bsTheme === 'dark';
  for (var el = document.body; el; el = el.parentElement) {
    var m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (m && m.length >= 3 && (m[3] === undefined || +m[3] > 0.1))
      return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 < 0.5;
  }
  return false;
}

// Chart.js needs concrete colours, and themes may hand back oklch() or
// color-mix(). Painting one pixel turns any of them into plain rgb.
var pixel = null;
function resolveColors(root) {
  if (!pixel) {
    var cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    pixel = cv.getContext('2d', { willReadFrequently: true });
  }
  var probe = document.createElement('span');
  root.appendChild(probe);
  var out = {};
  ['text','dim','panel','line','hair','dl','ul','lat','jit','bad'].forEach(function(k) {
    probe.style.color = 'var(--st-' + k + ')';
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(probe).color;
    pixel.fillRect(0, 0, 1, 1);
    out[k] = Array.prototype.slice.call(pixel.getImageData(0, 0, 1, 1).data, 0, 3).join(',');
  });
  probe.remove();
  return out;
}

// ── Sections ──────────────────────────────────────────────────────────────
var SECTIONS = {
  bb: {
    title: 'Broadband', target: 'broadband', query: '', button: 'Run test',
    estimate: 30, log: '/tmp/speedtest-cgi.log'
  },
  wg: {
    title: 'WireGuard VPN', target: 'vpn', query: '?type=wg', button: 'Run VPN test',
    estimate: 45, log: '/tmp/speedtest-wg-cgi.log'
  }
};
var KEYS = ['bb', 'wg'];

// How a live event maps onto the page: the tile it drives and the stretch of
// the progress bar it covers. Download and upload take about equally long.
var PHASES = {
  ping:     { tile: 'lat', label: 'Measuring latency', from: 0,    span: 0.06 },
  download: { tile: 'dl',  label: 'Testing download',  from: 0.06, span: 0.47 },
  upload:   { tile: 'ul',  label: 'Testing upload',    from: 0.53, span: 0.45 }
};

var TILES = [
  { k: 'dl',   col: DL,   label: 'Download', unit: 'Mbps', c: '--st-dl',  big: true },
  { k: 'ul',   col: UL,   label: 'Upload',   unit: 'Mbps', c: '--st-ul',  big: true },
  { k: 'lat',  col: LAT,  label: 'Latency',  unit: 'ms',   c: '--st-lat', digits: 1 },
  { k: 'jit',  col: JIT,  label: 'Jitter',   unit: 'ms',   c: '--st-jit', digits: 1 },
  { k: 'loss', col: LOSS, label: 'Loss',     unit: '%',    c: '--st-bad', digits: 1 }
];

var CHARTS = [
  { k: 'speed', title: 'Speed',   unit: 'Mbps', wide: true, series: [['Download', DL, 'dl'], ['Upload', UL, 'ul']] },
  { k: 'delay', title: 'Latency and jitter', unit: 'ms',    series: [['Latency', LAT, 'lat'], ['Jitter', JIT, 'jit']] },
  { k: 'loss',  title: 'Packet loss', unit: '%', min: 1,    series: [['Loss', LOSS, 'bad']] }
];

var COLUMNS = [
  { label: 'Time', col: TIME, left: true },
  { label: 'Server', left: true },
  { label: 'Download', col: DL },
  { label: 'Upload', col: UL },
  { label: 'Latency', col: LAT, asc: true },
  { label: 'Jitter', col: JIT, asc: true },
  { label: 'Loss', col: LOSS },
  { label: 'Result' }
];

return view.extend({
  handleSaveApply: null,
  handleSave: null,
  handleReset: null,

  _raw: null,
  _state: null,
  _run: null,      // { key, started, before, live } while a test is in flight
  _tick: null,
  _pollTimer: null,
  _observer: null,
  _pollFn: null,

  // Both CSVs come from one authenticated endpoint, one fork per refresh.
  // Resolves to null when they could not be read, which is not the same as
  // being empty.
  _fetchResults: function() {
    return api.fetch('/cgi-bin/get-results.cgi')
      .then(function(r) { return r.ok ? r.text() : null; })
      .then(function(text) {
        var BB = '#ST#BB#\n', WG = '\n#ST#WG#\n';
        if (text === null || text.indexOf(BB) !== 0) return null;
        var split = text.indexOf(WG, BB.length - 1);
        if (split < 0) return null;
        return { raw: text, bb: text.slice(BB.length, split), wg: text.slice(split + WG.length) };
      })
      .catch(function() { return null; });
  },

  load: function() { return this._fetchResults(); },

  // ── Drawing ─────────────────────────────────────────────────────────────
  _apply: function(res) {
    this._errEl.hidden = (res !== null);
    if (res === null || res.raw === this._raw) return;
    this._raw = res.raw;
    KEYS.forEach(function(key) {
      this._state[key].rows = parseCsv(res[key]);
      this._draw(key);
    }, this);
  },

  _refresh: function() {
    var self = this;
    return this._fetchResults().then(function(res) { self._apply(res); return res; });
  },

  _draw: function(key) {
    var st = this._state[key], el = st.el;
    var good = st.rows.filter(function(p) { return !isFail(p); });
    var last = good[good.length - 1];

    if (!(this._run && this._run.key === key)) el.sub.textContent = last ? fmtWhen(last[TIME]) + ' \u00b7 ' + serverName(last) : 'No results yet';
    var testing = this._run && this._run.key === key;
    el.empty.hidden = st.rows.length > 0 || testing;
    el.tilesBox.hidden = st.rows.length === 0 && !testing;
    el.body.hidden = st.rows.length === 0;
    el.count.textContent = st.rows.length;
    el.clear.disabled = st.rows.length === 0;

    TILES.forEach(function(t) {
      var vals = good.map(function(p) { return num(p[t.col]); }).filter(function(v) { return v !== null; });
      var cur = last ? num(last[t.col]) : null;
      var d = function(v) { return t.digits === undefined ? speedDigits(v) : t.digits; };
      el.tiles[t.k].val.textContent = fmtNum(cur, d(cur));
      var rng = '';
      if (vals.length > 1) {
        var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
        var avg = vals.reduce(function(a, b) { return a + b; }, 0) / vals.length;
        rng = (t.big ? 'avg ' + fmtNum(avg, d(avg)) + ' \u00b7 ' : '')
            + fmtNum(lo, d(lo)) + '\u2013' + fmtNum(hi, d(hi));
      }
      el.tiles[t.k].rng.textContent = rng;
    });

    st.good = good;
    this._feedCharts(key);
    this._drawRows(key);
  },

  _drawRows: function(key) {
    var st = this._state[key];
    if (!st.open) return;    // built on first expand
    var col = st.sortCol, dir = st.sortAsc ? 1 : -1;
    var rows = st.rows.slice().sort(function(a, b) {
      if (col === TIME) return dir * (a[TIME] < b[TIME] ? -1 : a[TIME] > b[TIME] ? 1 : 0);
      // Failed tests carry zeros; keep them last whichever way we sort.
      if (isFail(a) !== isFail(b)) return isFail(a) ? 1 : -1;
      return dir * ((num(a[col]) || 0) - (num(b[col]) || 0));
    });
    var frag = document.createDocumentFragment();
    rows.forEach(function(p) {
      var bad = isFail(p), url = safeHref(p[URL_]), loss = num(p[LOSS]);
      function td(title, text, cls) {
        return E('div', { 'class': 'td' + (cls ? ' ' + cls : ''), 'data-title': title }, [ text ]);
      }
      frag.appendChild(E('div', { 'class': 'tr' + (bad ? ' st-err' : '') }, [
        td('Time', p[TIME].slice(0, 16), 'st-l'),
        td('Server', bad ? E('span', { 'class': 'st-fail' }, [ serverName(p) ]) : serverName(p), 'st-l st-srv'),
        td('Download', bad ? '\u2014' : fmtNum(num(p[DL]), 1)),
        td('Upload',   bad ? '\u2014' : fmtNum(num(p[UL]), 1)),
        td('Latency',  bad ? '\u2014' : fmtNum(num(p[LAT]), 1)),
        td('Jitter',   bad ? '\u2014' : fmtNum(num(p[JIT]), 1)),
        td('Loss', bad || loss === null ? '\u2014' : loss.toFixed(1) + '%',
          bad || !loss ? '' : loss > 5 ? 'st-fail' : 'st-warn'),
        td('Result', url
          ? E('a', { 'href': url, 'target': '_blank', 'rel': 'noopener noreferrer' }, [ 'View' ])
          : '\u2014')
      ]));
    });
    var table = st.el.table;
    while (table.children.length > 1) table.removeChild(table.lastChild);
    table.appendChild(frag);
  },

  // ── Charts ──────────────────────────────────────────────────────────────
  _initCharts: function() {
    var self = this;
    if (!window.Chart) return;
    KEYS.forEach(function(key) {
      var st = self._state[key];
      CHARTS.forEach(function(def) {
        st.charts[def.k] = new Chart(st.el.canvas[def.k], {
          type: 'line',
          data: { labels: [], datasets: def.series.map(function(s) {
            return { label: s[0], data: [], fill: true, borderWidth: 2, cubicInterpolationMode: 'monotone',
                     pointHoverRadius: 5, spanGaps: true };
          }) },
          options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { display: false },
              colors: { enabled: false },
              tooltip: {
                borderWidth: 1, padding: 10, usePointStyle: true, boxWidth: 8, boxHeight: 8,
                callbacks: {
                  title: function(items) { return items.length ? fmtWhen(items[0].label) : ''; },
                  label: function(it) {
                    return ' ' + it.dataset.label + '  ' + fmtNum(it.parsed.y, def.k === 'speed' ? 1 : 2) + ' ' + def.unit;
                  },
                  footer: function(items) {
                    var p = items.length && st.good[items[0].dataIndex];
                    return p ? serverName(p) : '';
                  }
                }
              }
            },
            scales: {
              x: { grid: { display: false }, ticks: {
                maxRotation: 0, autoSkipPadding: 28,
                callback: function(v) {
                  var ts = this.getLabelForValue(v);
                  return this.stByDay ? fmtDay(ts) : ts.slice(11, 16);
                }
              }, afterBuildTicks: function(axis) {
                // One tick per day, or the same date repeats along the axis.
                var days = st.good.map(function(p) { return p[TIME].slice(0, 10); });
                axis.stByDay = days.length > 0 && days[0] !== days[days.length - 1];
                if (axis.stByDay) axis.ticks = axis.ticks.filter(function(t) {
                  return t.value === 0 || days[t.value] !== days[t.value - 1];
                });
              } },
              y: { beginAtZero: true, suggestedMax: def.min, border: { display: false },
                   ticks: { maxTicksLimit: def.wide ? 6 : 4 } }
            }
          }
        });
      });
    });
    this._paintCharts();
    KEYS.forEach(this._feedCharts, this);
  },

  _feedCharts: function(key) {
    var st = this._state[key], good = st.good || [];
    var radius = good.length > 40 ? 0 : 2.5;
    CHARTS.forEach(function(def) {
      var ch = st.charts[def.k];
      if (!ch) return;
      ch.data.labels = good.map(function(p) { return p[TIME]; });
      def.series.forEach(function(s, i) {
        ch.data.datasets[i].data = good.map(function(p) { return num(p[s[1]]); });
        ch.data.datasets[i].pointRadius = radius;
      });
      ch.update();
    });
  },

  // Also run on every theme change, so open charts follow a dark/light switch.
  _paintCharts: function() {
    var root = this._root, c = resolveColors(root), font = getComputedStyle(root).fontFamily;
    function rgb(k, a) { return a === undefined ? 'rgb(' + c[k] + ')' : 'rgba(' + c[k] + ',' + a + ')'; }
    KEYS.forEach(function(key) {
      var st = this._state[key];
      CHARTS.forEach(function(def) {
        var ch = st.charts[def.k];
        if (!ch) return;
        def.series.forEach(function(s, i) {
          var ds = ch.data.datasets[i];
          ds.borderColor = ds.pointBackgroundColor = ds.pointBorderColor = rgb(s[2]);
          ds.backgroundColor = function(ctx) {
            var a = ctx.chart.chartArea;
            if (!a) return rgb(s[2], 0.1);
            var g = ctx.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
            g.addColorStop(0, rgb(s[2], 0.22));
            g.addColorStop(1, rgb(s[2], 0));
            return g;
          };
        });
        var o = ch.options, t = o.plugins.tooltip, f = { family: font, size: 11 };
        t.backgroundColor = rgb('panel'); t.borderColor = rgb('line');
        t.titleColor = rgb('text'); t.bodyColor = rgb('text'); t.footerColor = rgb('dim');
        t.titleFont = { family: font, size: 12 }; t.bodyFont = { family: font, size: 12 };
        t.footerFont = { family: font, size: 11, weight: 'normal' };
        o.scales.x.ticks.color = o.scales.y.ticks.color = rgb('dim');
        o.scales.x.ticks.font = o.scales.y.ticks.font = f;
        o.scales.x.border = { color: rgb('hair') };
        o.scales.y.grid = { color: rgb('hair') };
        ch.update();
      });
    }, this);
  },

  _applyTheme: function() {
    var root = this._root;
    root.classList.toggle('st-dark', isDark());
    // Does the theme already draw .cbi-section as a card?
    root.classList.remove('st-bare');
    var cs = getComputedStyle(this._state.bb.el.sec);
    root.classList.toggle('st-bare', parseFloat(cs.borderTopWidth) === 0 && cs.boxShadow === 'none'
      && /^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(cs.backgroundColor));
    // Inner corners follow the card's own, so a theme's rounding carries over.
    var r = parseFloat(getComputedStyle(this._state.bb.el.sec).borderTopLeftRadius) || 0;
    root.style.setProperty('--st-r', Math.round(r * 2 / 3) + 'px');
  },

  // ── Messages and progress ───────────────────────────────────────────────
  _say: function(key, type, text) {
    var el = this._state[key].el.msg;
    el.className = 'st-msg alert-message ' + type;
    el.textContent = text;
    el.hidden = !text;
  },

  _showRun: function() {
    var run = this._run;
    KEYS.forEach(function(key) {
      var el = this._state[key].el, mine = !!run && run.key === key;
      el.run.disabled = !!run;
      el.bar.hidden = !mine;
      el.tilesBox.classList.toggle('st-running', mine);
      if (!mine) {
        el.run.textContent = SECTIONS[key].button;
        el.fill.style.transform = '';
        TILES.forEach(function(t) { el.tiles[t.k].tile.classList.remove('st-live', 'st-done'); });
        return;
      }
      var s = Math.max(0, Math.floor((Date.now() - run.started) / 1000));
      var phase = run.live && PHASES[run.live.phase];
      el.run.textContent = 'Testing\u2026 ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      el.sub.textContent = phase ? phase.label + '\u2026' : 'Choosing a server\u2026';
      // Without live events this is a time estimate, so it never reaches the end.
      var done = phase ? phase.from + phase.span * Math.min(run.live.progress, 1)
                       : Math.min(s / SECTIONS[key].estimate, 0.95) ;
      run.shown = Math.max(run.shown || 0, done);
      el.fill.style.transform = 'scaleX(' + run.shown + ')';
    }, this);
  },

  _showLive: function(live) {
    var run = this._run, phase = PHASES[live.phase];
    if (!run || !phase) return;
    var tiles = this._state[run.key].el.tiles, t = tiles[phase.tile];
    if (run.live && run.live.phase !== live.phase) {
      var prev = tiles[PHASES[run.live.phase].tile];
      prev.rng.textContent = '\u00a0';
      prev.tile.classList.remove('st-live');
      prev.tile.classList.add('st-done');
    }
    run.live = live;
    // The first events of a phase can carry no figure yet.
    if (live.value > 0) {
      t.val.textContent = fmtNum(live.value, phase.tile === 'lat' ? 1 : speedDigits(live.value));
      t.rng.textContent = 'live';
      t.tile.classList.add('st-live');
    }
  },

  // Adopt a test that is in flight, whoever started it.
  _follow: function(key, ageSeconds) {
    this._run = {
      key: key, started: Date.now() - (ageSeconds || 0) * 1000,
      before: newestKey(this._state[key].rows), live: null, shown: 0, misses: 0
    };
    this._draw(key);
    this._showRun();
    this._watchRun();
  },

  _startTest: function(key) {
    var self = this;
    this._say(key, 'info', '');
    KEYS.forEach(function(k) { self._state[k].el.run.disabled = true; });
    api.json('/cgi-bin/run-speedtest.cgi' + SECTIONS[key].query, 'POST')
      .then(function(json) {
        if (json.status !== 'already_running') return self._follow(key, 0);
        // Scheduled, or started from another tab.
        var other = SECTIONS[json.type] ? json.type : key;
        if (other !== key)
          self._say(key, 'warning', 'A ' + SECTIONS[other].title + ' test is already running. Try again when it finishes.');
        self._follow(other, json.age);
      })
      .catch(function(e) { self._showRun(); self._say(key, 'error', e.message); });
  },

  _stopWatch: function() {
    clearInterval(this._tick);
    clearTimeout(this._pollTimer);
  },

  _watchRun: function() {
    var self = this, run = this._run, root = this._root;
    this._stopWatch();
    this._tick = setInterval(function() {
      if (self._run !== run || !root.isConnected) return clearInterval(self._tick);
      self._showRun();
    }, 1000);

    // One request at a time, so a loaded router is never sent a backlog.
    (function next() {
      self._pollTimer = setTimeout(function() {
        // Left the page: stop. render() picks the test up again on return.
        if (self._run !== run || !root.isConnected) return;
        api.json('/cgi-bin/status.cgi').then(function(st) {
          if (self._run !== run) return;
          run.misses = 0;
          if (!st.running || st.type !== run.key) return self._endRun(run);
          if (st.phase) { self._showLive(st); self._showRun(); }
          next();
        }).catch(function(e) {
          if (self._run !== run) return;
          // The line under test is saturated; a few lost polls mean nothing.
          if (++run.misses < 6) return next();
          self._closeRun(run);
          self._say(run.key, 'error', e.message);
        });
      }, 1500);
    })();
  },

  _closeRun: function(run) {
    this._stopWatch();
    this._run = null;
    this._showRun();
    this._draw(run.key);
  },

  _endRun: function(run) {
    var self = this;
    return this._refresh().then(function() {
      if (self._run !== run) return;
      var key = run.key, sec = SECTIONS[key], rows = self._state[key].rows;
      self._closeRun(run);
      if (newestKey(rows) === run.before) {
        self._say(key, 'error', 'The test ended without a result. Details are in ' + sec.log + '.');
        return;
      }
      var newest = rows[rows.length - 1];
      if (!newest || !isFail(newest)) {
        self._say(key, 'success', 'Test complete.');
        setTimeout(function() { self._say(key, 'success', ''); }, 4000);
        return;
      }
      var svr = newest[SERVER].replace(/^(?:ERROR|TIMEOUT)\s*/, '');
      if (/\[no-wg-ip\]/.test(svr)) {
        self._say(key, 'error', 'No WireGuard interface has an IP address, so the test did not run. '
          + 'Check that the tunnel is connected, or pick the interface under Settings.');
      } else if (/^TIMEOUT/.test(newest[SERVER])) {
        self._say(key, 'error', 'The test timed out ' + svr + '. The server may be unreachable on this connection.');
      } else {
        self._say(key, 'error', 'The test failed ' + svr + '. Details are in ' + sec.log + '.');
      }
    });
  },

  // ── Clearing ────────────────────────────────────────────────────────────
  _askClear: function(key) {
    var self = this, sec = SECTIONS[key];
    function go(target) {
      return function() {
        ui.hideModal();
        api.json('/cgi-bin/clear-results.cgi?target=' + target, 'POST')
          .then(function() { return self._refresh(); })
          .catch(function(e) { self._say(key, 'error', 'Could not clear results: ' + e.message); });
      };
    }
    ui.showModal('Clear results', [
      E('p', {}, [ 'This permanently deletes the saved history. It cannot be undone.' ]),
      E('div', { 'class': 'right' }, [
        E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ 'Cancel' ]), ' ',
        E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': go('both') }, [ 'Clear both' ]), ' ',
        E('button', { 'class': 'btn cbi-button cbi-button-negative', 'click': go(sec.target) }, [ 'Clear ' + sec.title ])
      ])
    ]);
  },

  // ── Markup ──────────────────────────────────────────────────────────────
  _section: function(key) {
    var self = this, sec = SECTIONS[key];
    var el = { tiles: {}, canvas: {} };
    var st = this._state[key] = {
      rows: [], good: [], charts: {}, el: el, open: false, sortCol: TIME, sortAsc: false
    };

    function dot(c) { return E('span', { 'class': 'st-dot', 'style': '--st-c:var(' + c + ')' }); }

    el.sub = E('div', { 'class': 'st-sub' });
    el.run = E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { self._startTest(key); } }, [ sec.button ]);
    el.fill = E('div', { 'class': 'st-bar-fill' });
    el.bar = E('div', { 'class': 'st-bar', 'hidden': '' }, [ el.fill ]);
    el.msg = E('div', { 'class': 'st-msg alert-message', 'role': 'status', 'hidden': '' });
    el.empty = E('div', { 'class': 'st-empty', 'hidden': '' }, [ 'Run a test to start the history.' ]);

    var tiles = E('div', { 'class': 'st-tiles' }, TILES.map(function(t) {
      var val = E('span', {}, [ '\u2014' ]), rng = E('div', { 'class': 'st-rng' });
      el.tiles[t.k] = { val: val, rng: rng };
      var tile = el.tiles[t.k].tile = E('div', { 'class': 'st-tile' + (t.big ? ' st-big' : ''), 'style': '--st-c:var(' + t.c + ')' }, [
        E('div', { 'class': 'st-lbl' }, [ dot(t.c), t.label ]),
        E('div', { 'class': 'st-val' }, [ val, E('span', { 'class': 'st-unit' }, [ t.unit ]) ]),
        rng
      ]);
      return tile;
    }));
    el.tilesBox = tiles;

    var charts = E('div', { 'class': 'st-charts' }, CHARTS.map(function(def) {
      el.canvas[def.k] = E('canvas', { 'role': 'img', 'aria-label': sec.title + ': ' + def.title + ' history' });
      return E('div', { 'class': 'st-chart' + (def.wide ? ' st-wide' : '') }, [
        E('div', { 'class': 'st-chart-hd' }, [
          E('span', { 'class': 'st-chart-t' }, [ def.title ]),
          E('span', {}, def.series.length < 2 ? [] : def.series.map(function(s) {
            return E('span', { 'class': 'st-key' }, [ dot('--st-' + s[2]), s[0] ]);
          }))
        ]),
        E('div', { 'class': 'st-cv' }, [ el.canvas[def.k] ])
      ]);
    }));

    var sorters = [];
    el.table = E('div', { 'class': 'table st-table', 'id': 'st-' + key + '-table' }, [
      E('div', { 'class': 'tr table-titles' }, COLUMNS.map(function(c) {
        var cls = 'th' + (c.left ? ' st-l' : '');
        if (c.col === undefined) return E('div', { 'class': cls }, [ c.label ]);
        var btn = E('button', { 'class': 'st-sort' + (c.col === TIME ? ' st-on' : ''), 'click': function() {
          st.sortAsc = st.sortCol === c.col ? !st.sortAsc : !!c.asc;
          st.sortCol = c.col;
          sorters.forEach(function(b) { b.classList.remove('st-on', 'st-asc'); });
          btn.classList.add('st-on');
          btn.classList.toggle('st-asc', st.sortAsc);
          self._drawRows(key);
        } }, [ c.label ]);
        sorters.push(btn);
        return E('div', { 'class': cls }, [ btn ]);
      }))
    ]);
    var scroll = E('div', { 'class': 'st-scroll', 'hidden': '' }, [ el.table ]);
    el.count = E('span', { 'class': 'st-count' });
    var toggle = E('button', { 'class': 'st-toggle', 'aria-expanded': 'false', 'click': function() {
      st.open = !st.open;
      toggle.setAttribute('aria-expanded', String(st.open));
      scroll.hidden = !st.open;
      self._drawRows(key);
    } }, [ 'History', el.count ]);
    el.clear = E('button', { 'class': 'btn cbi-button', 'click': function() { self._askClear(key); } }, [ 'Clear\u2026' ]);

    el.body = E('div', { 'class': 'st-body' }, [
      charts,
      E('div', { 'class': 'st-res' }, [
        E('div', { 'class': 'st-res-hd' }, [ toggle, el.clear ]),
        scroll
      ])
    ]);
    el.sec = E('div', { 'class': 'cbi-section st-sec' }, [
      E('div', { 'class': 'st-hd' }, [
        E('div', { 'class': 'st-hd-txt' }, [ E('h3', {}, [ sec.title ]), el.sub ]),
        el.run
      ]),
      el.bar, el.msg, el.empty, tiles, el.body
    ]);
    return el.sec;
  },

  render: function(data) {
    var self = this;

    // render() runs again when an SPA theme navigates back here.
    if (this._state) KEYS.forEach(function(key) {
      var charts = self._state[key].charts;
      Object.keys(charts).forEach(function(k) { charts[k].destroy(); });
    });
    this._stopWatch();
    this._state = {};
    this._raw = null;
    this._run = null;

    this._errEl = E('div', { 'class': 'st-msg alert-message error', 'hidden': '' },
      [ 'Could not read the results. Log out of LuCI and back in, then reopen this page.' ]);
    var root = this._root = E('div', { 'class': 'cbi-map st-root' + (isDark() ? ' st-dark' : '') }, [
      E('style', {}, [ CSS ]),
      E('h2', {}, [ 'Speedtest' ]),
      E('div', { 'class': 'cbi-map-descr' }, [ 'Speed, latency and packet loss over time, measured directly and through the VPN tunnel.' ]),
      this._errEl,
      this._section('bb'),
      this._section('wg')
    ]);
    KEYS.forEach(this._draw, this);
    this._apply(data);
    this._showRun();

    // LuCI attaches the returned node after this function resolves.
    var tries = 0;
    (function attached() {
      if (self._root !== root) return;
      if (!root.isConnected) { if (++tries < 100) setTimeout(attached, 30); return; }
      self._applyTheme();
      loadChartJs().then(function() {
        if (self._root === root && root.isConnected) self._initCharts();
      }).catch(function() {
        root.querySelectorAll('.st-cv').forEach(function(el) { el.textContent = 'Charts could not be loaded.'; });
      });
      // A scheduled test, or one started elsewhere, may be in flight.
      api.json('/cgi-bin/status.cgi').then(function(st) {
        if (self._root === root && !self._run && st.running && SECTIONS[st.type]) self._follow(st.type, st.age);
      }).catch(function() {});
    })();

    // Themes switch mode, palette and accent live, through attributes and
    // inline properties on <html>.
    if (this._observer) this._observer.disconnect();
    var queued = false;
    this._observer = new MutationObserver(function() {
      if (!root.isConnected) { self._observer.disconnect(); return; }
      if (queued) return;
      queued = true;
      requestAnimationFrame(function() {
        queued = false;
        if (!root.isConnected) return;
        self._applyTheme();
        self._paintCharts();
      });
    });
    this._observer.observe(document.documentElement, { attributes: true });

    if (this._pollFn) poll.remove(this._pollFn);
    this._pollFn = function() { return root.isConnected ? self._refresh() : Promise.resolve(); };
    poll.add(this._pollFn, 300);

    return root;
  }
});
