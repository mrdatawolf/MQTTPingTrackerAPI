import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCache } from '../src/cache.js';
import { parseTopic } from '../src/topic.js';

const CID = '11111111-1111-4111-8111-111111111111';
const LID = '22222222-2222-4222-8222-222222222222';
const DID = '33333333-3333-4333-8333-333333333333';
const TID = '44444444-4444-4444-8444-444444444401';

test('records and reads back the latest live sample per device+target', async () => {
  const cache = createCache();
  const parsed = parseTopic(`${CID}/${LID}/${DID}/live/${TID}`);

  assert.equal(await cache.getLatestSample(DID, TID), null);

  cache.ingest(parsed, { t: '2026-07-28T10:00:00Z', ms: 12, ok: true });
  cache.ingest(parsed, { t: '2026-07-28T10:00:05Z', ms: 15, ok: true }); // overwrites — latest only

  const latest = await cache.getLatestSample(DID, TID);
  assert.equal(latest.data.ms, 15);
  assert.equal(latest.kind, 'live');
  assert.equal(latest.deviceId, DID);

  const all = await cache.getAllLatestSamples();
  assert.equal(all.length, 1);
});

test('keeps live and rollup records independent for the same device+target', async () => {
  const cache = createCache();
  const live = parseTopic(`${CID}/${LID}/${DID}/live/${TID}`);
  const rollup = parseTopic(`${CID}/${LID}/${DID}/rollup/${TID}`);

  cache.ingest(live, { t: '2026-07-28T10:00:05Z', ms: 15, ok: true });
  cache.ingest(rollup, { v: 1, minute: '2026-07-28T10:00:00Z', sent: 12, lost: 1 });

  assert.equal((await cache.getLatestLive(DID, TID)).data.ms, 15);
  assert.equal((await cache.getLatestRollup(DID, TID)).data.sent, 12);
  assert.equal((await cache.getAllLatestLive()).length, 1);
  assert.equal((await cache.getAllLatestRollups()).length, 1);

  // The legacy combined view retains its previous last-message-wins behavior.
  assert.equal((await cache.getLatestSample(DID, TID)).kind, 'rollup');
});

test('stream-specific waiters ignore the other stream', async () => {
  const cache = createCache();
  const live = parseTopic(`${CID}/${LID}/${DID}/live/${TID}`);
  const rollup = parseTopic(`${CID}/${LID}/${DID}/rollup/${TID}`);
  const nextLive = cache.waitForNextLive(DID, TID, 1000);

  cache.ingest(rollup, { v: 1, minute: '2026-07-28T10:00:00Z', sent: 12, lost: 0 });
  cache.ingest(live, { t: '2026-07-28T10:00:05Z', ms: 8, ok: true });

  assert.equal((await nextLive).kind, 'live');
});

test('records device status separately from target samples', async () => {
  const cache = createCache();
  cache.ingest(parseTopic(`${CID}/${LID}/${DID}/status`), { online: true, ts: '2026-07-28T10:00:00Z' });

  const status = await cache.getDeviceStatus(DID);
  assert.equal(status.online, true);
  assert.equal(status.clientId, CID);

  assert.deepEqual(await cache.getAllLatestSamples(), []); // status doesn't pollute the sample cache
  const all = await cache.getAllDeviceStatuses();
  assert.equal(all.length, 1);
});

test('ingest ignores unparseable topics without throwing', async () => {
  const cache = createCache();
  assert.equal(cache.ingest(null, {}), false);
  assert.deepEqual(await cache.getAllLatestSamples(), []);
});

test('waitForNext resolves on the next matching message', async () => {
  const cache = createCache();
  const parsed = parseTopic(`${CID}/${LID}/${DID}/live/${TID}`);

  const pending = cache.waitForNext(DID, TID, 1000);
  cache.ingest(parsed, { t: '2026-07-28T10:00:00Z', ms: 8, ok: true });

  const entry = await pending;
  assert.equal(entry.data.ms, 8);
});

test('waitForNext rejects if nothing arrives before the timeout', async () => {
  const cache = createCache();
  await assert.rejects(cache.waitForNext(DID, TID, 20), /timed out/);
});
