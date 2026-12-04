# web/ — PWA TODO

Status: project started 2026-12-03. Scaffold built (Vite + vite-plugin-pwa,
custom service worker, a placeholder device list); the real UI isn't. Merged into the gateway repo
the same day (previously the separate `MQTTPingTrackerWeb` repo, planned
for GitHub Pages).

An installable web app (PWA) for phones and desktops. It shows MQTTPingTracker
status and raises alerts as in-app toasts and as push notifications that
arrive while the app is closed. The gateway (this repo's root) builds it
into its Docker image and serves it from the same origin as the API.

This app talks **only** to the gateway's `/api`, never to the MQTT broker or
to MQTTPingTracker's own API. The gateway-side TODO list is `../PLAN.md`;
keep the two in step.

```
phone ──HTTPS──▶ pwa.biztechro.com (Cloudflare Tunnel)
                   └─ gateway container
                        ├─ /      this app (built dist/)
                        └─ /api   gateway ──▶ broker / history API
```

## Why it works without a native app (summary)

- Installable on Android and iOS ("Add to Home Screen").
- Toasts while the app is open are plain JS.
- Notifications while it's **closed** need Web Push. The gateway detects the
  problem and sends the push; the phone's service worker displays it. iOS
  supports this only for apps **installed to the Home Screen**, on iOS 16.4+.
- The page can't watch MQTT in the background. That's why alert detection
  lives in the gateway.

## TODO

### 1. Scaffold
- [x] Pick tooling: **Vite + vanilla JS** (small modules, matching the
      family's no-framework style), and `vite-plugin-pwa` for the manifest and
      service worker. Revisit if the UI outgrows vanilla.
- [x] `web/package.json` (separate from the gateway's), Node ≥26,
      `npm test` via `node --test` for pure modules (formatting, state
      reducers, alert-to-toast mapping). Root `npm test` picks up
      `web/test/*.test.js` too, so one command runs both suites.
- [x] Vite `base: '/'`. Manifest `scope: '/'` and `start_url: '/'`.
- [ ] App icons (192/512 + maskable) and `manifest.webmanifest`
      (`display: standalone`, theme color).
- [x] Service worker (Workbox via `vite-plugin-pwa`, `injectManifest`
      strategy so push handlers can go in `src/sw.js`): `navigateFallback`
      to `index.html` with `navigateFallbackDenylist: [/^\/api\//]`. No
      runtime caching of `/api/stream`. See gateway PLAN §1b.

### 2. Local dev version (for testing)
- [x] `npm run dev` in `web/`: Vite dev server on `http://localhost:5173`,
      with `server.proxy` sending `/api` to `http://localhost:3003`
      (`GATEWAY_URL=` to override). The
      browser sees one origin, as in production, so no CORS. Service
      workers and push work on `localhost` without HTTPS (secure-context
      exception), so desktop Chrome/Edge can test the full flow, push
      included. (SSE through the Vite proxy: check it isn't buffered.)
- [ ] Backend for dev: run the gateway's compose **dev profile** (throwaway
      Mosquitto + traffic simulator, see `../PLAN.md` §2) for an end-to-end
      setup with no real agents. Use the simulator's forced outages to test
      toasts and pushes.
- [ ] Production-like check: `docker compose --profile dev up --build` at the
      repo root serves the built app on `http://localhost:3003`. Use this to
      check that service-worker caching and the update flow behave as they
      will in production.
- [ ] Testing on a real phone: phones need HTTPS for install and push. Use
      one throwaway `cloudflared tunnel --url http://localhost:3003` against
      the compose stack, which serves both the app and the API. Write the
      exact steps in the root DETAILS.md once tried.
- [ ] Dev-only "mock gateway" switch (canned data in the browser) for UI
      work with no backend running. Optional, but cheap.
- [ ] A visible environment badge (DEV / PROD + build version) so testers
      always know what they're looking at.

### 3. Setup / onboarding
- [ ] Sign-in: depends on the gateway's auth decision (`../PLAN.md` §6).
      With Cloudflare Access there's no login screen here, because Access
      handles it before the app loads. With app-level login, there's a
      first-run screen to enter a device token, which the gateway exchanges
      for a session cookie. Either way, no gateway URL field: the API is
      always same-origin `/api`.
- [ ] "Install this app" guidance, with an iOS-specific Home Screen walkthrough
      (iOS push won't work until the app is installed).
- [x] Notification permission request, triggered by a user tap (required by
      iOS/Safari), followed by `PushManager.subscribe` with the gateway's VAPID
      public key and `POST /api/push/subscribe`. "Alerts on this phone"
      section (`src/push.js`, `src/pushControls.js`); explains iOS
      not-installed, blocked permission and server-not-configured cases.
- [x] "Send test notification" button (gateway `POST /api/push/test`).
- [ ] Handle an expired session (401, or an Access login redirect on a
      `fetch`): show a "sign in again" prompt instead of failing silently.

### 4. Dashboard
- [ ] Device list: online/offline from status, last seen, last error.
- [ ] Per-target live latency/loss from `/api/stream` (SSE), with automatic
      reconnect and a "connection lost" banner.
- [ ] History charts from the gateway's `/api/history/*` passthrough.
- [ ] Display names from the gateway's shared labels/topology (UUIDs are all
      that's on the wire), with a settings screen to edit them.

### 5. Alerts in the app
- [ ] In-app toasts for alert open/resolve events from the live stream.
- [ ] Alert list/history view; tapping a push notification deep-links here
      (same-origin path, e.g. `/alerts/<id>`, served by the gateway's SPA
      fallback).
- [x] Service worker: `push` handler (show notification, `tag` per alert so
      updates replace earlier ones; "down" stays until dismissed) and
      `notificationclick` (focus/open the app at `/?location=<id>`).

### 6. Offline & updates
- [ ] Cache the app shell so it opens offline and shows last-known state,
      clearly marked as stale.
- [ ] "New version available — reload" prompt when the service worker
      updates. App and API ship in one image, so a new version can assume
      the matching API.

### 7. Deploy
- [ ] Nothing separate: the gateway's multi-stage Dockerfile runs
      `npm ci && npm run build` in `web/` and serves `dist/` (`../PLAN.md` §1).
- [ ] Production URL: `https://pwa.biztechro.com` (after the Cloudflare
      Tunnel is live).

## Open questions

- Per-user alert preferences vs. one shared alert set at first.
