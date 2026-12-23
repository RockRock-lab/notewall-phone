// Opens the page at once, with or without a connection: every file of a version
// is fetched together when that version is installed, so they always match.
const VERSION = '0.9.14-980785bf'; // set by scripts/build-phone.js
const CACHE = `nw-page-${VERSION}`;
const FILES = ['./', 'styles.css', 'theme.js', 'config.js', 'version.js', 'links.js', 'rich.js', 'rich.css', 'colorpick.js', 'colorpick.css', 'merge.js', 'sync.js', 'app.js', 'actions.js', 'settings.js', 'start.js', 'manifest.webmanifest', 'icon-192.png', 'privacy.html'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('nw-page') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

/** Something shared to NoteWall from another app: kept for the page, which makes the note. */
async function keepShared(request) {
  const form = await request.formData();
  const text = (k) => String(form.get(k) || '');
  const pictures = form.getAll('pictures').filter((f) => f instanceof File && f.type.startsWith('image/'));
  const box = await caches.open('nw-share');
  await Promise.all(pictures.map((f, i) => box.put(`share/${i}`, new Response(f))));
  await box.put('share/note', new Response(JSON.stringify({ title: text('title'), text: text('text'), url: text('url'), pictures: pictures.length })));
  return Response.redirect('./', 303);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // Google Drive goes straight through
  if (e.request.method === 'POST' && url.pathname.endsWith('/share')) { e.respondWith(keepShared(e.request)); return; }
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(url.origin + url.pathname)).then((kept) => kept || fetch(e.request)));
});
