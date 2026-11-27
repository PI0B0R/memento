// Kolejka zdjęć offline w IndexedDB. Działa w stronie i w Service Workerze (importScripts).
// Zdjęcia zostają w telefonie po zamknięciu karty. Wysyłka jest idempotentna (id zdjęcia = klucz).
(function (g) {
  'use strict';
  var DB = 'memento-queue', STORE = 'photos';

  function open() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function run(mode, op) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), result;
        var req = op(t.objectStore(STORE));
        if (req) req.onsuccess = function () { result = req.result; };
        t.oncomplete = function () { db.close(); res(result); };
        t.onerror = t.onabort = function () { db.close(); rej(t.error); };
      });
    });
  }

  var Q = {
    add: function (item) { return run('readwrite', function (s) { return s.put(item); }); },
    remove: function (id) { return run('readwrite', function (s) { return s.delete(id); }); },
    list: function () {
      return run('readonly', function (s) { return s.getAll(); }).then(function (a) {
        return (a || []).sort(function (x, y) { return x.createdAt - y.createdAt; });
      });
    },
    count: function () { return run('readonly', function (s) { return s.count(); }); },
    flushing: false,

    /** Wysyła po kolei. Przy błędzie sieci przerywa (spróbujemy później). */
    flush: function (onEvent) {
      if (Q.flushing) return Promise.resolve({ skipped: true });
      Q.flushing = true;
      var sent = 0, stop = null;
      function emit(type, data) { try { onEvent && onEvent(type, data); } catch (e) { /* ignoruj */ } }
      return Q.list().then(function loop(items) {
        if (!items.length || stop) return;
        var item = items[0];
        var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = setTimeout(function () { ctrl && ctrl.abort(); }, 45000);
        return fetch('/api/guest/photos/' + item.id, {
          method: 'PUT', body: item.data, credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined,
          headers: { 'Content-Type': item.type || 'image/jpeg', 'X-Captured-At': item.capturedAt }
        }).then(function (r) {
          clearTimeout(timer);
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (r.ok) { sent++; emit('sent', j); return Q.remove(item.id); }
            if (r.status === 409 && j.error === 'limit') { emit('limit', j); return Q.remove(item.id); }
            if (r.status === 413 || r.status === 415 || r.status === 400) { emit('rejected', j); return Q.remove(item.id); }
            if (r.status === 401) { stop = 'session'; return; }
            if (r.status === 423) { stop = 'church'; return; }
            stop = 'server'; // 429 / 5xx: spróbujemy później
          });
        }, function () { clearTimeout(timer); stop = 'offline'; })
          .then(function () { return stop ? null : Q.list().then(loop); });
      }).then(function () { Q.flushing = false; return { sent: sent, stop: stop }; },
        function (e) { Q.flushing = false; return { sent: sent, stop: 'error', error: String(e) }; });
    }
  };
  g.MementoQueue = Q;
})(typeof self !== 'undefined' ? self : this);
