// Location health from BiztechMQTTServerFrameWork connection tests (PLAN.md
// §7b). Several watching servers ping each location; this decides one colour
// per location while ignoring watchers that are themselves in trouble. Pure:
// no timers or I/O. The caller passes `at` (ms) and calls tick() on a timer.
//
// 1. Each view (one watcher's check of one location) counts consecutive
//    misses, as in health.js. A view is "down" at redAfter misses.
// 2. A watcher is ignored if its heartbeat is stale, its results stopped, or
//    it sees most of its locations down while other watchers see them up.
// 3. A location, from the trusted, fresh views only: down share ≥ downShare
//    is red once that has held for redHoldMs (yellow until then); some down
//    is yellow; none is green; no trusted view is unknown.
import { stateFor } from './health.js';

export const DEFAULT_CONNECTION_SETTINGS = Object.freeze({
  latencyMs: 500,
  yellowAfter: 1,
  redAfter: 2,
  staleFactor: 2, // a view with no result within staleFactor × its interval is ignored
  // Heartbeats come every minute, so 2.5 min allows one late beat. Must stay
  // below redHoldMs: a dying watcher's last heartbeat can land together with
  // its last failing result, and it has to be ruled out before that turns red.
  heartbeatStaleMs: 150_000,
  redHoldMs: 3 * 60_000,
  downShare: 0.5,
});

// Framework icmp/tcp result: { available, latencyMs, ... }.
export function evaluateReachability(data, { latencyMs }) {
  if (!data || data.available !== true) return { pass: false, reason: 'failed' };
  if (typeof data.latencyMs === 'number' && data.latencyMs > latencyMs) return { pass: false, reason: 'slow' };
  return { pass: true, reason: null };
}

// "Grayson Fiber (from Vance)" -> "Vance"; else "grayson_fiber_from_vance" -> "vance".
export function watcherNameFrom(label, checkId) {
  const m = /\(from ([^)]+)\)/i.exec(label ?? '');
  if (m) return m[1].trim();
  const id = checkId ?? '';
  const i = id.lastIndexOf('_from_');
  return i >= 0 ? id.slice(i + '_from_'.length) : null;
}

// A payload's own timestamp, so retained messages aren't mistaken for fresh
// ones at startup. Falls back to arrival time if missing or in the future.
function timeOf(iso, at) {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= at ? t : at;
}

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = null;
  for (const [v, n] of counts) if (best === null || n > counts.get(best)) best = v;
  return best;
}

