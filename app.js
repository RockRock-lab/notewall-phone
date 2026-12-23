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
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  top: '<svg viewBox="0 0 24 24"><path d="M5 4h14M12 20V9M7 13l5-5 5 5"/></svg>',
  subject: '<svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1"/></svg>',
  wall: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
};

const ui = { subject: 'all', tag: null, search: '', editing: null, showDone: false }; // subject: 'all' | 'none' | uid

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
    .sort((a, b) => (b.meta.pinned - a.meta.pinned)
      || (Prefs.get('done') === 'end' ? a.meta.done - b.meta.done : 0)
      || ORDER[Prefs.get('sort')](a, b) || (b.created - a.created));
}

const ORDER = {
  board: (a, b) => b.place.position - a.place.position,
  changed: (a, b) => b.updated - a.updated,
  created: (a, b) => b.created - a.created,
  title: (a, b) => {
    const [x, y] = [a, b].map((n) => (n.text.title.trim() || n.text.body.trim()).slice(0, 80));
    return !x - !y || x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true });
  },
};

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

/** The place that puts a note first or last on a wall. */
function edge(wall, first) {
  const all = Object.values(snap().notes).filter((n) => n.meta.wall === wall).map((n) => n.place.position);
  return first ? Math.max(0, ...all) + 1 : Math.min(1, ...all) - 1;
}

function setPlace(uid, change) {
  const n = snap().notes[uid];
  n.place = { ...n.place, ...change, at: stamp(n.place.at) };
  Sync.changed();
}

/** To another wall, first there, in the subject with the same name if it has one (as on the PC). */
function moveToWall(uid, wall) {
  const n = snap().notes[uid];
  const name = snap().subjects[n.meta.subject]?.name.toLowerCase();
  const same = Object.entries(snap().subjects).filter(([, s]) => s.wall === wall && s.name.toLowerCase() === name).sort(bySort)[0];
  setPlace(uid, { position: edge(wall, true) });
  setMeta(uid, { wall, subject: same ? same[0] : null });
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
  const uid = Sync.randomId();
  snap().notes[uid] = {
    created: t, updated: t,
    text: { title, body, at: t, seen: [] },
    meta: { wall, subject, tags: [], pinned: false, done: false, deleted: null, event: null, at: t },
    place: { position: edge(wall, false), lane: null, span: null, height: null, zoom: null, at: t },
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
  // Inside what's open: a dialog covers everything that isn't in it.
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(el);
  el.replaceChildren(h('span', {}, text), ...(action ? [h('button', { type: 'button', onclick: () => { el.hidden = true; run(); } }, action)] : []));
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 7000 : 3500);
}

/** A note's text on a card; its boxes can be ticked without opening it. */
function preview(n) {
  const el = Rich.render(h('div', { class: 'body' }), n.text.body);
  el.addEventListener('click', (e) => {
    if (e.target.closest('a')) { e.stopPropagation(); e.target.closest('a').target = '_blank'; return; }
    const line = e.target.closest('.ck');
    if (!line || e.clientX - line.getBoundingClientRect().left > parseFloat(getComputedStyle(line).paddingLeft)) return;
    e.stopPropagation();
    const at = [...el.children].indexOf(line);
    const lines = n.text.body.split('\n');
    lines[at] = lines[at].replace(/^- \[( |x|X)\]/, (all, mark) => (mark === ' ' ? '- [x]' : '- [ ]'));
    setText(n.uid, n.text.title, lines.join('\n'));
    render();
  });
  return el;
}

function pictures(uid) {
  const all = Object.entries(snap().images).filter(([, i]) => i.note === uid).sort(([, a], [, b]) => a.created - b.created);
  if (!all.length) return null;
  return h('div', { class: 'pictures' }, all.map(([id, i]) => {
    const img = h('img', { alt: 'Picture', loading: 'lazy', width: i.width || null, height: i.height || null });
    const ready = Sync.shown(id);
    if (ready) img.src = ready; else Sync.picture(id).then((url) => { if (url) img.src = url; }).catch(() => {});
    return h('button', { type: 'button', class: 'picture', 'aria-label': 'See the picture', onclick: (e) => {
      e.stopPropagation();
      if (!img.src) return;
      $('#viewer img').src = img.src;
      $('#v-remove').hidden = !$('#editor').open;
      $('#v-remove').onclick = (ev) => { ev.stopPropagation(); removePicture(id); };
      openDialog($('#viewer'));
    } }, img);
  }));
}

