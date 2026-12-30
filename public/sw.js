// Minimal service worker: makes the landing pages installable and keeps opened
// vehicle pages usable with a flaky connection (network first, cache as backup).
// Only public pages and assets are cached. The backoffice must never end up in
// the browser cache, where it would stay readable after signing out.
const CACHE = 'qrfm-v2';
const PUBLIC = /^\/(v\/|app$|_next\/static\/|api\/content\/|api\/files\/|api\/icon$|manifest\.webmanifest$)/;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !PUBLIC.test(url.pathname)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 200) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {}));
        }
        return res;
      })
      .catch(() => caches.match(req).then((c) => c || Response.error())),
  );
});
