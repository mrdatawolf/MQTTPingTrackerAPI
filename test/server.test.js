import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const live = { deviceId: 'device-1', targetId: 'target-1', kind: 'live', data: { ms: 5, ok: true } };
const rollup = { deviceId: 'device-1', targetId: 'target-1', kind: 'rollup', data: { sent: 12, lost: 0 } };

const check = { deviceId: 'device-1', targetId: 'target-1', type: 'ping', state: 'yellow', reason: 'slow', misses: 1 };
const connections = { checkedAt: 'x', locations: [{ subjectId: 'a', state: 'green', views: [] }], watchers: [] };
const settings = { latencyMs: 500, yellowAfter: 1, redAfter: 2 };

function createFakeMqttApi() {
  return {
    getAllLatestLive: async () => [live],
    getLatestLive: async (deviceId, targetId) => deviceId === live.deviceId && targetId === live.targetId ? live : null,
    getAllLatestRollups: async () => [rollup],
    getLatestRollup: async (deviceId, targetId) => deviceId === rollup.deviceId && targetId === rollup.targetId ? rollup : null,
    getAllCheckHealth: async () => [check],
    getCheckHealth: async (deviceId, targetId) => deviceId === check.deviceId && targetId === check.targetId ? check : null,
    getHealthSettings: async () => settings,
    getConnections: async () => connections,
    updateHealthSettings: async (patch) => Object.assign(settings, patch),
  };
}

async function callRoute(path, params = {}, { method = 'get', body } = {}) {
  const app = createApp(createFakeMqttApi());
  const layer = app.router.stack.find((item) => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `route ${path} is registered`);
  const result = { statusCode: 200, body: undefined };
  const res = {
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
  // The last handler is the route itself; earlier ones are middleware (body parsing).
  await layer.route.stack.at(-1).handle({ params, query: {}, body }, res);
  return result;
}

test('live routes return only live data', async () => {
  assert.deepEqual((await callRoute('/api/live')).body, [live]);
  assert.deepEqual((await callRoute('/api/live/:deviceId/:targetId', {
    deviceId: 'device-1', targetId: 'target-1',
  })).body, live);
  assert.equal((await callRoute('/api/live/:deviceId/:targetId', {
    deviceId: 'missing', targetId: 'target-1',
  })).statusCode, 404);
});

test('rollup routes return only rollup data', async () => {
  assert.deepEqual((await callRoute('/api/rollups')).body, [rollup]);
  assert.deepEqual((await callRoute('/api/rollups/:deviceId/:targetId', {
    deviceId: 'device-1', targetId: 'target-1',
  })).body, rollup);
  assert.equal((await callRoute('/api/rollups/:deviceId/:targetId', {
    deviceId: 'missing', targetId: 'target-1',
  })).statusCode, 404);
});

test('check routes return the gateway-decided colour', async () => {
  assert.deepEqual((await callRoute('/api/checks')).body, [check]);
  assert.deepEqual((await callRoute('/api/checks/:deviceId/:targetId', {
    deviceId: 'device-1', targetId: 'target-1',
  })).body, check);
  assert.equal((await callRoute('/api/checks/:deviceId/:targetId', {
    deviceId: 'missing', targetId: 'target-1',
  })).statusCode, 404);
});

test('settings: PUT validates and updates the latency limit', async () => {
  assert.equal((await callRoute('/api/settings', {}, { method: 'put', body: { latencyMs: 'fast' } })).statusCode, 400);
  const res = await callRoute('/api/settings', {}, { method: 'put', body: { latencyMs: 250 } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.latencyMs, 250);
  assert.equal((await callRoute('/api/settings')).body.latencyMs, 250);
});

test('connections route returns locations and watchers', async () => {
  assert.deepEqual((await callRoute('/api/connections')).body, connections);
});

test('/api/login sends the browser back into the app, same-site only', () => {
  const app = createApp(createFakeMqttApi());
  const layer = app.router.stack.find((item) => item.route?.path === '/api/login');
  assert.ok(layer, 'route /api/login is registered');
  const go = (to) => {
    const out = {};
    const res = { set() { return this; }, redirect(code, url) { out.code = code; out.url = url; return this; } };
    layer.route.stack.at(-1).handle({ query: { to } }, res);
    return out;
  };
  assert.deepEqual(go('/?location=x'), { code: 302, url: '/?location=x' });
  assert.deepEqual(go('https://evil.example/'), { code: 302, url: '/' });
});
