// The choices made in Settings on this phone, and the look. Loaded first, so the
// page never shows in the wrong colours.
const Prefs = (() => {
  const DEFAULTS = {
    theme: 'auto',    // auto | light | dark
    text: 'm',        // s | m | l | xl
    sort: 'board',    // board | changed | created | title
    preview: 'medium', // short | medium | full
    done: 'place',    // place | end | hide
    group: true,      // All notes: under their subjects
    start: 'last',    // a new note's subject: last | none
  };
  let all;
  try { all = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('nw-prefs') || '{}') }; } catch { all = { ...DEFAULTS }; }
  const night = window.matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    const dark = all.theme === 'dark' || (all.theme !== 'light' && night.matches);
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.text = all.text;
    root.dataset.preview = all.preview;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111317' : '#f4f5f7');
  }
  apply();
  night.addEventListener?.('change', apply);
  return {
    get: (k) => all[k],
    set(k, v) { all[k] = v; localStorage.setItem('nw-prefs', JSON.stringify(all)); apply(); },
  };
})();