export function createConnections(initialSettings = {}) {
  let settings = { ...DEFAULT_CONNECTION_SETTINGS, ...initialSettings };
  const views = new Map(); // "subjectId|watcherKey|checkId" -> view
  const watchers = new Map(); // watcherKey -> { projectId, systemId, lastHeartbeat }
  const subjects = new Map(); // subjectId -> location record
  let verdicts = new Map(); // watcherKey -> { trusted, reason }, from the last tick

  const watcherKeyOf = (p) => `${p.projectId}/${p.systemId}`;
  const viewsOf = (pred) => [...views.values()].filter(pred);
  const isStale = (v, at) => at - v.lastSeen > settings.staleFactor * v.intervalMs;
  const isDown = (v) => v.misses >= settings.redAfter;

  function ensureWatcher(p) {
    const key = watcherKeyOf(p);
    if (!watchers.has(key)) watchers.set(key, { projectId: p.projectId, systemId: p.systemId, lastHeartbeat: null });
    return key;
  }

  function ensureSubject(subjectId) {
    let s = subjects.get(subjectId);
    if (!s) {
      s = { subjectId, label: null, state: 'unknown', reason: 'no-watchers', since: null, downSince: null, lastGreen: null };
      subjects.set(subjectId, s);
    }
    return s;
  }

  function recordResult(p, data, at) {
    const watcherKey = ensureWatcher(p);
    const subject = ensureSubject(p.subjectId);
    if (data?.subjectLabel) subject.label = data.subjectLabel;
    const k = `${p.subjectId}|${watcherKey}|${p.checkId}`;
    const checkedAt = timeOf(data?.checkedAt, at);
    let v = views.get(k);
    const isNew = !v;
    // The same retained result can arrive again after a reconnect.
    if (!isNew && checkedAt === v.lastSeen) return;
    if (isNew) {
      v = { subjectId: p.subjectId, watcherKey, checkId: p.checkId, misses: 0, downSince: null };
      views.set(k, v);
    }
    const minutes = Number(data?.refreshMinutes);
    v.intervalMs = (minutes > 0 ? minutes : 1) * 60_000;
    v.label = data?.label ?? p.checkId;
    v.host = data?.host ?? null;
    v.watcherName = watcherNameFrom(data?.label, p.checkId);
    v.lastSeen = checkedAt;
    v.lastResult = {
      available: data?.available ?? null,
      latencyMs: data?.latencyMs ?? null,
      packetLoss: data?.packetLoss ?? null,
      error: data?.error ?? null,
    };

    const { pass, reason } = evaluateReachability(data, settings);
    v.reason = pass ? null : reason;
    if (pass) {
      v.misses = 0;
      v.downSince = null;
      return;
    }
    // First sight of a retained failure: trust the framework's own count, so
    // a location that's been down for a day is red right after a restart.
    const seeded = isNew && reason === 'failed' && Number.isInteger(data?.consecutiveFailures) && data.consecutiveFailures > 0;
    v.misses = seeded ? data.consecutiveFailures : v.misses + 1;
    if (isDown(v) && v.downSince == null) {
      v.downSince = seeded ? checkedAt - (v.misses - settings.redAfter) * v.intervalMs : checkedAt;
    }
  }

  function recordHeartbeat(p, data, at) {
    const key = ensureWatcher(p);
    watchers.get(key).lastHeartbeat = timeOf(data?.publishedAt, at);
    for (const t of data?.connectionTests ?? []) {
      if (t?.subjectId && t.subjectLabel) ensureSubject(t.subjectId).label ??= t.subjectLabel;
    }
  }

  // Do the other trusted watchers of this view's location mostly see it up?
  function othersSeeUp(view, firstPass, at) {
    const others = viewsOf((o) => o.subjectId === view.subjectId && o.watcherKey !== view.watcherKey
      && firstPass.get(o.watcherKey)?.trusted && !isStale(o, at));
    return others.length > 0 && others.filter((o) => !isDown(o)).length > others.length / 2;
  }

  function judgeWatchers(at) {
    const firstPass = new Map();
    for (const [key, w] of watchers) {
      const own = viewsOf((v) => v.watcherKey === key);
      if (w.lastHeartbeat != null && at - w.lastHeartbeat > settings.heartbeatStaleMs) {
        firstPass.set(key, { trusted: false, reason: 'no-heartbeat' });
      } else if (own.length > 0 && own.every((v) => isStale(v, at))) {
        firstPass.set(key, { trusted: false, reason: 'no-results' });
      } else {
        firstPass.set(key, { trusted: true, reason: null });
      }
    }
    const result = new Map(firstPass);
    for (const [key, verdict] of firstPass) {
      if (!verdict.trusted) continue;
      const fresh = viewsOf((v) => v.watcherKey === key && !isStale(v, at));
      const down = fresh.filter(isDown);
      if (down.length < 2 || down.length <= fresh.length / 2) continue;
      const contradicted = down.filter((v) => othersSeeUp(v, firstPass, at));
      if (contradicted.length > down.length / 2) result.set(key, { trusted: false, reason: 'disagrees' });
    }
    return result;
  }

  function judgeLocation(s, at) {
    const counted = viewsOf((v) => v.subjectId === s.subjectId && verdicts.get(v.watcherKey)?.trusted && !isStale(v, at));
    const down = counted.filter(isDown);
    s.counted = counted.length;
    s.down = down.length;
    if (counted.length === 0) {
      s.downSince = null;
      return { state: 'unknown', reason: 'no-watchers' };
    }
    if (down.length > 0 && down.length / counted.length >= settings.downShare) {
      s.downSince ??= Math.max(...down.map((v) => v.downSince ?? at));
      return at - s.downSince >= settings.redHoldMs
        ? { state: 'red', reason: 'down' }
        : { state: 'yellow', reason: 'confirming' };
    }
    s.downSince = null;
    return down.length > 0 ? { state: 'yellow', reason: 'partial' } : { state: 'green', reason: null };
  }

  // Re-judges every watcher and location. Returns location colour changes.
  function tick(at = Date.now()) {
    verdicts = judgeWatchers(at);
    const transitions = [];
    for (const s of subjects.values()) {
      const { state, reason } = judgeLocation(s, at);
      if (state === 'green') s.lastGreen = at;
      const from = s.state;
      s.reason = reason;
      if (state !== from || s.since == null) {
        s.state = state;
        s.since = at;
        if (state !== from) transitions.push({ subjectId: s.subjectId, label: s.label, from, state, reason });
      }
    }
    return transitions;
  }

  function ingest(parsed, data, at = Date.now()) {
    if (parsed?.kind === 'connection') recordResult(parsed, data, at);
    else if (parsed?.kind === 'heartbeat') recordHeartbeat(parsed, data, at);
    else return [];
    return tick(at);
  }

  function viewOut(v, at) {
    const verdict = verdicts.get(v.watcherKey);
    let ignored = null;
    if (!verdict?.trusted) ignored = verdict?.reason ?? 'watcher-unknown';
    else if (isStale(v, at)) ignored = 'stale';
    return {
      watcher: v.watcherName ?? v.watcherKey,
      watcherKey: v.watcherKey,
      checkId: v.checkId,
      label: v.label,
      host: v.host,
      state: stateFor(v.misses, settings),
      reason: v.reason,
      misses: v.misses,
      ...v.lastResult,
      lastSeenAt: iso(v.lastSeen),
      ignored,
    };
  }

  function snapshot(at = Date.now()) {
    tick(at);
    const locations = [...subjects.values()].map((s) => ({
      subjectId: s.subjectId,
      label: s.label ?? s.subjectId,
      state: s.state,
      reason: s.reason,
      since: iso(s.since),
      downSince: iso(s.downSince),
      // In memory: null after a restart until it's next seen green.
      lastGreenAt: iso(s.lastGreen),
      watchersDown: s.down,
      watchersCounted: s.counted,
      views: viewsOf((v) => v.subjectId === s.subjectId).map((v) => viewOut(v, at)),
    }));
    // Servers that only heartbeat (no connection tests) aren't watchers.
    const watcherList = [...watchers].filter(([key]) => viewsOf((v) => v.watcherKey === key).length > 0).map(([key, w]) => {
      const own = viewsOf((v) => v.watcherKey === key);
      const verdict = verdicts.get(key) ?? { trusted: true, reason: null };
      return {
        key,
        projectId: w.projectId,
        systemId: w.systemId,
        name: mostCommon(own.map((v) => v.watcherName)) ?? key,
        trusted: verdict.trusted,
        reason: verdict.reason,
        lastHeartbeatAt: iso(w.lastHeartbeat),
        locations: new Set(own.map((v) => v.subjectId)).size,
      };
    });
    return { checkedAt: iso(at), locations, watchers: watcherList };
  }

  return {
    ingest,
    tick,
    snapshot,
    getSettings: () => ({ ...settings }),
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      return { ...settings };
    },
  };
}
