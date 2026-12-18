// Links on words. A note is plain text, so a pasted link is kept in it as
// [word](address); the card shows the word as a link until you edit the note.
const Links = (() => {
  const RE = /\[([^\[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+)\)/gi;

  const has = (text) => { RE.lastIndex = 0; const found = RE.test(text); RE.lastIndex = 0; return found; };

  /** The text cut into { raw (start in the text), text, url? } pieces. */
  function parts(text) {
    const out = [];
    let at = 0;
    for (const m of text.matchAll(RE)) {
      if (m.index > at) out.push({ raw: at, text: text.slice(at, m.index) });
      out.push({ raw: m.index + 1, text: m[1], url: m[2] });
      at = m.index + m[0].length;
    }
    if (at < text.length) out.push({ raw: at, text: text.slice(at) });
    return out;
  }

  /** What a paste should put in a note: its plain text, with the links of its
   *  HTML version kept on their words. */
  function fromClipboard(data) {
    let plain = (data?.getData('text/plain') || '').replace(/\r\n/g, '\n');
    const html = data?.getData('text/html') || '';
    if (!/<a\s/i.test(html)) return plain;
    let out = '';
    let at = 0; // how far into the plain text we are
    const missed = [];
    for (const a of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')) {
      const href = a.getAttribute('href').trim();
      if (!/^(https?:\/\/|mailto:)/i.test(href)) continue;
      const url = href.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
      const words = a.textContent.split(/\s+/).filter(Boolean);
      if (!words.length) continue; // a linked picture
      const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
      re.lastIndex = at;
      const m = re.exec(plain);
      const shown = words.join(' ').replace(/\[/g, '(').replace(/\]/g, ')');
      // The address itself, written out: it's already there.
      const bare = (s) => s.replace(/^(https?:\/\/|mailto:)/i, '').replace(/\/+$/, '');
      if (bare(shown) === bare(href)) { if (m) { out += plain.slice(at, re.lastIndex); at = re.lastIndex; } continue; }
      if (!m) { missed.push(`[${shown}](${url})`); continue; }
      out += plain.slice(at, m.index) + `[${shown}](${url})`;
      at = re.lastIndex;
    }
    out += plain.slice(at);
    return missed.length ? [out, ...missed].filter(Boolean).join('\n') : out;
  }

  /** In a textarea's paste event: insert the text with its links, if it has any. */
  function pasteInto(e) {
    const data = e.clipboardData;
    const plain = (data?.getData('text/plain') || '').replace(/\r\n/g, '\n');
    const text = fromClipboard(data);
    if (text === plain) return; // nothing to keep: paste as usual
    e.preventDefault();
    document.execCommand('insertText', false, text); // keeps Ctrl+Z
  }

  /** Copies note text so that its links are links wherever it's pasted. */
  async function copy(text) {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const all = parts(text);
    const plain = all.map((p) => (p.url ? `${p.text} (${p.url})` : p.text)).join('');
    const html = all.map((p) => (p.url ? `<a href="${esc(p.url)}">${esc(p.text)}</a>` : esc(p.text))).join('').replace(/\n/g, '<br>');
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([plain], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }),
    })]);
  }

  return { has, parts, fromClipboard, pasteInto, copy };
})();
