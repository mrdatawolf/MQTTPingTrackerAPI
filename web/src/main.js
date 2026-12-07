import { registerSW } from 'virtual:pwa-register';
import {
  sortLocations, describeLocation, describeView, describeWatcher, shortLabel,
  watcherState, sortWatchers, viewsByWatcher,
} from './locations.js';
import { el, renderCard } from './cards.js';
import { legacyIgnores, clearLegacyIgnores } from './ignores.js';
import { setupPushControls } from './pushControls.js';
import { timeAgo } from './format.js';
import { setupTheme } from './theme.js';
import { setupHelp } from './help.js';
import { api, getJson, SignedOutError } from './api.js';
import { setupSignInPrompt } from './signInPrompt.js';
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
const signedIn = setupSignInPrompt({
  banner: document.getElementById('signin'),
  button: document.getElementById('signin-button'),
});
const open = new Set(); // cards the user has expanded, kept across refreshes
// A notification tap opens /?location=<id>: expand that one and scroll to it.
let focusId = new URLSearchParams(location.search).get('location');
if (focusId) open.add(focusId);

// Ignores live on the gateway (../PLAN.md §7b): shared by every phone, and
// they silence pushes. The gateway ends one when its location is green.
async function setIgnored(subjectId, ignored) {
  await api(`/api/ignores/${encodeURIComponent(subjectId)}`, { method: ignored ? 'PUT' : 'DELETE' });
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

// Colours come from the gateway (../PLAN.md §7b); this only paints them.
function renderLocation(l, now) {
  const ignoredAt = l.ignored;
  return renderCard({
    id: l.subjectId,
    label: l.label,
    tone: ignoredAt ? 'ignored' : l.state,
    detail: ignoredAt ? `${describeLocation(l)} · ${ignoredText(ignoredAt, now)}` : describeLocation(l),
    rows: l.views.map((v) => ({ tone: v.ignored ? 'ignored' : v.state, text: describeView(v, now) })),
    action: ignoreButton(l),
    openIds: open,
    className: l.subjectId === focusId ? 'highlight' : null,
  });
}

// A watching server: same card, its results across every location.
function renderWatcher(w, locations, now) {
  return renderCard({
    id: `watcher:${w.key}`,
    label: w.name,
    tone: watcherState(w),
    detail: describeWatcher(w, now),
    rows: viewsByWatcher(locations, w.key).map(({ location, view }) => ({
      tone: view.ignored ? 'ignored' : view.state,
      text: describeView(view, now, shortLabel(location)),
    })),
    openIds: open,
  });
}

function render({ locations, watchers }) {
  const now = Date.now();
  const sorted = sortLocations(locations);
  const watched = sorted.filter((l) => !l.ignored);
  const ignored = sorted.filter((l) => l.ignored);
  message.textContent = locations.length ? '' : 'No locations seen yet.';
  watcherList.replaceChildren(...sortWatchers(watchers).map((w) => renderWatcher(w, locations, now)));
  locationList.replaceChildren(...watched.map((l) => renderLocation(l, now)));
  ignoredList.replaceChildren(...ignored.map((l) => renderLocation(l, now)));
  ignoredHeading.hidden = ignored.length === 0;
  scrollToFocus();
}

// Once, after the deep-linked location first shows up.
function scrollToFocus() {
  if (!focusId) return;
  const target = document.querySelector(`li[data-card-id="${CSS.escape(focusId)}"]`);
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
    signedIn();
  } catch (err) {
    // Signed out: the sign-in prompt (signInPrompt.js) says so.
    message.textContent = err instanceof SignedOutError ? '' : `Can't reach the gateway (${err.message}).`;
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
