// NoteWall on the phone: the walls' notes as a list, to read, add and edit.
const $ = (s, el = document) => el.querySelector(s);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // our own icons only
    else if (k === 'color') el.style.setProperty('--c', v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

const ICON = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
  done: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
};

const ui = { subject: 'all', search: '', editing: null }; // subject: 'all' | 'none' | uid

/* ---------------------------- The notes --------------------------------- */

const snap = () => Sync.data.snap;
const bySort = ([a, x], [b, y]) => x.sort - y.sort || (a < b ? -1 : 1);

const walls = () => Object.entries(snap().walls).filter(([, w]) => !w.deleted).sort(bySort);

function wallId() {
  const all = walls();
  if (!all.some(([id]) => id === Sync.data.wall)) Sync.data.wall = all[0]?.[0] ?? null;
  return Sync.data.wall;
}

/** The wall's subjects in their order, "No subject" (uid 'none') in its place. */
function subjects() {
  const wall = wallId();
  const all = Object.entries(snap().subjects).filter(([, s]) => s.wall === wall).sort(bySort).map(([uid, s]) => ({ uid, ...s }));
  const noneAt = snap().walls[wall]?.none_at;
  const at = noneAt == null ? -1 : all.findIndex((s) => s.sort > noneAt);
  all.splice(at < 0 ? all.length : at, 0, { uid: 'none', name: 'No subject', color: null });
  return all;
}

const subjectOf = (n) => (n.meta.subject && snap().subjects[n.meta.subject] ? n.meta.subject : 'none');

function notes() {
  const wall = wallId();
  return Object.entries(snap().notes)
    .filter(([, n]) => n.meta.wall === wall && !n.meta.deleted)
    .map(([uid, n]) => ({ uid, ...n }))
    .sort((a, b) => (b.meta.pinned - a.meta.pinned) || (b.place.position - a.place.position) || (b.created - a.created));
}

const stamp = (was) => Math.max(Date.now(), (was || 0) + 1);

function setText(uid, title, body) {
  const n = snap().notes[uid];
  if (n.text.title === title && n.text.body === body) return;
  n.text = { ...n.text, title, body, at: stamp(n.text.at) };
  wrote(n);
}

function setMeta(uid, change) {
  const n = snap().notes[uid];
  n.meta = { ...n.meta, ...change, at: stamp(n.meta.at) };
  if ('subject' in change) {
    n.place = { ...n.place, lane: null, at: stamp(n.place.at) }; // its column was in the other subject
    wrote(n);
  } else { n.updated = Date.now(); Sync.changed(); }
}

function wrote(n) {
  n.updated = Date.now();
  // Calendar is never carried over to the next note.
  if (snap().subjects[n.meta.subject]?.kind !== 'calendar') Sync.data.lastSubject[n.meta.wall] = n.meta.subject;
  Sync.changed();
}

function addNote(title, body, subject) {
  const t = Date.now();
  const wall = wallId();
  const lowest = Math.min(1, ...Object.values(snap().notes).filter((n) => n.meta.wall === wall).map((n) => n.place.position));
  const uid = Sync.randomId();
  snap().notes[uid] = {
    created: t, updated: t,
    text: { title, body, at: t, seen: [] },
    meta: { wall, subject, tags: [], pinned: false, done: false, deleted: null, event: null, at: t },
    place: { position: lowest - 1, lane: null, span: null, height: null, zoom: null, at: t },
  };
  wrote(snap().notes[uid]);
  return uid;
}

