# MQTTPingTrackerAPI

Reads live ping data from the MQTTPingTracker MQTT broker and exposes it as
promises, for an HTTP/WebSocket layer to build on top of. See **DETAILS.md**
for the full architecture rationale and the topic/payload table — this file
is just working notes for picking the project back up.

## Current direction: PWA gateway (decided 2026-12-03) — read PLAN.md first

This repo is being extended into **the only backend for the phone PWA, and
the server that hosts it** (source in `web/`, which has its own `CLAUDE.md`
and `TODO.md`. It is built into this repo's Docker image and served from the
same origin, not from GitHub Pages; the old `MQTTPingTrackerWeb` repo is
retired). It gains Docker Compose
packaging, a local dev profile (throwaway Mosquitto + traffic simulator), a
live stream to the browser, a history passthrough to MQTTPingTracker's API,
PGlite persistence, auth, an alert engine, and Web Push. It will be exposed
through a Cloudflare Tunnel at `pwa.biztechro.com` once testing is done. The
broker stays private. **PLAN.md has the full TODO list and open questions.**
Where this file disagrees with PLAN.md (notably the auth/CORS stance and
the process-supervisor item below), PLAN.md is the newer decision.

## Relationship to MQTTPingTracker

Sibling repo at `../MQTTPingTracker` (same parent directory as this one). Its
agents publish to the broker this repo reads from, and its `PLAN.md` is the
authoritative data model — if this repo's topic/payload documentation ever
disagrees with that file, `PLAN.md` wins and DETAILS.md here needs updating.

MQTTPingTracker's own server already subscribes to the same broker, but only
for `rollup`/`status` (durable storage — see its ingest.js). This repo exists
specifically to cover the `live` (ephemeral, never persisted) stream without
adding that responsibility to the durable service. That split was a deliberate
call, not an oversight — see DETAILS.md's "Why this exists as its own service."

## Conventions carried over from MQTTPingTracker

- **Small files, functions.** Factory functions returning method objects
  (`createCache`, `createMqttClient`), not classes or procedural scripts. Keep
  files to a few hundred lines; extract when they grow.
- **Pure logic separated from I/O.** `topic.js` and `cache.js` have no network
  code and are fully unit-tested; `mqttClient.js` is the one thin, obviously-
  correct wrapper that touches the actual MQTT connection. If `mqttClient.js`
  ever grows real logic (not just wiring), pull that logic into a pure module
  first, same as the split already there.
- **Tests:** Node's built-in `node --test`, zero test-framework dependency.
  Run with `npm test`. Prefer testing pure modules directly over mocking the
  broker.
- **Config:** single `.env` at the repo root (`.env.example` is the template),
  loaded via `config.js`, which resolves its own path so cwd doesn't matter —
  same pattern as MQTTPingTracker's `agent/src/config.js` /
  `server/src/config.js`.

## Status

The promise-based core is built and tested: `topic.js` (topic parsing) and
`cache.js` (latest-state store + `waitForNext`) have 8 passing unit tests
between them, and `mqttClient.js` has been sanity-checked live against the
real broker — it correctly picked up both real devices' retained status,
including an LWT-triggered offline one.

The HTTP layer is built: `src/server.js` (Express, routes over `mqttApi`) and
`src/index.js` (entrypoint). Docs are generated from `@openapi` JSDoc blocks
next to each route via `swagger-jsdoc`, served at `/api/docs` through
`swagger-ui-express` — same interactive-docs pattern as `../BTPingAPI`, except
the spec is derived from the route code instead of hand-maintained separately.

PWA gateway work (PLAN.md) is under way. Done: same-origin serving of the
built app (`src/webApp.js`), the `web/` scaffold, the dev simulator (`sim/`),
and the Dockerfile/compose files (built and verified 2026-12-03 with the
dev overlay: gateway healthy, PWA/API/docs served, sim data flowing end to
end, clean SIGTERM shutdown). Deployed on TrueNAS behind a Cloudflare Tunnel
+ Access at `pwa.biztechro.com`.

Alerting landed 2026-12-04: PGlite persistence (`src/db.js`), the location
alert engine (`src/alerts.js` pure, `src/alerting.js` loop), Web Push
(`src/push.js`, `src/alertRoutes.js`), shared ignores, the Cloudflare
Access JWT check (`src/auth.js`, off until `CF_ACCESS_*` are set), and the
PWA's "Alerts on this phone" section + service-worker push handlers.
Verified end to end locally against a stand-in push service; not yet on a
real phone. Not yet implemented: SSE live stream, history proxying,
labels/topology tables.

Never point the simulator (`npm run sim`) at the real broker: it publishes
fake devices that MQTTPingTracker would ingest as real data.

**Not built yet:** no WebSocket layer (the long-poll `/wait` route covers the
common case for now). See DETAILS.md's "Not built yet" section for the rest
(no per-tenant filtering, no gap-fill on reconnect).

## Before deploying anywhere

- [x] Git repo initialized, `.gitignore` covers `node_modules/`/`.env`.
- [x] Graceful shutdown (`SIGTERM`/`SIGINT` drain + close MQTT) in `src/index.js`.
- [ ] **Process supervisor on the deploy target** — nothing currently
      restarts the Node process if it crashes (OOM, uncaught exception).
      Run it under `systemd` or `pm2` on the test server. Not needed for
      running it locally, but shouldn't be skipped once it's deployed
      anywhere persistent.
- No auth/CORS restrictions by design — internal-only deployment, same trust
  boundary as the MQTT broker feeding it. Revisit if that ever changes.
  **→ It changed (2026-12-03):** the PWA gateway will be internet-facing
  via Cloudflare Tunnel, so auth is required before go-live. It also serves
  the PWA from the same origin, so the wide-open `cors()` gets removed rather
  than replaced with an allow-list. See PLAN.md §6. The supervisor item above becomes compose
  `restart: unless-stopped` (PLAN.md §1).
