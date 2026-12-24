'use strict';
'require view';
'require form';
'require ui';
'require speedtest.api as api';

var INTS = [ 'max_rows', 'max_log_lines', 'bb_timeout', 'wg_timeout' ];

function ids(v) { return (v || '').split(/\s+/).filter(function(s) { return s; }); }

return view.extend({
  handleSaveApply: null,

  load: function() {
    return api.json('/cgi-bin/settings.cgi').catch(function(e) { return { error: e.message }; });
  },

  render: function(cfg) {
    if (cfg.error)
      return E('div', { 'class': 'cbi-map' }, [
        E('h2', {}, [ 'Speedtest settings' ]),
        E('div', { 'class': 'alert-message error' }, [ cfg.error ])
      ]);

    var data = { main: {
      schedule_hours: cfg.schedule_hours, schedule_target: cfg.schedule_target,
      bb_servers: ids(cfg.bb_servers), wg_servers: ids(cfg.wg_servers), wg_iface: cfg.wg_iface,
      live: cfg.live
    } };
    INTS.forEach(function(k) { data.main[k] = cfg[k]; });

    var m = this._map = new form.JSONMap(data, 'Speedtest settings',
      'Saved to /etc/speedtest.conf and used from the next test on.');
    var s, o;

    s = m.section(form.NamedSection, 'main', 'main', 'Automatic tests');
    o = s.option(form.ListValue, 'schedule_hours', 'Run a test',
      'Every test transfers real data, often more than 1 GB on a fast line. Mind this on metered connections.');
    [ ['0', 'Never'], ['1', 'Every hour'], ['2', 'Every 2 hours'], ['3', 'Every 3 hours'], ['4', 'Every 4 hours'],
      ['6', 'Every 6 hours'], ['8', 'Every 8 hours'], ['12', 'Every 12 hours'], ['24', 'Once a day'] ]
      .forEach(function(v) { o.value(v[0], v[1]); });
    o = s.option(form.ListValue, 'schedule_target', 'Connection');
    o.value('both', 'Broadband, then VPN');
    o.value('bb', 'Broadband only');
    o.value('wg', 'VPN only');
    [ '1', '2', '3', '4', '6', '8', '12', '24' ].forEach(function(h) { o.depends('schedule_hours', h); });
    o.retain = true;

    s = m.section(form.NamedSection, 'main', 'main', 'Servers');
    o = s.option(form.DynamicList, 'bb_servers', 'Broadband servers',
      'Ookla server IDs. One is picked at random for each test. Leave empty to choose automatically.');
    o.datatype = 'uinteger';
    o = s.option(form.DynamicList, 'wg_servers', 'VPN servers',
      'Automatic is usually best here, because VPN providers often block particular servers.');
    o.datatype = 'uinteger';
    o = s.option(form.Value, 'wg_iface', 'VPN interface',
      'Any other connected WireGuard interface is used when this one has no address.');
    (cfg.interfaces || []).forEach(function(i) { o.value(i); });
    o.rmempty = false;
    o.validate = function(id, v) {
      return /^[A-Za-z0-9_.@-]{1,15}$/.test(v) || 'Enter an interface name, for example wgclient1';
    };

    s = m.section(form.NamedSection, 'main', 'main', 'Advanced');
    o = s.option(form.Flag, 'live', 'Live speeds',
      'Show speeds while a test runs. Turn this off if tests fail with your version of the Ookla tool.');
    o.rmempty = false;
    [ [ 'max_rows', 'Results to keep', 'Per connection. Older results are deleted when the next test finishes.', 10, 5000 ],
      [ 'bb_timeout', 'Broadband time limit', 'Seconds before a test is stopped.', 30, 600 ],
      [ 'wg_timeout', 'VPN time limit', 'Seconds before a test is stopped.', 30, 600 ],
      [ 'max_log_lines', 'Log lines to keep', null, 10, 5000 ] ].forEach(function(f) {
      o = s.option(form.Value, f[0], f[1], f[2]);
      o.datatype = 'and(uinteger,range(' + f[3] + ',' + f[4] + '))';
      o.rmempty = false;
    });

    return m.render();
  },

  handleSave: function() {
    var m = this._map;
    if (!m) return Promise.resolve();
    // Rejects on a validation error, which LuCI has then already shown.
    return m.save(null, true).then(function() {
      function get(k) { var v = m.data.get('json', 'main', k); return v === null || v === undefined ? '' : v; }
      // Values are IDs, numbers and names only, so none needs URL-encoding.
      var body = [ 'schedule_hours', 'wg_iface' ].concat(INTS).map(function(k) { return k + '=' + get(k); });
      body.push('schedule_target=' + (get('schedule_target') || 'both'), 'live=' + (get('live') === '1' ? '1' : '0'));
      [ 'bb_servers', 'wg_servers' ].forEach(function(k) { body.push(k + '=' + L.toArray(get(k)).join(',')); });
      return api.json('/cgi-bin/settings.cgi', 'POST', body.join('&')).then(function() {
        ui.addTimeLimitedNotification
          ? ui.addTimeLimitedNotification(null, E('p', {}, [ 'Settings saved.' ]), 4000, 'info')
          : ui.addNotification(null, E('p', {}, [ 'Settings saved.' ]), 'info');
      }, function(e) {
        ui.addNotification(null, E('p', {}, [ 'Settings were not saved. ' + e.message ]), 'error');
      });
    });
  }
});
