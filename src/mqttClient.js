import mqtt from 'mqtt';
import { parseTopic } from './topic.js';
import { createCache } from './cache.js';
import { createHealth } from './health.js';
import { createConnections } from './connections.js';
import { parseFrameworkTopic } from './frameworkTopic.js';

// Connects to the MQTTPingTracker broker, subscribes to live/rollup/status,
// and feeds every message into an in-memory cache — exposing reads as
// promises. This is the only place that touches the network; topic parsing
// and state live in topic.js/cache.js so they can be unit-tested without a
// broker running.
function logTransitions(transitions) {
  for (const t of transitions) {
    console.log(`[MQTTAPI] ${t.deviceId}/${t.targetId}: ${t.from} -> ${t.state}${t.reason ? ` (${t.reason})` : ''}`);
  }
}

function logLocationTransitions(transitions) {
  for (const t of transitions) {
    console.log(`[MQTTAPI] location ${t.label ?? t.subjectId}: ${t.from} -> ${t.state}${t.reason ? ` (${t.reason})` : ''}`);
  }
}

export function createMqttClient(config) {
  const cache = createCache();
  const health = createHealth(config.health);
  const connections = createConnections({ latencyMs: config.health.latencyMs });
  const client = mqtt.connect(`mqtt://${config.mqttHost}:${config.mqttPort}`, {
    clientId: config.mqttClientId,
    username: config.mqttUsername,
    password: config.mqttPassword,
    clean: true,
    reconnectPeriod: 5_000,
  });

  const ready = new Promise((resolve) => {
    client.on('connect', () => {
      client.subscribe([
        '+/+/+/live/+', '+/+/+/rollup/+', '+/+/+/status', // MQTTPingTracker
        'connections/#', '+/+/heartbeat', // BiztechMQTTServerFrameWork
      ], { qos: 1 }, (err, granted) => {
        if (err) {
          console.error('[MQTTAPI] subscribe failed:', err.message || String(err));
          return;
        }
        for (const { topic, qos } of granted) {
          if (qos > 1) console.error(`[MQTTAPI] broker rejected subscription to ${topic}`);
        }
        resolve();
      });
    });
  });

  client.on('error', (err) => console.error('[MQTTAPI] MQTT error:', err.message || String(err)));

  client.on('message', (topic, payload) => {
    const parsed = parseTopic(topic);
    const framework = parsed ? null : parseFrameworkTopic(topic);
    if (!parsed && !framework) return;
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch {
      return;
    }
    if (framework) {
      logLocationTransitions(connections.ingest(framework, data));
      return;
    }
    cache.ingest(parsed, data);
    logTransitions(health.ingest(parsed, data));
  });

  // Catches checks whose results stopped arriving. Transitions are only
  // logged for now; the SSE stream and alert engine (PLAN.md §3, §7) will
  // consume them.
  const ticker = setInterval(() => {
    logTransitions(health.tick());
    logLocationTransitions(connections.tick());
  }, 1_000);
  ticker.unref();

  return {
    client,
    ready: () => ready,
    getDeviceStatus: cache.getDeviceStatus,
    getAllDeviceStatuses: cache.getAllDeviceStatuses,
    getLatestLive: cache.getLatestLive,
    getAllLatestLive: cache.getAllLatestLive,
    getLatestRollup: cache.getLatestRollup,
    getAllLatestRollups: cache.getAllLatestRollups,
    getLatestSample: cache.getLatestSample,
    getAllLatestSamples: cache.getAllLatestSamples,
    waitForNextLive: cache.waitForNextLive,
    waitForNextRollup: cache.waitForNextRollup,
    waitForNext: cache.waitForNext,
    getAllCheckHealth: () => Promise.resolve(health.list()),
    getCheckHealth: (deviceId, targetId) => Promise.resolve(health.get(deviceId, targetId)),
    getHealthSettings: () => Promise.resolve(health.getSettings()),
    // One global latency limit for both data sets.
    updateHealthSettings: (patch) => {
      connections.updateSettings(patch);
      return Promise.resolve(health.updateSettings(patch));
    },
    getConnections: () => Promise.resolve(connections.snapshot()),
    close: () => {
      clearInterval(ticker);
      return new Promise((resolve) => client.end(false, {}, resolve));
    },
  };
}
