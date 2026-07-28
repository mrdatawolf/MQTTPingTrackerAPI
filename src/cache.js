// In-memory "latest known state" store, fed by parsed MQTT messages and read
// through promises. No persistence, no history — that's the durable server's
// job (MQTTPingTracker/server). This is a pure state machine with no network
// code, so it's unit-testable without a broker; see mqttClient.js for the wire-up.
export function createCache() {
  const devices = new Map(); // deviceId -> status record
  const samples = new Map(); // "deviceId:targetId" -> latest live/rollup record
  const waiters = new Map(); // "deviceId:targetId" -> [{ resolve }]

  const key = (deviceId, targetId) => `${deviceId}:${targetId}`;

  function recordStatus(parsed, data) {
    const { clientId, locationId, deviceId } = parsed;
    devices.set(deviceId, { clientId, locationId, deviceId, ...data, receivedAt: new Date().toISOString() });
  }

  function recordSample(parsed, data) {
    const { clientId, locationId, deviceId, kind, targetId } = parsed;
    const entry = { clientId, locationId, deviceId, targetId, kind, data, receivedAt: new Date().toISOString() };
    const k = key(deviceId, targetId);
    samples.set(k, entry);

    const pending = waiters.get(k);
    if (pending) {
      waiters.delete(k);
      for (const resolve of pending) resolve(entry);
    }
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

  return {
    ingest,
    getDeviceStatus: (deviceId) => Promise.resolve(devices.get(deviceId) ?? null),
    getAllDeviceStatuses: () => Promise.resolve([...devices.values()]),
    getLatestSample: (deviceId, targetId) => Promise.resolve(samples.get(key(deviceId, targetId)) ?? null),
    getAllLatestSamples: () => Promise.resolve([...samples.values()]),
    // Resolves the next live/rollup message for one device+target — for a
    // "block until fresh data arrives" endpoint. Rejects on timeout.
    waitForNext(deviceId, targetId, timeoutMs = 15_000) {
      const k = key(deviceId, targetId);
      return new Promise((resolve, reject) => {
        const wrapped = (entry) => { clearTimeout(timer); resolve(entry); };
        const timer = setTimeout(() => {
          const list = waiters.get(k) ?? [];
          waiters.set(k, list.filter((fn) => fn !== wrapped));
          reject(new Error(`timed out waiting for ${k}`));
        }, timeoutMs);
        waiters.set(k, [...(waiters.get(k) ?? []), wrapped]);
      });
    },
  };
}
