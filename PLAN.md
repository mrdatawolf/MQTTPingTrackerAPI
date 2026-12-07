# MQTTPingTrackerAPI — PWA Gateway Plan

Status: direction agreed 2026-12-03; nothing in this file is built yet.
Revised 2026-12-03: the gateway also **serves the PWA** from the same origin.
The PWA will not be hosted on GitHub Pages (see "Hosting decision" below).
The PWA source lives in `web/` in this repo (merged in from the former
`MQTTPingTrackerWeb` repo, 2026-12-03). `web/TODO.md` is the frontend half of
this plan.

## Why this repo, and what changes

This repo already exists to hold the MQTT connection on the frontend's
behalf (see DETAILS.md "Why this exists as its own service"). The phone PWA needs
exactly that, plus a few things a static site can't do. This repo is
therefore growing from an "internal live-data API" into **the only backend
the PWA talks to, and the server that delivers the PWA itself**:

```
Phones (installed PWA)
   │  HTTPS, one origin: pwa.biztechro.com (Cloudflare Tunnel)
   ▼
MQTTPingTrackerAPI  (Docker Compose)          MQTTPingTracker/server
  ├─ /            built PWA (static)  ──HTTP──▶ /api/rollups, /api/status-events
  ├─ /api/stream  live stream (SSE)              (stays internal, unchanged)
  ├─ /api/history/*  history passthrough
  ├─ alert engine + Web Push sender
  ├─ push subscriptions, alert state,
  │  labels/topology (PGlite on a volume)
  └─ MQTT subscriber (unchanged core)
   ▲
Mosquitto (stays private: no WebSocket listener, no public exposure)
```

Consequences worth remembering:

- **The broker never faces the internet.** Only this service talks MQTT, so
  no `wss://` listener or broker certificate is needed.
- **One origin for everything.** The app and its API share
  `pwa.biztechro.com`, so there is no CORS in production. Cookies just work,
  including for `EventSource` and the service worker. Cloudflare Access
  becomes a real auth option (§6).
- **The app and the API ship together.** One image, one version. API contract
  changes and the matching UI changes deploy in one step, so the app never
  runs against an older or newer API.
- **MQTTPingTracker keeps its "no server-side alerting" decision.** Alerting
  lives here, not in the durable ingest service.
- **This service now owns state.** It used to be in-memory only; push
  subscriptions, alert state and labels/topology must survive restarts.
- **The "no auth / no CORS, internal only" stance in CLAUDE.md no longer
  holds** once the tunnel is up. Auth is a prerequisite for going live.

## Hosting decision (2026-12-03)

The earlier plan had the PWA on GitHub Pages calling the gateway
cross-origin. Since the gateway is moving into Docker anyway, it now serves
the built PWA too. Reasons:

- No CORS allow-list to maintain, and no cross-origin auth problems:
  `EventSource` can't send headers, but it does send same-origin cookies, and
  Cloudflare Access cookies work.
- The PWA no longer needs a "gateway URL" setup field: the API is always
  `/api` on the same origin.
- The source can stay private, and there's no public site that exposes
  internal hostnames. (Pages sites are public, and Pages on a private repo
  needs a paid plan.)
- Phone testing needs one tunnel instead of two.
- Cost: the gateway image now has a frontend build step. It also owns static
  caching headers, and service-worker scope matters (§1b).

**Source layout (decided 2026-12-03):** the PWA lives in `web/` in this
repo, with its own `package.json`, `npm run dev` and `TODO.md`. That gives one
checkout and one image, and an API contract change ships in the same commit
as its UI change. The separate `MQTTPingTrackerWeb` repo (which had no
commits) is retired. Keeping `web/` dependencies separate from the gateway's
`package.json` keeps frontend tooling out of the runtime image.

## TODO

### 1. Containerize
Written 2026-12-03 but **not yet built or run**: Docker isn't installed on
the dev machine. The app serving, simulator and Vite proxy were checked
without Docker (in-process broker + bare Node).

- [ ] First real `npm run stack:dev` / `docker compose build`. Check the
      healthcheck, the non-root `/data` volume permissions, and the
      simulator → Mosquitto → gateway path inside the compose network.
