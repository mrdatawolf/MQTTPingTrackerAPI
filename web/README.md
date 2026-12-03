# web/ — MQTTPingTracker PWA

Installable web app (PWA) for viewing [MQTTPingTracker](../../MQTTPingTracker)
status on phones and desktops, with in-app toasts and push notifications.
It is built into this repo's Docker image and served by the gateway from the
same origin (`pwa.biztechro.com`). All data comes from the gateway's `/api`.

**Status:** planning; nothing is built yet. See [TODO.md](TODO.md) and the
backend half in [../PLAN.md](../PLAN.md).

Formerly the separate `MQTTPingTrackerWeb` repo (no commits there; merged in
2026-12-03). Licensed under the repo root [LICENSE](../LICENSE).
