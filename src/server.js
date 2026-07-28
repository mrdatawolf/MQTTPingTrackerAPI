import express from 'express';
import cors from 'cors';
import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';
import { fileURLToPath } from 'node:url';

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
      version: '0.1.0',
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
      },
    },
  },
  apis: [fileURLToPath(import.meta.url)],
});

const MIN_WAIT_MS = 1_000;
const MAX_WAIT_MS = 60_000;
const DEFAULT_WAIT_MS = 15_000;

export function createApp(mqttApi) {
  const app = express();
  app.use(cors());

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
   */
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'mqttpingtrackerapi' });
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
    const requested = parseInt(req.query.timeoutMs, 10);
    const timeoutMs = Number.isFinite(requested)
      ? Math.min(Math.max(requested, MIN_WAIT_MS), MAX_WAIT_MS)
      : DEFAULT_WAIT_MS;
    try {
      res.json(await mqttApi.waitForNext(req.params.deviceId, req.params.targetId, timeoutMs));
    } catch {
      res.status(504).json({ error: 'Timed out waiting for a new sample' });
    }
  });

  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  // Express 5 forwards rejected promises from the async handlers above here.
  app.use((err, _req, res, _next) => {
    console.error('[MQTTAPI] unhandled request error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
