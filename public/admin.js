// Panel Pary Młodej / świadka.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  var eventId = null, state = null, filter = '';

  function api(method, path, body) {
    return fetch('/api/admin/' + eventId + path, { method: method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }
  function view(id) { ['v-create', 'v-created', 'v-panel'].forEach(function (v) { $(v).classList.toggle('hidden', v !== id); }); }

  // ---------- start: link z maila (#e=…&k=…) albo zapamiętane wesele ----------
  function init() {
    var m = location.hash.match(/e=([0-9a-f-]+)&k=([A-Za-z0-9_-]+)/);
    if (m) {
      history.replaceState(null, '', location.pathname);
      return login(m[1], m[2]);
    }
    eventId = ls('memento.admin.event');
    if (!eventId) return view('v-create');
    refresh(true);
  }
  function login(id, key) {
    return fetch('/api/admin/' + id + '/login', { method: 'POST', headers: { 'x-admin-key': key }, credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) { alertBox('Ten link do panelu jest nieprawidłowy.'); return view('v-create'); }
        eventId = id; ls('memento.admin.event', id); refresh(true);
      });
  }
  function alertBox(t) { $('c-err').textContent = t; }

  $('f-create').addEventListener('submit', function (e) {
    e.preventDefault();
    $('c-err').textContent = '';
    fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      coupleNames: $('c-names').value, date: $('c-date').value, ceremonyTime: $('c-time').value,
      photoLimit: Number($('c-limit').value), thankYou: $('c-thanks').value, createKey: $('c-key').value }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.adminLink) { $('c-err').textContent = j.error || 'Nie udało się.'; return; }
        $('admin-link').textContent = j.adminLink;
        view('v-created');
        $('btn-copy-admin').onclick = function () { navigator.clipboard && navigator.clipboard.writeText(j.adminLink); this.textContent = 'Skopiowano'; };
        $('btn-go').onclick = function () { login(j.eventId, j.adminKey); };
      });
  });

  // ---------- odświeżanie ----------
  function refresh(first) {
    if (!eventId) return;
    Promise.all([api('GET', ''), api('GET', '/photos')]).then(function (res) {
      var s = res[0], p = res[1];
      if (s._status === 401) { ls('memento.admin.event', ''); return view('v-create'); }
      state = s; state.photos = p.photos || [];
      view('v-panel');
      render(first);
    });
  }
  setInterval(function () { if (state && document.visibilityState === 'visible') refresh(false); }, 5000);

  function render(first) {
    var ev = state.event, st = state.stats;
    $('h-title').textContent = ev.coupleNames;
    $('h-sub').textContent = new Date(ev.date + 'T12:00:00').toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) + ', ceremonia ' + ev.ceremonyTime;
    $('h-actions').innerHTML = state.church ? '<span class="pill warn">Trwa ceremonia: aparaty wyłączone</span>' : '';
    $('stats').innerHTML = [
      [st.guests, 'gości na liście'], [st.opened, 'otworzyło link'], [st.active, 'zrobiło zdjęcia'], [st.photos, 'zdjęć w albumie'], [st.pending, 'czeka w telefonach']
    ].map(function (x) { return '<div class="stat"><b>' + esc(x[0]) + '</b><span>' + esc(x[1]) + '</span></div>'; }).join('');
    if (first || document.activeElement !== $('church')) $('church').value = ev.churchOverride;
    $('btn-pause').textContent = ev.smsPaused ? 'Wznów wysyłkę SMS' : 'Wstrzymaj wysyłkę SMS';
    $('sms-provider').textContent = 'Bramka: ' + (state.smsProvider === 'smsapi' ? 'SMSAPI.pl (prawdziwe SMS-y)' : 'symulacja') + (state.quietHours ? '. Teraz cisza nocna: bez trybu demo SMS-y wyjdą po 8:00.' : '.');

    // goście
    $('t-guests').querySelector('tbody').innerHTML = state.guests.length ? state.guests.map(function (g) {
      var status = g.used > 0 ? '<span class="pill ok">robi zdjęcia</span>' : g.opened ? '<span class="pill">otworzył link</span>' : '<span class="pill warn">nie otworzył</span>';
      if (g.pending > 0) status += '<span class="pill warn">' + g.pending + ' czeka</span>';
      if (g.devices > 1) status += '<span class="pill bad">' + g.devices + ' urządzenia</span>';
      if (g.source === 'invited') status += '<span class="pill">zaprosił(a): ' + esc(g.invitedBy) + '</span>';
      var sms = g.smsCycles.map(function (c) { return '<span class="pill ' + (c.status === 'sent' ? 'ok' : c.status === 'failed' ? 'bad' : '') + '">' + c.cycle + ': ' + (c.status === 'sent' ? 'wysłany' : c.status === 'failed' ? 'błąd' : 'w kolejce') + '</span>'; }).join('') || '<span class="note">brak</span>';
      return '<tr><td><b>' + esc(g.firstName) + '</b> ' + esc(g.lastName) + '</td><td class="hide-sm">' + esc(g.phone || '–') + '</td><td>' + status + '</td>' +
        '<td class="num">' + g.used + ' / ' + g.limit + '</td><td>' + sms + '</td>' +
        '<td><div class="row" style="gap:4px"><button class="ghost" data-act="copy" data-link="' + esc(g.link) + '">Kopiuj link</button>' +
        '<button class="ghost" data-act="limit" data-id="' + g.id + '">+10 klatek</button>' +
        '<button class="ghost" data-act="revoke" data-id="' + g.id + '">Unieważnij link</button></div></td></tr>';
    }).join('') : '<tr><td colspan="6" class="note">Brak gości. Wklej listę powyżej.</td></tr>';

    // filtr i zdjęcia
    var opts = '<option value="">Wszyscy goście</option>' + state.guests.filter(function (g) { return g.used > 0; })
      .map(function (g) { return '<option value="' + g.id + '"' + (filter === g.id ? ' selected' : '') + '>' + esc(g.firstName + ' ' + g.lastName) + ' (' + g.used + ')</option>'; }).join('');
    if (document.activeElement !== $('ph-filter')) $('ph-filter').innerHTML = opts;
    $('btn-zip').href = '/api/admin/' + eventId + '/export.zip' + (filter ? '?guest=' + encodeURIComponent(filter) : '');
    var photos = state.photos.filter(function (p) { return !filter || p.guestId === filter; });
    var html = photos.length ? photos.map(function (p) {
      var t = new Date(p.capturedAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
      return '<div class="ph' + (p.hidden ? ' hid' : '') + '"><img loading="lazy" alt="Zdjęcie od ' + esc(p.guestName) + '" src="/api/admin/' + eventId + '/photos/' + p.id + '/file">' +
        '<button data-act="hide" data-id="' + p.id + '">' + (p.hidden ? 'Pokaż' : 'Ukryj') + '</button>' +
        '<div class="cap">' + esc(p.guestName) + ' · ' + t + '</div></div>';
    }).join('') : '<p class="note">Jeszcze nie ma zdjęć.</p>';
    if ($('photos').dataset.sig !== html.length + ':' + photos.length + ':' + filter) { $('photos').innerHTML = html; $('photos').dataset.sig = html.length + ':' + photos.length + ':' + filter; }

    // SMS log
    var names = {}; state.guests.forEach(function (g) { names[g.id] = g.firstName + ' ' + g.lastName; });
    $('smslog').innerHTML = state.sms.length ? state.sms.map(function (m) {
      var when = new Date(m.sentAt || m.scheduledAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      var st = m.status === 'sent' ? '<span class="pill ok">wysłany</span>' : m.status === 'failed' ? '<span class="pill bad">błąd</span>' : '<span class="pill">w kolejce na ' + when + '</span>';
      return '<div>' + st + ' <b>' + (m.cycle ? 'Cykl ' + m.cycle : 'Test') + '</b> → ' + esc(names[m.guestId] || m.to) + (m.status === 'sent' ? ' · ' + when : '') +
        '<br><span class="muted">' + esc(m.message.replace(m.link, '')) + '</span><a href="' + esc(m.link) + '" target="_blank" rel="noopener">' + esc(m.link) + '</a></div>';
    }).join('') : '<p class="note">Jeszcze nic nie wysłano.</p>';
  }

  // ---------- akcje ----------
  $('btn-import').addEventListener('click', function () {
    var text = $('g-text').value;
    if (!text.trim()) return;
    api('POST', '/guests/import', { text: text }).then(function (r) {
      $('g-msg').textContent = 'Dodano: ' + (r.added || 0) + (r.skipped && r.skipped.length ? '. Pominięto: ' + r.skipped.map(function (s) { return s.line + ' (' + s.reason + ')'; }).join('; ') : '');
      $('g-text').value = '';
      refresh();
    });
  });

  document.querySelectorAll('[data-cycle]').forEach(function (b) {
    b.addEventListener('click', function () {
      api('POST', '/sms', { cycle: Number(b.dataset.cycle), demo: $('sms-demo').checked, spreadMinutes: Number($('sms-spread').value) }).then(function (r) {
        if (r.error) { $('sms-msg').textContent = r.error; return; }
        var sk = Object.keys(r.skipped || {}).map(function (k) { return k + ': ' + r.skipped[k]; }).join(', ');
        var span = r.firstAt ? ', od ' + new Date(r.firstAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) + ' do ' + new Date(r.lastAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : '';
        $('sms-msg').textContent = 'Zaplanowano ' + r.queued + ' SMS' + span + (sk ? '. Pominięto (' + sk + ')' : '');
        refresh();
      });
    });
  });

  $('btn-pause').addEventListener('click', function () { api('PATCH', '/settings', { smsPaused: !state.event.smsPaused }).then(function () { refresh(); }); });
  $('church').addEventListener('change', function () { api('PATCH', '/settings', { churchOverride: $('church').value }).then(function () { refresh(); }); });
  $('ph-filter').addEventListener('change', function () { filter = $('ph-filter').value; render(); });

  document.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var act = b.dataset.act;
    if (act === 'copy') { navigator.clipboard && navigator.clipboard.writeText(b.dataset.link); b.textContent = 'Skopiowano'; return; }
    if (act === 'limit') api('POST', '/guests/' + b.dataset.id + '/limit', { add: 10 }).then(function () { refresh(); });
    if (act === 'revoke') {
      if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Na pewno?'; return; }
      api('POST', '/guests/' + b.dataset.id + '/revoke').then(function () { refresh(); });
    }
    if (act === 'hide') api('POST', '/photos/' + b.dataset.id + '/hide').then(function () { $('photos').dataset.sig = ''; refresh(); });
  });

  init();
})();
