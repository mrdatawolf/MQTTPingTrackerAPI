// Pure display helpers for /api/connections (../PLAN.md §7b). The gateway
// decides every colour; these only word and order what it sends.
import { timeAgo } from './format.js';

const ORDER = { red: 0, yellow: 1, unknown: 2, green: 3 };

// Worst first, then by name, so problems are at the top.
export function sortLocations(locations) {
  return [...locations].sort((a, b) =>
    (ORDER[a.state] ?? 2) - (ORDER[b.state] ?? 2) || String(a.label).localeCompare(String(b.label)));
}

const LOCATION_REASONS = {
  down: (l) => `down (${l.watchersDown} of ${l.watchersCounted} watchers)`,
  confirming: (l) => `${l.watchersDown} of ${l.watchersCounted} watchers see it down, confirming`,
  partial: (l) => `${l.watchersDown} of ${l.watchersCounted} watchers see it down`,
  'no-watchers': () => 'no watcher reporting',
};

export function describeLocation(l) {
  if (l.state === 'green') return `${l.watchersCounted} watcher${l.watchersCounted === 1 ? '' : 's'}, all up`;
  return LOCATION_REASONS[l.reason]?.(l) ?? l.state;
}

const IGNORED = {
  'no-heartbeat': 'ignored: watcher silent',
  'no-results': 'ignored: watcher not reporting',
  disagrees: 'ignored: watcher sees everything down',
  stale: 'ignored: no recent result',
};

// "from Vance: 82 ms" / "from STL: no reply, 3 misses (ignored: …)".
// A watcher's card names the location instead: who = "Vance Office".
export function describeView(v, now = Date.now(), who = `from ${v.watcher}`) {
  let text;
  if (v.reason === 'failed') text = `no reply, ${v.misses} miss${v.misses === 1 ? '' : 'es'}`;
  else if (v.reason === 'slow') text = `slow (${v.latencyMs} ms)`;
  else text = typeof v.latencyMs === 'number' ? `${v.latencyMs} ms` : 'up';
  const ignored = v.ignored ? ` (${IGNORED[v.ignored] ?? 'ignored'}, ${timeAgo(v.lastSeenAt, now)})` : '';
  return `${who}: ${text}${ignored}`;
}

const WATCHER_REASONS = {
  'no-heartbeat': (w, now) => `no heartbeat since ${timeAgo(w.lastHeartbeatAt, now)}`,
  'no-results': () => 'results stopped',
  disagrees: () => 'sees most locations down while others see them up',
};

// Watchers use the same colours as locations: a trusted one is green; one
// that stopped reporting is red; one that only disagrees with the others is
// yellow (it is still running, its answers just aren't believed).
export function watcherState(w) {
  if (w.trusted) return 'green';
  return w.reason === 'disagrees' ? 'yellow' : 'red';
}

export function sortWatchers(watchers) {
  return [...watchers].sort((a, b) =>
    ORDER[watcherState(a)] - ORDER[watcherState(b)] || String(a.name).localeCompare(String(b.name)));
}

// Every result one watcher reports, across all locations, worst first.
export function viewsByWatcher(locations, key) {
  return sortLocations(locations).flatMap((l) =>
    l.views.filter((v) => v.watcherKey === key).map((v) => ({ location: l.label, view: v })));
}

export function describeWatcher(w, now = Date.now()) {
  const n = `${w.locations} location${w.locations === 1 ? '' : 's'}`;
  if (w.trusted) return `OK, watching ${n}`;
  const why = WATCHER_REASONS[w.reason]?.(w, now) ?? w.reason;
  return `ignored, ${why}`;
}

// The card name: "Vance Office - Main gateway" → "Vance Office". The full
// label still shows when the card is open.
export function shortLabel(label) {
  const full = String(label ?? '');
  return full.split(' - ')[0].trim() || full;
}
