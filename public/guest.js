// Aplikacja gościa: osobisty link → sesja → natywny aparat → kolejka offline → wysyłka.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var Q = window.MementoQueue;
  var slug = location.pathname.split('/')[2] || '';
  var me = null;
  var LS = { me: 'memento.me.' + slug, token: 'memento.token.' + slug, started: 'memento.started.' + slug, device: 'memento.device' };

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }

  function uuid() {
    if (window.isSecureContext && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  var deviceId = ls(LS.device) || uuid();
  ls(LS.device, deviceId);

  function api(path, body) {
    return fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }

  function show(id) {
    ['s-loading', 's-error', 's-welcome', 's-camera'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
  }
  function fail(text) { $('err-text').textContent = text; show('s-error'); }
  function monogram(names) {
    var parts = (names || '').split(/\s+i\s+|\s*&\s*/i).filter(Boolean);
    return parts.length >= 2 ? parts[0][0] + '&' + parts[1][0] : (names || 'M')[0];
  }

  // ---------- start ----------
  function init() {
    var m = location.hash.match(/t=([A-Za-z0-9_-]+)/);
    if (m) {
      ls(LS.token, m[1]); // na wypadek braku sieci przy pierwszym otwarciu
      history.replaceState(null, '', location.pathname); // token znika z paska adresu
    }
    var token = ls(LS.token);
    var p = token ? api('/api/guest/session', { token: token, deviceId: deviceId }).then(function (r) {
      if (r.ok) { ls(LS.token, null); return; }
      if (r._status === 401 || r._status === 403) { ls(LS.token, null); throw new Error(r.error); }
    }, function () { /* offline: spróbujemy później */ }) : Promise.resolve();

    p.then(loadMe).then(function () {
      if (!me) return fail('Otwórz swój osobisty link z SMS-a od Pary Młodej.');
      render();
    }, function (e) {
      if (me) render(); else fail(e.message);
    });
  }

  function loadMe() {
    return api('/api/guest/me').then(function (r) {
      if (r._status === 200) { me = r; ls(LS.me, JSON.stringify(r)); }
      else if (r._status === 401) { me = null; ls(LS.me, null); }
    }, function () {
      try { me = JSON.parse(ls(LS.me) || 'null'); } catch (e) { me = null; } // offline: ostatni znany stan
    });
  }

  function render() {
    $('w-couple').textContent = me.coupleNames;
    $('c-couple').textContent = me.coupleNames;
    $('w-name').textContent = me.firstName;
    $('w-limit').textContent = me.limit;
    $('w-mono').textContent = $('t-mono').textContent = monogram(me.coupleNames);
    try { $('w-date').textContent = new Date(me.date + 'T12:00:00').toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { /* */ }
    if (me.consent || ls(LS.started)) showCamera(); else show('s-welcome');
  }

  $('btn-start').addEventListener('click', function () {
    ls(LS.started, '1');
    api('/api/guest/consent', {}).catch(function () { /* wyślemy przy kolejnej okazji */ });
    showCamera();
  });

  function showCamera() {
    show('s-camera');
    updateUi();
    flush();
    registerSw();
  }

  // ---------- licznik i stan kolejki ----------
  var queued = 0;
  function updateUi() {
    return Q.count().then(function (n) {
      queued = n;
      var left = Math.max(0, (me ? me.remaining : 0) - n);
      $('c-left').textContent = left;
      var church = me && me.church;
      $('church').classList.toggle('hidden', !church);
      $('btn-shot').disabled = church || left <= 0;
      $('btn-gallery').disabled = church || left <= 0;
      $('btn-shot').innerHTML = left <= 0 ? 'Klatki<br>wykorzystane' : 'Zrób<br>zdjęcie';
      $('btn-invite').classList.toggle('hidden', !me || me.invitesLeft <= 0);
      var box = $('pending');
      if (n > 0) {
        box.className = 'pending';
        box.textContent = (n === 1 ? '1 zdjęcie czeka' : n + (n < 5 ? ' zdjęcia czekają' : ' zdjęć czeka')) + ' na wysłanie. Wyślemy je, gdy złapiesz zasięg. Możesz zamknąć stronę, zdjęcia zostaną w telefonie.';
      } else box.className = 'pending hidden';
    });
  }

  // ---------- robienie zdjęcia (natywny aparat) ----------
  var input = $('file');
  $('btn-shot').addEventListener('click', function () { input.setAttribute('capture', 'environment'); input.click(); });
  $('btn-gallery').addEventListener('click', function () { input.removeAttribute('capture'); input.click(); });

  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    var capturedAt = new Date(file.lastModified && Math.abs(Date.now() - file.lastModified) < 864e5 ? file.lastModified : Date.now()).toISOString();
    celebrate(); // animacja od razu, kompresja i zapis w tle
    compress(file).then(function (blob) { return blob.arrayBuffer().then(function (buf) { return { buf: buf, type: blob.type || 'image/jpeg' }; }); })
      .then(function (d) { return Q.add({ id: uuid(), slug: slug, data: d.buf, type: d.type, capturedAt: capturedAt, createdAt: Date.now() }); })
      .then(updateUi).then(flush)
      .catch(function (e) { toast('Nie udało się zapisać zdjęcia: ' + e.message); });
  });

  /** Zmniejsza do maks. 3200 px (ok. 1,5–3 MB). Przy błędzie zostawia oryginał. */
  function compress(file) {
    if (!window.createImageBitmap) return Promise.resolve(file);
    return createImageBitmap(file).then(function (bmp) {
      var max = 3200, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (sc === 1 && file.type === 'image/jpeg' && file.size < 4e6) { bmp.close && bmp.close(); return file; }
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close && bmp.close();
      return new Promise(function (res) { c.toBlob(function (b) { c.width = c.height = 0; res(b && b.size > 0 ? b : file); }, 'image/jpeg', 0.85); });
    }).catch(function () { return file; });
  }

  // ---------- wysyłka ----------
  function flush() {
    if (!me) return Promise.resolve();
    return Q.flush(function (type, j) {
      if (j && typeof j.remaining === 'number') me.remaining = j.remaining;
      if (type === 'limit') toast('Wykorzystano wszystkie klatki. Świadek może dodać więcej.');
      if (type === 'rejected') toast(j.error || 'Zdjęcie odrzucone.');
      updateUi();
    }).then(function (r) {
      if (r && r.stop === 'session') {
        var t = ls(LS.token);
        if (t) return api('/api/guest/session', { token: t, deviceId: deviceId }).then(function () { ls(LS.token, null); });
      }
      if (r && r.stop === 'church') return loadMe();
    }).then(function () { return Q.count(); }).then(function (n) {
      api('/api/guest/pending', { pending: n }).catch(function () { /* */ });
      if (n > 0) syncLater();
      return loadMe();
    }).then(updateUi).catch(function () { /* */ });
  }

  function registerSw() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js').catch(function () { /* */ });
  }
  function syncLater() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.ready.then(function (reg) { if (reg.sync) return reg.sync.register('memento-upload'); }).catch(function () { /* */ });
  }

  // Wyzwalacze wznowienia (kluczowe na iPhonie, gdzie nie ma wysyłki w tle)
  window.addEventListener('online', flush);
  window.addEventListener('pageshow', flush);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') flush(); });
  setInterval(function () { if (document.visibilityState === 'visible') flush(); }, 15000);

  // ---------- kokardka, konfetti, podziękowanie ----------
  var thanksTimer = null;
  function celebrate() {
    var bow = $('bow');
    bow.classList.remove('hidden', 'drop'); void bow.getBoundingClientRect(); bow.classList.add('drop');
    var colors = ['#f3d3dc', '#c9a86a', '#ffffff', '#e8b4c3'];
    for (var i = 0; i < 26; i++) {
      var d = document.createElement('div');
      d.className = 'confetti';
      d.style.left = Math.random() * 100 + 'vw';
      d.style.background = colors[i % colors.length];
      d.style.animationDuration = 1.6 + Math.random() * 1.4 + 's';
      d.style.animationDelay = Math.random() * 0.3 + 's';
      d.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px');
      d.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
      document.body.appendChild(d);
      setTimeout(function (el) { el.remove(); }, 3500, d);
    }
    $('t-text').textContent = me ? me.thankYou : 'Dziękujemy!';
    $('thanks').classList.add('show');
    clearTimeout(thanksTimer);
    thanksTimer = setTimeout(function () { $('thanks').classList.remove('show'); }, 3200);
    if (navigator.vibrate) navigator.vibrate(30);
  }
  function toast(text) {
    $('t-text').textContent = text;
    $('thanks').classList.add('show');
    clearTimeout(thanksTimer);
    thanksTimer = setTimeout(function () { $('thanks').classList.remove('show'); }, 4000);
  }

  // ---------- zaproś osobę obok ----------
  var dlg = $('dlg-invite');
  $('btn-invite').addEventListener('click', function () {
    $('inv-name').value = ''; $('inv-err').textContent = ''; $('inv-result').classList.add('hidden'); $('inv-go').classList.remove('hidden');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  });
  $('inv-close').addEventListener('click', function () { dlg.close ? dlg.close() : dlg.removeAttribute('open'); });
  $('invite-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('inv-name').value.trim();
    if (!name) { $('inv-err').textContent = 'Wpisz imię.'; return; }
    api('/api/guest/invite', { firstName: name }).then(function (r) {
      if (!r.link) { $('inv-err').textContent = r.error || 'Nie udało się. Sprawdź zasięg.'; return; }
      $('inv-link').textContent = r.link;
      $('inv-result').classList.remove('hidden');
      $('inv-go').classList.add('hidden');
      $('inv-share').onclick = function () {
        if (navigator.share) navigator.share({ title: 'Aparat weselny', text: r.firstName + ', to Twój aparat na wesele ' + me.coupleNames + ':', url: r.link }).catch(function () { /* */ });
        else copy(r.link);
      };
      $('inv-copy').onclick = function () { copy(r.link); };
      if (me) me.invitesLeft--;
      updateUi();
    }, function () { $('inv-err').textContent = 'Brak połączenia. Spróbuj za chwilę.'; });
  });
  function copy(text) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { $('inv-err').textContent = 'Skopiowano.'; },
      function () { $('inv-err').textContent = 'Zaznacz i skopiuj link powyżej.'; });
  }

  init();
})();
