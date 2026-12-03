/* Tanktag live – panel, som bogmærket lægger ind i en åben Tanktag-side.
 * Sender modellen til hjælpeprogrammet fd_live.py, som åbner den i FEM-Design.
 * Ændrer ikke Tanktag: bruger kun window.TankApp.params() og window.TankApp.buildXml().
 * Hjælpeprogrammet sætter adressen ind i stedet for __TANKTAG_LIVE_URL__. */
(function () {
  'use strict';
  var BASE = '__TANKTAG_LIVE_URL__';
  if (window.__tanktagLive) { window.__tanktagLive.show(); return; }
  if (!window.TankApp || typeof window.TankApp.buildXml !== 'function') {
    window.alert('Tanktag live: åbn Tanktag først, og klik så på bogmærket.');
    return;
  }

  var ROLIG_MS = 1500;      // så længe der skal være ro efter en ændring, før modellen sendes
  var KEY = 'tanktag-live-auto';
  var auto = true;
  try { auto = window.localStorage.getItem(KEY) !== '0'; } catch (e) { /* ok */ }

  var css = '#tt-live{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:280px;max-width:calc(100vw - 32px);' +
    'font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:#fff;color:#1a1a1a;border:1px solid #c8c8c8;' +
    'border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:10px 12px}' +
    '#tt-live b{font-size:13px}#tt-live .tt-x{float:right;border:0;background:none;font-size:16px;line-height:1;cursor:pointer;color:#666}' +
    '#tt-live label{display:flex;gap:6px;align-items:center;margin:8px 0 6px}' +
    '#tt-live .tt-send{font:inherit;padding:4px 10px;border:1px solid #999;border-radius:5px;background:#f4f4f4;cursor:pointer}' +
    '#tt-live .tt-s{margin-top:6px;color:#555;min-height:1.4em}#tt-live .tt-s.ok{color:#17663a}#tt-live .tt-s.bad{color:#a4161a}' +
    '@media (prefers-color-scheme: dark){#tt-live{background:#22252a;color:#eee;border-color:#444}#tt-live .tt-send{background:#33373d;color:#eee;border-color:#555}' +
    '#tt-live .tt-s{color:#bbb}#tt-live .tt-s.ok{color:#6fd08f}#tt-live .tt-s.bad{color:#ff8a8a}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var box = document.createElement('div');
  box.id = 'tt-live';
  box.innerHTML = '<button type="button" class="tt-x" title="Luk (sender ikke mere)">×</button><b>Live til FEM-Design</b>' +
    '<label><input type="checkbox" class="tt-auto"> Send automatisk ved ændringer</label>' +
    '<button type="button" class="tt-send">Send nu</button><div class="tt-s"></div>';
  document.body.appendChild(box);
  var chk = box.querySelector('.tt-auto'), sEl = box.querySelector('.tt-s');
  chk.checked = auto;

  function status(t, cls) { sEl.textContent = t; sEl.className = 'tt-s' + (cls ? ' ' + cls : ''); }
  function nowTxt() { return new Date().toLocaleTimeString('da-DK'); }

  var last = null, changedAt = 0, sentKey = null, busy = false, timer = null, poll = null;

  function key() { try { return JSON.stringify(window.TankApp.params()); } catch (e) { return null; } }

  function send(k) {
    var xml;
    try { xml = window.TankApp.buildXml(); } catch (e) {
      sentKey = k;
      status('Modellen kan ikke dannes: ' + String(e && e.message ? e.message : e).split('\n')[0], 'bad');
      return;
    }
    busy = true;
    status('Sender …');
    fetch(BASE + '/model', { method: 'POST', body: xml, headers: { 'Content-Type': 'text/plain;charset=utf-8' } })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) { sentKey = k; status('Tanktag live afviste modellen: ' + (j.fejl || r.status), 'bad'); return; }
          sentKey = k; status('Sendt ' + nowTxt() + '. Åbner i FEM-Design …'); watch(j.id);
        });
      })
      .catch(function () { status('Ingen forbindelse til Tanktag live. Kører fd_live.py?', 'bad'); })
      .then(function () { busy = false; });
  }

  // følg med i, hvornår FEM-Design har åbnet modellen
  function watch(id) {
    if (poll) clearInterval(poll);
    var n = 0;
    poll = setInterval(function () {
      if (++n > 300) { clearInterval(poll); poll = null; return; }
      fetch(BASE + '/status').then(function (r) { return r.json(); }).then(function (s) {
        if (s.aabnet >= id || (s.fejl_id >= id)) {
          clearInterval(poll); poll = null;
          if (s.fejl_id >= id && s.fejl_id > s.aabnet) status('FEM-Design kunne ikke åbne modellen: ' + s.fejl, 'bad');
          else if (s.aabnet === id) status('Åbnet i FEM-Design ' + s.tid + '.', 'ok');
        }
      }).catch(function () { /* prøver igen */ });
    }, 1000);
  }

  function tick() {
    var k = key();
    if (k === null) return;
    if (k !== last) { last = k; changedAt = Date.now(); }
    if (chk.checked && !busy && k !== sentKey && Date.now() - changedAt >= ROLIG_MS) send(k);
  }

  chk.addEventListener('change', function () {
    try { window.localStorage.setItem(KEY, chk.checked ? '1' : '0'); } catch (e) { /* ok */ }
    status(chk.checked ? 'Sender ved ændringer.' : 'Sender kun med Send nu.');
  });
  box.querySelector('.tt-send').addEventListener('click', function () { if (!busy) send(key()); });
  box.querySelector('.tt-x').addEventListener('click', function () {
    clearInterval(timer); if (poll) clearInterval(poll);
    box.remove(); st.remove(); window.__tanktagLive = null;
  });

  fetch(BASE + '/status').then(function () {
    status(chk.checked ? 'Forbundet. Sender ved ændringer.' : 'Forbundet. Sender kun med Send nu.', 'ok');
    if (chk.checked) { last = key(); changedAt = 0; }   // send den aktuelle model med det samme
  }).catch(function () { status('Ingen forbindelse til Tanktag live. Kører fd_live.py?', 'bad'); });

  timer = setInterval(tick, 500);
  window.__tanktagLive = { show: function () { box.style.display = ''; } };
})();