- [x] Multi-stage `Dockerfile`:
      1. **web build stage**: `node:22-alpine`, copy `web/`,
         `npm ci && npm run build` → `web/dist/`.
      2. **runtime stage**: `node:22-alpine`, `npm ci --omit=dev` for the
         gateway, copy `dist/` to `/app/public`. Run as non-root.
         `HEALTHCHECK` on `/health`.
- [x] `.dockerignore`: `node_modules`, `web/node_modules`, `web/dist`,
      `.env`, `.git`, so local builds don't leak into the image.
- [x] `compose.yaml`: `gateway` service built from the repo root,
      `restart: unless-stopped` (this replaces the open "process supervisor"
      item in CLAUDE.md), a named volume at `/data` for the database, and
      `.env` via `env_file`.
- [x] Broker address inside the container: `MQTT_HOST=localhost` points at the
      container itself. Document `host.docker.internal` (with
      `extra_hosts: ["host.docker.internal:host-gateway"]` on Linux) or the
      broker's static IP.
- [x] `cloudflared` service under a compose **profile** (`--profile tunnel`),
      configured with `TUNNEL_TOKEN` from `.env`. Off by default so local
      testing never exposes anything. Hostname: `pwa.biztechro.com`, serving
      both the app and the API (the user is setting up the tunnel after
      testing). TLS terminates at Cloudflare, so no Caddy/cert handling in
      compose.

### 1b. Serving the PWA
- [x] `WEB_ROOT` env var (default `/app/public` in the container; unset in
      bare-Node dev means "don't serve the app"). `express.static` on it,
      mounted **after** the `/api` and `/health` routes.
- [x] SPA fallback: any `GET` that isn't `/api/*` or `/health`, and accepts
      `text/html`, gets `index.html`. Unknown `/api/*` paths must still return
      a JSON 404, never the app shell.
- [x] Bare-Node option: set `WEB_ROOT=./web/dist` after `npm run build` in
      `web/` to serve the built app without Docker.
- [x] Cache headers: `index.html`, `sw.js` (or whatever the service worker
      file is called) and `manifest.webmanifest` get `Cache-Control: no-cache`.
      Hashed assets under `assets/` get
      `public, max-age=31536000, immutable`. Getting this wrong breaks the
      PWA's update flow.
- [x] Service worker scope is `/`, so it sees `/api` requests too. The PWA's
      navigation fallback must deny-list `/api/` (including `/api/docs`) and
      must never cache `/api/stream`. That work lives in the PWA repo, but
      note it here because the paths are defined here.
- [x] Keep all API routes under `/api` (already true except `/health`), so
      the app owns every other path.

### 2. Local dev / test stack
- [x] Keep `npm run dev` (bare Node, `--watch`) working against any broker,
      API only.
- [x] PWA development: `npm run dev` in `web/` starts Vite (`:5173`), which **proxies
      `/api` to `http://localhost:3003`**. The browser then sees one origin in
      dev too, so dev needs no CORS. This replaces the earlier
      `VITE_GATEWAY_URL` approach.
- [x] Full-stack check: `npm run stack:dev` builds the real image (app +
      API) on `http://localhost:3003`. Service workers and push work on
      `localhost` without HTTPS.
- [x] Dev stack is an **overlay file**, `compose.dev.yaml`, not a
      `--profile dev`: a profile can add services but can't repoint the
      gateway's `MQTT_HOST`, and an overlay can. It adds a throwaway
      **Mosquitto** (`localhost:1884`) and a **simulator** (`sim/`) that
      publishes fake `status` / `live` / `rollup` traffic for 3 made-up
      devices and 8 targets (`sim/fixture.js`, fixed UUIDs). Payloads
      match the real agent, including its LWT and rollup math.
- [x] Simulator controls to force scenarios on demand (device goes offline
      via LWT-style status, target loss streak, recovery), so alerts and toasts
      can be tested without breaking a real network. Put the scenario logic
      in a pure module (repo convention) and keep the MQTT wiring thin.
      → HTTP control on `:3004`: device offline/online, target
      normal/slow/flaky/down, reset (see DETAILS.md "Docker").
- [x] Alternative for realistic data: point a real MQTTPingTracker agent at
      the dev Mosquitto (`MQTT_HOST=localhost`, dev port).
- [ ] Real-phone testing: one throwaway `cloudflared tunnel --url
      http://localhost:3003` against the compose stack, which serves both the
      app and the API. Write the exact steps in DETAILS.md once tried.
