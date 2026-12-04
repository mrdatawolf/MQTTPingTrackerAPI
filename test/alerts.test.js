import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts, notificationFor } from '../src/alerts.js';

const MIN = 60_000;
const T0 = Date.parse('2026-12-04T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const loc = (state, since = T0, extra = {}) => ({ subjectId: 'alton', label: 'Alton - WAN', state, since: iso(since), watchersDown: 2, watchersCounted: 3, ...extra });
const fresh = (opts = {}) => createAlerts({ startedAt: T0 - 10 * MIN, ...opts });

test('red opens one alert, and staying red does not open another', () => {
  const a = fresh();
  const [open] = a.evaluate([loc('red')], T0);
  assert.equal(open.type, 'open');
  assert.equal(open.notify, true);
  assert.equal(open.alert.subjectId, 'alton');
  assert.deepEqual(a.evaluate([loc('red')], T0 + MIN), []);
});

test('yellow and green never open an alert', () => {
  const a = fresh();
  assert.deepEqual(a.evaluate([loc('yellow'), { ...loc('green'), subjectId: 'b' }], T0), []);
});

test('resolves only after green has held for resolveHoldMs', () => {
  const a = fresh();
  a.evaluate([loc('red')], T0);
  const greenAt = T0 + 10 * MIN;
  assert.deepEqual(a.evaluate([loc('green', greenAt)], greenAt + MIN), [], 'not yet');
  const [resolve] = a.evaluate([loc('green', greenAt)], greenAt + 2 * MIN);
  assert.equal(resolve.type, 'resolve');
  assert.equal(resolve.reason, 'recovered');
  assert.equal(resolve.notify, true);
  assert.equal(a.listOpen().length, 0);
});

test('yellow or unknown after red keeps the alert open', () => {
  const a = fresh();
  a.evaluate([loc('red')], T0);
  assert.deepEqual(a.evaluate([loc('yellow', T0 + MIN)], T0 + 30 * MIN), []);
  assert.deepEqual(a.evaluate([loc('unknown', T0 + MIN)], T0 + 60 * MIN), []);
  assert.equal(a.listOpen().length, 1);
});

test('a restart with the alert already stored does not push again', () => {
  const a = fresh({ openAlerts: [{ id: 'x', subjectId: 'alton', label: 'Alton - WAN', openedAt: iso(T0 - 60 * MIN) }] });
  assert.deepEqual(a.evaluate([loc('red')], T0), []);
});

test('nothing opens during the startup grace period', () => {
  const a = createAlerts({ startedAt: T0 });
  assert.deepEqual(a.evaluate([loc('red')], T0 + 10_000), []);
  assert.equal(a.evaluate([loc('red')], T0 + 30_000)[0].type, 'open');
});

test('an ignored location does not alert, and the ignore ends when it is green', () => {
  const a = fresh({ ignores: [{ subjectId: 'alton', ignoredAt: iso(T0 - MIN), ignoredBy: null }] });
  assert.deepEqual(a.evaluate([loc('red')], T0), []);
  const actions = a.evaluate([loc('green', T0 + MIN)], T0 + MIN);
  assert.deepEqual(actions, [{ type: 'unignore', subjectId: 'alton' }]);
  assert.equal(a.getIgnore('alton'), null);
  // Down again later: alerts as normal.
  assert.equal(a.evaluate([loc('red', T0 + 5 * MIN)], T0 + 5 * MIN)[0].type, 'open');
});

test('ignoring a location with an open alert closes it quietly', () => {
  const a = fresh();
  a.evaluate([loc('red')], T0);
  a.ignore('alton', iso(T0 + MIN));
  const [resolve] = a.evaluate([loc('red')], T0 + MIN);
  assert.equal(resolve.type, 'resolve');
  assert.equal(resolve.reason, 'ignored');
  assert.equal(resolve.notify, false);
});

test('notifications: down and back up share a tag and deep link', () => {
  const a = fresh();
  const [open] = a.evaluate([loc('red')], T0);
  const down = notificationFor(open, T0);
  assert.equal(down.title, 'Alton - WAN is down');
  assert.equal(down.body, '2 of 3 watchers see it down.');
  assert.equal(down.url, '/?location=alton');
  const [resolve] = a.evaluate([loc('green', T0 + 40 * MIN)], T0 + 45 * MIN);
  const up = notificationFor(resolve, T0 + 45 * MIN);
  assert.equal(up.title, 'Alton - WAN is back up');
  assert.equal(up.body, 'It was down for 45 min.');
  assert.equal(up.tag, down.tag);
});
