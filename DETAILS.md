# MQTTPingTrackerAPI — technical details

The developer and operator reference: architecture, file layout, Docker,
deployment, every API route, and tests. For the plain-language overview,
see [README.md](README.md).

## What it is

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
- `src/health.js` — pure per-check colour logic (green/yellow/red/unknown
  from consecutive misses; PLAN.md §7a). No timers or I/O; `mqttClient.js`
  feeds it and ticks it once a second.
- `src/connections.js`, `src/frameworkTopic.js` — pure location-health
  logic and topic parsing for BiztechMQTTServerFrameWork's `connections/…`
  and heartbeat topics (PLAN.md §7b).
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
- `src/alerts.js` — pure alert engine: a red location opens an alert, green
  held for `ALERT_RESOLVE_HOLD_MS` resolves it, shared ignores suppress it
  (PLAN.md §7). `src/alerting.js` runs it every 5 s and stores/sends what it
  decides.
- `src/db.js` — the gateway's database (PGlite at `DB_PATH`): push
  subscriptions, alerts, shared ignores, settings. All SQL lives here.
- `src/push.js` — Web Push sender (`web-push`, VAPID). Off until the
  `VAPID_*` keys are set.
- `src/auth.js` — Cloudflare Access JWT check (PLAN.md §6). Off until
  `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are set.
- `src/alertRoutes.js` — the `/api/push/*`, `/api/alerts` and
  `/api/ignores` routes.
- `src/webApp.js` — serves the built PWA from the same origin: static files
  with cache rules (hashed `assets/` immutable, everything else `no-cache`),
  `index.html` for page paths, and a JSON 404 for unknown `/api/*` paths.
- `src/config.js` — `.env` loader (`MQTT_*`, `APIPORT`, `HOST`,
  `WEB_ROOT`, `HEALTH_*`, `DB_PATH`, `VAPID_*`, `CF_ACCESS_*`,
  `ALERT_RESOLVE_HOLD_MS`).
- `web/` — the PWA (Vite + vanilla JS), with its own `package.json`. See
  [web/TODO.md](web/TODO.md).
- `sim/` — dev-only traffic simulator: fake devices publishing
  `status`/`live`/`rollup`, with an HTTP control port to force outages.
  `model.js`/`commands.js` are pure; `index.js` is the wiring.
- `Dockerfile`, `compose.yaml`, `compose.dev.yaml`, `dev/` — container
  packaging (see "Docker" below).

## Running it

```
npm start        # or: npm run dev  (restarts on file change)
```

- HTTP API: `http://<HOST>:<APIPORT>` (defaults to `0.0.0.0:3003`)
- Interactive docs: `http://<HOST>:<APIPORT>/api/docs`

Copy `.env.example` to `.env` first. To also serve a built app from the
bare-Node process, run `npm run build` in `web/` and set
`WEB_ROOT=./web/dist`.

### Working on the PWA

```
npm run dev                   # gateway (API) on :3003, against MQTT_HOST
cd web && npm install && npm run dev    # app on http://localhost:5173
```

Vite proxies `/api` to `http://localhost:3003` (override with
`GATEWAY_URL=...`), so the browser sees one origin, as in production.

### Simulator without Docker

`npm run sim` publishes fake traffic to `SIM_MQTT_HOST:SIM_MQTT_PORT`
(default `localhost:1883`). **Only point it at a throwaway broker**, never
the real one: it would add fake devices to real data.

## Docker

```
npm run stack:dev    # throwaway broker + simulator + gateway (app and API)
npm run stack        # gateway against the real broker in .env
docker compose --profile tunnel up -d --build   # + Cloudflare Tunnel
```

- One image: the Dockerfile builds `web/` and the gateway serves it at `/`,
  with the API under `/api`. `restart: unless-stopped`; database volume at
  `/data`.
- The gateway is published on `127.0.0.1:3003` by default
  (`GATEWAY_BIND`/`GATEWAY_PORT` in `.env`).
- Inside the container `localhost` is the container. Use the broker's real
  address, or `MQTT_HOST=host.docker.internal` for a broker on the Docker
  host.
- **Dev overlay** (`compose.dev.yaml`): Mosquitto on `localhost:1884`, the
  simulator's control API on `http://localhost:3004`, and the gateway wired
  to the dev broker. Force scenarios with plain POSTs (names from
  `sim/fixture.js` or UUIDs):

  ```
  curl localhost:3004/                                         # state + usage
  curl -XPOST localhost:3004/devices/hq-agent-1/offline
  curl -XPOST localhost:3004/targets/hq-agent-1/ISP%20gateway/down   # or slow, flaky, normal
  curl -XPOST localhost:3004/reset
  ```

  For realistic data, point a real MQTTPingTracker agent at
  `localhost:1884`.
- **Tunnel** (`--profile tunnel`): set `TUNNEL_TOKEN` in `.env` and point
  the tunnel's public hostname at `http://gateway:3003`. Don't enable it
  before auth exists (PLAN.md §6).

## Deploying to TrueNAS SCALE

The repo is **public**, so never commit real addresses, passwords or tokens:
they go in the TrueNAS editor only.

1. **Image.** Every push to `master` runs `.github/workflows/image.yml`:
   tests, then builds the Dockerfile and publishes
   `ghcr.io/mrdatawolf/mqttpingtrackerapi:latest` (plus `:sha-<short>`;
   a `v1.2.3` tag also publishes `:1.2.3`). Watch it under the repo's
   **Actions** tab.
2. **Make the package public (once).** A new GHCR package can start out
   private even from a public repo. After the first build: GitHub profile
   → **Packages** → `mqttpingtrackerapi` → **Package settings** →
   **Change visibility** → Public. Then
   `docker pull ghcr.io/mrdatawolf/mqttpingtrackerapi:latest` works with no
   login.
3. **Install.** TrueNAS: **Apps → Discover Apps → ⋮ → Install via YAML**.
   Paste [deploy/truenas.yaml](deploy/truenas.yaml) and fill in the
   `<...>` placeholders (broker host, username, password).
4. **Check.** `http://<truenas-ip>:3003/health`, then the app at
   `http://<truenas-ip>:3003`.
5. **Update.** Push to `master`, wait for the Actions run, then in TrueNAS
   use the app's **Update** / redeploy (the file sets `pull_policy:
   always`, so a redeploy pulls the new `latest`). To pin a version, use a
   `:sha-…` or `:1.2.3` tag instead of `latest`.

**Alerts (Web Push).** Set `VAPID_SUBJECT` (a `mailto:` contact) in the
TrueNAS YAML. The push keys are generated on first start and kept in the
`gateway-data` volume with the alerts, subscriptions and ignores. Deleting
that volume means every phone has to turn alerts on again.

**Sign-in.** Cloudflare Access does the sign-in for `pwa.biztechro.com`.
Setting `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` makes the gateway check
Access's token on every request too, so the LAN port (3003) stops working
without going through Access; leave them empty while you still test on the
LAN. Until they're set, keep port 3003 LAN-only.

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
| `GET /api/connections` | **Main view.** Location colours from BiztechMQTTServerFrameWork connection tests, each watcher's view, and which watching servers are being ignored (PLAN.md §7b) |
| `GET /api/checks` | Every check's colour as decided by the gateway: `green`, `yellow` (1 miss), `red` (2 misses), `unknown` (agent offline / no result yet) |
| `GET /api/checks/:deviceId/:targetId` | One check's colour |
| `GET /api/settings` | Health settings (latency limit, miss thresholds) |
| `PUT /api/settings` | Change the latency limit: `{ "latencyMs": 300 }` (10–10000). Saved, so it survives a restart |
| `GET /api/push/vapid-public-key` | Key the browser needs to subscribe to alerts (503 if push isn't configured) |
| `POST /api/push/subscribe` | Register a browser's `PushSubscription` for alerts. `DELETE` with `{ endpoint }` removes it |
| `POST /api/push/test` | Send a test notification to `{ endpoint }` |
| `GET /api/alerts` | Open alerts and the 50 most recent |
| `GET /api/ignores` | Locations ignored until back up (shared by every phone). `PUT`/`DELETE /api/ignores/:subjectId` to set/clear |
| `GET /api/samples` | Legacy combined live/rollup view; last message wins |
| `GET /api/samples/:deviceId/:targetId` | Legacy combined record for one device+target |
| `GET /api/samples/:deviceId/:targetId/wait?timeoutMs=` | Legacy long-poll that resolves for either stream |
| `GET /api/docs` | Interactive Swagger/OpenAPI documentation |

Live data, check colours and location colours are in-memory latest-known
values and are rebuilt after a restart. Alerts, push subscriptions, ignores
and the latency setting are kept in the database (`DB_PATH`). For persisted rollup history, use the sibling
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

`npm test` runs the Node test suite: pure topic/cache tests, HTTP route
tests, app-serving tests, the simulator model, the alert engine, Web Push
and the Access check (against an in-memory PGlite and a stub push sender),
and `web/`'s pure-module tests. Broker-independent tests require no live Mosquitto instance.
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
