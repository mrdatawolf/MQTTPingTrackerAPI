// Alert engine (PLAN.md §7, fed by §7b location health). Pure: no timers,
// database or network. The caller passes the current locations and `at`,
// stores the actions it returns, then sends the pushes.
//
// Rules:
// - A location that is red opens an alert. connections.js already holds red
//   back for 3 minutes, which is the debounce.
// - The alert resolves ("back up") once the location has been green for
//   resolveHoldMs: the hysteresis, so a flapping link sends one pair of
//   notices instead of a stream. Yellow or unknown keeps it open.
// - An ignored location never opens one; ignoring it while open resolves it
//   quietly. An ignore ends when its location is green.
// - Nothing opens or resolves during startupGraceMs: retained results arrive
//   one watcher at a time after a restart, and the first one alone could
//   make a location look red.

export const DEFAULT_ALERT_SETTINGS = Object.freeze({
  resolveHoldMs: 2 * 60_000,
  startupGraceMs: 30_000,
});

const durationText = (ms) => {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  if (h < 48) return rest ? `${h} h ${rest} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
};

// What the phone shows. Both notices share a tag, so "back up" replaces the
// "down" notification instead of stacking under it.
export function notificationFor(action, at) {
  const { alert, location } = action;
  const name = alert.label ?? alert.subjectId;
  const base = { tag: `location-${alert.subjectId}`, url: `/?location=${encodeURIComponent(alert.subjectId)}` };
  if (action.type === 'open') {
    const seen = location?.watchersCounted ? `${location.watchersDown} of ${location.watchersCounted} watchers see it down.` : '';
    return { ...base, state: 'red', title: `${name} is down`, body: seen };
  }
  const was = durationText(at - Date.parse(alert.openedAt));
  return { ...base, state: 'green', title: `${name} is back up`, body: `It was down for ${was}.` };
}

export function createAlerts({ openAlerts = [], ignores = [], settings = {}, startedAt = Date.now() } = {}) {
  const s = { ...DEFAULT_ALERT_SETTINGS, ...settings };
  const open = new Map(openAlerts.map((a) => [a.subjectId, a])); // subjectId -> alert
  const ignored = new Map(ignores.map((i) => [i.subjectId, i])); // subjectId -> ignore

  // Returns what changed: { type: 'open' | 'resolve' | 'unignore', ... }.
  // Only 'open' and a 'resolve' with notify: true become pushes.
  function evaluate(locations, at = Date.now()) {
    if (at - startedAt < s.startupGraceMs) return [];
    const actions = [];
    for (const l of locations) {
      const alert = open.get(l.subjectId);
      const ignore = ignored.get(l.subjectId);

      if (ignore && l.state === 'green') {
        ignored.delete(l.subjectId);
        actions.push({ type: 'unignore', subjectId: l.subjectId });
      }

      if (alert) {
        const greenFor = l.state === 'green' && l.since ? at - Date.parse(l.since) : -1;
        if (ignore) {
          open.delete(l.subjectId);
          actions.push({ type: 'resolve', alert, location: l, reason: 'ignored', notify: false });
        } else if (greenFor >= s.resolveHoldMs) {
          open.delete(l.subjectId);
          actions.push({ type: 'resolve', alert, location: l, reason: 'recovered', notify: true });
        }
      } else if (l.state === 'red' && !ignore) {
        const next = { id: `${l.subjectId}@${at}`, subjectId: l.subjectId, label: l.label ?? null, openedAt: new Date(at).toISOString() };
        open.set(l.subjectId, next);
        actions.push({ type: 'open', alert: next, location: l, notify: true });
      }
    }
    return actions;
  }

  return {
    evaluate,
    ignore(subjectId, ignoredAt, ignoredBy = null) {
      const record = { subjectId, ignoredAt, ignoredBy };
      ignored.set(subjectId, record);
      return record;
    },
    unignore: (subjectId) => ignored.delete(subjectId),
    getIgnore: (subjectId) => ignored.get(subjectId) ?? null,
    listIgnores: () => [...ignored.values()],
    getOpen: (subjectId) => open.get(subjectId) ?? null,
    listOpen: () => [...open.values()],
  };
}
