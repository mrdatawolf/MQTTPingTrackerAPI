# web/ — MQTTPingTracker PWA

The installable PWA for MQTTPingTracker status and alerts. It lives inside
the gateway repo and is served by the gateway from the same origin.
**Read TODO.md first** for the frontend plan, and `../PLAN.md` for the
backend half. API contracts are defined in `../PLAN.md` and the gateway's
`@openapi` blocks (`../src/server.js`), so change them there first. A
contract change and its UI change can land in the same commit.

## Related code

- `..` (this repo's root): the **gateway**, the only backend this app talks
  to (live stream, history passthrough, labels/topology, alerts, Web Push).
  It also serves this app's built `dist/`. It is Dockerized and exposed via
  Cloudflare Tunnel at `pwa.biztechro.com` after testing.
- `../../MQTTPingTracker`: agents + durable ingest/history. Its `PLAN.md` is
  the authoritative topic/payload data model. This app never talks to it or
  to the broker directly.

## Constraints to keep in mind

- Same origin as the API: call `/api/...` with relative URLs. No gateway URL
  setting, no CORS. In dev, the Vite server proxies `/api` to the gateway.
- Service-worker scope is `/`: the navigation fallback must deny-list `/api/`
  (including `/api/docs`), and `/api/stream` must never be cached.
- No secrets in the client bundle; anything shipped to the browser is
  readable by whoever loads it.
- iOS push requires Home Screen install (iOS 16.4+), and the permission
  prompt must come from a user gesture.
- Must keep a working local dev path (`npm run dev` in `web/` against the
  gateway's dev profile). This was an explicit requirement.
- Family conventions: small files, factory functions, pure logic separated
  from I/O, `node --test` for pure modules.
- `web/` has its own `package.json` (separate from the gateway's), so the
  gateway's production image doesn't carry frontend dependencies.
