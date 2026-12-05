import { shortLabel } from './locations.js';

// The card used for both watching servers and locations. Closed, it shows only
// the short name, coloured by state. Tapping it opens it to full width with
// a detail line, one row per result, and an optional button. DOM only; the
// wording comes from locations.js.

const STATE_WORDS = { green: 'up', yellow: 'warning', red: 'down', unknown: 'unknown', ignored: 'ignored' };

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// tone: green | yellow | red | unknown | ignored.
// rows: [{ tone, text }]. openIds: a Set kept across refreshes.
export function renderCard({ id, label, tone, detail, rows = [], action = null, openIds, className = null }) {
  const li = el('li', className);
  li.dataset.cardId = id;
  const details = el('details');
  details.open = openIds.has(id);
  details.addEventListener('toggle', () => (details.open ? openIds.add(id) : openIds.delete(id)));
  const summary = el('summary', `tone-${tone}`);
  summary.title = label;
  summary.append(
    el('span', 'name name-short', shortLabel(label)),
    el('span', 'name name-full', label),
    // The colour alone carries the state, so screen readers get it as a word.
    el('span', 'sr-only', `, ${STATE_WORDS[tone] ?? tone}`),
  );
  const list = el('ul', 'views');
  list.append(...rows.map((r) => el('li', r.tone === 'ignored' ? 'state-unknown ignored' : `state-${r.tone}`, r.text)));
  details.append(summary, el('p', 'detail', detail), list);
  if (action) details.append(action);
  li.append(details);
  return li;
}
