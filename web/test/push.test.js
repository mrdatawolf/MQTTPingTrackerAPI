import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase64ToUint8Array, pushUnsupportedReason } from '../src/push.js';

test('decodes a URL-safe base64 VAPID key', () => {
  assert.deepEqual([...urlBase64ToUint8Array('-_8')], [0xfb, 0xff]);
  assert.deepEqual([...urlBase64ToUint8Array('AQID')], [1, 2, 3]);
});

const ok = { secure: true, serviceWorker: true, pushManager: true, notification: true, ios: false, standalone: false };

test('push is supported in a normal secure browser, and on iOS only once installed', () => {
  assert.equal(pushUnsupportedReason(ok), null);
  assert.match(pushUnsupportedReason({ ...ok, ios: true }), /Add to Home Screen/);
  assert.equal(pushUnsupportedReason({ ...ok, ios: true, standalone: true }), null);
  assert.match(pushUnsupportedReason({ ...ok, secure: false }), /https/);
  assert.match(pushUnsupportedReason({ ...ok, pushManager: false }), /doesn't support/);
});
