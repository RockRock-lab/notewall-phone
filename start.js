// The main screen's buttons, and starting up. Loaded last.

document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => back()));
$('#viewer').addEventListener('click', () => back());
$('#add').addEventListener('click', () => edit(null));
$('#welcome-go').addEventListener('click', () => Sync.signIn());
$('#notice-go').addEventListener('click', () => {
  if (Sync.status.storage) Sync.save().then(paintStatus);
  else if (Sync.status.needSignIn) Sync.signIn();
  else Sync.now();
});
$('#taken-go').addEventListener('click', () => location.reload());

function showWall(id) { Sync.data.wall = id; ui.subject = 'all'; ui.tag = null; ui.showDone = false; Sync.save(); render(); window.scrollTo(0, 0); }
$('#wall').addEventListener('change', (e) => showWall(e.target.value));
$('#search-open').addEventListener('click', () => {
  const box = $('#search');
  box.hidden = !box.hidden;
  if (box.hidden) { box.value = ''; ui.search = ''; render(); } else box.focus();
});
$('#search').addEventListener('input', (e) => { ui.search = e.target.value; render(); });
$('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); }); // puts the keyboard away

/* Pulling the list down syncs. */
let pullFrom = null;
const pull = $('#pull');
window.addEventListener('touchstart', (e) => {
  const can = !window.scrollY && e.touches.length === 1 && !document.querySelector('dialog[open]') && e.target.closest('#board, #pull');
  pullFrom = can ? e.touches[0].clientY : null;
}, { passive: true });
window.addEventListener('touchmove', (e) => {
  if (pullFrom == null) return;
  const by = Math.max(0, Math.min(72, (e.touches[0].clientY - pullFrom) / 2.4));
  pull.style.height = `${by}px`;
  $('i', pull).style.transform = `rotate(${by * 5}deg)`;
  pull.classList.toggle('ready', by > 50);
}, { passive: true });
for (const type of ['touchend', 'touchcancel']) {
  window.addEventListener(type, () => {
    if (pullFrom == null) return;
    if (type === 'touchend' && pull.classList.contains('ready')) { if (Sync.status.needSignIn) Sync.signIn(); else Sync.now(); }
    pullFrom = null;
    pull.style.height = '';
    pull.classList.remove('ready');
  });
}

/* Adding the app to the home screen. */
let install = null;
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e; $('#s-install').hidden = false; });
window.addEventListener('appinstalled', () => { $('#s-install').hidden = true; });
$('#s-install').addEventListener('click', () => install?.prompt());
$('#s-install-ios').hidden = installed || !/iPhone|iPad/.test(navigator.userAgent);

/* What NoteWall was opened for: a new note, or something shared from another app. */
async function takeShared() {
  const box = await caches.open('nw-share');
  const kept = await box.match('share/note');
  if (!kept) return null;
  const note = await kept.json();
  note.files = [];
  for (let i = 0; i < note.pictures; i++) { const r = await box.match(`share/${i}`); if (r) note.files.push(await r.blob()); }
  return note;
}

async function openedFor(shared) {
  if (!Sync.data.account || !wallId()) return; // what was shared waits until there's a wall for it
  if (shared) {
    const body = shared.url && !shared.text.includes(shared.url) ? [shared.text, shared.url].filter(Boolean).join('\n') : shared.text;
    const last = Sync.data.lastSubject[wallId()];
    const uid = addNote(shared.title === body ? '' : shared.title, body, Prefs.get('start') === 'last' && snap().subjects[last] ? last : null);
    await caches.delete('nw-share');
    await attach(uid, shared.files);
    render();
    edit(uid);
  } else if (new URLSearchParams(location.search).has('new')) {
    history.replaceState(null, '', location.pathname);
    edit(null);
  }
}

// Renewing the sign-in leaves the page for a moment: come back to the same place.
window.addEventListener('pagehide', () => sessionStorage.setItem('nw-at', JSON.stringify({ subject: ui.subject, tag: ui.tag, y: window.scrollY })));
function whereWeWere() {
  try {
    const was = JSON.parse(sessionStorage.getItem('nw-at') || 'null');
    sessionStorage.removeItem('nw-at');
    if (was) { ui.subject = was.subject; ui.tag = was.tag; requestAnimationFrame(() => window.scrollTo(0, was.y)); }
  } catch { /* start at the top */ }
}

(async () => {
  const shared = await takeShared().catch(() => null);
  let first = true;
  await Sync.start((changed) => {
    if (first) {
      first = false;
      whereWeWere();
      render();
      openedFor(shared);
      return;
    }
    if (!ui.editing) { if (changed || !Sync.data.account) render(); else paintStatus(); return; }
    paintStatus();
    if (!changed || !ui.editing.uid) return;
    // The note being edited was changed on another device.
    const n = snap().notes[ui.editing.uid];
    if (n && !n.meta.deleted) { fill(n); paintPictures(); return; }
    history.go(-document.querySelectorAll('dialog[open]').length); // the editor, and what's open over it
    window.addEventListener('popstate', () => toast('This note was deleted on another device'), { once: true });
  });
})();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    // An app left open for days still hears of new versions.
    let looked = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - looked > 3600e3) { looked = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had) toast('NoteWall was updated', 'Reload', () => Sync.save().then(() => location.reload()));
  });
}
