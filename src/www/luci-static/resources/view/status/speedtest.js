'use strict';
'require view';
'require poll';
'require ui';
'require speedtest.api as api';

// Stamped by build.sh. This is the copy the browser loaded, which after an
// upgrade can be older than what is on the router.
var VERSION = '@VERSION@';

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
  container: st-page / inline-size;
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
  --st-jit:    #0f7f8a;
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
  --st-jit:    #45b3b8;
}
/* Each speed runs through a two-colour sweep. Fallback: one flat colour. */
.st-root, .st-root.st-dark {
  --st-dla: var(--st-dl); --st-dlb: var(--st-dl);
  --st-ula: var(--st-ul); --st-ulb: var(--st-ul);
}
/* No teal in the export set: mix it, so it follows the palette. */
@supports (color: color-mix(in oklch, red, blue)) {
  .st-root, .st-root.st-dark {
    --st-jit: color-mix(in oklch, var(--st-dl) 50%, var(--st-ul));
    --st-dla: var(--st-jit);
  }
}
/* Themes tune these colours for text; a wide stroke can carry more of them. */
@supports (color: oklch(from red l c h)) {
  .st-root, .st-root.st-dark {
    --st-dla: oklch(from color-mix(in oklch, var(--st-dl) 50%, var(--st-ul)) l calc(c * 1.25) h);
    --st-dlb: oklch(from var(--st-dl) calc(l * 1.08) calc(c * 1.35) h);
    --st-ula: oklch(from var(--st-ul) calc(l * .84) calc(c * 1.25) calc(h + 4));
    --st-ulb: oklch(from var(--st-ul) calc(l * 1.08) calc(c * 1.05) calc(h - 14));
  }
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

.st-bar { height: 4px; border-radius: 4px; background: var(--st-inset); overflow: hidden; margin: -9px 0 5px; }
.st-bar[hidden], .st-now[hidden], .st-msg[hidden], .st-empty[hidden], .st-body[hidden] { display: none; }
.st-bar-fill { height: 100%; width: 100%; background: linear-gradient(90deg, var(--st-dla), var(--st-ula), var(--st-ulb)); border-radius: inherit;
  transform: scaleX(0); transform-origin: left; transition: transform 1s linear; }
.st-msg.alert-message { margin: 0 0 14px; }

.st-h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Latest result: two dials and three strips. Both read the same way: the bold
   mark is the latest test and the faint band is where four out of five tests
   land. Dials add a notch for the average. --v, --lo, --hi and --avg are
   percentages of the scale. */
.st-now { display: grid; grid-template-columns: 1fr 1fr minmax(15rem, .95fr); gap: 8px 28px; align-items: center; }
.st-meter { --v: 0; --lo: 0; --hi: 0; --avg: 0; min-width: 0; transition: opacity .4s; }
.st-num { color: var(--st-text); font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.st-unit { color: var(--st-dim); font-weight: 500; }
.st-rng { color: var(--st-dim); font-variant-numeric: tabular-nums; }

.st-dial { display: flex; flex-direction: column; align-items: center; }
.st-face { container-type: inline-size; position: relative; width: 100%; max-width: 270px; aspect-ratio: 200 / 154; margin-bottom: 1.2em; }
.st-face::before { content: ""; position: absolute; left: 50%; top: 65%; width: 68%; aspect-ratio: 1; transform: translate(-50%, -50%);
  background: radial-gradient(closest-side, var(--st-cb), transparent); opacity: .1; }
.st-dark .st-face::before { opacity: .18; }
.st-face svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.st-face path { fill: none; }
.st-track { stroke: var(--st-inset); stroke-width: 13; stroke-linecap: round; }
.st-arc { stroke-width: 13; stroke-linecap: round; stroke-dasharray: 100 200; stroke-dashoffset: 100px; }
.st-knob { fill: #fff; transform-origin: 100px 100px; }
.st-ready .st-arc { stroke-dashoffset: calc((100 - var(--v)) * 1px); }
.st-ready .st-knob { transform: rotate(calc(var(--v) * 2.4deg)); }
.st-arc, .st-knob { transition: .9s cubic-bezier(.3, .8, .3, 1); transition-property: stroke-dashoffset, transform; }
.st-arc.st-glow { display: none; }
.st-dark .st-arc.st-glow { display: inline; filter: blur(7px); opacity: .55; }
.st-band { stroke: var(--st-cb); stroke-width: 2.5; opacity: .5; stroke-linecap: round;
  stroke-dasharray: calc((var(--hi) - var(--lo)) * 1px) 200px; stroke-dashoffset: calc(var(--lo) * -1px); }
.st-notch { stroke: var(--st-text); stroke-width: 2.5; stroke-linecap: round; transform-origin: 100px 100px;
  transform: rotate(calc(var(--avg) * 2.4deg)); }
.st-read { position: absolute; left: 0; right: 0; top: 65%; transform: translateY(-54%); text-align: center; line-height: 1.05; }
.st-dial .st-num { display: block; font-size: 2.6rem; font-size: clamp(1.5rem, 21cqi, 3.4rem); letter-spacing: -.03em; }
.st-dial .st-unit { font-size: .82rem; }
.st-end { position: absolute; top: 95%; width: 24%; text-align: center; color: var(--st-dim); font-size: .78rem; font-variant-numeric: tabular-nums; }
.st-end.st-0 { left: 4.2%; }
.st-end.st-1 { right: 4.2%; }
.st-name { position: absolute; left: 25%; right: 25%; top: 88%; display: flex; justify-content: center; align-items: center; gap: 5px;
  color: var(--st-text); font-weight: 600; }
.st-name svg { position: static; flex: none; width: 14px; height: 14px; }
.st-name path { stroke: var(--st-c); stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
.st-dial .st-rng { margin-top: 8px; min-height: 1.4em; text-align: center; }

.st-strips { display: grid; gap: 12px; }
.st-strip-hd { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; color: var(--st-text); }
.st-strip .st-num { font-size: 1.3rem; }
.st-grade { color: var(--st-c); font-weight: 700; margin-left: 8px; }
.st-strip .st-unit { font-size: .82rem; margin-left: 3px; }
.st-rail { position: relative; height: 6px; margin: 7px 6px 0; border-radius: 3px; background: var(--st-inset); }
.st-rail::before { content: ""; position: absolute; inset: 0 -6px; border-radius: 3px; background: var(--st-inset); }
.st-rail > * { position: absolute; top: 0; bottom: 0; }
.st-rail .st-span { left: calc(var(--lo) * 1%); width: calc((var(--hi) - var(--lo)) * 1%); background: var(--st-usual, var(--st-c)); opacity: .45; border-radius: 3px; }
.st-rail .st-pin { left: calc(var(--v) * 1% - 7px); width: 14px; height: 14px; top: -4px; bottom: auto; box-sizing: border-box; border-radius: 50%;
  background: var(--st-c); border: 3px solid var(--st-panel); transition: left .9s cubic-bezier(.3, .8, .3, 1), background-color .9s; }
.st-rng span + span::before { content: ", "; }
.st-strip .st-rng { margin-top: 6px; font-size: .9em; }
.st-solo .st-band, .st-solo .st-notch, .st-solo .st-span, .st-none .st-pin, .st-none .st-knob { display: none; }

/* A test is running: whatever has no fresh figure yet steps back. */
.st-running .st-meter { opacity: .45; }
.st-running .st-meter.st-live, .st-running .st-meter.st-done { opacity: 1; }
.st-running .st-arc, .st-running .st-knob { transition: 1.5s linear; transition-property: stroke-dashoffset, transform; }
.st-running .st-pin { transition: left .6s, background-color .6s; }

.st-charts { display: grid; grid-template-columns: 1fr 1fr; gap: 26px 28px; margin-top: 26px; }
.st-chart { min-width: 0; }
.st-chart.st-wide { grid-column: 1 / -1; }
.st-chart-hd { display: flex; justify-content: space-between; gap: 4px 14px; flex-wrap: wrap; margin-bottom: 8px; }
.st-chart-t { color: var(--st-text); font-weight: 600; }
.st-key { display: inline-flex; align-items: center; gap: 6px; color: var(--st-dim); margin-left: 14px; }
.st-keys { margin-left: -14px; }    /* cancels the first key's margin when the line wraps */
.st-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.st-note { color: var(--st-dim); }
.st-cv { position: relative; height: 140px; }
.st-wide .st-cv { height: 240px; }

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
/* Speed cells carry a bar, so bad days stand out while scrolling. */
.st-table .td.st-cell { position: relative; }
.st-cell::before { content: ""; position: absolute; right: 10px; bottom: 4px; height: 3px; width: calc(var(--w) * .01 * (100% - 20px));
  background: var(--st-c); opacity: .75; border-radius: 2px; }
.st-cell > span { position: relative; }
.st-sort { all: unset; cursor: pointer; }
.st-l > .st-sort::after, .th:not(.st-l) > .st-sort::before { content: "\\2193"; margin: 0 5px; opacity: 0; }
.st-table .st-sort:hover::after, .st-table .th > .st-sort:hover::before { opacity: .45; }
.st-sort.st-on { color: var(--st-text); }
.st-table .st-sort.st-on::after, .st-table .th > .st-sort.st-on::before { opacity: 1; }
.st-l > .st-sort.st-asc::after, .th:not(.st-l) > .st-sort.st-asc::before { content: "\\2191"; }
.st-about { margin-top: 14px; text-align: center; color: var(--st-dim); font-size: .85rem; font-variant-numeric: tabular-nums; }
.st-about strong { color: var(--st-lat); font-weight: 600; }
.st-empty { color: var(--st-dim); padding: 26px 16px; text-align: center; background: var(--st-inset); border-radius: var(--st-r); }

/* Named, because each dial is a container of its own. */
@container st-page (max-width: 760px) {
  .st-now { grid-template-columns: 1fr 1fr; gap: 20px 16px; }
  .st-strips { grid-column: 1 / -1; grid-template-columns: 1fr 1fr; gap: 16px 24px; }
}
@container st-page (max-width: 560px) {
  .st-charts { grid-template-columns: 1fr; }
  .st-wide .st-cv { height: 180px; }
  .st-now { gap: 16px 8px; }
  .st-strips { grid-template-columns: 1fr; gap: 14px; }
  .st-strip .st-rng { display: none; }
  .st-dial .st-rng { font-size: .9em; margin-top: 2px; }
  .st-dial .st-rng span + span { display: none; }
  .st-name { left: 18%; right: 18%; font-size: .92em; }
  .st-end { font-size: .68rem; }
  .st-name svg { display: none; }
  .st-hd .cbi-button { flex: 1 1 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .st-bar-fill, .st-toggle::before, .st-meter, .st-running .st-meter *, .st-meter * { transition: none; }
}
`;

// ── Data ──────────────────────────────────────────────────────────────────
// CSV columns, as written by speedtest-log.sh.
var TIME = 0, SERVER = 1, LAT = 2, JIT = 3, LOSS = 4, DL = 5, UL = 6, URL_ = 7, DL_LAT = 8, UL_LAT = 9;
// Worked out by parseCsv: latency under load in the worse direction, and how
// far that is above the idle latency, which is the bufferbloat.
var LOADED = 10, BLOAT = 11;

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
    .map(function(p) {
      // Empty for failed tests, and for results from before 1.4.0.
      var worst = Math.max(num(p[DL_LAT]) || 0, num(p[UL_LAT]) || 0);
      p[LOADED] = worst || null;
      p[BLOAT] = worst ? Math.max(0, worst - num(p[LAT])) : null;
      return p;
    })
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
// Interpolated percentile of an ascending list.
function quantile(sorted, q) {
  var i = (sorted.length - 1) * q, f = Math.floor(i);
  return sorted[f] + (sorted[Math.min(f + 1, sorted.length - 1)] - sorted[f]) * (i - f);
}

function speedDigits(v) { return v >= 100 || v === 0 ? 0 : 1; }

// The scale most bufferbloat tests use, so that results can be compared.
function bloatGrade(v) { return v < 5 ? 'A+' : v < 30 ? 'A' : v < 60 ? 'B' : v < 200 ? 'C' : v < 400 ? 'D' : 'F'; }

// How bad a figure is, from 0 (green) through 0.5 (amber) to 1 (red). Each list
// pairs figures with that severity; what lies between them is interpolated.
var SEVERITY = {
  lat:   [ [20, 0], [50, 0.15], [100, 0.5], [200, 1] ],
  bloat: [ [5, 0], [30, 0.15], [60, 0.5], [200, 0.85], [400, 1] ],
  jit:   [ [2, 0], [10, 0.15], [20, 0.5], [50, 1] ],
  // None is normal, so any loss at all is set apart from none.
  loss:  [ [0, 0], [0.01, 0.25], [1, 0.5], [2.5, 0.8], [5, 1] ]
};
function severity(kind, v) {
  var s = SEVERITY[kind];
  if (v <= s[0][0]) return s[0][1];
  for (var i = 1; i < s.length; i++)
    if (v <= s[i][0]) return s[i - 1][1] + (s[i][1] - s[i - 1][1]) * (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
  return 1;
}
// Mixed from the theme's own green, amber and red. In oklch the way between
// them runs through lime and orange rather than through brown.
var CAN_MIX = window.CSS && window.CSS.supports && window.CSS.supports('color', 'color-mix(in oklch, red, blue)');
function severityColor(s) {
  if (!CAN_MIX) return 'var(--st-' + (s < 0.3 ? 'dl' : s < 0.75 ? 'lat' : 'bad') + ')';
  var half = s <= 0.5;
  return 'color-mix(in oklch, var(--st-' + (half ? 'lat' : 'bad') + ') ' + Math.round((half ? s : s - 0.5) * 200)
    + '%, var(--st-' + (half ? 'dl' : 'lat') + '))';
}

// The smallest round number that a scale can end on and still hold v.
function niceMax(v) {
  if (!(v > 0)) return 1;
  var p = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].filter(function(m) { return m * p >= v * 0.999; })[0] * p;
}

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
  function rgb(color) {
    probe.style.color = color;
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(probe).color;
    pixel.fillRect(0, 0, 1, 1);
    return Array.prototype.slice.call(pixel.getImageData(0, 0, 1, 1).data, 0, 3).join(',');
  }
  var out = { severity: [] };
  ['text','dim','panel','line','hair','dl','ul','lat','jit','bad','dla','dlb','ula','ulb'].forEach(function(k) {
    out[k] = rgb('var(--st-' + k + ')');
  });
  for (var i = 0; i <= 20; i++) out.severity.push(rgb(severityColor(i / 20)));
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

// How a live event maps onto the page: the meter it drives and the stretch of
// the progress bar it covers. Download and upload take about equally long.
var PHASES = {
  ping:     { meter: 'lat', label: 'Measuring latency', from: 0,    span: 0.06 },
  download: { meter: 'dl',  label: 'Testing download',  from: 0.06, span: 0.47 },
  upload:   { meter: 'ul',  label: 'Testing upload',    from: 0.53, span: 0.45 }
};

var METERS = [
  { k: 'dl',   col: DL,   label: 'Download', unit: 'Mbps', c: 'dl',  dial: 'M12 4v15M5.5 12.5 12 19l6.5-6.5' },
  { k: 'ul',   col: UL,   label: 'Upload',   unit: 'Mbps', c: 'ul',  dial: 'M12 20V5M5.5 11.5 12 5l6.5 6.5' },
  { k: 'lat',  col: LAT,  label: 'Latency',  unit: 'ms',   c: 'lat', digits: 1,
    hint: 'Green up to about 50 ms, amber around 100, red from 200' },
  // The floor keeps a harmless millisecond from looking like a full scale.
  { k: 'bloat', col: BLOAT, label: 'Bufferbloat', unit: 'ms', c: 'lat', digits: 1, floor: 30, grade: bloatGrade,
    hint: 'How much the latency rises while the line is busy, in whichever direction is worse. '
      + 'A+ under 5 ms, A under 30, B under 60, C under 200, D under 400, F from there' },
  { k: 'jit',  col: JIT,  label: 'Jitter',   unit: 'ms',   c: 'jit', digits: 1,
    hint: 'Green up to about 10 ms, amber around 20, red from 50' },
  { k: 'loss', col: LOSS, label: 'Packet loss', unit: '%', c: 'bad', digits: 1,
    hint: 'Green without any, amber around 1%, red from 5%' }
];

var CHARTS = [
  { k: 'speed', title: 'Speed',   unit: 'Mbps', wide: true, series: [['Download', DL, 'dl'], ['Upload', UL, 'ul']] },
  { k: 'delay', title: 'Latency and jitter', unit: 'ms',    series: [['Latency', LAT, 'lat'], ['Under load', LOADED, 'lat', true], ['Jitter', JIT, 'jit']] },
  // Loss is a handful of separate events, which a line would smear together.
  { k: 'loss',  title: 'Packet loss', unit: '%', min: 1, bars: true, series: [['Loss', LOSS, 'bad']] }
];

var COLUMNS = [
  { label: 'Time', col: TIME, left: true },
  { label: 'Server', left: true },
  { label: 'Download', col: DL },
  { label: 'Upload', col: UL },
  { label: 'Latency', col: LAT, asc: true },
  { label: 'Bufferbloat', col: BLOAT, asc: true },
  { label: 'Jitter', col: JIT, asc: true },
  { label: 'Loss', col: LOSS },
  { label: 'Result' }
];

// ── Meters ────────────────────────────────────────────────────────────────
// E() creates HTML elements only.
function svg(tag, attrs, children) {
  var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.keys(attrs || {}).forEach(function(k) { n.setAttribute(k, attrs[k]); });
  (children || []).forEach(function(c) { n.appendChild(c); });
  return n;
}

// 240 degrees around (100,100), opening downwards. pathLength makes one unit
// of dash equal one percent of the scale.
function arc(cls, r, attrs) {
  var dx = r * Math.cos(Math.PI / 6), y = 100 + r / 2;
  return svg('path', Object.assign({ 'class': cls, 'pathLength': 100,
    'd': 'M' + (100 - dx) + ' ' + y + 'A' + r + ' ' + r + ' 0 1 1 ' + (100 + dx) + ' ' + y }, attrs));
}
// A radial stroke at the zero end; CSS rotates it into place.
function spoke(r1, r2) {
  var c = Math.cos(Math.PI / 6);
  return 'M' + (100 - r1 * c) + ' ' + (100 + r1 / 2) + 'L' + (100 - r2 * c) + ' ' + (100 + r2 / 2);
}

function calmMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

// A dial or a strip. set() moves it to a value, frame() gives it the history
// to be read against.
function makeMeter(def, id) {
  var m = { max: 1, known: false };
  m.num = E('span', { 'class': 'st-num' }, [ '\u2014' ]);
  m.rng = E('div', { 'class': 'st-rng' });
  m.grade = E('span', { 'class': 'st-grade' });
  var unit = E('span', { 'class': 'st-unit' }, [ def.unit ]);
  var vars = '--st-c:var(--st-' + def.c + ')';

  if (def.dial) {
    var g = 'st-sweep-' + id + '-' + def.k;
    var knob = svg('circle', { 'class': 'st-knob', 'r': 2.6, 'cx': 100 - 76 * Math.cos(Math.PI / 6), 'cy': 138 });
    m.end = E('span', { 'class': 'st-end st-1' });
    m.node = E('div', { 'class': 'st-meter st-dial st-none st-solo',
      'style': vars + ';--st-cb:var(--st-' + def.c + 'b)' }, [
      E('div', { 'class': 'st-face' }, [
        svg('svg', { 'viewBox': '0 0 200 154', 'aria-hidden': 'true' }, [
          svg('defs', {}, [ svg('linearGradient', { 'id': g, 'gradientUnits': 'userSpaceOnUse', 'x1': 24, 'y1': 0, 'x2': 176, 'y2': 0 }, [
            svg('stop', { 'offset': 0, 'style': 'stop-color:var(--st-' + def.c + 'a)' }),
            svg('stop', { 'offset': 1, 'style': 'stop-color:var(--st-' + def.c + 'b)' })
          ]) ]),
          arc('st-track', 76), arc('st-band', 89), arc('st-arc st-glow', 76, { 'stroke': 'url(#' + g + ')' }),
          arc('st-arc', 76, { 'stroke': 'url(#' + g + ')' }),
          svg('path', { 'class': 'st-notch', 'd': spoke(85.5, 92.5) }), knob
        ]),
        E('div', { 'class': 'st-read' }, [ m.num, unit ]),
        E('span', { 'class': 'st-end st-0' }, [ '0' ]), m.end,
        E('span', { 'class': 'st-name' }, [ svg('svg', { 'viewBox': '0 0 24 24', 'aria-hidden': 'true' }, [ svg('path', { 'd': def.dial }) ]), def.label ])
      ]),
      m.rng
    ]);
  } else {
    m.node = E('div', { 'class': 'st-meter st-strip st-none st-solo', 'style': vars }, [
      E('div', { 'class': 'st-strip-hd' }, [ E('span', def.hint ? { 'title': def.hint } : {}, [ def.label, m.grade ]), E('span', {}, [ m.num, unit ]) ]),
      E('div', { 'class': 'st-rail' }, [
        E('span', { 'class': 'st-span' }), E('span', { 'class': 'st-pin' })
      ]),
      m.rng
    ]);
  }

  function digits(v) { return def.digits === undefined ? speedDigits(v) : def.digits; }
  function pct(name, v) { m.node.style.setProperty(name, String(Math.round(Math.max(0, Math.min(v / m.max, 1)) * 1000) / 10)); }
  function rescale(top) {
    m.max = niceMax(Math.max(top, def.floor || 0));
    if (m.end) m.end.textContent = (+m.max.toPrecision(3)).toLocaleString();
    if (m.known) { pct('--lo', m.lo); pct('--hi', m.hi); pct('--avg', m.avg); }
  }

  m.frame = function(vals) {
    vals = vals.slice().sort(function(a, b) { return a - b; });
    // Too few tests say nothing about what is usual.
    m.known = vals.length >= 5;
    m.node.classList.toggle('st-solo', !m.known);
    if (m.known) {
      m.lo = quantile(vals, 0.1); m.hi = quantile(vals, 0.9);
      m.avg = vals.reduce(function(a, b) { return a + b; }, 0) / vals.length;
    }
    var top = vals.length ? vals[vals.length - 1] : 0;
    rescale(top);
    if (!def.dial && m.known) m.node.style.setProperty('--st-usual', 'linear-gradient(90deg,'
      + [ m.lo, (m.lo + m.hi) / 2, m.hi ].map(function(v) { return severityColor(severity(def.k, v)); }).join(',') + ')');
    m.rng.textContent = '';
    if (!m.known) return;
    var lo = fmtNum(m.lo, digits(m.lo)), hi = fmtNum(m.hi, digits(m.hi));
    m.rng.appendChild(E('span', {}, [ 'Usually ' + (lo === hi ? lo : lo + '\u2013' + hi) ]));
    m.rng.appendChild(E('span', {}, [ def.dial ? 'average ' + fmtNum(m.avg, digits(m.avg)) : 'highest ' + fmtNum(top, digits(top)) ]));
  };

  // The figure counts along with the pointer. ms = 0 sets it outright.
  m.set = function(v, ms) {
    cancelAnimationFrame(m.raf);
    m.node.classList.toggle('st-none', v === null);
    if (v !== null && v > m.max) rescale(v);
    pct('--v', v || 0);
    m.grade.textContent = v !== null && def.grade ? def.grade(v) : '';
    // A strip's place says how the figure compares with your own history, its
    // colour how good it is in itself.
    if (!def.dial && v !== null) m.node.style.setProperty('--st-c', severityColor(severity(def.k, v)));
    if (v === null) { m.num.textContent = '\u2014'; m.shown = 0; return; }
    var from = m.shown || 0, d = digits(v), t0 = null;
    if (!ms || calmMotion()) { m.shown = v; m.num.textContent = fmtNum(v, d); return; }
    (function step(now) {
      if (now !== undefined && t0 === null) t0 = now;
      var k = t0 === null ? 0 : Math.min((now - t0) / ms, 1);
      m.shown = from + (v - from) * k;
      m.num.textContent = fmtNum(m.shown, d);
      if (k < 1) m.raf = requestAnimationFrame(step);
    })();
  };
  return m;
}

// Marks where the lines are now, which is what the dials show.
var LATEST = {
  id: 'stLatest',
  afterDatasetsDraw: function(ch) {
    ch.data.datasets.forEach(function(ds, i) {
      var pts = ch.getDatasetMeta(i).data, p = pts[pts.length - 1], g = ch.ctx;
      if (!p || !ds.stEnd) return;
      g.save();
      g.beginPath(); g.arc(p.x, p.y, 8, 0, 2 * Math.PI); g.fillStyle = ds.stHalo; g.fill();
      g.beginPath(); g.arc(p.x, p.y, 4, 0, 2 * Math.PI); g.fillStyle = ds.stEnd; g.fill();
      g.restore();
    });
  }
};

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
    var self = this, st = this._state[key], el = st.el;
    var good = st.rows.filter(function(p) { return !isFail(p); });
    var last = good[good.length - 1];

    if (!(this._run && this._run.key === key)) el.sub.textContent = last ? 'Last tested ' + fmtWhen(last[TIME]) + ' with ' + serverName(last) : 'No results yet';
    var testing = this._run && this._run.key === key;
    el.empty.hidden = st.rows.length > 0 || testing;
    el.now.hidden = st.rows.length === 0 && !testing;
    el.body.hidden = st.rows.length === 0;
    el.count.textContent = st.rows.length;
    el.clear.disabled = st.rows.length === 0;

    // While a test runs its meters belong to _showLive.
    if (!testing) METERS.forEach(function(t) {
      var m = el.meters[t.k];
      m.frame(good.map(function(p) { return num(p[t.col]); }).filter(function(v) { return v !== null; }));
      m.set(last ? num(last[t.col]) : null, self._root && self._root.isConnected ? 800 : 0);
    });

    // Some servers don't report loss. Those tests say nothing either way.
    var told = good.filter(function(p) { return num(p[LOSS]) !== null; });
    var lossy = told.filter(function(p) { return num(p[LOSS]) > 0; }).length;
    el.lossNote.textContent = !good.length ? '' : !told.length ? 'Not reported'
      : (lossy ? 'Seen in ' + lossy + ' of ' : 'None in ') + told.length + (told.length === 1 ? ' test' : ' tests')
        + (told.length < good.length ? ' that report' + (told.length === 1 ? 's' : '') + ' it' : '');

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
    var top = {};
    [DL, UL].forEach(function(c) { top[c] = Math.max.apply(null, rows.map(function(p) { return num(p[c]) || 0; }).concat(1)); });
    function speed(title, p, c, name) {
      return E('div', { 'class': 'td st-cell', 'data-title': title,
        'style': '--st-c:var(--st-' + name + ');--w:' + Math.round((num(p[c]) || 0) / top[c] * 100) }, [ E('span', {}, [ fmtNum(num(p[c]), 1) ]) ]);
    }
    var frag = document.createDocumentFragment();
    rows.forEach(function(p) {
      var bad = isFail(p), url = safeHref(p[URL_]), loss = num(p[LOSS]), bloat = num(p[BLOAT]);
      // Coloured only when worth a look; a green table would hide those.
      function rated(title, kind, v, text) {
        var cell = td(title, bad || v === null ? '\u2014' : text), s = bad || v === null ? 0 : severity(kind, v);
        if (s >= 0.25) cell.style.color = severityColor(s);
        return cell;
      }
      function td(title, text, cls) {
        return E('div', { 'class': 'td' + (cls ? ' ' + cls : ''), 'data-title': title }, [ text ]);
      }
      frag.appendChild(E('div', { 'class': 'tr' + (bad ? ' st-err' : '') }, [
        td('Time', p[TIME].slice(0, 16), 'st-l'),
        td('Server', bad ? E('span', { 'class': 'st-fail' }, [ serverName(p) ]) : serverName(p), 'st-l st-srv'),
        bad ? td('Download', '\u2014') : speed('Download', p, DL, 'dl'),
        bad ? td('Upload', '\u2014') : speed('Upload', p, UL, 'ul'),
        rated('Latency', 'lat', num(p[LAT]), fmtNum(num(p[LAT]), 1)),
        rated('Bufferbloat', 'bloat', bloat, '+' + fmtNum(bloat, 1)),
        rated('Jitter', 'jit', num(p[JIT]), fmtNum(num(p[JIT]), 1)),
        rated('Loss', 'loss', loss, fmtNum(loss, 1) + '%'),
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
          type: def.bars ? 'bar' : 'line',
          plugins: def.wide ? [ LATEST ] : [],
          data: { labels: [], datasets: def.series.map(function(s) {
            if (def.bars) return { label: s[0], data: [], borderRadius: 2, minBarLength: 0, maxBarThickness: 10,
                                   barPercentage: 1, categoryPercentage: 0.9 };
            return { label: s[0], data: [], fill: !s[3], borderDash: s[3] ? [ 5, 4 ] : [], borderWidth: 2, cubicInterpolationMode: 'monotone',
                     pointHoverRadius: 5, spanGaps: true };
          }) },
          options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            layout: { padding: { right: def.wide ? 9 : 0, top: 4 } },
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
    CHARTS.forEach(function(def) {
      var ch = st.charts[def.k];
      if (!ch) return;
      ch.data.labels = good.map(function(p) { return p[TIME]; });
      def.series.forEach(function(s, i) {
        var vals = good.map(function(p) { return num(p[s[1]]); });
        ch.data.datasets[i].data = vals;
        // Counted per line: right after an upgrade only a few results have a
        // latency under load, and a lone one has no line to be seen by.
        var n = vals.filter(function(v) { return v !== null; }).length;
        ch.data.datasets[i].pointRadius = def.wide || n > 40 ? 0 : 2.5;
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
          if (def.bars) {
            ds.backgroundColor = function(ctx) {
              var v = ctx.parsed ? ctx.parsed.y : 0;
              return 'rgb(' + c.severity[Math.round(severity(def.k, v || 0) * 20)] + ')';
            };
            return;
          }
          // Speeds repeat the sweep of their dial, left to right.
          var a = def.wide ? s[2] + 'a' : s[2], b = def.wide ? s[2] + 'b' : s[2];
          ds.pointBackgroundColor = ds.pointBorderColor = ds.stEnd = rgb(b);
          ds.stHalo = rgb(b, 0.25);
          if (s[3]) ds.pointBackgroundColor = rgb('panel');
          ds.borderWidth = def.wide ? 2.5 : 2;
          ds.borderColor = function(ctx) {
            var r = ctx.chart.chartArea;
            if (!r || a === b) return rgb(b);
            var g = ctx.chart.ctx.createLinearGradient(r.left, 0, r.right, 0);
            g.addColorStop(0, rgb(a));
            g.addColorStop(1, rgb(b));
            return g;
          };
          ds.backgroundColor = function(ctx) {
            var r = ctx.chart.chartArea;
            if (!r) return rgb(b, 0.1);
            var g = ctx.chart.ctx.createLinearGradient(0, r.top, 0, r.bottom);
            g.addColorStop(0, rgb(b, def.wide ? 0.32 : 0.18));
            g.addColorStop(1, rgb(b, 0));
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
      el.now.classList.toggle('st-running', mine);
      if (!mine) {
        el.run.textContent = SECTIONS[key].button;
        el.fill.style.transform = '';
        METERS.forEach(function(t) { el.meters[t.k].node.classList.remove('st-live', 'st-done'); });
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
    var meters = this._state[run.key].el.meters, m = meters[phase.meter];
    if (run.live && run.live.phase !== live.phase) {
      var prev = meters[PHASES[run.live.phase].meter].node.classList;
      prev.remove('st-live');
      prev.add('st-done');
    }
    run.live = live;
    // The first events of a phase can carry no figure yet.
    if (live.value > 0) {
      m.set(live.value, 1400);
      m.node.classList.add('st-live');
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
    // Everything back to zero; the test fills it in again.
    var meters = this._state[key].el.meters;
    METERS.forEach(function(t) { meters[t.k].set(t.dial ? 0 : null, 500); });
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
        // The dials show it; a banner would only push them down and back up.
        self._state[key].el.sub.textContent = 'Test complete with ' + serverName(newest || []);
        return;
      }
      var svr = newest[SERVER].replace(/^(?:ERROR|TIMEOUT)\s*/, '');
      if (/\[no-wg-ip\]/.test(svr)) {
        self._say(key, 'error', 'No WireGuard interface has an IP address, so the test did not run. '
          + 'Check that the tunnel is connected, or pick the interface under Settings.');
      } else if (/\[ookla-limit\]/.test(svr)) {
        self._say(key, 'error', 'Ookla is refusing tests for now because there were too many. '
          + 'This clears by itself but can take hours. The server and your connection are not at fault.');
      } else if (/^TIMEOUT/.test(newest[SERVER])) {
        self._say(key, 'error', 'The test timed out ' + svr + '. The server may be unreachable on this connection.');
      } else {
        self._say(key, 'error', 'The test failed ' + svr + '. Details are in ' + sec.log + '.');
      }
    });
  },

  // ── Versions ────────────────────────────────────────────────────────────
  _showAbout: function(st) {
    if (!st.version) return;
    var cli = st.cli === 'missing' ? 'Speedtest CLI not installed'
            : st.cli ? 'Speedtest CLI ' + st.cli : '';
    this._aboutEl.textContent = 'luci-app-speedtest ' + st.version + (cli ? ' \u00b7 ' + cli : '');
    if (VERSION !== st.version)
      this._aboutEl.append(' \u00b7 ', E('strong', {}, [ 'This page is an older copy (' + VERSION + '). Press Ctrl+F5.' ]));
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
    var el = { meters: {}, canvas: {} };
    var st = this._state[key] = {
      rows: [], good: [], charts: {}, el: el, open: false, sortCol: TIME, sortAsc: false
    };

    function dot(c, sweep, hollow) {
      if (hollow) return E('span', { 'class': 'st-dot', 'style': 'box-sizing:border-box;border:2px solid var(--st-' + c + ')' });
      return E('span', { 'class': 'st-dot', 'style': 'background:' + (sweep
        ? 'linear-gradient(90deg,var(--st-' + c + 'a),var(--st-' + c + 'b))' : 'var(--st-' + c + ')') + (sweep ? ';width:16px;border-radius:4px' : '') });
    }

    el.sub = E('div', { 'class': 'st-sub', 'aria-live': 'polite' });
    el.run = E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { self._startTest(key); } }, [ sec.button ]);
    el.fill = E('div', { 'class': 'st-bar-fill' });
    el.bar = E('div', { 'class': 'st-bar', 'hidden': '' }, [ el.fill ]);
    el.msg = E('div', { 'class': 'st-msg alert-message', 'role': 'status', 'hidden': '' });
    el.empty = E('div', { 'class': 'st-empty', 'hidden': '' }, [ 'Run a test to start the history.' ]);

    METERS.forEach(function(t) { el.meters[t.k] = makeMeter(t, key); });
    el.lossNote = E('span', { 'class': 'st-note' });
    el.now = E('div', { 'class': 'st-now' }, [
      el.meters.dl.node, el.meters.ul.node,
      E('div', { 'class': 'st-strips' }, [ el.meters.lat.node, el.meters.bloat.node, el.meters.jit.node, el.meters.loss.node ])
    ]);

    var charts = E('div', { 'class': 'st-charts' }, CHARTS.map(function(def) {
      el.canvas[def.k] = E('canvas', { 'role': 'img', 'aria-label': sec.title + ': ' + def.title + ' history' });
      return E('div', { 'class': 'st-chart' + (def.wide ? ' st-wide' : '') }, [
        E('div', { 'class': 'st-chart-hd' }, [
          E('span', { 'class': 'st-chart-t' }, [ def.title ]),
          def.series.length < 2 ? el.lossNote : E('span', { 'class': 'st-keys' }, def.series.map(function(s) {
            return E('span', { 'class': 'st-key' }, [ dot(s[2], def.wide, s[3]), s[0] ]);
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
      el.bar, el.msg, el.empty, el.now, el.body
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
      // The menu and tabs already say where we are; this is for screen readers.
      E('h2', { 'class': 'st-h2' }, [ 'Speedtest' ]),
      this._errEl,
      this._section('bb'),
      this._section('wg'),
      this._aboutEl = E('div', { 'class': 'st-about' })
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
      // Lets the dials sweep up from zero once, now that they are on screen.
      requestAnimationFrame(function() { requestAnimationFrame(function() { root.classList.add('st-ready'); }); });
      loadChartJs().then(function() {
        if (self._root === root && root.isConnected) self._initCharts();
      }).catch(function() {
        root.querySelectorAll('.st-cv').forEach(function(el) { el.textContent = 'Charts could not be loaded.'; });
      });
      // A scheduled test, or one started elsewhere, may be in flight.
      api.json('/cgi-bin/status.cgi?about=1').then(function(st) {
        if (self._root !== root) return;
        self._showAbout(st);
        if (!self._run && st.running && SECTIONS[st.type]) self._follow(st.type, st.age);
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