function card(n) {
  const s = snap().subjects[n.meta.subject];
  return h('article', { class: `card${n.meta.done ? ' done' : ''}${s ? ' colored' : ''}`, color: s?.color, tabindex: 0, 'data-id': n.uid,
    onclick: () => edit(n.uid), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) edit(n.uid); } },
  n.text.title.trim() ? Rich.render(h('h3', {}), n.text.title) : null,
  n.text.body.trim() ? preview(n) : null,
  !n.text.title.trim() && !n.text.body.trim() ? h('div', { class: 'body muted' }, 'Empty note') : null,
  pictures(n.uid),
  h('footer', {},
    n.meta.pinned ? h('span', { class: 'mark', title: 'Pinned', html: ICON.pin }) : null,
    Sync.data.unsent.some((id) => snap().images[id]?.note === n.uid) ? h('span', {}, 'Picture not sent yet') : null,
    n.meta.tags.map((t) => h('button', { type: 'button', class: 'tag', 'aria-label': `Show notes tagged ${t}`,
      onclick: (e) => { e.stopPropagation(); ui.tag = t; render(); window.scrollTo(0, 0); } }, '#' + t)),
    h('span', { class: 'time' }, ago(Prefs.get('sort') === 'created' ? n.created : n.updated)),
    h('button', { type: 'button', class: `quick${n.meta.done ? ' on' : ''}`, 'aria-label': 'Done', 'aria-pressed': String(n.meta.done), html: ICON.done,
      onclick: (e) => { e.stopPropagation(); tick(n.uid); } }),
    h('button', { type: 'button', class: 'quick', 'aria-label': 'More', html: ICON.more, onclick: (e) => { e.stopPropagation(); openActions(n.uid); } })));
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
  refreshOpen();
  const wall = wallId();
  $('#wall').replaceChildren(...walls().map(([id, w]) => new Option(w.name, id, false, id === wall)));
  $('#wall').disabled = walls().length < 2;

  const all = notes();
  const list = subjects();
  const count = (id) => all.filter((n) => subjectOf(n) === id).length;
  if (ui.subject !== 'all' && !list.some((s) => s.uid === ui.subject)) ui.subject = 'all';
  if (ui.tag && !all.some((n) => n.meta.tags.includes(ui.tag))) ui.tag = null;
  const chip = (id, name, color, n) => h('button', {
    type: 'button', class: 'chip', color, 'aria-pressed': String(ui.subject === id), onclick: () => { ui.subject = id; render(); window.scrollTo(0, 0); },
  }, id === 'all' ? null : h('i', { class: color ? 'dot' : 'dot none' }), name, h('span', { class: 'n' }, n || ''));
  const row = $('#subjects');
  const at = row.scrollLeft;
  const tagChip = ui.tag && h('button', { type: 'button', class: 'chip filter', 'aria-label': `Stop showing only #${ui.tag}`,
    onclick: () => { ui.tag = null; render(); } }, `#${ui.tag}`, h('span', {}, '×'));
  row.replaceChildren(...(tagChip ? [tagChip] : []), chip('all', 'All', null, all.length), ...list.map((s) => chip(s.uid, s.name, s.color, count(s.uid))));
  row.scrollLeft = at;

  const terms = ui.search.toLowerCase().split(/\s+/).filter(Boolean);
  const says = (n) => {
    const hay = `${Rich.plain(n.text.title)}\n${Rich.plain(n.text.body)}\n${n.meta.tags.join(' ')}\n${snap().subjects[n.meta.subject]?.name || ''}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  };
  const fits = all.filter((n) => (ui.subject === 'all' || subjectOf(n) === ui.subject) && (!ui.tag || n.meta.tags.includes(ui.tag)) && says(n));
  // Hidden done notes still turn up in a search.
  const doneCount = Prefs.get('done') === 'hide' && !terms.length ? fits.filter((n) => n.meta.done).length : 0;
  const found = doneCount && !ui.showDone ? fits.filter((n) => !n.meta.done) : fits;
  const board = $('#board');
  const none = wall == null
    ? 'No notes here yet. Connect NoteWall on your PC with the same Google account (Settings → Phone), and they appear here. Without a PC, make a wall in Settings → Walls.'
    : terms.length ? 'No matching notes on this wall.' : doneCount ? 'Everything here is done.' : 'Nothing here yet. Tap + to write a note.';
  const sections = ui.subject === 'all' && !Prefs.get('group')
    ? [h('section', {}, found.map(card))]
    : list.map((s) => [s, found.filter((n) => subjectOf(n) === s.uid)]).filter(([, items]) => items.length).map(([s, items]) =>
      h('section', { color: s.color || 'var(--muted)' },
        ui.subject === 'all' ? h('h2', {}, h('i', { class: s.color ? 'dot' : 'dot none' }), s.name, h('span', { class: 'n' }, items.length)) : null,
        items.map(card)));
  // What a search finds on the other walls.
  const elsewhere = !terms.length ? [] : walls().filter(([id]) => id !== wall)
    .map(([id, w]) => [id, w.name, Object.values(snap().notes).filter((n) => n.meta.wall === id && !n.meta.deleted && says(n)).length]).filter(([, , n]) => n);
  board.replaceChildren(...[
    ...(found.length ? sections : [h('p', { class: 'nothing' }, none)]),
    doneCount > 0 && h('div', { class: 'more' }, h('button', { type: 'button', class: 'btn', onclick: () => { ui.showDone = !ui.showDone; render(); } },
      ui.showDone ? 'Hide done notes' : `Show ${doneCount} done note${doneCount === 1 ? '' : 's'}`)),
    elsewhere.length > 0 && h('div', { class: 'more' }, elsewhere.map(([id, name, n]) => h('button', { type: 'button', class: 'btn', onclick: () => showWall(id) }, `${n} on ${name}`))),
  ].filter(Boolean));
  $('#add').hidden = wall == null;
}

function paintStatus() {
  const s = Sync.status;
  const problem = s.storage || s.error;
  const el = $('#sync');
  el.className = s.needSignIn || problem ? 'bad' : s.busy ? 'busy' : s.offline ? 'off' : Sync.data.dirty ? 'wait' : 'ok';
  el.setAttribute('aria-label', `Sync: ${syncWords()}`);
  $('#taken').hidden = !s.frozen;
  if (s.frozen) document.querySelectorAll('dialog[open]').forEach((d) => d.close()); // they would cover it
  $('#notice').hidden = !s.needSignIn && !problem;
  $('#notice-text').textContent = problem || 'Sign in again to sync. Your changes are kept on this phone until then.';
  $('#notice-go').textContent = problem || !s.needSignIn ? 'Try again' : 'Sign in';
  paintSettings();
}

function syncWords() {
  const s = Sync.status;
  const last = Sync.data.lastOk ? ` Last synced ${ago(Sync.data.lastOk)}.` : '';
  if (s.needSignIn) return 'Sign in again to sync.';
  if (s.error) return s.error;
  if (s.busy) return 'Syncing…';
  if (s.offline) return `No connection.${Sync.data.dirty ? ' Your changes are sent when it’s back.' : ''}${last}`;
  return Sync.data.dirty ? 'Changes not sent yet.' : `Up to date.${last}`;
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
/** Closes what's open; `then` runs once it has. */
function back(then) {
  if (then) window.addEventListener('popstate', () => then(), { once: true });
  history.back();
}
/** One dialog in the place of another, so Back leaves both at once. */
function swapDialog(from, to) {
  history.replaceState({ open: to.id }, '');
  from.close();
  to.showModal();
}
// A tap beside a sheet closes it.
document.querySelectorAll('.sheet').forEach((d) => d.addEventListener('click', (e) => {
  if (e.target === d && e.clientY < d.getBoundingClientRect().top) back();
}));

const E = { title: $('#e-title'), body: $('#e-body'), subject: $('#e-subject'), tags: $('#e-tags') };

/** The subject of the note being edited, or picked for a new one; null = none. */
function chosen() {
  const n = snap().notes[ui.editing.uid];
  const uid = n ? subjectOf(n) : ui.editing.subject;
  return uid === 'none' ? null : uid;
}

const openLink = (url) => window.open(url, '_blank', 'noopener,noreferrer');
Rich.make(E.title, { multiline: false, placeholder: 'Title', onLink: openLink });
Rich.make(E.body, { placeholder: 'Type or paste anything…', onLink: openLink, bullets: true });
$('#e-list').addEventListener('click', () => {
  E.body.value = Rich.toggleList(E.body.value);
  typed();
  E.body.focus();
  const end = Rich.plain(E.body.value).length;
  E.body.setSelectionRange(end, end);
});

function choose(subject) {
  if (ui.editing.uid) setMeta(ui.editing.uid, { subject }); else ui.editing.subject = subject ?? 'none';
  paintEditor();
}

/** Opens a note, or a new one (uid null), which is only made once something is written. */
function edit(uid) {
  const n = uid && snap().notes[uid];
  const list = subjects();
  const last = Sync.data.lastSubject[wallId()];
  ui.editing = { uid, subject: n ? subjectOf(n) : ui.subject !== 'all' ? ui.subject : Prefs.get('start') === 'last' && list.some((s) => s.uid === last) ? last : 'none' };
  paintPictures();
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
  for (const id of ['#e-pin', '#e-done', '#e-more']) $(id).disabled = !n;
  $('#e-done span').textContent = n?.meta.done ? 'Done' : 'Mark done';
  paintTagIdeas();
  $('#e-saved').hidden = !n; // nothing written yet: nothing to have saved
  const s = snap().subjects[chosen()];
  $('#editor').style.setProperty('--c', s?.color || 'var(--line)');
  $('span', E.subject).textContent = s?.name || 'No subject';
  $('i', E.subject).className = s ? 'dot' : 'dot none';
  E.subject.classList.toggle('colored', !!s);
  E.subject.setAttribute('aria-label', `Subject: ${s?.name || 'No subject'}`);
  $('#e-list').setAttribute('aria-pressed', String(Rich.isList(E.body.value)));
  // What this note has, shown beside the + button.
  const has = {
    tag: !!n?.meta.tags.length,
    picture: !!ui.editing.uid && Object.values(snap().images).some((i) => i.note === ui.editing.uid),
    list: Rich.isList(E.body.value),
    done: !!n?.meta.done,
  };
  for (const [name, on] of Object.entries(has)) $(`#f-${name}`).hidden = !on;
  // The Tags line is there once there are tags, or when asked for.
  $('#e-tagrow').hidden = !has.tag && !ui.editing.tags;
  $('#e-tag-ideas').hidden = $('#e-tagrow').hidden;
  const links = Links.parts(E.body.value).filter((p) => p.url);
  $('#e-links').replaceChildren(...links.map((p) => h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, p.text)));
}

