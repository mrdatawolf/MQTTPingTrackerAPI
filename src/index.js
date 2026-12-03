import { loadConfig } from './config.js';
import { createMqttClient } from './mqttClient.js';
import { createApp } from './server.js';

const config = loadConfig();
const mqttApi = createMqttClient(config);
await mqttApi.ready();

const app = createApp(mqttApi, { webRoot: config.webRoot });
const server = app.listen(config.apiPort, config.host, () => {
  console.log(`[MQTTAPI] listening on http://${config.host}:${config.apiPort}`);
  console.log(`[MQTTAPI] docs at http://${config.host}:${config.apiPort}/api/docs`);
  console.log(config.webRoot ? `[MQTTAPI] serving PWA from ${config.webRoot}` : '[MQTTAPI] WEB_ROOT unset: API only');
});

const SHUTDOWN_TIMEOUT_MS = 10_000;

// Stop accepting new connections, let in-flight requests (including
// long-polling /wait calls) finish, then close the MQTT connection. Forces
// exit if that takes too long rather than hanging a restart/deploy forever.
function shutdown(signal) {
  console.log(`[MQTTAPI] ${signal} received, shutting down`);
  const forceExit = setTimeout(() => {
    console.error('[MQTTAPI] shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  server.close(async () => {
    clearTimeout(forceExit);
    await mqttApi.close();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
