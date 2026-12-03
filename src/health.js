// Per-check health state (PLAN.md §7a): green / yellow / red / unknown,
// decided here so the screen, every phone and the pushes all agree. Pure: no
// timers, no network. The caller passes `at` (ms) and calls tick() on a
// timer; see mqttClient.js.
//
// Two layers: an evaluator turns one result into pass/fail, and the counter
// below turns consecutive misses into a colour. The counter doesn't know what
// kind of check it's counting, so other check types (BiztechMQTTServerFrameWork's
// file/folder/db checks) only need a new evaluator.

export const DEFAULT_HEALTH_SETTINGS = Object.freeze({
  latencyMs: 500, // a ping slower than this counts as a miss
  yellowAfter: 1, // consecutive misses before yellow
  redAfter: 2, // consecutive misses before red
  pingIntervalMs: 5_000, // the agent's live ping interval
  staleFactor: 2, // no result within staleFactor × interval is a miss
});

// MQTTPingTracker live ping: { t, ms, ok }.
export function evaluatePing(data, { latencyMs }) {
  if (!data || data.ok !== true) return { pass: false, reason: 'failed' };
  if (typeof data.ms === 'number' && data.ms > latencyMs) return { pass: false, reason: 'slow' };
  return { pass: true, reason: null };
}

export const LATENCY_LIMITS = Object.freeze({ min: 10, max: 10_000 });

// Validates a settings change from the API. Only the latency limit is
// adjustable at runtime; the miss thresholds come from .env.
export function parseSettingsPatch(body) {
  const latencyMs = body?.latencyMs;
  if (!Number.isInteger(latencyMs) || latencyMs < LATENCY_LIMITS.min || latencyMs > LATENCY_LIMITS.max) {
    return { error: `latencyMs must be an integer from ${LATENCY_LIMITS.min} to ${LATENCY_LIMITS.max}` };
  }
  return { patch: { latencyMs } };
}

export function stateFor(misses, { yellowAfter, redAfter }) {
  if (misses >= redAfter) return 'red';
  if (misses >= yellowAfter) return 'yellow';
  return 'green';
}

export function createHealth(initialSettings = {}) {
  let settings = { ...DEFAULT_HEALTH_SETTINGS, ...initialSettings };
  const checks = new Map(); // "deviceId:targetId" -> check record
  const offlineDevices = new Set();

  const key = (deviceId, targetId) => `${deviceId}:${targetId}`;

  // Misses for results that never came: one at staleFactor × interval, one
  // more for every interval after that.
  function overdueMisses(check, at) {
    if (check.awaitingResult) return 0;
    const elapsed = at - check.lastSeen;
    const limit = settings.staleFactor * check.intervalMs;
    if (elapsed < limit) return 0;
    return 1 + Math.floor((elapsed - limit) / check.intervalMs);
  }

  function setState(check, state, reason, at, transitions) {
    if (check.state === state && check.reason === reason) return;
    const from = check.state;
    check.state = state;
    check.reason = reason;
    if (from !== state) {
      check.since = new Date(at).toISOString();
      transitions.push({ ...current(check, at), from });
    }
  }

  function snapshot(check, at) {
    const { awaitingResult: _internal, lastSeen, ...rest } = check;
    return { ...rest, lastSeenAt: new Date(lastSeen).toISOString(), checkedAt: new Date(at).toISOString() };
  }

  function recordPing(parsed, data, at, transitions) {
    const { clientId, locationId, deviceId, targetId } = parsed;
    const k = key(deviceId, targetId);
    let check = checks.get(k);
    if (!check) {
      check = {
        clientId, locationId, deviceId, targetId, type: 'ping',
        state: 'unknown', reason: null, misses: 0, since: new Date(at).toISOString(),
        intervalMs: settings.pingIntervalMs, lastSeen: at, lastResult: null, awaitingResult: true,
      };
      checks.set(k, check);
    }
    // A result proves the device is reporting, whatever its last status said.
    offlineDevices.delete(deviceId);
    const carried = check.awaitingResult ? 0 : overdueMisses(check, at);
    const { pass, reason } = evaluatePing(data, settings);
    check.misses = pass ? 0 : check.misses + carried + 1;
    check.lastSeen = at;
    check.lastResult = data;
    check.awaitingResult = false;
    setState(check, stateFor(check.misses, settings), pass ? null : reason, at, transitions);
  }

  function recordStatus(parsed, data, at, transitions) {
    const { deviceId } = parsed;
    if (data?.online === false) {
      offlineDevices.add(deviceId);
      for (const check of checks.values()) {
        if (check.deviceId !== deviceId) continue;
        check.misses = 0;
        check.awaitingResult = true;
        setState(check, 'unknown', 'device-offline', at, transitions);
      }
    } else if (data?.online === true) {
      // Stay unknown until the device's next result, but start the stale
      // clock now so a device that says it's online and then sends nothing
      // still goes yellow/red.
      offlineDevices.delete(deviceId);
      for (const check of checks.values()) {
        if (check.deviceId !== deviceId || !check.awaitingResult) continue;
        check.awaitingResult = false;
        check.lastSeen = at;
      }
    }
  }

  // Feeds one parsed topic + payload. Returns the state changes it caused.
  function ingest(parsed, data, at = Date.now()) {
    const transitions = [];
    if (parsed?.kind === 'live') recordPing(parsed, data, at, transitions);
    else if (parsed?.kind === 'status') recordStatus(parsed, data, at, transitions);
    return transitions;
  }

  // Applies misses for overdue results. Returns the state changes.
  function tick(at = Date.now()) {
    const transitions = [];
    for (const check of checks.values()) {
      if (offlineDevices.has(check.deviceId) || check.awaitingResult) continue;
      const overdue = overdueMisses(check, at);
      if (overdue === 0) continue;
      const misses = check.misses + overdue;
      setState(check, stateFor(misses, settings), 'no-data', at, transitions);
    }
    return transitions;
  }

  function current(check, at) {
    const out = snapshot(check, at);
    if (!offlineDevices.has(check.deviceId) && !check.awaitingResult) out.misses += overdueMisses(check, at);
    return out;
  }

  return {
    ingest,
    tick,
    list: (at = Date.now()) => { tick(at); return [...checks.values()].map((c) => current(c, at)); },
    get(deviceId, targetId, at = Date.now()) {
      tick(at);
      const check = checks.get(key(deviceId, targetId));
      return check ? current(check, at) : null;
    },
    getSettings: () => ({ ...settings }),
    // Takes effect from the next result; existing colours aren't re-judged.
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      return { ...settings };
    },
  };
}