/* ---------------------------- The screen -------------------------------- */

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  if (m < 60 * 24 * 7) return `${Math.round(m / 1440)} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

let toastTimer;
function toast(text, action, run) {
  clearTimeout(toastTimer);
  const el = $('#toast');
  el.replaceChildren(h('span', {}, text), ...(action ? [h('button', { type: 'button', onclick: () => { el.hidden = true; run(); } }, action)] : []));
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 7000 : 3500);
}

function linked(text) {
  return Links.parts(text).map((p) => (p.url
    ? h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, p.text)
    : p.text));
}

function pictures(uid) {
  const all = Object.entries(snap().images).filter(([, i]) => i.note === uid).sort(([, a], [, b]) => a.created - b.created);
  if (!all.length) return null;
  return h('div', { class: 'pictures' }, all.map(([id, i]) => {
    const img = h('img', { alt: 'Picture', loading: 'lazy', width: i.width || null, height: i.height || null });
    Sync.picture(id).then((url) => { if (url) img.src = url; }).catch(() => {});
    return h('button', { type: 'button', class: 'picture', 'aria-label': 'See the picture', onclick: (e) => {
      e.stopPropagation();
      if (!img.src) return;
      $('#viewer img').src = img.src;
      openDialog($('#viewer'));
    } }, img);
  }));
}

function card(n) {
  const s = snap().subjects[n.meta.subject];
  return h('article', { class: `card${n.meta.done ? ' done' : ''}${s ? ' colored' : ''}`, color: s?.color, tabindex: 0,
    onclick: () => edit(n.uid), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) edit(n.uid); } },
  n.text.title.trim() ? h('h3', {}, n.text.title) : null,
  n.text.body.trim() ? h('div', { class: 'body' }, linked(n.text.body)) : null,
  !n.text.title.trim() && !n.text.body.trim() ? h('div', { class: 'body muted' }, 'Empty note') : null,
  pictures(n.uid),
  h('footer', {},
    n.meta.pinned ? h('span', { class: 'mark', title: 'Pinned', html: ICON.pin }) : null,
    n.meta.done ? h('span', { class: 'mark ok', title: 'Done', html: ICON.done }) : null,
    n.meta.tags.map((t) => h('span', { class: 'tag' }, '#' + t)),
    h('span', { class: 'time' }, ago(n.updated))));
}

function render() {
  const signedIn = !!Sync.data.account;
  $('#welcome').hidden = signedIn;
  $('#main').hidden = !signedIn;
  $('#welcome-go').hidden = !Sync.ready;
  $('#welcome-off').hidden = Sync.ready;
  $('#welcome-error').textContent = signedIn ? '' : Sync.status.error;
  if (!signedIn) return;

  paintStatus();
  const wall = wallId();
  $('#wall').replaceChildren(...walls().map(([id, w]) => new Option(w.name, id, false, id === wall)));
  $('#wall').disabled = walls().length < 2;

  const all = notes();
  const list = subjects();
  const count = (id) => all.filter((n) => subjectOf(n) === id).length;
  if (ui.subject !== 'all' && !list.some((s) => s.uid === ui.subject)) ui.subject = 'all';
  const chip = (id, name, color, n) => h('button', {
    type: 'button', class: 'chip', color, 'aria-pressed': String(ui.subject === id), onclick: () => { ui.subject = id; render(); window.scrollTo(0, 0); },
  }, id === 'all' ? null : h('i', { class: color ? 'dot' : 'dot none' }), name, h('span', { class: 'n' }, n || ''));
  const row = $('#subjects');
  const at = row.scrollLeft;
  row.replaceChildren(chip('all', 'All', null, all.length), ...list.map((s) => chip(s.uid, s.name, s.color, count(s.uid))));
  row.scrollLeft = at;

  const terms = ui.search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((n) => {
    if (ui.subject !== 'all' && subjectOf(n) !== ui.subject) return false;
    const hay = `${n.text.title}\n${n.text.body}\n${n.meta.tags.join(' ')}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  const board = $('#board');
  const none = wall == null
    ? 'No notes here yet. Connect NoteWall on your PC with the same Google account (Settings → Phone), and they appear here.'
    : terms.length ? 'No matching notes.' : 'Nothing here yet. Tap + to write a note.';
  board.replaceChildren(...(found.length
    ? list.map((s) => [s, found.filter((n) => subjectOf(n) === s.uid)]).filter(([, items]) => items.length).map(([s, items]) =>
      h('section', { color: s.color || 'var(--muted)' },
        ui.subject === 'all' ? h('h2', {}, h('i', { class: s.color ? 'dot' : 'dot none' }), s.name, h('span', { class: 'n' }, items.length)) : null,
        items.map(card)))
    : [h('p', { class: 'nothing' }, none)]));
  $('#add').hidden = wall == null;
}

function paintStatus() {
  const s = Sync.status;
  const el = $('#sync');
  el.className = s.needSignIn || s.error ? 'bad' : s.busy ? 'busy' : Sync.data.dirty ? 'wait' : 'ok';
  el.setAttribute('aria-label', s.needSignIn ? 'Sign in again to sync' : s.error ? 'Sync problem' : s.busy ? 'Syncing' : Sync.data.dirty ? 'Changes not sent yet' : 'Up to date');
  $('#notice').hidden = !s.needSignIn && !s.error;
  $('#notice-text').textContent = s.needSignIn ? 'Sign in again to sync. Your changes are kept on this phone until then.' : s.error;
  $('#notice-go').textContent = s.needSignIn ? 'Sign in' : 'Try again';
}

/* ---------------------------- One note ---------------------------------- */

