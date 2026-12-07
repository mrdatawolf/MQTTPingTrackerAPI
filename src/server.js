import express from 'express';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { fileURLToPath } from 'node:url';
import { mountWebApp } from './webApp.js';
import { mountAlertRoutes } from './alertRoutes.js';
import { parseSettingsPatch } from './health.js';
import { safeReturnPath } from './auth.js';
// Root package.json is the one version number: bump it there and both the
// API docs and the PWA badge (web/vite.config.js) follow.
import pkg from '../package.json' with { type: 'json' };

// The only file that speaks HTTP. Routes are thin wrappers around the
// mqttApi promises from mqttClient.js — no cache/broker access happens here.
// The OpenAPI spec at /api/docs is built from the @openapi JSDoc blocks below
// via swagger-jsdoc, so a route's docs live next to its handler instead of in
// a separately maintained spec that can drift out of sync.

const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'MQTTPingTrackerAPI',
      version: pkg.version,
      description: 'Live ping and device-status data from the MQTTPingTracker broker, read over HTTP.',
    },
    components: {
      schemas: {
        DeviceStatus: {
          type: 'object',
          properties: {
            clientId: { type: 'string' },
            locationId: { type: 'string' },
            deviceId: { type: 'string' },
            online: { type: 'boolean' },
            ts: { type: 'string' },
            lastError: { type: 'string' },
            receivedAt: { type: 'string', format: 'date-time' },
          },
        },
        Sample: {
          type: 'object',
          properties: {
            clientId: { type: 'string' },
            locationId: { type: 'string' },
            deviceId: { type: 'string' },
            targetId: { type: 'string' },
            kind: { type: 'string', enum: ['live', 'rollup'] },
            data: { type: 'object' },
            receivedAt: { type: 'string', format: 'date-time' },
          },
        },
        CheckHealth: {
          type: 'object',
          description: 'A check\'s colour, decided by the gateway (PLAN.md §7a).',
          properties: {
            clientId: { type: 'string' },
            locationId: { type: 'string' },
            deviceId: { type: 'string' },
            targetId: { type: 'string' },
            type: { type: 'string', enum: ['ping'] },
            state: { type: 'string', enum: ['green', 'yellow', 'red', 'unknown'] },
            reason: { type: 'string', nullable: true, enum: ['failed', 'slow', 'no-data', 'device-offline', null] },
            misses: { type: 'integer', description: 'Consecutive misses, including overdue results' },
            since: { type: 'string', format: 'date-time', description: 'When it entered this state' },
            intervalMs: { type: 'integer' },
            lastResult: { type: 'object', nullable: true },
            lastSeenAt: { type: 'string', format: 'date-time' },
            checkedAt: { type: 'string', format: 'date-time' },
          },
        },
        ConnectionView: {
          type: 'object',
          description: 'One watching server\'s view of a location.',
          properties: {
            watcher: { type: 'string', description: 'Watcher name, from the check label ("from Vance")' },
            watcherKey: { type: 'string', description: 'projectId/systemId of the watching server' },
            checkId: { type: 'string' },
            label: { type: 'string' },
            host: { type: 'string' },
            state: { type: 'string', enum: ['green', 'yellow', 'red'] },
            reason: { type: 'string', nullable: true, enum: ['failed', 'slow', null] },
            misses: { type: 'integer' },
            available: { type: 'boolean', nullable: true },
            latencyMs: { type: 'number', nullable: true },
            packetLoss: { type: 'number', nullable: true },
            error: { type: 'string', nullable: true },
            lastSeenAt: { type: 'string', format: 'date-time' },
            ignored: {
              type: 'string', nullable: true, enum: ['no-heartbeat', 'no-results', 'disagrees', 'stale', null],
              description: 'Why this view isn\'t counted, or null if it is',
            },
          },
        },
        Location: {
          type: 'object',
          properties: {
            subjectId: { type: 'string' },
            label: { type: 'string' },
            state: { type: 'string', enum: ['green', 'yellow', 'red', 'unknown'] },
            reason: { type: 'string', nullable: true, enum: ['partial', 'confirming', 'down', 'no-watchers', null] },
            since: { type: 'string', format: 'date-time' },
            downSince: { type: 'string', format: 'date-time', nullable: true },
            lastGreenAt: {
              type: 'string', format: 'date-time', nullable: true,
              description: 'Last time it was green (in memory; null after a restart until next green).',
            },
            watchersDown: { type: 'integer' },
            watchersCounted: { type: 'integer' },
            views: { type: 'array', items: { $ref: '#/components/schemas/ConnectionView' } },
            ignored: {
              allOf: [{ $ref: '#/components/schemas/Ignore' }], nullable: true,
              description: 'Set when someone ignored this location until it is back up. Shared by every phone; ends by itself when the location is green.',
            },
            alert: {
              allOf: [{ $ref: '#/components/schemas/Alert' }], nullable: true,
              description: 'The open alert for this location, if any.',
            },
          },
        },
        Watcher: {
          type: 'object',
          properties: {
            key: { type: 'string' },
            projectId: { type: 'string' },
            systemId: { type: 'string' },
            name: { type: 'string' },
            trusted: { type: 'boolean' },
            reason: { type: 'string', nullable: true, enum: ['no-heartbeat', 'no-results', 'disagrees', null] },
            lastHeartbeatAt: { type: 'string', format: 'date-time', nullable: true },
            locations: { type: 'integer' },
          },
        },
        HealthSettings: {
          type: 'object',
          properties: {
            latencyMs: { type: 'integer', description: 'A ping slower than this counts as a miss' },
            yellowAfter: { type: 'integer' },
            redAfter: { type: 'integer' },
            pingIntervalMs: { type: 'integer' },
            staleFactor: { type: 'integer' },
          },
        },
        LiveSample: {
          allOf: [
            { $ref: '#/components/schemas/Sample' },
            { type: 'object', properties: { kind: { type: 'string', enum: ['live'] } } },
          ],
        },
        Rollup: {
          allOf: [
            { $ref: '#/components/schemas/Sample' },
            { type: 'object', properties: { kind: { type: 'string', enum: ['rollup'] } } },
          ],
        },
      },
    },
  },
  apis: [fileURLToPath(import.meta.url), fileURLToPath(new URL('./alertRoutes.js', import.meta.url))],
});

