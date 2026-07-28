import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env') });

export function loadConfig() {
  return {
    mqttHost: process.env.MQTT_HOST || 'localhost',
    mqttPort: parseInt(process.env.MQTT_PORT || '1883', 10),
    mqttClientId: process.env.MQTT_CLIENT_ID || 'mqttpingtrackerapi',
    apiPort: parseInt(process.env.APIPORT || '3003', 10),
    host: process.env.HOST || '0.0.0.0',
  };
}
