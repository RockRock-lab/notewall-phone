// Lets the page open without a connection: the newest files when there's one,
// the last ones seen when there isn't.
const CACHE = 'nw-page';
const FILES = ['./', 'styles.css', 'config.js', 'links.js', 'merge.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'privacy.html'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google Drive goes straight through
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(url.origin + url.pathname, copy))); }
    return r;
  }).catch(async () => (await caches.match(url.origin + url.pathname)) || Response.error()));
});