function typed() {
  const { uid } = ui.editing;
  if (uid) setText(uid, E.title.value, E.body.value);
  else if (Rich.plain(E.title.value).trim() || Rich.plain(E.body.value).trim() || Rich.isList(E.body.value)) ui.editing.uid = addNote(E.title.value, E.body.value, chosen());
  paintEditor();
}
E.title.addEventListener('input', typed);

/* The + menu: what can be added to a note. It shuts on a choice or a tap elsewhere. */
function showMenu(on) {
  $('#e-menu').classList.toggle('open', on);
  $('#e-shade').hidden = !on;
  $('#e-plus').setAttribute('aria-expanded', String(on));
}
$('#e-plus').addEventListener('click', () => showMenu($('#e-plus').getAttribute('aria-expanded') !== 'true'));
$('#e-shade').addEventListener('click', () => showMenu(false));
$('#e-menu').addEventListener('click', (e) => { if (e.target.closest('button')) showMenu(false); });
$('#editor').addEventListener('close', () => showMenu(false));
// Opening the menu leaves the keyboard up and the cursor where it was.
for (const el of ['#e-plus', '#e-menu', '#e-shade', '#e-flags']) $(el).addEventListener('mousedown', (e) => e.preventDefault());
$('#e-tag').addEventListener('click', () => {
  ui.editing.tags = true;
  paintEditor();
  E.tags.focus();
  E.tags.scrollIntoView({ block: 'nearest' });
});

