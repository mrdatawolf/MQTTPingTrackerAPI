import path from 'node:path';
import express from 'express';

// Serves the built PWA (web/dist) from the same origin as the API. See
// PLAN.md §1b. Mounted after every API route, so the app owns all paths
// except /api/* and /health.

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

// Vite puts content-hashed files under assets/, so they can be cached
// forever. Everything else (index.html, the service worker, the manifest,
// icons) must be revalidated, or phones keep running a stale app.
export function cacheControlFor(relPath) {
  const p = relPath.split(path.sep).join('/');
  return p.startsWith('assets/') ? IMMUTABLE : REVALIDATE;
}

// True when a request should get the app shell (index.html) instead of a 404:
// a GET/HEAD for a page (it accepts HTML) outside the API's paths.
export function wantsAppShell({ method, path: reqPath, accepts }) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (reqPath === '/health' || reqPath === '/api' || reqPath.startsWith('/api/')) return false;
  return Boolean(accepts('html'));
}

export function mountWebApp(app, webRoot) {
  // Unknown API paths get a JSON 404, never the app shell.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (!webRoot) return;
  const root = path.resolve(webRoot);

  app.use(express.static(root, {
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', cacheControlFor(path.relative(root, filePath)));
    },
  }));

  app.use((req, res, next) => {
    if (!wantsAppShell({ method: req.method, path: req.path, accepts: (t) => req.accepts(t) })) {
      return next();
    }
    res.setHeader('Cache-Control', REVALIDATE);
    res.sendFile(path.join(root, 'index.html'), (err) => {
      if (err) next(err.status === 404 ? undefined : err);
    });
  });
}
