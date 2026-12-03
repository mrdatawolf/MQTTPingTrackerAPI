import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConnections, evaluateReachability, watcherNameFrom } from '../src/connections.js';
import { parseFrameworkTopic } from '../src/frameworkTopic.js';

const MIN = 60_000;
const T0 = Date.parse('2026-12-03T12:00:00Z');
const WATCHERS = { vance: ['p1', 's1'], stl: ['p2', 's2'], eureka: ['p3', 's3'] };

// One watcher's result for one location, as the framework publishes it.
function result(c, subject, watcher, at, { up = true, ms = 40, ...extra } = {}) {
  const [projectId, systemId] = WATCHERS[watcher];
  const checkId = `${subject}_from_${watcher}`;
  return c.ingest(
    { kind: 'connection', subjectId: subject, projectId, systemId, checkId },
    {
      type: 'icmp', id: checkId, label: `${subject} (from ${watcher})`, available: up, latencyMs: up ? ms : null,
      checkedAt: new Date(at).toISOString(), refreshMinutes: 1, subjectId: subject, subjectLabel: `${subject} WAN`, ...extra,
    },
    at,
  );
}

function heartbeat(c, watcher, at) {
  const [projectId, systemId] = WATCHERS[watcher];
  return c.ingest({ kind: 'heartbeat', projectId, systemId }, { publishedAt: new Date(at).toISOString() }, at);
}

// Every watcher reports every location at minute m (ms from T0), with heartbeats.
function minute(c, m, subjects, watchers, down = {}) {
  const at = T0 + m * MIN;
  for (const w of watchers) {
    heartbeat(c, w, at);
    for (const s of subjects) result(c, s, w, at, { up: !(down[w] === true || down[w]?.includes?.(s)) });
  }
  return at;
}

const loc = (c, id, at) => c.snapshot(at).locations.find((l) => l.subjectId === id);
const watcher = (c, name, at) => c.snapshot(at).watchers.find((w) => w.name === name);

test('topic parsing', () => {
  assert.deepEqual(parseFrameworkTopic('connections/grayson_fiber_wan/p1/s1/grayson_fiber_from_vance'), {
    kind: 'connection', subjectId: 'grayson_fiber_wan', projectId: 'p1', systemId: 's1', checkId: 'grayson_fiber_from_vance',
  });
  assert.deepEqual(parseFrameworkTopic('p1/s1/heartbeat'), { kind: 'heartbeat', projectId: 'p1', systemId: 's1' });
  assert.equal(parseFrameworkTopic('p1/s1/checks/x'), null);
  assert.equal(parseFrameworkTopic('connections/x/heartbeat'), null);
  assert.equal(parseFrameworkTopic('c/l/d/live/t'), null);
});

test('evaluateReachability and watcher names', () => {
  assert.equal(evaluateReachability({ available: true, latencyMs: 82 }, { latencyMs: 500 }).pass, true);
  assert.deepEqual(evaluateReachability({ available: false }, { latencyMs: 500 }), { pass: false, reason: 'failed' });
  assert.deepEqual(evaluateReachability({ available: true, latencyMs: 600 }, { latencyMs: 500 }), { pass: false, reason: 'slow' });
  assert.equal(watcherNameFrom('Grayson Fiber (from Eureka NOC)', 'x'), 'Eureka NOC');
  assert.equal(watcherNameFrom(undefined, 'grayson_fiber_from_vance'), 'vance');
  assert.equal(watcherNameFrom('Plain', 'plain'), null);
});

test('all watchers see it up: green', () => {
  const c = createConnections();
  const at = minute(c, 0, ['a'], ['vance', 'stl', 'eureka']);
  const l = loc(c, 'a', at);
  assert.equal(l.state, 'green');
  assert.equal(l.label, 'a WAN');
  assert.equal(l.watchersCounted, 3);
  assert.equal(l.views.length, 3);
});

test('a single miss from one watcher does not count yet', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance', 'stl', 'eureka']);
  const at = minute(c, 1, ['a'], ['vance', 'stl', 'eureka'], { stl: true });
  assert.equal(loc(c, 'a', at).state, 'green');
  assert.equal(loc(c, 'a', at).views.find((v) => v.watcher === 'stl').state, 'yellow');
});

