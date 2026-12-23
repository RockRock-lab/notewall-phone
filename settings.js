// Settings, and the pages it opens: subjects, walls and the trash.

const inTrash = () => Object.entries(snap().notes).filter(([, n]) => n.meta.deleted && n.meta.wall === wallId())
  .map(([uid, n]) => ({ uid, ...n })).sort((a, b) => b.meta.deleted - a.meta.deleted);

function paintSettings() {
  if (!$('#settings').open) return;
  document.querySelectorAll('#settings [data-pref]').forEach((el) => {
    const v = Prefs.get(el.dataset.pref);
    if (el.classList.contains('seg')) el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === v)));
    else if (el.type === 'checkbox') el.checked = v;
    else el.value = v;
  });
  $('#s-subjects span').textContent = subjects().length - 1;
  $('#s-walls span').textContent = walls().length;
  $('#s-trash span').textContent = inTrash().length || 'empty';
  $('#account-email').textContent = Sync.data.account?.email || 'Not signed in';
  $('#account-state').textContent = syncWords();
  $('#account-sync').textContent = Sync.status.needSignIn ? 'Sign in again' : 'Sync now';
  $('#account-sync').disabled = Sync.status.busy;
}

document.querySelectorAll('#settings [data-pref]').forEach((el) => {
  const set = (v) => { Prefs.set(el.dataset.pref, v); render(); };
  if (el.classList.contains('seg')) el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) set(b.value); });
  else el.addEventListener('change', () => set(el.type === 'checkbox' ? el.checked : el.value));
});

function openSettings(at) {
  openDialog($('#settings'));
  paintSettings();
  $('#settings .page').scrollTop = 0;
  if (at) $(at).scrollIntoView({ block: 'center' });
}
$('#settings-open').addEventListener('click', () => openSettings());
$('#sync').addEventListener('click', () => openSettings('#account-sync'));
$('#s-version').textContent = (window.NOTEWALL_VERSION || '').replace(/^0\./, ''); // 0.9.13 reads 9.13

$('#account-sync').addEventListener('click', () => { if (Sync.status.needSignIn) Sync.signIn(); else Sync.now(); });
$('#account-out').addEventListener('click', () => {
  if (!confirm(Sync.data.dirty
    ? 'Some changes made on this phone haven’t been sent and would be lost. Sign out anyway?'
    : 'Sign out? Your notes are removed from this phone; they stay on your other devices and in your Google Drive.')) return;
  back(() => Sync.signOut());
});

/* ---------------------- Subjects, walls and the trash --------------------- */

let managing = null; // 'subjects' | 'walls' | 'trash'

function openManage(what) {
  managing = what;
  paintManage();
  openDialog($('#manage'));
  $('#m-page').scrollTop = 0;
}
for (const what of ['subjects', 'walls', 'trash']) $(`#s-${what}`).addEventListener('click', () => openManage(what));

function paintManage() {
  $('#manage h1').textContent = { subjects: `Subjects on ${snap().walls[wallId()]?.name || 'this wall'}`, walls: 'Walls', trash: 'Trash' }[managing];
  $('#m-page').replaceChildren(...{ subjects: subjectRows, walls: wallRows, trash: trashRows }[managing]());
}
const refreshOpen = () => { if ($('#manage').open) paintManage(); };

const row = (name, count, onclick, color) => h('button', { type: 'button', class: 'row go', onclick },
  h('span', { class: 'name' }, color === undefined ? null : h('i', { class: color ? 'dot' : 'dot none', color }), name),
  h('span', {}, String(count)));

function subjectRows() {
  if (!wallId()) return [h('p', { class: 'hint small' }, 'Make a wall first.')];
  const all = notes();
  return [
    h('p', { class: 'hint small' }, 'Tap a subject to rename it, recolour it, move it or delete it. The order is the same on your PC.'),
    h('div', { class: 'group' }, subjects().map((s) => row(s.name, all.filter((n) => subjectOf(n) === s.uid).length, () => openOne('subject', s), s.color))),
    h('button', { type: 'button', class: 'btn primary', onclick: () => openOne('subject', null) }, 'New subject')];
}

function wallRows() {
  const count = (id) => Object.values(snap().notes).filter((n) => n.meta.wall === id && !n.meta.deleted).length;
  return [
    h('p', { class: 'hint small' }, 'Each wall has its own notes and subjects.'),
    walls().length ? h('div', { class: 'group' }, walls().map(([uid, w]) => row(w.name, count(uid), () => openOne('wall', { uid, ...w })))) : '',
    h('button', { type: 'button', class: 'btn primary', onclick: () => openOne('wall', null) }, 'New wall')];
}

/** Deletes notes for good, with their pictures. */
function destroy(uids) {
  const gone = new Set(uids);
  Sync.remove(...uids, ...Object.entries(snap().images).filter(([, i]) => gone.has(i.note)).map(([id]) => id));
  render();
}

