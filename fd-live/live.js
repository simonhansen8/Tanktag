/* Tanktag live – panel, som lægges ind i en åben Tanktag-side (af fd_live.py eller af bogmærket).
 * Sender modellen til hjælpeprogrammet fd_live.py, som åbner den i FEM-Design.
 * Ændrer ikke Tanktag: bruger kun window.TankApp.params() og window.TankApp.buildXml().
 * Hjælpeprogrammet sætter adressen ind i stedet for __TANKTAG_LIVE_URL__.
 *
 * Valgfrit (kun når hjælpeprogrammet har beregning.py): »Beregn efter indlæsning« med nøgletal
 * og »Varianter«, der kører gemte varianter efter hinanden og viser en tabel. */
(function () {
  'use strict';
  var BASE = '__TANKTAG_LIVE_URL__';
  if (window.__tanktagLive) { window.__tanktagLive.show(); return; }
  if (!window.TankApp || typeof window.TankApp.buildXml !== 'function') {
    window.alert('Tanktag live: åbn Tanktag først, og klik så på bogmærket.');
    return;
  }

  var ROLIG_MS = 1500;      // så længe der skal være ro efter en ændring, før modellen sendes
  function hent(k, std) { try { var v = window.localStorage.getItem(k); return v === null ? std : v === '1'; } catch (e) { return std; } }
  function gem(k, v) { try { window.localStorage.setItem(k, v ? '1' : '0'); } catch (e) { /* ok */ } }
  function hentTekst(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function gemTekst(k, v) { try { if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v); } catch (e) { /* ok */ } }

  // Panelet genopstår efter en genindlæsning: Tanktag (index.html) henter live.js igen fra denne adresse,
  // så længe den står her. Lukkes panelet med ×, fjernes den.
  var URL_NOEGLE = 'tanktag-live-url', SENDT_NOEGLE = 'tanktag-live-sendt';
  gemTekst(URL_NOEGLE, BASE);
  // kort fingeraftryk af parametrene, så en genindlæst side kan se, om FEM-Design allerede har den aktuelle model
  function aftryk(k) {
    if (k === null || k === undefined) return null;
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < k.length; i++) { var c = k.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519) ^ (h2 >>> 13); }
    return (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36) + '.' + k.length;
  }

  var css = '#tt-live{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:300px;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);overflow:auto;' +
    'font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:#fff;color:#1a1a1a;border:1px solid #c8c8c8;' +
    'border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.18);padding:10px 12px;box-sizing:border-box}' +
    '#tt-live b{font-size:13px}#tt-live .tt-x{float:right;border:0;background:none;font-size:16px;line-height:1;cursor:pointer;color:#666}' +
    '#tt-live label{display:flex;gap:6px;align-items:center;margin:6px 0}' +
    '#tt-live button.tt-b{font:inherit;padding:3px 9px;border:1px solid #999;border-radius:5px;background:#f4f4f4;color:inherit;cursor:pointer}' +
    '#tt-live button.tt-b:disabled{opacity:.5;cursor:default}' +
    '#tt-live .tt-s{margin-top:6px;color:#555;min-height:1.4em;overflow-wrap:anywhere}#tt-live .ok{color:#17663a}#tt-live .bad{color:#a4161a}' +
    '#tt-live table{border-collapse:collapse;width:100%;margin-top:6px;font-variant-numeric:tabular-nums}' +
    '#tt-live td,#tt-live th{padding:2px 4px;border-bottom:1px solid #e3e3e3;text-align:right;vertical-align:top}' +
    '#tt-live td:first-child,#tt-live th:first-child{text-align:left}#tt-live th{font-weight:600}' +
    '#tt-live .tt-note{color:#777;font-size:11px}#tt-live details{margin-top:8px;border-top:1px solid #e3e3e3;padding-top:6px}' +
    '#tt-live summary{cursor:pointer;font-weight:600}#tt-live input[type=text]{font:inherit;width:120px;padding:2px 4px}' +
    '#tt-live .tt-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}' +
    '#tt-live .tt-del{border:0;background:none;color:#a4161a;cursor:pointer;font-size:14px;line-height:1;padding:0 2px}' +
    '@media (prefers-color-scheme: dark){#tt-live{background:#22252a;color:#eee;border-color:#444}#tt-live button.tt-b{background:#33373d;border-color:#555}' +
    '#tt-live .tt-s{color:#bbb}#tt-live .ok{color:#6fd08f}#tt-live .bad{color:#ff8a8a}#tt-live td,#tt-live th,#tt-live details{border-color:#3a3d42}#tt-live .tt-note{color:#999}}';
  css += '#tt-live-dlg{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;padding:16px}' +
    '#tt-live-dlg>div{background:#fff;color:#1a1a1a;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.3);padding:16px 18px;max-width:380px;width:100%;' +
    'font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;box-sizing:border-box}' +
    '#tt-live-dlg p{margin:0 0 12px}#tt-live-dlg .tt-knapper{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}' +
    '#tt-live-dlg button{font:inherit;padding:5px 12px;border:1px solid #999;border-radius:6px;background:#f4f4f4;color:inherit;cursor:pointer}' +
    '#tt-live-dlg button.tt-prim{background:#1d5fbf;border-color:#1d5fbf;color:#fff}' +
    '#tt-live-dlg label{display:flex;gap:6px;align-items:center;font-size:13px;color:#555}' +
    '@media (prefers-color-scheme: dark){#tt-live-dlg>div{background:#22252a;color:#eee}#tt-live-dlg button{background:#33373d;border-color:#555}' +
    '#tt-live-dlg button.tt-prim{background:#3b7be0;border-color:#3b7be0}#tt-live-dlg label{color:#bbb}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var box = document.createElement('div');
  box.id = 'tt-live';
  box.innerHTML = '<button type="button" class="tt-x" title="Luk (sender ikke mere)">×</button><b>Live til FEM-Design</b>' +
    '<label><input type="checkbox" class="tt-auto"> Send automatisk ved ændringer</label>' +
    '<label title="Gemmer modellen, der er åben i FEM-Design, som .str med tidsstempel, før den nye åbnes"><input type="checkbox" class="tt-gemf"> Gem den åbne model, før en ny åbnes</label>' +
    '<label class="tt-spl" title="Viser et lille vindue med Gem og send, Send uden at gemme og Annuller, før en ny model åbnes"><input type="checkbox" class="tt-sp"> Spørg, om der skal gemmes, før en ny åbnes</label>' +
    '<label class="tt-ber" hidden><input type="checkbox" class="tt-calc"> Beregn efter indlæsning</label>' +
    '<div class="tt-row"><button type="button" class="tt-b tt-send">Send nu</button>' +
    '<button type="button" class="tt-b tt-gemnu" title="Gem modellen, der er åben i FEM-Design, som .str med tidsstempel">Gem åben model nu</button></div>' +
    '<div class="tt-s"></div><div class="tt-res"></div>' +
    '<details class="tt-var" hidden><summary>Varianter</summary>' +
    '<div class="tt-row"><input type="text" class="tt-vnavn" placeholder="Navn"><button type="button" class="tt-b tt-vgem">Gem variant</button></div>' +
    '<div class="tt-vliste"></div>' +
    '<div class="tt-row"><button type="button" class="tt-b tt-vkoer">Kør alle</button><button type="button" class="tt-b tt-vkopi" hidden>Kopiér tabel</button></div>' +
    '<div class="tt-vs tt-note"></div><div class="tt-vtab"></div></details>';
  document.body.appendChild(box);
  function q(s) { return box.querySelector(s); }
  var chk = q('.tt-auto'), calc = q('.tt-calc'), gemf = q('.tt-gemf'), sEl = q('.tt-s'), resEl = q('.tt-res');
  gemf.checked = hent('tanktag-live-gem', false);
  var sp = q('.tt-sp');
  sp.checked = hent('tanktag-live-spoerg', true);
  // gemmes der altid, er der intet at spørge om
  function visSp() { sp.disabled = gemf.checked; q('.tt-spl').style.opacity = gemf.checked ? '.5' : ''; }
  visSp();
  chk.checked = hent('tanktag-live-auto', true);
  calc.checked = hent('tanktag-live-beregn', false);

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function status(t, cls) { sEl.textContent = t; sEl.className = 'tt-s' + (cls ? ' ' + cls : ''); }
  function nowTxt() { return new Date().toLocaleTimeString('da-DK'); }
  function fmt(v) {
    if (v === null || v === undefined) return '–';
    var a = Math.abs(v), d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
    return v.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  var last = null, changedAt = 0, sentKey = null, busy = false, timer = null, poll = null, koerer = false;
  var foerReload = null;   // aftrykket af modellen, FEM-Design har fra før genindlæsningen (sættes ved opstart)

  function key() { try { return JSON.stringify(window.TankApp.params()); } catch (e) { return null; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function getStatus() { return fetch(BASE + '/status').then(function (r) { return r.json(); }); }

  // sender en StruXML og svarer med id'et
  function post(xml, beregn, gemFoerst) {
    var a = [];
    if (beregn) a.push('beregn=1');
    if (gemFoerst) a.push('gem=1');
    return fetch(BASE + '/model' + (a.length ? '?' + a.join('&') : ''), { method: 'POST', body: xml, headers: { 'Content-Type': 'text/plain;charset=utf-8' } })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw new Error('Tanktag live afviste modellen: ' + (j.fejl || r.status));
          return j.id;
        });
      }, function () { throw new Error('Ingen forbindelse til Tanktag live. Kører fd_live.py?'); });
  }

  // venter, til FEM-Design har åbnet modellen (og evt. regnet den); kalder fremskridt(tekst) undervejs
  function vent(id, beregn, fremskridt) {
    var n = 0, aabnetVist = false;
    function runde() {
      if (++n > 3600) return Promise.reject(new Error('Ingen svar fra FEM-Design.'));
      return getStatus().then(function (s) {
        if (s.fejl_id >= id && s.fejl_id > s.aabnet) throw new Error('FEM-Design kunne ikke åbne modellen: ' + s.fejl);
        if (s.aabnet >= id && s.aabnet !== id) return { sprunget: true };
        if (s.aabnet === id) {
          if (!beregn || !s.beregning_mulig) return { tid: s.tid, gemt: s.gemt };
          var res = s.resultater && s.resultater[String(id)];
          if (res) return { tid: s.tid, res: res, gemt: s.gemt };
          if (!aabnetVist) { aabnetVist = true; fremskridt('Åbnet ' + s.tid + '. Beregner …'); }
        }
        return sleep(1000).then(runde);
      }, function () { return sleep(1000).then(runde); });
    }
    return runde();
  }

  function visNoegletal(el, res) {
    if (!res) { el.innerHTML = ''; return; }
    if (res.fejl) { el.innerHTML = '<div class="bad">Beregningen fejlede: ' + esc(res.fejl) + '</div>'; return; }
    var h = '<table><tr><th>Nøgletal</th><th>Værdi</th><th>Hvor</th></tr>';
    (res.noegletal || []).forEach(function (n) {
      h += '<tr><td>' + esc(n.navn) + '</td><td>' + (n.vaerdi === null ? '–' : esc(fmt(n.vaerdi)) + (n.enhed ? ' ' + esc(n.enhed) : '')) +
        '</td><td>' + esc(n.hvor || '') + '</td></tr>' + (n.vaerdi === null && n.note ? '<tr><td colspan="3" class="tt-note">' + esc(n.note) + '</td></tr>' : '');
    });
    el.innerHTML = h + '</table><div class="tt-note">Regnet på ' + fmt(res.sek) + ' s' + (res.stabilitet ? ', med stabilitet' : '') + '.' +
      (res.kombinationer === 0 ? ' Modellen har ingen lastkombinationer, så der er kun regnet lasttilfælde: slå kombinationerne til på fanen Kombinationer i Tanktag.' : '') + '</div>';
  }

  // ---------- spørg, om den åbne model skal gemmes, når fluebenet ikke er sat ----------
  var dlg = null;

  function spoerg(tekst) {
    // svarer med 'gem', 'send' eller 'annuller'
    if (gemf.checked) return Promise.resolve('gem');
    if (!sp.checked) return Promise.resolve('send');
    return getStatus().then(function (s) {
      if (!s.aabnet) return 'send';          // intet åbnet i FEM-Design endnu i denne kørsel
      return visDialog(tekst);
    }, function () { return 'send'; });       // ingen forbindelse: afsendelsen fejler alligevel og siger det
  }

  function visDialog(tekst) {
    return new Promise(function (svar) {
      dlg = document.createElement('div');
      dlg.id = 'tt-live-dlg';
      dlg.innerHTML = '<div role="dialog" aria-modal="true" aria-labelledby="tt-dlg-t"><p id="tt-dlg-t"><b>Gem den åbne model først?</b><br>' + esc(tekst) + '</p>' +
        '<div class="tt-knapper"><button type="button" class="tt-prim" data-v="gem">Gem og send</button>' +
        '<button type="button" data-v="send">Send uden at gemme</button><button type="button" data-v="annuller">Annuller</button></div></div>';
      document.body.appendChild(dlg);
      function luk(v) {
        if (!dlg) return;
        document.removeEventListener('keydown', taster, true);
        dlg.remove(); dlg = null;
        svar(v);
      }
      function taster(e) { if (e.key === 'Escape') { e.preventDefault(); luk('annuller'); } }
      dlg.addEventListener('click', function (e) {
        var v = e.target.getAttribute && e.target.getAttribute('data-v');
        if (v) luk(v); else if (e.target === dlg) luk('annuller');
      });
      document.addEventListener('keydown', taster, true);
      dlg.querySelector('.tt-prim').focus();
    });
  }

  function send(k) {
    try { window.TankApp.buildXml(); } catch (e) {   // kan modellen ikke dannes, spørges der ikke
      sentKey = k;
      status('Modellen kan ikke dannes: ' + String(e && e.message ? e.message : e).split('\n')[0], 'bad');
      return;
    }
    busy = true;   // ingen automatisk afsendelse, mens der spørges
    spoerg('Modellen, der er åben i FEM-Design, bliver erstattet af den nye. Ændringer, du har lavet i FEM-Design, går tabt, hvis den ikke gemmes.')
      .then(function (valg) {
        if (valg === 'annuller') {
          sentKey = k;   // spørg ikke igen for samme model; næste ændring sendes som normalt
          busy = false;
          status('Ikke sendt. Tryk Send nu for at sende.');
          return;
        }
        afsend(key() || k, valg === 'gem');
      });
  }

  function afsend(k, gemFoerst) {
    var xml, beregn = calc.checked && !q('.tt-ber').hidden;
    try { xml = window.TankApp.buildXml(); } catch (e) {
      sentKey = k;
      busy = false;
      status('Modellen kan ikke dannes: ' + String(e && e.message ? e.message : e).split('\n')[0], 'bad');
      return;
    }
    busy = true;
    status('Sender …');
    var mit = {};
    poll = mit;
    post(xml, beregn, gemFoerst).then(function (id) {
      sentKey = k;
      foerReload = null;
      gemTekst(SENDT_NOEGLE, aftryk(k));
      busy = false;
      status('Sendt ' + nowTxt() + '. Åbner i FEM-Design …');
      return vent(id, beregn, function (t) { if (poll === mit) status(t); }).then(function (r) {
        if (poll !== mit || r.sprunget) return;
        status('Åbnet i FEM-Design ' + r.tid + (r.res ? ', beregnet' : '') + '.' + (r.gemt ? ' Den forrige model er gemt som ' + r.gemt + '.' : ''), 'ok');
        if (beregn) visNoegletal(resEl, r.res);
      });
    }).catch(function (e) { if (poll === mit) status(e.message, 'bad'); })
      .then(function () { busy = false; });
  }

  function tick() {
    if (koerer) return;
    var k = key();
    if (k === null) return;
    if (k !== last) { last = k; changedAt = Date.now(); }
    if (foerReload !== null && k !== sentKey && aftryk(k) === foerReload) sentKey = k;   // FEM-Design har den allerede
    if (chk.checked && !busy && k !== sentKey && Date.now() - changedAt >= ROLIG_MS) send(k);
  }

  // ---------- varianter (kun i hukommelsen, forsvinder når siden lukkes) ----------
  var varianter = [], tabel = null;

  function visVarianter() {
    q('.tt-vliste').innerHTML = varianter.length ? varianter.map(function (v, i) {
      return '<div class="tt-row"><button type="button" class="tt-del" data-i="' + i + '" title="Fjern">×</button>' + esc(v.navn) + '</div>';
    }).join('') : '<div class="tt-note">Ingen varianter endnu. Indstil Tanktag, skriv et navn, og tryk Gem variant.</div>';
    q('.tt-vkoer').disabled = koerer || varianter.length === 0;
  }

  function visTabel() {
    var el = q('.tt-vtab');
    q('.tt-vkopi').hidden = !tabel;
    if (!tabel) { el.innerHTML = ''; return; }
    var h = '<table><tr><th>Variant</th>' + tabel.kol.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>';
    tabel.rk.forEach(function (r) {
      h += '<tr><td>' + esc(r.navn) + '</td>' + (r.fejl ? '<td colspan="' + tabel.kol.length + '" class="bad">' + esc(r.fejl) + '</td>'
        : r.v.map(function (v) { return '<td>' + esc(fmt(v)) + '</td>'; }).join('')) + '</tr>';
    });
    el.innerHTML = h + '</table>';
  }

  q('.tt-vgem').addEventListener('click', function () {
    var navn = q('.tt-vnavn').value.trim() || ('Variant ' + (varianter.length + 1)), xml;
    try { xml = window.TankApp.buildXml(); } catch (e) {
      q('.tt-vs').textContent = 'Modellen kan ikke dannes: ' + String(e && e.message ? e.message : e).split('\n')[0];
      return;
    }
    varianter.push({ navn: navn, xml: xml });
    q('.tt-vnavn').value = '';
    q('.tt-vs').textContent = 'Gemt »' + navn + '«.';
    visVarianter();
  });
  q('.tt-vliste').addEventListener('click', function (e) {
    var i = e.target.getAttribute && e.target.getAttribute('data-i');
    if (i === null || i === undefined || koerer) return;
    varianter.splice(+i, 1);
    visVarianter();
  });
  q('.tt-vkoer').addEventListener('click', function () {
    if (koerer || busy || !varianter.length) return;
    koerer = true;
    visVarianter();
    spoerg('Varianterne åbnes efter hinanden i FEM-Design og erstatter den model, der er åben nu.').then(function (valg) {
      if (valg === 'annuller') { koerer = false; visVarianter(); q('.tt-vs').textContent = 'Ikke kørt.'; return; }
      koerAlle(valg === 'gem');
    });
  });

  function koerAlle(gemFoerst) {
    tabel = { kol: [], enh: [], rk: [] };
    foerReload = null;
    gemTekst(SENDT_NOEGLE, null);   // FEM-Design får varianterne, ikke den aktuelle model
    var liste = varianter.slice(), vs = q('.tt-vs');
    var kaede = Promise.resolve();
    liste.forEach(function (v, i) {
      kaede = kaede.then(function () {
        vs.textContent = 'Kører ' + (i + 1) + ' af ' + liste.length + ': ' + v.navn + ' …';
        return post(v.xml, true, i === 0 && gemFoerst).then(function (id) {
          return vent(id, true, function (t) { vs.textContent = (i + 1) + ' af ' + liste.length + ', ' + v.navn + ': ' + t; });
        }).then(function (r) {
          if (!r.res || r.res.fejl) { tabel.rk.push({ navn: v.navn, fejl: r.res ? r.res.fejl : 'ikke beregnet' }); return; }
          var row = { navn: v.navn, v: [] };
          r.res.noegletal.forEach(function (n) {
            var c = n.navn + (n.enhed ? ' [' + n.enhed + ']' : ''), j = tabel.kol.indexOf(c);
            if (j < 0) { tabel.kol.push(c); j = tabel.kol.length - 1; }
            row.v[j] = n.vaerdi;
          });
          tabel.rk.push(row);
        }, function (e) { tabel.rk.push({ navn: v.navn, fejl: e.message }); })
          .then(visTabel);
      });
    });
    kaede.then(function () {
      tabel.rk.forEach(function (r) { if (r.v) for (var j = 0; j < tabel.kol.length; j++) if (r.v[j] === undefined) r.v[j] = null; });
      visTabel();
      vs.textContent = 'Færdig ' + nowTxt() + '. FEM-Design viser nu den sidste variant.';
      koerer = false;
      sentKey = null;   // så den aktuelle model sendes igen, hvis der sendes automatisk
      visVarianter();
    });
  }
  q('.tt-vkopi').addEventListener('click', function () {
    if (!tabel) return;
    var t = ['Variant'].concat(tabel.kol).join('\t') + '\n' + tabel.rk.map(function (r) {
      return [r.navn].concat(r.fejl ? [r.fejl] : r.v.map(function (v) { return v === null ? '' : String(v).replace('.', ','); })).join('\t');
    }).join('\n');
    var ok = function () { q('.tt-vs').textContent = 'Tabellen er kopieret. Indsæt den i Excel.'; };
    try { navigator.clipboard.writeText(t).then(ok, function () { q('.tt-vs').textContent = 'Browseren afviste kopieringen.'; }); } catch (e) { /* ok */ }
  });

  // ---------- opstart ----------
  chk.addEventListener('change', function () {
    gem('tanktag-live-auto', chk.checked);
    status(chk.checked ? 'Sender ved ændringer.' : 'Sender kun med Send nu.');
  });
  calc.addEventListener('change', function () {
    gem('tanktag-live-beregn', calc.checked);
    if (!calc.checked) resEl.innerHTML = '';
    else status('Beregner efter hver indlæsning. Tryk Send nu for at regne den aktuelle model.');
  });
  gemf.addEventListener('change', function () {
    gem('tanktag-live-gem', gemf.checked);
    visSp();
    status(gemf.checked ? 'Gemmer den åbne model, før en ny åbnes.' : sp.checked ? 'Spørger, om der skal gemmes, før en ny åbnes.' : 'Gemmer ikke den åbne model først.');
  });
  sp.addEventListener('change', function () {
    gem('tanktag-live-spoerg', sp.checked);
    status(sp.checked ? 'Spørger, om der skal gemmes, før en ny åbnes.' : 'Spørger ikke, før en ny model åbnes.');
  });
  q('.tt-gemnu').addEventListener('click', function () {
    var knap = this;
    knap.disabled = true;
    status('Gemmer den åbne model …');
    fetch(BASE + '/gem', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      var n = 0;
      function runde() {
        if (++n > 600) throw new Error('Ingen svar fra FEM-Design.');
        return getStatus().then(function (s) {
          var sv = s.gem_svar && s.gem_svar[String(j.id)];
          if (!sv) return sleep(500).then(runde);
          if (sv.fejl) status(sv.fejl, 'bad');
          else status('Gemt som ' + sv.gemt + ' i ' + sv.mappe + '.', 'ok');
        });
      }
      return runde();
    }).catch(function (e) { status(e && e.message ? e.message : 'Ingen forbindelse til Tanktag live.', 'bad'); })
      .then(function () { knap.disabled = false; });
  });
  q('.tt-send').addEventListener('click', function () { if (!busy && !koerer) send(key()); });
  q('.tt-x').addEventListener('click', function () {
    clearInterval(timer);
    poll = null;
    box.remove(); st.remove(); window.__tanktagLive = null;
    gemTekst(URL_NOEGLE, null);   // panelet kommer ikke igen ved næste genindlæsning
  });

  getStatus().then(function (s) {
    if (s.beregning_mulig) { q('.tt-ber').hidden = false; q('.tt-var').hidden = false; visVarianter(); }
    // har FEM-Design allerede modellen fra før en genindlæsning, sendes den ikke igen
    if (s.aabnet && s.aabnet === s.modtaget) foerReload = hentTekst(SENDT_NOEGLE);
    var k0 = key(), samme = foerReload !== null && aftryk(k0) === foerReload;
    if (samme) sentKey = k0;
    status((samme ? 'Forbundet. FEM-Design har den aktuelle model.' : 'Forbundet.') + (chk.checked ? ' Sender ved ændringer.' : ' Sender kun med Send nu.'), 'ok');
    if (chk.checked) { last = k0; changedAt = 0; }   // send den aktuelle model med det samme (hvis FEM-Design ikke har den)
  }).catch(function () { status('Ingen forbindelse til Tanktag live. Kører fd_live.py?', 'bad'); });

  timer = setInterval(tick, 500);
  window.__tanktagLive = { show: function () { box.style.display = ''; } };
})();
