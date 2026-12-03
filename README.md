# MQTTPingTrackerAPI

Reads the **live** ping stream published by [MQTTPingTracker](../MQTTPingTracker)
agents and exposes it as promises, for an HTTP/WebSocket layer to build on top
of later. This repo owns the MQTT connection on the frontend's behalf so the
frontend never has to speak MQTT directly.

It is being developed as the PWA gateway for `pwa.biztechro.com`, and will
also serve the PWA itself (source in [web/](web/)); see `PLAN.md` for the Docker,
real-time, history, persistence, authentication, alerting, and push design.

## Why this exists as its own service

MQTTPingTracker's server subscribes to the broker too, but only to `rollup`
and `status` — it persists durable history and deliberately never touches the
`live` stream (ephemeral, high-frequency, never stored; see its PLAN.md). A
frontend that wants to show "what's happening right now" needs a different
consumer with a different job: no database, no retention, just the latest
sample per target held in memory. Keeping that here instead of inside
MQTTPingTracker/server avoids coupling a frontend-facing concern into a
service whose job is to stay boring and durable.

The alternative considered was skipping this layer entirely and having the
frontend subscribe to the broker directly over MQTT-over-WebSockets. This repo
is the chosen path instead — worth remembering if a future rewrite considers
going the other way.

## Topic shapes this depends on

Published by each agent as `<clientId>/<locationId>/<deviceId>/...`:

| Topic suffix | QoS | Retained | Payload |
|---|---|---|---|
| `live/<targetId>` | 0 | no | `{ t, ms, ok }` — one ping result |
| `rollup/<targetId>` | 1 | no | `{ v, minute, sent, lost, minMs, avgMs, maxMs, p95Ms, lossRuns, longestRun }` |
| `status` | 1 | yes (+ LWT) | `{ online, ts?, lastError? }` |

See `MQTTPingTracker/PLAN.md` for the authoritative data model if these drift.

## Layout

- `src/topic.js` — pure topic-string parser, no I/O.
- `src/cache.js` — pure in-memory latest-state store (devices, live pings, and
  rollups),
  fed by parsed messages. No network code — this is what's unit-tested.
- `src/mqttClient.js` — the only file that touches the MQTT connection:
  connects, subscribes, feeds `cache.js` from `client.on('message', ...)`,
  and exposes the cache's reads as promises plus `waitForNext` for "block
  until fresh data" use cases.
- `src/server.js` — the only file that speaks HTTP: an Express app whose
  routes are thin wrappers over the `mqttApi` promises. The OpenAPI spec
  served at `/api/docs` is generated from the `@openapi` JSDoc block above
  each route (via `swagger-jsdoc`), so the docs can't drift from the routes.
- `src/index.js` — entrypoint: loads config, connects to MQTT, starts the
  HTTP server once `mqttApi.ready()` resolves.
- `src/config.js` — `.env` loader (`MQTT_HOST`, `MQTT_PORT`,
  `MQTT_CLIENT_ID`, `APIPORT`, `HOST`).

## Running it

```
npm start        # or: npm run dev  (restarts on file change)
```

- HTTP API: `http://<HOST>:<APIPORT>` (defaults to `0.0.0.0:3003`)
- Interactive docs: `http://<HOST>:<APIPORT>/api/docs`

Docker Compose packaging and the throwaway Mosquitto/simulator dev profile
are planned in `PLAN.md` sections 1-2 and are not built yet. Until then,
run the Node process directly against a broker and use `.env.example` as the
configuration template.

## Routes

| Route | Description |
|---|---|
| `GET /health` | Liveness check |
| `GET /api/devices` | Latest status for every device seen since startup |
| `GET /api/devices/:deviceId` | Latest status for one device |
| `GET /api/live` | Latest live ping for every device+target seen since startup |
| `GET /api/live/:deviceId/:targetId` | Latest live ping for one device+target |
| `GET /api/live/:deviceId/:targetId/wait?timeoutMs=` | Long-polls until the next live ping arrives |
| `GET /api/rollups` | Latest rollup for every device+target seen since startup |
| `GET /api/rollups/:deviceId/:targetId` | Latest rollup for one device+target |
| `GET /api/rollups/:deviceId/:targetId/wait?timeoutMs=` | Long-polls until the next rollup arrives |
| `GET /api/samples` | Legacy combined live/rollup view; last message wins |
| `GET /api/samples/:deviceId/:targetId` | Legacy combined record for one device+target |
| `GET /api/samples/:deviceId/:targetId/wait?timeoutMs=` | Legacy long-poll that resolves for either stream |
| `GET /api/docs` | Interactive Swagger/OpenAPI documentation |

All records in this service are in-memory latest-known values and reset when
the process restarts. For persisted rollup history, use the sibling
MQTTPingTracker server's `/api/rollups` endpoint.

## Usage sketch (embedding `mqttApi` directly)

```js
import { loadConfig } from './src/config.js';
import { createMqttClient } from './src/mqttClient.js';

const mqttApi = createMqttClient(loadConfig());
await mqttApi.ready();

const sample = await mqttApi.getLatestSample(deviceId, targetId);
const devices = await mqttApi.getAllDeviceStatuses();
```

## Tests

`npm test` runs the Node test suite, including pure topic/cache tests and
HTTP route tests. Broker-independent tests require no live Mosquitto instance.
`mqttClient.js` remains a thin wire-up; if it grows real logic, pull that logic
into `cache.js` or a new pure module first.

## Not built yet

- No WebSocket layer — `/api/samples/:deviceId/:targetId/wait` (long-poll)
  covers the "block until fresh data" case for now.
- No filtering by `clientId`/`locationId` in the cache (currently global,
  covers one deployment); add if multi-tenant isolation is ever needed here.
- No reconnect-gap handling beyond what the `mqtt` package's `reconnectPeriod`
  gives for free — a dropped connection just means stale cache entries until
  new messages arrive.

## License

MIT — see [LICENSE](LICENSE).
