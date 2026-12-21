// What can be done with a note: tags, lists, pictures, and the "⋯" menu.

/* ------------------------------- Writing --------------------------------- */

function saveTags() {
  const n = snap().notes[ui.editing?.uid];
  // Written the way the PC writes them, so the same tag is one tag everywhere.
  const tags = [...new Set(E.tags.value.split(',')
    .map((t) => t.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 40)).filter(Boolean))];
  if (n && tags.join() !== n.meta.tags.join()) setMeta(ui.editing.uid, { tags });
  return tags;
}
E.tags.addEventListener('change', () => { E.tags.value = saveTags().join(', '); paintTagIdeas(); });
E.tags.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); E.tags.blur(); } });

/** The tags used most on this wall, to add with a tap. */
function paintTagIdeas() {
  const n = snap().notes[ui.editing.uid];
  const uses = new Map();
  if (n) for (const x of notes()) for (const t of x.meta.tags) uses.set(t, (uses.get(t) || 0) + 1);
  const ideas = [...uses].filter(([t]) => !n.meta.tags.includes(t)).sort((a, b) => b[1] - a[1]).slice(0, 8);
  $('#e-tag-ideas').replaceChildren(...ideas.map(([t]) => h('button', {
    type: 'button',
    onclick: () => {
      E.tags.value = [E.tags.value.trim().replace(/,$/, ''), t].filter(Boolean).join(', ');
      saveTags();
      paintTagIdeas();
    },
  }, `#${t}`)));
}

// Enter in a list goes on with the list; Enter on an empty item ends it.
E.body.addEventListener('beforeinput', (e) => {
  if (e.inputType !== 'insertLineBreak' || !e.cancelable || E.body.selectionStart !== E.body.selectionEnd) return;
  const at = E.body.selectionStart;
  const from = E.body.value.lastIndexOf('\n', at - 1) + 1;
  const m = /^(\s*)([-*•]|(\d{1,3})([.)]))(\s+)/.exec(E.body.value.slice(from, at));
  if (!m) return;
  e.preventDefault();
  if (from + m[0].length === at) E.body.setRangeText('', from, at, 'end');
  else E.body.setRangeText(`\n${m[1]}${m[3] ? Number(m[3]) + 1 + m[4] : m[2]}${m[5]}`, at, at, 'end');
  typed();
});
E.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); E.body.focus(); } });

/* ----------------------------- Pictures --------------------------------- */

const paintPictures = () => $('#e-pictures').replaceChildren(...[ui.editing.uid && pictures(ui.editing.uid)].filter(Boolean));

/** A picture as it's kept: very large ones scaled down, like on the PC. */
async function prepare(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  if (scale === 1 && file.size < 4e6 && /^image\/(png|jpeg|webp|gif)$/.test(file.type)) return { blob: file, width, height };
  const canvas = h('canvas', { width, height });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise((ok) => canvas.toBlob(ok, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88));
  if (!blob) throw new Error('not a picture');
  return { blob, width, height };
}

async function attach(uid, files) {
  let failed = 0;
  for (const f of files) {
    try { const p = await prepare(f); await Sync.addPicture(uid, p.blob, p.width, p.height); } catch { failed++; }
  }
  if (snap().notes[uid]) snap().notes[uid].updated = Date.now();
  if (failed) toast(failed === 1 ? 'One picture couldn’t be added' : `${failed} pictures couldn’t be added`);
}

function removePicture(id) {
  if (!confirm('Remove this picture from the note, on every device?')) return;
  Sync.remove(id);
  back(() => { if (ui.editing) paintPictures(); });
}

$('#e-picture').addEventListener('click', () => $('#e-file').click());
$('#e-file').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length || !ui.editing) return;
  const editing = ui.editing;
  editing.uid ||= addNote(E.title.value, E.body.value, chosen());
  paintEditor();
  await attach(editing.uid, files);
  if (ui.editing === editing) paintPictures(); else render();
});

/* ---------------------------- The "⋯" menu -------------------------------- */

function trash(uid) {
  setMeta(uid, { deleted: Date.now() });
  render();
  toast('Note moved to trash', 'Undo', () => { if (snap().notes[uid]) { setMeta(uid, { deleted: null }); render(); } });
}

function tick(uid) {
  const done = !snap().notes[uid].meta.done;
  setMeta(uid, { done });
  render();
  // The note may just have moved or gone from the list: say so.
  if (done && Prefs.get('done') !== 'place') toast('Done', 'Undo', () => { setMeta(uid, { done: false }); render(); });
}

