import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../sim/fixture.js';
import { createSimModel } from '../sim/model.js';
import { computeRollup } from '../sim/rollup.js';
import { parseCommand, createResolver } from '../sim/commands.js';
import { parseTopic } from '../src/topic.js';

const DEV = fixture.devices[0];
const TARGET = DEV.targets[0];
const t0 = new Date('2026-12-03T10:00:05Z');
const at = (sec) => new Date(t0.getTime() + sec * 1000);
// Deterministic "random": never loses a ping unless the mode loses everything.
const steady = () => 0.5;

test('every simulated topic parses as a gateway topic', () => {
  const model = createSimModel(fixture, { random: steady });
  const msgs = [model.connectMessage(DEV.id, t0), ...model.pingTick(t0), model.willFor(DEV.id)];
  for (const m of msgs) assert.ok(parseTopic(m.topic), m.topic);
});

test('live pings for every target of online devices only', () => {
  const model = createSimModel(fixture, { random: steady });
  const total = fixture.devices.reduce((n, d) => n + d.targets.length, 0);
  assert.equal(model.pingTick(t0).length, total);

  model.apply({ type: 'device', deviceId: DEV.id, state: 'offline' }, t0);
  const live = model.pingTick(at(5));
  assert.equal(live.length, total - DEV.targets.length);
  assert.ok(live.every((m) => m.deviceId !== DEV.id));
});

test('a rollup for the closed minute appears when pings cross into the next minute', () => {
  const model = createSimModel(fixture, { random: steady });
  for (let s = 0; s < 55; s += 5) {
    assert.ok(model.pingTick(at(s)).every((m) => !m.topic.includes('/rollup/')));
  }
  const rollups = model.pingTick(at(60)).filter((m) => m.topic.endsWith(`/rollup/${TARGET.id}`));
  assert.equal(rollups.length, 1);
  assert.equal(rollups[0].payload.minute, '2026-12-03T10:00:00.000Z');
  assert.equal(rollups[0].payload.sent, 11);
  assert.equal(rollups[0].payload.lost, 0);
  assert.equal(rollups[0].qos, 1);
});

test('down target loses every ping; reset restores it and the device', () => {
  const model = createSimModel(fixture, { random: steady });
  model.apply({ type: 'target', deviceId: DEV.id, targetId: TARGET.id, mode: 'down' }, t0);
  const ping = model.pingTick(t0).find((m) => m.topic.endsWith(`/live/${TARGET.id}`));
  assert.deepEqual({ ok: ping.payload.ok, ms: ping.payload.ms }, { ok: false, ms: null });

  model.apply({ type: 'device', deviceId: DEV.id, state: 'offline' }, t0);
  const { messages } = model.apply({ type: 'reset' }, at(1));
  assert.equal(messages.length, 1);
  assert.equal(messages[0].payload.online, true);
  assert.equal(messages[0].retain, true);
  const after = model.pingTick(at(2)).find((m) => m.topic.endsWith(`/live/${TARGET.id}`));
  assert.equal(after.payload.ok, true);
});

test('device offline publishes a retained offline status once', () => {
  const model = createSimModel(fixture, { random: steady });
  const first = model.apply({ type: 'device', deviceId: DEV.id, state: 'offline' }, t0);
  assert.equal(first.messages[0].payload.online, false);
  assert.equal(first.messages[0].retain, true);
  assert.deepEqual(model.apply({ type: 'device', deviceId: DEV.id, state: 'offline' }, t0).messages, []);
  assert.equal(model.connectMessage(DEV.id, t0), null);
});

test('bad commands return errors instead of throwing', () => {
  const model = createSimModel(fixture, { random: steady });
  assert.ok(model.apply({ type: 'device', deviceId: 'nope', state: 'offline' }, t0).error);
  assert.ok(model.apply({ type: 'target', deviceId: DEV.id, targetId: TARGET.id, mode: 'weird' }, t0).error);
});

test('rollup math matches the agent: loss runs and p95', () => {
  const ok = (ms) => ({ ms, ok: true });
  const lost = { ms: null, ok: false };
  const r = computeRollup('m', [ok(10), lost, lost, ok(20), lost, ok(30)]);
  assert.deepEqual(
    { sent: r.sent, lost: r.lost, lossRuns: r.lossRuns, longestRun: r.longestRun, minMs: r.minMs, maxMs: r.maxMs, avgMs: r.avgMs, p95Ms: r.p95Ms },
    { sent: 6, lost: 3, lossRuns: 2, longestRun: 2, minMs: 10, maxMs: 30, avgMs: 20, p95Ms: 30 },
  );
  assert.equal(computeRollup('m', [lost]).avgMs, null);
});

test('control URLs parse, with fixture names resolving to UUIDs', () => {
  const resolve = createResolver(fixture);
  assert.deepEqual(parseCommand('POST', '/reset'), { type: 'reset' });
  assert.deepEqual(parseCommand('POST', '/devices/hq-agent-1/offline', resolve),
    { type: 'device', deviceId: DEV.id, state: 'offline' });
  assert.deepEqual(parseCommand('POST', '/targets/hq-agent-1/HQ%20router/down', resolve),
    { type: 'target', deviceId: DEV.id, targetId: TARGET.id, mode: 'down' });
  assert.equal(parseCommand('GET', '/reset'), null);
  assert.equal(parseCommand('POST', '/devices/x/sideways'), null);
});
