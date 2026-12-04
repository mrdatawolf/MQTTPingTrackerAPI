import * as webpush from 'web-push';

// Web Push sender (PLAN.md §8): the thin wrapper around the `web-push`
// package. Pushes go from here to the browser vendor's push service (FCM for
// Chrome on Android), which wakes the phone's service worker even when the
// app is closed. Cloudflare Access isn't in that path.
//
// VAPID keys identify this gateway to the push services. resolveVapid()
// makes a pair on first start and keeps it in the database, next to the
// subscriptions that depend on it (new keys would invalidate every phone's
// subscription). VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY in .env override that.
// Push stays off (enabled: false) until VAPID_SUBJECT is set.

// Undelivered pushes expire after this; a "down" notice from yesterday
// isn't worth showing.
const TTL_SECONDS = 6 * 60 * 60;

// Keys from .env if both are set, else the stored pair, else a new pair
// that is saved for next time.
export async function resolveVapid(env, store, generate = webpush.generateVAPIDKeys) {
  const subject = env.subject || null;
  if (env.publicKey && env.privateKey) return { publicKey: env.publicKey, privateKey: env.privateKey, subject, source: 'env' };
  const stored = await store.getSetting('vapidKeys');
  if (stored?.publicKey && stored?.privateKey) return { ...stored, subject, source: 'database' };
  const { publicKey, privateKey } = generate();
  await store.setSetting('vapidKeys', { publicKey, privateKey });
  return { publicKey, privateKey, subject, source: 'generated' };
}

export function createPush({ vapid, store, sender = webpush, log = console }) {
  const enabled = Boolean(vapid?.publicKey && vapid?.privateKey && vapid?.subject);
  const options = {
    vapidDetails: { subject: vapid?.subject, publicKey: vapid?.publicKey, privateKey: vapid?.privateKey },
    TTL: TTL_SECONDS,
    // Without this, Android's battery saving (Doze) may hold the
    // notification back until the phone next wakes.
    urgency: 'high',
  };

  async function sendOne(subscription, payload) {
    try {
      await sender.sendNotification(
        { endpoint: subscription.endpoint, keys: subscription.keys },
        JSON.stringify(payload),
        options,
      );
      await store.markSubscriptionOk(subscription.endpoint);
      return { ok: true };
    } catch (err) {
      // 404/410: the browser dropped the subscription (app uninstalled,
      // permission revoked, site data cleared). It will never work again.
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await store.deleteSubscription(subscription.endpoint);
        log.log(`[MQTTAPI] push subscription gone (${err.statusCode}), removed`);
        return { ok: false, gone: true };
      }
      log.error(`[MQTTAPI] push failed (${err?.statusCode ?? 'no status'}): ${err?.body || err?.message || err}`);
      return { ok: false, error: err?.message ?? String(err) };
    }
  }

  return {
    enabled,
    publicKey: enabled ? vapid.publicKey : null,
    sendOne,
    async sendToAll(payload) {
      if (!enabled) return [];
      const subscriptions = await store.listSubscriptions();
      return Promise.all(subscriptions.map((s) => sendOne(s, payload)));
    },
  };
}
