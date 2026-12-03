import { registerSW } from 'virtual:pwa-register';
import { timeAgo, shortId, sortDevices, sortChecks, describeCheck } from './format.js';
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

const list = document.getElementById('devices');
const checkList = document.getElementById('checks');
const message = document.getElementById('message');
const latency = document.getElementById('latency');
const latencyValue = document.getElementById('latency-value');

async function getJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Colours come from the gateway (../PLAN.md §7a); this only paints them.
function renderChecks(checks) {
  checkList.replaceChildren(...sortChecks(checks).map((c) => {
    const li = document.createElement('li');
    li.className = `state-${c.state}`;
    li.textContent = describeCheck(c);
    return li;
  }));
}

async function refresh() {
  try {
    const [devicesRaw, checks] = await Promise.all([getJson('/api/devices'), getJson('/api/checks')]);
    const devices = sortDevices(devicesRaw);
    message.textContent = devices.length ? '' : 'No devices seen yet.';
    renderChecks(checks);
    list.replaceChildren(...devices.map((d) => {
      const li = document.createElement('li');
      li.className = d.online ? 'online' : 'offline';
      li.textContent = `${d.online ? '●' : '○'} ${shortId(d.deviceId)} — ${d.online ? 'online' : 'offline'}, updated ${timeAgo(d.receivedAt)}`;
      return li;
    }));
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
