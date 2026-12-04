import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortLocations, describeLocation, describeView, describeWatcher, shortLabel } from '../src/locations.js';

const now = Date.parse('2026-12-03T12:00:00Z');

test('locations sort worst first, then by name', () => {
  const sorted = sortLocations([
    { label: 'B', state: 'green' }, { label: 'A', state: 'green' },
    { label: 'Z', state: 'red' }, { label: 'M', state: 'unknown' }, { label: 'Y', state: 'yellow' },
  ]);
  assert.deepEqual(sorted.map((l) => l.label), ['Z', 'Y', 'M', 'A', 'B']);
});

test('describeLocation', () => {
  assert.equal(describeLocation({ state: 'green', watchersCounted: 3 }), '3 watchers, all up');
  assert.equal(describeLocation({ state: 'red', reason: 'down', watchersDown: 3, watchersCounted: 3 }), 'down (3 of 3 watchers)');
  assert.equal(describeLocation({ state: 'yellow', reason: 'confirming', watchersDown: 1, watchersCounted: 2 }),
    '1 of 2 watchers see it down, confirming');
  assert.equal(describeLocation({ state: 'unknown', reason: 'no-watchers' }), 'no watcher reporting');
});

test('describeView', () => {
  assert.equal(describeView({ watcher: 'Vance', latencyMs: 82, reason: null, ignored: null }, now), 'from Vance: 82 ms');
  assert.equal(describeView({ watcher: 'STL', reason: 'failed', misses: 3, ignored: null }, now), 'from STL: no reply, 3 misses');
  assert.equal(describeView({ watcher: 'STL', reason: 'slow', latencyMs: 640, ignored: null }, now), 'from STL: slow (640 ms)');
  assert.equal(
    describeView({ watcher: 'Vance', reason: 'failed', misses: 2, ignored: 'disagrees', lastSeenAt: '2026-12-03T11:59:00Z' }, now),
    'from Vance: no reply, 2 misses (ignored: watcher sees everything down, 1m ago)',
  );
});

test('describeWatcher', () => {
  assert.equal(describeWatcher({ name: 'Vance', trusted: true, locations: 12 }, now), 'Vance: OK, watching 12 locations');
  assert.equal(
    describeWatcher({ name: 'Vance', trusted: false, reason: 'no-heartbeat', lastHeartbeatAt: '2026-12-03T11:54:00Z', locations: 1 }, now),
    'Vance: ignored, no heartbeat since 6m ago',
  );
});

test('shortLabel drops " - " and everything after it', () => {
  assert.equal(shortLabel('Vance Office - Main gateway'), 'Vance Office');
  assert.equal(shortLabel('A - B - C'), 'A');
  assert.equal(shortLabel('No dash here'), 'No dash here');
  assert.equal(shortLabel('Hyphen-ated'), 'Hyphen-ated');
  assert.equal(shortLabel(' - leading'), ' - leading');
  assert.equal(shortLabel(undefined), '');
});