test('minority of watchers down: yellow (partial)', () => {
  const c = createConnections();
  minute(c, 0, ['a', 'b', 'c'], ['vance', 'stl', 'eureka']);
  minute(c, 1, ['a', 'b', 'c'], ['vance', 'stl', 'eureka'], { stl: ['a'] });
  const at = minute(c, 2, ['a', 'b', 'c'], ['vance', 'stl', 'eureka'], { stl: ['a'] });
  const l = loc(c, 'a', at);
  assert.equal(l.state, 'yellow');
  assert.equal(l.reason, 'partial');
  assert.equal(l.watchersDown, 1);
});

test('50% or more down: yellow while confirming, red after the 3-minute hold', () => {
  const c = createConnections();
  const subjects = ['a', 'b', 'c'];
  minute(c, 0, subjects, ['vance', 'stl', 'eureka']);
  minute(c, 1, subjects, ['vance', 'stl', 'eureka'], { stl: ['a'], eureka: ['a'] });
  let at = minute(c, 2, subjects, ['vance', 'stl', 'eureka'], { stl: ['a'], eureka: ['a'] });
  assert.equal(loc(c, 'a', at).state, 'yellow');
  assert.equal(loc(c, 'a', at).reason, 'confirming');
  at = minute(c, 4, subjects, ['vance', 'stl', 'eureka'], { stl: ['a'], eureka: ['a'] });
  assert.equal(loc(c, 'a', at).state, 'yellow');
  at = minute(c, 5, subjects, ['vance', 'stl', 'eureka'], { stl: ['a'], eureka: ['a'] });
  assert.equal(loc(c, 'a', at).state, 'red');
  // Recovery is immediate.
  at = minute(c, 6, subjects, ['vance', 'stl', 'eureka']);
  assert.equal(loc(c, 'a', at).state, 'green');
});

test('two watchers, one down: 50% counts (confirming, then red)', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance', 'stl']);
  minute(c, 1, ['a'], ['vance', 'stl'], { stl: true });
  let at = minute(c, 2, ['a'], ['vance', 'stl'], { stl: true });
  assert.equal(loc(c, 'a', at).reason, 'confirming');
  at = minute(c, 5, ['a'], ['vance', 'stl'], { stl: true });
  assert.equal(loc(c, 'a', at).state, 'red');
});

test('Vance sees everything down but the others see it up: Vance is ignored, all green', () => {
  const c = createConnections();
  const subjects = ['a', 'b', 'c', 'd'];
  const all = ['vance', 'stl', 'eureka'];
  minute(c, 0, subjects, all);
  minute(c, 1, subjects, all, { vance: true });
  let at = minute(c, 2, subjects, all, { vance: true });
  for (const s of subjects) assert.equal(loc(c, s, at).state, 'green', s);
  const v = watcher(c, 'vance', at);
  assert.equal(v.trusted, false);
  assert.equal(v.reason, 'disagrees');
  const view = loc(c, 'a', at).views.find((x) => x.watcher === 'vance');
  assert.equal(view.ignored, 'disagrees');
  at = minute(c, 6, subjects, all, { vance: true });
  for (const s of subjects) assert.equal(loc(c, s, at).state, 'green', s);
});

test('a real outage seen by everyone is not mistaken for bad watchers', () => {
  const c = createConnections();
  const subjects = ['a', 'b', 'c'];
  const all = ['vance', 'stl', 'eureka'];
  minute(c, 0, subjects, all);
  for (let m = 1; m <= 5; m++) minute(c, m, subjects, all, { vance: true, stl: true, eureka: true });
  const at = T0 + 5 * MIN;
  for (const s of subjects) assert.equal(loc(c, s, at).state, 'red', s);
  assert.ok(c.snapshot(at).watchers.every((w) => w.trusted));
});

