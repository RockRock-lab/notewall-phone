'use strict';

/* The rainbow swatch after the set colours: it opens a picker with every
   colour (a square, a hue bar, R G B and the # code). Shared with the phone. */
const ColorPick = (() => {
  const el = (tag, cls, attrs = {}) => {
    const e = document.createElement(tag);
    e.className = cls;
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  function toHsv([r, g, b]) {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, max ? d / max : 0, max / 255];
  }
  function fromHsv(h, s, v) {
    const f = (n) => { const k = (n + h / 60) % 6; return 255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))); };
    return [f(5), f(3), f(1)];
  }

  let open = null; // the panel on screen
  function close() {
    open?.remove();
    open = null;
  }

  function show(button, color, pick) {
    close();
    let [h, s, v] = toHsv(toRgb(/^#[0-9a-f]{6}$/i.test(color) ? color : '#3e63dd'));
    const panel = el('div', 'cp', { role: 'dialog', 'aria-label': 'Any colour' });
    const square = el('div', 'cp-square'), dot = el('i', 'cp-dot'), hue = el('div', 'cp-hue'), bar = el('i', 'cp-bar'), now = el('i', 'cp-now');
    square.append(dot);
    hue.append(bar);
    const field = (label, attrs) => {
      const row = el('label', 'cp-field');
      const input = el('input', '', { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': label, ...attrs });
      row.append(label, input);
      return { row, input };
    };
    const rgb = ['R', 'G', 'B'].map((l) => field(l, { inputmode: 'numeric', maxlength: 3 }));
    const hex = field('#', { maxlength: 7 });
    const left = el('div', 'cp-left'), right = el('div', 'cp-right'), foot = el('div', 'cp-foot');
    foot.append(hue, now);
    left.append(square, foot);
    right.append(...rgb.map((f) => f.row), hex.row);
    panel.append(left, right);

    /** Shows the colour; `from` is the box being typed in, left as it is. */
    function paint(from) {
      const c = fromHsv(h, s, v), code = toHex(c);
      square.style.backgroundColor = toHex(fromHsv(h, 1, 1));
      dot.style.left = `${s * 100}%`;
      dot.style.top = `${(1 - v) * 100}%`;
      bar.style.left = `${h / 3.6}%`;
      now.style.background = code;
      rgb.forEach((f, i) => { if (f.input !== from) f.input.value = Math.round(c[i]); });
      if (hex.input !== from) hex.input.value = code.slice(1);
      return code;
    }
    const set = (from) => pick(paint(from));
    function drag(area, move) {
      area.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        area.setPointerCapture(e.pointerId);
        const go = (ev) => {
          const r = area.getBoundingClientRect();
          move(clamp((ev.clientX - r.left) / r.width, 1), clamp((ev.clientY - r.top) / r.height, 1));
          set();
        };
        go(e);
        area.onpointermove = go;
        area.onpointerup = area.onpointercancel = () => { area.onpointermove = null; };
      });
    }
    drag(square, (x, y) => { s = x; v = 1 - y; });
    drag(hue, (x) => { h = x * 359.9; });
    rgb.forEach((f) => f.input.addEventListener('input', () => {
      [h, s, v] = toHsv(rgb.map((x) => clamp(Number(x.input.value) || 0, 255)));
      set(f.input);
    }));
    hex.input.addEventListener('input', () => {
      const code = hex.input.value.trim().replace(/^#/, '');
      if (!/^[0-9a-f]{6}$/i.test(code)) return;
      [h, s, v] = toHsv(toRgb(`#${code}`));
      set(hex.input);
    });
    // Enter is done with the picker, not with the form behind it.
    panel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); close(); } });

    // Inside the dialog it belongs to, which would otherwise cover it.
    const host = button.closest('dialog') || document.body;
    const r = button.getBoundingClientRect();
    panel.style.left = panel.style.top = '0px';
    host.append(panel);
    const zero = panel.getBoundingClientRect(); // where 0,0 is in there
    const below = r.bottom + 8 + zero.height <= innerHeight;
    const x = Math.max(6, Math.min(r.right - zero.width, innerWidth - zero.width - 6));
    const y = Math.max(6, Math.min(below ? r.bottom + 8 : r.top - zero.height - 8, innerHeight - zero.height - 6));
    panel.style.left = `${x - zero.left}px`;
    panel.style.top = `${y - zero.top}px`;
    host.addEventListener('close', close, { once: true });
    open = panel;
    paint();
  }

  document.addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target) && !e.target.closest('.swatch-any')) close(); }, true);
  window.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);

  /** The rainbow swatch. `now` is the colour chosen; `palette` the set ones. */
  function swatch(now, palette, pick) {
    const own = !palette.includes(now);
    const b = el('button', `swatch swatch-any${own ? ' selected own' : ''}`, { type: 'button', title: 'Any colour', 'aria-label': 'Any colour', 'aria-pressed': String(own) });
    if (own) b.style.setProperty('--c', now);
    let color = now;
    b.addEventListener('click', () => {
      if (open) return close();
      show(b, color, (c) => { color = c; pick(c); });
    });
    return b;
  }

  return { swatch, close };
})();
