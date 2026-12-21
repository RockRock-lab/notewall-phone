// The phone's notes: kept on the phone, so they open without a connection, and
// exchanged with the other devices through NoteWall's hidden folder in the
// person's Google Drive. See src-tauri/src/sync.rs for how that works.
const Sync = (() => {
  const CFG = window.NOTEWALL_CONFIG || {};
  const DRIVE = CFG.drive ?? 'https://www.googleapis.com';
  const SCOPE = 'openid email https://www.googleapis.com/auth/drive.appdata';
  const REDIRECT = new URL('./', location.href).href.split(/[?#]/)[0];

  /* ---- On the phone ---- */

  const open = new Promise((ok, bad) => {
    const r = indexedDB.open('notewall', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  async function kv(mode, act) {
    const db = await open;
    return new Promise((ok, bad) => {
      const t = db.transaction('kv', mode);
      const r = act(t.objectStore('kv'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => bad(t.error);
    });
  }

  const randomId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const fresh = () => ({
    device: randomId(),
    snap: Merge.empty(),
    published: {}, // note -> the text version others may have read
    read: {},      // Drive file -> when it was last changed, as already merged
    dirty: false,  // something here isn't in Drive yet
    account: null, // { sub, email }
    wall: null,
    lastSubject: {}, // wall -> subject of the note written last
    unsent: [],    // pictures added here that aren't in Drive yet
    lastOk: 0,     // when everything was last up to date
  });
  let data = fresh();
  let session = 0;    // goes up when the notes on the phone are replaced (signing out)
  let frozen = false; // NoteWall was opened in another tab or window, which has taken over

  async function load() { data = { ...fresh(), ...(await kv('readonly', (s) => s.get('data'))) }; }

  /** Keeps everything on the phone. Soon after typing (it's written whole), at
   *  once when `save` is called or the page is left. */
  let saveTimer = 0;
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 250); };
  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (frozen) return Promise.resolve();
    return kv('readwrite', (s) => s.put(data, 'data')).then(() => { status.storage = ''; }, (e) => {
      status.storage = `This phone couldn’t keep your last changes (${e?.name || 'storage error'}). Free up some space, and keep NoteWall open until they are sent.`;
      tell(false);
    });
  }
  const leaving = () => { if (saveTimer) save(); };
  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leaving(); });

  let listener = () => {};
  const status = { busy: false, error: '', needSignIn: false, offline: false, storage: '', get frozen() { return frozen; } };
  const tell = (changed) => listener(changed);

  /* ---- Google sign-in ---- */

  const token = () => {
    const t = JSON.parse(localStorage.getItem('nw-token') || 'null');
    return t && t.until > Date.now() ? t.value : null;
  };

  /** Leaves for Google's sign-in page, which comes back here. `quiet` asks
   *  Google to do it without showing anything, for a sign-in that ran out. */
  async function signIn(quiet = false) {
    if (CFG.pretend) { localStorage.setItem('nw-token', JSON.stringify({ value: 'pretend', until: Date.now() + 3.6e6 })); return afterSignIn(); }
    await save();
    const state = randomId() + randomId();
    localStorage.setItem('nw-state', state);
    localStorage.setItem('nw-asked', String(Date.now()));
    const q = new URLSearchParams({
      client_id: CFG.clientId, redirect_uri: REDIRECT, response_type: 'token', scope: SCOPE, state,
      include_granted_scopes: 'false',
    });
    if (quiet) q.set('prompt', 'none');
    if (data.account?.email) q.set('login_hint', data.account.email);
    location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  }

  /** Google's answer, when this page was opened by it. */
  function takeAnswer() {
    if (!location.hash) return null;
    const a = new URLSearchParams(location.hash.slice(1));
    if (!a.has('state')) return null;
    history.replaceState(null, '', REDIRECT);
    const ours = a.get('state') === localStorage.getItem('nw-state');
    localStorage.removeItem('nw-state');
    if (!ours) return { error: 'The sign-in didn’t match. Try again.' };
    if (a.get('error')) return { error: a.get('error') === 'access_denied' ? 'The sign-in was cancelled.' : '', needSignIn: true };
    if (!(a.get('scope') || '').includes('drive.appdata')) {
      return { error: 'NoteWall needs the Google Drive box ticked to reach your notes. Sign in again and tick it.', needSignIn: true };
    }
    localStorage.setItem('nw-token', JSON.stringify({
      value: a.get('access_token'), until: Date.now() + (Number(a.get('expires_in')) - 60) * 1000,
    }));
    return { ok: true };
  }

  async function afterSignIn() {
    const me = CFG.pretend ? { sub: 'pretend', email: 'you@example.com' } : await (await call('GET', '/oauth2/v3/userinfo')).json();
    if (data.account && data.account.sub !== me.sub) {
      const go = confirm(`This is another Google account. The notes of ${data.account.email} will be removed from this phone (they stay in that account).`
        + (data.dirty ? '\n\nSome changes made here haven’t been sent yet and would be lost.' : ''));
      if (!go) { localStorage.removeItem('nw-token'); status.needSignIn = true; tell(false); return; }
      await forget();
    }
    data.account = { sub: me.sub, email: me.email || '' };
    status.needSignIn = false;
    await save();
    tell(true);
    return now();
  }

  async function forget() {
    session++; // a sync under way stops
    data = fresh();
    files = [];
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    await save();
    await caches.delete('nw-pictures').catch(() => {});
  }

  async function signOut() {
    localStorage.removeItem('nw-token');
    await forget();
    tell(true);
  }

  /** A sign-in lasts an hour. Renewing it quietly leaves the page for a moment,
   *  so never while something is open or being written, and at most every 10 minutes. */
  function renew() {
    if (!navigator.onLine) { status.offline = true; tell(false); return; }
    if (document.querySelector('dialog[open]')) return; // tried again when it closes
    const asked = Number(localStorage.getItem('nw-asked') || 0);
    if (!status.needSignIn && Date.now() - asked > 10 * 60e3) signIn(true);
    else { status.needSignIn = true; tell(false); }
  }

  /* ---- Drive ---- */

  async function call(method, path, type, body) {
    const headers = { Authorization: `Bearer ${token()}` };
    if (type) headers['Content-Type'] = type;
    let r;
    const signal = AbortSignal.timeout?.(90e3); // a connection that hangs would hold up every later sync
    try { r = await fetch(DRIVE + path, { method, headers, body, signal, cache: 'no-store' }); }
    catch { throw Object.assign(new Error('No connection. Your changes are kept on this phone.'), { offline: true }); }
    if (r.status === 401) {
      localStorage.removeItem('nw-token');
      throw Object.assign(new Error('Sign in again to sync.'), { signIn: true });
    }
    if (!r.ok) {
      const why = await r.json().then((x) => x.error?.message).catch(() => '');
      throw Object.assign(new Error(`Google Drive answered with an error (${r.status}). ${why || ''}`), { status: r.status });
    }
    return r;
  }

  let files = []; // what's in the folder, from the last look

  async function list() {
    const out = [];
    let page = '';
    do {
      const v = await (await call('GET', `/drive/v3/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,modifiedTime)${page}`)).json();
      out.push(...v.files);
      page = v.nextPageToken ? `&pageToken=${encodeURIComponent(v.nextPageToken)}` : '';
    } while (page);
    return out;
  }

  function create(name, content, type = 'application/json') {
    const B = 'notewall-part-7f3a9c51';
    const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
    const body = new Blob([`--${B}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${B}\r\nContent-Type: ${type}\r\n\r\n`, content, `\r\n--${B}--`]);
    return call('POST', '/upload/drive/v3/files?uploadType=multipart&fields=id', `multipart/related; boundary=${B}`, body);
  }

  /** The text versions we hold count as published from here on. */
  function publish() {
    for (const [uid, n] of Object.entries(data.snap.notes)) {
      const was = data.published[uid];
      if (was === n.text.at) continue;
      if (was != null) n.text.seen = Merge.unionSeen(n.text.seen || [], [], was, n.text.at);
      data.published[uid] = n.text.at;
    }
  }

  async function round() {
    const me = `device-${data.device}.json`;
    const mine = session;
    // After each wait: signed out meanwhile, or taken over by another tab? Then stop here.
    const step = async (work) => {
      const r = await work;
      if (mine !== session || frozen) throw Object.assign(new Error('Stopped'), { stopped: true });
      return r;
    };
    files = await step(list());
    const changed = files.filter((f) => f.name.startsWith('device-') && f.name !== me && data.read[f.id] !== f.modifiedTime);
    const got = [];
    for (const f of changed) {
      try { got.push([f, await step(call('GET', `/drive/v3/files/${f.id}?alt=media`).then((r) => r.json()))]); }
      catch (e) { if (e.status !== 404) throw e; }
    }
    let news = false;
    if (got.length) {
      // No waiting from here to the end of the merge: nothing can be typed in between.
      publish();
      const before = JSON.stringify(data.snap);
      for (const [f, theirs] of got) {
        Merge.merge(data.snap, theirs);
        data.read[f.id] = f.modifiedTime;
      }
      for (const uid of Object.keys(data.published)) if (!data.snap.notes[uid]) delete data.published[uid];
      for (const [uid, n] of Object.entries(data.snap.notes)) data.published[uid] = n.text.at;
      news = JSON.stringify(data.snap) !== before;
    }
    // Pictures first, so no device hears of one it can't fetch.
    for (const uid of [...data.unsent]) {
      const i = data.snap.images[uid];
      if (i && !files.some((f) => f.name === `img-${uid}`)) {
        const kept = await step(caches.open('nw-pictures').then((c) => c.match(pictureKey(uid))));
        if (kept) await step(create(`img-${uid}`, await kept.blob(), i.mime));
        else { delete data.snap.images[uid]; data.snap.gone[uid] = Date.now(); news = true; } // the phone cleared it away
      }
      data.unsent = data.unsent.filter((x) => x !== uid);
    }
    const own = files.find((f) => f.name === me);
    if (data.dirty || !own) {
      publish();
      data.dirty = false;
      const text = JSON.stringify(data.snap);
      try {
        if (own) await step(call('PATCH', `/upload/drive/v3/files/${own.id}?uploadType=media&fields=id`, 'application/json', text));
        else await step(create(me, text));
      } catch (e) { if (mine === session) data.dirty = true; throw e; }
    }
    data.lastOk = Date.now();
    await save();
    return news;
  }

  let running = null, again = false, timer = 0;

  /** Syncs now; a call during one makes it run once more after. */
  function now() {
    clearTimeout(timer);
    if (frozen || !data.account) return Promise.resolve();
    if (running) { again = true; return running; }
    if (!token()) { renew(); return Promise.resolve(); }
    running = (async () => {
      status.busy = true;
      tell(false);
      let news = false, renewal = false;
      try {
        do { again = false; news = (await round()) || news; } while (again);
        status.error = '';
        status.needSignIn = status.offline = false;
      } catch (e) {
        again = false;
        status.offline = !!e.offline;
        renewal = !!e.signIn; // refused: renewed like one that ran out
        if (!e.signIn) status.error = e.offline || e.stopped ? '' : e.message; // no connection isn't a problem to solve
      }
      status.busy = false;
      running = null;
      tell(news);
      if (renewal) renew();
    })();
    return running;
  }

  /** After every change made here. */
  function changed() {
    data.dirty = true;
    saveSoon();
    clearTimeout(timer);
    timer = setTimeout(now, 1500);
    tell(false);
  }

  /* ---- Pictures ---- */

  const urls = new Map();
  const pictureKey = (uid) => `${REDIRECT}picture/${uid}`;

  /** Adds a picture to a note: kept on the phone now, sent with the next sync. */
  async function addPicture(note, blob, width, height) {
    const uid = randomId();
    await (await caches.open('nw-pictures')).put(pictureKey(uid), new Response(blob));
    urls.set(uid, URL.createObjectURL(blob));
    const at = Date.now();
    data.snap.images[uid] = { note, mime: blob.type, width, height, created: at, at };
    data.unsent.push(uid);
    changed();
    return uid;
  }

  /** Deletes records for good, on every device. */
  function remove(...uids) {
    for (const uid of uids) {
      const { walls, subjects, notes, images, gone } = data.snap;
      const n = notes[uid];
      const last = (walls[uid] || subjects[uid] || images[uid])?.at ?? (n ? Math.max(n.text.at, n.meta.at) : 0);
      for (const kind of [walls, subjects, notes, images]) delete kind[uid];
      gone[uid] = Math.max(Date.now(), last);
    }
    changed();
  }

  /** Pictures that no longer exist don't stay on the phone. */
  async function tidyPictures() {
    const kept = await caches.open('nw-pictures');
    for (const r of await kept.keys()) {
      if (!data.snap.images[r.url.split('/').pop()]) await kept.delete(r);
    }
  }

  async function picture(uid) {
    if (urls.has(uid)) return urls.get(uid);
    const kept = await caches.open('nw-pictures');
    const key = pictureKey(uid);
    let r = await kept.match(key);
    if (!r) {
      const f = files.find((x) => x.name === `img-${uid}`);
      if (!f || !token()) return null;
      const blob = await (await call('GET', `/drive/v3/files/${f.id}?alt=media`)).blob();
      r = new Response(new Blob([blob], { type: data.snap.images[uid]?.mime || 'image/png' }));
      await kept.put(key, r.clone());
    }
    const url = URL.createObjectURL(await r.blob());
    urls.set(uid, url);
    return url;
  }

  async function start(onChange) {
    listener = onChange;
    // One NoteWall at a time: two tabs (or the app and a tab) would each write
    // over what the other had changed. The one opened last takes over.
    if (navigator.locks) {
      await new Promise((ok) => {
        navigator.locks.request('notewall', { steal: true }, () => { ok(); return new Promise(() => {}); })
          .catch(() => { frozen = true; clearTimeout(timer); clearTimeout(saveTimer); tell(false); ok(); });
      });
    }
    await load();
    navigator.storage?.persist?.().catch(() => {}); // asks the phone not to clear the notes away
    const answer = takeAnswer();
    tell(true);
    if (answer?.ok) { await afterSignIn().catch((e) => { status.error = e.message; tell(false); }); return; }
    if (answer) { status.error = answer.error || ''; status.needSignIn = !!answer.needSignIn && !!data.account; tell(false); return; }
    if (!data.account) return;
    now().then(tidyPictures).catch(() => {});
  }

  // Keep up while the page is on screen. When the sign-in has run out, wait for
  // a quiet moment to renew it: nobody has touched the screen for a minute.
  let touched = Date.now();
  for (const type of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(type, () => { touched = Date.now(); }, { passive: true, capture: true });
  setInterval(() => {
    if (document.hidden || status.needSignIn) return;
    if (token() || Date.now() - touched > 60e3) now();
  }, 30e3);
  window.addEventListener('online', () => now());
  document.addEventListener('visibilitychange', () => { if (!status.needSignIn || token()) now(); });

  return {
    start, signIn, signOut, now, changed, picture, addPicture, remove, randomId, status, save,
    shown: (uid) => urls.get(uid), // a picture already loaded
    ready: !!CFG.clientId || !!CFG.pretend,
    get data() { return data; },
  };
})();
