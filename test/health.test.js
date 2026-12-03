import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHealth, evaluatePing, stateFor, DEFAULT_HEALTH_SETTINGS } from '../src/health.js';

const T0 = Date.parse('2026-12-03T12:00:00Z');
const live = { clientId: 'c', locationId: 'l', deviceId: 'd1', kind: 'live', targetId: 't1' };
const status = { clientId: 'c', locationId: 'l', deviceId: 'd1', kind: 'status' };
const ok = (ms = 10) => ({ ok: true, ms });
const fail = { ok: false, ms: null };

test('evaluatePing: failure, slow and pass', () => {
  assert.deepEqual(evaluatePing(fail, { latencyMs: 500 }), { pass: false, reason: 'failed' });
  assert.deepEqual(evaluatePing(ok(501), { latencyMs: 500 }), { pass: false, reason: 'slow' });
  assert.deepEqual(evaluatePing(ok(500), { latencyMs: 500 }), { pass: true, reason: null });
});

test('stateFor uses the configured thresholds', () => {
  assert.equal(stateFor(0, DEFAULT_HEALTH_SETTINGS), 'green');
  assert.equal(stateFor(1, DEFAULT_HEALTH_SETTINGS), 'yellow');
  assert.equal(stateFor(2, DEFAULT_HEALTH_SETTINGS), 'red');
  assert.equal(stateFor(2, { yellowAfter: 2, redAfter: 4 }), 'yellow');
});

test('one miss is yellow, two is red, one success is green again', () => {
  const h = createHealth();
  h.ingest(live, ok(), T0);
  assert.equal(h.get('d1', 't1', T0).state, 'green');

  let tr = h.ingest(live, fail, T0 + 5_000);
  assert.equal(tr[0].from, 'green');
  assert.equal(tr[0].state, 'yellow');
  assert.equal(tr[0].reason, 'failed');

  tr = h.ingest(live, fail, T0 + 10_000);
  assert.equal(tr[0].state, 'red');
  assert.equal(h.get('d1', 't1', T0 + 10_000).misses, 2);

  tr = h.ingest(live, ok(), T0 + 15_000);
  assert.equal(tr[0].from, 'red');
  assert.equal(tr[0].state, 'green');
  assert.equal(h.get('d1', 't1', T0 + 15_000).misses, 0);
});

test('a ping over the latency limit counts as a miss', () => {
  const h = createHealth({ latencyMs: 200 });
  h.ingest(live, ok(250), T0);
  const c = h.get('d1', 't1', T0);
  assert.equal(c.state, 'yellow');
  assert.equal(c.reason, 'slow');
});

test('changing the latency limit applies to the next result', () => {
  const h = createHealth();
  h.ingest(live, ok(300), T0);
  assert.equal(h.get('d1', 't1', T0).state, 'green');
  h.updateSettings({ latencyMs: 200 });
  h.ingest(live, ok(300), T0 + 5_000);
  assert.equal(h.get('d1', 't1', T0 + 5_000).state, 'yellow');
});

test('no result within 2× the interval is a miss; each further interval is another', () => {
  const h = createHealth();
  h.ingest(live, ok(), T0);
  assert.deepEqual(h.tick(T0 + 9_999), []);
  let tr = h.tick(T0 + 10_000);
  assert.equal(tr[0].state, 'yellow');
  assert.equal(tr[0].reason, 'no-data');
  assert.deepEqual(h.tick(T0 + 12_000), []);
  tr = h.tick(T0 + 15_000);
  assert.equal(tr[0].state, 'red');
  assert.equal(h.get('d1', 't1', T0 + 15_000).misses, 2);
});

test('a late failure adds to the misses that were overdue', () => {
  const h = createHealth();
  h.ingest(live, ok(), T0);
  h.tick(T0 + 10_000); // yellow, no data
  h.ingest(live, fail, T0 + 11_000);
  assert.equal(h.get('d1', 't1', T0 + 11_000).state, 'red');
});

test('device offline shows its checks as unknown, not red', () => {
  const h = createHealth();
  h.ingest(live, ok(), T0);
  h.ingest({ ...live, targetId: 't2' }, ok(), T0);
  h.ingest({ ...live, deviceId: 'd2' }, ok(), T0);

  const tr = h.ingest(status, { online: false, reason: 'lwt' }, T0 + 1_000);
  assert.equal(tr.length, 2);
  assert.ok(tr.every((t) => t.state === 'unknown' && t.reason === 'device-offline'));

  // Silence from an offline device doesn't go red.
  h.tick(T0 + 60_000);
  assert.equal(h.get('d1', 't1', T0 + 60_000).state, 'unknown');
  // Other devices are unaffected.
  assert.equal(h.get('d2', 't1', T0 + 60_000).state, 'red');
});

test('device back online: unknown until a result, but the stale clock runs', () => {
  const h = createHealth();
  h.ingest(live, ok(), T0);
  h.ingest(status, { online: false }, T0 + 1_000);
  h.ingest(status, { online: true }, T0 + 20_000);
  assert.equal(h.get('d1', 't1', T0 + 25_000).state, 'unknown');
  assert.equal(h.get('d1', 't1', T0 + 30_000).state, 'yellow');

  h.ingest(live, ok(), T0 + 31_000);
  assert.equal(h.get('d1', 't1', T0 + 31_000).state, 'green');
});

test('a result after an offline status starts fresh', () => {
  const h = createHealth();
  h.ingest(live, fail, T0);
  h.ingest(status, { online: false }, T0 + 1_000);
  h.ingest(live, fail, T0 + 2_000);
  assert.equal(h.get('d1', 't1', T0 + 2_000).state, 'yellow');
});

test('rollups do not affect health', () => {
  const h = createHealth();
  assert.deepEqual(h.ingest({ ...live, kind: 'rollup' }, { sent: 12, lost: 12 }, T0), []);
  assert.deepEqual(h.list(T0), []);
});

test('parseSettingsPatch accepts only an in-range integer latencyMs', async () => {
  const { parseSettingsPatch } = await import('../src/health.js');
  assert.deepEqual(parseSettingsPatch({ latencyMs: 300 }), { patch: { latencyMs: 300 } });
  assert.deepEqual(parseSettingsPatch({ latencyMs: 300, redAfter: 9 }), { patch: { latencyMs: 300 } });
  for (const bad of [undefined, null, {}, { latencyMs: '300' }, { latencyMs: 5 }, { latencyMs: 10_001 }, { latencyMs: 1.5 }]) {
    assert.ok(parseSettingsPatch(bad).error, JSON.stringify(bad));
  }
});
