import { registerSW } from 'virtual:pwa-register';
import { sortLocations, describeLocation, describeView, describeWatcher, shortLabel } from './locations.js';
import { legacyIgnores, clearLegacyIgnores } from './ignores.js';
import { setupPushControls } from './pushControls.js';
import { timeAgo } from './format.js';
import { setupTheme } from './theme.js';
import { setupHelp } from './help.js';
import './style.css';

// Scaffold only: proves the build → gateway → same-origin /api path works.
// The real dashboard is web/TODO.md §4.

document.getElementById('env-badge').textContent = import.meta.env.DEV ? 'DEV' : `v${__APP_VERSION__}`;

const updateSW = registerSW({
  onNeedRefresh() {
    // TODO(web/TODO.md §6): a proper "new version" prompt.
    if (confirm('A new version is available. Reload now?')) updateSW(true);
  },
});

const locationList = document.getElementById('locations');
const watcherList = document.getElementById('watchers');
const ignoredList = document.getElementById('ignored');
const ignoredHeading = document.getElementById('ignored-heading');
const message = document.getElementById('message');
const latency = document.getElementById('latency');
const latencyValue = document.getElementById('latency-value');
const open = new Set(); // locations the user has expanded, kept across refreshes
// A notification tap opens /?location=<id>: expand that one and scroll to it.
let focusId = new URLSearchParams(location.search).get('location');
if (focusId) open.add(focusId);

async function getJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// Ignores live on the gateway (../PLAN.md §7b): shared by every phone, and
// they silence pushes. The gateway ends one when its location is green.
async function setIgnored(subjectId, ignored) {
  await fetch(`/api/ignores/${encodeURIComponent(subjectId)}`, { method: ignored ? 'PUT' : 'DELETE' });
}

function ignoreButton(l) {
  if (!l.ignored && l.state === 'green') return null;
  const button = el('button', 'ignore', l.ignored ? 'Stop ignoring' : "Ignore until it's back up");
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await setIgnored(l.subjectId, !l.ignored);
    } finally {
      refresh();
    }
  });
  return button;
}

function ignoredText(ignored, now) {
  const by = ignored.ignoredBy ? ` by ${ignored.ignoredBy}` : '';
  return `ignored ${timeAgo(ignored.ignoredAt, now)}${by}`;
}

const STATE_WORDS = { green: 'up', yellow: 'warning', red: 'down', unknown: 'unknown' };

// A small card showing only the short name, coloured by state. Tapping it
// opens it to full width with the details. Colours come from the gateway
// (../PLAN.md §7b); this only paints them.
function renderLocation(l, now) {
  const ignoredAt = l.ignored;
  const li = el('li', [ignoredAt && 'ignored-location', l.subjectId === focusId && 'highlight'].filter(Boolean).join(' ') || null);
  li.dataset.subjectId = l.subjectId;
  const details = el('details');
  details.open = open.has(l.subjectId);
  details.addEventListener('toggle', () => (details.open ? open.add(l.subjectId) : open.delete(l.subjectId)));
  const summary = el('summary', ignoredAt ? 'tone-ignored' : `tone-${l.state}`);
  summary.title = l.label;
  // The colour alone carries the state, so screen readers get it as a word.
  const stateWord = ignoredAt ? 'ignored' : STATE_WORDS[l.state] ?? l.state;
  summary.append(
    el('span', 'name name-short', shortLabel(l.label)),
    el('span', 'name name-full', l.label),
    el('span', 'sr-only', `, ${stateWord}`),
  );
  const detail = ignoredAt ? `${describeLocation(l)} · ${ignoredText(ignoredAt, now)}` : describeLocation(l);
  const views = el('ul', 'views');
  views.append(...l.views.map((v) => el('li', v.ignored ? 'state-unknown ignored' : `state-${v.state}`, describeView(v, now))));
  details.append(summary, el('p', 'detail', detail), views);
  const button = ignoreButton(l);
  if (button) details.append(button);
  li.append(details);
  return li;
}

function render({ locations, watchers }) {
  const now = Date.now();
  const sorted = sortLocations(locations);
  const watched = sorted.filter((l) => !l.ignored);
  const ignored = sorted.filter((l) => l.ignored);
  message.textContent = locations.length ? '' : 'No locations seen yet.';
  locationList.replaceChildren(...watched.map((l) => renderLocation(l, now)));
  ignoredList.replaceChildren(...ignored.map((l) => renderLocation(l, now)));
  ignoredHeading.hidden = ignored.length === 0;
  watcherList.replaceChildren(...watchers.map((w) =>
    el('li', w.trusted ? 'state-green' : 'state-unknown', describeWatcher(w, now))));
  scrollToFocus();
}

// Once, after the deep-linked location first shows up.
function scrollToFocus() {
  if (!focusId) return;
  const target = document.querySelector(`li[data-subject-id="${CSS.escape(focusId)}"]`);
  if (!target) return;
  target.scrollIntoView({ block: 'center' });
  history.replaceState(null, '', location.pathname);
  setTimeout(() => {
    focusId = null;
    target.classList.remove('highlight');
  }, 4_000);
}

// Hands this browser's old local ignore list to the gateway, once.
async function moveLegacyIgnores() {
  const ids = legacyIgnores(localStorage);
  if (!ids.length) return;
  try {
    await Promise.all(ids.map((id) => setIgnored(id, true)));
    clearLegacyIgnores(localStorage);
  } catch {
    // Kept for the next load.
  }
}

async function refresh() {
  try {
    render(await getJson('/api/connections'));
  } catch (err) {
    message.textContent = `Can't reach the gateway (${err.message}).`;
  }
}

function showLatency(ms) {
  latency.value = ms;
  latencyValue.textContent = ms;
}

async function loadSettings() {
  try {
    showLatency((await getJson('/api/settings')).latencyMs);
    latency.disabled = false;
  } catch {
    latencyValue.textContent = '?';
  }
}

latency.addEventListener('input', () => { latencyValue.textContent = latency.value; });
// Save on release, not on every step of the drag.
latency.addEventListener('change', async () => {
  try {
    const saved = await getJson('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ latencyMs: Number(latency.value) }),
    });
    showLatency(saved.latencyMs);
  } catch (err) {
    message.textContent = `Couldn't save the setting (${err.message}).`;
    loadSettings();
  }
});

loadSettings();
moveLegacyIgnores().then(refresh);
setInterval(refresh, 5_000);
setupPushControls({
  status: document.getElementById('push-status'),
  enable: document.getElementById('push-enable'),
  test: document.getElementById('push-test'),
  disable: document.getElementById('push-disable'),
  dev: import.meta.env.DEV,
});
setupTheme({ inputs: document.querySelectorAll('input[name="theme"]') });
setupHelp({
  open: document.getElementById('help-open'),
  dialog: document.getElementById('help'),
  close: document.getElementById('help-close'),
  body: document.getElementById('help-body'),
});
