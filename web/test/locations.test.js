import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortLocations, describeLocation, describeView, describeWatcher, shortLabel, watcherState, sortWatchers, viewsByWatcher } from '../src/locations.js';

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
  assert.equal(describeWatcher({ name: 'Vance', trusted: true, locations: 12 }, now), 'OK, watching 12 locations');
  assert.equal(
    describeWatcher({ name: 'Vance', trusted: false, reason: 'no-heartbeat', lastHeartbeatAt: '2026-12-03T11:54:00Z', locations: 1 }, now),
    'ignored, no heartbeat since 6m ago',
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

test('describeView can name the location instead of the watcher', () => {
  assert.equal(describeView({ watcher: 'Vance', latencyMs: 82, reason: null, ignored: null }, now, 'HQ'), 'HQ: 82 ms');
});

test('watcherState and sortWatchers', () => {
  assert.equal(watcherState({ trusted: true }), 'green');
  assert.equal(watcherState({ trusted: false, reason: 'no-heartbeat' }), 'red');
  assert.equal(watcherState({ trusted: false, reason: 'no-results' }), 'red');
  assert.equal(watcherState({ trusted: false, reason: 'disagrees' }), 'yellow');
  const sorted = sortWatchers([
    { name: 'B', trusted: true }, { name: 'A', trusted: true },
    { name: 'D', trusted: false, reason: 'disagrees' }, { name: 'S', trusted: false, reason: 'no-heartbeat' },
  ]);
  assert.deepEqual(sorted.map((w) => w.name), ['S', 'D', 'A', 'B']);
});

test('viewsByWatcher picks one watcher\'s results, worst location first', () => {
  const locations = [
    { label: 'HQ', state: 'green', views: [{ watcherKey: 'v', n: 1 }, { watcherKey: 's', n: 2 }] },
    { label: 'Shop', state: 'red', views: [{ watcherKey: 'v', n: 3 }] },
  ];
  assert.deepEqual(viewsByWatcher(locations, 'v').map((r) => [r.location, r.view.n]), [['Shop', 3], ['HQ', 1]]);
});
