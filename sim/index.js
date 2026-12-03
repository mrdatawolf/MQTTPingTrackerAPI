import http from 'node:http';
import mqtt from 'mqtt';
import { fixture } from './fixture.js';
import { createSimModel } from './model.js';
import { parseCommand, createResolver } from './commands.js';

// Dev-only traffic simulator (PLAN.md §2). Publishes fake status/live/rollup
// traffic for the devices in fixture.js, and takes scenario commands over
// HTTP so alerts and toasts can be tested on demand. All behaviour is in
// model.js/commands.js; this file only wires timers, MQTT and HTTP.

const env = process.env;
const MQTT_URL = `mqtt://${env.SIM_MQTT_HOST || 'localhost'}:${env.SIM_MQTT_PORT || env.MQTT_PORT || 1883}`;
const PING_INTERVAL_MS = parseInt(env.SIM_PING_INTERVAL_MS || '5000', 10);
const CONTROL_PORT = parseInt(env.SIM_CONTROL_PORT || '3004', 10);

const model = createSimModel(fixture);
const resolve = createResolver(fixture);
const toWire = (m) => [m.topic, JSON.stringify(m.payload), { qos: m.qos, retain: m.retain }];

// One connection per device, like real agents, so each has its own LWT.
const clients = new Map(model.deviceIds().map((deviceId) => {
  const will = model.willFor(deviceId);
  const client = mqtt.connect(MQTT_URL, {
    clientId: `sim-${deviceId.slice(0, 8)}`,
    clean: true,
    reconnectPeriod: 5_000,
    will: { topic: will.topic, payload: JSON.stringify(will.payload), qos: will.qos, retain: will.retain },
  });
  client.on('connect', () => {
    const msg = model.connectMessage(deviceId, new Date());
    if (msg) client.publish(...toWire(msg));
  });
  client.on('error', (err) => console.error(`[SIM] ${deviceId} MQTT error:`, err.message || String(err)));
  return [deviceId, client];
}));

function publish(messages) {
  for (const m of messages) {
    const client = clients.get(m.deviceId);
    if (client?.connected) client.publish(...toWire(m));
  }
}

const ticker = setInterval(() => publish(model.pingTick(new Date())), PING_INTERVAL_MS);

const USAGE = [
  'POST /reset',
  'POST /devices/:device/offline | /devices/:device/online',
  'POST /targets/:device/:target/normal | slow | flaky | down',
  '(:device and :target accept a UUID or the fixture name, URL-encoded)',
];

const control = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body, null, 2));
  };
  if (req.method === 'GET' && (req.url === '/' || req.url === '/state')) {
    return send(200, { usage: USAGE, ...model.snapshot() });
  }
  const cmd = parseCommand(req.method, req.url, resolve);
  if (!cmd) return send(404, { error: 'unknown command', usage: USAGE });
  const result = model.apply(cmd, new Date());
  if (result.error) return send(400, { error: result.error });
  publish(result.messages);
  console.log(`[SIM] ${req.method} ${req.url}`);
  send(200, model.snapshot());
});

control.listen(CONTROL_PORT, () => {
  console.log(`[SIM] publishing to ${MQTT_URL} every ${PING_INTERVAL_MS}ms`);
  console.log(`[SIM] control on http://localhost:${CONTROL_PORT}/`);
});

// Leave an honest retained status behind: the devices really are gone.
function shutdown() {
  clearInterval(ticker);
  control.close();
  let pending = clients.size;
  const done = () => { if (--pending === 0) process.exit(0); };
  for (const [deviceId, client] of clients) {
    const will = model.willFor(deviceId);
    const payload = JSON.stringify({ online: false, reason: 'sim-stopped' });
    if (!client.connected) { client.end(true, {}, done); continue; }
    client.publish(will.topic, payload, { qos: 1, retain: true }, () => client.end(false, {}, done));
  }
  setTimeout(() => process.exit(0), 3_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
