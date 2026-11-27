// Service Worker: wysyłka w tle (Background Sync). Działa tylko w przeglądarkach Chromium (Android).
// Na iPhonie zdjęcia czekają w kolejce do ponownego otwarcia linku.
importScripts('/queue.js');

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('sync', function (e) {
  if (e.tag === 'memento-upload') {
    e.waitUntil(self.MementoQueue.flush().then(function (r) {
      if (r && r.stop === 'offline') throw new Error('offline'); // przeglądarka ponowi później
    }));
  }
});
