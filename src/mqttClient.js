import mqtt from 'mqtt';
import { parseTopic } from './topic.js';
import { createCache } from './cache.js';

// Connects to the MQTTPingTracker broker, subscribes to live/rollup/status,
// and feeds every message into an in-memory cache — exposing reads as
// promises. This is the only place that touches the network; topic parsing
// and state live in topic.js/cache.js so they can be unit-tested without a
// broker running.
export function createMqttClient(config) {
  const cache = createCache();
  const client = mqtt.connect(`mqtt://${config.mqttHost}:${config.mqttPort}`, {
    clientId: config.mqttClientId,
    clean: true,
    reconnectPeriod: 5_000,
  });

  const ready = new Promise((resolve) => {
    client.on('connect', () => {
      client.subscribe(['+/+/+/live/+', '+/+/+/rollup/+', '+/+/+/status'], { qos: 1 }, (err, granted) => {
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
    if (!parsed) return;
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch {
      return;
    }
    cache.ingest(parsed, data);
  });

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
    close: () => new Promise((resolve) => client.end(false, {}, resolve)),
  };
}
