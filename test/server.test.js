import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const live = { deviceId: 'device-1', targetId: 'target-1', kind: 'live', data: { ms: 5, ok: true } };
const rollup = { deviceId: 'device-1', targetId: 'target-1', kind: 'rollup', data: { sent: 12, lost: 0 } };

function createFakeMqttApi() {
  return {
    getAllLatestLive: async () => [live],
    getLatestLive: async (deviceId, targetId) => deviceId === live.deviceId && targetId === live.targetId ? live : null,
    getAllLatestRollups: async () => [rollup],
    getLatestRollup: async (deviceId, targetId) => deviceId === rollup.deviceId && targetId === rollup.targetId ? rollup : null,
  };
}

async function callRoute(path, params = {}) {
  const app = createApp(createFakeMqttApi());
  const layer = app.router.stack.find((item) => item.route?.path === path);
  assert.ok(layer, `route ${path} is registered`);
  const result = { statusCode: 200, body: undefined };
  const res = {
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
  await layer.route.stack[0].handle({ params, query: {} }, res);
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