/* The icons beside + take their thing off the note again. */
$('#f-done').addEventListener('click', () => $('#e-done').click());
$('#f-list').addEventListener('click', () => {
  const before = E.body.value;
  const editing = ui.editing;
  E.body.value = Rich.toggleList(E.body.value);
  typed();
  toast('Checklist removed', 'Undo', () => { if (ui.editing === editing) { E.body.value = before; typed(); } });
});
$('#f-tag').addEventListener('click', () => {
  const { uid } = ui.editing;
  const before = [...snap().notes[uid].meta.tags];
  const put = (tags) => {
    setMeta(uid, { tags });
    if (ui.editing?.uid === uid) { E.tags.value = tags.join(', '); paintEditor(); } else render();
  };
  if (document.activeElement === E.tags) E.tags.blur();
  ui.editing.tags = false;
  put([]);
  toast('Tags removed', 'Undo', () => put(before));
});
$('#f-picture').addEventListener('click', () => {
  const { uid } = ui.editing;
  const ids = Object.entries(snap().images).filter(([, i]) => i.note === uid).map(([id]) => id);
  const what = ids.length > 1 ? `these ${ids.length} pictures` : 'this picture';
  if (!confirm(`Remove ${what} from the note, on every device?`)) return;
  Sync.remove(...ids);
  paintPictures();
  paintEditor();
});