// The phone's Back button closes what's open instead of leaving.
function openDialog(d) {
  d.showModal();
  history.pushState({ open: d.id }, '');
}
if (history.state?.open) history.replaceState(null, ''); // left over from before a reload
window.addEventListener('popstate', () => {
  document.querySelectorAll('dialog[open]').forEach((d) => { if (d.id !== history.state?.open) d.close(); });
});
// Closed some other way (Esc, or Back on Android): drop its step too.
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', () => { if (!d.open && history.state?.open === d.id) history.back(); }));
const back = () => history.back();

const E = { title: $('#e-title'), body: $('#e-body'), subject: $('#e-subject'), tags: $('#e-tags') };

/** The subject of the note being edited, or picked for a new one; null = none. */
function chosen() {
  const n = snap().notes[ui.editing.uid];
  const uid = n ? subjectOf(n) : ui.editing.subject;
  return uid === 'none' ? null : uid;
}

function choose(subject) {
  if (ui.editing.uid) setMeta(ui.editing.uid, { subject }); else ui.editing.subject = subject ?? 'none';
  paintEditor();
}

/** Opens a note, or a new one (uid null), which is only made once something is written. */
function edit(uid) {
  const n = uid && snap().notes[uid];
  const list = subjects();
  const last = Sync.data.lastSubject[wallId()];
  ui.editing = { uid, subject: n ? subjectOf(n) : ui.subject !== 'all' ? ui.subject : list.some((s) => s.uid === last) ? last : 'none' };
  $('#e-pictures').replaceChildren(...[uid && pictures(uid)].filter(Boolean));
  fill(n);
  openDialog($('#editor'));
  if (!uid) E.body.focus();
}

function fill(n) {
  const set = (el, v) => { if (el.value !== v) el.value = v; };
  set(E.title, n ? n.text.title : '');
  set(E.body, n ? n.text.body : '');
  if (document.activeElement !== E.tags) set(E.tags, n ? n.meta.tags.join(', ') : '');
  paintEditor();
}

function paintEditor() {
  const n = snap().notes[ui.editing.uid];
  $('#e-pin').setAttribute('aria-pressed', String(!!n?.meta.pinned));
  $('#e-done').setAttribute('aria-pressed', String(!!n?.meta.done));
  for (const id of ['#e-pin', '#e-done', '#e-delete']) $(id).disabled = !n;
  const s = snap().subjects[chosen()];
  $('#editor').style.setProperty('--c', s?.color || 'var(--line)');
  $('span', E.subject).textContent = s?.name || 'No subject';
  $('i', E.subject).className = s ? 'dot' : 'dot none';
  E.subject.classList.toggle('colored', !!s);
  E.subject.setAttribute('aria-label', `Subject: ${s?.name || 'No subject'}`);
  E.body.style.height = 'auto';
  E.body.style.height = `${E.body.scrollHeight}px`;
  const links = Links.parts(E.body.value).filter((p) => p.url);
  $('#e-links').replaceChildren(...links.map((p) => h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, p.text)));
}

function typed() {
  const { uid } = ui.editing;
  if (uid) setText(uid, E.title.value, E.body.value);
  else if (E.title.value.trim() || E.body.value.trim()) ui.editing.uid = addNote(E.title.value, E.body.value, chosen());
  paintEditor();
}
E.title.addEventListener('input', typed);
E.body.addEventListener('input', typed);
E.body.addEventListener('paste', Links.pasteInto);

