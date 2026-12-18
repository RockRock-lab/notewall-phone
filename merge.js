// Merging two devices' notes. This must do exactly what merge() in
// src-tauri/src/sync.rs does: `node scripts/test-sync.js` compares the two.
(function (root) {
  const SEEN_MAX = 30;
  const empty = () => ({ walls: {}, subjects: {}, notes: {}, images: {}, gone: {} });
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function unionSeen(a, b, more, own) {
    const all = [...a, ...b, ...(more == null ? [] : [more])].filter((x) => x !== own);
    return [...new Set(all)].sort((x, y) => y - x).slice(0, SEEN_MAX);
  }

  /** [merged text, the version that lost although nobody had read it or null] */
  function mergeText(l, r) {
    const ls = l.seen || [], rs = r.seen || [];
    if (l.at === r.at) return [{ ...l, seen: unionSeen(ls, rs, null, l.at) }, null];
    const read = ls.includes(r.at) || rs.includes(l.at); // one was written over the other
    const [win, lose] = l.at > r.at ? [l, r] : [r, l];
    const inside = read || (win.body.includes(lose.body.trim()) && (!lose.title.trim() || win.title === lose.title));
    return [{ ...win, seen: unionSeen(win.seen || [], lose.seen || [], lose.at, win.at) }, inside ? null : lose];
  }

  // Copies made by a clash on two devices can have the same time but other
  // details: then any fixed rule does, as long as everyone uses it.
  const metaKey = (m) => [m.wall, m.subject ?? '', m.tags.join(','), m.pinned, m.done, m.deleted ?? 0].join('|');
  const laterMeta = (a, b) => (b.at > a.at || (b.at === a.at && metaKey(b) > metaKey(a)) ? b : a);
  const laterPlace = (a, b) => (b.at > a.at || (b.at === a.at && (b.position > a.position || (b.position === a.position && (b.lane ?? -1) > (a.lane ?? -1)))) ? b : a);

  /** Brings what another device has (`r`) into `l`, in place. */
  function merge(l, theirs) {
    const r = { ...empty(), ...theirs };
    for (const kind of ['walls', 'subjects', 'images']) {
      for (const [uid, x] of Object.entries(r[kind])) {
        if (!has(l[kind], uid) || l[kind][uid].at < x.at) l[kind][uid] = x;
      }
    }
    for (const [uid, b] of Object.entries(r.notes)) {
      const a = has(l.notes, uid) ? l.notes[uid] : null;
      if (!a) { l.notes[uid] = b; continue; }
      const [text, lost] = mergeText(a.text, b.text);
      const merged = {
        created: Math.min(a.created, b.created),
        updated: Math.max(a.updated, b.updated),
        text,
        meta: laterMeta(a.meta, b.meta),
        place: laterPlace(a.place, b.place),
      };
      if (lost) {
        // The same name on every device, so they all make the same note.
        const copy = `${uid}-${lost.at}`;
        if (!has(l.notes, copy) && !has(l.gone, copy) && !has(r.gone, copy)) {
          const at = lost.at;
          l.notes[copy] = {
            created: at,
            updated: at,
            text: { title: `${lost.title.trim()} (other version)`.trim(), body: lost.body, at, seen: [] },
            meta: { ...merged.meta, at, event: null },
            place: { ...merged.place, position: merged.place.position - 0.001, height: null, span: null, zoom: null, at },
          };
        }
      }
      l.notes[uid] = merged;
    }
    for (const [uid, at] of Object.entries(r.gone)) l.gone[uid] = Math.max(has(l.gone, uid) ? l.gone[uid] : at, at);
    // A record changed after it was deleted elsewhere comes back.
    for (const [uid, at] of Object.entries(l.gone)) {
      const n = l.notes[uid];
      const changed = (l.walls[uid] || l.subjects[uid] || l.images[uid])?.at ?? (n && Math.max(n.text.at, n.meta.at));
      if (changed > at) { delete l.gone[uid]; continue; }
      for (const kind of ['walls', 'subjects', 'notes', 'images']) delete l[kind][uid];
    }
    return l;
  }

  const api = { merge, empty, unionSeen };
  if (typeof module !== 'undefined') module.exports = api; else root.Merge = api;
})(this);
