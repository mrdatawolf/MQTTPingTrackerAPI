// In-memory "latest known state" store, fed by parsed MQTT messages and read
// through promises. No persistence, no history — that's the durable server's
// job (MQTTPingTracker/server). This is a pure state machine with no network
// code, so it's unit-testable without a broker; see mqttClient.js for the wire-up.
export function createCache() {
  const devices = new Map(); // deviceId -> status record
  const liveSamples = new Map(); // "deviceId:targetId" -> latest live record
  const rollups = new Map(); // "deviceId:targetId" -> latest rollup record
  const samples = new Map(); // legacy combined live/rollup view
  const liveWaiters = new Map();
  const rollupWaiters = new Map();
  const sampleWaiters = new Map(); // legacy: resolves for either stream

  const key = (deviceId, targetId) => `${deviceId}:${targetId}`;

  function recordStatus(parsed, data) {
    const { clientId, locationId, deviceId } = parsed;
    devices.set(deviceId, { clientId, locationId, deviceId, ...data, receivedAt: new Date().toISOString() });
  }

  function resolveWaiters(waiters, k, entry) {
    const pending = waiters.get(k);
    if (!pending) return;
    waiters.delete(k);
    for (const resolve of pending) resolve(entry);
  }

  function recordSample(parsed, data) {
    const { clientId, locationId, deviceId, kind, targetId } = parsed;
    const entry = { clientId, locationId, deviceId, targetId, kind, data, receivedAt: new Date().toISOString() };
    const k = key(deviceId, targetId);
    const stream = kind === 'live' ? liveSamples : rollups;
    const streamWaiters = kind === 'live' ? liveWaiters : rollupWaiters;
    stream.set(k, entry);
    samples.set(k, entry);
    resolveWaiters(streamWaiters, k, entry);
    resolveWaiters(sampleWaiters, k, entry);
    return entry;
  }

  // Feeds a parsed topic + JSON-decoded payload into the right slot. Returns
  // false for anything unrecognized so the caller can log/ignore it.
  function ingest(parsed, data) {
    if (!parsed) return false;
    if (parsed.kind === 'status') recordStatus(parsed, data);
    else recordSample(parsed, data);
    return true;
  }

  function waitFor(waiters, deviceId, targetId, timeoutMs) {
    const k = key(deviceId, targetId);
    return new Promise((resolve, reject) => {
      const wrapped = (entry) => { clearTimeout(timer); resolve(entry); };
      const timer = setTimeout(() => {
        const list = waiters.get(k) ?? [];
        const remaining = list.filter((fn) => fn !== wrapped);
        if (remaining.length > 0) waiters.set(k, remaining);
        else waiters.delete(k);
        reject(new Error(`timed out waiting for ${k}`));
      }, timeoutMs);
      waiters.set(k, [...(waiters.get(k) ?? []), wrapped]);
    });
  }

  return {
    ingest,
    getDeviceStatus: (deviceId) => Promise.resolve(devices.get(deviceId) ?? null),
    getAllDeviceStatuses: () => Promise.resolve([...devices.values()]),
    getLatestLive: (deviceId, targetId) => Promise.resolve(liveSamples.get(key(deviceId, targetId)) ?? null),
    getAllLatestLive: () => Promise.resolve([...liveSamples.values()]),
    getLatestRollup: (deviceId, targetId) => Promise.resolve(rollups.get(key(deviceId, targetId)) ?? null),
    getAllLatestRollups: () => Promise.resolve([...rollups.values()]),
    getLatestSample: (deviceId, targetId) => Promise.resolve(samples.get(key(deviceId, targetId)) ?? null),
    getAllLatestSamples: () => Promise.resolve([...samples.values()]),
    waitForNextLive: (deviceId, targetId, timeoutMs = 15_000) =>
      waitFor(liveWaiters, deviceId, targetId, timeoutMs),
    waitForNextRollup: (deviceId, targetId, timeoutMs = 15_000) =>
      waitFor(rollupWaiters, deviceId, targetId, timeoutMs),
    // Resolves the next live/rollup message for one device+target — for a
    // "block until fresh data arrives" endpoint. Rejects on timeout.
    waitForNext(deviceId, targetId, timeoutMs = 15_000) {
      return waitFor(sampleWaiters, deviceId, targetId, timeoutMs);
    },
  };
}
