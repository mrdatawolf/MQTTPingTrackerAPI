import { computeRollup, minuteOf } from './rollup.js';

// Pure simulator state: turns clock ticks and scenario commands into the MQTT
// messages real agents would publish. No network, no timers; sim/index.js
// does the wiring. Every message carries the deviceId whose connection should
// publish it, because each simulated device has its own connection (and LWT).

export const TARGET_MODES = {
  normal: { loss: 0.005, extraMs: 0 },
  slow: { loss: 0.01, extraMs: 250 },
  flaky: { loss: 0.3, extraMs: 0 },
  down: { loss: 1, extraMs: 0 },
};

export function createSimModel(fixture, { random = Math.random } = {}) {
  const devices = new Map(
    fixture.devices.map((def) => [def.id, {
      def,
      online: true,
      targets: new Map(def.targets.map((t) => [t.id, { def: t, mode: 'normal', bucket: null }])),
    }]),
  );

  const base = (dev) => `${fixture.clientId}/${dev.def.locationId}/${dev.def.id}`;

  function statusMessage(dev, now, extra = {}) {
    const payload = dev.online
      ? { online: true, ts: now.toISOString(), lastError: null, ...extra }
      : { online: false, ...extra };
    return { deviceId: dev.def.id, topic: `${base(dev)}/status`, payload, qos: 1, retain: true };
  }

  function samplePing(target, now) {
    const mode = TARGET_MODES[target.mode];
    if (random() < mode.loss) return { t: now.toISOString(), ms: null, ok: false };
    const jitter = target.def.baseMs * (0.6 + random() * 0.8);
    const spike = random() < 0.02 ? random() * 80 : 0;
    const extra = mode.extraMs ? mode.extraMs + random() * 100 : 0;
    return { t: now.toISOString(), ms: Math.max(1, Math.round(jitter + spike + extra)), ok: true };
  }

  // Mirrors the agent: a rollup is emitted when a ping lands in a new minute.
  function addToBucket(dev, target, sample) {
    const minute = minuteOf(sample.t);
    const bucket = target.bucket;
    target.bucket = bucket && bucket.minute === minute
      ? { minute, samples: [...bucket.samples, sample] }
      : { minute, samples: [sample] };
    if (!bucket || bucket.minute === minute) return null;
    return {
      deviceId: dev.def.id,
      topic: `${base(dev)}/rollup/${target.def.id}`,
      payload: computeRollup(bucket.minute, bucket.samples),
      qos: 1,
      retain: false,
    };
  }

  function findTarget(deviceId, targetId) {
    const dev = devices.get(deviceId);
    return dev ? { dev, target: dev.targets.get(targetId) } : {};
  }

  return {
    // Retained status a device publishes once its connection comes up.
    connectMessage(deviceId, now) {
      const dev = devices.get(deviceId);
      return dev?.online ? statusMessage(dev, now) : null;
    },

    // What the broker publishes if a device's connection dies uncleanly.
    // Same payload as the real agent's LWT.
    willFor(deviceId) {
      const dev = devices.get(deviceId);
      return { topic: `${base(dev)}/status`, payload: { online: false, reason: 'lwt' }, qos: 1, retain: true };
    },

    // One ping per target of every online device, plus any rollups the new
    // minute closed.
    pingTick(now) {
      const out = [];
      for (const dev of devices.values()) {
        if (!dev.online) continue;
        for (const target of dev.targets.values()) {
          const sample = samplePing(target, now);
          out.push({
            deviceId: dev.def.id,
            topic: `${base(dev)}/live/${target.def.id}`,
            payload: sample,
            qos: 0,
            retain: false,
          });
          const rollup = addToBucket(dev, target, sample);
          if (rollup) out.push(rollup);
        }
      }
      return out;
    },

    // Applies a command from sim/commands.js. Returns the messages to publish
    // right away, or an error string.
    apply(cmd, now) {
      if (cmd.type === 'reset') {
        const out = [];
        for (const dev of devices.values()) {
          for (const target of dev.targets.values()) target.mode = 'normal';
          if (!dev.online) {
            dev.online = true;
            out.push(statusMessage(dev, now));
          }
        }
        return { messages: out };
      }

      if (cmd.type === 'device') {
        const dev = devices.get(cmd.deviceId);
        if (!dev) return { error: `unknown device ${cmd.deviceId}` };
        const online = cmd.state === 'online';
        if (dev.online === online) return { messages: [] };
        dev.online = online;
        // Pings missed while offline are lost (the real agent buffers and
        // backfills rollups; the simulator doesn't bother).
        if (!online) for (const target of dev.targets.values()) target.bucket = null;
        const extra = online ? {} : { reason: 'simulated' };
        return { messages: [statusMessage(dev, now, extra)] };
      }

      if (cmd.type === 'target') {
        const { target } = findTarget(cmd.deviceId, cmd.targetId);
        if (!target) return { error: `unknown target ${cmd.deviceId}/${cmd.targetId}` };
        if (!TARGET_MODES[cmd.mode]) return { error: `unknown mode ${cmd.mode}` };
        target.mode = cmd.mode;
        return { messages: [] };
      }

      return { error: `unknown command ${cmd.type}` };
    },

    snapshot() {
      return {
        clientId: fixture.clientId,
        devices: [...devices.values()].map((dev) => ({
          id: dev.def.id,
          name: dev.def.name,
          locationId: dev.def.locationId,
          online: dev.online,
          targets: [...dev.targets.values()].map((t) => ({ id: t.def.id, name: t.def.name, mode: t.mode })),
        })),
      };
    },

    deviceIds: () => [...devices.keys()],
  };
}
