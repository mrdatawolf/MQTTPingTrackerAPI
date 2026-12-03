import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env') });

function int(name, fallback) {
  const n = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig() {
  return {
    mqttHost: process.env.MQTT_HOST || 'localhost',
    mqttPort: parseInt(process.env.MQTT_PORT || '1883', 10),
    // Optional broker credentials; empty means connect anonymously.
    mqttUsername: process.env.MQTT_USERNAME || undefined,
    mqttPassword: process.env.MQTT_PASSWORD || undefined,
    mqttClientId: process.env.MQTT_CLIENT_ID || 'mqttpingtrackerapi',
    apiPort: parseInt(process.env.APIPORT || '3003', 10),
    host: process.env.HOST || '0.0.0.0',
    // Built PWA to serve at / (PLAN.md §1b). Relative paths resolve from the
    // repo root. Empty means API only.
    webRoot: process.env.WEB_ROOT ? path.resolve(ROOT, process.env.WEB_ROOT) : null,
    // Check colours (PLAN.md §7a). latencyMs is only the starting value: the
    // PWA can change it at runtime through PUT /api/settings.
    health: {
      latencyMs: int('HEALTH_LATENCY_MS', 500),
      yellowAfter: int('HEALTH_YELLOW_AFTER', 1),
      redAfter: int('HEALTH_RED_AFTER', 2),
      pingIntervalMs: int('HEALTH_PING_INTERVAL_MS', 5_000),
    },
  };
}