/* Back to the wall. The note is saved as you type, so there is nothing to do first. */
$('#e-save').addEventListener('click', () => {
  document.activeElement?.blur(); // puts the keyboard away, and takes in the tags
  back();
});

// The note keeps to what the keyboard leaves in sight, so Save stays on screen.
const sight = window.visualViewport;
function fitEditor() {
  const editor = $('#editor');
  editor.style.height = `${sight.height}px`;
  editor.style.top = `${sight.offsetTop}px`;
  editor.style.bottom = 'auto';
}
if (sight) {
  sight.addEventListener('resize', fitEditor);
  sight.addEventListener('scroll', fitEditor);
  fitEditor();
}
E.body.addEventListener('input', typed);

/* The list of subjects, in their colours, with "New subject" at the end. */
const COLORS = ['#e5484d', '#f76b15', '#ffb224', '#30a46c', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#ad7f58', '#8b8d98'];
let newColor = COLORS[0];

let picking = null; // what to do with the subject picked

/** `from`: the dialog it takes the place of, if any. */
function openPicker(current, pick, from) {
  picking = pick;
  $('#p-list').replaceChildren(...subjects().map((s) => h('button', {
    type: 'button', class: `pick${s.color ? ' colored' : ''}`, color: s.color, 'aria-pressed': String((current ?? 'none') === s.uid),
    onclick: () => { pick(s.uid === 'none' ? null : s.uid); back(); },
  }, h('i', { class: s.color ? 'dot' : 'dot none' }), s.name)));
  $('#p-form').hidden = true;
  $('#p-new').hidden = $('#p-list').hidden = false;
  $('#picker h2').textContent = 'Subject';
  if (from) swapDialog(from, $('#picker')); else openDialog($('#picker'));
}
E.subject.addEventListener('click', () => openPicker(chosen(), choose));

const swatches = (now, pick) => [...COLORS.map((c) => h('button', {
  type: 'button', class: 'swatch', color: c, 'aria-label': `Colour ${c}`, 'aria-pressed': String(c === now), onclick: () => pick(c),
})), ColorPick.swatch(now, COLORS, pick)];
function paintColors() { $('#p-colors').replaceChildren(...swatches(newColor, (c) => { newColor = c; paintColors(); })); }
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
/** Makes a subject on this wall, or finds the one with that name. */
function makeSubject(name, color) {
  const all = subjects().filter((s) => s.uid !== 'none');
  const there = all.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (there) return there.uid;
  const uid = Sync.randomId();
  snap().subjects[uid] = { wall: wallId(), name, color, sort: Math.max(-1, ...all.map((s) => s.sort)) + 1, kind: null, at: Date.now() };
  Sync.changed();
  return uid;
}
function createSubject() {
  const name = $('#p-name').value.trim();
  if (!name) { $('#p-name').focus(); return; }
  picking(makeSubject(name, newColor));
  back();
}
$('#p-create').addEventListener('click', createSubject);
$('#p-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createSubject(); } });

$('#e-pin').addEventListener('click', () => { const { uid } = ui.editing; setMeta(uid, { pinned: !snap().notes[uid].meta.pinned }); paintEditor(); });
$('#e-done').addEventListener('click', () => { const { uid } = ui.editing; setMeta(uid, { done: !snap().notes[uid].meta.done }); paintEditor(); });
$('#editor').addEventListener('close', () => {
  if (!ui.editing || $('#editor').open) return; // another note is open already
  saveTags(); // typed, but the field was never left
  const { uid } = ui.editing;
  const n = snap().notes[uid];
  ui.editing = null;
  // Everything was deleted again: the note isn't worth keeping.
  if (n && !n.meta.deleted && !Rich.plain(n.text.title).trim() && !Rich.plain(n.text.body).trim() && !Object.values(snap().images).some((i) => i.note === uid)) {
    setMeta(uid, { deleted: Date.now() });
  }
  render();
  Sync.now(); // sends it now, and renews a sign-in that ran out meanwhile
});
