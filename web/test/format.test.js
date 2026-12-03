import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeAgo, shortId, sortDevices, sortChecks, describeCheck } from '../src/format.js';

test('timeAgo buckets', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  assert.equal(timeAgo('2026-12-03T11:59:48Z', now), '12s ago');
  assert.equal(timeAgo('2026-12-03T11:55:00Z', now), '5m ago');
  assert.equal(timeAgo('2026-12-03T09:00:00Z', now), '3h ago');
  assert.equal(timeAgo('2026-12-01T12:00:00Z', now), '2d ago');
  assert.equal(timeAgo(undefined, now), 'never');
});

test('shortId and offline-first sorting', () => {
  assert.equal(shortId('ed2bbabf-8b96-4061'), 'ed2bbabf');
  assert.deepEqual(
    sortDevices([{ deviceId: 'b', online: true }, { deviceId: 'c', online: false }, { deviceId: 'a', online: true }])
      .map((d) => d.deviceId),
    ['c', 'a', 'b'],
  );
});

test('checks sort worst first', () => {
  const checks = [
    { deviceId: 'a', targetId: '1', state: 'green' },
    { deviceId: 'a', targetId: '2', state: 'unknown' },
    { deviceId: 'b', targetId: '1', state: 'red' },
    { deviceId: 'a', targetId: '3', state: 'yellow' },
  ];
  assert.deepEqual(sortChecks(checks).map((c) => c.state), ['red', 'yellow', 'unknown', 'green']);
});

test('describeCheck', () => {
  const base = { deviceId: 'ed2bbabf-8b96', targetId: '9705590c-cee6' };
  assert.equal(describeCheck({ ...base, state: 'green', lastResult: { ms: 12 } }), 'ed2bbabf / 9705590c: 12 ms');
  assert.equal(describeCheck({ ...base, state: 'yellow', reason: 'slow', misses: 1, lastResult: { ms: 640 } }),
    'ed2bbabf / 9705590c: slow (640 ms), 1 miss');
  assert.equal(describeCheck({ ...base, state: 'red', reason: 'failed', misses: 2, lastResult: { ms: null } }),
    'ed2bbabf / 9705590c: no reply, 2 misses');
  assert.equal(describeCheck({ ...base, state: 'unknown', reason: 'device-offline', misses: 0 }),
    'ed2bbabf / 9705590c: agent offline');
});