- [x] `.env.example` gains every new variable with dev-safe defaults.

### 3. Real-time stream to the browser
- [ ] **SSE** at `GET /api/stream`. It's one-way (all we need), reconnects
      automatically, and works through Cloudflare Tunnel. Send periodic
      comment heartbeats so idle connections aren't dropped by the tunnel.
- [ ] Auth is now simple: same-origin `EventSource` sends cookies, so the
      earlier "headers vs. query-string token" problem goes away once auth is
      cookie-based (§6).
- [ ] Optional per-subscriber filtering (by device/target) so a phone
      doesn't receive every live ping from every site.
- [ ] Existing long-poll `/wait` routes and legacy `/api/samples*` stay as
      they are.

### 4. History passthrough
- [ ] `HISTORY_API_URL` env var (MQTTPingTracker server, e.g.
      `http://<host>:3002`). Proxy `GET /api/history/rollups` and
      `/api/history/status-events` with the same query params. MQTTPingTracker's
      API stays internal.

### 5. Persistence
- [x] PGlite at `DB_PATH` (default `/data/gateway` in the container,
      `data/gateway` bare-Node), consistent with the rest of the family.
      `src/db.js`, append-only migrations in a `schema_version` table.
- [x] Tables (2026-12-04): `push_subscriptions` (endpoint, keys, user,
      created/last-ok), `alerts` (open and resolved; open ones stop a restart
      re-firing them), `ignores` (shared, §7b), `settings` (latency, §7a).
- [ ] Still to add: `labels` (client/location/device/target UUID → display
      name, category, host-for-display), `topology` (target → parent
      target). `alert_rules` only if rules become editable; today they're
      fixed in `src/alerts.js`.
- [ ] Labels and topology move here from "frontend-side" (MQTTPingTracker
      PLAN.md) so every phone sees the same names. CRUD endpoints for the PWA's
      settings screen. Note this in MQTTPingTracker's PLAN.md once built.

### 6. Auth (required before the tunnel goes live)
- [ ] Same origin means the session can be a cookie, which covers page
      loads, `fetch`, `EventSource` and the service worker. Pick one:
      - **Cloudflare Access** in front of the tunnel (recommended first
        try). It handles identity at the edge, with no login code here. The
        gateway also verifies the `Cf-Access-Jwt-Assertion` header against
        the team's public keys, so a request that bypasses the tunnel is
        still rejected. The JWT's email gives a user identity for push
        subscriptions and future per-user preferences. **Test on iOS
        early:** an installed iOS PWA has its own cookie store, and an
        expired Access session redirects to a login page inside the
        standalone app. Set a long Access session duration for this app.
      - **App-level login** (fallback if Access fights the installed PWA): a
        device token is issued from an admin endpoint/CLI and entered once on
        the setup screen. The gateway exchanges it for an `HttpOnly`,
        `Secure`, `SameSite=Strict` session cookie.
- [x] **Cloudflare Access** is live in front of `pwa.biztechro.com`
      (seen 2026-12-04). The gateway's JWT check is built (`src/auth.js`,
      `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`, off when unset; `/health`
      exempt). Switch it on in TrueNAS once LAN-port testing is done.
- [x] Expired-session handling in the PWA (2026-12-07). Without a session,
      Access answers every request with a 302 to its login site, which a
      `fetch` can't follow. The app's `/api` calls don't follow redirects
      (`web/src/api.js`), so a redirect or a 401 means "signed out". The app
      then does a full page load of `GET /api/login?to=<page>`: `/api` is
      outside the service worker, so it reaches Access, which shows its
      login, and the gateway redirects back. It goes there on its own when
      the app is on screen, at most once every 2 minutes; otherwise it shows
      a "Sign in" banner. The service worker also leaves `/cdn-cgi/` alone,
      because Access sets its cookie at `/cdn-cgi/access/authorized` after a
      login, and serving the cached app there would drop that cookie.
- [ ] iOS installed-PWA test against Access (session expiry inside the
      standalone app). The flow above was verified in desktop Chromium
      against a stand-in for Access, not yet on a phone.
- [x] Remove the current wide-open `cors()` from `src/server.js`. Nothing
      legitimate calls the API cross-origin any more, since dev uses the Vite
      proxy. Add a `CORS_ORIGINS` allow-list only if a real cross-origin
      client appears later.