function trashRows() {
  const all = inTrash();
  if (!all.length) return [h('p', { class: 'nothing' }, 'The trash of this wall is empty.')];
  return [
    h('p', { class: 'hint small' }, 'Your PC removes notes from the trash for good after 30 days.'),
    ...all.map((n) => h('article', { class: 'card' },
      n.text.title.trim() ? h('h3', {}, Rich.plain(n.text.title)) : null,
      h('div', { class: 'body' }, plain(n.text.body).slice(0, 600)),
      h('p', { class: 'small' }, `Deleted ${ago(n.meta.deleted)}`),
      h('div', { class: 'pair' },
        h('button', { type: 'button', class: 'btn', onclick: () => { setMeta(n.uid, { deleted: null }); render(); toast('Note restored'); } }, 'Restore'),
        h('button', { type: 'button', class: 'btn danger', onclick: () => { if (confirm('Delete this note for good, on every device?')) destroy([n.uid]); } }, 'Delete')))),
    h('button', { type: 'button', class: 'btn danger', onclick: () => {
      const which = all.length === 1 ? 'the note' : `all ${all.length} notes`;
      if (confirm(`Delete ${which} in the trash for good, on every device? This can’t be undone.`)) destroy(all.map((n) => n.uid));
    } }, 'Empty the trash')];
}

/* --------------------------- One subject or wall --------------------------- */

let one = null; // { kind: 'subject' | 'wall', x: the record or null for a new one, color }

function openOne(kind, x) {
  one = { kind, x, color: x?.color || COLORS.find((c) => !subjects().some((s) => s.color === c)) || COLORS[0] };
  const none = x?.uid === 'none', calendar = x?.kind === 'calendar';
  $('#one h2').textContent = x ? x.name : kind === 'wall' ? 'New wall' : 'New subject';
  $('#o-name').value = x?.name || '';
  $('#o-name').hidden = none || calendar;
  $('#o-fixed').hidden = !calendar;
  $('#o-colors').hidden = kind === 'wall' || none;
  $('#o-moves').hidden = !x || kind === 'wall';
  $('#o-save').hidden = none;
  $('#o-save').textContent = x ? 'Save' : 'Create';
  $('#o-delete').hidden = !x || none;
  paintOne();
  openDialog($('#one'));
  if (!x) $('#o-name').focus();
}

function paintOne() {
  $('#o-colors').replaceChildren(...swatches(one.color, (c) => { one.color = c; paintOne(); }));
  const all = subjects(), at = all.findIndex((s) => s.uid === one.x?.uid);
  $('#o-up').disabled = at <= 0;
  $('#o-down').disabled = at < 0 || at === all.length - 1;
}

function change(kind, uid, what) {
  const x = snap()[kind][uid];
  snap()[kind][uid] = { ...x, ...what, at: stamp(x.at) };
  Sync.changed();
}

$('#o-save').addEventListener('click', () => {
  const { kind, x, color } = one;
  const name = $('#o-name').value.trim();
  if (!name) { $('#o-name').focus(); return; }
  if (kind === 'subject') {
    if (subjects().some((s) => s.uid !== x?.uid && s.name.toLowerCase() === name.toLowerCase())) { toast(`There’s already a subject called ${name}`); return; }
    if (x) change('subjects', x.uid, x.kind === 'calendar' ? { color } : { name, color }); else makeSubject(name, color);
  } else if (x) change('walls', x.uid, { name });
  else {
    const uid = Sync.randomId();
    const t = Date.now();
    snap().walls[uid] = { name, sort: Math.max(-1, ...walls().map(([, w]) => w.sort)) + 1, created: t, deleted: null, calendar_off: false, none_at: null, at: t };
    Sync.data.wall = uid;
    ui.subject = 'all';
    Sync.changed();
  }
  back(render);
});
$('#o-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#o-save').click(); } });

function moveSubject(by) {
  const order = subjects().map((s) => s.uid);
  const at = order.indexOf(one.x.uid);
  order.splice(at + by, 0, ...order.splice(at, 1));
  order.forEach((uid, i) => { if (uid !== 'none' && snap().subjects[uid].sort !== i) change('subjects', uid, { sort: i }); });
  // As on the PC: "No subject" comes before the first subject sorted after this; null when it's last.
  const none = order.indexOf('none');
  const none_at = none === order.length - 1 ? null : none;
  if (snap().walls[wallId()].none_at !== none_at) change('walls', wallId(), { none_at });
  paintOne();
  render();
}
$('#o-up').addEventListener('click', () => moveSubject(-1));
$('#o-down').addEventListener('click', () => moveSubject(1));

$('#o-delete').addEventListener('click', () => {
  const { kind, x } = one;
  if (kind === 'wall') {
    if (!confirm(`Delete the wall “${x.name}” and everything on it, on every device?`)) return;
    change('walls', x.uid, { deleted: Date.now() });
    back(() => {
      render();
      toast(`“${x.name}” deleted`, 'Undo', () => { if (snap().walls[x.uid]) { change('walls', x.uid, { deleted: null }); render(); } });
    });
    return;
  }
  if (!confirm(`Delete the subject “${x.name}”? Its notes are kept, without a subject.`)) return;
  for (const n of Object.values(snap().notes)) {
    if (n.meta.subject !== x.uid) continue;
    n.meta = { ...n.meta, subject: null, at: stamp(n.meta.at) };
    n.place = { ...n.place, lane: null, at: stamp(n.place.at) };
  }
  if (x.kind === 'calendar') change('walls', x.wall, { calendar_off: true }); // or the PC would bring it back
  Sync.remove(x.uid);
  back(render);
});
