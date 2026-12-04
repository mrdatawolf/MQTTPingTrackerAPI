// A small Markdown-to-HTML renderer for the in-app help (README.md). It
// covers what that file uses: headings, paragraphs, nested lists, fenced
// code, `code`, **bold** and [links](url). Everything else is plain text.
// All text is HTML-escaped, and a link is only emitted for http(s)/mailto
// URLs, so the output is safe to assign to innerHTML.

const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^```/;
const ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const SAFE_URL = /^(https?:|mailto:)/i;

export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Relative links in the README point at files in the repo; send them to
// the repo on GitHub. Links outside it (../, /, #anchors) become text.
export function repoLinks(base) {
  return (url) => {
    if (SAFE_URL.test(url)) return url;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(\.\.\/|\/|#)/.test(url)) return null;
    return base + url.replace(/^\.\//, '');
  };
}

function inline(text, resolveLink) {
  const tokens = [];
  const hold = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  let s = text
    .replace(/`([^`]+)`/g, (_, code) => hold(`<code>${escapeHtml(code)}</code>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const href = resolveLink(url);
      const text = inline(label, () => null);
      return hold(href && SAFE_URL.test(href)
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${text}</a>`
        : text);
    });
  s = escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => tokens[n]);
}

function parseList(lines) {
  const root = { indent: -1, children: [] };
  const stack = [root];
  for (const line of lines) {
    const m = ITEM.exec(line);
    if (!m) {
      const last = stack.at(-1);
      if (last !== root) last.text += ` ${line.trim()}`;
      continue;
    }
    const indent = m[1].length;
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const item = { indent, ordered: /\d/.test(m[2]), text: m[3], children: [] };
    stack.at(-1).children.push(item);
    stack.push(item);
  }
  return root.children;
}

function renderList(items, resolveLink) {
  const tag = items[0].ordered ? 'ol' : 'ul';
  const lis = items.map((item) => {
    const nested = item.children.length ? renderList(item.children, resolveLink) : '';
    return `<li>${inline(item.text, resolveLink)}${nested}</li>`;
  });
  return `<${tag}>${lis.join('')}</${tag}>`;
}

const startsBlock = (line) => HEADING.test(line) || FENCE.test(line) || ITEM.test(line);

export function renderMarkdown(source, { resolveLink = () => null } = {}) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (FENCE.test(line)) {
      const code = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
    } else if (HEADING.test(line)) {
      const [, hashes, text] = HEADING.exec(line);
      out.push(`<h${hashes.length}>${inline(text, resolveLink)}</h${hashes.length}>`);
      i++;
    } else if (ITEM.test(line)) {
      const block = [];
      while (i < lines.length && lines[i].trim() && !HEADING.test(lines[i]) && !FENCE.test(lines[i])) block.push(lines[i++]);
      out.push(renderList(parseList(block), resolveLink));
    } else {
      const block = [];
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) block.push(lines[i++].trim());
      out.push(`<p>${inline(block.join(' '), resolveLink)}</p>`);
    }
  }
  return out.join('\n');
}
