'use strict';
'require baseclass';

// ── Session ───────────────────────────────────────────────────────────────
// LuCI's sysauth cookie is scoped to Path=/cgi-bin/luci and marked HttpOnly,
// so it is neither sent to sibling CGI scripts nor readable from JS. The page
// env is the only source available to us. L.session.getID() is the documented
// accessor; it returns 32 zeros when not logged in.
function sessionId() {
  var sid = '';
  try {
    if (typeof L !== 'undefined' && L.session && L.session.getID) sid = L.session.getID();
  } catch (e) {}
  if (!sid) {
    try {
      if (typeof L !== 'undefined' && L.env && L.env.sessionid) sid = L.env.sessionid;
    } catch (e) {}
  }
  return /^[a-fA-F0-9]{32}$/.test(sid || '') ? sid : '';
}

// uhttpd exports only a fixed whitelist of headers to CGI processes, so a
// custom header is dropped before our script ever runs. Authorization and
// Cookie are both on that whitelist, so the token goes through those two.
// SameSite=Strict on the cookie, and the preflight requirement on
// Authorization, preserve the CSRF protection.
function stFetch(url, method, body) {
  var sid = sessionId();
  var opts = { method: method || 'GET', cache: 'no-store', credentials: 'same-origin' };
  if (sid) {
    try {
      document.cookie = 'st_sid=' + sid + '; path=/cgi-bin; SameSite=Strict'
        + (window.location.protocol === 'https:' ? '; Secure' : '');
    } catch (e) {}
    opts.headers = { 'Authorization': 'Bearer ' + sid };
  }
  if (body !== undefined) {
    opts.headers = opts.headers || {};
    opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    opts.body = body;
  }
  return fetch(url + (url.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now(), opts);
}

// JSON endpoints answer 200 with status "error" and a readable message.
function stJson(url, method, body) {
  return stFetch(url, method, body)
    .then(function(r) { return r.json(); })
    .catch(function() { throw new Error('Could not reach the speedtest endpoint on the router.'); })
    .then(function(json) {
      if (json.status === 'error') throw new Error((json.message || 'Unknown error') + '.');
      return json;
    });
}

return baseclass.extend({ fetch: stFetch, json: stJson });
