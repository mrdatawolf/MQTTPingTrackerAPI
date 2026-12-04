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
    // Check colours (PLAN.md §7a). latencyMs is only the first-run value:
    // the PWA changes it through PUT /api/settings, which saves it.
    health: {
      latencyMs: int('HEALTH_LATENCY_MS', 500),
      yellowAfter: int('HEALTH_YELLOW_AFTER', 1),
      redAfter: int('HEALTH_RED_AFTER', 2),
      pingIntervalMs: int('HEALTH_PING_INTERVAL_MS', 5_000),
    },
    // Gateway database (PLAN.md §5), a PGlite directory. Relative paths
    // resolve from the repo root; Docker sets /data/gateway (the volume).
    dbPath: path.resolve(ROOT, process.env.DB_PATH || 'data/gateway'),
    // Web Push (PLAN.md §8). All three empty means push is off.
    vapid: {
      publicKey: process.env.VAPID_PUBLIC_KEY || null,
      privateKey: process.env.VAPID_PRIVATE_KEY || null,
      subject: process.env.VAPID_SUBJECT || null,
    },
    // Cloudflare Access check (PLAN.md §6). Both empty means it's off.
    access: {
      teamDomain: process.env.CF_ACCESS_TEAM_DOMAIN || null,
      audience: process.env.CF_ACCESS_AUD || null,
    },
    // Alerts (PLAN.md §7): how long a location must stay green before its
    // "back up" notice goes out.
    alerts: {
      resolveHoldMs: int('ALERT_RESOLVE_HOLD_MS', 2 * 60_000),
    },
  };
}
