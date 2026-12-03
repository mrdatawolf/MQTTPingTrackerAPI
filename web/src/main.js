import { registerSW } from 'virtual:pwa-register';
import { sortLocations, describeLocation, describeView, describeWatcher } from './locations.js';
import { loadIgnores, saveIgnores, addIgnore, removeIgnore, pruneIgnores } from './ignores.js';
import { timeAgo } from './format.js';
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
let ignores = loadIgnores(localStorage);
let last = null; // last /api/connections response, to re-render after a click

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

function setIgnores(next) {
  ignores = next;
  saveIgnores(localStorage, ignores);
  if (last) render(last);
}

function ignoreButton(l) {
  const ignoredAt = ignores[l.subjectId];
  if (!ignoredAt && l.state === 'green') return null;
  const button = el('button', 'ignore', ignoredAt ? 'Stop ignoring' : "Ignore until it's back up");
  button.type = 'button';
  button.addEventListener('click', () =>
    setIgnores(ignoredAt ? removeIgnore(ignores, l.subjectId) : addIgnore(ignores, l.subjectId)));
  return button;
}

// Colours come from the gateway (../PLAN.md §7b); this only paints them.
function renderLocation(l, now) {
  const ignoredAt = ignores[l.subjectId];
  const li = el('li', ignoredAt ? 'ignored-location' : null);
  const details = el('details');
  details.open = open.has(l.subjectId);
  details.addEventListener('toggle', () => (details.open ? open.add(l.subjectId) : open.delete(l.subjectId)));
  const summary = el('summary', ignoredAt ? 'state-unknown' : `state-${l.state}`);
  const detail = ignoredAt ? `${describeLocation(l)} · ignored ${timeAgo(ignoredAt, now)}` : describeLocation(l);
  summary.append(el('span', 'name', l.label), el('span', 'detail', detail));
  const views = el('ul', 'views');
  views.append(...l.views.map((v) => el('li', v.ignored ? 'state-unknown ignored' : `state-${v.state}`, describeView(v, now))));
  details.append(summary, views);
  const button = ignoreButton(l);
  if (button) details.append(button);
  li.append(details);
  return li;
}

function render({ locations, watchers }) {
  const now = Date.now();
  const pruned = pruneIgnores(ignores, locations);
  if (pruned.cleared.length) {
    ignores = pruned.ignores;
    saveIgnores(localStorage, ignores);
  }
  const sorted = sortLocations(locations);
  const watched = sorted.filter((l) => !ignores[l.subjectId]);
  const ignored = sorted.filter((l) => ignores[l.subjectId]);
  message.textContent = locations.length ? '' : 'No locations seen yet.';
  locationList.replaceChildren(...watched.map((l) => renderLocation(l, now)));
  ignoredList.replaceChildren(...ignored.map((l) => renderLocation(l, now)));
  ignoredHeading.hidden = ignored.length === 0;
  watcherList.replaceChildren(...watchers.map((w) =>
    el('li', w.trusted ? 'state-green' : 'state-unknown', describeWatcher(w, now))));
}

async function refresh() {
  try {
    last = await getJson('/api/connections');
    render(last);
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
refresh();
setInterval(refresh, 5_000);
