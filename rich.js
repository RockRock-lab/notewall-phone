// Bold, italic, links and checklists, edited as they look. A note is still plain
// text: **bold**, *italic*, [word](address), and "- [ ] " / "- [x] " in front
// of a checklist line. Shared by the board, the quick-note popup and the phone.
const Rich = (() => {
  const CHECK = /^- \[( |x|X)\] ?/;
  // Stars only count when they hug words, so "5*3*2" stays as typed.
  const INLINE = /\[([^\[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+)\)|(?<![\w*])\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*(?![\w*])|\*\*(?=[^\s*])(.+?)(?<=[^\s*])\*\*|(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?![\w*])/i;

  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** One line of a note's text as HTML. */
  function inline(text) {
    const m = INLINE.exec(text);
    if (!m) return esc(text);
    const [all, word, url, both, bold, italic] = m;
    const inner = url ? `<a href="${esc(url)}" title="${esc(url)}">${inline(word)}</a>`
      : both != null ? `<b><i>${inline(both)}</i></b>`
      : bold != null ? `<b>${inline(bold)}</b>`
      : `<i>${inline(italic)}</i>`;
    return esc(text.slice(0, m.index)) + inner + inline(text.slice(m.index + all.length));
  }

  const lineHtml = (line) => {
    const m = CHECK.exec(line);
    const text = m ? line.slice(m[0].length) : line;
    const cls = m ? ` class="ck${m[1] === ' ' ? '' : ' on'}"` : '';
    return `<div${cls}>${inline(text) || '<br>'}</div>`;
  };
  const toHtml = (text) => text.replace(/\r\n/g, '\n').split('\n').map(lineHtml).join('');

  /* ---- From the screen back to text ---- */

  const BLOCK = /^(DIV|P|LI|UL|OL|H[1-6])$/;

  function read(root) {
    const lines = [];
    let line = null;
    const start = (check) => { line = { check, runs: [] }; lines.push(line); };
    const walk = (node, style) => {
      if (node.nodeType === 3) {
        if (!node.data) return;
        if (!line) start('');
        const text = node.data.replace(/\u00a0/g, ' ');
        const last = line.runs[line.runs.length - 1];
        if (last && last.b === style.b && last.i === style.i && last.url === style.url) last.text += text;
        else line.runs.push({ ...style, text });
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.tagName === 'BR') {
        if (node.nextSibling) start(line?.check || '');
        else if (!line) start('');
        return;
      }
      const block = BLOCK.test(node.tagName);
      if (block) start(node.classList.contains('ck') ? (node.classList.contains('on') ? '- [x] ' : '- [ ] ') : '');
      const weight = node.style.fontWeight;
      const next = {
        b: /^(B|STRONG)$/.test(node.tagName) || weight === 'bold' || Number(weight) >= 600 ? true : weight ? false : style.b,
        i: /^(I|EM)$/.test(node.tagName) || node.style.fontStyle === 'italic' ? true : node.style.fontStyle === 'normal' ? false : style.i,
        url: node.tagName === 'A' ? node.getAttribute('href') : style.url,
      };
      node.childNodes.forEach((c) => walk(c, next));
      if (block) line = null;
    };
    root.childNodes.forEach((c) => walk(c, { b: false, i: false, url: null }));
    return lines;
  }

  function runText({ text, b, i, url }) {
    const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (!core) return text;
    let out = url && /^(https?:\/\/|mailto:)/i.test(url) ? `[${core.replace(/[[\]]/g, '')}](${url.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')})` : core;
    const stars = (b ? '**' : '') + (i ? '*' : '');
    out = stars + out + stars;
    return before + out + after;
  }

  const serialize = (root) => read(root).map((l) => l.check + l.runs.map(runText).join('')).join('\n');

  /* ---- Text helpers ---- */

  /** The words only, for searching and for telling whether a note is empty. */
  function plain(text) {
    const d = document.createElement('div');
    d.innerHTML = toHtml(text || '');
    return [...d.children].map((l) => l.textContent).join('\n');
  }

  const isList = (text) => {
    const lines = (text || '').split('\n').filter((l) => l.trim());
    return lines.length > 0 && lines.every((l) => CHECK.test(l));
  };

  /** Turns every line into a checklist line, or a checklist back into lines. */
  function toggleList(text) {
    if (!text.trim()) return '- [ ] ';
    if (isList(text)) return text.split('\n').map((l) => l.replace(CHECK, '')).join('\n');
    return text.split('\n').map((l) => (l.trim() && !CHECK.test(l) ? `- [ ] ${l.replace(/^\s*(?:[-•*]\s+)/, '')}` : l)).join('\n');
  }

  /** The words as sent to another app: boxes as ☐ and ☑, links written out. */
  const toText = (text) => (text || '').split('\n').map((l) => {
      const m = CHECK.exec(l);
      const words = plain(m ? l.slice(m[0].length) : l);
      const links = [...l.matchAll(/\[[^\[\]\n]+\]\(((?:https?:\/\/|mailto:)[^\s()]+)\)/gi)].map((x) => x[1]);
      return (m ? (m[1] === ' ' ? '☐ ' : '☑ ') : '') + words + (links.length ? ` (${links.join(' ')})` : '');
  }).join('\n');

  async function copy(text) {
    const lines = (text || '').split('\n');
    const plainText = toText(text);
    const html = lines.map((l) => {
      const m = CHECK.exec(l);
      const body = inline(m ? l.slice(m[0].length) : l);
      return m ? `${m[1] === ' ' ? '☐' : '☑ <s>'} ${body}${m[1] === ' ' ? '' : '</s>'}` : body;
    }).join('<br>');
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([plainText], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }),
    })]);
  }

  /* ---- The editor ---- */

  /** Shows `text` in `el` without making it editable (the phone's cards). */
  function render(el, text) {
    el.classList.add('rich');
    el.innerHTML = toHtml(text);
    return el;
  }

  /** The line of `root` that `node` is in. */
  function lineOf(root, node) {
    while (node && node.parentNode !== root) node = node.parentNode;
    return node;
  }

  /** Characters before (node, offset), counting one for each line break. */
  function offsetOf(root, node, offset) {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, offset);
    const line = node === root ? null : lineOf(root, node);
    let n = 0;
    for (const child of root.childNodes) {
      if (child === line) {
        range.setStart(child, 0);
        return n + range.toString().length;
      }
      if (node === root && [...root.childNodes].indexOf(child) >= offset) break;
      n += child.textContent.length + 1;
    }
    return Math.max(0, n - 1);
  }

  function placeAt(root, n) {
    for (const line of root.childNodes) {
      const length = line.textContent.length;
      if (n <= length) {
        const it = document.createNodeIterator(line, NodeFilter.SHOW_TEXT);
        for (let t = it.nextNode(); t; t = it.nextNode()) {
          if (n <= t.length) return [t, n];
          n -= t.length;
        }
        return [line, 0];
      }
      n -= length + 1;
    }
    return [root, root.childNodes.length];
  }

  /** Makes `el` an editor that behaves like a text field: it has .value, the
   *  selection and "input" events. `multiline` false = one line (a title).
   *  `onToggle(change)` is called when a box is ticked. */
  function make(el, { multiline = true, placeholder = '', disabled = false, onToggle, onLink, bullets = false } = {}) {
    el.classList.add('rich', multiline ? 'multi' : 'single');
    el.contentEditable = disabled ? 'false' : 'true';
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-multiline', String(multiline));
    el.setAttribute('aria-label', placeholder);
    el.dataset.placeholder = placeholder;
    const paintEmpty = () => el.toggleAttribute('data-empty', !el.textContent && el.childNodes.length <= 1 && !el.querySelector('.ck'));
    const changed = () => el.dispatchEvent(new Event('input', { bubbles: true }));

    const selection = () => {
      const s = window.getSelection();
      return s.rangeCount && el.contains(s.anchorNode) && el.contains(s.focusNode) ? s : null;
    };
    const at = (end) => {
      const s = selection();
      if (!s) return el.value.length;
      const r = s.getRangeAt(0);
      return offsetOf(el, end ? r.endContainer : r.startContainer, end ? r.endOffset : r.startOffset);
    };
    Object.defineProperties(el, {
      value: {
        configurable: true,
        get: () => serialize(el),
        set: (v) => { el.innerHTML = toHtml(multiline ? String(v) : String(v).replace(/\n/g, ' ')); paintEmpty(); },
      },
      selectionStart: { configurable: true, get: () => at(false) },
      selectionEnd: { configurable: true, get: () => at(true) },
    });
    el.setSelectionRange = (a, b) => window.getSelection().setBaseAndExtent(...placeAt(el, a), ...placeAt(el, b));
    el.value = '';

    el.addEventListener('focus', () => {
      document.execCommand('defaultParagraphSeparator', false, 'div');
      document.execCommand('styleWithCSS', false, 'false');
    });

    const caretLine = () => { const s = selection(); return s && lineOf(el, s.anchorNode); };

    el.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'b' || key === 'i' || key === 'u')) {
        e.preventDefault();
        if (key !== 'u') document.execCommand(key === 'b' ? 'bold' : 'italic'); // there's no underline
        return;
      }
      if (e.key !== 'Backspace') return;
      const s = selection();
      const line = caretLine();
      // At the start of a checklist line: take the box away, keep the words.
      if (s?.isCollapsed && line?.classList?.contains('ck') && offsetOf(line.parentNode, s.anchorNode, s.anchorOffset) === offsetOf(el, line, 0)) {
        e.preventDefault();
        line.removeAttribute('class');
        changed();
      }
    });

    el.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'insertLineBreak') {
        e.preventDefault();
        if (multiline) document.execCommand('insertParagraph');
      } else if (e.inputType === 'insertParagraph') {
        const line = caretLine();
        const item = bullets && multiline && !line?.classList?.contains('ck') && /^([-*•]|(\d{1,3})([.)]))(\s+)/.exec(line?.textContent || '');
        if (item) {
          // Go on with the list; Enter on an empty item ends it.
          e.preventDefault();
          if (line.textContent.length === item[0].length) {
            line.innerHTML = '<br>';
            window.getSelection().collapse(line, 0);
            changed();
          } else {
            document.execCommand('insertParagraph');
            document.execCommand('insertText', false, item[2] ? `${Number(item[2]) + 1}${item[3]}${item[4]}` : item[0]);
          }
          return;
        }
        if (!multiline) e.preventDefault();
        else if (line?.classList?.contains('ck') && !line.textContent) {
          e.preventDefault(); // Enter on an empty box ends the list
          line.removeAttribute('class');
          changed();
        }
      } else if (e.inputType.startsWith('format') && !/^format(Bold|Italic)$/.test(e.inputType)) {
        e.preventDefault();
      }
    });

    el.addEventListener('input', (e) => {
      // A new line in a checklist starts unticked.
      if (e.inputType === 'insertParagraph') {
        const line = caretLine();
        const before = line?.previousSibling;
        if (line?.classList?.contains('ck')) {
          (line.textContent && before && !before.textContent ? before : line).classList.remove('on');
        }
      }
      paintEmpty();
    });

    el.addEventListener('paste', (e) => {
      const data = e.clipboardData;
      const text = typeof Links !== 'undefined' ? Links.fromClipboard(data) : data?.getData('text/plain') || '';
      if (!text) return; // a picture: left to whoever takes those
      e.preventDefault();
      const lines = multiline ? text.replace(/\r\n/g, '\n').split('\n') : [text.replace(/\s*[\r\n]+\s*/g, ' ')];
      lines.forEach((line, i) => {
        if (i) document.execCommand('insertParagraph');
        const inCheck = caretLine()?.classList?.contains('ck');
        const words = inCheck ? line.replace(CHECK, '') : line;
        if (words) document.execCommand('insertHTML', false, inline(words).replace(/  /g, ' &nbsp;'));
      });
    });

    el.addEventListener('drop', (e) => { if (e.dataTransfer?.types.includes('text/html')) e.preventDefault(); });

    // Ticking a box: a click in the margin of its line, where the box is drawn.
    const boxAt = (e) => {
      const line = e.target.closest?.('.ck');
      if (!line || !el.contains(line)) return null;
      const r = line.getBoundingClientRect();
      const scale = r.width / (line.offsetWidth || r.width || 1);
      return e.clientX - r.left < parseFloat(getComputedStyle(line).paddingLeft) * scale ? line : null;
    };
    el.addEventListener('mousedown', (e) => { if (boxAt(e)) e.preventDefault(); });
    el.addEventListener('click', (e) => {
      const line = boxAt(e);
      if (line) {
        e.stopPropagation();
        if (disabled) return;
        const change = () => { line.classList.toggle('on'); changed(); };
        if (onToggle) onToggle(change); else change();
        return;
      }
      const a = e.target.closest?.('a');
      if (a && el.contains(a)) {
        e.preventDefault();
        e.stopPropagation();
        onLink?.(a.getAttribute('href'));
      }
    });
    return el;
  }

  return { make, render, plain, toText, isList, toggleList, copy };
})();