/** A note's text with its links written out. */
const plain = (text) => Links.parts(text).map((p) => (p.url ? `${p.text} (${p.url})` : p.text)).join('');

async function copyNote(n) {
  const text = [n.text.title.trim(), n.text.body].filter(Boolean).join('\n');
  try {
    if (Links.has(text)) await Links.copy(text); else await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch { toast('The phone didn’t allow copying'); }
}

/** From a note's ⋯, by holding it, or from the editor. */
function openActions(uid) {
  const n = snap().notes[uid];
  const sheet = $('#actions');
  const editing = $('#editor').open;
  const others = walls().filter(([id]) => id !== n.meta.wall);
  const act = (icon, name, run, cls = '') => h('button', { type: 'button', class: `do ${cls}`, onclick: run }, h('span', { html: icon }), name);
  // Closes the menu, then does it. `leave` closes the editor under it too.
  const then = (run) => () => back(() => { run(); if (ui.editing) paintEditor(); else render(); });
  const leave = (run) => () => back(() => (editing ? back(run) : run()));

  const move = (wall, name) => leave(() => {
    const { meta, place } = snap().notes[uid];
    moveToWall(uid, wall);
    render();
    toast(`Moved to ${name}`, 'Undo', () => {
      setMeta(uid, { wall: meta.wall, subject: meta.subject });
      setPlace(uid, { position: place.position, lane: place.lane });
      render();
    });
  });
  const share = () => {
    // Asked for right in the tap: the phone allows it only then.
    navigator.share({ title: n.text.title.trim() || undefined, text: plain(n.text.body) || n.text.title }).catch(() => {});
    back();
  };

  sheet.replaceChildren(...[
    h('h2', {}, n.text.title.trim() || n.text.body.trim().split('\n')[0].slice(0, 80) || 'Note'),
    !editing && act(ICON.pin, n.meta.pinned ? 'Unpin' : 'Pin to the top', then(() => setMeta(uid, { pinned: !n.meta.pinned }))),
    !editing && act(ICON.done, n.meta.done ? 'Not done' : 'Done', () => back(() => tick(uid))),
    !editing && act(ICON.subject, 'Subject…', () => openPicker(subjectOf(n), (s) => { setMeta(uid, { subject: s }); render(); }, sheet)),
    Prefs.get('sort') === 'board' && act(ICON.top, 'Move to the start', then(() => { setPlace(uid, { position: edge(n.meta.wall, true) }); toast('Moved to the start'); })),
    others.length > 0 && act(ICON.wall, 'Move to another wall…', () => sheet.replaceChildren(
      h('h2', {}, 'Move to'), ...others.map(([id, w]) => act(ICON.wall, w.name, move(id, w.name))))),
    act(ICON.copy, 'Copy the text', then(() => copyNote(snap().notes[uid]))),
    !!navigator.share && act(ICON.share, 'Share…', share),
    act(ICON.trash, 'Move to trash', leave(() => trash(uid)), 'danger'),
  ].filter(Boolean));
  openDialog(sheet);
}

$('#e-more').addEventListener('click', () => { saveTags(); openActions(ui.editing.uid); });

// Holding a note opens the same menu.
let hold = 0, held = false, holdAt = null;
const letGo = () => { clearTimeout(hold); $('.card.held')?.classList.remove('held'); };
window.addEventListener('pointerdown', () => { held = false; }, true);
$('#board').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.card');
  if (!el || e.pointerType === 'mouse' || e.target.closest('button, a')) return;
  holdAt = [e.clientX, e.clientY];
  el.classList.add('held');
  hold = setTimeout(() => { held = true; letGo(); navigator.vibrate?.(12); openActions(el.dataset.id); }, 480);
});
$('#board').addEventListener('pointermove', (e) => { if (holdAt && Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > 10) letGo(); });
for (const type of ['pointerup', 'pointercancel', 'scroll']) window.addEventListener(type, letGo, { passive: true, capture: true });
$('#board').addEventListener('contextmenu', (e) => { if (e.target.closest('.card') && !e.target.closest('a')) e.preventDefault(); });
// Letting go after holding isn't a tap on whatever is under the finger.
window.addEventListener('click', (e) => { if (held) { held = false; e.stopPropagation(); e.preventDefault(); } }, true);
