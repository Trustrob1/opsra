/*!
 * Opsra booking bar and Book now button for a hotel's own website (HOSP-3h)
 * Add to a page:
 *   <script src="https://opsra.com.ng/stay-widget.js" data-slug="your-hotel" data-mode="bar" async></script>
 *   data-mode="bar"    dates and guests, then "Check rooms" opens the booking page with the dates filled in
 *   data-mode="button" one "Book now" button that opens the booking page
 * Optional: data-source="homepage" (shows where bookings came from), data-api="https://..." (testing only).
 * Where it appears: put <div data-opsra-stay-slot></div> in the page; without one it sits right where the script is.
 * It lives in a shadow root, so the website's own styles cannot break it. It never asks for or sends anything about the guest:
 * it only opens the booking page in a new tab.
 */
(function () {
  'use strict'
  var script = document.currentScript
  if (!script) return
  var slug = (script.getAttribute('data-slug') || '').toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) return
  var mode = script.getAttribute('data-mode') === 'button' ? 'button' : 'bar'
  var source = (script.getAttribute('data-source') || 'website').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30) || 'website'
  var api = (script.getAttribute('data-api') || 'https://api.opsra.com.ng/api/v1').replace(/\/+$/, '')
  var seq = (window.__opsraStayCount = (window.__opsraStayCount || 0) + 1)
  if (seq > 3) return

  function pad(n) { return (n < 10 ? '0' : '') + n }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
  function plus(s, n) { var p = s.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2] + n); return iso(d) }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function ink(hex) {                      // white or dark text, whichever reads better on the brand colour
    var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#0F1B2D' : '#FFFFFF'
  }

  fetch(api + '/public/stay/' + encodeURIComponent(slug) + '/widget', { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null })
    .then(function (j) { if (j && j.data && j.data.url) draw(j.data) })
    .catch(function () { /* the website works the same without the bar */ })

  function go(cfg, params) {
    var q = []
    for (var k in params) if (params[k]) q.push(k + '=' + encodeURIComponent(params[k]))
    q.push('s=' + encodeURIComponent(source))
    var url = cfg.url + '?' + q.join('&')
    var w = null
    try { w = window.open(url, '_blank', 'noopener') } catch (e) { w = null }
    if (!w) window.location.href = url
  }

  function draw(cfg) {
    var color = /^#[0-9A-Fa-f]{6}$/.test(cfg.color || '') ? cfg.color : '#2467E3'
    var text = ink(color)
    var host = document.createElement('div')
    var slot = seq === 1 ? document.querySelector('[data-opsra-stay-slot]') : null
    if (slot) slot.appendChild(host)
    else if (script.parentNode) script.parentNode.insertBefore(host, script.nextSibling)
    else document.body.appendChild(host)
    var root = host.attachShadow({ mode: 'open' })
    var today = iso(new Date())
    var css = '*{box-sizing:border-box}:host{display:block}' +
      '.w{font-family:"Hanken Grotesk",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1B1F28}' +
      '.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;background:#fff;border:1px solid #E1E5EC;border-radius:16px;padding:16px;box-shadow:0 10px 30px rgba(15,27,45,.12)}' +
      '.f{flex:1 1 130px;min-width:120px}label{display:block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#5B6270;margin:0 0 6px}' +
      'input,select{width:100%;height:46px;border:1.5px solid #E1E5EC;border-radius:10px;padding:0 10px;font:inherit;font-size:16px;color:#1B1F28;background:#fff}' +
      'input:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid ' + color + '55;outline-offset:1px}' +
      'button{min-height:46px;padding:0 22px;border:0;border-radius:10px;background:' + color + ';color:' + text + ';font:inherit;font-size:16px;font-weight:700;cursor:pointer}' +
      'button:hover{filter:brightness(.94)}.b{flex:1 1 150px}.one{display:inline-block}@media(max-width:520px){.b{flex-basis:100%}}'
    if (mode === 'button') {
      root.innerHTML = '<style>' + css + '</style><div class="w one"><button type="button">Book now</button></div>'
      root.querySelector('button').addEventListener('click', function () { go(cfg, {}) })
      return
    }
    root.innerHTML = '<style>' + css + '</style><form class="w bar" aria-label="Book a room at ' + esc(cfg.name || 'this hotel') + '">' +
      '<div class="f"><label for="ci">Check-in</label><input id="ci" type="date" min="' + today + '" value="' + plus(today, 1) + '" required></div>' +
      '<div class="f"><label for="co">Check-out</label><input id="co" type="date" min="' + plus(today, 1) + '" value="' + plus(today, 2) + '" required></div>' +
      '<div class="f"><label for="ad">Guests</label><select id="ad">' + [1, 2, 3, 4, 5, 6].map(function (n) { return '<option value="' + n + '"' + (n === 2 ? ' selected' : '') + '>' + n + (n === 1 ? ' guest' : ' guests') + '</option>' }).join('') + '</select></div>' +
      '<div class="b"><button type="submit" style="width:100%">Check rooms</button></div></form>'
    var ci = root.getElementById('ci'), co = root.getElementById('co')
    ci.addEventListener('change', function () {
      if (!ci.value) return
      co.min = plus(ci.value, 1)
      if (!co.value || co.value <= ci.value) co.value = plus(ci.value, 1)
    })
    root.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault()
      if (!ci.value || !co.value || co.value <= ci.value) { co.focus(); return }
      go(cfg, { check_in: ci.value, check_out: co.value, adults: root.getElementById('ad').value })
    })
  }
})()
