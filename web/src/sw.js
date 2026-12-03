import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

// Service worker, scope '/'. It shares the origin with the gateway's API, so
// it must never answer for /api/* (../PLAN.md §1b): only precached app files
// and page navigations outside /api are handled here. Everything else,
// including /api/stream, goes straight to the network.

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  denylist: [/^\/api(\/|$)/, /^\/health$/],
}));

// The page asks for this when the user accepts the "new version" prompt.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// TODO(web/TODO.md §5): push and notificationclick handlers.