- [ ] Decide whether `/api/docs` stays reachable in production (behind auth)
      or is dev-only.
- [ ] Rate-limit auth failures (app-level option only).
- [ ] Web Push delivery doesn't pass through Access (the push service
      delivers it to the phone directly), so notifications keep arriving
      when the session has expired. Opening one may still require logging in.

### 7a. Check health state (decided 2026-12-03)
The gateway, not the PWA, decides each check's colour, so the screen, every
phone and the pushes all agree. The client only paints what it's given.
- [x] Pure module (`src/health.js`), type-agnostic: per check, a
      consecutive-miss counter → `green` / `yellow` (1 miss) / `red`
      (2 misses) / `unknown`. One success returns it to green. Thresholds
      are `.env` settings (`HEALTH_YELLOW_AFTER`, `HEALTH_RED_AFTER`).
      Held in memory, not PGlite: after a restart everything is rebuilt
      from the next results. `GET /api/checks[/:deviceId/:targetId]`.
- [x] A **miss** is: a failed result, a result over the latency limit, or no
      result within 2× that check's expected interval, plus one more miss
      per further interval (so a stalled reporter can't stay green).
- [x] Latency limit is **one global value** (decided 2026-12-03, not per
      check): `HEALTH_LATENCY_MS` default 500, changed at runtime from the
      PWA's slider via `PUT /api/settings`. Applies from each check's next
      result.
- [x] Keep the latency setting across restarts: `settings` table (§5).
- [x] Device offline (status/LWT) → its checks show `unknown` (grey), not
      red. After it comes back they stay `unknown` until a result arrives,
      but the stale clock starts at the online status.
- [ ] Ping interval is one setting (`HEALTH_PING_INTERVAL_MS`), so agents
      configured with a different interval would be judged against the wrong
      one. Infer per check from observed gaps if that ever happens.
- [ ] Yellow never pushes. Red pushes only after it has held for a short
      while (§7 debounce). Done for **locations** (§7b → §7); MQTTPingTracker
      check transitions are still only logged.
- [ ] **Later (not in the first PWA version):** BiztechMQTTServerFrameWork
      checks, which publish to the same broker on
      `{projectId}/{systemId}/checks/{checkId}` (retained). Add a per-type
      evaluator for each, feeding the same counter: `icmp`/`tcp`
      (`available`, `latencyMs`), `file_mtime`/`db_currency` (`ageSeconds`
      vs. a max age the gateway stores; they publish no verdict) and
      `dated_file_exists` (`ok`). Expected interval is the check's
      `refreshMinutes`, so a 10-minute check takes ~20–30 min to go red.

### 7b. Location health from connection tests (decided 2026-12-03)
**The PWA's main view.** It replaces the MQTTPingTracker view in the app
"for now" (that data stays in the API). Source: BiztechMQTTServerFrameWork
on the same broker, `connections/<subjectId>/<projectId>/<systemId>/<checkId>`
(retained). A *location* is the subject; each *watcher* is the server
publishing it (`<projectId>/<systemId>`, with a retained
`<projectId>/<systemId>/heartbeat` every minute). All are `icmp`, every
minute, today. `src/connections.js` (pure) + `src/frameworkTopic.js`;
`GET /api/connections`.
- [x] Each view (one watcher's check of one location) uses the §7a counter
      and the same global latency limit: down at 2 misses.
- [x] A watcher's results are **ignored** if its heartbeat is older than
      2.5 min, its results stopped (2× interval), or it sees most of its
      locations down while the other watchers mostly see them up (the
      "everything from Vance went red because Vance went down" case).
      The "others see them up" condition keeps a real regional outage red
      instead of ignoring every watcher.
- [x] Location, from trusted fresh views only: **≥ 50% down → red once it
      has held 3 minutes** (yellow "confirming" until then), some down →
      yellow, none → green, no trusted view → unknown. The 3-minute hold
      exists so a dying watcher is ruled out (2.5 min heartbeat) before
      its last failures can turn anything red; keep `heartbeatStaleMs <
      redHoldMs`.
- [x] Retained results carry their own timestamps and `consecutiveFailures`,
      so after a restart a long-down location is red at once and a
      long-dead watcher is ignored at once.
- [x] **Ignore until green** (decided 2026-12-03), e.g. Alton, which is
      down for months: a per-browser localStorage list (`web/src/ignores.js`),
      not shared between phones. An ignore ends when the location is green,
      or when the gateway's `lastGreenAt` is later than the ignore (it
      recovered while the app was closed). `lastGreenAt` is in memory, so a
      gateway restart during a short recovery can miss it.
- [x] Ignores moved to the gateway (2026-12-04): `ignores` table,
      `/api/ignores`, shared by all phones, and they suppress pushes. They
      end when the location is green. Each browser hands its old
      localStorage list over once.
- [ ] Simulator support for connection tests (the dev stack can't force
      these scenarios yet; covered by unit tests and a read-only run
      against the real broker).
- [x] Location state feeds the alert engine (§7); red is the push
      trigger. SSE (§3) still to do.
- [ ] Watcher display names come from check labels ("(from Vance)"); move
      to the shared labels table (§5) when it exists.

### 7. Alert engine
Built 2026-12-04 for **locations** (§7b), which is what the PWA shows.
- [x] Pure module (`src/alerts.js`): takes the current locations, emits
      `open` / `resolve` / `unignore` actions. `src/alerting.js` runs it
      every 5 s, stores the result (§5) and pushes (§8).
- [x] Rule: a red location opens an alert (connections.js's 3-minute red
      hold is the debounce). Green held `ALERT_RESOLVE_HOLD_MS` (2 min)
      resolves it with a "back up" notice (the hysteresis). Yellow/unknown
      keep it open. Nothing opens or resolves in the first 30 s after
      start, while retained results are still arriving.
- [ ] MQTTPingTracker rules, if wanted (the PWA doesn't show these today):
      device offline (status/LWT) for ≥ N min; target loss ≥ X% over a
      window, or ≥ N consecutive failed live pings; latency above a
      threshold (optional).
- [ ] Topology suppression: if a parent target is down, suppress child
      alerts and attribute to the parent (this is what the topology graph is
      for).
- [x] Restart safety: open alerts are in the database, so a restart with
      a location still red doesn't push again (checked end to end
      2026-12-04).

### 8. Web Push
Built 2026-12-04 (`src/push.js`, `src/alertRoutes.js`). Checked end to end
against a local stand-in push service that decrypts like a phone; not yet
on a real phone.
- [x] `web-push` package. VAPID keypair generated on first start and kept
      in the `settings` table, with the subscriptions that depend on it;
      `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` in `.env` override it
      (`npm run vapid:generate`). `VAPID_SUBJECT=mailto:…` is the one
      required setting.
- [x] Endpoints: `GET /api/push/vapid-public-key`,
      `POST /api/push/subscribe`, `DELETE /api/push/subscribe`,
      `POST /api/push/test` (sends a test notification to `{ endpoint }`).
- [x] Delete subscriptions on 404/410 from the push service.
- [x] `Urgency: high` (so Android's Doze doesn't hold it back), TTL 6 h.
- [x] Payload: short title/body, a `tag` per location so "back up" replaces
      "down", and a same-origin deep link `/?location=<id>` (expands and
      scrolls to it).
- [ ] Everyone subscribed gets every alert (open question below).
- [ ] Push subscriptions are tied to the origin. Moving the app to another
      hostname later means every phone has to subscribe again, so settle
      `pwa.biztechro.com` before inviting real users.
- [ ] iOS: push only reaches PWAs installed to the Home Screen (iOS 16.4+).
      Nothing to do server-side, but keep payloads small.

### 9. Docs & housekeeping
- [x] Update README (routes table, Docker usage, local dev profile) and
      CLAUDE.md "Status" as pieces land.
- [x] `.claude/settings.json` allow-paths still point at
      `/home/patrick/Documents/Github/MQTTPingTracker` and `.../BTPingAPI`;
      the repos now live under `.../Github/BT/`. Fix those paths.
- [x] Move the PWA notes into `web/` (`CLAUDE.md`, `TODO.md`, `README.md`),
      updated for same-origin hosting. The old `../MQTTPingTrackerWeb`
      folder can be deleted.
- [ ] DETAILS.md: document the `web/` layout, and how to run the app in dev
      (Vite proxy) and in prod (Docker).

## Open questions

- Cloudflare Access vs. app-level login: settle it after testing Access in an
  installed iOS PWA (§6).
- Per-user alert preferences (which clients/sites each phone cares about),
  or one shared alert set for everyone at first?
