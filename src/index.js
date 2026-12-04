import { loadConfig } from './config.js';
import { createMqttClient } from './mqttClient.js';
import { createApp } from './server.js';
import { openStore } from './db.js';
import { createPush, resolveVapid } from './push.js';
import { createAlerting } from './alerting.js';
import { createAccessAuth } from './auth.js';

const config = loadConfig();
const store = await openStore(config.dbPath);
console.log(`[MQTTAPI] database at ${config.dbPath}`);

const mqttApi = createMqttClient(config);
// The slider's saved value wins over HEALTH_LATENCY_MS (PLAN.md §7a).
const savedLatency = await store.getSetting('latencyMs');
if (Number.isInteger(savedLatency)) await mqttApi.updateHealthSettings({ latencyMs: savedLatency });
await mqttApi.ready();

const vapid = await resolveVapid(config.vapid, store);
const push = createPush({ vapid, store });
console.log(`[MQTTAPI] VAPID keys: ${{ env: 'from .env', database: 'from the database', generated: 'generated and saved' }[vapid.source]}`);
if (!push.enabled) console.warn('[MQTTAPI] VAPID_SUBJECT not set: alerts are recorded but no pushes are sent');
// Created after ready(), so its startup grace starts once retained messages
// are on their way.
const alerting = await createAlerting({ getConnections: mqttApi.getConnections, store, push, settings: config.alerts });
alerting.start();

const auth = createAccessAuth(config.access);
console.log(auth ? `[MQTTAPI] Cloudflare Access check on (${config.access.teamDomain})` : '[MQTTAPI] Cloudflare Access check off');

const app = createApp(mqttApi, { webRoot: config.webRoot, auth, alerting, push, store });
const server = app.listen(config.apiPort, config.host, () => {
  console.log(`[MQTTAPI] listening on http://${config.host}:${config.apiPort}`);
  console.log(`[MQTTAPI] docs at http://${config.host}:${config.apiPort}/api/docs`);
  console.log(config.webRoot ? `[MQTTAPI] serving PWA from ${config.webRoot}` : '[MQTTAPI] WEB_ROOT unset: API only');
});

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Stop accepting new connections, let in-flight requests (including
// long-polling /wait calls) finish, then close the MQTT connection and the
// database. Forces exit if that takes too long rather than hanging a
// restart/deploy forever.
function shutdown(signal) {
  console.log(`[MQTTAPI] ${signal} received, shutting down`);
  const forceExit = setTimeout(() => {
    console.error('[MQTTAPI] shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  alerting.stop();
  server.close(async () => {
    clearTimeout(forceExit);
    await mqttApi.close();
    await store.close();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
