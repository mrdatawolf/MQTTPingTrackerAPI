import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/db.js';
import { createPush, resolveVapid } from '../src/push.js';
import { createAlerting } from '../src/alerting.js';
import { parseSubscription } from '../src/alertRoutes.js';

const vapid = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:ops@example.com' };
const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'p', auth: 'a' } });
const quiet = { log() {}, error() {}, warn() {} };

test('parseSubscription accepts a browser subscription and rejects junk', () => {
  assert.deepEqual(parseSubscription(sub(1)).subscription, sub(1));
  assert.ok(parseSubscription({ ...sub(1), endpoint: 'http://push.example.com/1' }).error);
  assert.ok(parseSubscription({ endpoint: 'https://x', keys: {} }).error);
  assert.ok(parseSubscription(null).error);
});

test('VAPID keys: generated once and kept, unless .env sets them', async () => {
  const store = await openStore();
  let made = 0;
  const generate = () => ({ publicKey: `pub${++made}`, privateKey: `priv${made}` });
  const first = await resolveVapid({ subject: 'mailto:a@example.com' }, store, generate);
  assert.equal(first.source, 'generated');
  const again = await resolveVapid({ subject: 'mailto:a@example.com' }, store, generate);
  assert.equal(again.source, 'database');
  assert.equal(again.publicKey, first.publicKey);
  assert.equal(made, 1);
  const env = await resolveVapid({ publicKey: 'p', privateKey: 'k', subject: 's' }, store, generate);
  assert.deepEqual([env.source, env.publicKey], ['env', 'p']);
  await store.close();
});

test('push is off without VAPID keys', async () => {
  const store = await openStore();
  const push = createPush({ vapid: {}, store, log: quiet });
  assert.equal(push.enabled, false);
  assert.deepEqual(await push.sendToAll({ title: 'x' }), []);
  await store.close();
});

test('sends to every subscription and drops ones the push service says are gone', async () => {
  const store = await openStore();
  await store.saveSubscription(sub(1));
  await store.saveSubscription(sub(2));
  const sent = [];
  const sender = {
    async sendNotification(s, body, options) {
      sent.push({ endpoint: s.endpoint, body: JSON.parse(body), urgency: options.urgency });
      if (s.endpoint.endsWith('/2')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    },
  };
  const push = createPush({ vapid, store, sender, log: quiet });
  const results = await push.sendToAll({ title: 'Alton is down' });
  assert.deepEqual(results.map((r) => r.ok), [true, false]);
  assert.equal(sent[0].urgency, 'high');
  assert.equal(sent[0].body.title, 'Alton is down');
  assert.deepEqual((await store.listSubscriptions()).map((s) => s.endpoint), [sub(1).endpoint]);
  assert.ok((await store.listSubscriptions())[0].lastOkAt);
  await store.close();
});

test('alerting: red location → stored alert + push; restart does not push again', async () => {
  const store = await openStore();
  await store.saveSubscription(sub(1));
  const pushed = [];
  const push = { enabled: true, sendToAll: async (p) => { pushed.push(p); return []; } };
  const T0 = Date.parse('2026-12-04T12:00:00Z');
  let clock = T0;
  const locations = [{ subjectId: 'alton', label: 'Alton', state: 'red', since: new Date(T0).toISOString(), watchersDown: 1, watchersCounted: 1 }];
  const getConnections = async () => ({ locations });
  const settings = { startupGraceMs: 0 };

  const first = await createAlerting({ getConnections, store, push, settings, log: quiet, now: () => clock });
  await first.runOnce();
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].title, 'Alton is down');
  assert.equal((await store.listOpenAlerts()).length, 1);

  clock += 60_000;
  const second = await createAlerting({ getConnections, store, push, settings, log: quiet, now: () => clock });
  await second.runOnce();
  assert.equal(pushed.length, 1, 'no duplicate after a restart');

  // Ignoring it closes the alert quietly and is shared through the store.
  await second.ignore('alton', 'a@example.com');
  await second.runOnce();
  assert.equal(pushed.length, 1);
  assert.equal((await store.listOpenAlerts()).length, 0);
  assert.equal((await store.listIgnores())[0].ignoredBy, 'a@example.com');
  assert.equal(second.annotate({ locations }).locations[0].ignored.subjectId, 'alton');

  // Back up: the ignore ends by itself.
  locations[0] = { ...locations[0], state: 'green', since: new Date(clock).toISOString() };
  await second.runOnce();
  assert.deepEqual(await store.listIgnores(), []);
  await store.close();
});

test('store keeps settings', async () => {
  const store = await openStore();
  assert.equal(await store.getSetting('latencyMs'), undefined);
  await store.setSetting('latencyMs', 250);
  await store.setSetting('latencyMs', 300);
  assert.equal(await store.getSetting('latencyMs'), 300);
  await store.close();
});