test('a watcher whose heartbeat stops is ignored before its failures can turn anything red', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance', 'stl']);
  // Vance's last two cycles report failures, then it goes silent.
  minute(c, 1, ['a'], ['vance'], { vance: true });
  minute(c, 1, ['a'], ['stl']);
  minute(c, 2, ['a'], ['vance'], { vance: true });
  minute(c, 2, ['a'], ['stl']);
  for (let m = 3; m <= 8; m++) {
    const at = minute(c, m, ['a'], ['stl']);
    assert.notEqual(loc(c, 'a', at).state, 'red', `minute ${m}`);
  }
  const at = T0 + 8 * MIN;
  assert.equal(watcher(c, 'vance', at).trusted, false);
  assert.equal(loc(c, 'a', at).state, 'green');
});

test('single-watcher location whose watcher is down: unknown', () => {
  const c = createConnections();
  minute(c, 0, ['solo'], ['eureka']);
  const at = T0 + 10 * MIN; // no heartbeat or results since
  const l = loc(c, 'solo', at);
  assert.equal(l.state, 'unknown');
  assert.equal(l.reason, 'no-watchers');
});

test('retained failures at startup: red immediately, using the framework count', () => {
  const c = createConnections();
  const at = T0;
  for (const w of ['vance', 'stl', 'eureka']) {
    heartbeat(c, w, at);
    result(c, 'alton', w, at, { up: false, consecutiveFailures: 1440 });
    result(c, 'grayson', w, at);
  }
  assert.equal(loc(c, 'alton', at).state, 'red');
  assert.equal(loc(c, 'alton', at).views[0].misses, 1440);
  assert.equal(loc(c, 'grayson', at).state, 'green');
});

test('a stale retained result at startup is ignored, not trusted', () => {
  const c = createConnections();
  result(c, 'a', 'vance', T0 - 60 * MIN, { up: false, consecutiveFailures: 50 });
  assert.equal(loc(c, 'a', T0).state, 'unknown');
});

test('the same retained result delivered twice is counted once', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance']);
  result(c, 'a', 'vance', T0 + MIN, { up: false });
  result(c, 'a', 'vance', T0 + MIN, { up: false });
  assert.equal(loc(c, 'a', T0 + MIN).views[0].misses, 1);
});

test('slow results over the latency limit count as misses', () => {
  const c = createConnections({ latencyMs: 100 });
  minute(c, 0, ['a'], ['vance']);
  result(c, 'a', 'vance', T0 + MIN, { ms: 150 });
  const v = loc(c, 'a', T0 + MIN).views[0];
  assert.equal(v.reason, 'slow');
  assert.equal(v.misses, 1);
});

test('tick reports location colour changes', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance', 'stl']);
  minute(c, 1, ['a'], ['vance', 'stl'], { stl: true });
  heartbeat(c, 'stl', T0 + 2 * MIN);
  heartbeat(c, 'vance', T0 + 2 * MIN);
  result(c, 'a', 'vance', T0 + 2 * MIN);
  const tr = result(c, 'a', 'stl', T0 + 2 * MIN, { up: false });
  assert.deepEqual(tr.map((t) => [t.subjectId, t.from, t.state, t.reason]), [['a', 'green', 'yellow', 'confirming']]);
});

test('servers that only send heartbeats are not listed as watchers', () => {
  const c = createConnections();
  heartbeat(c, 'eureka', T0);
  minute(c, 0, ['a'], ['vance']);
  assert.deepEqual(c.snapshot(T0).watchers.map((w) => w.name), ['vance']);
});

test('lastGreenAt records the last time a location was green', () => {
  const c = createConnections();
  minute(c, 0, ['a'], ['vance']);
  assert.equal(loc(c, 'a', T0).lastGreenAt, new Date(T0).toISOString());
  minute(c, 1, ['a'], ['vance'], { vance: true });
  let at = minute(c, 2, ['a'], ['vance'], { vance: true });
  const lastGreen = loc(c, 'a', at).lastGreenAt;
  assert.notEqual(loc(c, 'a', at).state, 'green');
  // Stops advancing while it isn't green.
  at = minute(c, 4, ['a'], ['vance'], { vance: true });
  assert.equal(loc(c, 'a', at).lastGreenAt, lastGreen);
  at = minute(c, 5, ['a'], ['vance']);
  assert.equal(loc(c, 'a', at).lastGreenAt, new Date(at).toISOString());
});
