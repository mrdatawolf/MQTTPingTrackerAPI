// Pure display helpers, unit-tested with node --test (test/format.test.js).

// "12s ago", "5m ago", "3h ago", "2d ago"; "never" for missing input.
export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// Until labels exist (../PLAN.md §5), UUIDs are all there is: show a short form.
export function shortId(id) {
  return typeof id === 'string' && id.length > 8 ? id.slice(0, 8) : String(id ?? '?');
}

// Offline devices first, then by id, so problems are at the top.
export function sortDevices(devices) {
  return [...devices].sort((a, b) =>
    Number(a.online) - Number(b.online) || String(a.deviceId).localeCompare(String(b.deviceId)));
}

// Worst first (red, yellow, unknown, green), then by id, so problems are at the top.
const STATE_ORDER = { red: 0, yellow: 1, unknown: 2, green: 3 };
export function sortChecks(checks) {
  return [...checks].sort((a, b) =>
    (STATE_ORDER[a.state] ?? 2) - (STATE_ORDER[b.state] ?? 2)
    || String(a.deviceId).localeCompare(String(b.deviceId))
    || String(a.targetId).localeCompare(String(b.targetId)));
}

const REASONS = { failed: 'no reply', slow: 'slow', 'no-data': 'no data', 'device-offline': 'agent offline' };

// "ed2bbabf / 9705590c: 12 ms" or "...: slow (640 ms), 2 misses".
export function describeCheck(check) {
  const name = `${shortId(check.deviceId)} / ${shortId(check.targetId)}`;
  const ms = typeof check.lastResult?.ms === 'number' ? `${check.lastResult.ms} ms` : null;
  if (check.state === 'green') return `${name}: ${ms ?? 'ok'}`;
  const reason = REASONS[check.reason] ?? check.reason ?? check.state;
  const detail = check.reason === 'slow' && ms ? `${reason} (${ms})` : reason;
  const misses = check.misses > 0 ? `, ${check.misses} miss${check.misses === 1 ? '' : 'es'}` : '';
  return `${name}: ${detail}${misses}`;
}