const MIN_WAIT_MS = 1_000;
const MAX_WAIT_MS = 60_000;
const DEFAULT_WAIT_MS = 15_000;

function getTimeoutMs(value) {
  const requested = parseInt(value, 10);
  return Number.isFinite(requested)
    ? Math.min(Math.max(requested, MIN_WAIT_MS), MAX_WAIT_MS)
    : DEFAULT_WAIT_MS;
}

// options.webRoot: directory holding the built PWA (web/dist). Unset means
// API only, which is how bare-Node dev and the unit tests run.
// options.auth: Cloudflare Access middleware (auth.js), or null when off.
// options.alerting/push/store: alerts, Web Push and the database; without
// them (unit tests) those routes aren't mounted.
// No cors(): the PWA is served from this origin, and dev goes through the
// Vite proxy, so nothing legitimate calls the API cross-origin (PLAN.md §6).
export function createApp(mqttApi, { webRoot, auth, alerting, push, store } = {}) {
  const app = express();
  if (auth) app.use(auth);

  /**
   * @openapi
   * /health:
   *   get:
   *     summary: Health check
   *     responses:
   *       200:
   *         description: Service is up
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 ok: { type: boolean }
   *                 service: { type: string }
   *                 version: { type: string, description: From package.json }
   */
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'mqttpingtrackerapi', version: pkg.version });
  });

  /**
   * @openapi
   * /api/login:
   *   get:
   *     summary: Sign-in page hop for the PWA
   *     description: >
   *       The app opens this as a full page when its Cloudflare Access session
   *       has run out. It lives under /api so the service worker never answers
   *       it from cache: the request reaches Cloudflare, which shows its
   *       sign-in and then lets the request through. Here it just sends the
   *       browser back into the app.
   *     parameters:
   *       - in: query
   *         name: to
   *         schema: { type: string, default: / }
   *         description: Path on this site to go back to. Anything else means /.
   *     responses:
   *       302:
   *         description: Signed in; redirect back into the app
   */
  app.get('/api/login', (req, res) => {
    res.set('cache-control', 'no-store').redirect(302, safeReturnPath(req.query.to));
  });

  /**
   * @openapi
   * /api/devices:
   *   get:
   *     summary: List the latest known status for every device seen since startup
   *     responses:
   *       200:
   *         description: Array of device status records
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items: { $ref: '#/components/schemas/DeviceStatus' }
   */
  app.get('/api/devices', async (_req, res) => {
    res.json(await mqttApi.getAllDeviceStatuses());
  });

  /**
   * @openapi
   * /api/devices/{deviceId}:
   *   get:
   *     summary: Get the latest known status for one device
   *     parameters:
   *       - name: deviceId
   *         in: path
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The device's status record
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/DeviceStatus' }
   *       404:
   *         description: No status has been seen for this device
   */
  app.get('/api/devices/:deviceId', async (req, res) => {
    const status = await mqttApi.getDeviceStatus(req.params.deviceId);
    if (!status) {
      res.status(404).json({ error: 'No status seen for this device' });
      return;
    }
    res.json(status);
  });

  /**
   * @openapi
   * /api/live:
   *   get:
   *     summary: List the latest live ping for every device+target seen since startup
   *     responses:
   *       200:
   *         description: Array of live ping records
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items: { $ref: '#/components/schemas/LiveSample' }
   */
  app.get('/api/live', async (_req, res) => {
    res.json(await mqttApi.getAllLatestLive());
  });

  /**
   * @openapi
   * /api/live/{deviceId}/{targetId}:
   *   get:
   *     summary: Get the latest live ping for one device+target
   *     parameters:
   *       - { name: deviceId, in: path, required: true, schema: { type: string } }
   *       - { name: targetId, in: path, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: The latest live ping
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/LiveSample' }
   *       404: { description: No live ping has been seen for this device+target }
   */
  app.get('/api/live/:deviceId/:targetId', async (req, res) => {
    const sample = await mqttApi.getLatestLive(req.params.deviceId, req.params.targetId);
    if (!sample) {
      res.status(404).json({ error: 'No live ping seen for this device+target' });
      return;
    }
    res.json(sample);
  });

  /**
   * @openapi
   * /api/live/{deviceId}/{targetId}/wait:
   *   get:
   *     summary: Long-poll for the next live ping for one device+target
   *     parameters:
   *       - { name: deviceId, in: path, required: true, schema: { type: string } }
   *       - { name: targetId, in: path, required: true, schema: { type: string } }
   *       - { name: timeoutMs, in: query, required: false, schema: { type: integer, default: 15000 } }
   *     responses:
   *       200:
   *         description: The next live ping
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/LiveSample' }
   *       504: { description: Timed out waiting for a live ping }
   */
  app.get('/api/live/:deviceId/:targetId/wait', async (req, res) => {
    try {
      res.json(await mqttApi.waitForNextLive(
        req.params.deviceId,
        req.params.targetId,
        getTimeoutMs(req.query.timeoutMs),
      ));
    } catch {
      res.status(504).json({ error: 'Timed out waiting for a live ping' });
    }
  });

  /**
   * @openapi
   * /api/rollups:
   *   get:
   *     summary: List the latest rollup for every device+target seen since startup
   *     responses:
   *       200:
   *         description: Array of rollup records
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items: { $ref: '#/components/schemas/Rollup' }
   */
  app.get('/api/rollups', async (_req, res) => {
    res.json(await mqttApi.getAllLatestRollups());
  });

  /**
   * @openapi
   * /api/rollups/{deviceId}/{targetId}:
   *   get:
   *     summary: Get the latest rollup for one device+target
   *     parameters:
   *       - { name: deviceId, in: path, required: true, schema: { type: string } }
   *       - { name: targetId, in: path, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: The latest rollup
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/Rollup' }
   *       404: { description: No rollup has been seen for this device+target }
   */
  app.get('/api/rollups/:deviceId/:targetId', async (req, res) => {
    const rollup = await mqttApi.getLatestRollup(req.params.deviceId, req.params.targetId);
    if (!rollup) {
      res.status(404).json({ error: 'No rollup seen for this device+target' });
      return;
    }
    res.json(rollup);
  });

  /**
   * @openapi
   * /api/rollups/{deviceId}/{targetId}/wait:
   *   get:
   *     summary: Long-poll for the next rollup for one device+target
   *     parameters:
   *       - { name: deviceId, in: path, required: true, schema: { type: string } }
   *       - { name: targetId, in: path, required: true, schema: { type: string } }
   *       - { name: timeoutMs, in: query, required: false, schema: { type: integer, default: 15000 } }
   *     responses:
   *       200:
   *         description: The next rollup
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/Rollup' }
   *       504: { description: Timed out waiting for a rollup }
   */
  app.get('/api/rollups/:deviceId/:targetId/wait', async (req, res) => {
    try {
      res.json(await mqttApi.waitForNextRollup(
        req.params.deviceId,
        req.params.targetId,
        getTimeoutMs(req.query.timeoutMs),
      ));
    } catch {
      res.status(504).json({ error: 'Timed out waiting for a rollup' });
    }
  });

  /**
   * @openapi
   * /api/samples:
   *   get:
   *     summary: List the latest live/rollup sample for every device+target seen since startup
   *     responses:
   *       200:
   *         description: Array of sample records
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items: { $ref: '#/components/schemas/Sample' }
   */
  app.get('/api/samples', async (_req, res) => {
    res.json(await mqttApi.getAllLatestSamples());
  });

  /**
   * @openapi
   * /api/samples/{deviceId}/{targetId}:
   *   get:
   *     summary: Get the latest live/rollup sample for one device+target
   *     parameters:
   *       - name: deviceId
   *         in: path
   *         required: true
   *         schema: { type: string }
   *       - name: targetId
   *         in: path
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The latest sample
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/Sample' }
   *       404:
   *         description: No sample has been seen for this device+target
   */
  app.get('/api/samples/:deviceId/:targetId', async (req, res) => {
    const sample = await mqttApi.getLatestSample(req.params.deviceId, req.params.targetId);
    if (!sample) {
      res.status(404).json({ error: 'No sample seen for this device+target' });
      return;
    }
    res.json(sample);
  });

  /**
   * @openapi
   * /api/samples/{deviceId}/{targetId}/wait:
   *   get:
   *     summary: Long-poll for the next live/rollup sample for one device+target
   *     description: >
   *       Holds the request open until a new sample arrives for this device+target,
   *       or the timeout elapses. For clients that want to be notified the moment
   *       fresh data shows up instead of polling.
   *     parameters:
   *       - name: deviceId
   *         in: path
   *         required: true
   *         schema: { type: string }
   *       - name: targetId
   *         in: path
   *         required: true
   *         schema: { type: string }
   *       - name: timeoutMs
   *         in: query
   *         required: false
   *         description: How long to hold the request open, clamped to [1000, 60000]. Defaults to 15000.
   *         schema: { type: integer, default: 15000 }
   *     responses:
   *       200:
   *         description: The next sample that arrived
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/Sample' }
   *       504:
   *         description: Timed out waiting for a new sample
   */
  app.get('/api/samples/:deviceId/:targetId/wait', async (req, res) => {
    try {
      res.json(await mqttApi.waitForNext(
        req.params.deviceId,
        req.params.targetId,
        getTimeoutMs(req.query.timeoutMs),
      ));
    } catch {
      res.status(504).json({ error: 'Timed out waiting for a new sample' });
    }
  });

  /**
   * @openapi
   * /api/connections:
   *   get:
   *     summary: Location colours from BiztechMQTTServerFrameWork connection tests
   *     description: >
   *       Each location is judged only by trusted watching servers (PLAN.md §7b).
   *       Red when 50% or more of them see it down for 3 minutes (yellow while
   *       confirming), yellow when fewer do, green when none do, unknown when no
   *       trusted watcher reports it.
   *     responses:
   *       200:
   *         description: Locations and watching servers
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 checkedAt: { type: string, format: date-time }
   *                 locations: { type: array, items: { $ref: '#/components/schemas/Location' } }
   *                 watchers: { type: array, items: { $ref: '#/components/schemas/Watcher' } }
   */
  app.get('/api/connections', async (_req, res) => {
    const snapshot = await mqttApi.getConnections();
    res.json(alerting ? alerting.annotate(snapshot) : snapshot);
  });

  /**
   * @openapi
   * /api/checks:
   *   get:
   *     summary: List every check's current colour (green/yellow/red/unknown)
   *     responses:
   *       200:
   *         description: Array of check health records
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items: { $ref: '#/components/schemas/CheckHealth' }
   */
  app.get('/api/checks', async (_req, res) => {
    res.json(await mqttApi.getAllCheckHealth());
  });

  /**
   * @openapi
   * /api/checks/{deviceId}/{targetId}:
   *   get:
   *     summary: Get one check's current colour
   *     parameters:
   *       - { name: deviceId, in: path, required: true, schema: { type: string } }
   *       - { name: targetId, in: path, required: true, schema: { type: string } }
   *     responses:
   *       200:
   *         description: The check's health record
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/CheckHealth' }
   *       404: { description: No result has been seen for this check }
   */
  app.get('/api/checks/:deviceId/:targetId', async (req, res) => {
    const check = await mqttApi.getCheckHealth(req.params.deviceId, req.params.targetId);
    if (!check) {
      res.status(404).json({ error: 'No result seen for this check' });
      return;
    }
    res.json(check);
  });

  /**
   * @openapi
   * /api/settings:
   *   get:
   *     summary: Get the health settings (latency limit and miss thresholds)
   *     responses:
   *       200:
   *         description: Current settings
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/HealthSettings' }
   *   put:
   *     summary: Change the latency limit. Applies from each check's next result.
   *     description: Saved in the gateway's database, so it survives a restart (HEALTH_LATENCY_MS is only the first-run value).
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [latencyMs]
   *             properties:
   *               latencyMs: { type: integer, minimum: 10, maximum: 10000 }
   *     responses:
   *       200:
   *         description: The updated settings
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/HealthSettings' }
   *       400: { description: Invalid value }
   */
  app.get('/api/settings', async (_req, res) => {
    res.json(await mqttApi.getHealthSettings());
  });

  app.put('/api/settings', express.json({ limit: '1kb' }), async (req, res) => {
    const { patch, error } = parseSettingsPatch(req.body);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    const updated = await mqttApi.updateHealthSettings(patch);
    await store?.setSetting('latencyMs', updated.latencyMs);
    res.json(updated);
  });

  if (alerting && push && store) mountAlertRoutes(app, { push, store, alerting });

  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  // Must stay last before the error handler: it claims every path not
  // matched above (JSON 404 under /api, the app shell everywhere else).
  mountWebApp(app, webRoot);

  // Express 5 forwards rejected promises from the async handlers above here.
  app.use((err, _req, res, _next) => {
    console.error('[MQTTAPI] unhandled request error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
