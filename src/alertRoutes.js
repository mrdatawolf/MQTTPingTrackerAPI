import express from 'express';

// Routes for push subscriptions, alerts and shared ignores (PLAN.md §7, §8).
// Kept out of server.js, which was already long; its swagger-jsdoc setup
// reads the @openapi blocks in this file too.

const json = express.json({ limit: '4kb' });
const MAX_ID = 200;

// Validates a browser PushSubscription (subscription.toJSON()).
export function parseSubscription(body) {
  const endpoint = body?.endpoint;
  const keys = body?.keys;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return { error: 'endpoint must be a URL' };
  }
  if (url.protocol !== 'https:' || endpoint.length > 1000) return { error: 'endpoint must be an https URL' };
  const ok = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;
  if (!ok(keys?.p256dh) || !ok(keys?.auth)) return { error: 'keys.p256dh and keys.auth are required' };
  return { subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } };
}

const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= MAX_ID;

/**
 * @openapi
 * components:
 *   schemas:
 *     PushSubscription:
 *       type: object
 *       description: The browser's PushSubscription, as subscription.toJSON() gives it.
 *       required: [endpoint, keys]
 *       properties:
 *         endpoint: { type: string, format: uri }
 *         keys:
 *           type: object
 *           properties:
 *             p256dh: { type: string }
 *             auth: { type: string }
 *     Alert:
 *       type: object
 *       properties:
 *         id: { type: string }
 *         subjectId: { type: string, description: Location id }
 *         label: { type: string, nullable: true }
 *         openedAt: { type: string, format: date-time }
 *         resolvedAt: { type: string, format: date-time, nullable: true }
 *         resolveReason: { type: string, nullable: true, enum: [recovered, ignored, null] }
 *     Ignore:
 *       type: object
 *       properties:
 *         subjectId: { type: string }
 *         ignoredAt: { type: string, format: date-time }
 *         ignoredBy: { type: string, nullable: true, description: Email from Cloudflare Access, when on }
 */
export function mountAlertRoutes(app, { push, store, alerting }) {
  /**
   * @openapi
   * /api/push/vapid-public-key:
   *   get:
   *     summary: The VAPID public key the browser needs to subscribe
   *     responses:
   *       200:
   *         description: The key
   *         content:
   *           application/json:
   *             schema: { type: object, properties: { publicKey: { type: string } } }
   *       503: { description: Push is not configured on this gateway (no VAPID keys) }
   */
  app.get('/api/push/vapid-public-key', (_req, res) => {
    if (!push.enabled) {
      res.status(503).json({ error: 'Push is not configured on this gateway' });
      return;
    }
    res.json({ publicKey: push.publicKey });
  });

  /**
   * @openapi
   * /api/push/subscribe:
   *   post:
   *     summary: Register this browser for alert notifications
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema: { $ref: '#/components/schemas/PushSubscription' }
   *     responses:
   *       201: { description: Subscribed }
   *       400: { description: Not a valid subscription }
   *       503: { description: Push is not configured }
   *   delete:
   *     summary: Stop alert notifications for this browser
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema: { type: object, required: [endpoint], properties: { endpoint: { type: string } } }
   *     responses:
   *       204: { description: Unsubscribed (also when it wasn't subscribed) }
   */
  app.post('/api/push/subscribe', json, async (req, res) => {
    if (!push.enabled) {
      res.status(503).json({ error: 'Push is not configured on this gateway' });
      return;
    }
    const { subscription, error } = parseSubscription(req.body);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    await store.saveSubscription({ ...subscription, userEmail: req.user?.email ?? null });
    res.status(201).json({ ok: true });
  });

  app.delete('/api/push/subscribe', json, async (req, res) => {
    if (typeof req.body?.endpoint === 'string') await store.deleteSubscription(req.body.endpoint);
    res.status(204).end();
  });

  /**
   * @openapi
   * /api/push/test:
   *   post:
   *     summary: Send a test notification to one subscribed browser
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema: { type: object, required: [endpoint], properties: { endpoint: { type: string } } }
   *     responses:
   *       200: { description: The push service accepted it }
   *       404: { description: That browser isn't subscribed (or its subscription has expired) }
   *       502: { description: The push service refused it }
   */
  app.post('/api/push/test', json, async (req, res) => {
    const subscription = typeof req.body?.endpoint === 'string' ? await store.getSubscription(req.body.endpoint) : null;
    if (!subscription || !push.enabled) {
      res.status(404).json({ error: 'This browser is not subscribed' });
      return;
    }
    const result = await push.sendOne(subscription, {
      title: 'Test alert',
      body: 'Alerts are working on this device.',
      tag: 'test',
      url: '/',
      state: 'test',
    });
    if (result.ok) res.json({ ok: true });
    else if (result.gone) res.status(404).json({ error: 'This subscription has expired; enable alerts again' });
    else res.status(502).json({ error: `The push service refused it: ${result.error}` });
  });

  /**
   * @openapi
   * /api/alerts:
   *   get:
   *     summary: Open alerts, and the most recent ones (open or resolved)
   *     responses:
   *       200:
   *         description: Alerts
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 open: { type: array, items: { $ref: '#/components/schemas/Alert' } }
   *                 recent: { type: array, items: { $ref: '#/components/schemas/Alert' } }
   */
  app.get('/api/alerts', async (_req, res) => {
    res.json({ open: alerting.listOpen(), recent: await store.listRecentAlerts(50) });
  });

  /**
   * @openapi
   * /api/ignores:
   *   get:
   *     summary: Locations ignored until they're back up (shared by every phone)
   *     responses:
   *       200:
   *         description: Ignores
   *         content:
   *           application/json:
   *             schema: { type: array, items: { $ref: '#/components/schemas/Ignore' } }
   * /api/ignores/{subjectId}:
   *   put:
   *     summary: Ignore a location until it's green again. Suppresses its alerts and closes an open one quietly.
   *     parameters:
   *       - { name: subjectId, in: path, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: The ignore
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/Ignore' }
   *   delete:
   *     summary: Stop ignoring a location
   *     parameters:
   *       - { name: subjectId, in: path, required: true, schema: { type: string } }
   *     responses:
   *       204: { description: Removed }
   */
  app.get('/api/ignores', (_req, res) => {
    res.json(alerting.listIgnores());
  });

  app.put('/api/ignores/:subjectId', async (req, res) => {
    if (!validId(req.params.subjectId)) {
      res.status(400).json({ error: 'Invalid location id' });
      return;
    }
    res.json(await alerting.ignore(req.params.subjectId, req.user?.email ?? null));
  });

  app.delete('/api/ignores/:subjectId', async (req, res) => {
    await alerting.unignore(req.params.subjectId);
    res.status(204).end();
  });
}