/* The list of subjects, in their colours, with "New subject" at the end. */
const COLORS = ['#e5484d', '#f76b15', '#ffb224', '#30a46c', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#ad7f58', '#8b8d98'];
let newColor = COLORS[0];

E.subject.addEventListener('click', () => {
  $('#p-list').replaceChildren(...subjects().map((s) => h('button', {
    type: 'button', class: `pick${s.color ? ' colored' : ''}`, color: s.color, 'aria-pressed': String((chosen() ?? 'none') === s.uid),
    onclick: () => { choose(s.uid === 'none' ? null : s.uid); back(); },
  }, h('i', { class: s.color ? 'dot' : 'dot none' }), s.name)));
  $('#p-form').hidden = true;
  $('#p-new').hidden = $('#p-list').hidden = false;
  $('#picker h2').textContent = 'Subject';
  openDialog($('#picker'));
});
$('#picker').addEventListener('click', (e) => { if (e.target === e.currentTarget) back(); }); // beside it

function paintColors() {
  $('#p-colors').replaceChildren(...COLORS.map((c) => h('button', {
    type: 'button', class: 'swatch', color: c, 'aria-label': `Colour ${c}`, 'aria-pressed': String(c === newColor),
    onclick: () => { newColor = c; paintColors(); },
  })));
}
$('#p-new').addEventListener('click', () => {
  const used = new Set(subjects().map((s) => s.color));
  newColor = COLORS.find((c) => !used.has(c)) || COLORS[0];
  paintColors();
  $('#p-name').value = '';
  $('#p-new').hidden = $('#p-list').hidden = true; // room for the keyboard
  $('#picker h2').textContent = 'New subject';
  $('#p-form').hidden = false;
  $('#p-name').focus();
});
function createSubject() {
  const name = $('#p-name').value.trim();
  if (!name) { $('#p-name').focus(); return; }
  const all = subjects().filter((s) => s.uid !== 'none');
  let uid = all.find((s) => s.name.toLowerCase() === name.toLowerCase())?.uid; // there already
  if (!uid) {
    uid = Sync.randomId();
    snap().subjects[uid] = { wall: wallId(), name, color: newColor, sort: Math.max(-1, ...all.map((s) => s.sort)) + 1, kind: null, at: Date.now() };
    Sync.changed();
  }
  choose(uid);
  back();
}
$('#p-create').addEventListener('click', createSubject);
$('#p-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createSubject(); } });

E.tags.addEventListener('change', () => {
  const tags = [...new Set(E.tags.value.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean))];
  if (ui.editing.uid) setMeta(ui.editing.uid, { tags });
});
$('#e-pin').addEventListener('click', () => { const { uid } = ui.editing; setMeta(uid, { pinned: !snap().notes[uid].meta.pinned }); paintEditor(); });
$('#e-done').addEventListener('click', () => { const { uid } = ui.editing; setMeta(uid, { done: !snap().notes[uid].meta.done }); paintEditor(); });
$('#e-delete').addEventListener('click', () => {
  const { uid } = ui.editing;
  setMeta(uid, { deleted: Date.now() });
  back();
  toast('Note moved to trash', 'Undo', () => { if (snap().notes[uid]) { setMeta(uid, { deleted: null }); render(); } });
});
$('#editor').addEventListener('close', () => {
  if (!ui.editing || $('#editor').open) return; // another note is open already
  const { uid } = ui.editing;
  const n = snap().notes[uid];
  ui.editing = null;
  // Everything was deleted again: the note isn't worth keeping.
  if (n && !n.meta.deleted && !n.text.title.trim() && !n.text.body.trim() && !Object.values(snap().images).some((i) => i.note === uid)) {
    setMeta(uid, { deleted: Date.now() });
  }
  render();
});

/* ------------------------------ Buttons --------------------------------- */

document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', back));
$('#viewer').addEventListener('click', back);
$('#add').addEventListener('click', () => edit(null));
$('#welcome-go').addEventListener('click', () => Sync.signIn());
$('#notice-go').addEventListener('click', () => (Sync.status.needSignIn ? Sync.signIn() : Sync.now()));
$('#wall').addEventListener('change', (e) => { Sync.data.wall = e.target.value; ui.subject = 'all'; Sync.save(); render(); window.scrollTo(0, 0); });
$('#search-open').addEventListener('click', () => {
  const box = $('#search');
  box.hidden = !box.hidden;
  if (box.hidden) { box.value = ''; ui.search = ''; render(); } else box.focus();
});
$('#search').addEventListener('input', (e) => { ui.search = e.target.value; render(); });
$('#sync').addEventListener('click', () => {
  $('#account-email').textContent = Sync.data.account?.email || '';
  $('#account-state').textContent = Sync.data.dirty ? 'Some changes haven’t been sent yet.' : 'Everything here is in your Google Drive.';
  openDialog($('#account'));
});
$('#account-sync').addEventListener('click', () => { back(); if (Sync.status.needSignIn) Sync.signIn(); else Sync.now(); });
$('#account-out').addEventListener('click', async () => {
  if (!confirm(Sync.data.dirty
    ? 'Some changes made on this phone haven’t been sent and would be lost. Sign out anyway?'
    : 'Sign out? Your notes are removed from this phone; they stay on your other devices and in your Google Drive.')) return;
  back();
  await Sync.signOut();
});

Sync.start((changed) => {
  if (!ui.editing) { if (changed) render(); else if (Sync.data.account) paintStatus(); else render(); return; }
  paintStatus();
  // The note being edited was changed on another device.
  const n = snap().notes[ui.editing.uid];
  if (changed && ui.editing.uid) { if (n && !n.meta.deleted) fill(n); else back(); }
});

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
