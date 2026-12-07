import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

// Service worker, scope '/'. It shares the origin with the gateway's API, so
// it must never answer for /api/* (../PLAN.md §1b): only precached app files
// and page navigations outside /api are handled here. Everything else,
// including /api/stream, goes straight to the network.

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// /cdn-cgi/ is Cloudflare's: after a sign-in, Access sends the browser to
// /cdn-cgi/access/authorized to set its session cookie. Answering that from
// cache would drop the cookie and leave the app signed out.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  denylist: [/^\/api(\/|$)/, /^\/health$/, /^\/cdn-cgi\//],
}));

// The page asks for this when the user accepts the "new version" prompt.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// Alert pushes from the gateway (../PLAN.md §8). These run even when the app
// is closed. Payload: { title, body, tag, url, state }. "Back up" reuses the
// "down" tag, so it replaces that notification rather than stacking.
self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(self.registration.showNotification(data.title ?? 'PingTracker', {
    body: data.body ?? '',
    tag: data.tag,
    renotify: Boolean(data.tag), // buzz again when a notice replaces an older one
    requireInteraction: data.state === 'red', // a "down" notice stays until dismissed
    icon: '/icon.svg',
    data: { url: data.url ?? '/' },
  }));
});

// Tapping a notification opens the app at that location: the open window if
// there is one, otherwise a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (existing) {
      await existing.focus();
      try {
        await existing.navigate(url);
      } catch {
        // An uncontrolled page can't be navigated; focusing it is enough.
      }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
